// A recent call opened from an agent's Overview, in a right-hand panel: recording, lead score, summary, next step and
// the actions a person takes from there. Everything comes from existing endpoints: the call log
// (GET /api/call-logs/{id}), its recording URL, its intent assessment (prospect and recommended action) and that
// prospect's lead score.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import OpsButton from '@/components/ops/OpsButton';
import { Button } from '@/components/ui/button';
import ConfirmDialog from '@/components/ops/ConfirmDialog';
import { errorMessage } from '@/hooks/useApiAction';
import { useAuth } from '@/lib/AuthContext';
import {
  addDoNotCall, getCallIntentAssessment, getCallLogDetail, getCallRecordingUrl, getLeadScore,
} from '@/lib/api';
import { canViewOperations } from '@/lib/rbac';
import { OUTCOME_LABELS, formatCallTime, formatDuration } from '@/lib/voiceDashboard';
import { workspacePath } from '@/lib/agentWorkspace';

const humanize = (value) => (value ? String(value).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : null);

function Row({ label, children }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <div className="text-sm">{children}</div>
    </div>
  );
}

export default function CallSidePanel({ call, agentType, onClose }) {
  const { user } = useAuth();
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [recording, setRecording] = useState(null);
  const [assessment, setAssessment] = useState(null);
  const [score, setScore] = useState(null);
  const [confirmDnc, setConfirmDnc] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = (await getCallLogDetail(call.id)).data;
        if (cancelled) return;
        setDetail(data);
        if (data?.recording_url) {
          getCallRecordingUrl(call.id).then((r) => { if (!cancelled) setRecording(r.data?.url || null); }).catch(() => {});
        }
      } catch (e) {
        if (!cancelled) setError(errorMessage(e, 'This call could not be loaded.'));
      }
      try {
        const found = (await getCallIntentAssessment(call.id)).data?.assessment || null;
        if (cancelled) return;
        setAssessment(found);
        if (found?.prospect_id) {
          const lead = (await getLeadScore(found.prospect_id)).data;
          if (!cancelled) setScore(lead?.lead_score ?? null);
        }
      } catch {
        // No assessment or score yet: those rows say so.
      }
    })();
    return () => { cancelled = true; };
  }, [call.id]);

  const phone = detail?.phone_number;
  const dnc = async () => {
    try {
      await addDoNotCall(phone, 'Marked from the agent overview');
      toast.success('Added to the do-not-call list');
      return true;
    } catch (e) {
      toast.error(errorMessage(e, 'Could not add the number to the do-not-call list'));
      return false;
    }
  };
  const callAgain = phone
    ? `${workspacePath('sdr_outbound', 'single-call')}?${new URLSearchParams({ phone, ...(detail?.customer_name ? { name: detail.customer_name } : {}) })}`
    : null;

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="ops w-full overflow-y-auto sm:max-w-md" data-testid="call-side-panel">
        <SheetHeader>
          <SheetTitle>{call.lead_label}</SheetTitle>
          <SheetDescription>
            {[formatCallTime(call.started_at), OUTCOME_LABELS[call.outcome] || call.outcome, formatDuration(call.duration_seconds)].filter(Boolean).join(' · ')}
          </SheetDescription>
        </SheetHeader>
        {error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}
        {!detail && !error && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-primary" aria-label="Loading the call" /></div>}
        {detail && (
          <div className="mt-5 space-y-5">
            <Row label="Recording">
              {recording ? <audio controls src={recording} className="w-full" data-testid="call-recording" />
                : <span className="text-muted-foreground">{detail.recording_url ? 'Loading the recording…' : 'No recording for this call.'}</span>}
            </Row>
            <Row label="Lead score">
              {score != null ? <span className="text-lg font-semibold tabular-nums" data-testid="call-lead-score">{Math.round(score)}</span>
                : <span className="text-muted-foreground">Not scored yet.</span>}
            </Row>
            <Row label="Summary">
              {detail.summary ? <p className="whitespace-pre-line">{detail.summary}</p>
                : <span className="text-muted-foreground">{detail.analysis_pending ? 'The summary is on its way.' : 'No summary for this call.'}</span>}
            </Row>
            <Row label="Next step">
              {assessment?.recommended_action ? <span data-testid="call-next-step">{humanize(assessment.recommended_action)}</span>
                : <span className="text-muted-foreground">No recommendation yet.</span>}
            </Row>
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <Button asChild variant="outline" size="sm">
                <Link to={`${workspacePath(agentType, 'call-logs')}?call=${encodeURIComponent(detail.id ?? call.id)}`}>Open transcript</Link>
              </Button>
              {callAgain && <Button asChild variant="outline" size="sm"><Link to={callAgain}>Call again</Link></Button>}
              {phone && canViewOperations(user) && (
                <OpsButton variant="outline" size="sm" onClick={() => setConfirmDnc(true)}>Do not call</OpsButton>
              )}
            </div>
          </div>
        )}
        <ConfirmDialog open={confirmDnc} onOpenChange={setConfirmDnc} title="Add this number to the do-not-call list?"
          description="No agent will call this number again until it is removed from the list." confirmLabel="Do not call"
          danger onConfirm={dnc} />
      </SheetContent>
    </Sheet>
  );
}
