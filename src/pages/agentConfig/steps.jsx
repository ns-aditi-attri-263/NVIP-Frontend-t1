// The agent configuration tabs (Outbound SDR and Inbound SDR). Each tab is a main card with its required or
// important fields, then a collapsed "Advanced · optional" card that opens by itself when a field inside has an
// error. Field paths are the instance payload's (backend agent_instances/schema.py InstancePayload); none changed.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertCircle, ArrowUpRight, CheckCircle2, PhoneCall } from 'lucide-react';
import OpsButton from '@/components/ops/OpsButton';
import { errorMessage } from '@/hooks/useApiAction';
import { getAgentInstance, getAgentInstanceVersion, previewAgentInstance, updateBusinessProfile } from '@/lib/api';
import { canEditBusinessProfile } from '@/lib/rbac';
import { displayTimeZone, formatDateTime } from '@/lib/ops';
import {
  MAX_CUSTOM_INSTRUCTIONS, PLATFORM_RULES, QUALIFICATION_LIMITS, QUESTIONS_OVER_NOTE,
  askedQuestions, fieldErrors, getPath, languageNames, publishProblems,
} from '@/lib/agentInstances';
import { workspacePath } from '@/lib/agentWorkspace';
import {
  ChoiceField, FieldUseProvider, ListField, ReadOnlyValue, SelectField, SwitchField, TextField, WindowField,
} from './fields';
import { CheckChip } from '@/components/setup/SetupUi';
import CallPreviewView from '@/components/voice/CallPreview';
import HandoffSection from './HandoffSection';
import { OpeningLineField, VoiceReadiness, useOpeningLineSuggestion } from './OpeningLine';
import { AdvancedCard, TabCard } from './configParts';
import useCallPreview from '@/hooks/useCallPreview';
import { cn } from '@/lib/utils';

const OUTBOUND = 'sdr_outbound';
const INBOUND = 'sdr_inbound';
const BOTH = [OUTBOUND, INBOUND];

// Paths a tab owns. A path belongs to the tab with the longest matching prefix (stepForPath): e.g. the inbound
// greetings live in Agent identity although "inbound" is Inbound calls'. Used to open the tab of a refused field, to
// mark a tab incomplete, and by "Reset tab to live".
const IDENTITY_PATHS = ['persona', 'voice', 'languages', 'tone', 'opener', 'inbound.new_caller_greeting',
  'inbound.known_caller_greeting', 'sales_approach', 'conversation_length', 'target_customer', 'goal',
  'call_behaviour.max_duration_seconds', 'call_behaviour.voicemail_message', 'call_behaviour.end_call_message',
  'call_behaviour.silence_timeout_seconds', 'guardrails.custom_instructions'];

/** The tabs, in order (`types`: the agent types that have it). */
export const STEPS = Object.freeze([
  { id: 'business', label: 'Business', types: BOTH, paths: [] },
  { id: 'identity', label: 'Agent identity', types: BOTH, paths: IDENTITY_PATHS },
  { id: 'campaign_defaults', label: 'Campaign defaults', types: [OUTBOUND],
    paths: ['qualification_questions', 'dispositions', 'extraction_fields', 'calling'] },
  { id: 'inbound', label: 'Inbound calls', types: [INBOUND], paths: ['inbound', 'qualification_questions'] },
  { id: 'actions', label: 'Actions & integrations', types: BOTH, paths: ['calendar', 'call_behaviour.tools', 'handoff'] },
  { id: 'rules', label: 'Rules & guardrails', types: BOTH, paths: ['guardrails'] },
  { id: 'review', label: 'Review & test', types: BOTH, paths: [] },
]);

export const stepsFor = (agentType) => STEPS.filter((s) => s.types.includes(agentType));

/** The step that owns `path` (the longest matching prefix), or null. */
export function stepForPath(path, steps) {
  let best = null;
  let length = -1;
  steps.forEach((step) => step.paths.forEach((prefix) => {
    if ((path === prefix || path.startsWith(`${prefix}.`)) && prefix.length > length) {
      best = step;
      length = prefix.length;
    }
  }));
  return best;
}

// The server preview's missing_required names call variables (e.g. call_purpose), not payload paths: where to fix each.
const VARIABLE_TABS = {
  call_purpose: 'identity', agent_name: 'identity', language: 'identity', agent_gender: 'identity',
  company_name: 'business', company_description: 'business',
};

/**
 * What each tab still needs: { tabId: [message] }. The same checks as before: `publishProblems` (what publishing
 * refuses) by the tab that owns the field, and the server preview's `missing_required` (what pauses calls) by the
 * tab its variables belong to (anything else goes to Review & test).
 */
export function tabProblems(payload, agentType, steps, missingRequired = []) {
  const byTab = {};
  const add = (tab, message) => { (byTab[tab] = byTab[tab] || []).push(message); };
  Object.entries(publishProblems(payload, agentType)).forEach(([path, message]) => {
    add(stepForPath(path, steps)?.id || 'review', message);
  });
  (missingRequired || []).forEach((item) => {
    const tabs = new Set((item.fields || []).map((f) => VARIABLE_TABS[f]).filter((t) => steps.some((s) => s.id === t)));
    if (!tabs.size) tabs.add('review');
    tabs.forEach((tab) => add(tab, item.fields?.length ? `${item.label}: ${item.fields.join(', ')}` : item.label));
  });
  return byTab;
}

const TONES = [
  { value: 'friendly', label: 'Friendly' }, { value: 'professional', label: 'Professional' },
  { value: 'energetic', label: 'Energetic' }, { value: 'calm', label: 'Calm' },
];
const APPROACHES = [
  { value: 'consultative', label: 'Consultative' }, { value: 'direct', label: 'Direct' }, { value: 'soft', label: 'Soft' },
];
const LENGTHS = [{ value: 'concise', label: 'Concise' }, { value: 'balanced', label: 'Balanced' }, { value: 'detailed', label: 'Detailed' }];
const withCurrent = (options, value) => (value && !options.some((o) => o.value === value) ? [...options, { value, label: value }] : options);
const DESCRIPTION_MAX = 300;
const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur']);

// Tool types in call_behaviour.tools that this screen turns on and off (the SDR manifest's types).
const TOOL_BROCHURE = 'send_brochure';
const TOOL_CALLBACK = 'request_callback';

/** Builds the props every field needs from the form context. */
export function fieldPropsFor({ payload, update, errors, conflicts, readOnly }) {
  const conflictFor = (path) => conflicts?.find((c) => c.path === path || c.path.startsWith(`${path}.`)) || null;
  return (path) => ({
    path, value: getPath(payload, path), onChange: (value) => update(path, value), error: errors?.[path],
    conflict: conflictFor(path), readOnly,
  });
}

/** A catalog price as the Catalog page shows it, in the tenant's currency (INR, Indian grouping when not known). */
export function catalogPrice(value, settings) {
  if (value === undefined || value === null || value === '') return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  const locale = (settings?.price_format || 'indian') === 'indian' ? 'en-IN' : 'en-US';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: settings?.currency || 'INR', maximumFractionDigits: 0 })
      .format(amount);
  } catch {
    return amount.toLocaleString(locale);
  }
}

// ── Business (GET/PUT /api/v1/business-profile: not versioned, so it keeps its own Save) ──

const PROFILE_FIELDS = ['company_name', 'company_description', 'industry', 'location', 'locations', 'website',
  'business_hours', 'brochure'];
const profileForm = (business) => Object.fromEntries(PROFILE_FIELDS.map((k) => [k, business?.[k] ?? (k === 'locations' ? [] : null)]));
// What Save sends: blank locations dropped. Also what "unsaved changes" compares, so an empty added row is not a change.
const profileBody = (form) => ({ ...form, locations: (form.locations || []).filter((l) => (l || '').trim()) });
const MODE_LABELS = { fixed: 'Fixed assistant', shared: 'NVIP agent' };
const BUSINESS_ADVANCED = ['location', 'brochure', 'business_hours', 'locations'];

/** The business profile: Tenant Admins edit it (Save replaces it), Managers read it. Not part of the agent version,
 * so the draft's autosave never saves it: `businessFlush` (a ref the page holds) gets this tab's save while there are
 * unsaved changes, and the page calls it before leaving the tab, saving the draft or publishing. */
export function BusinessStep({ context, user, businessFlush }) {
  const editable = canEditBusinessProfile(user);
  const [form, setForm] = useState(() => profileForm(context.business));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { setForm(profileForm(context.business)); }, [context.business]);
  const field = (path) => ({
    path, value: form[path], readOnly: !editable, error: errors[path],
    onChange: (value) => setForm((f) => ({ ...f, [path]: value })),
  });
  const dirty = editable && JSON.stringify(profileBody(form)) !== JSON.stringify(profileBody(profileForm(context.business)));
  /** Saves the form; true when saved, false when refused (the errors are shown on the fields). */
  const save = async () => {
    setSaving(true);
    try {
      const saved = (await updateBusinessProfile(profileBody(form))).data;
      setErrors({});
      context.onBusinessSaved?.(saved);
      toast.success('Business details saved');
      return true;
    } catch (e) {
      const byField = fieldErrors(e);
      setErrors(byField);
      const first = Object.keys(byField)[0];
      if (first) document.querySelector(`[data-field="${first}"]`)?.focus();
      toast.error(errorMessage(e, 'Could not save the business details'));
      return false;
    } finally {
      setSaving(false);
    }
  };
  // Re-registered on every render, so the page always calls the save that sees the latest form.
  useEffect(() => {
    if (!businessFlush) return undefined;
    businessFlush.current = dirty ? save : null;
    return () => { businessFlush.current = null; };
  });
  const business = context.business;
  const lastChanged = business?.updated_at
    ? `Last changed ${business.updated_by_name ? `by ${business.updated_by_name} · ` : '· '}${formatDateTime(business.updated_at, displayTimeZone(user))}${business.source === 'assistant_builder' ? ' (from the Assistant builder)' : ''}`
    : null;
  return (
    // The profile's own metadata (GET /api/v1/business-profile `fields`): only exceptions are labelled.
    <FieldUseProvider value={business?.fields || null}>
      <div className="space-y-5">
        <TabCard title="Business" subtitle="The agent uses these on every call to introduce your company." lastChanged={lastChanged}>
          {context.businessError && <p role="alert" className="text-sm text-red-600">{context.businessError}</p>}
          {!editable && <p className="text-xs text-muted-foreground">Your Tenant Admin edits these details.</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Company name" maxLength={120} {...field('company_name')} />
            <TextField label="Industry" maxLength={50} {...field('industry')} />
            <div className="sm:col-span-2">
              <TextField label="Description" multiline counter maxLength={DESCRIPTION_MAX} {...field('company_description')} />
            </div>
            <TextField label="Website" type="url" placeholder="https://" maxLength={255} {...field('website')} />
          </div>
        </TabCard>
        <AdvancedCard title="More details · optional" subtitle="Leave empty and the agent uses platform defaults"
          paths={BUSINESS_ADVANCED} errors={errors} testId="advanced-business">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Location" maxLength={200} {...field('location')} />
            <TextField label="Brochure link" type="url" maxLength={500} {...field('brochure')} />
          </div>
          <WindowField label="Business hours" emptyLabel="Not set" {...field('business_hours')} />
          <ListField label="Other locations" max={50} maxLength={120} addLabel="Add a location" {...field('locations')}
            values={form.locations || []} />
          <div>
            <p className="text-sm font-medium">Caller ID numbers</p>
            {context.numbersError && <p className="mt-1 text-sm text-muted-foreground">{context.numbersError}</p>}
            {context.numbers && context.numbers.length === 0 && (
              <p className="mt-1 text-sm text-muted-foreground">No number yet: your platform administrator assigns them.</p>
            )}
            {context.numbers?.length > 0 && (
              <ul className="mt-1 space-y-1 text-sm" data-testid="own-numbers">
                {context.numbers.map((n) => (
                  <li key={n.id}>
                    {n.phone_number || <span className="text-muted-foreground">number not synced yet</span>}
                    {n.label ? ` · ${n.label}` : ''} · {MODE_LABELS[n.inbound_mode] || n.inbound_mode}
                    {n.assistant_name ? ` · ${n.assistant_name}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </AdvancedCard>
        {editable && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
            {dirty && <span className="text-xs text-amber-600" data-testid="business-unsaved">Unsaved changes</span>}
            <OpsButton variant="primary" busy={saving} onClick={save}>Save business details</OpsButton>
          </div>
        )}
      </div>
    </FieldUseProvider>
  );
}

// ── Agent identity (identity, then what used to be Call behaviour under Advanced) ──

const IDENTITY_ADVANCED = ['voice', 'languages.supported', 'sales_approach', 'conversation_length', 'target_customer',
  'call_behaviour.max_duration_seconds', 'call_behaviour.voicemail_message', 'call_behaviour.end_call_message',
  'guardrails.custom_instructions', 'inbound.known_caller_greeting'];

/**
 * The voice calls use for the chosen language and "Speaks as" (the server preview's call settings: the tenant's own
 * voice, else the agent's voice for that language and gender, else the shared assistant's own). It follows the
 * selection once the change is saved (the preview is asked again after each autosave).
 */
function VoiceCard({ voice, previewVoice, previewLoading, languageName, gender }) {
  const resolved = voice?.voice_id ? { provider: voice.provider, voiceId: voice.voice_id } : previewVoice;
  const forWhat = [languageName, gender ? gender.charAt(0).toUpperCase() + gender.slice(1) : null].filter(Boolean).join(' · ');
  return (
    <div className="rounded-xl border border-border px-4 py-3 text-sm" data-testid="voice-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">Voice</p>
        {forWhat && <p className="text-xs text-muted-foreground" data-testid="voice-for">For {forWhat}</p>}
      </div>
      <p className={cn('text-muted-foreground', previewLoading && 'opacity-60')} data-testid="voice-name">
        {resolved?.voiceId ? `${resolved.provider || 'Voice'} · ${resolved.voiceId}` : "The shared assistant's default voice"}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {voice?.voice_id ? 'Your own voice.' : 'Follows the primary language and “Speaks as”. Choosing from tested voices arrives with the voice list.'}
      </p>
    </div>
  );
}

export function IdentityStep({ agentType, payload, context, field, errors, platform, lastChanged, previewVoice, previewLoading }) {
  const languageOptions = withCurrent((context.languages || []).map((l) => ({ value: l.code, label: l.name || l.code })),
    payload?.languages?.primary);
  const supported = field('languages.supported');
  const primary = field('languages.primary');
  const opener = field('opener.first_message');
  const reason = field('opener.default_call_reason');
  const outbound = agentType === OUTBOUND;
  const voice = payload?.voice || {};
  const rtl = RTL_LANGUAGES.has(primary.value);
  const silence = platform?.silence_timeout_seconds;
  // Outbound only: changing the primary language suggests the opening line in it (OpeningLine.jsx).
  const suggestion = useOpeningLineSuggestion({
    agentType, enabled: outbound && !opener.readOnly, getLine: () => opener.value, setLine: opener.onChange,
  });
  const changePrimary = (next) => {
    const previous = primary.value;
    primary.onChange(next);
    if (outbound && next && next !== previous) suggestion.languageChanged(next, previous);
  };
  const reasonEmpty = !(reason.value || '').trim();
  return (
    <div className="space-y-5">
      <TabCard title="Agent identity" subtitle="Who your leads will hear." lastChanged={lastChanged}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Agent name" required maxLength={60} {...field('persona.name')} />
          <ChoiceField label="Speaks as" cards options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]}
            hint="Sets how the agent refers to itself. The voice follows this choice unless you pick a voice." {...field('persona.gender')} />
          <div>
            <SelectField label="Primary language" options={languageOptions} placeholder="Choose a language" {...primary}
              onChange={changePrimary} hint="The agent also listens in this language." />
            {outbound && <VoiceReadiness languages={context.languages} language={primary.value} gender={payload?.persona?.gender} />}
          </div>
          <ChoiceField label="Tone" cards options={withCurrent(TONES, payload?.tone)} {...field('tone')} />
          {outbound && (
            <div className={cn('sm:col-span-2 rounded-xl', reasonEmpty && 'ring-1 ring-amber-400 p-3')} data-testid="default-call-reason"
              data-empty={reasonEmpty ? 'true' : undefined}>
              <TextField label="Default call reason" required maxLength={300} counter
                placeholder="I'm calling about the linen samples you asked for."
                hint="Used when a campaign doesn't set its own 'Why we are calling'. Fills {{call_purpose}}." {...reason} />
            </div>
          )}
          <div className="sm:col-span-2" dir={rtl ? 'rtl' : undefined} data-testid="opening-line-block">
            {outbound ? (
              <OpeningLineField agentType={agentType} field={opener} languages={context.languages}
                language={primary.value || 'en'} suggestion={suggestion} />
            ) : (
              <TextField label="Opening line" multiline counter maxLength={500}
                hint="What a new caller hears first: {{company_name}}, {{agent_name}}." {...field('inbound.new_caller_greeting')} />
            )}
          </div>
        </div>
      </TabCard>
      <AdvancedCard paths={IDENTITY_ADVANCED} errors={errors} testId="advanced-identity">
        <VoiceCard voice={voice} previewVoice={previewVoice} previewLoading={previewLoading}
          languageName={languageNames([primary.value], context.languages)} gender={payload?.persona?.gender} />
        <fieldset data-field="languages.supported" tabIndex={-1}>
          <legend className="text-sm font-medium">Can switch to</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {languageOptions.filter((l) => l.value !== payload?.languages?.primary).map((l) => {
              const list = supported.value || [];
              return (
                <CheckChip key={l.value} checked={list.includes(l.value)} disabled={supported.readOnly}
                  onChange={() => supported.onChange(list.includes(l.value) ? list.filter((c) => c !== l.value) : [...list, l.value])}>
                  {l.label}
                </CheckChip>
              );
            })}
          </div>
        </fieldset>
        {!outbound && (
          <TextField label="Greeting for a known caller" multiline maxLength={500}
            hint="{{caller_first_name}}, {{company_name}}, {{agent_name}}" {...field('inbound.known_caller_greeting')} />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Sales approach" options={withCurrent(APPROACHES, payload?.sales_approach)} placeholder="Platform default"
            {...field('sales_approach')} />
          <SelectField label="Conversation length" options={withCurrent(LENGTHS, payload?.conversation_length)} placeholder="Platform default"
            {...field('conversation_length')} />
          <TextField label="Max call length (seconds)" type="number" placeholder="Platform default" hint="60 to 1800. Empty: the platform's default."
            {...field('call_behaviour.max_duration_seconds')} />
          <div data-testid="silence-timeout">
            <ReadOnlyValue label="Hang up after silence" value={silence != null ? `${silence} seconds` : null}
              note="Set by the platform" />
          </div>
        </div>
        <TextField label="Target customer" maxLength={300} {...field('target_customer')} />
        {outbound && <TextField label="Voicemail message" multiline maxLength={500} placeholder="Platform default"
          {...field('call_behaviour.voicemail_message')} />}
        <TextField label="End-of-call message" maxLength={300} placeholder="Platform default" {...field('call_behaviour.end_call_message')} />
        <TextField label="Extra instructions" multiline maxLength={MAX_CUSTOM_INSTRUCTIONS} counter
          hint={`At most ${MAX_CUSTOM_INSTRUCTIONS} characters: what a call carries.`} {...field('guardrails.custom_instructions')} />
        {(payload?.guardrails?.custom_instructions || '').length > MAX_CUSTOM_INSTRUCTIONS && (
          <p role="status" className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid="instructions-over">
            Calls use only the first {MAX_CUSTOM_INSTRUCTIONS} characters (now {(payload.guardrails.custom_instructions || '').length}). Shorten it to publish.
          </p>
        )}
      </AdvancedCard>
    </div>
  );
}

/** Openings are shown by the server preview (the panel on the right), built by the code that places calls. */
export function PreviewPointer() {
  return (
    <p className="text-xs text-muted-foreground" data-testid="preview-pointer">
      How calls will open, as the server builds them, is in the preview panel (saved changes show within a second).
    </p>
  );
}

/** A saved version with more questions than a call asks (older versions allowed 7). */
function QuestionsOver({ list }) {
  return askedQuestions(list).length > QUALIFICATION_LIMITS.max
    ? <p role="status" className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid="questions-over">{QUESTIONS_OVER_NOTE}</p>
    : null;
}

// ── Campaign defaults (Outbound SDR) ──

const CAMPAIGN_ADVANCED = ['calling.max_attempts_per_lead', 'calling.retry_no_answer_minutes', 'dispositions', 'extraction_fields'];

export function CampaignDefaultsStep({ payload, field, errors, lastChanged }) {
  const { min, max } = QUALIFICATION_LIMITS;
  const questions = field('qualification_questions');
  return (
    <div className="space-y-5">
      <TabCard title="Campaign defaults" subtitle="What every campaign starts from; a campaign can change them for its own calls."
        lastChanged={lastChanged}>
        <ListField label="Default qualification questions" min={min} max={max} reorder addLabel="Add a question" maxLength={200}
          hint="Every campaign starts from these; a campaign can change them for its own calls." {...questions}
          values={questions.value || []} />
        <QuestionsOver list={questions.value} />
        <WindowField label="Calling window" emptyLabel="Only your organisation's outer calling bound applies"
          hint="Campaigns must call inside it." {...field('calling.window')} />
      </TabCard>
      <AdvancedCard paths={CAMPAIGN_ADVANCED} errors={errors} testId="advanced-campaign">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Maximum attempts per lead" type="number" {...field('calling.max_attempts_per_lead')} />
          <TextField label="Minimum gap after no answer (minutes)" type="number" hint="Between 120 and 240."
            {...field('calling.retry_no_answer_minutes')} />
        </div>
        <ReadOnlyValue label="Dispositions"
          value={payload?.dispositions ? JSON.stringify(payload.dispositions) : "Outbound SDR's standard dispositions"}
          note="Editing dispositions is not available yet." />
        <ReadOnlyValue label="Extraction fields"
          value={payload?.extraction_fields ? Object.keys(payload.extraction_fields).join(', ') : "Outbound SDR's standard fields"}
          note="Editing extraction fields is not available yet." />
      </AdvancedCard>
    </div>
  );
}

// ── Inbound calls (Inbound SDR) ──

/** Outbound SDR's qualification questions (its draft, else its published version), or [] when it has none. */
async function outboundQuestions() {
  const instance = (await getAgentInstance(OUTBOUND)).data;
  const number = instance?.draft_version ?? instance?.published_version;
  if (number == null) return [];
  const version = (await getAgentInstanceVersion(OUTBOUND, number)).data;
  return (version?.payload?.qualification_questions || []).filter((q) => (q || '').trim());
}

const INBOUND_ADVANCED = ['inbound.non_sales_instruction', 'inbound.overflow', 'inbound.featured_product_ids'];

/** Featured products (mentioned first to callers): the catalog's active products, ticked here. */
function FeaturedProducts({ context, field }) {
  const items = context.catalog ? context.catalog.filter((item) => item.active !== false) : context.catalog;
  const featured = field('inbound.featured_product_ids');
  const chosen = new Set(featured.value || []);
  const toggle = (id) => featured.onChange(chosen.has(id) ? [...chosen].filter((x) => x !== id) : [...chosen, id]);
  return (
    <fieldset data-field="inbound.featured_product_ids" tabIndex={-1} data-testid="featured-products">
      <legend className="text-sm font-medium">Featured products (mentioned first to callers)</legend>
      {context.catalogError && <p className="mt-1 text-sm text-muted-foreground">{context.catalogError}</p>}
      {items && items.length === 0 && <p className="mt-1 text-sm text-muted-foreground">Your catalog has no active products yet.</p>}
      {items && items.length > 0 && (
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.id}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" aria-label={`Feature ${item.name}`} checked={chosen.has(item.id)} disabled={featured.readOnly}
                  onChange={() => toggle(item.id)} className="h-4 w-4" />
                {item.name}
                <span className="text-xs text-muted-foreground">{catalogPrice(item.price, context.catalogSettings)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <Link to="/catalog" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
        Manage catalog <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
      {featured.error && <p role="alert" className="mt-1 text-xs text-red-600">{featured.error}</p>}
    </fieldset>
  );
}

export function InboundStep({ payload, context, field, readOnly, errors, lastChanged }) {
  const overflowMode = payload?.inbound?.overflow?.mode || 'message';
  const questions = field('qualification_questions');
  const { min, max } = QUALIFICATION_LIMITS;
  const empty = !(questions.value || []).length;
  // A new Inbound SDR starts from Outbound SDR's questions (once, while the list is empty and editable).
  useEffect(() => {
    if (readOnly || !empty) return undefined;
    let cancelled = false;
    outboundQuestions().then((list) => { if (!cancelled && list.length) questions.onChange(list.slice(0, max)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [readOnly, empty]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-5">
      <TabCard title="Inbound calls" subtitle="How the agent answers calls to your numbers." lastChanged={lastChanged}>
        <ListField label="Qualification questions" min={min} max={max} reorder addLabel="Add a question" maxLength={200}
          hint="Asked one at a time when a caller is interested in buying. Starts from your Outbound SDR's questions."
          {...questions} values={questions.value || []} />
        <QuestionsOver list={questions.value} />
        <WindowField label="Business hours" emptyLabel="Uses your business profile's hours"
          hint="In your organisation's time zone." {...field('inbound.business_hours')} />
        <TextField label="After hours" multiline maxLength={1000} counter
          hint="What the agent does when someone calls outside business hours." {...field('inbound.after_hours_instruction')} />
      </TabCard>
      <AdvancedCard paths={INBOUND_ADVANCED} errors={errors} testId="advanced-inbound">
        <TextField label="Callers who are not buying" multiline maxLength={1000} counter
          hint="Job seekers, suppliers, complaints." {...field('inbound.non_sales_instruction')} />
        <ChoiceField label="When every line is busy" options={[
          { value: 'message', label: 'Play a message' }, { value: 'transfer', label: 'Transfer the call' },
        ]} {...field('inbound.overflow.mode')} />
        {overflowMode === 'transfer' ? (
          <TextField label="Transfer to" placeholder="+919876543210" hint="In international format (E.164)." maxLength={20}
            {...field('inbound.overflow.transfer_number')} />
        ) : (
          <TextField label="Busy message" multiline maxLength={500} {...field('inbound.overflow.message')} />
        )}
        <FeaturedProducts context={context} field={field} />
      </AdvancedCard>
    </div>
  );
}

// ── Actions & integrations ──

/** One action: title, one-line description and its switch on the right; `children` show under it when on. */
function ActionRow({ title, description, checked, onChange, readOnly, path, links, children }) {
  return (
    <div className="border-b border-border py-3 last:border-0" data-testid={`action-${path}`}>
      <SwitchField label={title} hint={description} checked={checked} onChange={onChange} readOnly={readOnly} path={path} />
      {links && <p className="mt-1 text-xs">{links}</p>}
      {children}
    </div>
  );
}

export function ActionsStep({ payload, field, readOnly, lastChanged }) {
  const tools = payload?.call_behaviour?.tools || [];
  const toolsField = field('call_behaviour.tools');
  const setTool = (type, on) => toolsField.onChange(on ? [...new Set([...tools, type])] : tools.filter((t) => t !== type));
  const booking = field('calendar.booking_enabled');
  return (
    <TabCard title="Actions & integrations" subtitle="What the agent can do during a call." lastChanged={lastChanged}>
      <div>
        <ActionRow title="Book meetings in the calendar" description="Books only real free slots from your connected calendar."
          checked={booking.value} onChange={booking.onChange} readOnly={readOnly} path="calendar.booking_enabled"
          links={(
            <>
              <Link to="/settings/calendar" className="text-primary hover:underline">Calendar connection</Link>
              {' · '}
              {/* Meeting length, buffers and notice come from the organisation's meeting types. */}
              <Link to="/settings?tab=scheduling" className="text-primary hover:underline" data-testid="meeting-types-link">Meeting types</Link>
            </>
          )} />
        <ActionRow title="Send the product brochure when asked" description="Emails the brochure of the product the lead asks about."
          checked={tools.includes(TOOL_BROCHURE)} onChange={(on) => setTool(TOOL_BROCHURE, on)} readOnly={readOnly}
          path="call_behaviour.tools" />
        <ActionRow title="Arrange callbacks" description="Schedules a call back when the lead asks for a better time."
          checked={tools.includes(TOOL_CALLBACK)} onChange={(on) => setTool(TOOL_CALLBACK, on)} readOnly={readOnly}
          path="call_behaviour.tools" />
        {/* Human handoff (versioned): numbers as a compact table, edited in place. */}
        <div className="py-3"><HandoffSection field={field} readOnly={readOnly} /></div>
      </div>
    </TabCard>
  );
}

// ── Rules & guardrails ──

export function RulesStep({ field, errors, lastChanged }) {
  return (
    <div className="space-y-5">
      <TabCard title="Rules & guardrails" subtitle="Limits the agent always respects." lastChanged={lastChanged}>
        <div>
          <p className="text-sm font-medium">Always on</p>
          <ul className="mt-2 divide-y divide-border rounded-xl border border-border" aria-label="Platform rules">
            {PLATFORM_RULES.map((rule) => (
              <li key={rule} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span>{rule}</span>
                <span className="text-xs font-semibold text-emerald-600">On</span>
              </li>
            ))}
          </ul>
        </div>
        <TextField label="Recording disclosure" multiline maxLength={300}
          hint="What the agent says about the call being recorded." {...field('guardrails.recording_disclosure')} />
      </TabCard>
      <AdvancedCard paths={['guardrails.never_say']} errors={errors} testId="advanced-rules">
        <ListField label="Never say" addLabel="Add a phrase" maxLength={200} max={20} {...field('guardrails.never_say')}
          values={field('guardrails.never_say').value || []} />
      </AdvancedCard>
    </div>
  );
}

// ── Review & test ──

/** A version's summary (the read-only "View version" dialog). */
export function VersionSummary({ agentType, payload, context, versionNumber, refreshKey }) {
  const state = useCallPreview(() => previewAgentInstance(agentType, { version_n: versionNumber }),
    `${agentType}:${versionNumber}:${refreshKey}`, { enabled: versionNumber != null });
  return (
    <div className="space-y-4">
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">Company</dt><dd>{context.business?.company_name || '—'}</dd>
        <dt className="text-muted-foreground">Persona</dt>
        <dd>{payload?.persona?.name || '—'}{payload?.persona?.gender ? ` (${payload.persona.gender})` : ''}</dd>
        <dt className="text-muted-foreground">Languages</dt>
        <dd>{languageNames([payload?.languages?.primary, ...(payload?.languages?.supported || [])].filter((v, i, a) => v && a.indexOf(v) === i), context.languages) || '—'}</dd>
        <dt className="text-muted-foreground">Tone</dt><dd>{payload?.tone || '—'}</dd>
        {agentType === OUTBOUND && (
          <>
            <dt className="text-muted-foreground">Qualification</dt>
            <dd>{(payload?.qualification_questions || []).filter(Boolean).length} questions</dd>
            <dt className="text-muted-foreground">Calling window</dt>
            <dd>{payload?.calling?.window ? `${payload.calling.window.days.join(', ')} ${payload.calling.window.start_time}–${payload.calling.window.end_time}` : 'Outer bound only'}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Calendar booking</dt><dd>{payload?.calendar?.booking_enabled ? 'On' : 'Off'}</dd>
      </dl>
      {versionNumber != null && <CallPreviewView {...state} title={agentType === OUTBOUND ? 'Opening line' : 'New-caller greeting'} />}
    </div>
  );
}

/** The old name of the version summary (kept for callers outside this file). */
export const ReviewStep = VersionSummary;

/**
 * Review & test: each other tab, ready or what it still needs (with a link to it), the test call, and Publish
 * (disabled while anything required is missing).
 */
export function ReviewTestStep({ agentType, steps, problems, onOpenTab, editing, onPublish, publishing, context }) {
  const others = steps.filter((s) => s.id !== 'review');
  const blocked = Object.values(problems).some((list) => list.length);
  const inboundNumber = context.numbers?.find((n) => n.inbound_mode === 'shared' && n.phone_number)?.phone_number;
  return (
    <TabCard title="Review & test" subtitle="Check every tab, test, then publish.">
      <ul className="divide-y divide-border rounded-xl border border-border" data-testid="review-checklist">
        {others.map((tab) => {
          const missing = problems[tab.id] || [];
          return (
            <li key={tab.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm" data-testid={`review-${tab.id}`}>
              <span className="flex items-start gap-2">
                {missing.length ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
                  : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />}
                <span>
                  <span className="font-medium">{tab.label}</span>
                  <span className="block text-muted-foreground">{missing.length ? missing.join(' · ') : 'Ready'}</span>
                </span>
              </span>
              <button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={() => onOpenTab(tab.id)}>
                Open {tab.label} →
              </button>
            </li>
          );
        })}
      </ul>
      {(problems.review || []).length > 0 && (
        <ul className="list-disc pl-5 text-sm text-amber-700" data-testid="publish-problems">
          {problems.review.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div data-testid="test-call">
          {agentType === OUTBOUND ? (
            <Link to={workspacePath(agentType, 'single-call')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-semibold text-primary hover:bg-muted">
              <PhoneCall className="h-4 w-4" aria-hidden="true" /> Test the live version (Single call)
            </Link>
          ) : inboundNumber ? (
            <a href={`tel:${inboundNumber}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-semibold text-primary hover:bg-muted">
              <PhoneCall className="h-4 w-4" aria-hidden="true" /> Call your agent
            </a>
          ) : <p className="text-sm text-muted-foreground">Connect a number to call your agent.</p>}
          {editing && <p className="mt-1 text-xs text-muted-foreground">Publish first to test your changes.</p>}
        </div>
        {editing && (
          <OpsButton variant="primary" busy={publishing} disabled={blocked} onClick={onPublish}
            title={blocked ? 'Fix what is missing first' : undefined}>
            Publish
          </OpsButton>
        )}
      </div>
    </TabCard>
  );
}

export const STEP_PANELS = {
  business: BusinessStep, identity: IdentityStep, campaign_defaults: CampaignDefaultsStep, inbound: InboundStep,
  actions: ActionsStep, rules: RulesStep, review: ReviewTestStep,
};
