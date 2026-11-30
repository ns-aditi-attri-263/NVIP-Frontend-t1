/**
 * The Real Estate agent's words and rules on the frontend (backend: app/agents/real_estate).
 *
 * A call's states and outcomes read as Hiring's (the backend keeps them the same way), so those are shared from
 * lib/hiring, plus the two a bulk call can have (queued, not started). The backend enforces every rule; this only says
 * how its values read and what the form checks.
 */
import {
  CALL_STATUS as HIRING_CALL_STATUS, callOutcome, isForbidden, isNotFound, newKey, statusOf,
} from '@/lib/hiring';

export { callOutcome, isForbidden, isNotFound, newKey, statusOf };

export const CALL_STATUS = Object.freeze({
  queued: { label: 'Queued', tone: 'info' },
  ...HIRING_CALL_STATUS,
  not_started: { label: 'Not started', tone: 'bad' },
});
const ACTIVE_CALL_STATUSES = ['queued', 'dialing', 'in_progress', 'unknown_dispatch'];
export const isCallActive = (call) => ACTIVE_CALL_STATUSES.includes(call.status);

// The agent's catalog key (backend MANIFEST.key). An agent key, not the real estate vertical preset.
export const REAL_ESTATE_AGENT_KEY = 'real_estate';
export const REAL_ESTATE_PATH = '/real_estate_agent';
export const NEW_CALL_PATH = `${REAL_ESTATE_PATH}/new`;
export const CALLS_PATH = `${REAL_ESTATE_PATH}/calls`;
export const KNOWLEDGE_BASE_PATH = `${REAL_ESTATE_PATH}/knowledge-base`;
export const BULK_PATH = `${REAL_ESTATE_PATH}/bulk`;
export const callPath = (id) => `${CALLS_PATH}/${id}`;
export const batchPath = (id) => `${BULK_PATH}/${id}`;

export const NOT_AVAILABLE = 'Real Estate is not available to your organisation';

// The backend's limit (app/agents/real_estate/models.py MAX_KNOWLEDGE_BASE_CHARS).
export const MAX_KNOWLEDGE_BASE_CHARS = 20000;
// Files read into the knowledge base as text in the browser.
export const KNOWLEDGE_BASE_FILE_TYPES = '.txt,.md,.csv,.json,text/plain,text/markdown,text/csv,application/json';

// Files a bulk upload accepts (backend bulk.FILE_TYPES), and its size limit (bulk.MAX_FILE_BYTES).
export const BULK_FILE_TYPES = '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';
export const MAX_BULK_FILE_BYTES = 1024 * 1024;

// A batch lead's latest call (backend bulk.lead_state).
export const LEAD_STATE = Object.freeze({
  running: { label: 'Calling', tone: 'info' },
  answered: { label: 'Answered', tone: 'good' },
  not_answered: { label: 'Not answered', tone: 'warn' },
});
// A preview row (backend bulk.Checked.state).
export const ROW_STATE = Object.freeze({
  call: { label: 'Will call', tone: 'good' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  problem: { label: 'Cannot call', tone: 'bad' },
});

// Lead score temperatures as the backend names them (app/agents/real_estate/scoring.py). A score's label always
// comes from the API; this list only fills the filter.
export const LEAD_TEMPERATURES = Object.freeze(['HOT', 'WARM', 'COLD']);
export const NOT_SCORED = 'not_scored';

/**
 * An upload's leads to show: only those with the chosen temperature (or with no score yet, NOT_SCORED) and, when
 * asked, the highest score first (leads with no score last). Otherwise the backend's order, first called first.
 */
export function leadsShown(leads, temperature, byScore) {
  const kept = !temperature ? leads : leads.filter(({ call }) => (
    temperature === NOT_SCORED ? !call.lead_score : call.lead_score?.temperature === temperature));
  if (!byScore) return kept;
  return [...kept].sort((a, b) => (b.call.lead_score?.score ?? -1) - (a.call.lead_score?.score ?? -1));
}

export const PAGE_SIZE = 50;
export const MAX_ROWS = 200;
export const LIVE_REFRESH_MS = 5000;
export const IDLE_REFRESH_MS = 30000;

const NOT_SET_UP = 'Real Estate calls are not set up yet. Ask your platform administrator.';
const UNCONFIRMED = 'The call was sent but is not confirmed yet. It is being checked and is never dialled again on its own.';

// A call's failure_code, as words. Codes only: the backend never sends the provider's own message.
const CALL_FAILURE = Object.freeze({
  provider_rejected: 'The phone provider refused the call.',
  provider_unreachable: 'The phone provider could not be reached.',
  no_call_id: 'The phone provider did not confirm the call.',
  not_configured: NOT_SET_UP,
  call_context_unavailable: NOT_SET_UP,
  not_found_at_provider: 'The phone provider has no record of this call, so it was not placed.',
  recovery_gave_up: 'The phone provider never reported how this call ended.',
  timeout: UNCONFIRMED,
  provider_error: UNCONFIRMED,
  unexpected: UNCONFIRMED,
  call_id_conflict: UNCONFIRMED,
  // A bulk call (backend bulk.py, calls.dial_queued).
  not_started: 'The call was never dialled. Call the lead again.',
  calls_not_set_up: NOT_SET_UP,
  platform_paused: 'Calling was paused for everyone before this call was dialled.',
  tenant_paused: 'Calling was paused for your organisation before this call was dialled.',
  feature_disabled: 'Calling was switched off for your organisation before this call was dialled.',
  monthly_call_limit: 'Your organisation had used its calls for this month before this call was dialled.',
});

// What to do after "Call now" is refused (POST /calls, detail.code). The message is the backend's.
const REFUSAL_HINT = Object.freeze({
  invalid_phone: 'Check the number. Without a country code, your organisation\'s region is used.',
  call_in_progress: 'Wait for that call to end: the Calls tab updates on its own.',
  calls_not_set_up: 'Ask your platform administrator to finish setting up Real Estate calls.',
  not_configured: 'Ask your platform administrator to finish setting up Real Estate calls.',
  call_context_unavailable: 'Ask your platform administrator to finish setting up Real Estate calls.',
  knowledge_base_too_long: `Shorten the knowledge base to ${MAX_KNOWLEDGE_BASE_CHARS.toLocaleString()} characters.`,
  // The organisation-wide rules every agent call follows (backend app/features/calls/agent_rules.py).
  platform_paused: 'Calling is paused for everyone. Try again when the platform administrator resumes it.',
  tenant_paused: 'Calling is paused for your organisation. An administrator can resume it.',
  feature_disabled: 'Ask your platform administrator to switch calling on for your organisation.',
  concurrent_call_limit: 'Wait for a call to end, then try again.',
  monthly_call_limit: 'Your organisation has used its calls for this month. Ask your platform administrator.',
  outside_calling_hours: 'Try again when your calling hours open.',
  do_not_call: 'This person asked not to be called. Remove the number from the do-not-call list only if they agree.',
  // Bulk calls (backend app/agents/real_estate/bulk.py).
  file_type: 'Use the template, saved as Excel (.xlsx) or CSV.',
  file_unreadable: 'Open the file, save it again as Excel (.xlsx) or CSV UTF-8, and upload it again.',
  file_too_large: 'Split the leads into smaller files.',
  missing_columns: 'Download the template and keep its column names.',
  no_rows: 'Add at least one lead under the column names.',
  too_many_rows: 'Split the leads into smaller files.',
  not_enough_call_slots: 'Call fewer leads now, or wait for running calls to end.',
  rows_not_callable: 'Upload the file again to see which leads cannot be called now.',
  not_callable_again: 'Only a call that was not answered can be placed again.',
  nothing_to_call_again: 'Every lead in this batch was answered or is still being called.',
  not_in_batch: 'Use New call to call this lead again.',
});

/** Why the call was not placed, is unconfirmed, or never ended properly; null when nothing went wrong. */
export function callProblem(call) {
  if (!call.failure_code) return null;
  return CALL_FAILURE[call.failure_code]
    || (call.status === 'unknown_dispatch' ? UNCONFIRMED : 'The call could not be placed.');
}

/** The form's problem before sending, or null. The backend checks the same and the phone number. */
export function formProblem(form) {
  if (!form.lead_name.trim()) return "Enter the lead's name.";
  if (!form.phone_number.trim()) return 'Enter a phone number.';
  return null;
}

/** The knowledge base's problem before saving, or null. The backend checks the same. */
export function knowledgeBaseProblem(text) {
  if (text.length > MAX_KNOWLEDGE_BASE_CHARS) {
    return `The knowledge base can be at most ${MAX_KNOWLEDGE_BASE_CHARS.toLocaleString()} characters.`;
  }
  return null;
}

/** A refused or failed call: `{ message, hint }`, from the backend's code and message. */
export function callRefusal(error) {
  const detail = error?.response?.data?.detail;
  const code = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail.code : null;
  let message = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail.message : detail;
  if (Array.isArray(detail)) message = 'Check the name and phone number.';
  return { message: message || CALL_FAILURE[code] || 'The call could not be placed.', hint: REFUSAL_HINT[code] || null };
}

/** The toast after "Call now" got an answer: 201 placed, 200 that submit's call again, 202 unconfirmed. */
export function callStarted(status, name) {
  if (status === 202) return { kind: 'warning', text: UNCONFIRMED };
  if (status === 200) return { kind: 'info', text: 'That call was already placed.' };
  return { kind: 'success', text: `Calling ${name}` };
}

export const refreshInterval = (call) => (call && isCallActive(call) ? LIVE_REFRESH_MS : IDLE_REFRESH_MS);
