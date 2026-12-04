'use client';

import { useCallback, useMemo, useState, useTransition } from 'react';

import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHead } from '@/components/ui/Card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/Table';
import { FloatingToast, Toast } from '@/components/ui/Toast';
import { formatWibTime } from '@/lib/time/wib';
import type { AttendanceStatus } from '@/lib/validation/attendance';

import { saveAttendanceAndJournalAction } from './actions';
import {
  applyToChecked,
  markAllPresent,
  seedState,
  setRow,
  STATUS_VALUES,
  summarize,
  toSavePayload,
  type AttendanceStateMap,
} from './reducer';

interface RowLite {
  studentId: string;
  nis: string;
  fullName: string;
  status: AttendanceStatus | null;
}

const STATUS_LABEL: Record<AttendanceStatus, string> = {
  hadir: 'Hadir',
  sakit: 'Sakit',
  izin: 'Izin',
  alfa: 'Alfa',
};

/**
 * PresensiJurnal (T06B, 'use client') — tabel presensi LANGSUNG + jurnal + satu
 * tombol simpan dengan alur Simpan → Beku (terkunci) → Edit Presensi (khusus
 * hari yang sama WIB) serta notifikasi mengambang agar selalu terlihat di layar.
 */
export function PresensiJurnal({
  sessionId,
  rows,
  initialNotes = '',
  initialSaved = false,
  initialSavedAt = null,
  canEdit = true,
  backHref = '/teacher/presensi',
}: {
  sessionId: string;
  rows: RowLite[];
  initialNotes?: string;
  initialSaved?: boolean;
  initialSavedAt?: string | null;
  canEdit?: boolean;
  backHref?: string;
}) {
  const initialMap = useMemo(
    () => seedState(rows.map((r) => ({ studentId: r.studentId, status: r.status }))),
    [rows],
  );

  const [state, setState] = useState<AttendanceStateMap>(() => new Map(initialMap));
  const [savedSnapshot, setSavedSnapshot] = useState<{
    attendance: AttendanceStateMap;
    notes: string;
  }>(() => ({ attendance: new Map(initialMap), notes: initialNotes }));

  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [bulkStatus, setBulkStatus] = useState<AttendanceStatus>('hadir');
  const [notes, setNotes] = useState(initialNotes);

  const [isSaved, setIsSaved] = useState(initialSaved);
  const [savedAt, setSavedAt] = useState<string | null>(initialSavedAt);
  const [isEditing, setIsEditing] = useState(() => !initialSaved && canEdit);

  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  const summary = useMemo(() => summarize(state), [state]);
  const markedCount = summary.hadir + summary.sakit + summary.izin + summary.alfa;
  const locked = !isEditing || !canEdit || pending;

  const dismissNotice = useCallback(() => setNotice(null), []);

  function toggleChecked(id: string) {
    if (locked) return;
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function onStartEdit() {
    if (!canEdit) return;
    setIsEditing(true);
    setNotice(null);
  }

  function onCancelEdit() {
    setState(new Map(savedSnapshot.attendance));
    setNotes(savedSnapshot.notes);
    setChecked(new Set());
    setIsEditing(false);
    setNotice(null);
  }

  function onSave() {
    const entries = toSavePayload(state);
    if (entries.length === 0) {
      setNotice({
        tone: 'error',
        message: 'Tandai status kehadiran minimal satu siswa sebelum menyimpan.',
      });
      return;
    }

    startTransition(async () => {
      const res = await saveAttendanceAndJournalAction(
        sessionId,
        entries,
        notes.trim() === '' ? null : notes,
      );
      if (res.status === 'ok') {
        setSavedSnapshot({ attendance: new Map(state), notes });
        setChecked(new Set());
        setIsSaved(true);
        setIsEditing(false);
        setSavedAt(res.savedAt ?? new Date().toISOString());
        setNotice({
          tone: 'success',
          message: res.message ?? 'Presensi & jurnal berhasil disimpan.',
        });
      } else {
        setNotice({
          tone: 'error',
          message: res.message ?? 'Gagal menyimpan presensi & jurnal.',
        });
      }
    });
  }

  const savedTimeLabel = savedAt ? formatWibTime(savedAt) : '';

  const headerBadge = !canEdit ? (
    <Badge tone="neutral">Terkunci</Badge>
  ) : isSaved && !isEditing ? (
    <Badge tone="hadir">✓ Presensi Tersimpan</Badge>
  ) : isSaved && isEditing ? (
    <Badge tone="sakit">Mode Edit</Badge>
  ) : null;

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
        <CardHead title="Presensi Siswa" action={headerBadge} />
        <CardBody className="space-y-4">
          {!canEdit ? (
            <Toast
              tone="info"
              message="Presensi & jurnal sesi ini sudah terkunci karena melewati hari yang sama (WIB). Hubungi Admin jika perlu perubahan."
            />
          ) : isSaved && !isEditing ? (
            <Toast
              tone="success"
              message={
                savedTimeLabel
                  ? `Presensi & jurnal berhasil disimpan (${savedTimeLabel}). Klik "Edit Presensi" di bawah bila masih perlu perubahan hari ini.`
                  : 'Presensi & jurnal berhasil disimpan. Klik "Edit Presensi" di bawah bila masih perlu perubahan hari ini.'
              }
            />
          ) : notice?.tone === 'error' ? (
            <Toast tone="error" message={notice.message} onDismiss={dismissNotice} />
          ) : null}

          {rows.length === 0 ? (
            <p className="text-sm text-muted">Tidak ada siswa pada kelas sesi ini.</p>
          ) : (
            <>
              {/* Aksi massal */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => setState((s) => markAllPresent(s))}
                  className="rounded-full bg-hadir-soft px-4 py-1.5 text-sm font-medium text-hadir hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                >
                  ✓ Hadir Semua
                </button>
                <div className="flex items-center gap-2">
                  <label className="text-sm text-muted" htmlFor="bulk-status">
                    Ubah ke:
                  </label>
                  <select
                    id="bulk-status"
                    disabled={locked}
                    value={bulkStatus}
                    onChange={(e) => setBulkStatus(e.target.value as AttendanceStatus)}
                    className="rounded-xl border border-line bg-white px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:bg-soft disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  >
                    {STATUS_VALUES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={locked || checked.size === 0}
                    onClick={() => setState((s) => applyToChecked(s, checked, bulkStatus))}
                    className="rounded-full border border-line px-4 py-1.5 text-sm text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  >
                    Terapkan
                  </button>
                </div>
              </div>

              {/* Ringkasan berjalan */}
              <p className="text-sm text-muted">
                {summary.hadir} Hadir · {summary.sakit} Sakit · {summary.izin} Izin ·{' '}
                {summary.alfa} Alfa
                {markedCount < rows.length ? (
                  <span className="ml-2 text-xs text-muted">
                    ({rows.length - markedCount} belum ditandai)
                  </span>
                ) : null}
              </p>

              {/* Tabel presensi langsung */}
              <Table>
                <THead>
                  <TR>
                    <TH className="w-10" aria-label="Pilih" />
                    <TH>Nama</TH>
                    <TH>NIS</TH>
                    <TH>Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => {
                    const current = state.get(r.studentId) ?? null;
                    return (
                      <TR key={r.studentId}>
                        <TD>
                          <input
                            type="checkbox"
                            disabled={locked}
                            checked={checked.has(r.studentId)}
                            onChange={() => toggleChecked(r.studentId)}
                            aria-label={`Pilih ${r.fullName}`}
                            className="h-4 w-4 rounded border-line text-primary disabled:cursor-not-allowed disabled:opacity-50 focus:ring-teal"
                          />
                        </TD>
                        <TD className="font-medium">{r.fullName}</TD>
                        <TD className="text-muted">{r.nis}</TD>
                        <TD>
                          <div className="flex flex-wrap gap-1">
                            {STATUS_VALUES.map((s) => {
                              const active = current === s;
                              return (
                                <button
                                  key={s}
                                  type="button"
                                  disabled={locked}
                                  aria-pressed={active}
                                  onClick={() => setState((st) => setRow(st, r.studentId, s))}
                                  className={
                                    active
                                      ? 'rounded-full bg-primary px-3 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal'
                                      : 'rounded-full border border-line px-3 py-1 text-xs text-muted hover:bg-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-teal'
                                  }
                                >
                                  {STATUS_LABEL[s]}
                                </button>
                              );
                            })}
                          </div>
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </>
          )}

          {/* Catatan sesi — satu textarea, TANPA chip pilihan cepat */}
          <div>
            <label className="mb-1 block text-sm font-medium text-ink" htmlFor="session-notes">
              Catatan Sesi (Opsional)
            </label>
            <textarea
              id="session-notes"
              disabled={locked}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                locked && !notes
                  ? 'Tidak ada catatan sesi.'
                  : 'Tulis ringkasan kegiatan atau kendala sesi hari ini…'
              }
              rows={4}
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:cursor-not-allowed disabled:bg-soft disabled:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
            />
          </div>

          {/* Bilah aksi lengket di bawah agar status & tombol selalu terlihat */}
          <div className="sticky bottom-0 z-20 -mx-6 -mb-5 flex flex-wrap items-center justify-between gap-3 rounded-b-card border-t border-line bg-white/95 px-6 py-4 backdrop-blur">
            <div className="text-xs text-muted">
              <p className="font-medium text-ink">
                {summary.hadir} Hadir · {summary.sakit} Sakit · {summary.izin} Izin ·{' '}
                {summary.alfa} Alfa
              </p>
              {isSaved && !isEditing ? (
                <p className="mt-0.5 text-hadir">
                  ✓ Tersimpan{savedTimeLabel ? ` · ${savedTimeLabel}` : ''}
                </p>
              ) : isSaved && isEditing ? (
                <p className="mt-0.5 text-teal">Sedang mengedit presensi hari ini (WIB)</p>
              ) : (
                <p className="mt-0.5">
                  {markedCount} dari {rows.length} siswa ditandai
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isEditing && canEdit ? (
                <>
                  {isSaved ? (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={onCancelEdit}
                      className="rounded-full border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-soft disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                    >
                      Batal
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={pending || markedCount === 0}
                    onClick={onSave}
                    className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  >
                    {pending
                      ? 'Menyimpan…'
                      : isSaved
                        ? '✓ Simpan Perubahan'
                        : '✓ Simpan Presensi & Jurnal'}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled
                    className="cursor-not-allowed rounded-full bg-hadir-soft px-4 py-2 text-sm font-medium text-hadir"
                  >
                    ✓ Presensi Tersimpan
                  </button>
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={onStartEdit}
                      className="rounded-full border border-primary px-4 py-2 text-sm font-medium text-primary hover:bg-primary-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                    >
                      Edit Presensi
                    </button>
                  ) : null}
                  <a
                    href={backHref}
                    className="rounded-full border border-line px-4 py-2 text-sm text-ink hover:bg-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  >
                    ← Daftar Sesi
                  </a>
                </>
              )}
            </div>
          </div>
        </CardBody>
      </Card>
    </>
  );
}
