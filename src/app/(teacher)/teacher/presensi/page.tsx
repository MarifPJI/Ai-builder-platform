import { AppShell } from '@/components/shared/AppShell';
import { teacherNav } from '@/components/shared/teacherNav';
import { Card, CardBody } from '@/components/ui/Card';
import { requireSession } from '@/lib/auth/guard';
import {
  getSessionPresensiData,
  presignTeacherSessionPhotos,
  type PresignedTeacherPhoto,
  type TeacherSessionPresensiData,
} from '@/lib/domain/attendance-service';
import { listClasses } from '@/lib/domain/class-service';
import { getSchoolName } from '@/lib/domain/school-service';
import { listSessionRecap, listSessionsWithStatus } from '@/lib/domain/session-service';

import { CameraCapture } from './CameraCapture';
import { PresensiJurnal } from './PresensiJurnal';
import { PresensiOverview } from './PresensiOverview';

/**
 * T06B Presensi & Jurnal (`/teacher/presensi`) — Server Component.
 *
 * Empat bagian berbasis status waktu (status dihitung di SQL server): Daftar
 * Kelas (filter via `?classId=`), Sesi Aktif (isDue && !hasAttendance), Sesi
 * Terjadwal terkunci (!isDue, read-only), dan Rekap per Sesi (dengan tombol
 * Edit Presensi untuk sesi hari ini WIB). Membuka `?sessionId=` memuat daftar
 * siswa, catatan jurnal tersimpan, dan foto dokumentasi sesi.
 */
export const dynamic = 'force-dynamic';

const DATE_FMT = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Jakarta',
});

export default async function TeacherPresensiPage({
  searchParams,
}: {
  searchParams?: { sessionId?: string; classId?: string };
}) {
  const claims = await requireSession({ requireRole: 'teacher' });
  const schoolName = (await getSchoolName(claims, claims.schoolId!)) ?? 'Sekolah Anda';

  const classId = searchParams?.classId ?? null;
  const selectedSessionId = searchParams?.sessionId ?? null;

  const [classes, sessions, recaps] = await Promise.all([
    listClasses(claims),
    listSessionsWithStatus(claims),
    listSessionRecap(claims),
  ]);

  // Tautan "Kembali ke daftar sesi" mempertahankan filter kelas bila ada.
  const backHref = classId ? `/teacher/presensi?classId=${classId}` : '/teacher/presensi';

  let sessionData: TeacherSessionPresensiData | null = null;
  let initialPhotos: PresignedTeacherPhoto[] = [];
  let loadError: string | null = null;
  if (selectedSessionId) {
    try {
      sessionData = await getSessionPresensiData(claims, selectedSessionId);
      try {
        initialPhotos = await presignTeacherSessionPhotos(sessionData.photos);
      } catch {
        initialPhotos = [];
      }
    } catch {
      loadError = 'Sesi tidak ditemukan atau bukan milik sekolah Anda.';
    }
  }

  return (
    <AppShell
      brand="AI Builder"
      nav={teacherNav('/teacher/presensi')}
      schoolLabel={schoolName}
      avatarInitials="GU"
    >
      <div className="mb-4">
        <h1 className="text-xl font-semibold text-ink">Presensi &amp; Jurnal</h1>
        <p className="mt-1 text-sm text-muted">
          Tandai kehadiran siswa, ambil foto dokumentasi, dan catat jurnal sesi.
        </p>
      </div>

      {selectedSessionId ? (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <a
              href={backHref}
              className="inline-flex rounded-full border border-line px-4 py-2 text-sm text-ink hover:bg-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
            >
              ← Kembali ke daftar sesi
            </a>
            {sessionData ? (
              <div className="text-right">
                <p className="text-sm font-semibold text-ink">{sessionData.sessionName}</p>
                <p className="text-xs text-muted">
                  {sessionData.className} · {DATE_FMT.format(sessionData.scheduledAt)} WIB
                </p>
              </div>
            ) : null}
          </div>
          {loadError || !sessionData ? (
            <Card>
              <CardBody>
                <p className="text-sm text-alfa">
                  {loadError ?? 'Sesi tidak ditemukan atau bukan milik sekolah Anda.'}
                </p>
              </CardBody>
            </Card>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
              <PresensiJurnal
                sessionId={selectedSessionId}
                rows={sessionData.rows.map((r) => ({
                  studentId: r.studentId,
                  nis: r.nis,
                  fullName: r.fullName,
                  status: r.status,
                }))}
                initialNotes={sessionData.journalNotes ?? ''}
                initialSaved={sessionData.hasAttendance}
                initialSavedAt={
                  sessionData.lastSavedAt ? sessionData.lastSavedAt.toISOString() : null
                }
                canEdit={sessionData.canEdit}
                backHref={backHref}
              />
              <div className="lg:sticky lg:top-6 lg:self-start">
                <CameraCapture
                  sessionId={selectedSessionId}
                  initialPhotos={initialPhotos}
                  canEdit={sessionData.canEdit}
                />
              </div>
            </div>
          )}
        </>
      ) : (
        <PresensiOverview
          classes={classes}
          sessions={sessions}
          recaps={recaps}
          classId={classId}
        />
      )}
    </AppShell>
  );
}
