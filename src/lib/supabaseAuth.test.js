import axios from 'axios';
import {
  SupabaseAuthError, describeSupabaseError, getUser, readAuthRedirect, resendConfirmation, signInWithPassword, signUp, verifyEmailCode,
  supabaseConfigured,
} from './supabaseAuth';

jest.mock('axios', () => ({ request: jest.fn() }));

const ENV = { ...process.env };
beforeEach(() => {
  process.env.REACT_APP_SUPABASE_URL = 'https://project.supabase.co/';
  process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  axios.request.mockReset();
});
afterAll(() => { process.env = ENV; });

const lastRequest = () => axios.request.mock.calls.at(-1)[0];

it('is not configured without both the project URL and its key', () => {
  expect(supabaseConfigured()).toBe(true);
  process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY = '';
  expect(supabaseConfigured()).toBe(false);
  return expect(signUp({ email: 'a@b.co', password: 'x' })).rejects.toMatchObject({ code: 'not_configured' });
});

describe('signUp', () => {
  it('sends the details as metadata and asks Supabase to link back to /auth/callback', async () => {
    axios.request.mockResolvedValue({ data: { id: 'u1', identities: [{ id: 'i1' }] } });
    const result = await signUp({ email: 'owner@acme.co', password: 'Secret-123', metadata: { organization_name: 'Acme' } });
    expect(result).toEqual({ accessToken: null, alreadyRegistered: false });
    expect(lastRequest()).toMatchObject({
      method: 'post',
      url: 'https://project.supabase.co/auth/v1/signup',
      data: { email: 'owner@acme.co', password: 'Secret-123', data: { organization_name: 'Acme' } },
      params: { redirect_to: `${window.location.origin}/auth/callback` },
      headers: { apikey: 'sb_publishable_test' },
    });
    // Only the publishable key: no bearer token goes to Supabase on sign-up.
    expect(lastRequest().headers.Authorization).toBeUndefined();
  });

  it('returns the session when the project confirms emails automatically', async () => {
    axios.request.mockResolvedValue({ data: { access_token: 'sb-token', user: { id: 'u1' } } });
    expect(await signUp({ email: 'a@b.co', password: 'x' })).toEqual({ accessToken: 'sb-token', alreadyRegistered: false });
  });

  it('recognises an address that is already registered (a stand-in user without identities)', async () => {
    axios.request.mockResolvedValue({ data: { id: 'fake', identities: [] } });
    expect((await signUp({ email: 'a@b.co', password: 'x' })).alreadyRegistered).toBe(true);
  });

  it('turns Supabase errors into codes with readable messages', async () => {
    axios.request.mockRejectedValue({ response: { status: 422, data: { error_code: 'weak_password', msg: 'Password is too weak.' } } });
    const error = await signUp({ email: 'a@b.co', password: 'x' }).catch((e) => e);
    expect(error).toBeInstanceOf(SupabaseAuthError);
    expect(error).toMatchObject({ code: 'weak_password', status: 422 });
    expect(describeSupabaseError(error)).toBe('Password is too weak.');

    axios.request.mockRejectedValue({ response: { status: 429, data: {} } });
    expect(describeSupabaseError(await signUp({ email: 'a@b.co', password: 'x' }).catch((e) => e)))
      .toMatch(/too many attempts/i);

    axios.request.mockRejectedValue(new Error('Network Error'));
    expect(describeSupabaseError(await signUp({ email: 'a@b.co', password: 'x' }).catch((e) => e)))
      .toMatch(/couldn't reach/i);
  });
});

it('resends the sign-up confirmation to the same callback', async () => {
  axios.request.mockResolvedValue({ data: {} });
  await resendConfirmation('a@b.co');
  expect(lastRequest()).toMatchObject({
    url: 'https://project.supabase.co/auth/v1/resend',
    data: { type: 'signup', email: 'a@b.co' },
    params: { redirect_to: `${window.location.origin}/auth/callback` },
  });
});

it('signs in with a password grant and reads the identity with its token', async () => {
  axios.request.mockResolvedValueOnce({ data: { access_token: 'sb-token' } });
  expect(await signInWithPassword('a@b.co', 'pw')).toBe('sb-token');
  expect(lastRequest()).toMatchObject({ url: 'https://project.supabase.co/auth/v1/token', params: { grant_type: 'password' } });

  axios.request.mockResolvedValueOnce({ data: { email: 'a@b.co', user_metadata: {} } });
  await getUser('sb-token');
  expect(lastRequest()).toMatchObject({ method: 'get', headers: { Authorization: 'Bearer sb-token' } });
});

describe('readAuthRedirect', () => {
  it('reads a session from the fragment', () => {
    expect(readAuthRedirect({ hash: '#access_token=abc&refresh_token=r&type=signup' })).toEqual({ accessToken: 'abc' });
  });
  it('reads a token-hash link', () => {
    expect(readAuthRedirect({ search: '?token_hash=th&type=email' })).toEqual({ tokenHash: 'th', type: 'email' });
  });
  it('reads an expired link from the fragment or the query', () => {
    const fromHash = readAuthRedirect({ hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid' });
    expect(fromHash.error).toMatchObject({ code: 'otp_expired' });
    expect(readAuthRedirect({ search: '?error=access_denied' }).error).toMatchObject({ code: 'access_denied' });
    expect(describeSupabaseError(fromHash.error)).toMatch(/expired or was already used/);
  });
  it('is null for a plain visit', () => {
    expect(readAuthRedirect({ hash: '', search: '' })).toBeNull();
  });
});

it('verifies an emailed sign-up code', async () => {
  axios.request.mockResolvedValue({ data: { access_token: 'sb-token' } });
  expect(await verifyEmailCode('a@b.co', '123456')).toBe('sb-token');
  expect(lastRequest()).toMatchObject({ url: 'https://project.supabase.co/auth/v1/verify',
    data: { type: 'signup', email: 'a@b.co', token: '123456' } });
});
