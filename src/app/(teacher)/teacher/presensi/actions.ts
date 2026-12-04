'use server';

import { revalidatePath } from 'next/cache';

import { requireSession } from '@/lib/auth/guard';
import {
  AttendanceError,
  type AttendanceEntry,
  type PresignedTeacherPhoto,
  confirmSessionPhoto,
  deleteSessionPhoto,
  presignTeacherSessionPhotos,
  requestSessionPhotoUpload,
  saveAttendance,
  saveJournal,
} from '@/lib/domain/attendance-service';
import type { ImageContentType, PresignPutResult } from '@/lib/s3/presign';
import { journalNotesSchema } from '@/lib/validation/attendance';

/**
 * Server Actions Presensi & Jurnal (T06B). Setiap action diawali
 * requireSession({ requireRole: 'teacher' }) lalu memanggil service claims-first.
 */
export interface SaveResult {
  status: 'ok' | 'error';
  message?: string;
  /** Timestamp ISO waktu simpan dari server (untuk label "Tersimpan · HH.mm WIB"). */
  savedAt?: string;
}

export type PhotoUploadRequestResult =
  | { status: 'ok'; upload: PresignPutResult }
  | { status: 'error'; message: string };

export interface PhotoConfirmResult {
  status: 'ok' | 'error';
  message?: string;
  /** Foto tersimpan lengkap dengan presigned GET URL untuk langsung ditampilkan. */
  photo?: PresignedTeacherPhoto;
}

/**
 * Simpan presensi + jurnal dalam satu aksi (tombol "✓ Simpan Presensi & Jurnal").
 * `entries` hanya berisi baris yang ditandai eksplisit (Decision 2).
 */
export async function saveAttendanceAndJournalAction(
  sessionId: string,
  entries: AttendanceEntry[],
  notes: string | null,
): Promise<SaveResult> {
  const claims = await requireSession({ requireRole: 'teacher' });

  if (entries.length === 0) {
    return {
      status: 'error',
      message: 'Tandai status kehadiran minimal satu siswa sebelum menyimpan.',
    };
  }

  const trimmed = notes && notes.trim() !== '' ? notes : null;
  const parsedNotes = journalNotesSchema.safeParse(trimmed);
  if (!parsedNotes.success) {
    return {
      status: 'error',
      message: parsedNotes.error.issues[0]?.message ?? 'Catatan sesi tidak valid.',
    };
  }

  try {
    await saveAttendance(claims, sessionId, entries);
    await saveJournal(claims, sessionId, parsedNotes.data);
    revalidatePath('/teacher/presensi');
    revalidatePath('/teacher');
    return {
      status: 'ok',
      message: 'Presensi & jurnal berhasil disimpan.',
      savedAt: new Date().toISOString(),
    };
  } catch (err) {
    if (err instanceof AttendanceError) return { status: 'error', message: err.message };
    console.error('[teacher-presensi] saveAttendanceAndJournalAction failed:', err);
    return { status: 'error', message: 'Gagal menyimpan presensi & jurnal. Silakan coba lagi.' };
  }
}

/** Minta presigned PUT URL untuk foto dokumentasi sesi (image/jpeg saja). */
export async function requestSessionPhotoUploadAction(
  sessionId: string,
  contentType: ImageContentType,
): Promise<PhotoUploadRequestResult> {
  const claims = await requireSession({ requireRole: 'teacher' });
  try {
    const upload = await requestSessionPhotoUpload(claims, sessionId, contentType);
    return { status: 'ok', upload };
  } catch (err) {
    if (err instanceof AttendanceError) return { status: 'error', message: err.message };
    console.error('[teacher-presensi] requestSessionPhotoUploadAction failed:', err);
    return { status: 'error', message: 'Gagal menyiapkan unggah foto. Silakan coba lagi.' };
  }
}

/** Catat foto sesi setelah unggah S3 sukses dan kembalikan URL pratinjau. */
export async function confirmSessionPhotoAction(
  sessionId: string,
  bucket: string,
  s3Key: string,
): Promise<PhotoConfirmResult> {
  const claims = await requireSession({ requireRole: 'teacher' });
  try {
    const saved = await confirmSessionPhoto(claims, sessionId, bucket, s3Key);
    const [photo] = await presignTeacherSessionPhotos([saved]);
    revalidatePath('/teacher/presensi');
    return { status: 'ok', message: 'Foto dokumentasi tersimpan.', photo };
  } catch (err) {
    if (err instanceof AttendanceError) return { status: 'error', message: err.message };
    console.error('[teacher-presensi] confirmSessionPhotoAction failed:', err);
    return { status: 'error', message: 'Gagal menyimpan foto. Silakan coba lagi.' };
  }
}

/** Hapus satu foto dokumentasi sesi milik Guru (hanya pada hari yang sama WIB). */
export async function deleteSessionPhotoAction(
  sessionId: string,
  photoId: string,
): Promise<SaveResult> {
  const claims = await requireSession({ requireRole: 'teacher' });
  try {
    await deleteSessionPhoto(claims, sessionId, photoId);
    revalidatePath('/teacher/presensi');
    return { status: 'ok', message: 'Foto dokumentasi dihapus.' };
  } catch (err) {
    if (err instanceof AttendanceError) return { status: 'error', message: err.message };
    console.error('[teacher-presensi] deleteSessionPhotoAction failed:', err);
    return { status: 'error', message: 'Gagal menghapus foto. Silakan coba lagi.' };
  }
}
