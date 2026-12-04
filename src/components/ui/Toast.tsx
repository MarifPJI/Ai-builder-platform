'use client';

import { useEffect } from 'react';

import { cn } from '@/lib/ui/cn';

/**
 * Toast — notifikasi ringan non-blok (Client Component).
 *
 * Tone:
 * - `success` : hijau (operasi berhasil).
 * - `error`   : merah (operasi gagal).
 * - `info`    : Ocean Teal (informasi netral).
 *
 * Memakai `role="status" data-tone={tone}` + `aria-live="polite"` agar pembaca
 * layar mengumumkan pesan tanpa mengganggu fokus (aksesibilitas).
 */
export type ToastTone = 'success' | 'error' | 'info';

const TONES: Record<ToastTone, string> = {
  success: 'bg-hadir-soft text-hadir border-hadir/20',
  error: 'bg-alfa-soft text-alfa border-alfa/20',
  info: 'bg-teal-soft text-teal border-teal/20',
};

const FLOATING_TONES: Record<ToastTone, string> = {
  success: 'bg-hadir text-white border-hadir',
  error: 'bg-alfa text-white border-alfa',
  info: 'bg-ink text-white border-ink',
};

export interface ToastProps {
  tone?: ToastTone;
  message: string;
  onDismiss?: () => void;
}

export function Toast({ tone = 'info', message, onDismiss }: ToastProps) {
  return (
    <div
      role="status"
      data-tone={tone}
      aria-live="polite"
      className={cn(
        'ui-toast flex items-center justify-between gap-4 rounded-card border px-4 py-3 text-sm',
        TONES[tone],
      )}
    >
      <span>{message}</span>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup notifikasi"
          className="text-current opacity-70 hover:opacity-100"
        >
          ✕
        </button>
      ) : null}
    </div>
  );
}

export interface FloatingToastProps {
  tone?: ToastTone;
  message: string;
  onDismiss: () => void;
  /** Durasi tampil otomatis dalam milidetik (default 5000 ms; 0 = manual). */
  durationMs?: number;
}

/**
 * FloatingToast — notifikasi mengambang di sudut layar agar selalu terlihat
 * walaupun pengguna menggulir halaman panjang (mis. daftar 30+ siswa).
 */
export function FloatingToast({
  tone = 'info',
  message,
  onDismiss,
  durationMs = 5000,
}: FloatingToastProps) {
  useEffect(() => {
    if (durationMs <= 0) return;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [durationMs, message, onDismiss, tone]);

  return (
    <div
      role="status"
      data-tone={tone}
      aria-live="polite"
      className={cn(
        'fixed top-5 left-4 right-4 z-50 flex items-center justify-between gap-3 rounded-card border px-4 py-3 text-sm font-medium shadow-lg sm:left-auto sm:right-6 sm:min-w-[20rem] sm:max-w-md',
        FLOATING_TONES[tone],
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/20 text-xs font-bold"
        >
          {tone === 'success' ? '✓' : tone === 'error' ? '!' : 'i'}
        </span>
        <span>{message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Tutup notifikasi"
        className="shrink-0 rounded-full px-1.5 py-0.5 text-xs text-white/80 hover:bg-white/15 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        ✕
      </button>
    </div>
  );
}
