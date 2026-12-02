import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Plus, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import OpsButton from '@/components/ops/OpsButton';
import { EmptyState } from '@/components/ops/States';
import { OfferPreview, PreflightProblems } from '@/components/voice/CampaignOfferFields';
import {
  CallingConfigFields, CallingWindowFields, DEFAULT_CONFIG, RETRY_DELAY_FIELDS, ScheduleWarnings, TimeZoneField,
  announceCalendarSync, apiErrorMessage, configErrors, describeRetryDelays, describeWindow, tenantTimeZone, timezoneField,
  useScheduleCheck, validateSettings, withRetryDefaults, zonedToIso,
} from '@/components/voice/CampaignSettingsFields';
import PreviewPanel from '@/pages/agentConfig/PreviewPanel';
import { AdvancedCard } from '@/pages/agentConfig/configParts';
import { CheckChip, LockedRules, Panel } from '@/components/setup/SetupUi';
import useOfferPreview from '@/hooks/useOfferPreview';
import { useAuth } from '@/lib/AuthContext';
import { createVoiceCampaign, getAgentInstance, getAgentInstanceVersion, getAssistants, getCatalogItems, previewCampaign } from '@/lib/api';
import { toLeadRow } from '@/lib/prospects';
import { MAX_PER_CAMPAIGN, emptySelection, isSelected, readyCount, selectedCount, selectionBody, withIds } from '@/lib/campaignSelection';
import { workspacePath } from '@/lib/agentWorkspace';
import LeadSelectStep, { leadCompany, leadStatus } from './LeadSelectStep';
import { offerSaveError, preflightProblems, previewBody } from '@/lib/campaignOffer';
import {
  BRIEF_LIMITS, GOALS, MAX_KEY_POINTS, callingLimitConflicts, campaignBriefFields, emptyBriefForm, goalLabel,
  isOverridden, requiredChecklist,
} from '@/lib/campaignBrief';
import { PLATFORM_RULES } from '@/lib/agentInstances';
import useCallPreview from '@/hooks/useCallPreview';
import { agentInstancesAvailable, canCreateCampaigns, isSharedMode } from '@/lib/rbac';
import { cn } from '@/lib/utils';
import { ChoiceField, ListField, SelectField, TextField } from '@/pages/agentConfig/fields';

const PRIORITIES = [{ value: '', label: 'Normal' }, { value: '3', label: 'Low' }, { value: '8', label: 'High' }];

const leadFirstName = (lead) => lead?.first_name || (lead?.name || '').split(' ')[0] || '';

/** The agent's published Outbound SDR version: calling limits, default questions and opener (agent instances only). */
function useAgentDefaults(user) {
  const [defaults, setDefaults] = useState({ loaded: false });
  const enabled = agentInstancesAvailable(user);
  useEffect(() => {
    if (!enabled) { setDefaults({ loaded: true }); return undefined; }
    let cancelled = false;
    (async () => {
      try {
        const instance = (await getAgentInstance('sdr_outbound')).data;
        const version = instance.published_version != null
          ? (await getAgentInstanceVersion('sdr_outbound', instance.published_version)).data : null;
        if (!cancelled) setDefaults({ loaded: true, active: instance.published_version != null, version: version?.version ?? null, payload: version?.payload || null });
      } catch {
        if (!cancelled) setDefaults({ loaded: true, active: false });
      }
    })();
    return () => { cancelled = true; };
  }, [enabled]);
  return defaults;
}

// ── Step 1: select leads (LeadSelectStep.jsx) ──

const STEP_LABELS = ['Select leads', 'Configure', 'Review & launch'];

/** The compact step indicator: circle + label, thin connectors; a step already reachable can be clicked. */
function StepIndicator({ current, canGo, onSelect }) {
  return (
    <ol className="flex flex-wrap items-center gap-2" aria-label="Campaign steps" data-testid="step-indicator">
      {STEP_LABELS.map((label, i) => {
        const active = i === current;
        const done = i < current;
        return (
          <li key={label} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden="true" className="h-px w-6 bg-border" />}
            <button type="button" onClick={() => onSelect(i)} disabled={!canGo(i)} aria-current={active ? 'step' : undefined}
              className={cn('inline-flex items-center gap-1.5 text-sm disabled:cursor-not-allowed',
                active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <span aria-hidden="true" className={cn('grid h-6 w-6 place-items-center rounded-full border text-xs font-semibold',
                active ? 'border-primary bg-primary text-primary-foreground' : done ? 'border-primary text-primary' : 'border-border')}>
                {i + 1}
              </span>
              {label}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

// ── The server preview (POST /api/campaigns/preview): the same campaign body a launch sends ──

/** The fields of the campaign body that shape a call, as `submit` sends them (one place for both). */
function callShape(form, settings, defaults, sharedMode) {
  return {
    ...campaignBriefFields(form, { defaultQuestions: defaults.payload?.qualification_questions || [] }),
    ...(!sharedMode && settings.assistantId ? { assistant_id: settings.assistantId } : {}),
    ...timezoneField(settings.timeZone),
  };
}

/** The server's preview of the call to `lead` (its prospect id), asked 500 ms after the last edit. */
function useLeadPreview(shape, lead) {
  const body = { ...shape, ...(lead?.id ? { prospect_id: lead.id } : {}) };
  return useCallPreview(() => previewCampaign(body), JSON.stringify(body));
}

// ── Step 2: configure ──

// The preview's shown/hidden choice for this step, kept for the session (the agent Configuration page has its own).
export const PREVIEW_KEY = 'nvip.campaignBuilder.preview';
const SAMPLE_LEAD = '__sample__';

// Where each required field is (configureProblems' keys), what the hint calls it, and the collapsed section holding it.
export const REQUIRED_FIELDS = {
  name: { label: 'Campaign name' }, goal: { label: 'Goal of the call' }, assistant: { label: 'Assistant' },
  callPurpose: { label: 'Why are we calling?' }, offerText: { label: 'Offer', section: 'pitch' },
  callingWindow: { label: 'Calling hours' }, config: { label: 'Schedule & retries', section: 'schedule' },
};

const priorityLabel = (priority) => (PRIORITIES.find((p) => p.value === (priority == null ? '' : String(priority)))?.label || 'Normal');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Calls Mon–Sun · 9:00–18:00 · Asia/Kolkata (agent's hours)". */
function hoursLine(window, timeZone, agentWindow) {
  const same = window && agentWindow && JSON.stringify(window) === JSON.stringify(agentWindow);
  const zone = timeZone || "your organisation's timezone";
  return window ? `Calls ${describeWindow(window)} · ${zone}${same ? " (agent's hours)" : ''}`
    : `Calls any day, any time within your calling bound · ${zone}`;
}

/** Step 2's preview: the agent Configuration page's panel, fed by this campaign's own preview (POST /api/campaigns/preview,
 * asked 500 ms after the last edit), for a selected lead or the sample lead (Asha at Sample Traders). */
function CampaignPreview({ form, settings, leads, count, shape, assistantId, sharedMode, timeZone }) {
  const [leadId, setLeadId] = useState('');
  const lead = leadId === SAMPLE_LEAD ? null : (leads.find((l) => String(l.id) === leadId) || leads[0] || null);
  const server = useLeadPreview(shape, lead);
  const offerOn = form.offer.enabled && Boolean(form.offer.text.trim());
  // Own-assistant tenants: the offer as the old offer builder phrases it (the shared call shows its offer section).
  const { preview: offer, loading, error } = useOfferPreview(
    previewBody({ offer: { offering_name: form.spokenName, offer_text: form.offer.text, valid_until: form.offer.validUntil },
      assistantId, name: form.name.trim(), timeZone }),
    offerOn && Boolean(assistantId) && !sharedMode,
  );
  const top = (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">Preview with
      <select className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2 text-sm text-foreground"
        aria-label="Preview with" value={lead ? String(lead.id) : SAMPLE_LEAD} onChange={(e) => setLeadId(e.target.value)}>
        {leads.slice(0, 50).map((l) => <option key={l.id} value={String(l.id)}>{l.name || l.phone || l.id}</option>)}
        <option value={SAMPLE_LEAD}>Asha at Sample Traders (sample)</option>
      </select>
    </label>
  );
  const attempts = settings.config.max_attempts_per_lead;
  return (
    <PreviewPanel agentType="sdr_outbound" mainState={server} top={top}>
      <dl className="space-y-1 rounded-xl border border-border px-3 py-2 text-sm" data-testid="campaign-preview-summary">
        {[['Goal', goalLabel(form.goal)], ['Calling hours', describeWindow(settings.callingWindow)],
          ['Attempts', `Up to ${attempts} per lead`], ['Featured products', String(form.featuredProductIds.length)],
          ['Prospects selected', count.toLocaleString()]].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="text-right">{v}</dd></div>
        ))}
      </dl>
      {!sharedMode && form.offer.enabled && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Offer the agent receives</p>
          {!assistantId ? <p className="text-sm text-muted-foreground">Choose an assistant to see it.</p>
            : !offerOn ? <p className="text-sm text-muted-foreground">Write the offer to see it.</p>
              : error ? <p role="alert" className="text-sm text-red-600">{error}</p>
                : offer ? <OfferPreview preview={offer} /> : loading && <p className="text-sm text-muted-foreground">Loading…</p>}
        </div>
      )}
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Locked by the platform</p>
        <div className="mt-1"><LockedRules rules={PLATFORM_RULES} /></div>
      </div>
    </PreviewPanel>
  );
}

/** The four goals in one row: just the label (its description as a tooltip, and under the chosen one only). */
function GoalChoice({ value, onChange, error }) {
  const chosen = GOALS.find((g) => g.value === value);
  return (
    <fieldset data-field="goal" tabIndex={-1} className="sm:col-span-2">
      <legend className="text-sm font-medium">Goal of the call <span aria-hidden="true">*</span></legend>
      <div role="radiogroup" aria-label="Goal of the call" className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {GOALS.map((g) => (
          <button key={g.value} type="button" role="radio" aria-checked={value === g.value} title={g.help} onClick={() => onChange(g.value)}
            className={cn('rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
              value === g.value ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}>
            {g.label}
          </button>
        ))}
      </div>
      {chosen?.help && <p className="mt-1 text-xs text-muted-foreground" data-testid="goal-help">{chosen.help}</p>}
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </fieldset>
  );
}

function ConfigureStep({ form, setForm, settings, setSettings, assistants, sharedMode, catalog, defaults, errors, limitConflicts }) {
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setOffer = (patch) => setForm((f) => ({ ...f, offer: { ...f.offer, ...patch } }));
  const [editingHours, setEditingHours] = useState(false);
  useEffect(() => { if (errors.callingWindow) setEditingHours(true); }, [errors.callingWindow]);
  const limits = defaults.payload?.calling;
  const defaultQuestions = defaults.payload?.qualification_questions || [];
  const questions = form.qualification.map((row) => row.text);
  const setQuestions = (list) => set({
    qualification: list.map((text, i) => ({ text, inherited: defaults.payload?.qualification_questions?.[i] ?? null })),
  });
  // The list is the agent's while it matches it row for row; any change makes it the campaign's own.
  const custom = form.qualification.length !== defaultQuestions.length
    || form.qualification.some((row) => row.inherited == null || isOverridden(row));
  const resetQuestions = () => set({ qualification: defaultQuestions.map((q) => ({ text: q, inherited: q })) });
  const chosen = new Set(form.featuredProductIds);
  const config = settings.config;
  const filledKeyPoints = form.keyPoints.filter((k) => (k || '').trim()).length;
  const filledObjections = form.objections.filter((o) => (o.objection || '').trim()).length;
  const retry = RETRY_DELAY_FIELDS.some(({ key }) => config[key] != null) ? describeRetryDelays(config) : '2–4 h';
  const oneAssistant = !sharedMode && assistants.length === 1 ? assistants[0] : null;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border bg-card p-5" aria-label="Campaign" data-testid="configure-main">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField className="sm:col-span-2" label="Campaign name" path="name" required maxLength={BRIEF_LIMITS.name} value={form.name}
            onChange={(name) => set({ name })} error={errors.name} />
          <GoalChoice value={form.goal} onChange={(goal) => set({ goal })} error={errors.goal} />
          <TextField className="sm:col-span-2" label="Why are we calling?" path="callPurpose" required multiline rows={2}
            maxLength={BRIEF_LIMITS.callPurpose} counter value={form.callPurpose} onChange={(callPurpose) => set({ callPurpose })}
            error={errors.callPurpose} />
          <div className="sm:col-span-2" data-field="featuredProducts">
            <p className="text-sm font-medium">Products to feature</p>
            {catalog === null ? <p className="text-sm text-muted-foreground">The catalog could not be loaded.</p>
              : catalog.length === 0 ? <p className="text-sm text-muted-foreground">Your catalog has no active products.</p> : (
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {catalog.map((item) => (
                    <CheckChip key={item.id} checked={chosen.has(item.id)} disabled={!chosen.has(item.id) && chosen.size >= BRIEF_LIMITS.products}
                      onChange={() => set({ featuredProductIds: chosen.has(item.id) ? form.featuredProductIds.filter((x) => x !== item.id) : [...form.featuredProductIds, item.id] })}>
                      {item.name}
                    </CheckChip>
                  ))}
                </div>
              )}
            <p className="mt-1 text-xs text-muted-foreground">The agent leads with these and can still search the full catalog.</p>
          </div>
          {/* Calling hours as one line; Edit opens the window controls (with "Only call during set hours") in place. */}
          <div className="sm:col-span-2" data-field="callingWindow" tabIndex={-1}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span data-testid="calling-hours-line">{hoursLine(settings.callingWindow, settings.timeZone, limits?.window)}</span>
              <button type="button" className="font-semibold text-primary hover:underline" aria-expanded={editingHours}
                onClick={() => setEditingHours((v) => !v)}>{editingHours ? 'Done' : 'Edit'}<span className="sr-only"> calling hours</span></button>
            </div>
            {editingHours && (
              <div className="mt-2">
                <CallingWindowFields value={settings.callingWindow} onChange={(callingWindow) => setSettings((s) => ({ ...s, callingWindow }))} />
              </div>
            )}
            {errors.callingWindow && <p role="alert" className="mt-1 text-xs text-red-600">{errors.callingWindow}</p>}
            {limitConflicts.length > 0 && (
              <ul role="alert" className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-amber-700" data-testid="hours-conflicts">
                {limitConflicts.map((c) => <li key={c}>{c}</li>)}
              </ul>
            )}
          </div>
          {/* One assistant: a line, not a picker. */}
          <div className="sm:col-span-2" data-field="assistant">
            {sharedMode ? (
              <p className="text-sm" id="campaign-assistant">Placed by <span className="font-medium">Outbound SDR</span>
                <span className="text-muted-foreground"> · platform shared assistant</span></p>
            ) : oneAssistant ? (
              <p className="text-sm" id="campaign-assistant">Placed by <span className="font-medium">{oneAssistant.name}</span></p>
            ) : (
              <div className="space-y-1.5">
                <label htmlFor="campaign-assistant" className="text-sm font-medium">Assistant that places the calls <span aria-hidden="true">*</span></label>
                <select id="campaign-assistant" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm sm:max-w-sm"
                  value={settings.assistantId} aria-invalid={Boolean(errors.assistant)}
                  onChange={(e) => setSettings((s) => ({ ...s, assistantId: e.target.value }))}>
                  <option value="">{assistants.length ? 'Select an assistant' : 'No assistants available'}</option>
                  {assistants.map((a) => <option key={a.vapi_assistant_id} value={a.vapi_assistant_id}>{a.name}</option>)}
                </select>
                {assistants.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    SDR access is separate from assistant setup. Ask your platform admin to enable Shared assistants (outbound) for your organisation, or add a tenant assistant.
                  </p>
                )}
              </div>
            )}
            {errors.assistant && <p role="alert" className="text-xs text-red-600">{errors.assistant}</p>}
          </div>
        </div>
      </section>

      <AdvancedCard title="Pitch details" subtitle={null} testId="section-pitch" errors={errors}
        paths={['offerText', 'spokenName', 'valueProposition', 'keyPoints', 'objections', 'mustNotSay']}
        summary={`${plural(filledKeyPoints, 'key point')} · ${plural(filledObjections, 'objection')} · offer ${form.offer.enabled ? 'on' : 'off'}`}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="How the agent names it" path="spokenName" maxLength={BRIEF_LIMITS.spokenName} value={form.spokenName}
            onChange={(spokenName) => set({ spokenName })} hint="Spoken on the call, e.g. “our festive bulk-order offer”." />
          <TextField label="Value proposition" path="valueProposition" maxLength={BRIEF_LIMITS.valueProposition}
            value={form.valueProposition} onChange={(valueProposition) => set({ valueProposition })} />
        </div>
        <ListField label="Key points" path="keyPoints" max={MAX_KEY_POINTS} addLabel="Add a point" maxLength={BRIEF_LIMITS.keyPoint}
          values={form.keyPoints} onChange={(keyPoints) => set({ keyPoints })} />
        <fieldset data-field="objections" tabIndex={-1}>
          <legend className="text-sm font-medium">Objections and answers</legend>
          <ul className="mt-2 grid gap-3 sm:grid-cols-2">
            {form.objections.map((o, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <li key={i} className="space-y-2 rounded-xl border border-border p-3">
                <div className="flex gap-2">
                  <Input aria-label={`Objection ${i + 1}`} placeholder="“We already have a supplier”" maxLength={BRIEF_LIMITS.objection} value={o.objection}
                    onChange={(e) => set({ objections: form.objections.map((x, j) => (j === i ? { ...x, objection: e.target.value } : x)) })} />
                  <button type="button" className="rounded p-1 hover:bg-muted" aria-label={`Remove objection ${i + 1}`}
                    onClick={() => set({ objections: form.objections.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></button>
                </div>
                <Input aria-label={`Answer ${i + 1}`} placeholder="The approved answer" maxLength={BRIEF_LIMITS.response} value={o.response}
                  onChange={(e) => set({ objections: form.objections.map((x, j) => (j === i ? { ...x, response: e.target.value } : x)) })} />
              </li>
            ))}
          </ul>
          {form.objections.length < BRIEF_LIMITS.objections && (
            <button type="button" className="mt-2 inline-flex items-center gap-1 rounded-lg border border-dashed border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
              onClick={() => set({ objections: [...form.objections, { objection: '', response: '' }] })}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add objection
            </button>
          )}
        </fieldset>
        <ListField label="Never say" path="mustNotSay" addLabel="Add a phrase" max={BRIEF_LIMITS.mustNotSayItems} maxLength={BRIEF_LIMITS.mustNotSay}
          values={form.mustNotSay} onChange={(mustNotSay) => set({ mustNotSay })} />
        <div className="space-y-3 rounded-xl border border-border p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">Tell leads about an offer</p>
              <p className="text-xs text-muted-foreground">When off, the agent mentions no offer or discount.</p>
            </div>
            <Switch aria-label="Mention an offer on these calls" checked={form.offer.enabled} onCheckedChange={(enabled) => setOffer({ enabled })} />
          </div>
          {form.offer.enabled ? (
            <div className="space-y-4">
              <TextField label="Offer" path="offerText" required maxLength={BRIEF_LIMITS.offerText} value={form.offer.text}
                onChange={(text) => setOffer({ text })} error={errors.offerText} hint="The agent says it as written." />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Valid until" path="offerValidUntil" type="date" value={form.offer.validUntil}
                  onChange={(validUntil) => setOffer({ validUntil })} />
                <TextField label="When to mention it" path="whenToMention" maxLength={BRIEF_LIMITS.whenToMention} value={form.offer.whenToMention}
                  onChange={(whenToMention) => setOffer({ whenToMention })} placeholder="Once, after understanding their needs" />
              </div>
            </div>
          ) : form.offer.text ? <p className="text-sm text-muted-foreground">Kept for later: “{form.offer.text}”.</p> : null}
        </div>
      </AdvancedCard>

      <AdvancedCard title="Qualification questions" subtitle={null} testId="section-qualification" errors={errors} paths={['qualification']}
        badge={defaults.payload && !custom ? <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-600" data-testid="using-defaults">Using agent defaults</span> : null}
        summary={defaults.payload ? `${custom ? 'Custom' : 'From agent defaults'} · ${plural(questions.filter((q) => (q || '').trim()).length, 'question')}`
          : questions.length ? plural(questions.length, 'question') : "The agent's own questions"}>
        <ListField label="Questions the agent asks" path="qualification" reorder max={BRIEF_LIMITS.questions}
          addLabel="Add a question" maxLength={BRIEF_LIMITS.question} values={questions} onChange={setQuestions}
          markers={form.qualification.map((row) => (row.inherited == null ? 'Added' : isOverridden(row) ? 'Edited' : null))}
          hint={defaults.payload ? "Any change makes this list the campaign's own." : "Leave empty to use the agent's own questions."} />
        {defaults.payload && custom && (
          <button type="button" className="text-sm font-semibold text-primary hover:underline" onClick={resetQuestions}>Reset to agent defaults</button>
        )}
      </AdvancedCard>

      <AdvancedCard title="Schedule & retries" subtitle={null} testId="section-schedule" paths={['config', 'priority', 'timezone']}
        errors={errors}
        summary={`${priorityLabel(form.priority)} priority · ${plural(config.max_attempts_per_lead, 'attempt')} · retry after ${retry}`}>
        {limits?.window && (
          <p className="text-xs text-muted-foreground" data-testid="agent-limits">
            Your agent's suggested limits: {limits.window.days.join(', ')} {limits.window.start_time}–{limits.window.end_time}, at most {limits.max_attempts_per_lead} attempts. Not enforced yet.
          </p>
        )}
        <div className="flex flex-wrap gap-4">
          <div className="w-40"><SelectField label="Priority" path="priority" value={form.priority == null ? '' : String(form.priority)}
            onChange={(v) => set({ priority: v ? Number(v) : null })} options={PRIORITIES} /></div>
          <div className="min-w-[240px] flex-1"><TimeZoneField value={settings.timeZone} onChange={(timeZone) => setSettings((s) => ({ ...s, timeZone }))} /></div>
        </div>
        <div data-field="config" tabIndex={-1}>
          <CallingConfigFields compact value={config} onChange={(next) => setSettings((s) => ({ ...s, config: next }))} errors={configErrors(config)} />
        </div>
      </AdvancedCard>
    </div>
  );
}

// ── Step 3: review and launch ──

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-semibold">{value}</p>
      {sub && <p className="text-sm text-muted-foreground">{sub}</p>}
    </div>
  );
}

/** One lead's opening, from the server preview. */
function SampleOpening({ shape, lead, shown }) {
  const { preview, loading, error } = useLeadPreview(shape, lead);
  return (
    <p data-testid="sample-opening" className={cn('rounded-xl bg-muted px-4 py-3 text-sm', !shown && 'sr-only')}>
      {error ? <span role="alert" className="text-red-600">{error}</span>
        : preview ? (preview.first_message ? `“${preview.first_message}”` : "The assistant's own opening line.")
          : loading ? 'Loading…' : '—'}
    </p>
  );
}

function ReviewStep({ form, settings, leads, counts, checklist, limitConflicts, check, start, setStart, submitting, onSubmit, problems, error, shape }) {
  const samples = leads.slice(0, 3);
  const [sample, setSample] = useState(0);
  const lead = samples[sample];
  // Step 1's counts (the server's for a filter selection); without them, the rows on hand.
  const total = counts?.selected ?? leads.length;
  const ready = counts ? counts.ready : leads.filter((l) => leadStatus(l) === 'ready').length;
  const callWindow = settings.callingWindow;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Campaign" value={form.name || '—'} sub={`Goal: ${goalLabel(form.goal).toLowerCase()}`} />
        <Stat label="Leads" value={ready == null ? `${total} selected` : `${ready} ready`}
          sub={ready == null ? 'Those without a phone are skipped' : total - ready ? `${total - ready} skipped (no phone)` : 'none skipped'} />
        <Stat label="Calling hours" value={callWindow ? `${callWindow.start_time}–${callWindow.end_time}` : 'Any time in the bound'}
          sub={`${callWindow ? `${callWindow.days.join(', ')} · ` : ''}${settings.timeZone || "Tenant's timezone"}`} />
        <Stat label="Attempts" value={`Up to ${settings.config.max_attempts_per_lead} per lead`} sub={`Concurrency ${settings.config.max_concurrent_calls}`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <Panel title="Checks before launch">
            <ul className="space-y-2 text-sm">
              {checklist.map((item) => (
                <li key={item.key} className="flex items-center gap-2">
                  {item.done ? <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" /> : <AlertCircle className="h-5 w-5 text-amber-600" aria-hidden="true" />}
                  <span>{item.label}{item.done ? '' : ' — missing'}</span>
                </li>
              ))}
              {limitConflicts.map((c) => (
                <li key={c} className="flex items-center gap-2"><AlertCircle className="h-5 w-5 text-amber-600" aria-hidden="true" />{c}</li>
              ))}
            </ul>
            <ScheduleWarnings check={check} />
          </Panel>
          <Panel title="How the first calls will open" subtitle="Rendered for real leads from your list.">
            {samples.length > 1 && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Sample leads">
                {samples.map((l, i) => (
                  <button key={l.id} type="button" role="tab" aria-selected={i === sample} onClick={() => setSample(i)}
                    className={cn('rounded-full border px-3 py-1.5 text-sm font-medium', i === sample ? 'border-foreground bg-foreground text-background' : 'border-border')}>
                    {[leadFirstName(l), leadCompany(l)].filter(Boolean).join(' · ') || l.phone}
                  </button>
                ))}
              </div>
            )}
            {samples.map((l) => <SampleOpening key={l.id} shape={shape} lead={l} shown={l === lead} />)}
            <p className="text-[11px] text-muted-foreground">Built by the server for each lead, as the call will be placed.</p>
          </Panel>
        </div>
        <aside className="space-y-4">
          <Panel title="Test call" subtitle="The agent calls you as if you were a lead.">
            <p className="text-sm text-muted-foreground">Test calls aren't available yet.</p>
          </Panel>
          <Panel title="Launch" tone="accent" subtitle="You can pause any time; the pitch and offer stay editable while it runs.">
            <ChoiceField label="When" path="start" value={start.mode} onChange={(mode) => setStart((s) => ({ ...s, mode }))} options={[
              { value: 'now', label: 'Launch now' }, { value: 'scheduled', label: 'Schedule' }, { value: 'draft', label: 'Save as draft' },
            ]} />
            {start.mode === 'scheduled' && (
              <div className="grid grid-cols-2 gap-3" data-field="scheduledAt">
                <TextField label="Date" type="date" value={start.date} onChange={(date) => setStart((s) => ({ ...s, date }))} />
                <TextField label={`Time (${settings.timeZone || 'pick a timezone'})`} type="time" value={start.time} onChange={(time) => setStart((s) => ({ ...s, time }))} />
              </div>
            )}
            <PreflightProblems problems={problems} />
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <OpsButton variant="primary" className="w-full" busy={submitting} onClick={onSubmit}>
              {{ now: 'Launch now', scheduled: 'Schedule campaign', draft: 'Save as draft' }[start.mode]}
            </OpsButton>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

/**
 * The Outbound SDR campaign builder: 1 Select leads → 2 Configure campaign → 3 Review and launch.
 * POST /api/campaigns takes { goal, priority, brief } (the backend also writes the old pitch fields) and enforces who
 * may create and start campaigns.
 */
export default function CampaignBuilderPage() {
  const { user } = useAuth();
  const sharedMode = isSharedMode(user);
  const navigate = useNavigate();
  const location = useLocation();
  const defaults = useAgentDefaults(user);
  const [step, setStep] = useState(0);
  // Step 1's selection (lib/campaignSelection) and every prospect row seen, by id (counts and sample leads).
  const [selection, setSelection] = useState(emptySelection);
  const [rowsById, setRowsById] = useState(() => new Map());
  const [pageRows, setPageRows] = useState([]);
  const rememberRows = (rows) => setRowsById((cur) => {
    const next = new Map(cur);
    rows.forEach((row) => { if (!next.get(row.id) || !row.stub) next.set(row.id, row); });
    return next;
  });
  const [assistants, setAssistants] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [form, setForm] = useState(() => emptyBriefForm());
  // A new campaign starts in the tenant's timezone (from /api/auth/me); unknown: none is sent and the backend uses it.
  const [settings, setSettings] = useState({ assistantId: '', timeZone: tenantTimeZone(user), callingWindow: null, config: DEFAULT_CONFIG });
  useEffect(() => {
    const zone = tenantTimeZone(user);
    if (zone) setSettings((s) => (s.timeZone ? s : { ...s, timeZone: zone }));
  }, [user]);
  const [start, setStart] = useState({ mode: 'now', date: '', time: '' });
  const [errors, setErrors] = useState({});
  // Step 2's preview: hidden unless shown earlier in this session.
  const [previewShown, setPreviewShown] = useState(() => {
    try { return sessionStorage.getItem(PREVIEW_KEY) === 'shown'; } catch { return false; }
  });
  const togglePreview = () => setPreviewShown((shown) => {
    try { sessionStorage.setItem(PREVIEW_KEY, shown ? 'hidden' : 'shown'); } catch { /* storage unavailable */ }
    return !shown;
  });
  const [problems, setProblems] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const incoming = location.state?.fromProspecting;
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const rows = incoming.map(toLeadRow);
    rememberRows(rows);
    setSelection((current) => withIds(current, rows.map((row) => row.id)));
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    getAssistants().then((r) => setAssistants(r.data || [])).catch(() => setAssistants([]));
    getCatalogItems().then((r) => setCatalog(r.data?.items || [])).catch(() => setCatalog(null));
  }, []);

  useEffect(() => {
    const questions = defaults.payload?.qualification_questions;
    if (questions?.length) setForm((f) => (f.qualification.length ? f : { ...f, qualification: questions.map((q) => ({ text: q, inherited: q })) }));
  }, [defaults.payload]);

  const callable = useMemo(() => assistants.filter((a) => a.vapi_assistant_id), [assistants]);
  useEffect(() => {
    setSettings((s) => (s.assistantId || !callable.length ? s : { ...s, assistantId: (callable.find((a) => a.is_live) || callable[0]).vapi_assistant_id }));
  }, [callable]);

  let plannedStart = null;
  try { plannedStart = start.mode === 'scheduled' ? zonedToIso(start.date, start.time, settings.timeZone.trim()) : null; } catch { plannedStart = null; }
  const check = useScheduleCheck({ scheduledAt: plannedStart, timeZone: settings.timeZone.trim(), callingWindow: settings.callingWindow, enabled: step > 0 });
  useEffect(() => {
    if (check.retryDefaults) setSettings((s) => ({ ...s, config: withRetryDefaults(s.config, check.retryDefaults) }));
  }, [check.retryDefaults]);

  // What steps 2 and 3 get: the counts (the server's for a filter selection) and the selected rows on hand, as the
  // preview's sample leads (an explicit selection: every row; a filter selection: those on the page last shown).
  const count = selectedCount(selection);
  const counts = { selected: count, ready: readyCount(selection, rowsById) };
  const leads = (selection.mode === 'ids' ? [...selection.ids].map((id) => rowsById.get(id)) : pageRows.filter((r) => isSelected(selection, r.id)))
    .filter((row) => row && !row.stub);
  const checklist = requiredChecklist(form, { leadCount: count, assistantId: sharedMode ? 'shared-sdr' : settings.assistantId });
  const limitConflicts = callingLimitConflicts({ window: settings.callingWindow, attempts: settings.config.max_attempts_per_lead },
    defaults.payload?.calling);

  if (!canCreateCampaigns(user)) {
    return <EmptyState title="Campaigns are created by Tenant Admins, Managers and Sales Reps" action={<Link className="underline" to="/voice-campaigns">Back to campaigns</Link>} />;
  }

  if (agentInstancesAvailable(user) && defaults.loaded && defaults.active === false) {
    return <EmptyState title="Set up your Outbound SDR agent first" body="Publish your Outbound SDR agent before creating a campaign."
      action={<Link className="font-semibold underline" to="/agents/sdr_outbound">Set up Outbound SDR</Link>} />;
  }

  const configureProblems = () => {
    const found = {};
    if (!form.name.trim()) found.name = 'Give the campaign a name.';
    if (!GOALS.some((g) => g.value === form.goal)) found.goal = 'Choose a goal.';
    if (!sharedMode && !settings.assistantId) found.assistant = 'Pick the assistant that will make the calls.';
    if (!form.callPurpose.trim()) found.callPurpose = 'Say why the agent is calling.';
    if (form.offer.enabled && !form.offer.text.trim()) found.offerText = 'Write the offer, or turn it off.';
    // A calling-window problem points at the hours line (its editor opens); the rest at "Schedule & retries".
    const windowProblem = validateSettings({ window: settings.callingWindow, config: DEFAULT_CONFIG, zoneRequired: false });
    if (windowProblem) found.callingWindow = windowProblem;
    const settingsProblem = validateSettings({ window: null, config: settings.config, timeZone: settings.timeZone,
      zoneRequired: start.mode === 'scheduled' });
    if (settingsProblem) found.config = settingsProblem;
    return found;
  };
  const block = (found, { quiet = false } = {}) => {
    setErrors(found);
    const first = Object.keys(found)[0];
    if (!first) return false;
    if (!quiet) toast.error(found[first]);
    // After the section holding the field (or the hours editor) has opened.
    setTimeout(() => {
      document.querySelector(`[data-field="${first}"]`)?.scrollIntoView?.({ block: 'center' });
      const el = document.querySelector(`[data-field="${first}"]`);
      const target = el?.matches('input,textarea,select,[tabindex]') ? el : el?.querySelector('input,textarea,select,button');
      target?.focus();
    }, 50);
    return true;
  };
  const goTo = (next) => {
    if (next > 0 && !count) { toast.error('Select at least one prospect.'); return; }
    if (next > 0 && count > MAX_PER_CAMPAIGN) { toast.error(`Up to ${MAX_PER_CAMPAIGN.toLocaleString()} per campaign.`); return; }
    if (next === 2 && block(configureProblems())) { setStep(1); return; }
    setStep(next);
    setTimeout(() => document.getElementById('setup-title')?.focus(), 0);
  };

  const shape = callShape(form, settings, defaults, sharedMode);

  const submit = async () => {
    const found = configureProblems();
    if (Object.keys(found).length) { setStep(1); block(found); return; }
    let scheduledAt = null;
    if (start.mode === 'scheduled') {
      try { scheduledAt = zonedToIso(start.date, start.time, settings.timeZone.trim()); } catch { scheduledAt = null; }
      if (!scheduledAt || new Date(scheduledAt) <= new Date()) { block({ scheduledAt: 'Pick a start date and time in the future.' }); return; }
    }
    const body = {
      ...campaignBriefFields(form, { defaultQuestions: defaults.payload?.qualification_questions || [] }),
      name: form.name.trim(),
      // The campaign API requires a description: the call purpose is what the campaign is about.
      description: form.callPurpose.trim(),
      ...(!sharedMode ? { assistant_id: settings.assistantId } : {}),
      ...timezoneField(settings.timeZone),
      calling_window: settings.callingWindow,
      calling_config: settings.config,
      start: start.mode,
      ...(scheduledAt ? { scheduled_at: scheduledAt } : {}),
      // Explicit ids, or the filters + exclusions the server resolves itself (POST /api/campaigns).
      ...selectionBody(selection),
    };
    setSubmitting(true);
    setProblems(null);
    try {
      const campaign = (await createVoiceCampaign(body)).data;
      toast.success({ now: 'Campaign started', scheduled: 'Campaign scheduled', draft: 'Campaign saved as a draft' }[start.mode]
        + ` with ${campaign.total_leads} contact${campaign.total_leads === 1 ? '' : 's'}`);
      announceCalendarSync(campaign.calendar_sync);
      navigate(`/voice-campaigns/${campaign.id}`);
    } catch (e) {
      const refused = preflightProblems(e);
      setProblems(refused);
      toast.error(refused ? refused.title : offerSaveError(e, apiErrorMessage(e, 'Failed to create campaign')));
    } finally {
      setSubmitting(false);
    }
  };

  const persona = defaults.payload?.persona?.name;
  const title = step === 2 ? 'Review & launch' : step === 1 && form.name.trim() ? form.name.trim() : 'New campaign';
  const missing = step === 1 ? configureProblems() : {};
  const firstMissing = Object.keys(missing)[0];

  return (
    <div className={cn('mx-auto max-w-7xl space-y-6 p-4 sm:p-6', step === 1 && 'pb-0 sm:pb-0')} data-testid="campaign-builder">
      <header className="flex flex-wrap items-end justify-between gap-3" data-testid="builder-header">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
            <Link to={workspacePath('sdr_outbound', 'campaigns')} className="hover:text-foreground hover:underline">Campaigns</Link>
            <span aria-hidden="true"> / </span><span>New campaign</span>
          </nav>
          <h1 id="setup-title" tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight focus:outline-none">{title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <StepIndicator current={step} onSelect={goTo} canGo={(i) => i === 0 || (count > 0 && count <= MAX_PER_CAMPAIGN)} />
          {step === 1 && (
            <OpsButton variant="outline" size="sm" aria-pressed={previewShown} onClick={togglePreview}>
              {previewShown ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              {previewShown ? 'Hide preview' : 'Show preview'}
            </OpsButton>
          )}
        </div>
      </header>

      {step === 0 && (
        <LeadSelectStep selection={selection} setSelection={setSelection} rowsById={rowsById} rememberRows={rememberRows}
          onPageRows={setPageRows} onContinue={() => goTo(1)}
          agentLabel={`Agent: Outbound SDR${persona ? ` · ${persona}` : ''}${defaults.version != null ? ` · v${defaults.version}` : ''}`} />
      )}

      {step === 1 && (
        <>
          <div className={cn('grid gap-6', previewShown && 'lg:grid-cols-[minmax(0,1fr)_300px]')}>
            <div className="min-w-0">
              <ConfigureStep form={form} setForm={setForm} settings={settings} setSettings={setSettings} assistants={callable} sharedMode={sharedMode}
                catalog={catalog} defaults={defaults} errors={errors} limitConflicts={limitConflicts} />
            </div>
            {previewShown && (
              <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start" data-testid="campaign-preview">
                <CampaignPreview form={form} settings={settings} leads={leads} count={count} shape={shape}
                  assistantId={settings.assistantId} sharedMode={sharedMode} timeZone={settings.timeZone.trim()} />
              </aside>
            )}
          </div>
          {/* Sticky footer: back, the selection, and Continue (disabled while a required field is empty). */}
          <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6"
            data-testid="configure-footer">
            <OpsButton variant="outline" onClick={() => goTo(0)}>← Back to leads</OpsButton>
            <span className="text-sm text-muted-foreground">{count.toLocaleString()} prospect{count === 1 ? '' : 's'} selected</span>
            <div className="ml-auto flex flex-wrap items-center gap-3">
              {firstMissing && (
                <button type="button" className="text-sm text-amber-700 hover:underline" data-testid="first-missing"
                  onClick={() => block({ [firstMissing]: missing[firstMissing] }, { quiet: true })}>
                  Missing: {REQUIRED_FIELDS[firstMissing]?.label || firstMissing}
                </button>
              )}
              <OpsButton variant="primary" disabled={Boolean(firstMissing)} onClick={() => goTo(2)}>Continue to review →</OpsButton>
            </div>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <ReviewStep form={form} settings={settings} leads={leads} counts={counts} checklist={checklist} shape={shape}
            limitConflicts={limitConflicts} check={check} start={start} setStart={setStart} submitting={submitting}
            onSubmit={submit} problems={problems} error={errors.scheduledAt} />
          <OpsButton variant="outline" onClick={() => goTo(1)}>Back</OpsButton>
        </>
      )}
    </div>
  );
}
