'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHead } from '@/components/ui/Card';
import { FloatingToast, Toast } from '@/components/ui/Toast';
import type { ClassStudent, ClassSummary } from '@/lib/domain/class-service';
import { CLASS_NAME_MAX } from '@/lib/validation/class';
import {
  MAX_ROSTER_ROWS,
  parseRosterText,
  parseStudentRow,
} from '@/lib/validation/roster';

import {
  addStudentManualAction,
  createClassAction,
  deleteClassAction,
  getStudentsAction,
  importRosterAction,
  removeStudentAction,
  renameClassAction,
  type RosterFormState,
  type TeacherFormState,
} from './actions';

const INIT: TeacherFormState = { status: 'idle' };
const ROSTER_INIT: RosterFormState = { status: 'idle' };

const CSV_TEMPLATE = [
  'NIS,Nama',
  '12345,Budi Santoso',
  '12346,Siti Aminah',
  '12347,Andi Pratama',
].join('\n');

function downloadCsvTemplate() {
  const blob = new Blob([CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'template-daftar-siswa.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * KelasSesiPanels ('use client') — tata letak Master–Detail:
 *  - Kiri (20rem, lengket): Daftar Kelas + tombol "+ Buat" untuk form buat kelas ringkas.
 *  - Kanan (1fr): Detail kelas terpilih (ubah nama, hapus kelas, impor/tambah siswa
 *    dengan template CSV & pratinjau jumlah baris, serta tabel siswa bernomor + pencarian).
 */
export function KelasSesiPanels({
  classes,
  selectedClassId,
  students: initialStudents,
}: {
  classes: ClassSummary[];
  selectedClassId: string | null;
  students: ClassStudent[];
}) {
  const router = useRouter();

  const [selectedId, setSelectedId] = useState<string | null>(selectedClassId);
  const [students, setStudents] = useState<ClassStudent[]>(initialStudents);
  const [pendingClass, setPendingClass] = useState<ClassSummary | null>(null);
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [createOpen, setCreateOpen] = useState(() => classes.length === 0);
  const [newClassName, setNewClassName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameInput, setRenameInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; message: string } | null>(
    null,
  );

  const [isLoadingStudents, startLoadStudents] = useTransition();
  const [isCreating, startCreate] = useTransition();
  const [isMutatingClass, startMutateClass] = useTransition();

  const dismissNotice = useCallback(() => setNotice(null), []);

  // Gabungkan kelas baru yang baru dibuat (optimistik) sampai `classes` dari server menyertakannya.
  const displayClasses = useMemo(() => {
    if (!pendingClass || classes.some((c) => c.id === pendingClass.id)) {
      return classes;
    }
    return [pendingClass, ...classes];
  }, [classes, pendingClass]);

  useEffect(() => {
    if (pendingClass && classes.some((c) => c.id === pendingClass.id)) {
      setPendingClass(null);
    }
  }, [classes, pendingClass]);

  // Pastikan `selectedId` tetap valid jika daftar kelas berubah (mis. setelah hapus).
  useEffect(() => {
    if (displayClasses.length === 0) {
      setSelectedId(null);
      setStudents([]);
      setCreateOpen(true);
      return;
    }
    if (!selectedId || !displayClasses.some((c) => c.id === selectedId)) {
      const fallbackId = displayClasses[0]!.id;
      setSelectedId(fallbackId);
      setMode('view');
      setRenaming(false);
      startLoadStudents(async () => {
        const next = await getStudentsAction(fallbackId);
        setStudents(next);
      });
    }
  }, [displayClasses, selectedId]);

  const loadStudents = useCallback((id: string) => {
    startLoadStudents(async () => {
      const next = await getStudentsAction(id);
      setStudents(next);
    });
  }, []);

  function selectClass(id: string) {
    if (id === selectedId) return;
    setSelectedId(id);
    setMode('view');
    setRenaming(false);
    setSearchQuery('');
    loadStudents(id);
  }

  function refreshStudents() {
    if (selectedId) loadStudents(selectedId);
    router.refresh();
  }

  const selectedClass = displayClasses.find((c) => c.id === selectedId) ?? null;

  const totalStudents = useMemo(
    () =>
      displayClasses.reduce(
        (sum, c) => sum + (c.id === selectedId ? students.length : c.studentCount),
        0,
      ),
    [displayClasses, selectedId, students.length],
  );

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) => s.fullName.toLowerCase().includes(q) || s.nis.toLowerCase().includes(q),
    );
  }, [searchQuery, students]);

  function handleCreateClass(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newClassName.trim();
    if (!trimmed) return;
    const fd = new FormData();
    fd.set('name', trimmed);

    startCreate(async () => {
      const res = await createClassAction(INIT, fd);
      if (res.status === 'ok') {
        setNewClassName('');
        setCreateOpen(false);
        setRenaming(false);
        setSearchQuery('');
        if (res.createdClassId) {
          setPendingClass({
            id: res.createdClassId,
            name: trimmed,
            gradeLevel: null,
            materialId: null,
            studentCount: 0,
            createdAt: new Date(),
          });
          setSelectedId(res.createdClassId);
          setStudents([]);
          // Langsung buka panel tambah/impor siswa untuk kelas baru (0 siswa).
          setMode('edit');
        }
        setNotice({ tone: 'success', message: res.message ?? 'Kelas berhasil dibuat.' });
        router.refresh();
      } else {
        setNotice({ tone: 'error', message: res.message ?? 'Gagal membuat kelas.' });
      }
    });
  }

  function startRename() {
    if (!selectedClass) return;
    setRenameInput(selectedClass.name);
    setRenaming(true);
  }

  function handleRenameSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedClass) return;
    const trimmed = renameInput.trim();
    if (!trimmed) return;
    if (trimmed === selectedClass.name) {
      setRenaming(false);
      return;
    }

    startMutateClass(async () => {
      const res = await renameClassAction(selectedClass.id, trimmed);
      if (res.status === 'ok') {
        setRenaming(false);
        setNotice({ tone: 'success', message: res.message ?? 'Nama kelas diperbarui.' });
        router.refresh();
      } else {
        setNotice({ tone: 'error', message: res.message ?? 'Gagal mengubah nama kelas.' });
      }
    });
  }

  function handleDeleteClass() {
    if (!selectedClass) return;
    const ok = window.confirm(
      `Hapus kelas "${selectedClass.name}"? Seluruh daftar siswa, jadwal sesi, presensi, dan jurnal pada kelas ini akan ikut terhapus. Tindakan ini tidak dapat dibatalkan.`,
    );
    if (!ok) return;

    const targetId = selectedClass.id;
    const remaining = displayClasses.filter((c) => c.id !== targetId);

    startMutateClass(async () => {
      const res = await deleteClassAction(targetId);
      if (res.status === 'ok') {
        if (pendingClass?.id === targetId) setPendingClass(null);
        setRenaming(false);
        setMode('view');
        setSearchQuery('');
        if (remaining.length > 0) {
          const nextId = remaining[0]!.id;
          setSelectedId(nextId);
          loadStudents(nextId);
        } else {
          setSelectedId(null);
          setStudents([]);
          setCreateOpen(true);
        }
        setNotice({ tone: 'success', message: res.message ?? 'Kelas berhasil dihapus.' });
        router.refresh();
      } else {
        setNotice({ tone: 'error', message: res.message ?? 'Gagal menghapus kelas.' });
      }
    });
  }

  return (
    <>
      {notice ? (
        <FloatingToast
          tone={notice.tone}
          message={notice.message}
          onDismiss={dismissNotice}
        />
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[20rem_1fr] lg:items-start">
        {/* ── KIRI: Daftar Kelas + form Buat Kelas ringkas ── */}
        <div className="lg:sticky lg:top-6">
          <Card>
            <CardHead
              title="Daftar Kelas"
              action={
                <button
                  type="button"
                  onClick={() => setCreateOpen((v) => !v)}
                  className={
                    createOpen
                      ? 'rounded-full border border-line px-3 py-1 text-xs font-medium text-muted hover:bg-soft hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal'
                      : 'rounded-full bg-primary px-3 py-1 text-xs font-medium text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-teal'
                  }
                >
                  {createOpen ? 'Tutup' : '+ Buat Kelas'}
                </button>
              }
            />
            <CardBody className="space-y-4">
              {createOpen ? (
                <form
                  onSubmit={handleCreateClass}
                  className="space-y-2.5 rounded-xl border border-primary/25 bg-primary-soft/40 p-3"
                >
                  <div>
                    <label
                      htmlFor="new-class-name"
                      className="mb-1 block text-xs font-medium text-ink"
                    >
                      Nama Kelas Baru
                    </label>
                    <input
                      id="new-class-name"
                      name="name"
                      type="text"
                      value={newClassName}
                      onChange={(e) => setNewClassName(e.target.value)}
                      maxLength={CLASS_NAME_MAX}
                      placeholder="Contoh: Kelas XI 1"
                      autoFocus
                      required
                      className="w-full rounded-xl border border-line bg-white px-3 py-1.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={isCreating || !newClassName.trim()}
                      className="rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                    >
                      {isCreating ? 'Menyimpan…' : 'Simpan Kelas'}
                    </button>
                    {displayClasses.length > 0 ? (
                      <button
                        type="button"
                        disabled={isCreating}
                        onClick={() => {
                          setCreateOpen(false);
                          setNewClassName('');
                        }}
                        className="rounded-full border border-line bg-white px-3 py-1.5 text-xs text-muted hover:bg-soft hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                      >
                        Batal
                      </button>
                    ) : null}
                  </div>
                </form>
              ) : null}

              {displayClasses.length === 0 ? (
                <p className="text-sm text-muted">
                  Belum ada kelas. Buat kelas pertama Anda di formulir atas.
                </p>
              ) : (
                <>
                  <p className="text-xs text-muted">
                    {displayClasses.length} kelas · {totalStudents} total siswa
                  </p>
                  <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                    {displayClasses.map((c) => {
                      const active = c.id === selectedId;
                      const count = active ? students.length : c.studentCount;
                      return (
                        <li key={c.id}>
                          <button
                            type="button"
                            aria-pressed={active}
                            onClick={() => selectClass(c.id)}
                            className={
                              'flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-teal ' +
                              (active
                                ? 'bg-primary-soft font-medium text-primary'
                                : 'text-ink hover:bg-soft')
                            }
                          >
                            <span className="min-w-0 truncate">{c.name}</span>
                            <span
                              className={
                                'shrink-0 rounded-full px-2 py-0.5 text-xs ' +
                                (active
                                  ? 'bg-primary text-white'
                                  : count === 0
                                    ? 'bg-izin-soft text-izin'
                                    : 'bg-soft text-muted')
                              }
                            >
                              {count} siswa
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </CardBody>
          </Card>
        </div>

        {/* ── KANAN: Detail Kelas & Daftar Siswa ── */}
        {selectedClass ? (
          <Card>
            {/* Kepala kartu detail kelas */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
              {renaming ? (
                <form
                  onSubmit={handleRenameSubmit}
                  className="flex flex-1 flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={renameInput}
                    onChange={(e) => setRenameInput(e.target.value)}
                    maxLength={CLASS_NAME_MAX}
                    aria-label="Nama kelas baru"
                    autoFocus
                    required
                    className="min-w-[12rem] flex-1 rounded-xl border border-line bg-white px-3 py-1.5 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  />
                  <button
                    type="submit"
                    disabled={isMutatingClass || !renameInput.trim()}
                    className="rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  >
                    {isMutatingClass ? 'Menyimpan…' : 'Simpan'}
                  </button>
                  <button
                    type="button"
                    disabled={isMutatingClass}
                    onClick={() => setRenaming(false)}
                    className="rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:bg-soft hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  >
                    Batal
                  </button>
                </form>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-semibold text-ink">{selectedClass.name}</h2>
                    <Badge tone={students.length > 0 ? 'hadir' : 'izin'}>
                      {isLoadingStudents ? 'Memuat…' : `${students.length} siswa`}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isMutatingClass}
                      onClick={startRename}
                      className="rounded-full border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-soft disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                    >
                      Ubah Nama
                    </button>
                    <button
                      type="button"
                      disabled={isMutatingClass}
                      onClick={handleDeleteClass}
                      className="rounded-full border border-line px-3 py-1.5 text-xs font-medium text-alfa hover:bg-alfa-soft disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                    >
                      Hapus Kelas
                    </button>
                    {mode === 'view' ? (
                      <button
                        type="button"
                        onClick={() => setMode('edit')}
                        className="rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                      >
                        {students.length === 0 ? '+ Tambah Siswa' : 'Kelola Siswa'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setMode('view')}
                        className="rounded-full bg-hadir px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                      >
                        ✓ Selesai
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            <CardBody className="space-y-5">
              {mode === 'edit' ? (
                <div className="rounded-xl border border-line bg-soft/60 p-4">
                  <EditRosterForms
                    classId={selectedClass.id}
                    onMutated={refreshStudents}
                    onNotify={setNotice}
                  />
                </div>
              ) : null}

              {/* Baris kontrol daftar siswa: jumlah, pencarian, & pintasan Sesi */}
              {students.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                      {searchQuery.trim()
                        ? `Menampilkan ${filteredStudents.length} dari ${students.length} siswa`
                        : `Daftar Siswa (${students.length})`}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {students.length > 6 ? (
                        <input
                          type="search"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Cari nama atau NIS…"
                          aria-label="Cari siswa berdasarkan nama atau NIS"
                          className="w-52 rounded-full border border-line bg-white px-3.5 py-1.5 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                        />
                      ) : null}
                      <a
                        href="/teacher/sesi"
                        className="inline-flex rounded-full border border-teal px-3 py-1.5 text-xs font-medium text-teal hover:bg-teal-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                      >
                        Jadwalkan Sesi →
                      </a>
                    </div>
                  </div>

                  <StudentList
                    classId={selectedClass.id}
                    students={filteredStudents}
                    searchActive={searchQuery.trim() !== ''}
                    editable={mode === 'edit'}
                    onRemoved={refreshStudents}
                    onNotify={setNotice}
                  />
                </div>
              ) : mode === 'view' ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-soft/50 px-6 py-10 text-center">
                  <p className="text-sm font-medium text-ink">
                    Belum ada siswa di {selectedClass.name}
                  </p>
                  <p className="mt-1 max-w-md text-xs text-muted">
                    Impor daftar siswa sekaligus dari Excel/CSV atau tambahkan satu per satu
                    sebelum menjadwalkan sesi pembelajaran.
                  </p>
                  <button
                    type="button"
                    onClick={() => setMode('edit')}
                    className="mt-4 rounded-full bg-primary px-5 py-2 text-sm font-medium text-white hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                  >
                    + Tambah / Impor Daftar Siswa
                  </button>
                </div>
              ) : (
                <p className="text-sm text-muted">
                  Belum ada siswa tersimpan di kelas ini. Tambahkan siswa melalui formulir di atas.
                </p>
              )}
            </CardBody>
          </Card>
        ) : (
          <Card>
            <CardBody className="py-12 text-center">
              <p className="text-sm font-medium text-ink">Mulai dengan Membuat Kelas Pertama</p>
              <p className="mx-auto mt-1 max-w-md text-xs text-muted">
                Buat kelas di panel sebelah kiri, lalu masukkan daftar siswa melalui tempel teks,
                impor CSV, atau input satu per satu.
              </p>
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}

/* ── Daftar siswa (tabel bernomor, dengan tombol Hapus saat mode kelola) ─────── */

function StudentList({
  classId,
  students,
  searchActive,
  editable,
  onRemoved,
  onNotify,
}: {
  classId: string;
  students: ClassStudent[];
  searchActive: boolean;
  editable: boolean;
  onRemoved: () => void;
  onNotify: (notice: { tone: 'success' | 'error'; message: string }) => void;
}) {
  const [removingId, setRemovingId] = useState<string | null>(null);

  async function handleRemove(student: ClassStudent) {
    if (!window.confirm(`Hapus siswa "${student.fullName}" (${student.nis}) dari kelas ini?`)) {
      return;
    }
    setRemovingId(student.id);
    try {
      const res = await removeStudentAction(classId, student.id);
      if (res.status === 'ok') {
        onNotify({ tone: 'success', message: res.message ?? 'Siswa berhasil dihapus.' });
        onRemoved();
      } else {
        onNotify({ tone: 'error', message: res.message ?? 'Gagal menghapus siswa.' });
      }
    } finally {
      setRemovingId(null);
    }
  }

  if (students.length === 0 && searchActive) {
    return (
      <p className="rounded-xl border border-line bg-soft/50 px-4 py-6 text-center text-sm text-muted">
        Tidak ada siswa yang cocok dengan pencarian Anda.
      </p>
    );
  }

  return (
    <div className="max-h-[30rem] overflow-y-auto rounded-xl border border-line">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="sticky top-0 z-10 border-b border-line bg-soft text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="w-12 px-3 py-2.5 font-semibold">#</th>
            <th className="px-3 py-2.5 font-semibold">Nama Siswa</th>
            <th className="w-32 px-3 py-2.5 font-semibold">NIS</th>
            {editable ? <th className="w-20 px-3 py-2.5 text-right font-semibold">Aksi</th> : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-line bg-white">
          {students.map((s, index) => {
            const isRemoving = removingId === s.id;
            return (
              <tr key={s.id} className="hover:bg-soft/60">
                <td className="px-3 py-2 text-xs text-muted">{index + 1}</td>
                <td className="px-3 py-2 font-medium text-ink">{s.fullName}</td>
                <td className="px-3 py-2 font-mono text-xs text-muted">{s.nis}</td>
                {editable ? (
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      disabled={isRemoving}
                      onClick={() => handleRemove(s)}
                      className="rounded-full px-2.5 py-0.5 text-xs font-medium text-alfa hover:bg-alfa-soft disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
                    >
                      {isRemoving ? '…' : 'Hapus'}
                    </button>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── Mode kelola: Input Sekaligus (Tempel/CSV) + Satu per Satu ──────────────── */

function EditRosterForms({
  classId,
  onMutated,
  onNotify,
}: {
  classId: string;
  onMutated: () => void;
  onNotify: (notice: { tone: 'success' | 'error'; message: string }) => void;
}) {
  const [tab, setTab] = useState<'bulk' | 'manual'>('bulk');
  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-full border border-line bg-white p-1 text-xs sm:text-sm">
        <button
          type="button"
          aria-pressed={tab === 'bulk'}
          onClick={() => setTab('bulk')}
          className={
            tab === 'bulk'
              ? 'rounded-full bg-primary-soft px-3.5 py-1 font-medium text-primary'
              : 'rounded-full px-3.5 py-1 text-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal'
          }
        >
          Input Sekaligus (Tempel / CSV)
        </button>
        <button
          type="button"
          aria-pressed={tab === 'manual'}
          onClick={() => setTab('manual')}
          className={
            tab === 'manual'
              ? 'rounded-full bg-primary-soft px-3.5 py-1 font-medium text-primary'
              : 'rounded-full px-3.5 py-1 text-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal'
          }
        >
          Satu per Satu
        </button>
      </div>

      {tab === 'bulk' ? (
        <BulkRosterForm classId={classId} onMutated={onMutated} onNotify={onNotify} />
      ) : (
        <ManualRosterForm classId={classId} onMutated={onMutated} onNotify={onNotify} />
      )}
    </div>
  );
}

function BulkRosterForm({
  classId,
  onMutated,
  onNotify,
}: {
  classId: string;
  onMutated: () => void;
  onNotify: (notice: { tone: 'success' | 'error'; message: string }) => void;
}) {
  const [text, setText] = useState('');
  const [rejected, setRejected] = useState<{ line: number; reason: string }[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [pending, startImport] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const preview = useMemo(() => {
    if (!text.trim()) return { total: 0, valid: 0, invalid: 0 };
    const rows = parseRosterText(text);
    let valid = 0;
    for (const r of rows) {
      if (parseStudentRow(r).valid) valid += 1;
    }
    return { total: rows.length, valid, invalid: rows.length - valid };
  }, [text]);

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setText(String(reader.result ?? ''));
      setRejected([]);
    };
    reader.readAsText(file);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text.trim()) return;
    const fd = new FormData();
    fd.set('classId', classId);
    fd.set('text', text);

    startImport(async () => {
      const res = await importRosterAction(ROSTER_INIT, fd);
      if (res.status === 'ok') {
        setText('');
        setFileName(null);
        setRejected(res.summary?.rejected ?? []);
        onNotify({ tone: 'success', message: res.message ?? 'Daftar siswa berhasil diimpor.' });
        onMutated();
      } else {
        onNotify({ tone: 'error', message: res.message ?? 'Gagal mengimpor daftar siswa.' });
      }
    });
  }

  const exceedsMax = preview.total > MAX_ROSTER_ROWS;

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="bulk-roster-text" className="text-sm font-medium text-ink">
            Daftar Siswa (NIS, Nama)
          </label>
          <button
            type="button"
            onClick={downloadCsvTemplate}
            className="text-xs font-medium text-teal hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
          >
            ↓ Unduh Contoh CSV
          </button>
        </div>
        <textarea
          id="bulk-roster-text"
          name="text"
          rows={5}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (rejected.length > 0) setRejected([]);
          }}
          placeholder={'12345, Budi Santoso\n12346, Siti Aminah'}
          className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
        />
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted">
            Format <code>NIS, Nama</code> (mendukung koma, titik koma Excel, atau tab; baris
            header otomatis dilewati).
          </span>
          {preview.total > 0 ? (
            exceedsMax ? (
              <span className="font-medium text-alfa">
                {preview.total} baris (melebihi batas {MAX_ROSTER_ROWS})
              </span>
            ) : preview.invalid > 0 ? (
              <span className="font-medium text-izin">
                {preview.valid} valid · {preview.invalid} baris perlu diperiksa
              </span>
            ) : (
              <span className="font-medium text-hadir">
                ✓ {preview.valid} siswa siap diimpor
              </span>
            )
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-xs font-medium text-ink">Atau pilih berkas CSV / TXT</p>
          <p className="truncate text-[11px] text-muted">
            {fileName ? `Dipilih: ${fileName}` : 'Simpan dari Excel atau Google Sheets sebagai CSV'}
          </p>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.tsv,.txt"
          onChange={onFile}
          className="hidden"
          aria-label="Pilih file CSV daftar siswa"
        />
        <button
          type="button"
          disabled={pending}
          onClick={() => fileInputRef.current?.click()}
          className="shrink-0 rounded-full border border-line px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-soft disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
        >
          Pilih File CSV
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={pending || preview.valid === 0 || exceedsMax}
          className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
        >
          {pending
            ? 'Mengimpor…'
            : preview.valid > 0
              ? `Impor ${preview.valid} Siswa`
              : 'Impor Daftar Siswa'}
        </button>
        {text.trim() ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setText('');
              setFileName(null);
              setRejected([]);
            }}
            className="rounded-full border border-line bg-white px-4 py-2 text-xs font-medium text-muted hover:bg-soft hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
          >
            Bersihkan
          </button>
        ) : null}
      </div>

      {rejected.length > 0 ? (
        <div className="rounded-xl border border-alfa/20 bg-alfa-soft p-3">
          <p className="mb-1 text-xs font-semibold text-alfa">
            Baris ditolak ({rejected.length}):
          </p>
          <ul className="space-y-0.5 text-xs text-ink">
            {rejected.map((r) => (
              <li key={r.line}>
                Baris {r.line}: {r.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </form>
  );
}

function ManualRosterForm({
  classId,
  onMutated,
  onNotify,
}: {
  classId: string;
  onMutated: () => void;
  onNotify: (notice: { tone: 'success' | 'error'; message: string }) => void;
}) {
  const [nis, setNis] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startAdd] = useTransition();
  const nisRef = useRef<HTMLInputElement>(null);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedNis = nis.trim();
    const trimmedName = fullName.trim();
    if (!trimmedNis || !trimmedName) return;

    setError(null);
    const fd = new FormData();
    fd.set('classId', classId);
    fd.set('nis', trimmedNis);
    fd.set('fullName', trimmedName);

    startAdd(async () => {
      const res = await addStudentManualAction(INIT, fd);
      if (res.status === 'ok') {
        setNis('');
        setFullName('');
        nisRef.current?.focus();
        onNotify({ tone: 'success', message: res.message ?? 'Siswa berhasil ditambahkan.' });
        onMutated();
      } else {
        setError(res.message ?? 'Gagal menambahkan siswa.');
        onNotify({ tone: 'error', message: res.message ?? 'Gagal menambahkan siswa.' });
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {error ? <Toast tone="error" message={error} onDismiss={() => setError(null)} /> : null}
      <div className="grid gap-3 sm:grid-cols-[11rem_1fr]">
        <div>
          <label htmlFor="manual-nis" className="mb-1 block text-xs font-medium text-ink">
            NIS
          </label>
          <input
            ref={nisRef}
            id="manual-nis"
            name="nis"
            type="text"
            value={nis}
            onChange={(e) => setNis(e.target.value)}
            placeholder="Contoh: 36001"
            required
            className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
          />
        </div>
        <div>
          <label htmlFor="manual-fullname" className="mb-1 block text-xs font-medium text-ink">
            Nama Lengkap
          </label>
          <input
            id="manual-fullname"
            name="fullName"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Contoh: Budi Santoso"
            required
            className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
          />
        </div>
      </div>
      <button
        type="submit"
        disabled={pending || !nis.trim() || !fullName.trim()}
        className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
      >
        {pending ? 'Menyimpan…' : '+ Tambah Siswa'}
      </button>
    </form>
  );
}
