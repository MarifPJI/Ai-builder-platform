'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';

import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHead } from '@/components/ui/Card';
import { FloatingToast, Toast } from '@/components/ui/Toast';
import type { PresignedTeacherPhoto } from '@/lib/domain/attendance-service';
import { formatWibTime } from '@/lib/time/wib';

import {
  confirmSessionPhotoAction,
  deleteSessionPhotoAction,
  requestSessionPhotoUploadAction,
} from './actions';

type FacingMode = 'environment' | 'user';

const NO_CAMERA_MSG =
  'Kamera tidak tersedia atau izin ditolak. Periksa izin kamera browser atau gunakan unggah dari galeri.';

/* ── Seam fungsi kecil (dapat di-mock pada unit test) ───────────────────────── */

/** Minta stream kamera dengan facingMode tertentu. */
export async function startStream(facingMode: FacingMode): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('getUserMedia tidak tersedia');
  }
  return navigator.mediaDevices.getUserMedia({ video: { facingMode } });
}

/** Hentikan seluruh track pada stream (lepaskan kamera). */
export function stopStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

/** Gambar frame video ke canvas lalu encode JPEG (Decision 6). */
export function captureJpeg(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
): Promise<Blob | null> {
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.9);
  });
}

/** Batas berkas asli dari galeri/dokumen sebelum dikonversi. */
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024; // 20 MB
/** Sisi terpanjang hasil konversi (piksel). */
export const MAX_DIMENSION = 1920;

/**
 * Ubah foto dari galeri/dokumen (JPEG/PNG/WebP/HEIC bila didukung browser)
 * menjadi JPEG berukuran wajar. Backend hanya menerima `image/jpeg`, dan
 * konversi lewat canvas juga membuang metadata EXIF (mis. lokasi GPS).
 */
export async function fileToJpeg(file: File, canvas: HTMLCanvasElement): Promise<Blob | null> {
  let source: CanvasImageSource;
  let width: number;
  let height: number;
  let release = () => {};

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    source = bitmap;
    width = bitmap.width;
    height = bitmap.height;
    release = () => bitmap.close();
  } else {
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('decode gagal'));
      img.src = url;
    });
    source = img;
    width = img.naturalWidth;
    height = img.naturalHeight;
    release = () => URL.revokeObjectURL(url);
  }

  try {
    if (!width || !height) return null;
    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // Latar putih agar area transparan PNG tidak menjadi hitam di JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.88);
    });
  } finally {
    release();
  }
}

/**
 * Orkestrasi unggah: presign → PUT ke S3 → confirm. Dipisah agar mockable.
 * Header `Content-Type` WAJIB 'image/jpeg' agar cocok dengan presign (Decision 6).
 */
export async function uploadCapture(
  sessionId: string,
  blob: Blob,
): Promise<{ ok: boolean; message?: string; photo?: PresignedTeacherPhoto }> {
  const req = await requestSessionPhotoUploadAction(sessionId, 'image/jpeg');
  if (req.status !== 'ok') {
    return { ok: false, message: req.message };
  }
  const put = req.upload;
  const res = await fetch(put.url, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
    body: blob,
  });
  if (!res.ok) {
    return { ok: false, message: 'Gagal mengunggah foto. Coba ambil ulang.' };
  }
  const confirmed = await confirmSessionPhotoAction(sessionId, put.bucket, put.s3Key);
  return {
    ok: confirmed.status === 'ok',
    message: confirmed.message,
    photo: confirmed.photo,
  };
}

/* ── Komponen ───────────────────────────────────────────────────────────────── */

/**
 * CameraCapture (T06B, 'use client') — pengelolaan foto dokumentasi sesi:
 *  - Menampilkan thumbnail foto yang sudah terunggah beserta jumlah & tombol
 *    Hapus (khusus hari yang sama WIB) agar guru bisa hapus lalu ambil/unggah ulang.
 *  - Kamera dibuka sesuai permintaan ("Buka Kamera") agar tidak aktif otomatis.
 *  - Baik kamera langsung maupun galeri memakai tahap Pratinjau → "Unggah Foto Ini"
 *    atau "Ambil Ulang" / "Batal" sebelum mengirim ke penyimpanan.
 */
export function CameraCapture({
  sessionId,
  initialPhotos = [],
  canEdit = true,
}: {
  sessionId: string;
  initialPhotos?: PresignedTeacherPhoto[];
  canEdit?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [photos, setPhotos] = useState<PresignedTeacherPhoto[]>(initialPhotos);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<FacingMode>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; message: string } | null>(
    null,
  );
  /** Foto dari kamera atau galeri yang siap dikonfirmasi sebelum diunggah. */
  const [picked, setPicked] = useState<{
    blob: Blob;
    previewUrl: string;
    name: string;
    source: 'camera' | 'file';
  } | null>(null);

  const dismissNotice = useCallback(() => setNotice(null), []);

  // Lepas object URL pratinjau saat diganti/unmount.
  useEffect(() => {
    if (!picked) return;
    return () => URL.revokeObjectURL(picked.previewUrl);
  }, [picked]);

  const stopCamera = useCallback(() => {
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const begin = useCallback(
    async (mode: FacingMode) => {
      stopCamera();
      try {
        const stream = await startStream(mode);
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraReady(true);
      } catch {
        setCameraReady(false);
        setCameraOpen(false);
        setNotice({ tone: 'error', message: NO_CAMERA_MSG });
      }
    },
    [stopCamera],
  );

  // Hanya aktifkan stream saat kamera dibuka dan tidak sedang menampilkan pratinjau.
  useEffect(() => {
    if (!cameraOpen || picked || !canEdit) {
      stopCamera();
      return;
    }
    void begin(facingMode);
    return () => {
      stopCamera();
    };
  }, [begin, cameraOpen, canEdit, facingMode, picked, stopCamera]);

  async function onFileChosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = ''; // izinkan memilih berkas yang sama lagi
    const canvas = canvasRef.current;
    if (!file || !canvas) return;

    if (!file.type.startsWith('image/')) {
      setNotice({ tone: 'error', message: 'Pilih berkas gambar (JPG, PNG, atau WebP).' });
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      setNotice({ tone: 'error', message: 'Ukuran foto maksimal 20 MB.' });
      return;
    }

    setBusy(true);
    try {
      const blob = await fileToJpeg(file, canvas);
      if (!blob) {
        setNotice({ tone: 'error', message: 'Foto tidak dapat dibaca. Coba foto lain.' });
        return;
      }
      setCameraOpen(false);
      setPicked({
        blob,
        previewUrl: URL.createObjectURL(blob),
        name: file.name,
        source: 'file',
      });
      setNotice(null);
    } catch {
      setNotice({
        tone: 'error',
        message: 'Format foto tidak didukung browser ini. Gunakan JPG atau PNG.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function onCapture() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    setBusy(true);
    try {
      const blob = await captureJpeg(video, canvas);
      if (!blob) {
        setNotice({ tone: 'error', message: 'Gagal mengambil foto. Coba lagi.' });
        return;
      }
      setPicked({
        blob,
        previewUrl: URL.createObjectURL(blob),
        name: 'Tangkapan kamera',
        source: 'camera',
      });
      setNotice(null);
    } finally {
      setBusy(false);
    }
  }

  async function onUploadPicked() {
    if (!picked) return;
    setBusy(true);
    try {
      const result = await uploadCapture(sessionId, picked.blob);
      if (result.ok) {
        if (result.photo) {
          setPhotos((prev) => [result.photo!, ...prev]);
        }
        setPicked(null);
        setCameraOpen(false);
        setNotice({ tone: 'success', message: result.message ?? 'Foto dokumentasi tersimpan.' });
      } else {
        setNotice({
          tone: 'error',
          message: result.message ?? 'Gagal mengunggah foto. Coba lagi.',
        });
      }
    } catch {
      setNotice({ tone: 'error', message: 'Gagal mengunggah foto. Coba lagi.' });
    } finally {
      setBusy(false);
    }
  }

  function onCancelPicked() {
    const fromCamera = picked?.source === 'camera';
    setPicked(null);
    if (fromCamera && canEdit) {
      setCameraOpen(true);
    }
  }

  async function onDeletePhoto(photoId: string) {
    if (!canEdit) return;
    const ok = window.confirm(
      'Hapus foto dokumentasi ini? Anda bisa mengambil atau mengunggah foto pengganti setelahnya.',
    );
    if (!ok) return;

    setDeletingId(photoId);
    try {
      const res = await deleteSessionPhotoAction(sessionId, photoId);
      if (res.status === 'ok') {
        setPhotos((prev) => prev.filter((p) => p.id !== photoId));
        setNotice({ tone: 'success', message: res.message ?? 'Foto dokumentasi dihapus.' });
      } else {
        setNotice({ tone: 'error', message: res.message ?? 'Gagal menghapus foto.' });
      }
    } catch {
      setNotice({ tone: 'error', message: 'Gagal menghapus foto. Coba lagi.' });
    } finally {
      setDeletingId(null);
    }
  }

  const countBadge =
    photos.length > 0 ? (
      <Badge tone="hadir">{photos.length} tersimpan</Badge>
    ) : (
      <Badge tone="neutral">Belum ada foto</Badge>
    );

  return (
    <>
      {notice ? (
        <FloatingToast
          tone={notice.tone}
          message={notice.message}
          onDismiss={dismissNotice}
        />
      ) : null}

      <Card>
        <CardHead title="Foto Dokumentasi" action={countBadge} />
        <CardBody className="space-y-4">
          {notice?.tone === 'error' ? (
            <Toast tone="error" message={notice.message} onDismiss={dismissNotice} />
          ) : null}

          <canvas ref={canvasRef} className="hidden" />

          {/* Daftar foto yang sudah terunggah untuk sesi ini */}
          {photos.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted">Foto Terunggah</p>
              <div className="grid grid-cols-2 gap-2">
                {photos.map((photo) => {
                  const isDeleting = deletingId === photo.id;
                  const timeLabel = formatWibTime(photo.createdAt);
                  return (
                    <div
                      key={photo.id}
                      className="overflow-hidden rounded-xl border border-line bg-soft"
                    >
                      <a
                        href={photo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Buka ukuran penuh"
                        className="block"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photo.url}
                          alt="Foto dokumentasi sesi"
                          className="aspect-video w-full object-cover transition hover:opacity-90"
                        />
                      </a>
                      <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                        <span className="truncate text-[11px] text-muted">
                          {timeLabel || 'Tersimpan'}
                        </span>
                        {canEdit ? (
                          <button
                            type="button"
                            disabled={isDeleting || busy}
                            onClick={() => onDeletePhoto(photo.id)}
                            className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-alfa hover:bg-alfa-soft disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                          >
                            {isDeleting ? 'Menghapus…' : 'Hapus'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : !canEdit ? (
            <p className="text-sm text-muted">Belum ada foto dokumentasi pada sesi ini.</p>
          ) : null}

          {!canEdit ? (
            <p className="text-xs text-muted">
              Dokumentasi terkunci karena sudah melewati hari yang sama (WIB).
            </p>
          ) : picked ? (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-line bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={picked.previewUrl}
                  alt={`Pratinjau foto: ${picked.name}`}
                  className="aspect-video w-full object-contain"
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onUploadPicked}
                  className="w-full rounded-full bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                >
                  {busy ? 'Mengunggah…' : '✓ Unggah Foto Ini'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onCancelPicked}
                  className="w-full rounded-full border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-soft disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                >
                  {picked.source === 'camera' ? 'Ambil Ulang' : 'Batal'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {cameraOpen ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-full border border-line p-1 text-xs">
                      <button
                        type="button"
                        aria-pressed={facingMode === 'environment'}
                        onClick={() => setFacingMode('environment')}
                        className={
                          facingMode === 'environment'
                            ? 'rounded-full bg-primary-soft px-3 py-1 font-medium text-primary'
                            : 'rounded-full px-3 py-1 text-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal'
                        }
                      >
                        Belakang
                      </button>
                      <button
                        type="button"
                        aria-pressed={facingMode === 'user'}
                        onClick={() => setFacingMode('user')}
                        className={
                          facingMode === 'user'
                            ? 'rounded-full bg-primary-soft px-3 py-1 font-medium text-primary'
                            : 'rounded-full px-3 py-1 text-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal'
                        }
                      >
                        Depan
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCameraOpen(false)}
                      className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:bg-soft hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                    >
                      Tutup Kamera
                    </button>
                  </div>

                  <div className="relative overflow-hidden rounded-xl border border-line bg-black">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="aspect-video w-full object-cover"
                    />
                    {!cameraReady ? (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-xs text-white">
                        Menyiapkan kamera…
                      </div>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    disabled={!cameraReady || busy}
                    onClick={onCapture}
                    className="w-full rounded-full bg-primary px-5 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  >
                    {busy ? 'Memproses…' : 'Ambil Foto'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setNotice(null);
                    setCameraOpen(true);
                  }}
                  className="w-full rounded-full bg-primary px-5 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                >
                  {photos.length > 0 ? 'Buka Kamera (Tambah Foto)' : 'Buka Kamera'}
                </button>
              )}

              <div className="flex items-center gap-3 text-xs text-muted" aria-hidden="true">
                <span className="h-px flex-1 bg-line" />
                atau
                <span className="h-px flex-1 bg-line" />
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={onFileChosen}
                aria-label="Pilih foto dari galeri atau dokumen"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="w-full rounded-full border border-primary px-5 py-2 text-sm font-medium text-primary hover:bg-primary-soft disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
              >
                Unggah dari Galeri / Dokumen
              </button>
              <p className="text-center text-xs text-muted">
                JPG, PNG, atau WebP, maksimal 20 MB. Foto diperkecil otomatis sebelum diunggah.
              </p>
            </div>
          )}
        </CardBody>
      </Card>
    </>
  );
}
