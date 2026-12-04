'use server';

import { revalidatePath } from 'next/cache';
import { ZodError } from 'zod';

import { requireSession } from '@/lib/auth/guard';
import {
  ClassError,
  createClass,
  deleteClass,
  listStudents,
  renameClass,
  type ClassStudent,
} from '@/lib/domain/class-service';
import {
  addStudentManual,
  importRoster,
  removeStudent,
  RosterError,
  type RosterSummary,
} from '@/lib/domain/roster-service';
/**
 * Server Actions Kelas (T02). Semua diawali
 * requireSession({ requireRole: 'teacher' }), lalu memanggil service, dan
 * ditutup revalidatePath. Penjadwalan sesi berada di /teacher/sesi/actions.ts.
 */
export interface TeacherFormState {
  status: 'idle' | 'ok' | 'error';
  message?: string;
  /** Diisi saat `createClassAction` sukses agar UI bisa langsung memilih kelas baru. */
  createdClassId?: string;
}

/** State khusus impor roster: membawa ringkasan untuk ditampilkan. */
export interface RosterFormState extends TeacherFormState {
  summary?: RosterSummary;
}

function revalidateTeacherViews() {
  revalidatePath('/teacher/kelas');
  revalidatePath('/teacher/sesi');
  revalidatePath('/teacher/presensi');
  revalidatePath('/teacher');
}

function toTeacherError(action: string, err: unknown, fallback: string): TeacherFormState {
  if (err instanceof ClassError || err instanceof RosterError) {
    return { status: 'error', message: err.message };
  }
  if (err instanceof ZodError) {
    return { status: 'error', message: err.issues[0]?.message ?? fallback };
  }
  console.error(`[teacher-kelas] ${action} failed:`, err);
  return { status: 'error', message: fallback };
}

export async function createClassAction(
  _prev: TeacherFormState,
  formData: FormData,
): Promise<TeacherFormState> {
  const claims = await requireSession({ requireRole: 'teacher' });
  const name = String(formData.get('name') ?? '').trim();
  const gradeLevel = String(formData.get('gradeLevel') ?? '').trim();
  const materialId = String(formData.get('materialId') ?? '').trim();

  try {
    const createdClassId = await createClass(claims, {
      name,
      gradeLevel: gradeLevel || undefined,
      materialId: materialId || undefined,
    });
    revalidateTeacherViews();
    return { status: 'ok', message: `Kelas "${name}" berhasil dibuat.`, createdClassId };
  } catch (err) {
    return toTeacherError('createClassAction', err, 'Gagal membuat kelas. Silakan coba lagi.');
  }
}

export async function renameClassAction(
  classId: string,
  name: string,
): Promise<TeacherFormState> {
  const claims = await requireSession({ requireRole: 'teacher' });
  const cid = classId.trim();
  const nextName = name.trim();
  if (!cid) {
    return { status: 'error', message: 'Pilih kelas terlebih dahulu.' };
  }
  try {
    await renameClass(claims, cid, nextName);
    revalidateTeacherViews();
    return { status: 'ok', message: `Nama kelas diubah menjadi "${nextName}".` };
  } catch (err) {
    return toTeacherError('renameClassAction', err, 'Gagal mengubah nama kelas. Silakan coba lagi.');
  }
}

export async function deleteClassAction(classId: string): Promise<TeacherFormState> {
  const claims = await requireSession({ requireRole: 'teacher' });
  const cid = classId.trim();
  if (!cid) {
    return { status: 'error', message: 'Pilih kelas terlebih dahulu.' };
  }
  try {
    await deleteClass(claims, cid);
    revalidateTeacherViews();
    return { status: 'ok', message: 'Kelas berhasil dihapus.' };
  } catch (err) {
    return toTeacherError('deleteClassAction', err, 'Gagal menghapus kelas. Silakan coba lagi.');
  }
}

export async function importRosterAction(
  _prev: RosterFormState,
  formData: FormData,
): Promise<RosterFormState> {
  const claims = await requireSession({ requireRole: 'teacher' });
  const classId = String(formData.get('classId') ?? '').trim();
  const text = String(formData.get('text') ?? '');

  if (!classId) {
    return { status: 'error', message: 'Pilih kelas terlebih dahulu.' };
  }
  if (!text.trim()) {
    return { status: 'error', message: 'Tempel daftar siswa atau pilih file CSV terlebih dahulu.' };
  }

  try {
    const summary = await importRoster(claims, classId, { text });
    revalidateTeacherViews();
    if (summary.total === 0) {
      return { status: 'error', message: 'Tidak ada baris data siswa yang ditemukan.' };
    }
    return {
      status: 'ok',
      message:
        summary.rejected.length === 0
          ? `${summary.saved} siswa berhasil diimpor.`
          : `Impor selesai: ${summary.saved} tersimpan, ${summary.rejected.length} ditolak dari ${summary.total} baris.`,
      summary,
    };
  } catch (err) {
    return toTeacherError(
      'importRosterAction',
      err,
      'Gagal mengimpor daftar siswa. Silakan coba lagi.',
    );
  }
}

export async function addStudentManualAction(
  _prev: TeacherFormState,
  formData: FormData,
): Promise<TeacherFormState> {
  const claims = await requireSession({ requireRole: 'teacher' });
  const classId = String(formData.get('classId') ?? '').trim();
  const nis = String(formData.get('nis') ?? '').trim();
  const fullName = String(formData.get('fullName') ?? '').trim();

  if (!classId) {
    return { status: 'error', message: 'Pilih kelas terlebih dahulu.' };
  }

  try {
    await addStudentManual(claims, classId, nis, fullName);
    revalidateTeacherViews();
    return { status: 'ok', message: `Siswa "${fullName}" berhasil ditambahkan.` };
  } catch (err) {
    return toTeacherError(
      'addStudentManualAction',
      err,
      'Gagal menambahkan siswa. Silakan coba lagi.',
    );
  }
}

/**
 * Menghapus satu siswa dari kelas. Dipanggil langsung (argumen posisional) dari
 * handler onClick pada panel kanan, bukan via (prev, FormData).
 */
export async function removeStudentAction(
  classId: string,
  studentId: string,
): Promise<TeacherFormState> {
  const claims = await requireSession({ requireRole: 'teacher' });
  const cid = classId.trim();
  const sid = studentId.trim();

  if (!cid) {
    return { status: 'error', message: 'Pilih kelas terlebih dahulu.' };
  }
  if (!sid) {
    return { status: 'error', message: 'Siswa tidak valid.' };
  }

  try {
    await removeStudent(claims, cid, sid);
    revalidateTeacherViews();
    return { status: 'ok', message: 'Siswa berhasil dihapus.' };
  } catch (err) {
    return toTeacherError('removeStudentAction', err, 'Gagal menghapus siswa. Silakan coba lagi.');
  }
}

/**
 * Memuat daftar siswa untuk kelas terpilih. Dipanggil dari panel kanan saat
 * sebuah kelas diklik atau setelah mutasi (impor/tambah/hapus).
 */
export async function getStudentsAction(classId: string): Promise<ClassStudent[]> {
  const claims = await requireSession({ requireRole: 'teacher' });
  const cid = classId.trim();
  if (!cid) return [];
  return listStudents(claims, cid);
}

