import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route } from 'react-router-dom';
import { renderWithAuth } from '@/test/renderWithAuth';
import * as supabase from '@/lib/supabaseAuth';
import SignupCallbackPage from './SignupCallback';

jest.mock('@/components/marketing/HeroWave3D', () => () => null);
jest.mock('@/components/shared/ThemeToggle', () => () => null);
jest.mock('@/lib/supabaseAuth', () => ({
  ...jest.requireActual('@/lib/supabaseAuth'),
  getUser: jest.fn(),
  signInWithPassword: jest.fn(),
  verifyTokenHash: jest.fn(),
  resendConfirmation: jest.fn(),
}));

const METADATA = { full_name: 'Jane Doe', organization_name: 'Acme Realty', default_timezone: 'Europe/London',
  signup_request_id: '0b6d3a8e-6a8f-4c39-9a51-6d2f6d1c2e10' };
const SESSION = { user: { id: 7, name: 'Jane Doe', role: 'tenant_admin' } };
const routes = [<Route key="home" path="/agents" element={<div>tenant-home</div>} />];
const conflict = (status, code) => ({ response: { status, data: { detail: { code } } } });

const open = (path, auth) => renderWithAuth(<SignupCallbackPage />, { path, routes, auth });

beforeEach(() => {
  supabase.releaseAccessToken();
  sessionStorage.clear();
  supabase.getUser.mockResolvedValue({ email: 'jane@acme.co', user_metadata: METADATA });
});

it('creates the workspace from the confirmation link and signs the admin in', async () => {
  const completeSignup = jest.fn().mockResolvedValue(SESSION);
  open('/auth/callback#access_token=sb-token&type=signup', { completeSignup });
  expect(await screen.findByText('tenant-home')).toBeInTheDocument();
  expect(supabase.getUser).toHaveBeenCalledWith('sb-token');
  expect(completeSignup).toHaveBeenCalledWith({
    supabase_access_token: 'sb-token', organization_name: 'Acme Realty', admin_name: 'Jane Doe',
    default_timezone: 'Europe/London', idempotency_key: METADATA.signup_request_id,
  });
});

it('verifies a token-hash link first', async () => {
  supabase.verifyTokenHash.mockResolvedValue('sb-token');
  const completeSignup = jest.fn().mockResolvedValue(SESSION);
  open('/auth/callback?token_hash=th&type=signup', { completeSignup });
  expect(await screen.findByText('tenant-home')).toBeInTheDocument();
  expect(supabase.verifyTokenHash).toHaveBeenCalledWith('th', 'signup');
});

it('asks for another company name when the one given is taken, then finishes', async () => {
  const completeSignup = jest.fn()
    .mockRejectedValueOnce(conflict(409, 'ORGANIZATION_NAME_UNAVAILABLE'))
    .mockResolvedValueOnce(SESSION);
  open('/auth/callback#access_token=sb-token', { completeSignup });

  const company = await screen.findByTestId('callback-company-input');
  expect(company).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByText(/already on NVIP/)).toBeInTheDocument();
  fireEvent.change(company, { target: { value: 'Acme Realty Pune' } });
  fireEvent.click(screen.getByTestId('callback-details-submit'));

  expect(await screen.findByText('tenant-home')).toBeInTheDocument();
  expect(completeSignup).toHaveBeenLastCalledWith(expect.objectContaining({ organization_name: 'Acme Realty Pune',
    supabase_access_token: 'sb-token' }));
});

it('asks for the company details when the identity has none', async () => {
  supabase.getUser.mockResolvedValue({ email: 'jane@acme.co', user_metadata: {} });
  const completeSignup = jest.fn();
  open('/auth/callback#access_token=sb-token', { completeSignup });
  expect(await screen.findByTestId('callback-details-form')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('callback-details-submit'));
  expect(await screen.findByText('Enter your company name.')).toBeInTheDocument();
  expect(completeSignup).not.toHaveBeenCalled();
});

it('offers a new link when the confirmation link has expired', async () => {
  open('/auth/callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  expect(await screen.findByTestId('callback-link-error')).toBeInTheDocument();
  expect(screen.getByText(/expired or was already used/)).toBeInTheDocument();
  expect(supabase.getUser).not.toHaveBeenCalled();
});

it('resumes with a sign-in when there is no session, then finishes', async () => {
  supabase.signInWithPassword.mockResolvedValue('sb-token-2');
  const completeSignup = jest.fn().mockResolvedValue(SESSION);
  open('/auth/callback', { completeSignup });
  expect(await screen.findByTestId('callback-signin-form')).toBeInTheDocument();
  fireEvent.change(screen.getByTestId('callback-email-input'), { target: { value: 'Jane@Acme.co' } });
  fireEvent.change(screen.getByTestId('callback-password-input'), { target: { value: 'Sup3r-secret' } });
  fireEvent.click(screen.getByTestId('callback-signin-submit'));
  expect(await screen.findByText('tenant-home')).toBeInTheDocument();
  expect(supabase.signInWithPassword).toHaveBeenCalledWith('jane@acme.co', 'Sup3r-secret');
  expect(completeSignup).toHaveBeenCalledWith(expect.objectContaining({ supabase_access_token: 'sb-token-2' }));
});

it('continues with a token handed over by the sign-in page', async () => {
  supabase.holdAccessToken('held-token');
  const completeSignup = jest.fn().mockResolvedValue(SESSION);
  open('/auth/callback', { completeSignup });
  expect(await screen.findByText('tenant-home')).toBeInTheDocument();
  expect(completeSignup).toHaveBeenCalledWith(expect.objectContaining({ supabase_access_token: 'held-token' }));
  expect(supabase.heldAccessToken()).toBeNull();
});

it('sends an email that already has an account to sign in', async () => {
  const completeSignup = jest.fn().mockRejectedValue(conflict(409, 'IDENTITY_LINK_REQUIRED'));
  open('/auth/callback#access_token=sb-token', { completeSignup });
  expect(await screen.findByTestId('callback-problem-existing')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /go to sign in/i })).toHaveAttribute('href', '/login');
});

it('lets the person try again after a provider outage', async () => {
  const completeSignup = jest.fn()
    .mockRejectedValueOnce(conflict(503, 'IDENTITY_PROVIDER_UNAVAILABLE'))
    .mockResolvedValueOnce(SESSION);
  open('/auth/callback#access_token=sb-token', { completeSignup });
  fireEvent.click(await screen.findByTestId('callback-retry-btn'));
  expect(await screen.findByText('tenant-home')).toBeInTheDocument();
  expect(completeSignup).toHaveBeenCalledTimes(2);
});

it('signs an existing account in when sign-up has closed since it confirmed', async () => {
  const completeSignup = jest.fn().mockRejectedValue(conflict(404, 'SELF_SERVICE_UNAVAILABLE'));
  const signInWithSupabase = jest.fn().mockResolvedValue(SESSION);
  open('/auth/callback#access_token=sb-token', { completeSignup, signInWithSupabase });
  expect(await screen.findByText('tenant-home')).toBeInTheDocument();
  expect(signInWithSupabase).toHaveBeenCalledWith('sb-token');
});

it('asks for the password again when the confirmation session has expired', async () => {
  supabase.getUser.mockRejectedValue(new supabase.SupabaseAuthError('bad_jwt', 'expired', 401));
  open('/auth/callback#access_token=old-token');
  expect(await screen.findByTestId('callback-signin-form')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByText(/session has expired/)).toBeInTheDocument());
});
