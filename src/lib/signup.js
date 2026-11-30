/**
 * Self-service company sign-up: the details a new company gives, how they travel with the Supabase identity, and
 * what each answer from `POST /api/auth/self-service/complete` means for the person signing up.
 */

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
export const MAX_NAME_LENGTH = 255;

// ── The company's details, kept on the Supabase identity as user_metadata ──

/** What sign-up stores on the identity, so the confirmation link can finish sign-up on any device. */
export const signupMetadata = ({ adminName, organizationName, timezone }, requestId = newRequestId()) => ({
  full_name: adminName.trim(),
  organization_name: organizationName.trim(),
  default_timezone: timezone,
  signup_request_id: requestId,
});

/** The details back from user_metadata (anything missing comes back empty, to be asked for). */
export const detailsFromMetadata = (metadata) => ({
  adminName: typeof metadata?.full_name === 'string' ? metadata.full_name : '',
  organizationName: typeof metadata?.organization_name === 'string' ? metadata.organization_name : '',
  timezone: typeof metadata?.default_timezone === 'string' && metadata.default_timezone
    ? metadata.default_timezone : (browserTimeZone() || DEFAULT_TIMEZONE),
  requestId: isUuid(metadata?.signup_request_id) ? metadata.signup_request_id : null,
});

export const detailsComplete = (details) => Boolean(details?.adminName?.trim() && details?.organizationName?.trim()
  && details?.timezone);

/** The request body for `POST /api/auth/self-service/complete`. */
export const completionPayload = (supabaseAccessToken, details) => ({
  supabase_access_token: supabaseAccessToken,
  organization_name: details.organizationName.trim(),
  admin_name: details.adminName.trim(),
  default_timezone: details.timezone,
  // The backend binds one account per verified identity; the key is kept for API compatibility.
  idempotency_key: details.requestId || newRequestId(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (value) => typeof value === 'string' && UUID.test(value);

export function newRequestId() {
  const cryptoApi = typeof window !== 'undefined' ? window.crypto : undefined;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ── Form checks ──

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const validEmail = (email) => EMAIL.test(email.trim());

/** The platform's password policy (the same one the backend applies to its own passwords). */
export const PASSWORD_RULES = [
  { id: 'length', label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { id: 'lower', label: 'A lowercase letter', test: (p) => /[a-z]/.test(p) },
  { id: 'upper', label: 'An uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { id: 'digit', label: 'A number', test: (p) => /\d/.test(p) },
  { id: 'symbol', label: 'A special character', test: (p) => /[^A-Za-z0-9\s]/.test(p) },
];
export const passwordMeetsPolicy = (password) => PASSWORD_RULES.every((rule) => rule.test(password));

/** The company-details fields' problems, keyed by field (empty when all is well). */
export function detailsErrors({ adminName, organizationName, timezone }) {
  const errors = {};
  if (!adminName.trim()) errors.adminName = 'Enter your name.';
  else if (adminName.trim().length > MAX_NAME_LENGTH) errors.adminName = 'Use at most 255 characters.';
  if (!organizationName.trim()) errors.organizationName = 'Enter your company name.';
  else if (organizationName.trim().length > MAX_NAME_LENGTH) errors.organizationName = 'Use at most 255 characters.';
  if (!timezone) errors.timezone = 'Choose a time zone.';
  return errors;
}

// ── Time zones (the same canonical IANA names the backend accepts, the common ones first) ──

export const COMMON_TIMEZONES = [
  ['Asia/Kolkata', 'India Standard Time'],
  ['Asia/Dubai', 'Gulf Standard Time'],
  ['Europe/London', 'UK Time'],
  ['America/New_York', 'Eastern Time'],
  ['America/Chicago', 'Central Time'],
  ['America/Denver', 'Mountain Time'],
  ['America/Los_Angeles', 'Pacific Time'],
  ['Australia/Sydney', 'Australian Eastern Time'],
  ['UTC', 'Coordinated Universal Time'],
];
const REGIONS = new Set(['Africa', 'America', 'Antarctica', 'Arctic', 'Asia', 'Atlantic', 'Australia', 'Europe',
  'Indian', 'Pacific']);
// Old names some browsers still report; the backend accepts both, these read better and match the common list.
const RENAMED = { 'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon' };

const canonical = (zone) => RENAMED[zone] || zone;

export function browserTimeZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone ? canonical(zone) : null;
  } catch {
    return null;
  }
}

function offsetMinutes(zone, now) {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(now).find((p) => p.type === 'timeZoneName')?.value;
    const match = /GMT([+-−])(\d{2}):?(\d{2})?/.exec(part || '');
    if (!match) return 0;
    const minutes = Number(match[2]) * 60 + Number(match[3] || 0);
    return match[1] === '+' ? minutes : -minutes;
  } catch {
    return 0;
  }
}

const offsetText = (minutes) => {
  const sign = minutes >= 0 ? '+' : '−';
  const abs = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
};

/**
 * `[{ label, options: [{ id, label }] }]`: the common zones, then every zone by offset. `include` is added if the
 * browser doesn't list it (an older name kept on the identity, say), so the current choice is always selectable.
 */
export function timeZoneGroups(now = new Date(), include = null) {
  let all = [];
  try {
    all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  } catch { /* an older browser: the common list only */ }
  const commonIds = new Set(COMMON_TIMEZONES.map(([id]) => id));
  const ids = new Set(all.map(canonical).filter((id) => id === 'UTC' || (id.includes('/') && REGIONS.has(id.split('/')[0]))));
  [browserTimeZone(), include].forEach((id) => { if (id) ids.add(id); });
  const option = (id, friendly) => {
    const minutes = offsetMinutes(id, now);
    return { id, minutes, label: `(${offsetText(minutes)}) ${friendly ? `${friendly} – ${id}` : id.replace(/_/g, ' ')}` };
  };
  const rest = [...ids].filter((id) => !commonIds.has(id)).map((id) => option(id))
    .sort((a, b) => a.minutes - b.minutes || a.id.localeCompare(b.id));
  return [
    { label: 'Common', options: COMMON_TIMEZONES.map(([id, friendly]) => option(id, friendly)) },
    ...(rest.length ? [{ label: 'All time zones', options: rest }] : []),
  ];
}

// ── What the backend's answer means ──

const detailOf = (error) => error?.response?.data?.detail;

/** The backend's machine-readable code (`{"detail": {"code": ...}}`), if any. */
export const apiErrorCode = (error) => {
  const detail = detailOf(error);
  return detail && typeof detail === 'object' && !Array.isArray(detail) ? detail.code || null : null;
};

const FIELD_FOR = { organization_name: 'organizationName', admin_name: 'adminName', default_timezone: 'timezone' };

/**
 * What to do after `/self-service/complete` (or `/supabase/exchange`) failed:
 *  - `details`: show the company form again, with `field` (or a general `message`) marked;
 *  - `signin`: the confirmation session is gone, sign in to Supabase again to continue;
 *  - `existing`: the email already belongs to an account (sign in instead);
 *  - `unverified`: the email isn't confirmed yet;
 *  - `blocked`: the account or its organisation is not active;
 *  - `closed`: sign-up is switched off;
 *  - `retry`: something temporary (provider down, throttled, offline).
 */
export function completionOutcome(error) {
  const status = error?.response?.status;
  const detail = detailOf(error);
  switch (apiErrorCode(error)) {
    case 'ORGANIZATION_NAME_UNAVAILABLE':
      return { kind: 'details', field: 'organizationName',
        message: 'A company with this name is already on NVIP. Add something to tell yours apart, like a city or division.' };
    case 'IDENTITY_LINK_REQUIRED':
      return { kind: 'existing', message: 'This email already belongs to an NVIP account. Sign in with that account instead, or sign up with a different email.' };
    case 'EMAIL_NOT_VERIFIED':
      return { kind: 'unverified', message: 'Your email address isn\'t confirmed yet. Open the link in the email we sent you.' };
    case 'SUPABASE_SESSION_INVALID':
      return { kind: 'signin', message: 'Your confirmation session has expired. Sign in with the password you chose to finish setting up.' };
    case 'IDENTITY_OR_ACCOUNT_UNAVAILABLE':
      return { kind: 'blocked', message: 'This account or its organisation isn\'t active. Contact NVIP support to restore access.' };
    case 'SELF_SERVICE_UNAVAILABLE':
      return { kind: 'closed', message: 'Self-service sign-up is closed right now.' };
    case 'ONBOARDING_REQUIRED':
      return { kind: 'details', field: null, message: null };
    case 'IDENTITY_PROVIDER_UNAVAILABLE':
      return { kind: 'retry', message: 'Our sign-in provider isn\'t responding. Try again in a moment.' };
    default:
  }
  if (status === 429) return { kind: 'retry', message: 'Too many attempts. Wait a few minutes, then try again.' };
  if (status === 400 && typeof detail === 'string') {
    return /timezone/i.test(detail)
      ? { kind: 'details', field: 'timezone', message: 'Choose a time zone from the list.' }
      : { kind: 'details', field: null, message: detail };
  }
  if (status === 422 && Array.isArray(detail)) {
    const field = detail.map((d) => FIELD_FOR[d?.loc?.[d.loc.length - 1]]).find(Boolean) || null;
    return { kind: 'details', field, message: field ? 'Check this field.' : 'Check your details and try again.' };
  }
  if (!error?.response) return { kind: 'retry', message: "We couldn't reach NVIP. Check your connection and try again." };
  return { kind: 'retry', message: 'Something went wrong while creating your workspace. Try again.' };
}

/** A message for a sign-in failure; the backend sends plain text or `{code}`. */
export function signInErrorMessage(error) {
  if (error?.response?.status === 429) return 'Too many sign-in attempts. Wait a few minutes, then try again.';
  if (apiErrorCode(error) === 'IDENTITY_PROVIDER_UNAVAILABLE') return "Sign-in isn't available right now. Try again in a moment.";
  const detail = detailOf(error);
  if (typeof detail === 'string' && detail) return detail;
  if (!error?.response) return "We couldn't reach NVIP. Check your connection and try again.";
  return 'Login failed. Please try again.';
}

// ── A sign-up waiting for its confirmation (this tab only), so a reload keeps the "check your inbox" screen ──

const PENDING_KEY = 'nvip_pending_signup';

export function readPendingSignup() {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
    return value && typeof value.email === 'string' ? value : null;
  } catch {
    return null;
  }
}
export function savePendingSignup(value) {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
export function clearPendingSignup() {
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* storage unavailable */ }
}
