import {
  completionOutcome, completionPayload, detailsComplete, detailsErrors, detailsFromMetadata, passwordMeetsPolicy,
  signInErrorMessage, signupMetadata, timeZoneGroups,
} from './signup';

const apiError = (status, detail) => ({ response: { status, data: { detail } } });

it('carries the company details on the identity and back', () => {
  const metadata = signupMetadata({ adminName: ' Jane Doe ', organizationName: ' Acme ', timezone: 'Europe/London' });
  expect(metadata).toMatchObject({ full_name: 'Jane Doe', organization_name: 'Acme', default_timezone: 'Europe/London' });
  expect(metadata.signup_request_id).toMatch(/^[0-9a-f-]{36}$/);

  const details = detailsFromMetadata(metadata);
  expect(details).toEqual({ adminName: 'Jane Doe', organizationName: 'Acme', timezone: 'Europe/London',
    requestId: metadata.signup_request_id });
  expect(detailsComplete(details)).toBe(true);
  expect(completionPayload('sb-token', details)).toEqual({
    supabase_access_token: 'sb-token', organization_name: 'Acme', admin_name: 'Jane Doe',
    default_timezone: 'Europe/London', idempotency_key: metadata.signup_request_id,
  });
});

it('asks for whatever the identity is missing', () => {
  const details = detailsFromMetadata({ full_name: 'Jane' });
  expect(detailsComplete(details)).toBe(false);
  expect(details.timezone).toBeTruthy();
  expect(completionPayload('t', { ...details, organizationName: 'Acme' }).idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  expect(detailsErrors({ adminName: ' ', organizationName: 'x'.repeat(256), timezone: '' })).toEqual({
    adminName: expect.any(String), organizationName: expect.any(String), timezone: expect.any(String),
  });
});

it.each([
  ['Ab1!abcd', true],
  ['short1!A', true],
  ['alllowercase1!', false],
  ['NoDigits!!', false],
  ['NoSymbol123', false],
  ['Ab1!', false],
])('password %s meets the policy: %s', (password, ok) => {
  expect(passwordMeetsPolicy(password)).toBe(ok);
});

it('offers the common time zones first, each once', () => {
  const [common, all] = timeZoneGroups(new Date('2026-01-15T00:00:00Z'));
  expect(common.options[0]).toMatchObject({ id: 'Asia/Kolkata', label: '(UTC+05:30) India Standard Time – Asia/Kolkata' });
  expect(common.options.map((o) => o.id)).toContain('UTC');
  const ids = [...common.options, ...(all?.options || [])].map((o) => o.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).not.toContain('Asia/Calcutta');
  // The one already chosen is always selectable.
  expect(timeZoneGroups(new Date(), 'Asia/Calcutta').flatMap((g) => g.options).map((o) => o.id)).toContain('Asia/Kolkata');
});

describe('completionOutcome', () => {
  it.each([
    ['ORGANIZATION_NAME_UNAVAILABLE', 409, { kind: 'details', field: 'organizationName' }],
    ['IDENTITY_LINK_REQUIRED', 409, { kind: 'existing' }],
    ['EMAIL_NOT_VERIFIED', 403, { kind: 'unverified' }],
    ['SUPABASE_SESSION_INVALID', 401, { kind: 'signin' }],
    ['IDENTITY_OR_ACCOUNT_UNAVAILABLE', 403, { kind: 'blocked' }],
    ['SELF_SERVICE_UNAVAILABLE', 404, { kind: 'closed' }],
    ['IDENTITY_PROVIDER_UNAVAILABLE', 503, { kind: 'retry' }],
  ])('%s → %o', (code, status, expected) => {
    expect(completionOutcome(apiError(status, { code }))).toMatchObject(expected);
  });

  it('marks a rejected time zone or field', () => {
    expect(completionOutcome(apiError(400, 'default_timezone must be a valid timezone name, for example Asia/Kolkata')))
      .toMatchObject({ kind: 'details', field: 'timezone' });
    expect(completionOutcome(apiError(422, [{ loc: ['body', 'organization_name'], msg: 'too long' }])))
      .toMatchObject({ kind: 'details', field: 'organizationName' });
  });

  it('retries when throttled or offline', () => {
    expect(completionOutcome(apiError(429, 'slow down'))).toMatchObject({ kind: 'retry' });
    expect(completionOutcome(new Error('Network Error'))).toMatchObject({ kind: 'retry' });
  });
});

it('never shows a coded error object as the sign-in message', () => {
  expect(signInErrorMessage(apiError(401, 'Invalid email or password'))).toBe('Invalid email or password');
  expect(signInErrorMessage(apiError(503, { code: 'IDENTITY_PROVIDER_UNAVAILABLE' }))).toMatch(/isn't available/);
  expect(signInErrorMessage(apiError(500, { code: 'SOMETHING' }))).toBe('Login failed. Please try again.');
});
