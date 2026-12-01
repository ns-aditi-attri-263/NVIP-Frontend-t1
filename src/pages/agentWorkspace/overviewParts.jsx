// Pieces both agent Overviews use: the header with the period toggle, sections, the KPI grid (fills the row for any
// number of cards), meetings booked by the agent and the recent calls list.

import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { OUTCOME_LABELS, RANGES, formatCallTime, formatDuration } from '@/lib/voiceDashboard';

export function greeting(user, now = new Date()) {
  const hour = now.getHours();
  const part = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const first = String(user?.name || '').trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

export const humanize = (value) => (value ? String(value).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '');

export function OverviewHeader({ user, line, rangeId, onRange, showRange = true }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-2xl font-semibold" data-keep-title>{greeting(user)}</h1>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="overview-summary-line">{line}</p>
      </div>
      {showRange && (
        <div role="radiogroup" aria-label="Period" className="inline-flex rounded-lg border border-border p-0.5">
          {RANGES.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={r.id === rangeId} onClick={() => onRange(r.id)}
              className={`rounded-md px-3 py-1 text-sm font-medium ${r.id === rangeId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
              {r.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Section({ title, action, children, testId, className = '' }) {
  return (
    <section className={`rounded-xl border border-border bg-card p-5 ${className}`} data-testid={testId} aria-label={title}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function MoreLink({ to, children }) {
  return <Link to={to} className="text-xs font-semibold text-primary underline-offset-2 hover:underline">{children}</Link>;
}

/** KPI cards: as many columns as fit (at least 200 px each), so 3, 4 or 5 cards always fill the row. */
export function KpiGrid({ children }) {
  return (
    <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]" data-testid="overview-kpis">
      {children}
    </div>
  );
}

/** "Needs your attention": [{ key, icon, text, action, to }]. */
export function AttentionList({ items }) {
  return (
    <Section title="Needs your attention" testId="overview-attention">
      {items.length === 0 ? <p className="text-sm text-muted-foreground">Nothing needs you right now.</p> : (
        <ul className="divide-y divide-border">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="flex items-center gap-2"><Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{item.text}</span>
                <Link to={item.to} className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-primary hover:underline">
                  {item.action}<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/** Upcoming meetings this agent booked (upcomingMeetings.js); `meetings` null while loading. */
export function MeetingsList({ meetings, name, moreTo }) {
  return (
    <Section title={`Meetings booked by ${name}`} testId="overview-meetings" action={<MoreLink to={moreTo}>All meetings</MoreLink>}>
      {meetings === null ? <p className="text-sm text-muted-foreground">Loading…</p>
        : meetings.error ? <p className="text-sm text-muted-foreground">The meetings couldn&apos;t be loaded.</p>
          : meetings.events.length === 0 ? <p className="text-sm text-muted-foreground">No upcoming meetings booked by {name}.</p> : (
            <ul className="divide-y divide-border">
              {meetings.events.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{m.title}</span>
                    {(m.executive || m.attendees.length > 0) && (
                      <span className="block truncate text-xs text-muted-foreground">{[m.executive, ...m.attendees].filter(Boolean).join(' · ')}</span>
                    )}
                  </span>
                  <time className="shrink-0 text-xs tabular-nums text-muted-foreground" dateTime={m.start.toISOString()}>
                    {m.start.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </time>
                </li>
              ))}
            </ul>
          )}
    </Section>
  );
}

/** Recent calls; `withReason` adds the call's intent label (inbound: why they called). Each opens the side panel. */
export function RecentCallsList({ calls, onOpen, moreTo, withReason = false }) {
  return (
    <Section title="Recent calls" testId="overview-recent-calls" action={<MoreLink to={moreTo}>Full call log</MoreLink>}>
      {calls.length === 0 ? <p className="text-sm text-muted-foreground">No calls in this period yet.</p> : (
        <ul className="divide-y divide-border">
          {calls.map((call) => (
            <li key={call.id}>
              <button type="button" onClick={() => onOpen(call)}
                className={`grid w-full items-center gap-3 py-2.5 text-left text-sm hover:bg-muted/40 ${withReason ? 'grid-cols-[70px_1fr_1fr_auto_50px]' : 'grid-cols-[70px_1fr_auto_50px]'}`}>
                <time className="tabular-nums text-muted-foreground" dateTime={call.started_at}>{formatCallTime(call.started_at)}</time>
                <span className="min-w-0 truncate font-medium">{call.lead_label}</span>
                {withReason && <span className="min-w-0 truncate text-xs text-muted-foreground">{call.intent ? humanize(call.intent) : 'Not assessed yet'}</span>}
                <span className="text-xs text-muted-foreground">{OUTCOME_LABELS[call.outcome] || call.outcome}</span>
                <span className="text-right tabular-nums text-muted-foreground">{formatDuration(call.duration_seconds)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
