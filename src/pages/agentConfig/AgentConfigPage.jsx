import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertCircle, ArrowLeft, Check, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import OpsButton from '@/components/ops/OpsButton';
import ConfirmDialog from '@/components/ops/ConfirmDialog';
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from '@/components/ops/States';
import { errorMessage } from '@/hooks/useApiAction';
import { useAuth } from '@/lib/AuthContext';
import {
  createAgentInstanceDraft, discardAgentInstanceDraft, getAgentInstance, getAgentInstanceVersion, getBuilderLanguages,
  getBusinessProfile, getCatalogItems, getCatalogSettings, listOwnPhoneNumbers, previewAgentInstance, publishAgentInstanceVersion, rebaseAgentInstanceDraft,
  restoreAgentInstanceVersion, updateAgentInstanceDraft,
} from '@/lib/api';
import { agentTypeLabel, canonicalAgentType, isConfigurableAgentType } from '@/lib/agents';
import {
  fieldErrors, getPath, publishProblems, publishedModeMessage, reapplyEdits, setPath, staleDraft,
} from '@/lib/agentInstances';
import { canConfigureAgents, canForcePublish, canManageBilling, featureOn } from '@/lib/rbac';
import { cn } from '@/lib/utils';
import { STEP_PANELS, VersionSummary, fieldPropsFor, stepForPath, stepsFor, tabProblems } from './steps';
import { TabFooter } from './configParts';
import useCallPreview from '@/hooks/useCallPreview';
import StaleDraftDialog from './StaleDraftDialog';
import VersionHistory from './VersionHistory';
import PreviewPanel from './PreviewPanel';
import { FieldUseProvider } from './fields';
import { displayTimeZone, formatDateTime } from '@/lib/ops';

export const AUTOSAVE_MS = 1000;
// The preview panel's shown/hidden choice, kept for the browser session.
export const PREVIEW_KEY = 'nvip.agentConfig.preview';
const BUILDER_LINK = '/voice_agent?tab=create';
// Where "back" leads: the Agents page, or (in an agent workspace) that agent's Overview.
const DEFAULT_BACK = Object.freeze({ to: '/agents', label: 'Agents' });

/** Move focus to the first field with an error (after its step has rendered). */
function focusField(path) {
  setTimeout(() => {
    const el = document.querySelector(`[data-field="${CSS.escape ? CSS.escape(path) : path}"]`);
    if (el && typeof el.focus === 'function') el.focus();
  }, 0);
}



/** One agent type's configuration: wizard on first setup, tabs afterwards; drafts autosave; versions on the side. */
export function AgentConfigEditor({ agentType, user, back = DEFAULT_BACK }) {
  const steps = useMemo(() => stepsFor(agentType), [agentType]);
  const [state, setState] = useState('loading'); // loading | ready | error | not_in_plan | disabled
  const [stateMessage, setStateMessage] = useState(null);
  const [instance, setInstance] = useState(null);
  const [draft, setDraft] = useState(null);
  const [payload, setPayload] = useState({});
  // The live (published) version's payload: what "Reset tab to live" restores.
  const [livePayload, setLivePayload] = useState(null);
  const [savedAt, setSavedAt] = useState(null);
  const [saveStatus, setSaveStatus] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [errors, setErrors] = useState({});
  const [conflicts, setConflicts] = useState([]);
  const [rebaseNote, setRebaseNote] = useState(null);
  const [stale, setStale] = useState(null);
  const [publishedNote, setPublishedNote] = useState(null);
  const [stepId, setStepId] = useState(steps[0].id);
  const [previewShown, setPreviewShown] = useState(() => sessionStorage.getItem(PREVIEW_KEY) !== 'hidden');
  const [resetting, setResetting] = useState(null);
  const [busy, setBusy] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [discarding, setDiscarding] = useState(false);
  const [context, setContext] = useState({});

  const payloadRef = useRef(payload);
  const draftRef = useRef(draft);
  const dirtyRef = useRef(false);
  const timerRef = useRef(null);
  // The Business details step's save while it has unsaved changes (steps.jsx BusinessStep); null otherwise.
  const businessFlushRef = useRef(null);
  const flushBusiness = () => (businessFlushRef.current ? businessFlushRef.current() : Promise.resolve(true));
  draftRef.current = draft;

  const loadInstance = useCallback(async () => {
    try {
      const row = (await getAgentInstance(agentType)).data;
      setInstance(row);
      return row;
    } catch (e) {
      if (e?.response?.status === 404) { setInstance(null); return null; }
      throw e;
    }
  }, [agentType]);

  const load = useCallback(async () => {
    try {
      const row = await loadInstance();
      const [d, p] = await Promise.all([
        row?.draft_version != null ? getAgentInstanceVersion(agentType, row.draft_version) : null,
        row?.published_version != null ? getAgentInstanceVersion(agentType, row.published_version) : null,
      ]);
      const next = d?.data?.payload ?? p?.data?.payload ?? {};
      setDraft(d?.data || null);
      setLivePayload(p?.data?.payload ?? null);
      setPayload(next);
      payloadRef.current = next;
      dirtyRef.current = false;
      setState('ready');
    } catch (e) {
      if (e?.response?.status === 403) { setState('disabled'); setStateMessage(errorMessage(e, null)); return; }
      setState('error');
      setStateMessage(errorMessage(e, 'Check your connection and try again.'));
    }
  }, [agentType, loadInstance]);

  useEffect(() => { load(); }, [load]);

  // What the steps show besides the payload. Each part fails on its own, with its own note.
  useEffect(() => {
    let cancelled = false;
    const set = (patch) => { if (!cancelled) setContext((c) => ({ ...c, ...patch })); };
    const loadBusiness = () => getBusinessProfile().then((r) => set({ business: r.data, businessError: null }))
      .catch((e) => set({ business: null, businessError: errorMessage(e, 'Your business details could not be loaded.') }));
    set({ reloadBusiness: loadBusiness, onBusinessSaved: (profile) => set({ business: profile }) });
    loadBusiness();
    listOwnPhoneNumbers().then((r) => set({ numbers: r.data || [] }))
      .catch((e) => set({ numbers: null, numbersError: errorMessage(e, 'Your phone numbers could not be loaded.') }));
    getCatalogItems().then((r) => set({ catalog: r.data?.items || [] }))
      .catch((e) => set({ catalog: null, catalogError: errorMessage(e, 'The catalog could not be loaded.') }));
    // Currency and number format for the catalog step's prices; without them prices show in INR.
    Promise.resolve().then(() => getCatalogSettings()).then((r) => set({ catalogSettings: r.data || null }))
      .catch(() => set({ catalogSettings: null }));
    getBuilderLanguages().then((r) => set({ languages: r.data || [] })).catch(() => set({ languages: [] }));
    return () => { cancelled = true; };
  }, []);

  // ── Autosave ──

  const save = useCallback(async () => {
    clearTimeout(timerRef.current);
    const current = draftRef.current;
    if (!dirtyRef.current || !current) return true;
    dirtyRef.current = false;
    setSaveStatus('saving');
    try {
      await updateAgentInstanceDraft(agentType, current.version, payloadRef.current);
      setSaveStatus('saved');
      setSavedAt(new Date());
      setSaveError(null);
      setErrors({});
      return true;
    } catch (e) {
      const byField = fieldErrors(e);
      if (Object.keys(byField).length) setErrors(byField);
      setSaveStatus('error');
      setSaveError(errorMessage(e, 'Could not save'));
      dirtyRef.current = true;
      if (e?.response?.status === 409) await load();
      return false;
    }
  }, [agentType, load]);

  const saveRef = useRef(save);
  saveRef.current = save;
  // Leaving the page saves what is pending.
  useEffect(() => () => { if (dirtyRef.current) saveRef.current(); }, []);

  const update = useCallback((path, value) => {
    if (!draftRef.current) return;
    setPayload((prev) => {
      const next = setPath(prev, path, value);
      payloadRef.current = next;
      return next;
    });
    dirtyRef.current = true;
    setSaveStatus('unsaved');
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => saveRef.current(), AUTOSAVE_MS);
  }, []);

  const showErrors = useCallback((byField) => {
    setErrors(byField);
    const first = steps.flatMap((s) => Object.keys(byField).filter((p) => stepForPath(p, steps)?.id === s.id))[0]
      || Object.keys(byField)[0];
    const step = first && stepForPath(first, steps);
    if (step) setStepId(step.id);
    if (first) focusField(first);
  }, [steps]);

  // ── Life cycle ──

  const startEditing = async () => {
    setBusy('start');
    try {
      const created = (await createAgentInstanceDraft(agentType, {})).data;
      await loadInstance();
      setDraft(created);
      setPayload(created.payload);
      payloadRef.current = created.payload;
      setPublishedNote(null);
    } catch (e) {
      const status = e?.response?.status;
      // 409: a draft is already open (someone else, or another tab): open it.
      if (status === 409) { toast.info('A draft is already open; opening it.'); await load(); }
      // The routes answered before, so the feature is on: a 403 here is the agent type not being in the plan.
      else if (status === 403) { setState('not_in_plan'); setStateMessage(errorMessage(e, null)); }
      else toast.error(errorMessage(e, 'Could not start a draft'));
    } finally {
      setBusy(null);
    }
  };

  const publish = async ({ force = false } = {}) => {
    const current = draftRef.current;
    if (!current) return;
    if (!(await flushBusiness())) return;
    if (!(await save())) { toast.error('Fix the highlighted fields first'); return; }
    const problems = publishProblems(payloadRef.current, agentType);
    if (Object.keys(problems).length) { showErrors(problems); toast.error('Some required fields are missing'); return; }
    setBusy('publish');
    try {
      await publishAgentInstanceVersion(agentType, current.version, { force });
      setStale(null);
      setConflicts([]);
      setRebaseNote(null);
      setPublishedNote(publishedModeMessage(user));
      toast.success(`Version ${current.version} published`);
      await load();
    } catch (e) {
      const refused = staleDraft(e);
      if (refused && !force) { setStale(refused); return; }
      const byField = fieldErrors(e);
      if (Object.keys(byField).length) showErrors(byField);
      else toast.error(errorMessage(e, 'Could not publish'));
    } finally {
      setBusy(null);
    }
  };

  const rebase = async () => {
    const old = draftRef.current;
    try {
      const result = (await rebaseAgentInstanceDraft(agentType, old.version)).data;
      let base = {};
      if (old.base_version != null) {
        try { base = (await getAgentInstanceVersion(agentType, old.base_version)).data.payload || {}; } catch { base = {}; }
      }
      const merged = reapplyEdits({ base, previous: result.previous_payload, latest: result.draft.payload });
      setDraft(result.draft);
      draftRef.current = result.draft;
      setPayload(merged.payload);
      payloadRef.current = merged.payload;
      if (merged.applied.length || merged.conflicts.length) {
        dirtyRef.current = true;
        await save();
      }
      setConflicts(merged.conflicts);
      setRebaseNote({ version: result.draft.base_version ?? stale?.published_version, ...merged });
      setStale(null);
      await loadInstance();
      if (merged.conflicts[0]) {
        const step = stepForPath(merged.conflicts[0].path, steps);
        if (step) setStepId(step.id);
      }
    } catch (e) {
      toast.error(errorMessage(e, 'Could not rebase the draft'));
    }
  };

  const discard = async () => {
    try {
      clearTimeout(timerRef.current);
      dirtyRef.current = false;
      await discardAgentInstanceDraft(agentType, draftRef.current.version);
      toast.success('Draft discarded');
      setConflicts([]);
      setRebaseNote(null);
      setSaveStatus(null);
      await load();
      return true;
    } catch (e) {
      toast.error(errorMessage(e, 'Could not discard the draft'));
      return false;
    }
  };

  const restore = async (version) => {
    setBusy('restore');
    try {
      const created = (await restoreAgentInstanceVersion(agentType, version.version)).data;
      toast.success(`Version ${version.version} restored as draft version ${created.version}`);
      setViewing(null);
      await load();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not restore that version'));
    } finally {
      setBusy(null);
    }
  };

  const view = async (version) => {
    try {
      setViewing((await getAgentInstanceVersion(agentType, version.version)).data);
    } catch (e) {
      toast.error(errorMessage(e, 'Could not open that version'));
    }
  };

  /** "Reset tab to live": this tab's fields take the live version's values, inside the draft (paths another tab owns
   * with a longer prefix keep the draft's value). */
  const resetTab = (tab) => {
    if (!livePayload) return false;
    const owned = (path) => stepForPath(path, steps)?.id === tab.id;
    let next = payloadRef.current;
    tab.paths.forEach((prefix) => {
      const keep = steps.flatMap((s) => (s.id === tab.id ? [] : s.paths.filter((p) => p.startsWith(`${prefix}.`))));
      const kept = keep.map((p) => [p, getPath(next, p)]);
      next = setPath(next, prefix, getPath(livePayload, prefix));
      kept.forEach(([p, value]) => { if (!owned(p)) next = setPath(next, p, value); });
    });
    setPayload(next);
    payloadRef.current = next;
    dirtyRef.current = true;
    setSaveStatus('unsaved');
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => saveRef.current(), AUTOSAVE_MS);
    toast.success(`${tab.label} reset to the live version`);
    return true;
  };

  const togglePreview = () => {
    setPreviewShown((shown) => {
      sessionStorage.setItem(PREVIEW_KEY, shown ? 'hidden' : 'shown');
      return !shown;
    });
  };

  // ── Render ──

  const label = agentTypeLabel(agentType);
  // The server's preview of the version on screen: the panel shows it, and its missing_required drives the bar.
  const previewVersion = draft?.version ?? instance?.published_version ?? null;
  const previewKey = savedAt ? savedAt.getTime() : 0;
  const mainPreview = useCallPreview(() => previewAgentInstance(agentType, { version_n: previewVersion }),
    `${agentType}:${previewVersion}:${previewKey}:new`, { enabled: state === 'ready' && previewVersion != null });

  if (state === 'loading') return <Framed back={back}><div className="space-y-3"><Skeleton className="h-16" /><SkeletonRows rows={4} label="Loading the agent" /></div></Framed>;
  if (state === 'error') return <Framed back={back}><ErrorState message={stateMessage} onRetry={load} /></Framed>;
  if (state === 'disabled') {
    return <Framed back={back}><EmptyState title="Agent configuration isn't enabled for your account" body={stateMessage}
      action={<Link className="underline" to={BUILDER_LINK}>Use the Assistant builder</Link>} /></Framed>;
  }
  if (state === 'not_in_plan') {
    return (
      <Framed back={back}>
        <EmptyState title={`${label} isn't in your plan`} body={stateMessage}
          action={canManageBilling(user) ? <Link className="underline" to="/billing">See plans</Link> : 'Ask your Tenant Admin about plans.'} />
      </Framed>
    );
  }

  const editing = Boolean(draft);
  const readOnly = !editing;
  const field = fieldPropsFor({ payload, update, errors, conflicts, readOnly });
  const index = Math.max(0, steps.findIndex((s) => s.id === stepId));
  const step = steps[index];
  const StepPanel = STEP_PANELS[step.id];
  const published = instance?.published_version != null;
  const problems = tabProblems(payload, agentType, steps, mainPreview.preview?.missing_required);
  const paused = (mainPreview.preview?.missing_required || [])[0];
  const pausedTab = paused ? (Object.entries(problems).find(([, list]) => list.some((m) => m.startsWith(paused.label)))?.[0] || 'review') : null;
  // "Last changed by X · date": the version on screen (the open draft, else the live one).
  const shownVersion = (instance?.versions || []).find((v) => v.version === previewVersion);
  const lastChanged = shownVersion
    ? `Last changed by ${shownVersion.created_by_name || (shownVersion.created_by == null ? 'the system' : `user #${shownVersion.created_by}`)} · ${formatDateTime(shownVersion.created_at, displayTimeZone(user))}`
    : null;
  const go = async (id) => {
    // Leaving Business saves its edits first (they are not in the draft); a refused save stays on it.
    if (id !== step.id && !(await flushBusiness())) return;
    setStepId(id);
    setTimeout(() => document.getElementById('setup-title')?.focus(), 0);
  };
  const pill = editing
    ? `Draft ${draft.version}${draft.base_version ? ` · from v${draft.base_version}` : ''}`
    : published ? `Live · Version ${instance.published_version}` : 'Not set up yet';
  const panelProps = { agentType, payload, context, field, readOnly, errors, user, platform: instance?.platform || {},
    versionNumber: previewVersion, refreshKey: previewKey, businessFlush: businessFlushRef, lastChanged,
    steps, problems, onOpenTab: go, editing, onPublish: () => publish(), publishing: busy === 'publish',
    // The voice calls use now (the preview's call settings), for Agent identity's voice card.
    previewVoice: mainPreview.preview?.call_settings?.voice || null, previewLoading: mainPreview.loading };

  return (
    <div className="ops space-y-4" data-testid="agent-config">
      {/* Header: title and state on the left; Versions, the preview toggle and Edit / Publish on the right. */}
      <div className="flex flex-wrap items-center justify-between gap-3" data-testid="config-header">
        <div className="flex flex-wrap items-center gap-3">
          <h1 id="setup-title" tabIndex={-1} className="text-2xl font-bold tracking-tight focus:outline-none">Configuration</h1>
          <span data-testid="config-state"
            className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold',
              editing ? 'bg-primary/10 text-primary' : published ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-amber-500/15 text-amber-700')}>
            {pill}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="inline-flex h-9 items-center gap-1 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted">
                Versions <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="ops w-80" data-testid="version-history">
              <VersionHistory versions={instance?.versions || []} user={user} busy={Boolean(busy)}
                canRestore={!editing} editingVersion={draft?.version} onView={view} onRestore={restore} />
              {editing && instance?.versions?.length > 1 && (
                <p className="mt-2 text-xs text-muted-foreground">Publish or discard the open draft to restore another version.</p>
              )}
              {editing && (
                <button type="button" className="mt-3 w-full rounded-lg border border-border px-3 py-1.5 text-sm text-red-600 hover:bg-muted"
                  onClick={() => setDiscarding(true)}>Discard draft</button>
              )}
            </PopoverContent>
          </Popover>
          <button type="button" onClick={togglePreview} aria-pressed={previewShown}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted">
            {previewShown ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            {previewShown ? 'Hide preview' : 'Show preview'}
          </button>
          {editing ? (
            <OpsButton variant="primary" busy={busy === 'publish'} onClick={() => publish()}>Publish</OpsButton>
          ) : (
            <OpsButton variant="primary" busy={busy === 'start'} onClick={startEditing}>
              {published ? 'Edit configuration' : 'Start setup'}
            </OpsButton>
          )}
        </div>
      </div>

      {/* The tabs: underline style, scrolling sideways on a narrow screen; a tick when complete, an amber dot when not. */}
      <nav aria-label="Configuration" className="-mx-1 overflow-x-auto border-b border-border">
        <ul className="flex min-w-max gap-1 px-1">
          {steps.map((s) => {
            const active = s.id === step.id;
            const missing = (problems[s.id] || []).length > 0;
            return (
              <li key={s.id}>
                <button type="button" onClick={() => go(s.id)} aria-current={active ? 'page' : undefined}
                  data-testid={`config-tab-${s.id}`} data-state={missing ? 'missing' : 'complete'}
                  className={cn('-mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold',
                    active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                  {s.label}
                  {s.id !== 'review' && (missing
                    ? <span className="h-2 w-2 rounded-full bg-amber-500" aria-label="Something required is missing" />
                    : <Check className="h-3.5 w-3.5 text-emerald-500" aria-label="Complete" />)}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Why calls are paused, in one line, with the tab that fixes it (the server's missing_required). */}
      {paused && (
        <div role="status" data-testid="paused-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Calls are paused: {paused.fields?.length ? `${paused.label.replace(/\.$/, '')} (${paused.fields.join(', ')})` : paused.label}{editing ? ', then publish.' : '.'}
          </span>
          {pausedTab && (
            <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => go(pausedTab)}>
              Fix in {steps.find((s) => s.id === pausedTab)?.label} →
            </button>
          )}
        </div>
      )}

      {publishedNote && <div role="status" className="ops-tone ops-tone-good rounded-2xl px-4 py-3 text-sm font-semibold">{publishedNote}</div>}
      {rebaseNote && (
        <div role="status" className="ops-tone ops-tone-info rounded-2xl px-4 py-3 text-sm" data-testid="rebase-note">
          Your draft now starts from version {rebaseNote.version}.{' '}
          {rebaseNote.applied.length + rebaseNote.conflicts.length} of your edits were re-applied
          {rebaseNote.conflicts.length ? `; ${rebaseNote.conflicts.length} were also changed in that version and are highlighted` : ''}
          {rebaseNote.dropped.length ? `; ${rebaseNote.dropped.length} no longer exist (${rebaseNote.dropped.join(', ')})` : ''}.
        </div>
      )}

      <div className={cn('grid gap-6', previewShown && 'lg:grid-cols-[minmax(0,1fr)_300px]')}>
        <main className="min-w-0 space-y-4">
          {/* Only exceptions are labelled ("Not used on calls yet"), from the server's metadata (instance `fields`). */}
          <FieldUseProvider value={instance?.fields || null}>
            <div aria-label={step.label}>
              <StepPanel {...panelProps} />
            </div>
          </FieldUseProvider>
          {step.id !== 'business' && step.id !== 'review' && (
            <TabFooter editing={editing} canReset={Boolean(livePayload)} onReset={() => setResetting(step)}
              saveStatus={saveStatus} savedAt={savedAt} onRetry={() => { dirtyRef.current = true; save(); }} />
          )}
        </main>
        {previewShown && (
          <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start" aria-label="Preview">
            <PreviewPanel agentType={agentType} versionNumber={previewVersion} refreshKey={previewKey} mainState={mainPreview}
              versionLabel={editing ? `Draft ${draft.version}` : published ? `Version ${instance.published_version}` : null} />
          </aside>
        )}
      </div>

      <StaleDraftDialog stale={stale} draftVersion={draft?.version} canForce={canForcePublish(user)}
        onRebase={rebase} onForce={() => publish({ force: true })} onCancel={() => setStale(null)} />
      <ConfirmDialog open={discarding} onOpenChange={setDiscarding} danger title={`Discard draft version ${draft?.version}?`}
        description="Your unpublished changes are lost. The published version stays as it is." confirmLabel="Discard draft"
        onConfirm={discard} />
      <ConfirmDialog open={Boolean(resetting)} onOpenChange={(open) => !open && setResetting(null)}
        title={`Reset ${resetting?.label} to the live version?`}
        description="Only this tab's fields change, inside your draft. Other tabs keep your edits." confirmLabel="Reset tab"
        onConfirm={() => resetTab(resetting)} />
      <Dialog open={Boolean(viewing)} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="ops max-h-[85vh] max-w-2xl overflow-y-auto rounded-[14px]">
          <DialogHeader>
            <DialogTitle>Version {viewing?.version}</DialogTitle>
            <DialogDescription>Read-only. Restoring it makes a new draft; nothing changes until that draft is published.</DialogDescription>
          </DialogHeader>
          {viewing && <VersionSummary agentType={agentType} payload={viewing.payload} context={context}
            versionNumber={['draft', 'published'].includes(viewing.status) ? viewing.version : null} refreshKey={0} />}
          {viewing && !editing && viewing.status !== 'draft' && (
            <OpsButton variant="outline" disabled={Boolean(busy)} onClick={() => restore(viewing)}>Restore as a draft</OpsButton>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A page that is not the editor (a refusal, loading): centred, with the way back (there is no app sidebar here). */
function Framed({ children, back = DEFAULT_BACK }) {
  return (
    <div className="ops mx-auto max-w-3xl px-5 py-8">
      <Link to={back.to} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {back.label}
      </Link>
      <div className="mt-6">{children}</div>
    </div>
  );
}

/** /agents/:agentType — gated by agent type, the agent_instances feature and the role. */
export default function AgentConfigPage() {
  const { agentType: raw } = useParams();
  return <AgentConfigScreen agentType={raw} />;
}

/** One agent type's configuration with its gates (agent type, the agent_instances feature, the role); `back` is where
 * its "back" link leads (an agent workspace passes its Overview). */
export function AgentConfigScreen({ agentType: raw, back = DEFAULT_BACK }) {
  const agentType = canonicalAgentType(raw);
  const { user } = useAuth();
  let body;
  if (!isConfigurableAgentType(agentType)) {
    body = <EmptyState title="This agent has no configuration here" action={<Link className="underline" to="/agents">Back to agents</Link>} />;
  } else if (!featureOn(user, 'agent_instances')) {
    body = (
      <EmptyState title="Agent configuration isn't enabled for your account"
        body="Your agent is set up in the Assistant builder for now."
        action={<Link className="underline" to={BUILDER_LINK}>Open the Assistant builder</Link>} />
    );
  } else if (!canConfigureAgents(user)) {
    body = <EmptyState title="Managers and Tenant Admins set up agents" action={<Link className="underline" to="/agents">Back to agents</Link>} />;
  } else {
    return <AgentConfigEditor key={agentType} agentType={agentType} user={user} back={back} />;
  }
  return <Framed back={back}>{body}</Framed>;
}
