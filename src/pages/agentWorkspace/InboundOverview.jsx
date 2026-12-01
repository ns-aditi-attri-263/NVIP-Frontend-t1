// Inbound SDR's Overview: it answers a phone line, so it shows the line (open or closed, number, after-hours and
// transfer behaviour), what callers wanted and what the calls led to. Until the line is ready (no number, or no call
// ever) it shows a checklist instead of zeros.
//
// Data, all existing:
// - the line: the published version's call preview (POST /agent-instances/sdr_inbound/preview: business_status,
//   business_hours, tenant_timezone, after_hours_instruction, computed by the backend in the tenant's timezone), the
//   published payload (handoff, inbound.business_hours), the tenant's numbers (inbound_mode shared);
// - numbers: the dashboard summary filtered to sdr_inbound (inbound calls, meetings booked, transfers, callbacks owed,
//   hot callers with no meeting, calls per hour, intent labels);
// - meetings: appointments booked on this agent's calls.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Circle, Clock, Flame, Loader2, PhoneCall, PhoneForwarded, PhoneIncoming,
} from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import {
  getAgentInstanceVersion, getBusinessProfile, getCalendarConnections, getCallLogs, listAgentInstances,
  listOwnPhoneNumbers, previewAgentInstance,
} from '@/lib/api';
import { agentTypeLabel, canonicalAgentType } from '@/lib/agents';
import { formatCount, formatDelta, formatHour, userTimeZone } from '@/lib/voiceDashboard';
import { tenantTimeZone } from '@/components/voice/CampaignSettingsFields';
import KpiCard from '@/components/voice/dashboard/KpiCard';
import { workspacePath } from '@/lib/agentWorkspace';
import CallSidePanel from './CallSidePanel';
import { useAgentMeetings, useAgentSummary } from './useAgentData';
import {
  AttentionList, KpiGrid, MeetingsList, OverviewHeader, RecentCallsList, Section, humanize,
} from './overviewParts';

const AFTER_HOURS = {
  backup: 'transfers to your backup number',
  callback: 'takes the details and books a callback for your team',
  message: 'takes a message',
};

const settle = (promise) => Promise.resolve().then(() => promise()).then((r) => r, () => null);

/** Everything about the line and its setup; fields are null while loading or when the role cannot read them. */
function useInboundLine(agentType) {
  const [line, setLine] = useState({ loading: true });
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [instances, numbers, profile, calendars, everCalls] = await Promise.all([
        settle(() => listAgentInstances()), settle(() => listOwnPhoneNumbers()), settle(() => getBusinessProfile()),
        settle(() => getCalendarConnections()), settle(() => getCallLogs({ agent_type: agentType, page_size: 1 })),
      ]);
      const instance = (instances?.data || []).find((row) => canonicalAgentType(row.agent_type) === agentType) || null;
      const published = instance?.published_version ?? null;
      const [version, preview] = published == null ? [null, null] : await Promise.all([
        settle(() => getAgentInstanceVersion(agentType, published)),
        settle(() => previewAgentInstance(agentType, { version_n: published })),
      ]);
      if (cancelled) return;
      const payload = version?.data?.payload || null;
      setLine({
        loading: false,
        instanceKnown: Boolean(instances),
        published: published != null,
        payload,
        values: preview?.data?.variable_values || null,
        numbers: numbers ? (numbers.data || []).filter((n) => n.inbound_mode === 'shared') : null,
        hours: payload?.inbound?.business_hours || profile?.data?.business_hours || null,
        hoursKnown: Boolean(payload) || Boolean(profile),
        calendar: calendars ? (calendars.data || []).some((c) => c.status === 'connected') : null,
        callsEver: everCalls ? (everCalls.data?.total ?? 0) : null,
      });
    })();
    return () => { cancelled = true; };
  }, [agentType]);
  return line;
}

/** The line right now: open or closed (the backend's own business status), number, after hours, transfer, a test call. */
function LineStatus({ line }) {
  const status = line.values?.business_status || '';
  const open = status ? status.startsWith('open') : null;
  const number = line.numbers?.[0]?.phone_number || null;
  const handoff = line.payload?.handoff;
  const target = handoff?.enabled ? (handoff.targets || []).find((t) => t.number) : null;
  const afterHours = handoff?.enabled ? AFTER_HOURS[handoff.after_hours] : (line.payload ? 'takes a message' : null);
  return (
    <section className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border bg-card px-5 py-3 text-sm"
      aria-label="Your line" data-testid="inbound-line-status">
      {open !== null && (
        <span className="inline-flex items-center gap-2 font-semibold" data-testid="line-open">
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${open ? 'bg-emerald-500' : 'bg-muted-foreground'}`} />
          {open ? 'Open now' : 'Closed'}
          <span className="font-normal text-muted-foreground">· {humanize(status.replace(/^(open|closed);?\s*/, '')) || line.values?.business_hours}</span>
        </span>
      )}
      {number && <span className="inline-flex items-center gap-1.5"><PhoneIncoming className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{number}</span>}
      {afterHours && <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />After hours: {afterHours}</span>}
      <span className="inline-flex items-center gap-1.5">
        <PhoneForwarded className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {target ? `Transfers to ${target.label || target.number}` : 'No transfer to your team set'}
      </span>
      {number && (
        <a href={`tel:${number}`} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-semibold text-primary hover:bg-muted">
          <PhoneCall className="h-4 w-4" aria-hidden="true" /> Call your agent to test
        </a>
      )}
    </section>
  );
}

/** Hours [start, end) of the business-hours window, for dimming the after-hours bars; null when unknown. */
function openHours(hours) {
  if (!hours?.start_time || !hours?.end_time) return null;
  const [sh] = hours.start_time.split(':').map(Number);
  const [eh, em] = hours.end_time.split(':').map(Number);
  return { start: sh, end: em > 0 ? eh + 1 : eh };
}

function CallsByHour({ byHour, hours }) {
  const max = Math.max(1, ...byHour.map((h) => h.calls));
  const open = openHours(hours);
  const busy = byHour.filter((h) => h.calls > 0);
  return (
    <Section title="When people call" testId="inbound-by-hour">
      {busy.length === 0 ? <p className="text-sm text-muted-foreground">No calls in this period yet.</p> : (
        <>
          <div className="flex h-32 items-end gap-1" role="img" aria-label={`Calls per hour: ${busy.map((h) => `${formatHour(h.hour)} ${h.calls}`).join(', ')}`}>
            {byHour.map((h) => {
              const closed = open && (h.hour < open.start || h.hour >= open.end);
              return (
                <span key={h.hour} title={`${formatHour(h.hour)}: ${h.calls}${closed ? ' (after hours)' : ''}`}
                  data-after-hours={closed ? 'true' : undefined}
                  className={`flex-1 rounded-t bg-primary ${closed ? 'opacity-30' : ''}`} style={{ height: `${(h.calls / max) * 100}%` }} />
              );
            })}
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-muted-foreground"><span>12 AM</span><span>12 PM</span><span>11 PM</span></div>
          {open && <p className="mt-2 text-xs text-muted-foreground">Dimmed bars: calls outside your business hours.</p>}
        </>
      )}
    </Section>
  );
}

function WhyPeopleCalled({ reasons, unassessed }) {
  const max = Math.max(1, ...reasons.map((r) => r.n));
  return (
    <Section title="Why people called" testId="inbound-reasons">
      {reasons.length === 0 ? (
        <p className="text-sm text-muted-foreground">{unassessed ? `${unassessed} call${unassessed === 1 ? '' : 's'} not assessed yet.` : 'No calls in this period yet.'}</p>
      ) : (
        <ul className="space-y-2">
          {reasons.map((r) => (
            <li key={r.intent} className="grid grid-cols-[150px_1fr_40px] items-center gap-3 text-sm">
              <span className="truncate text-muted-foreground">{humanize(r.intent)}</span>
              <span className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${(r.n / max) * 100}%` }} />
              </span>
              <span className="text-right tabular-nums">{r.n}</span>
            </li>
          ))}
          {unassessed > 0 && <li className="text-xs text-muted-foreground">{unassessed} more not assessed yet.</li>}
        </ul>
      )}
    </Section>
  );
}

/** Not ready (no number, or no call ever): what is missing, the first missing step highlighted, and what will show. */
function ReadyChecklist({ agentType, line }) {
  const persona = line.payload?.persona?.name || 'your agent';
  const config = workspacePath(agentType, 'configuration');
  const steps = [
    { key: 'published', label: 'Publish the agent’s setup', done: line.published, known: line.instanceKnown, to: config, action: 'Open configuration' },
    { key: 'hours', label: 'Set your business hours', done: Boolean(line.hours), known: line.hoursKnown, to: config, action: 'Open configuration' },
    { key: 'calendar', label: 'Connect a calendar so it can book meetings', done: Boolean(line.calendar), known: line.calendar !== null, to: '/settings/calendar', action: 'Connect calendar' },
    { key: 'number', label: 'Get a phone number connected to this agent', done: Boolean(line.numbers?.length), known: line.numbers !== null, to: null,
      action: 'Your platform admin connects numbers' },
  ];
  const firstMissing = steps.find((s) => s.known && !s.done);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" data-testid="inbound-ready-checklist">
      <Section title={`Get ${persona} ready to answer calls`}>
        <ol className="space-y-2">
          {steps.map((step) => {
            const highlight = firstMissing?.key === step.key;
            return (
              <li key={step.key} data-testid={`ready-${step.key}`} data-state={step.done ? 'done' : (step.known ? 'missing' : 'unknown')}
                className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm ${highlight ? 'border-primary bg-primary/5' : 'border-border'}`}>
                <span className="flex items-center gap-2">
                  {step.done ? <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-label="Done" />
                    : <Circle className={`h-4 w-4 ${highlight ? 'text-primary' : 'text-muted-foreground'}`} aria-label="To do" />}
                  {step.label}
                </span>
                {!step.done && (step.to
                  ? <Link to={step.to} className="shrink-0 text-xs font-semibold text-primary hover:underline">{step.action}</Link>
                  : <span className="shrink-0 text-xs text-muted-foreground">{step.action}</span>)}
              </li>
            );
          })}
        </ol>
      </Section>
      <Section title="What you’ll see here">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>Whether your line is open now, and what happens after hours</li>
          <li>Calls answered, meetings booked and calls sent to your team</li>
          <li>When people call and why they called</li>
          <li>Callbacks owed and hot callers who did not book</li>
        </ul>
      </Section>
    </div>
  );
}

export default function InboundOverview({ agentType }) {
  const { user } = useAuth();
  const name = agentTypeLabel(agentType);
  const line = useInboundLine(agentType);
  const tz = line.values?.tenant_timezone || tenantTimeZone(user) || userTimeZone();
  const { allowed, summary, error, rangeId, setRangeId, range } = useAgentSummary(agentType, tz);
  const meetings = useAgentMeetings(agentType);
  const [openCall, setOpenCall] = useState(null);

  const notReady = !line.loading && ((line.numbers !== null && line.numbers.length === 0) || line.callsEver === 0);
  const kpis = summary?.kpis;
  const summaryLine = notReady
    ? `${name} isn’t answering calls yet.`
    : kpis ? `${name} answered ${formatCount(kpis.inbound.value)} call${kpis.inbound.value === 1 ? '' : 's'} (${range.label.toLowerCase()}).`
      : (allowed ? 'Loading this agent’s numbers…' : `What ${name} is doing.`);

  const attention = [];
  if (kpis?.callbacks_owed?.value > 0) {
    const n = kpis.callbacks_owed.value;
    attention.push({ key: 'callbacks', icon: PhoneCall, text: `${n} callback${n === 1 ? '' : 's'} owed to callers`,
      action: 'Open callbacks', to: workspacePath(agentType, 'operations', 'callbacks') });
  }
  if (kpis?.inbound_hot_without_meeting?.value > 0) {
    const n = kpis.inbound_hot_without_meeting.value;
    attention.push({ key: 'hot', icon: Flame, text: `${n} hot caller${n === 1 ? '' : 's'} with no meeting booked`,
      action: 'Open call logs', to: workspacePath(agentType, 'call-logs') });
  }

  return (
    <div className="ops space-y-6" data-testid="agent-overview">
      <OverviewHeader user={user} line={summaryLine} rangeId={rangeId} onRange={setRangeId} showRange={allowed && !notReady} />
      {line.loading ? (
        <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-primary" aria-label="Loading" /></div>
      ) : notReady ? <ReadyChecklist agentType={agentType} line={line} /> : (
        <>
          <LineStatus line={line} />
          {error && <p role="alert" className="flex items-center gap-2 text-sm text-red-600"><AlertTriangle className="h-4 w-4" aria-hidden="true" />{error}</p>}
          {kpis && (
            <KpiGrid>
              <KpiCard title="Calls answered" value={formatCount(kpis.inbound.value)} delta={formatDelta(kpis.inbound, 'count', range.compare)}
                definition="Calls to your line this agent answered in the period." />
              <KpiCard title="Meetings booked" value={formatCount(kpis.meetings_booked?.value)} delta={formatDelta(kpis.meetings_booked, 'count', range.compare)}
                definition="Answered calls in the period that booked a meeting." />
              <KpiCard title="Sent to your team" value={formatCount(kpis.transfers?.value)} delta={formatDelta(kpis.transfers, 'count', range.compare)}
                definition="Calls the agent transferred to a person (as Vapi reported the transfer)." />
            </KpiGrid>
          )}
          {summary && (
            <div className="grid gap-6 lg:grid-cols-2">
              <CallsByHour byHour={summary.inbound_by_hour || []} hours={line.hours} />
              <WhyPeopleCalled reasons={summary.inbound_reasons || []} unassessed={summary.inbound_unassessed || 0} />
            </div>
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <AttentionList items={attention} />
            <MeetingsList meetings={meetings} name={name} moreTo={workspacePath(agentType, 'meetings')} />
          </div>
          {summary && (
            <RecentCallsList calls={summary.recent_calls} onOpen={setOpenCall} moreTo={workspacePath(agentType, 'call-logs')} withReason />
          )}
        </>
      )}
      {openCall && <CallSidePanel call={openCall} agentType={agentType} onClose={() => setOpenCall(null)} />}
    </div>
  );
}
