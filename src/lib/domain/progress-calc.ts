/**
 * Perhitungan progres mengajar sekolah (modul MURNI, tanpa DB) — dipakai
 * Dashboard Admin dan ekspor Excel.
 *
 * Target program: setiap sekolah mengajar minimal 3 KELAS, dan setiap kelas
 * menuntaskan 10 PELAJARAN (Materi terbit). Satu pelajaran boleh lebih dari satu
 * sesi, tetapi dihitung SEKALI per kelas.
 *
 * Progres sekolah = jumlah pelajaran tuntas di 3 kelas TERBAIK (masing-masing
 * maks. 10) ÷ 30. Kelas ke-4 dst. tetap tampil di tabel tetapi tidak membuat
 * progres melewati 100%.
 */

export const CLASS_TARGET = 3;
export const LESSONS_PER_CLASS = 10;
export const LESSON_TARGET_TOTAL = CLASS_TARGET * LESSONS_PER_CLASS;

/** Nama sekolah uji coba (huruf kecil) — tampil di tabel, tidak masuk angka nasional. */
export const TEST_SCHOOL_NAMES = ['sman 10 samarinda'] as const;

export function isTestSchool(name: string): boolean {
  return (TEST_SCHOOL_NAMES as readonly string[]).includes(name.trim().toLowerCase());
}

export interface SchoolProgress {
  /** Pelajaran tuntas yang dihitung (3 kelas terbaik, maks. 10 per kelas). */
  covered: number;
  target: number;
  /** 0..100, dibulatkan. */
  percent: number;
  /** Kelas yang sudah menuntaskan 10 pelajaran. */
  classesAtTarget: number;
  achieved: boolean;
}

/** @param completedPerClass jumlah pelajaran tuntas untuk tiap kelas sekolah. */
export function schoolProgress(completedPerClass: readonly number[]): SchoolProgress {
  const capped = completedPerClass.map((n) =>
    Math.min(Math.max(Number.isFinite(n) ? Math.floor(n) : 0, 0), LESSONS_PER_CLASS),
  );
  const covered = [...capped]
    .sort((a, b) => b - a)
    .slice(0, CLASS_TARGET)
    .reduce((sum, n) => sum + n, 0);
  return {
    covered,
    target: LESSON_TARGET_TOTAL,
    percent: Math.round((covered / LESSON_TARGET_TOTAL) * 100),
    classesAtTarget: capped.filter((n) => n >= LESSONS_PER_CLASS).length,
    achieved: covered >= LESSON_TARGET_TOTAL,
  };
}

/** Masukan peringkat: satu baris per sekolah (agregat, tanpa data pribadi). */
export interface RankingInput {
  schoolName: string;
  lessonsPerClass: readonly number[];
  classCount: number;
  studentCount: number;
  isOwn: boolean;
}

export interface RankedSchool {
  /** Peringkat kompetisi standar: nilai sama → peringkat sama (1, 2, 2, 4). */
  rank: number;
  schoolName: string;
  covered: number;
  target: number;
  percent: number;
  classCount: number;
  studentCount: number;
  isOwn: boolean;
}

/**
 * Peringkat sekolah: pelajaran tuntas (3 kelas terbaik) ↓, lalu jumlah kelas ↓,
 * lalu jumlah siswa ↓. Sekolah uji coba dikeluarkan. Nama sekolah hanya untuk
 * urutan tampilan bila seri (tidak memengaruhi nomor peringkat).
 */
export function rankSchools(rows: readonly RankingInput[]): RankedSchool[] {
  const scored = rows
    .filter((r) => !isTestSchool(r.schoolName))
    .map((r) => {
      const p = schoolProgress(r.lessonsPerClass);
      return {
        schoolName: r.schoolName,
        covered: p.covered,
        target: p.target,
        percent: p.percent,
        classCount: Math.max(0, Math.floor(r.classCount) || 0),
        studentCount: Math.max(0, Math.floor(r.studentCount) || 0),
        isOwn: r.isOwn,
      };
    })
    .sort(
      (a, b) =>
        b.covered - a.covered ||
        b.classCount - a.classCount ||
        b.studentCount - a.studentCount ||
        a.schoolName.localeCompare(b.schoolName, 'id'),
    );

  const ranked: RankedSchool[] = [];
  scored.forEach((row, index) => {
    const prev = scored[index - 1];
    const prevRank = ranked[index - 1]?.rank;
    const tied =
      prev !== undefined &&
      prevRank !== undefined &&
      prev.covered === row.covered &&
      prev.classCount === row.classCount &&
      prev.studentCount === row.studentCount;
    ranked.push({ ...row, rank: tied ? prevRank : index + 1 });
  });
  return ranked;
}

/** Persentase aman (0 bila penyebut 0), dibulatkan. */
export function ratioPercent(part: number, whole: number): number | null {
  if (!whole) return null;
  return Math.round((part / whole) * 100);
}
