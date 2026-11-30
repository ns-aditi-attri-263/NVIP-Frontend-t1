import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, PhoneForwarded } from 'lucide-react';
import { toast } from 'sonner';
import OpsButton from '@/components/ops/OpsButton';
import RelativeTime from '@/components/ops/RelativeTime';
import StatusBadge from '@/components/ops/StatusBadge';
import { EmptyState, ScrollTable, SkeletonRows } from '@/components/ops/States';
import { CONTROL } from '@/components/hiring/HiringBits';
import { LeadScoreBadge, RealEstateError } from '@/components/realEstate/RealEstateBits';
import { callRealEstateBatchAgain, callRealEstateLeadAgain, getRealEstateBatch } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { PERMISSIONS } from '@/lib/rbac';
import {
  BULK_PATH, CALL_STATUS, IDLE_REFRESH_MS, LEAD_STATE, LEAD_TEMPERATURES, LIVE_REFRESH_MS, NOT_SCORED, callOutcome,
  callPath, callProblem, callRefusal, isNotFound, leadsShown, newKey, statusOf,
} from '@/lib/realEstate';
import useHiringData from '../hiring/useHiringData';
import useBulkIntents from './useBulkIntents';

function BackLink() {
  return (
    <Link to={BULK_PATH}
      className="inline-flex items-center gap-1 text-sm font-medium text-[color:var(--ops-accent-ink)] hover:underline">
      <ArrowLeft className="h-4 w-4" /> All uploads
    </Link>
  );
}

/**
 * One bulk upload: each lead's latest call, how it went and what the lead turned out to want. Nothing is retried on
 * its own: a lead not answered can be called again by hand, one by one or all at once. Refreshes every 5 s while a
 * lead is being called, otherwise every 30 s.
 */
export default function BatchPage() {
  const { batchId } = useParams();
  const { can } = useAuth();
  const canCall = can(PERMISSIONS.REAL_ESTATE_CALL);
  const { intentLabel } = useBulkIntents();
  const [refreshMs, setRefreshMs] = useState(IDLE_REFRESH_MS);
  const [busy, setBusy] = useState(null); // a call id, or 'all'
  const [keys, setKeys] = useState({}); // one key per "Call again" target, kept to retry the same click
  const [temperature, setTemperature] = useState('');
  const [byScore, setByScore] = useState(false);
  const { data: batch, error, reload } = useHiringData(() => getRealEstateBatch(batchId), [batchId],
    { pollMs: refreshMs });

  useEffect(() => {
    if (batch) setRefreshMs(batch.running ? LIVE_REFRESH_MS : IDLE_REFRESH_MS);
  }, [batch]);

  if (!batch) {
    return (
      <section aria-label="Upload" className="space-y-4">
        <BackLink />
        {error && isNotFound(error)
          ? <EmptyState title="Upload not found" body="It may have been removed, or it is not in your organisation." />
          : error ? <RealEstateError error={error} onRetry={reload} /> : <SkeletonRows rows={3} label="Loading the upload" />}
      </section>
    );
  }

  const again = async (target) => {
    const key = keys[target] || newKey();
    setKeys((k) => ({ ...k, [target]: key }));
    setBusy(target);
    try {
      const request = target === 'all'
        ? callRealEstateBatchAgain(batch.id, { idempotency_key: key })
        : callRealEstateLeadAgain(target, { idempotency_key: key });
      const { status } = await request;
      toast.success(status === 200 ? 'That call was already placed again.' : 'Calling again');
      setKeys((k) => {
        const next = { ...k };
        delete next[target]; // that click is done: the next one is a new request
        return next;
      });
      reload();
    } catch (e) {
      const refusal = e?.response ? callRefusal(e) : { message: 'The call was not placed.', hint: 'Try again.' };
      toast.error(refusal.hint ? `${refusal.message} ${refusal.hint}` : refusal.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label="Upload" className="space-y-5">
      <BackLink />
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">{batch.file_name || 'Upload'}</h2>
          <p className="text-sm text-muted-foreground" data-testid="batch-counts">
            {`${batch.lead_count} leads · ${batch.running} calling · ${batch.answered} answered · `
              + `${batch.not_answered} not answered · started `}<RelativeTime iso={batch.created_at} />
          </p>
        </div>
        {canCall && batch.not_answered > 0 && (
          <OpsButton size="sm" onClick={() => again('all')} busy={busy === 'all'} disabled={busy !== null}>
            <PhoneForwarded className="h-4 w-4" /> {`Call again: all not answered (${batch.not_answered})`}
          </OpsButton>
        )}
      </header>

      {error && <RealEstateError error={error} onRetry={reload} />}

      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">Lead score
          <select value={temperature} onChange={(e) => setTemperature(e.target.value)} className={`${CONTROL} w-44`}>
            <option value="">All leads</option>
            {LEAD_TEMPERATURES.map((label) => <option key={label} value={label}>{label}</option>)}
            <option value={NOT_SCORED}>Not scored</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">Order
          <select value={byScore ? 'score' : 'called'} onChange={(e) => setByScore(e.target.value === 'score')}
            className={`${CONTROL} w-48`}>
            <option value="called">First called first</option>
            <option value="score">Highest score first</option>
          </select>
        </label>
      </div>

      <ScrollTable label="Leads">
        <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-semibold">Lead</th>
            <th className="px-4 py-3 font-semibold">Phone</th>
            <th className="px-4 py-3 font-semibold">Intent</th>
            <th className="px-4 py-3 font-semibold">Project</th>
            <th className="px-4 py-3 font-semibold">Latest call</th>
            <th className="px-4 py-3 font-semibold">Lead wanted</th>
            <th className="px-4 py-3 font-semibold">Lead score</th>
            <th className="px-4 py-3 font-semibold"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {leadsShown(batch.leads, temperature, byScore).map(({ state, calls, call }) => {
            const lead = statusOf(LEAD_STATE, state);
            const status = statusOf(CALL_STATUS, call.status);
            const outcome = callOutcome(call);
            const problem = callProblem(call);
            return (
              <tr key={call.phone_number} data-testid={`batch-lead-${call.id}`}>
                <td className="px-4 py-3 font-medium">
                  <Link to={callPath(call.id)} className="text-[color:var(--ops-accent-ink)] hover:underline">
                    {call.lead_name}
                  </Link>
                  {calls > 1 && <span className="block text-xs text-muted-foreground">{`${calls} calls`}</span>}
                </td>
                <td className="px-4 py-3 ops-num">{call.phone_number}</td>
                <td className="px-4 py-3">{call.intent ? intentLabel(call.intent) : 'General call'}</td>
                <td className="px-4 py-3">{call.project || '—'}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    <StatusBadge label={lead.label} tone={lead.tone} />
                    {state !== 'answered' && <StatusBadge label={status.label} tone={status.tone} />}
                    {outcome && state !== 'answered' && <StatusBadge label={outcome.label} tone={outcome.tone} />}
                  </div>
                  {problem && <span className="mt-1 block text-xs text-muted-foreground">{problem}</span>}
                </td>
                <td className="px-4 py-3">
                  {call.lead_facts?.intent ? intentLabel(call.lead_facts.intent) : <span className="text-muted-foreground">—</span>}
                </td>
                <td className="px-4 py-3"><LeadScoreBadge score={call.lead_score} /></td>
                <td className="px-4 py-3 text-right">
                  {canCall && state === 'not_answered' && (
                    <OpsButton size="sm" onClick={() => again(call.id)} busy={busy === call.id} disabled={busy !== null}>
                      <PhoneForwarded className="h-4 w-4" /> Call again
                    </OpsButton>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>
    </section>
  );
}
