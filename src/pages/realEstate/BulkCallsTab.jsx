import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, FileUp, PhoneOutgoing, X } from 'lucide-react';
import { toast } from 'sonner';
import OpsButton from '@/components/ops/OpsButton';
import RelativeTime from '@/components/ops/RelativeTime';
import StatusBadge from '@/components/ops/StatusBadge';
import { EmptyState, ScrollTable, SkeletonRows } from '@/components/ops/States';
import { FormError } from '@/components/hiring/HiringBits';
import { RealEstateError } from '@/components/realEstate/RealEstateBits';
import {
  downloadRealEstateBulkTemplate, listRealEstateBatches, previewRealEstateBulkFile, startRealEstateBatch,
} from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { PERMISSIONS } from '@/lib/rbac';
import {
  BULK_FILE_TYPES, IDLE_REFRESH_MS, LIVE_REFRESH_MS, MAX_BULK_FILE_BYTES, ROW_STATE, batchPath, callRefusal, newKey,
  statusOf,
} from '@/lib/realEstate';
import useHiringData from '../hiring/useHiringData';
import useBulkIntents from './useBulkIntents';

/** Why the checked file cannot be called now, or null when it can. */
function startProblem(preview) {
  if (!preview.calling_hours.open) return preview.calling_hours.message;
  if (preview.blocked) return preview.blocked.message;
  if (!preview.to_call) return 'No lead in this file can be called.';
  if (preview.to_call > preview.free_slots) {
    return `Only ${preview.free_slots} call${preview.free_slots === 1 ? '' : 's'} can start now and this file has `
      + `${preview.to_call} leads to call. Remove some leads, or wait for running calls to end.`;
  }
  return null;
}

function PreviewRows({ rows, intentLabel }) {
  return (
    <ScrollTable label="Leads in the file">
      <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
        <tr>
          <th className="px-3 py-2 font-semibold">Row</th>
          <th className="px-3 py-2 font-semibold">Name</th>
          <th className="px-3 py-2 font-semibold">Phone</th>
          <th className="px-3 py-2 font-semibold">Intent</th>
          <th className="px-3 py-2 font-semibold">Project</th>
          <th className="px-3 py-2 font-semibold">Check</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {rows.map((row) => {
          const state = statusOf(ROW_STATE, row.state);
          return (
            <tr key={row.row} data-testid={`preview-row-${row.row}`}>
              <td className="px-3 py-2 ops-num text-muted-foreground">{row.row}</td>
              <td className="px-3 py-2">{row.lead_name || '—'}</td>
              <td className="px-3 py-2 ops-num">{row.phone_number || '—'}</td>
              <td className="px-3 py-2">{row.intent ? intentLabel(row.intent) : 'General call'}</td>
              <td className="px-3 py-2">{row.project || '—'}</td>
              <td className="px-3 py-2">
                <div className="flex flex-col items-start gap-1">
                  <StatusBadge label={state.label} tone={state.tone} />
                  {row.message && <span className="text-xs text-muted-foreground">{row.message}</span>}
                  {row.warning && <span className="text-xs text-[color:var(--ops-warn)]">{row.warning}</span>}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </ScrollTable>
  );
}

/** Upload a file of leads, see every row checked, then call them all at once. Nothing is saved before "Call". */
function BulkUpload() {
  const navigate = useNavigate();
  const { intentLabel } = useBulkIntents();
  const fileInput = useRef(null);
  const [preview, setPreview] = useState(null);
  const [key, setKey] = useState(null);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState(null);
  const [downloading, setDownloading] = useState(false);

  const downloadTemplate = async () => {
    setDownloading(true);
    try {
      const response = await downloadRealEstateBulkTemplate();
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'real-estate-leads.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error('The template could not be downloaded. Try again.');
    } finally {
      setDownloading(false);
    }
  };

  const check = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPreview(null);
    setProblem(null);
    if (file.size > MAX_BULK_FILE_BYTES) {
      setProblem({ message: `${file.name} is larger than ${MAX_BULK_FILE_BYTES / 1024} KB.`,
        hint: 'Split the leads into smaller files.' });
      return;
    }
    setChecking(true);
    try {
      const { data } = await previewRealEstateBulkFile(file);
      setPreview(data);
      setKey(newKey()); // one key per checked file: a retried "Call" makes one batch
    } catch (e) {
      setProblem(e?.response ? callRefusal(e) : { message: 'The file could not be checked.', hint: 'Try again.' });
    } finally {
      setChecking(false);
    }
  };

  const start = async () => {
    setStarting(true);
    setProblem(null);
    try {
      const rows = preview.rows.filter((row) => row.state === 'call').map(({ row, lead_name, phone_number, intent, project }) => ({
        row, lead_name, phone_number, intent, project }));
      const { data, status } = await startRealEstateBatch({ file_name: preview.file_name, idempotency_key: key, rows });
      toast.success(status === 200 ? 'Those leads were already called.' : `Calling ${data.lead_count} leads`);
      navigate(batchPath(data.id));
    } catch (e) {
      const refusal = e?.response ? callRefusal(e) : { message: 'The calls were not started.', hint: 'Try again.' };
      const rows = e?.response?.data?.detail?.rows;
      setProblem(rows?.length ? { ...refusal, rows } : refusal);
    } finally {
      setStarting(false);
    }
  };

  const clear = () => { setPreview(null); setProblem(null); };
  const blocker = preview ? startProblem(preview) : null;

  return (
    <section aria-label="Upload leads" className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="space-y-1">
        <h3 className="font-semibold">Call leads from a file</h3>
        <p className="text-sm text-muted-foreground">
          Upload an Excel or CSV file with the columns Name, Phone, Intent and Project. Every lead you can call is called
          at once, up to your free call slots, and nothing is retried on its own.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <OpsButton size="sm" type="button" onClick={downloadTemplate} busy={downloading}>
          <Download className="h-4 w-4" /> Download template
        </OpsButton>
        <input ref={fileInput} type="file" accept={BULK_FILE_TYPES} onChange={check} className="hidden"
          aria-label="Upload a file of leads" data-testid="bulk-file" />
        <OpsButton size="sm" variant="primary" type="button" onClick={() => fileInput.current?.click()} busy={checking}>
          <FileUp className="h-4 w-4" /> {checking ? 'Checking…' : 'Upload file'}
        </OpsButton>
        {preview && (
          <OpsButton size="sm" variant="quiet" type="button" onClick={clear}><X className="h-4 w-4" /> Clear</OpsButton>
        )}
      </div>

      {problem && (
        <div className="space-y-1 text-sm" data-testid="bulk-problem">
          <FormError>{problem.message}</FormError>
          {problem.hint && <p className="text-muted-foreground">{problem.hint}</p>}
          {problem.rows && (
            <ul className="list-disc pl-5 text-muted-foreground">
              {problem.rows.map((row) => <li key={`${row.row}-${row.code}`}>{`Row ${row.row}: ${row.message}`}</li>)}
            </ul>
          )}
        </div>
      )}

      {preview && (
        <div className="space-y-3" data-testid="bulk-preview">
          <p className="text-sm" data-testid="bulk-summary">
            <span className="font-medium">{preview.file_name}</span>
            {`: ${preview.to_call} to call · ${preview.skipped} skipped · ${preview.problems} cannot be called`}
            {preview.warnings ? ` · ${preview.warnings} with a warning` : ''}
          </p>
          <p className="text-sm text-muted-foreground" data-testid="bulk-slots">
            {preview.limit === null
              ? `Up to ${preview.free_slots} leads per upload.`
              : `Free call slots now: ${preview.free_slots} of ${preview.limit}.`}
            {preview.knowledge_base_version === null
              ? ' No knowledge base is saved: the agent uses its standard script.'
              : ` Calls use knowledge base version ${preview.knowledge_base_version}.`}
          </p>
          <PreviewRows rows={preview.rows} intentLabel={intentLabel} />
          <div className="flex flex-wrap items-center justify-end gap-3">
            {blocker && <p className="text-sm text-[color:var(--ops-warn)]" data-testid="bulk-blocker">{blocker}</p>}
            <OpsButton variant="primary" type="button" onClick={start} busy={starting}
              disabled={!preview.can_start || starting}>
              <PhoneOutgoing className="h-4 w-4" />
              {` Call ${preview.to_call} lead${preview.to_call === 1 ? '' : 's'}`}
            </OpsButton>
          </div>
        </div>
      )}
    </section>
  );
}

/** Earlier uploads, newest first; refreshed every 5 s while one is still calling. */
function BatchList() {
  const [refreshMs, setRefreshMs] = useState(IDLE_REFRESH_MS);
  const { data: batches, error, reload } = useHiringData(() => listRealEstateBatches(), [], { pollMs: refreshMs });
  useEffect(() => {
    if (batches) setRefreshMs(batches.some((batch) => batch.running) ? LIVE_REFRESH_MS : IDLE_REFRESH_MS);
  }, [batches]);

  return (
    <section aria-label="Bulk uploads" className="space-y-3">
      <h3 className="font-semibold">Uploads</h3>
      {error && <RealEstateError error={error} onRetry={reload} />}
      {!batches ? (!error && <SkeletonRows rows={2} label="Loading uploads" />)
        : batches.length === 0 ? <EmptyState title="No uploads yet" body="Leads called from a file appear here." />
          : (
            <ScrollTable label="Uploads">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-semibold">File</th>
                  <th className="px-4 py-3 font-semibold">Started</th>
                  <th className="px-4 py-3 font-semibold">Leads</th>
                  <th className="px-4 py-3 font-semibold">Calling</th>
                  <th className="px-4 py-3 font-semibold">Answered</th>
                  <th className="px-4 py-3 font-semibold">Not answered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {batches.map((batch) => (
                  <tr key={batch.id} data-testid={`batch-row-${batch.id}`}>
                    <td className="px-4 py-3 font-medium">
                      <Link to={batchPath(batch.id)} className="text-[color:var(--ops-accent-ink)] hover:underline">
                        {batch.file_name || 'Upload'}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground"><RelativeTime iso={batch.created_at} /></td>
                    <td className="px-4 py-3 ops-num">{batch.lead_count}</td>
                    <td className="px-4 py-3 ops-num">{batch.running}</td>
                    <td className="px-4 py-3 ops-num">{batch.answered}</td>
                    <td className="px-4 py-3 ops-num">{batch.not_answered}</td>
                  </tr>
                ))}
              </tbody>
            </ScrollTable>
          )}
    </section>
  );
}

/** "Bulk calls": upload a file of leads (those who may place calls) and every earlier upload (everyone). */
export default function BulkCallsTab() {
  const { can } = useAuth();
  return (
    <div className="space-y-6">
      {can(PERMISSIONS.REAL_ESTATE_CALL) && <BulkUpload />}
      <BatchList />
    </div>
  );
}
