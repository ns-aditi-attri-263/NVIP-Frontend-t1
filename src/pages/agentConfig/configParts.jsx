// Pieces every configuration tab uses: the "Advanced · optional" card, the tab card, and the tab footer (autosave
// status and "Reset tab to live").

import { useEffect, useState } from 'react';
import { AlertCircle, Check, ChevronDown, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** True when any of `errors` (path -> message) is at or under one of `paths`. */
export function hasErrorUnder(errors, paths) {
  return Object.keys(errors || {}).some((key) => paths.some((p) => key === p || key.startsWith(`${p}.`)));
}

/**
 * A collapsed card of optional fields. Closed by default; it opens by itself when a field inside it (one of `paths`)
 * has a validation error, so the error is never hidden.
 */
export function AdvancedCard({ title = 'Advanced · optional', subtitle = 'Leave empty and the agent uses platform defaults',
  paths = [], errors, children, testId = 'advanced', summary = null, badge = null }) {
  const errored = hasErrorUnder(errors, paths);
  const [open, setOpen] = useState(errored);
  // Each new set of errors (a save or Continue that found one here) opens it again, even after it was closed.
  useEffect(() => { if (errored) setOpen(true); }, [errored, errors]);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} data-testid={testId}
      className="rounded-2xl border border-border bg-card p-5 sm:p-6">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="text-sm font-semibold">{title}</span>
          {badge}
          {errored && <AlertCircle className="ml-2 inline h-4 w-4 text-amber-500" aria-label="Has a problem" />}
          {subtitle && <span className="block text-xs text-muted-foreground">{subtitle}</span>}
        </span>
        {/* `summary`: the current values in one line, so the card can stay closed. */}
        {summary && <span className="ml-auto min-w-0 truncate text-right text-sm text-muted-foreground" data-testid={`${testId}-summary`}>{summary}</span>}
        {/* The dropdown arrow: down while closed, up while open. */}
        <ChevronDown aria-hidden="true" data-testid="advanced-chevron"
          className={cn('mt-0.5 h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} />
      </summary>
      <div className="mt-4 space-y-4">{children}</div>
    </details>
  );
}

/** A tab's main card: its title, "Last changed by X · date" in small muted text, and the fields. */
export function TabCard({ title, subtitle, lastChanged, action, children, testId }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5 sm:p-6" aria-label={title} data-testid={testId}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
          {lastChanged && <p className="mt-0.5 text-xs text-muted-foreground" data-testid="last-changed">{lastChanged}</p>}
        </div>
        {action}
      </div>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

const sinceText = (at, now = Date.now()) => {
  if (!at) return '';
  const seconds = Math.round((now - at.getTime()) / 1000);
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

/** The draft's autosave state: "Saving…", "Draft saved · just now", or "Couldn't save. Retry". */
export function SaveStatus({ status, savedAt, onRetry }) {
  if (status === 'saving' || status === 'unsaved') {
    return <span role="status" className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="save-status"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />Saving…</span>;
  }
  if (status === 'error') {
    return (
      <span role="status" className="inline-flex items-center gap-1 text-xs text-red-600" data-testid="save-status">
        Couldn&apos;t save.{' '}
        <button type="button" className="font-semibold underline" onClick={onRetry}>Retry</button>
      </span>
    );
  }
  if (status === 'saved' && savedAt) {
    return <span role="status" className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="save-status"><Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />Draft saved · {sinceText(savedAt)}</span>;
  }
  return null;
}

/** The bottom of a versioned tab: the autosave status and "Reset tab to live" (asks first; only while editing). */
export function TabFooter({ editing, canReset, onReset, saveStatus, savedAt, onRetry }) {
  if (!editing) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4" data-testid="tab-footer">
      <SaveStatus status={saveStatus} savedAt={savedAt} onRetry={onRetry} />
      <button type="button" onClick={onReset} disabled={!canReset}
        className={cn('rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted',
          !canReset && 'cursor-not-allowed opacity-50')}
        title={canReset ? undefined : 'There is no live version to reset to yet'}>
        Reset tab to live
      </button>
    </div>
  );
}

const DAY_SHORT = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const clock = (hhmm) => {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour = h % 12 || 12;
  return m ? `${hour}:${String(m).padStart(2, '0')} ${suffix}` : `${hour} ${suffix}`;
};

/** {days, start_time, end_time} as "Mon–Sun · 9 AM–6 PM" ("Mon, Wed · …" when not a run); null: "Any time". */
export function hoursSummary(hours) {
  if (!hours?.days?.length) return 'Any time';
  const idx = hours.days.map((d) => ORDER.indexOf(d)).filter((i) => i >= 0).sort((a, b) => a - b);
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  const days = run && idx.length > 2 ? `${DAY_SHORT[ORDER[idx[0]]]}–${DAY_SHORT[ORDER[idx[idx.length - 1]]]}`
    : idx.map((i) => DAY_SHORT[ORDER[i]]).join(', ');
  return `${days} · ${clock(hours.start_time)}–${clock(hours.end_time)}`;
}
