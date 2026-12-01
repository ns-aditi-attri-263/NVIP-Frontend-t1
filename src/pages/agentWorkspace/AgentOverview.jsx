// An agent workspace's Overview. Outbound SDR (here): its own numbers (GET /api/v1/voice/dashboard/summary?agent_type=),
// what needs a person, its campaigns, recent calls (each opens a side panel) and the meetings it booked
// (GET /api/v1/appointments?agent_type=). Inbound SDR answers a phone line and has its own Overview (InboundOverview).
// Only existing data: nothing here computes a metric the backend does not.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Flame, Loader2, PauseCircle, ScanSearch } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { getIntentReviewQueue, getVoiceCampaigns } from '@/lib/api';
import { agentTypeLabel } from '@/lib/agents';
import { REFUSALS } from '@/lib/campaignRefusals';
import { goalLabel } from '@/lib/campaignBrief';
import { canViewOperations } from '@/lib/rbac';
import { formatCount, formatDelta, formatRate } from '@/lib/voiceDashboard';
import KpiCard from '@/components/voice/dashboard/KpiCard';
import { workspacePath } from '@/lib/agentWorkspace';
import CallSidePanel from './CallSidePanel';
import InboundOverview from './InboundOverview';
import { useAgentMeetings, useAgentSummary } from './useAgentData';
import {
  AttentionList, KpiGrid, MeetingsList, MoreLink, OverviewHeader, RecentCallsList, Section,
} from './overviewParts';

const OUTBOUND = 'sdr_outbound';
const FUNNEL_LABELS = { dialed: 'Dialed', connected: 'Connected', interested: 'Interested', hot: 'Hot lead' };

/** Dialed -> Connected -> Interested -> Hot lead, as the summary's funnel defines it. */
function Funnel({ funnel }) {
  const top = funnel?.[0]?.n || 0;
  return (
    <ol className="space-y-2" data-testid="overview-funnel">
      {(funnel || []).map((step) => {
        const width = top ? Math.max(2, Math.round((step.n / top) * 100)) : 0;
        return (
          <li key={step.step} className="grid grid-cols-[120px_1fr_90px] items-center gap-3 text-sm">
            <span className="text-muted-foreground">{FUNNEL_LABELS[step.step] || step.step}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${width}%` }} />
            </span>
            <span className="text-right tabular-nums">
              {formatCount(step.n)}{step.share_of_dialed != null && step.step !== 'dialed' ? ` · ${formatRate(step.share_of_dialed)}` : ''}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function OutboundOverview({ agentType }) {
  const { user } = useAuth();
  const name = agentTypeLabel(agentType);
  const { allowed, summary, error, rangeId, setRangeId, range } = useAgentSummary(agentType);
  const meetings = useAgentMeetings(agentType);
  const [campaigns, setCampaigns] = useState(null);
  const [reviews, setReviews] = useState(null);
  const [openCall, setOpenCall] = useState(null);
  const reviewer = canViewOperations(user);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => getVoiceCampaigns())
      .then((r) => { if (!cancelled) setCampaigns(r?.data?.campaigns || []); })
      .catch(() => { if (!cancelled) setCampaigns([]); });
    if (reviewer) {
      Promise.resolve().then(() => getIntentReviewQueue({ status: 'pending', page_size: 1, agent_type: agentType }))
        .then((r) => { if (!cancelled) setReviews(r?.data?.total ?? null); })
        .catch(() => { if (!cancelled) setReviews(null); });
    }
    return () => { cancelled = true; };
  }, [reviewer, agentType]);

  const kpis = summary?.kpis;
  const attention = [];
  if (kpis?.hot_leads?.value > 0) {
    const hot = kpis.hot_leads.value;
    attention.push({ key: 'hot', icon: Flame, text: `${hot} hot lead${hot === 1 ? '' : 's'} in this period`,
      action: 'Open prospects', to: workspacePath(agentType, 'prospects') });
  }
  if (reviews > 0) {
    attention.push({ key: 'review', icon: ScanSearch, text: `${reviews} call${reviews === 1 ? '' : 's'} waiting for intent review`,
      action: 'Review', to: workspacePath(agentType, 'operations', 'intent-review') });
  }
  // Campaigns are Outbound SDR's only: the platform paused them for a reason someone must fix.
  (campaigns || []).forEach((c) => {
    const refusal = REFUSALS[c.pause_reason_code];
    if (c.status === 'paused' && c.paused_by_kind !== 'user' && refusal) {
      attention.push({ key: `paused-${c.id}`, icon: PauseCircle, text: `${c.name}: ${refusal.title}`,
        action: 'Open campaign', to: workspacePath(agentType, 'campaigns', c.id) });
    }
  });
  const line = kpis
    ? `${name} made ${formatCount(kpis.dialed.value)} call${kpis.dialed.value === 1 ? '' : 's'} (${range.label.toLowerCase()}), ${formatCount(kpis.connected.value)} connected.`
    : (allowed ? 'Loading this agent’s numbers…' : `What ${name} is doing.`);
  const shownCampaigns = (campaigns || []).filter((c) => ['processing', 'scheduled', 'paused'].includes(c.status)).slice(0, 5);

  return (
    <div className="ops space-y-6" data-testid="agent-overview">
      <OverviewHeader user={user} line={line} rangeId={rangeId} onRange={setRangeId} showRange={allowed} />
      {error && <p role="alert" className="flex items-center gap-2 text-sm text-red-600"><AlertTriangle className="h-4 w-4" aria-hidden="true" />{error}</p>}
      {allowed && !summary && !error && <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-primary" aria-label="Loading" /></div>}

      {kpis && (
        <KpiGrid>
          <KpiCard title="Calls made" value={formatCount(kpis.dialed.value)} delta={formatDelta(kpis.dialed, 'count', range.compare)}
            definition="Outbound dials in the period (a number redialled within 60 s counts once)." />
          <KpiCard title="Connect rate" value={formatRate(kpis.connect_rate.value)} delta={formatDelta(kpis.connect_rate, 'rate', range.compare)}
            definition="Connected calls out of calls made." />
          <KpiCard title="Meetings booked" value={formatCount(kpis.meetings_booked?.value)} delta={formatDelta(kpis.meetings_booked, 'count', range.compare)}
            definition={`Calls of ${name} in the period that booked a meeting.`} />
          <KpiCard title="Hot leads" value={formatCount(kpis.hot_leads.value)} delta={formatDelta(kpis.hot_leads, 'count', range.compare)}
            definition="Connected calls the call analysis marked hot." />
        </KpiGrid>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {summary && <Section title="Call funnel" testId="overview-funnel-section"><Funnel funnel={summary.funnel} /></Section>}
        <AttentionList items={attention} />
      </div>

      <Section title="Campaigns" testId="overview-campaigns" action={<MoreLink to={workspacePath(agentType, 'campaigns')}>All campaigns</MoreLink>}>
        {campaigns === null ? <p className="text-sm text-muted-foreground">Loading…</p>
          : shownCampaigns.length === 0 ? (
            <p className="text-sm text-muted-foreground">No running or scheduled campaigns. <Link className="underline" to={workspacePath(agentType, 'campaigns', 'new')}>New campaign</Link></p>
          ) : (
            <ul className="divide-y divide-border">
              {shownCampaigns.map((c) => {
                const total = c.total_leads || 0;
                const done = c.processed_leads || 0;
                const pct = total ? Math.round((done / total) * 100) : 0;
                return (
                  <li key={c.id} className="grid grid-cols-[1fr_160px_110px] items-center gap-4 py-3 text-sm">
                    <div className="min-w-0">
                      <Link to={workspacePath(agentType, 'campaigns', c.id)} className="block truncate font-semibold hover:underline">{c.name}</Link>
                      {c.goal && <p className="text-xs text-muted-foreground">{goalLabel(c.goal)}</p>}
                    </div>
                    <div>
                      <span className="block h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct}
                        aria-valuemin={0} aria-valuemax={100} aria-label={`${c.name} progress`}>
                        <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                      </span>
                      <span className="text-xs tabular-nums text-muted-foreground">{done} / {total} leads</span>
                    </div>
                    <span className="text-right text-xs font-semibold">{c.status_label || c.status}</span>
                  </li>
                );
              })}
            </ul>
          )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        {summary && <RecentCallsList calls={summary.recent_calls} onOpen={setOpenCall} moreTo={workspacePath(agentType, 'call-logs')} />}
        <MeetingsList meetings={meetings} name={name} moreTo={workspacePath(agentType, 'meetings')} />
      </div>

      {openCall && <CallSidePanel call={openCall} agentType={agentType} onClose={() => setOpenCall(null)} />}
    </div>
  );
}

export default function AgentOverview({ agentType }) {
  return agentType === OUTBOUND ? <OutboundOverview agentType={agentType} /> : <InboundOverview agentType={agentType} />;
}
