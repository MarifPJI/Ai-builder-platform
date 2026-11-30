/**
 * `teacher-ranking-service` — Peringkat Progres Sekolah untuk dashboard Guru.
 *
 * Guru hanya boleh membaca data sekolahnya sendiri (RLS). Angka ringkas semua
 * sekolah diambil lewat fungsi DB `teacher_progress_ranking()` (migrasi 0023,
 * SECURITY DEFINER) yang HANYA mengembalikan agregat non-sensitif. Aturan
 * peringkat dihitung di `rankSchools` (progress-calc) — sama dengan Dashboard Admin.
 *
 * Tidak ada school_id sekolah lain yang dikirim ke browser.
 */

import 'server-only';

import type { PoolClient } from 'pg';

import type { SessionClaims } from '@/lib/auth/types';
import { withTenantTransaction } from '@/lib/db/tenant-transaction';

import { isTestSchool, rankSchools, type RankedSchool } from './progress-calc';
import { teacherSchoolId } from './tenant-scope';

export interface TeacherRanking {
  rows: RankedSchool[];
  /** Posisi sekolah Guru; null bila sekolahnya tidak diperingkat (mis. uji coba). */
  own: { rank: number; total: number; covered: number; target: number; percent: number } | null;
  /** Sekolah Guru adalah sekolah uji coba (tidak masuk peringkat). */
  ownIsTest: boolean;
}

interface RankingDbRow {
  school_name: string;
  lessons_per_class: number[] | null;
  class_count: number;
  student_count: number;
  is_own: boolean;
}

export async function getTeacherRanking(claims: SessionClaims): Promise<TeacherRanking> {
  teacherSchoolId(claims); // tolak bila bukan Guru dengan sekolah valid
  const dbRows = await withTenantTransaction(claims, async (tx: PoolClient) => {
    const res = await tx.query<RankingDbRow>(
      `SELECT school_name, lessons_per_class, class_count, student_count, is_own
         FROM public.teacher_progress_ranking()`,
    );
    return res.rows;
  });

  const input = dbRows.map((r) => ({
    schoolName: r.school_name,
    lessonsPerClass: (r.lessons_per_class ?? []).map(Number),
    classCount: Number(r.class_count ?? 0),
    studentCount: Number(r.student_count ?? 0),
    isOwn: r.is_own === true,
  }));

  const rows = rankSchools(input);
  const ownRow = rows.find((r) => r.isOwn);
  const ownInput = input.find((r) => r.isOwn);

  return {
    rows,
    own: ownRow
      ? {
          rank: ownRow.rank,
          total: rows.length,
          covered: ownRow.covered,
          target: ownRow.target,
          percent: ownRow.percent,
        }
      : null,
    ownIsTest: ownInput ? isTestSchool(ownInput.schoolName) : false,
  };
}
