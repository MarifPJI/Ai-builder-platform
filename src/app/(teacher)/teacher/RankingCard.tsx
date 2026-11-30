'use client';

import { useState } from 'react';

import { Card, CardBody, CardHead } from '@/components/ui/Card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/Table';
import { cn } from '@/lib/ui/cn';

export interface RankingRowView {
  rank: number;
  schoolName: string;
  covered: number;
  target: number;
  percent: number;
  classCount: number;
  studentCount: number;
  isOwn: boolean;
}

export interface RankingView {
  rows: RankingRowView[];
  own: { rank: number; total: number; covered: number; target: number; percent: number } | null;
  ownIsTest: boolean;
}

const TOP = 10;
const MEDALS: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };

/** Peringkat Progres Sekolah — `ranking === null` berarti data belum tersedia. */
export function RankingCard({ ranking }: { ranking: RankingView | null }) {
  const [expanded, setExpanded] = useState(false);

  if (ranking === null || ranking.rows.length === 0) {
    return (
      <Card>
        <CardHead title="Peringkat Progres Sekolah" />
        <CardBody>
          <p className="text-sm text-muted">Peringkat belum tersedia. Coba muat ulang halaman nanti.</p>
        </CardBody>
      </Card>
    );
  }

  const { rows, own, ownIsTest } = ranking;
  // Ringkas: 10 teratas + baris sekolah sendiri bila di luar 10 teratas.
  const visible = expanded
    ? rows
    : rows.filter((r, i) => i < TOP || r.isOwn);

  return (
    <Card>
      <CardHead
        title="Peringkat Progres Sekolah"
        action={
          rows.length > TOP ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="rounded-full border border-line px-3 py-1 text-xs font-medium text-ink hover:bg-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
            >
              {expanded ? 'Tampilkan 10 teratas' : `Lihat semua (${rows.length})`}
            </button>
          ) : null
        }
      />
      <div className="border-b border-line px-6 py-4">
        {own ? (
          <p className="text-sm text-ink">
            Peringkat sekolah Anda: <strong className="text-lg">{own.rank}</strong> dari {own.total}
            <span className="text-muted">
              {' '}
              · {own.covered}/{own.target} pelajaran ({own.percent}%)
            </span>
          </p>
        ) : (
          <p className="text-sm text-muted">
            {ownIsTest
              ? 'Sekolah Anda adalah sekolah uji coba sehingga tidak masuk peringkat.'
              : 'Sekolah Anda belum masuk peringkat.'}
          </p>
        )}
        <p className="mt-1 text-xs text-muted">
          Urutan: pelajaran tuntas, lalu jumlah kelas, lalu jumlah siswa. Pelajaran tuntas bila
          Sesi Penuh atau Sesi Terakhirnya sudah berisi presensi.
        </p>
      </div>
      <CardBody className="p-0">
        <Table>
          <THead>
            <TR>
              <TH className="w-16 text-center">#</TH>
              <TH>Sekolah</TH>
              <TH className="min-w-[170px]">Progres</TH>
              <TH className="text-right">Kelas</TH>
              <TH className="text-right">Siswa</TH>
            </TR>
          </THead>
          <TBody>
            {visible.map((r, i) => {
              const prev = visible[i - 1];
              const gap = !expanded && prev !== undefined && rows.indexOf(r) - rows.indexOf(prev) > 1;
              return (
                <TR
                  key={`${r.rank}-${r.schoolName}`}
                  className={cn(r.isOwn && 'bg-primary-soft', gap && 'border-t-2 border-dashed border-line')}
                  aria-current={r.isOwn ? 'true' : undefined}
                >
                  <TD className="text-center font-semibold">
                    {MEDALS[r.rank] ? (
                      <span aria-label={`Peringkat ${r.rank}`}>{MEDALS[r.rank]}</span>
                    ) : (
                      r.rank
                    )}
                  </TD>
                  <TD className={cn('min-w-[180px]', r.isOwn && 'font-semibold')}>
                    {r.schoolName}
                    {r.isOwn ? <span className="ml-2 text-xs font-medium text-primary">(sekolah Anda)</span> : null}
                  </TD>
                  <TD>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink">{r.percent}%</span>
                      <span className="text-muted">
                        {r.covered}/{r.target}
                      </span>
                    </div>
                    <div
                      className="mt-1 h-2 w-full overflow-hidden rounded-full bg-soft"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={r.percent}
                      aria-label={`Progres ${r.schoolName}`}
                    >
                      <div
                        className={cn('h-full rounded-full', r.percent >= 100 ? 'bg-hadir' : 'bg-primary')}
                        style={{ width: `${r.percent}%` }}
                      />
                    </div>
                  </TD>
                  <TD className="text-right">{r.classCount}</TD>
                  <TD className="text-right">{r.studentCount}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </CardBody>
    </Card>
  );
}
