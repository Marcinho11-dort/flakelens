import type { TestStatus } from '../model.js';

/** Formats milliseconds for humans: 0 ms, 850 ms, 1.23 s, 2m 05s. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '-';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

/** Formats a 0..1 ratio as a whole percentage, showing "<1%" for small non-zero values. */
export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0%';
  if (ratio < 0.005) return '<1%';
  return `${Math.round(ratio * 100)}%`;
}

export function shortSha(sha: string | null): string {
  if (!sha) return '-';
  // Only abbreviate what looks like a git object id; other labels (tags, build names
  // passed with --commit) are shown in full, within reason.
  return /^[0-9a-f]{8,}$/i.test(sha) ? sha.slice(0, 7) : truncate(sha, 24);
}

/** "2026-12-20 14:03" in UTC, stable across machines. */
export function formatTimestamp(iso: string | null): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function formatDate(iso: string | null): string {
  if (!iso) return '-';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toISOString().slice(0, 10);
}

/**
 * One character per run, oldest to newest. Readable without colour:
 * `.` passed, `F` failed, `R` failed then passed on retry, `s` skipped, ` ` not run.
 */
export function timelineString(timeline: ReadonlyArray<TestStatus | null>, maxLength = 40): string {
  return timeline
    .slice(-maxLength)
    .map((status) => TIMELINE_CHARS[status ?? 'absent'])
    .join('');
}

const TIMELINE_CHARS: Record<TestStatus | 'absent', string> = {
  passed: '.',
  failed: 'F',
  flaky: 'R',
  skipped: 's',
  absent: ' ',
};

export function truncate(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}
