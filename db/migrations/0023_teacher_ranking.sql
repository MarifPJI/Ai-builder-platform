-- Migration: 0023_teacher_ranking
-- Feature: Peringkat Progres Sekolah di dashboard Guru
-- Target: Supabase Postgres (jalankan di SQL Editor sebagai owner `postgres`)
--
-- Guru (role app_runtime + RLS teacher-scope) hanya dapat membaca data sekolahnya
-- sendiri. Peringkat butuh angka RINGKAS semua sekolah, jadi fungsi ini berjalan
-- dengan hak pemilik (SECURITY DEFINER) dan konteks admin SEMENTARA, tetapi
-- HANYA mengembalikan agregat non-sensitif:
--   school_name, lessons_per_class (pelajaran tuntas per kelas), class_count,
--   student_count, is_own (sekolah pemanggil).
-- Tidak ada school_id, nama guru, nama/NIS siswa, maupun detail presensi.
--
-- Definisi "pelajaran tuntas" SAMA dengan Dashboard Admin
-- (src/lib/domain/admin-progress-service.ts): sesi bertipe 'full'/'final' untuk
-- Materi TERBIT yang sudah berisi presensi; dihitung sekali per kelas.
-- Aturan peringkat & pengecualian sekolah uji coba dihitung di aplikasi
-- (src/lib/domain/progress-calc.ts) agar satu sumber kebenaran.
--
-- Keamanan:
--   * SET search_path tetap (cegah pembajakan search_path).
--   * Konteks `app.current_user_role` disetel ke 'admin' HANYA selama query di
--     dalam fungsi, lalu dikembalikan ke nilai pemanggil. (Supabase menolak
--     `SET app.current_user_role` pada definisi fungsi untuk non-superuser,
--     sehingga dipakai set_config di dalam badan fungsi.)
--     `app.current_school_id` TIDAK diubah → dipakai untuk is_own.
--   * EXECUTE dicabut dari PUBLIC/anon/authenticated (Supabase Data API tidak
--     bisa memanggilnya) dan HANYA diberikan ke app_runtime.
--
-- Idempoten: DROP FUNCTION IF EXISTS lalu CREATE. Aman dijalankan ulang.
-- Prasyarat: 0022 (kolom session_kind) sudah dijalankan.

BEGIN;

DROP FUNCTION IF EXISTS public.teacher_progress_ranking();

CREATE FUNCTION public.teacher_progress_ranking()
RETURNS TABLE (
    school_name       text,
    lessons_per_class integer[],
    class_count       integer,
    student_count     integer,
    is_own            boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  prev_role text := current_setting('app.current_user_role', true);
BEGIN
  PERFORM set_config('app.current_user_role', 'admin', true);

  RETURN QUERY
  SELECT
    s.name::text,
    COALESCE(
      (SELECT array_agg(x.completed ORDER BY x.completed DESC)
         FROM (
           SELECT (
             SELECT count(DISTINCT se.material_id)
               FROM public.class_sessions se
               JOIN public.materials m
                 ON m.id = se.material_id AND m.publish_status = 'published'
              WHERE se.class_id = c.id
                AND se.session_kind IN ('full', 'final')
                AND EXISTS (SELECT 1 FROM public.session_attendance a WHERE a.session_id = se.id)
           )::int AS completed
             FROM public.classes c
            WHERE c.school_id = s.school_id
         ) x),
      '{}'::integer[]
    ),
    (SELECT count(*) FROM public.classes c WHERE c.school_id = s.school_id)::int,
    (SELECT count(*) FROM public.class_students cs WHERE cs.school_id = s.school_id)::int,
    (s.school_id::text = current_setting('app.current_school_id', true)) IS TRUE
  FROM public.schools s
  ORDER BY s.name;

  -- Kembalikan konteks peran pemanggil (mis. 'teacher') untuk sisa transaksi.
  PERFORM set_config('app.current_user_role', COALESCE(prev_role, ''), true);
END;
$$;

COMMENT ON FUNCTION public.teacher_progress_ranking() IS
  'Agregat progres per sekolah untuk peringkat di dashboard Guru (tanpa data pribadi). Hanya untuk app_runtime.';

REVOKE ALL ON FUNCTION public.teacher_progress_ranking() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.teacher_progress_ranking() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.teacher_progress_ranking() TO app_runtime;

COMMIT;
