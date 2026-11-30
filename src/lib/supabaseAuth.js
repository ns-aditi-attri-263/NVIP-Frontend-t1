import axios from 'axios';

/**
 * Company sign-up through Supabase Auth: the backend's self-service flow (NVIP-Backend README, "Supabase
 * registration").
 *
 * The browser calls the Auth REST API directly, with the project's publishable key, for four things only: creating
 * the identity, resending its confirmation email, a password grant (to finish an interrupted sign-up) and verifying
 * a token-hash link. Each Supabase access token is handed straight to the backend and swapped for an application
 * session. No Supabase session is stored in the browser, so signing out of the app leaves nothing behind.
 *
 * This is a separate Axios instance on purpose: the app client's interceptors attach the application bearer token,
 * and that token must never be sent to a third party.
 */

const trimmed = (value) => (value || '').trim().replace(/\/+$/, '');

// Read when called (not at import) so tests can set them; the build inlines REACT_APP_* either way.
const settings = () => ({
  url: trimmed(process.env.REACT_APP_SUPABASE_URL),
  key: (process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY || '').trim(),
});

/** False when this build has no Supabase project: sign-up then stays closed whatever the backend says. */
export const supabaseConfigured = () => {
  const { url, key } = settings();
  return Boolean(url && key);
};

/** Where Supabase sends the person after they click the confirmation link (add it to the project's redirect URLs). */
export const confirmationRedirectUrl = () => `${window.location.origin}/auth/callback`;

export class SupabaseAuthError extends Error {
  constructor(code, message, status) {
    super(message || code);
    this.name = 'SupabaseAuthError';
    this.code = code;
    this.status = status;
  }
}

const toAuthError = (error) => {
  if (error instanceof SupabaseAuthError) return error;
  const response = error?.response;
  if (!response) return new SupabaseAuthError('network', error?.message);
  const data = response.data && typeof response.data === 'object' ? response.data : {};
  const code = data.error_code || (response.status === 429 ? 'over_request_rate_limit' : data.error) || 'unknown';
  return new SupabaseAuthError(code, data.msg || data.message || data.error_description, response.status);
};

async function call(method, path, { body, params, headers } = {}) {
  const { url, key } = settings();
  if (!url || !key) throw new SupabaseAuthError('not_configured', 'Supabase is not configured for this build.');
  try {
    const response = await axios.request({
      method, url: `${url}/auth/v1${path}`, data: body, params, timeout: 15000,
      headers: { apikey: key, 'Content-Type': 'application/json', ...headers },
    });
    return response.data;
  } catch (error) {
    throw toAuthError(error);
  }
}

/**
 * Create the Supabase identity; `metadata` is kept on it as `user_metadata`, so the company details travel with the
 * confirmation link and sign-up can finish on any device.
 *
 * → `{ accessToken }` when the project confirms emails automatically (sign-up can finish now), otherwise
 *   `{ accessToken: null }` and a confirmation email is on its way. `alreadyRegistered` is true when the address
 *   already has a confirmed identity: Supabase then answers with a stand-in user without identities and sends nothing.
 */
export async function signUp({ email, password, metadata }) {
  const data = await call('post', '/signup', {
    body: { email, password, data: metadata },
    params: { redirect_to: confirmationRedirectUrl() },
  });
  const accessToken = data?.access_token || null;
  const user = data?.user || data;
  const alreadyRegistered = !accessToken && Array.isArray(user?.identities) && user.identities.length === 0;
  return { accessToken, alreadyRegistered };
}

/** Send the confirmation email again. */
export async function resendConfirmation(email) {
  await call('post', '/resend', { body: { type: 'signup', email }, params: { redirect_to: confirmationRedirectUrl() } });
}

/** A confirmed identity's email and password → a Supabase access token. */
export async function signInWithPassword(email, password) {
  const data = await call('post', '/token', { body: { email, password }, params: { grant_type: 'password' } });
  if (!data?.access_token) throw new SupabaseAuthError('unknown', 'No session was returned.');
  return data.access_token;
}

/** A token-hash confirmation link (custom email templates) → a Supabase access token. */
export async function verifyTokenHash(tokenHash, type = 'signup') {
  const data = await call('post', '/verify', { body: { token_hash: tokenHash, type } });
  if (!data?.access_token) throw new SupabaseAuthError('unknown', 'No session was returned.');
  return data.access_token;
}

/**
 * The code from the confirmation email (projects whose template sends `{{ .Token }}` instead of a link)
 * → a Supabase access token. A wrong or expired code is `otp_expired`.
 */
export async function verifyEmailCode(email, code) {
  const data = await call('post', '/verify', { body: { type: 'signup', email, token: code } });
  if (!data?.access_token) throw new SupabaseAuthError('unknown', 'No session was returned.');
  return data.access_token;
}

/** The identity behind an access token: `{ id, email, user_metadata, ... }`. */
export async function getUser(accessToken) {
  return call('get', '/user', { headers: { Authorization: `Bearer ${accessToken}` } });
}

/**
 * What Supabase put on the confirmation redirect, read from a router location:
 * `{ accessToken }` (the default link: a session in the URL fragment), `{ tokenHash, type }` (a custom template)
 * or `{ error }` (an expired or used link). `null` when the URL carries none of these.
 */
export function readAuthRedirect({ hash = '', search = '' } = {}) {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const query = new URLSearchParams(search);
  const get = (name) => fragment.get(name) || query.get(name);
  if (get('error') || get('error_code')) {
    const code = get('error_code') || get('error');
    return { error: new SupabaseAuthError(code, get('error_description') || undefined) };
  }
  if (fragment.get('access_token')) return { accessToken: fragment.get('access_token') };
  if (query.get('token_hash')) return { tokenHash: query.get('token_hash'), type: query.get('type') || 'signup' };
  return null;
}

// A token handed from one page to the next (sign-in → finishing sign-up) without putting it in the URL, history
// state or storage. Read without clearing (React may run an initializer twice); cleared once it has been used.
let heldToken = null;
export const holdAccessToken = (token) => { heldToken = token; };
export const heldAccessToken = () => heldToken;
export const releaseAccessToken = () => { heldToken = null; };

const MESSAGES = {
  network: "We couldn't reach the sign-up service. Check your connection and try again.",
  not_configured: "Sign-up isn't available on this site yet.",
  over_email_send_rate_limit: 'Too many emails were sent to this address. Wait a minute, then try again.',
  over_request_rate_limit: 'Too many attempts. Wait a few minutes, then try again.',
  email_address_invalid: 'Enter a valid email address.',
  user_already_exists: 'An account with this email already exists.',
  email_exists: 'An account with this email already exists.',
  signup_disabled: "Sign-up isn't open right now.",
  email_provider_disabled: "Sign-up isn't open right now.",
  invalid_credentials: "That email and password don't match.",
  email_not_confirmed: 'Confirm your email first: open the link we sent you.',
  otp_expired: 'This confirmation link has expired or was already used.',
  access_denied: 'This confirmation link has expired or was already used.',
};

/** A sentence to show for a Supabase error. A weak password keeps Supabase's own explanation (the project's rule). */
export function describeSupabaseError(error, fallback = 'Something went wrong. Please try again.') {
  const code = error?.code;
  if (code === 'weak_password') return error.message || 'Choose a stronger password.';
  return MESSAGES[code] || fallback;
}
