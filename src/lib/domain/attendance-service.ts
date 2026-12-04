/**
 * `attendance-service` — domain service presensi, jurnal, dan foto dokumentasi
 * sesi (T06B, fitur teacher-ui).
 *
 * Kontrak (design.md §2.7):
 *   listAttendance(claims, sessionId)                         -> AttendanceRow[]
 *   saveAttendance(claims, sessionId, entries)                -> void
 *   saveJournal(claims, sessionId, notes)                     -> void
 *   requestSessionPhotoUpload(claims, sessionId, contentType) -> PresignPutResult
 *   confirmSessionPhoto(claims, sessionId, s3Bucket, s3Key)   -> void
 *
 * KONTRAK SESI: service MENERIMA `claims` yang SUDAH terverifikasi dan TIDAK
 * memanggil `requireSession` sendiri (dilakukan di Server Action pemanggil).
 *
 * Semua operasi DB berjalan melalui `withTenantTransaction(claims, ...)` di
 * bawah RLS (0014). `school_id` SELALU diturunkan dari baris sesi yang dimiliki,
 * tidak pernah dari input klien. Query memakai parameterisasi (`$1`) — tanpa
 * interpolasi string.
 *
 * "Belum ditandai" = ketiadaan baris `session_attendance` (Decision 2), bukan
 * nilai sentinel; `status` di DB hanya menyimpan empat nilai nyata.
 */

import 'server-only';

import type { PoolClient } from 'pg';

import type { SessionClaims } from '@/lib/auth/types';
import { withTenantTransaction } from '@/lib/db/tenant-transaction';
import {
  deleteObject,
  presignGet,
  presignPutImage,
  type ImageContentType,
  type PresignPutResult,
} from '@/lib/s3/presign';
import {
  attendanceEntriesSchema,
  type AttendanceStatus,
} from '@/lib/validation/attendance';

import { teacherSchoolId } from './tenant-scope';

/** Error domain presensi; memisahkan kegagalan domain dari error DB biasa. */
export class AttendanceError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'AttendanceError';
  }
}

/** Baris presensi per siswa pada satu sesi (`status === null` = belum ditandai). */
export interface AttendanceRow {
  studentId: string;
  nis: string;
  fullName: string;
  status: AttendanceStatus | null;
}

/** Satu entri presensi yang akan disimpan (siswa + status). */
export interface AttendanceEntry {
  studentId: string;
  status: AttendanceStatus;
}

/** Foto dokumentasi sesi (s3Key mentah, belum dipresign). */
export interface TeacherSessionPhoto {
  id: string;
  s3Key: string;
  createdAt: Date;
}

/** Foto dokumentasi sesi siap tampil di klien (URL presigned + timestamp ISO). */
export interface PresignedTeacherPhoto {
  id: string;
  url: string;
  createdAt: string;
}

/** Konteks lengkap satu sesi untuk layar Presensi & Jurnal Guru. */
export interface TeacherSessionPresensiData {
  sessionId: string;
  sessionName: string;
  className: string;
  scheduledAt: Date;
  hasAttendance: boolean;
  lastSavedAt: Date | null;
  /** True bila belum pernah diisi ATAU masih pada hari yang sama (WIB). */
  canEdit: boolean;
  rows: AttendanceRow[];
  journalNotes: string | null;
  photos: TeacherSessionPhoto[];
}

/** Pesan error baku saat guru mencoba mengubah sesi lewat hari yang sama (WIB). */
const LOCKED_SAME_DAY_MSG =
  'Presensi & dokumentasi hanya dapat diubah pada hari yang sama (WIB). Hubungi Admin jika perlu koreksi.';

/** Pola UUID dasar untuk mencegah error cast PostgreSQL saat param URL rusak. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Predikat SQL (sisi server, WIB Asia/Jakarta) apakah sesi masih boleh
 * ditulis oleh Guru:
 *  - belum memiliki baris presensi (pengisian pertama selalu diizinkan), ATAU
 *  - jadwal sesi (`scheduled_at`) jatuh pada hari ini (WIB), ATAU
 *  - presensi pertama kali disimpan (`min(created_at)`) pada hari ini (WIB).
 */
const CAN_EDIT_TODAY_SQL = `(
  NOT EXISTS(
    SELECT 1 FROM session_attendance a
     WHERE a.session_id = sess.id AND a.school_id = sess.school_id
  )
  OR (sess.scheduled_at AT TIME ZONE 'Asia/Jakarta')::date
       = (now() AT TIME ZONE 'Asia/Jakarta')::date
  OR (
    SELECT (min(a.created_at) AT TIME ZONE 'Asia/Jakarta')::date
      FROM session_attendance a
     WHERE a.session_id = sess.id AND a.school_id = sess.school_id
  ) = (now() AT TIME ZONE 'Asia/Jakarta')::date
)`;

/** Memastikan sesi dimiliki sekolah Guru dan masih dapat diedit hari ini (WIB). */
async function assertEditableToday(
  tx: PoolClient,
  sessionId: string,
  schoolId: string,
): Promise<void> {
  if (!UUID_RE.test(sessionId)) {
    throw new AttendanceError('Sesi tidak ditemukan atau bukan milik sekolah Anda.');
  }
  const check = await tx.query<{ can_edit: boolean }>(
    `SELECT ${CAN_EDIT_TODAY_SQL} AS can_edit
       FROM class_sessions sess
      WHERE sess.id = $1 AND sess.school_id = $2
      LIMIT 1`,
    [sessionId, schoolId],
  );
  const row = check.rows[0];
  if (!row) {
    throw new AttendanceError('Sesi tidak ditemukan atau bukan milik sekolah Anda.');
  }
  if (!row.can_edit) {
    throw new AttendanceError(LOCKED_SAME_DAY_MSG);
  }
}

/** Bentuk baris mentah hasil `listAttendance` (snake_case dari `pg`). */
interface AttendanceQueryRow {
  student_id: string;
  nis: string;
  full_name: string;
  status: AttendanceStatus | null;
}

/**
 * Mengambil seluruh data sesi untuk layar Presensi & Jurnal Guru dalam satu
 * transaksi tenant: meta sesi, status edit hari ini (WIB), daftar siswa + status
 * presensi, catatan jurnal tersimpan, dan daftar foto dokumentasi.
 */
export async function getSessionPresensiData(
  claims: SessionClaims,
  sessionId: string,
): Promise<TeacherSessionPresensiData> {
  if (!UUID_RE.test(sessionId)) {
    throw new AttendanceError('Sesi tidak ditemukan atau bukan milik sekolah Anda.');
  }
  const schoolId = teacherSchoolId(claims);
  return withTenantTransaction(claims, async (tx: PoolClient) => {
    const metaRes = await tx.query<{
      id: string;
      name: string;
      class_name: string;
      scheduled_at: Date;
      has_attendance: boolean;
      last_saved_at: Date | null;
      can_edit: boolean;
    }>(
      `SELECT sess.id,
              sess.name,
              c.name AS class_name,
              sess.scheduled_at,
              EXISTS(
                SELECT 1 FROM session_attendance a
                 WHERE a.session_id = sess.id AND a.school_id = sess.school_id
              ) AS has_attendance,
              NULLIF(
                GREATEST(
                  COALESCE(
                    (SELECT max(a.updated_at) FROM session_attendance a
                      WHERE a.session_id = sess.id AND a.school_id = sess.school_id),
                    '-infinity'::timestamptz
                  ),
                  COALESCE(
                    (SELECT j.updated_at FROM session_journals j
                      WHERE j.session_id = sess.id AND j.school_id = sess.school_id
                      LIMIT 1),
                    '-infinity'::timestamptz
                  )
                ),
                '-infinity'::timestamptz
              ) AS last_saved_at,
              ${CAN_EDIT_TODAY_SQL} AS can_edit
         FROM class_sessions sess
         JOIN classes c ON c.id = sess.class_id AND c.school_id = sess.school_id
        WHERE sess.id = $1 AND sess.school_id = $2
        LIMIT 1`,
      [sessionId, schoolId],
    );

    const meta = metaRes.rows[0];
    if (!meta) {
      throw new AttendanceError('Sesi tidak ditemukan atau bukan milik sekolah Anda.');
    }

    const studentsRes = await tx.query<AttendanceQueryRow>(
      `SELECT cs.id AS student_id, cs.nis, cs.full_name, sa.status
         FROM class_sessions sess
         JOIN class_students cs ON cs.class_id = sess.class_id AND cs.school_id = sess.school_id
         LEFT JOIN session_attendance sa
                ON sa.session_id = sess.id AND sa.student_id = cs.id
        WHERE sess.id = $1 AND sess.school_id = $2
        ORDER BY cs.full_name ASC`,
      [sessionId, schoolId],
    );

    const journalRes = await tx.query<{ notes: string | null }>(
      `SELECT notes
         FROM session_journals
        WHERE session_id = $1 AND school_id = $2
        LIMIT 1`,
      [sessionId, schoolId],
    );

    const photosRes = await tx.query<{ id: string; s3_key: string; created_at: Date }>(
      `SELECT id, s3_key, created_at
         FROM session_photos
        WHERE session_id = $1 AND school_id = $2
        ORDER BY created_at DESC`,
      [sessionId, schoolId],
    );

    return {
      sessionId: meta.id,
      sessionName: meta.name,
      className: meta.class_name,
      scheduledAt: meta.scheduled_at,
      hasAttendance: meta.has_attendance,
      lastSavedAt: meta.last_saved_at,
      canEdit: meta.can_edit,
      rows: studentsRes.rows.map((row) => ({
        studentId: row.student_id,
        nis: row.nis,
        fullName: row.full_name,
        status: row.status,
      })),
      journalNotes: journalRes.rows[0]?.notes ?? null,
      photos: photosRes.rows.map((p) => ({
        id: p.id,
        s3Key: p.s3_key,
        createdAt: p.created_at,
      })),
    };
  });
}

/** Menerbitkan presigned GET URL untuk daftar foto sesi milik Guru. */
export async function presignTeacherSessionPhotos(
  photos: TeacherSessionPhoto[],
): Promise<PresignedTeacherPhoto[]> {
  return Promise.all(
    photos.map(async (photo) => ({
      id: photo.id,
      url: await presignGet(photo.s3Key),
      createdAt: photo.createdAt.toISOString(),
    })),
  );
}

/**
 * Mengembalikan daftar seluruh siswa pada kelas sesi beserta status presensinya
 * (LEFT JOIN; siswa belum ditandai ber-`status === null`).
 *
 * Kepemilikan sesi dipaksakan RLS; untuk pesan error yang presisi, service lebih
 * dulu memeriksa `SELECT 1 FROM class_sessions WHERE id = $1` — sesi hilang/bukan
 * milik sekolah → `AttendanceError`.
 */
export async function listAttendance(
  claims: SessionClaims,
  sessionId: string,
): Promise<AttendanceRow[]> {
  const schoolId = teacherSchoolId(claims);
  return withTenantTransaction(claims, async (tx: PoolClient) => {
    const owned = await tx.query(
      `SELECT 1 FROM class_sessions WHERE id = $1 AND school_id = $2 LIMIT 1`,
      [sessionId, schoolId],
    );
    if (owned.rowCount === null || owned.rowCount === 0) {
      throw new AttendanceError('Sesi tidak ditemukan atau bukan milik sekolah Anda.');
    }

    const result = await tx.query<AttendanceQueryRow>(
      `SELECT cs.id AS student_id, cs.nis, cs.full_name, sa.status
         FROM class_sessions sess
         JOIN class_students cs ON cs.class_id = sess.class_id AND cs.school_id = sess.school_id
         LEFT JOIN session_attendance sa
                ON sa.session_id = sess.id AND sa.student_id = cs.id
        WHERE sess.id = $1 AND sess.school_id = $2
        ORDER BY cs.full_name ASC`,
      [sessionId, schoolId],
    );

    return result.rows.map((row) => ({
      studentId: row.student_id,
      nis: row.nis,
      fullName: row.full_name,
      status: row.status,
    }));
  });
}

/**
 * Menyimpan presensi secara idempoten (upsert set-based satu statement).
 *
 * Validasi bentuk via `attendanceEntriesSchema.parse`, verifikasi kepemilikan
 * sesi, lalu upsert semua entri dalam satu `INSERT ... SELECT ... unnest(...)`
 * dengan `ON CONFLICT (session_id, student_id) DO UPDATE`. `school_id` diambil
 * dari baris sesi (bukan input). Jika `rowCount < entries.length`, ada entri
 * yang merujuk siswa di luar kelas sesi (atau sesi tak dimiliki) → lempar
 * `AttendanceError` dan transaksi di-rollback (tanpa tulis parsial/asing).
 */
export async function saveAttendance(
  claims: SessionClaims,
  sessionId: string,
  entries: AttendanceEntry[],
): Promise<void> {
  const parsed = attendanceEntriesSchema.parse(entries);
  const schoolId = teacherSchoolId(claims);

  await withTenantTransaction(claims, async (tx: PoolClient) => {
    await assertEditableToday(tx, sessionId, schoolId);

    if (parsed.length === 0) {
      return;
    }

    const studentIds = parsed.map((e) => e.studentId);
    const statuses = parsed.map((e) => e.status);

    const result = await tx.query(
      `INSERT INTO session_attendance (session_id, student_id, school_id, status)
       SELECT sess.id, cs.id, sess.school_id, e.status
         FROM class_sessions sess
         JOIN unnest($2::uuid[], $3::text[]) AS e(student_id, status) ON TRUE
         JOIN class_students cs ON cs.class_id = sess.class_id AND cs.id = e.student_id
                                AND cs.school_id = sess.school_id
        WHERE sess.id = $1 AND sess.school_id = $4
       ON CONFLICT (session_id, student_id)
       DO UPDATE SET status = EXCLUDED.status, updated_at = now()`,
      [sessionId, studentIds, statuses, schoolId],
    );

    if (result.rowCount === null || result.rowCount < parsed.length) {
      throw new AttendanceError('Sebagian siswa tidak terdaftar di kelas sesi ini.');
    }
  });
}

/**
 * Menyimpan satu catatan jurnal per sesi (upsert pada `UNIQUE (session_id)`).
 * `notes` boleh `null` (textarea opsional). `school_id` diambil dari baris sesi.
 * Dibatasi pada hari yang sama (WIB) setelah presensi tersimpan.
 */
export async function saveJournal(
  claims: SessionClaims,
  sessionId: string,
  notes: string | null,
): Promise<void> {
  const schoolId = teacherSchoolId(claims);
  await withTenantTransaction(claims, async (tx: PoolClient) => {
    await assertEditableToday(tx, sessionId, schoolId);

    const result = await tx.query(
      `INSERT INTO session_journals (session_id, school_id, notes)
       SELECT sess.id, sess.school_id, $2 FROM class_sessions sess
        WHERE sess.id = $1 AND sess.school_id = $3
       ON CONFLICT (session_id) DO UPDATE SET notes = EXCLUDED.notes, updated_at = now()
        WHERE session_journals.school_id = $3`,
      [sessionId, notes, schoolId],
    );
    if (result.rowCount === null || result.rowCount === 0) {
      throw new AttendanceError('Sesi tidak ditemukan atau bukan milik sekolah Anda.');
    }
  });
}

/**
 * Menerbitkan Presigned PUT URL untuk unggah foto dokumentasi sesi ke bucket
 * privat dengan prefix `sessions/<sessionId>`. Memvalidasi `contentType`,
 * kepemilikan sesi, dan jendela edit hari yang sama (WIB).
 */
export async function requestSessionPhotoUpload(
  claims: SessionClaims,
  sessionId: string,
  contentType: ImageContentType,
): Promise<PresignPutResult> {
  if (contentType !== 'image/jpeg') {
    throw new AttendanceError('Tipe berkas foto tidak didukung. Gunakan format JPEG.');
  }
  const schoolId = teacherSchoolId(claims);
  await withTenantTransaction(claims, async (tx: PoolClient) => {
    await assertEditableToday(tx, sessionId, schoolId);
  });
  return presignPutImage(contentType, `sessions/${sessionId}`);
}

/**
 * Mencatat baris `session_photos` setelah unggah S3 sukses, menurunkan
 * `school_id` dari baris sesi yang dimiliki dan memvalidasi jendela edit hari
 * yang sama (WIB). Mengembalikan metadata foto agar klien bisa langsung
 * menampilkan pratinjau tanpa memuat ulang halaman.
 */
export async function confirmSessionPhoto(
  claims: SessionClaims,
  sessionId: string,
  s3Bucket: string,
  s3Key: string,
): Promise<TeacherSessionPhoto> {
  const schoolId = teacherSchoolId(claims);
  return withTenantTransaction(claims, async (tx: PoolClient) => {
    await assertEditableToday(tx, sessionId, schoolId);

    const result = await tx.query<{ id: string; s3_key: string; created_at: Date }>(
      `INSERT INTO session_photos (session_id, school_id, s3_bucket, s3_key)
       SELECT sess.id, sess.school_id, $2, $3 FROM class_sessions sess
        WHERE sess.id = $1 AND sess.school_id = $4
       RETURNING id, s3_key, created_at`,
      [sessionId, s3Bucket, s3Key, schoolId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AttendanceError('Sesi tidak ditemukan atau bukan milik sekolah Anda.');
    }
    return {
      id: row.id,
      s3Key: row.s3_key,
      createdAt: row.created_at,
    };
  });
}

/**
 * Menghapus satu foto dokumentasi sesi milik Guru (dibatasi pada hari yang sama
 * WIB). Baris DB dihapus lebih dulu dalam transaksi tenant; penghapusan objek
 * di Supabase Storage dijalankan best-effort setelah COMMIT.
 */
export async function deleteSessionPhoto(
  claims: SessionClaims,
  sessionId: string,
  photoId: string,
): Promise<void> {
  if (!UUID_RE.test(photoId)) {
    throw new AttendanceError('Foto tidak ditemukan.');
  }
  const schoolId = teacherSchoolId(claims);
  const deleted = await withTenantTransaction(claims, async (tx: PoolClient) => {
    await assertEditableToday(tx, sessionId, schoolId);

    const res = await tx.query<{ s3_bucket: string; s3_key: string }>(
      `DELETE FROM session_photos
        WHERE id = $1 AND session_id = $2 AND school_id = $3
       RETURNING s3_bucket, s3_key`,
      [photoId, sessionId, schoolId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AttendanceError('Foto tidak ditemukan atau bukan milik sesi ini.');
    }
    return row;
  });

  // Pembersihan objek Storage bersifat best-effort (tidak menggagalkan hapus DB).
  await deleteObject(deleted.s3_bucket, deleted.s3_key).catch(() => undefined);
}
