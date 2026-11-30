import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, PhoneForwarded } from 'lucide-react';
import OpsButton from '@/components/ops/OpsButton';
import RelativeTime from '@/components/ops/RelativeTime';
import StatusBadge from '@/components/ops/StatusBadge';
import { EmptyState, SkeletonRows } from '@/components/ops/States';
import {
  CallRecording, CallTranscript, LeadScorePanel, RealEstateError,
} from '@/components/realEstate/RealEstateBits';
import { callRealEstateLeadAgain, getRealEstateCall } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { PERMISSIONS } from '@/lib/rbac';
import { toast } from 'sonner';
import {
  CALL_STATUS, CALLS_PATH, IDLE_REFRESH_MS, LIVE_REFRESH_MS, NEW_CALL_PATH, batchPath, callOutcome, callProblem,
  callRefusal, isCallActive, isNotFound, newKey, refreshInterval, statusOf,
} from '@/lib/realEstate';
import useHiringData from '../hiring/useHiringData';
import useBulkIntents from './useBulkIntents';

function BackLink() {
  return (
    <Link to={CALLS_PATH}
      className="inline-flex items-center gap-1 text-sm font-medium text-[color:var(--ops-accent-ink)] hover:underline">
      <ArrowLeft className="h-4 w-4" /> All calls
    </Link>
  );
}

const FACT_LABELS = [['purpose', 'Purpose'], ['property_type', 'Looking for'], ['budget', 'Budget'], ['callback_time', 'Call back']];

/** Why a bulk call was placed: its upload's intent and project (backend app/agents/real_estate/bulk.py). */
function CallPurposePanel({ call, intentLabel }) {
  if (!call.batch_id) return null;
  return (
    <section aria-label="Why this call" className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <h3 className="font-semibold">Why this call</h3>
      <dl className="space-y-1.5">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Intent</dt>
          <dd className="text-right">{call.intent ? intentLabel(call.intent) : 'General call'}</dd>
        </div>
        {call.project && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Project</dt><dd className="text-right">{call.project}</dd>
          </div>
        )}
      </dl>
      <Link to={batchPath(call.batch_id)} className="text-[color:var(--ops-accent-ink)] hover:underline">Open the upload</Link>
    </section>
  );
}

/** What the lead said, extracted after the call (backend app/agents/real_estate/extraction.py). */
function LeadFactsPanel({ facts, intentLabel }) {
  const rows = FACT_LABELS.filter(([key]) => facts?.[key]);
  if (facts?.intent) rows.unshift(['intent', 'Lead wanted']);
  if (!rows.length) return null;
  return (
    <section aria-label="What the lead said" className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <h3 className="font-semibold">What the lead said</h3>
      <dl className="space-y-1.5">
        {rows.map(([key, label]) => (
          <div key={key} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right">{key === 'intent' ? intentLabel(facts.intent) : facts[key]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function KnowledgeBasePanel({ text }) {
  return (
    <section aria-label="Knowledge base" className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <h3 className="font-semibold">Knowledge base on this call</h3>
      {text
        ? <pre className="max-h-80 overflow-auto whitespace-pre-wrap font-sans text-muted-foreground">{text}</pre>
        : <p className="text-muted-foreground">None: the agent used its standard script.</p>}
    </section>
  );
}

/**
 * One call: its state and outcome, the site visit it booked, its transcript and recording, and the knowledge base
 * it was given. Refreshes every 5 s while the call runs, otherwise every 30 s. "Call again" opens New call with the
 * same name and number (the new call uses the organisation's saved knowledge base); for a bulk call it calls the lead
 * again in its upload, only when the call was not answered.
 */
export default function CallPage() {
  const { callId } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { intentLabel } = useBulkIntents();
  const [refreshMs, setRefreshMs] = useState(IDLE_REFRESH_MS);
  const [againKey, setAgainKey] = useState(null);
  const [calling, setCalling] = useState(false);
  const { data: call, error, reload } = useHiringData(() => getRealEstateCall(callId), [callId], { pollMs: refreshMs });

  useEffect(() => { if (call) setRefreshMs(refreshInterval(call)); }, [call]);

  if (!call) {
    return (
      <section aria-label="Call" className="space-y-4">
        <BackLink />
        {error && isNotFound(error)
          ? <EmptyState title="Call not found" body="It may have been removed, or it is not in your organisation." />
          : error ? <RealEstateError error={error} onRetry={reload} /> : <SkeletonRows rows={3} label="Loading the call" />}
      </section>
    );
  }

  const state = statusOf(CALL_STATUS, call.status);
  const outcome = callOutcome(call);
  const problem = callProblem(call);
  const live = refreshMs === LIVE_REFRESH_MS;
  // A new call uses the organisation's saved knowledge base, not this call's.
  const answered = call.status === 'ended' && call.outcome === 'answered';
  const callAgain = async () => {
    if (!call.batch_id) {
      navigate(NEW_CALL_PATH, { state: { prefill: { lead_name: call.lead_name, phone_number: call.phone_number } } });
      return;
    }
    const key = againKey || newKey();
    setAgainKey(key);
    setCalling(true);
    try {
      await callRealEstateLeadAgain(call.id, { idempotency_key: key });
      toast.success(`Calling ${call.lead_name} again`);
      navigate(batchPath(call.batch_id));
    } catch (e) {
      const refusal = e?.response ? callRefusal(e) : { message: 'The call was not placed.', hint: 'Try again.' };
      toast.error(refusal.hint ? `${refusal.message} ${refusal.hint}` : refusal.message);
    } finally {
      setCalling(false);
    }
  };

  return (
    <section aria-label="Call" className="space-y-5">
      <BackLink />
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">{call.lead_name}</h2>
          <p className="text-sm text-muted-foreground"><span className="ops-num">{call.phone_number}</span> · placed <RelativeTime iso={call.created_at} /></p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {live && <span className="text-xs text-muted-foreground">Updating every few seconds</span>}
          <StatusBadge label={state.label} tone={state.tone} />
          {outcome && <StatusBadge label={outcome.label} tone={outcome.tone} />}
          {can(PERMISSIONS.REAL_ESTATE_CALL) && !isCallActive(call) && !(call.batch_id && answered) && (
            <OpsButton size="sm" onClick={callAgain} busy={calling}><PhoneForwarded className="h-4 w-4" /> Call again</OpsButton>
          )}
        </div>
      </header>

      {error && <RealEstateError error={error} onRetry={reload} />}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <article className="space-y-3 rounded-xl border border-border bg-card p-4">
            <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Started</dt><dd><RelativeTime iso={call.dialed_at || call.created_at} /></dd></div>
              <div><dt className="text-muted-foreground">Ended</dt><dd><RelativeTime iso={call.ended_at} /></dd></div>
            </dl>
            {problem && <p className="text-sm text-[color:var(--ops-warn)]">{problem}</p>}
            {(call.has_transcript || call.has_recording) ? (
              <div className="space-y-2">
                {call.has_transcript && <CallTranscript callId={call.id} />}
                {call.has_recording && <CallRecording callId={call.id} />}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {isCallActive(call) ? 'The transcript and recording appear here after the call.' : 'No transcript or recording for this call.'}
              </p>
            )}
          </article>
        </div>
        <aside className="space-y-4">
          <LeadScorePanel score={call.lead_score} />
          <CallPurposePanel call={call} intentLabel={intentLabel} />
          <LeadFactsPanel facts={call.lead_facts} intentLabel={intentLabel} />
          <KnowledgeBasePanel text={call.knowledge_base} />
        </aside>
      </div>
    </section>
  );
}
