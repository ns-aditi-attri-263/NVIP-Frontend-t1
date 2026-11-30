import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, CircleAlert, Clock3, Mail, MailWarning, RefreshCw, ShieldAlert, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import AuthLayout, {
  CardHeading, IconField, Notice, Spinner, linkButton, primaryButton, secondaryButton,
} from '@/components/auth/AuthLayout';
import { CompanyDetailsFields, PasswordField } from '@/components/auth/SignupFields';
import useCooldown from '@/hooks/useCooldown';
import { useAuth } from '@/lib/AuthContext';
import { homePath } from '@/lib/rbac';
import {
  clearPendingSignup, completionOutcome, completionPayload, detailsComplete, detailsErrors, detailsFromMetadata,
  readPendingSignup, validEmail,
} from '@/lib/signup';
import {
  describeSupabaseError, getUser, heldAccessToken, readAuthRedirect, releaseAccessToken, resendConfirmation,
  signInWithPassword, verifyTokenHash,
} from '@/lib/supabaseAuth';

const RESEND_COOLDOWN_S = 60;
const EXPIRED_SESSION = 'Your confirmation session has expired. Sign in with the email and password you chose to finish setting up.';

/** Ask for a fresh confirmation email. */
function ResendForm({ initialEmail }) {
  const [email, setEmail] = useState(initialEmail || '');
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [cooldown, startCooldown] = useCooldown(RESEND_COOLDOWN_S);

  const send = async (event) => {
    event.preventDefault();
    if (!validEmail(email)) { setError('Enter the email you signed up with.'); return; }
    setSending(true);
    setError(null);
    try {
      await resendConfirmation(email.trim().toLowerCase());
      toast.success('We sent you a new confirmation link.');
      startCooldown();
    } catch (err) {
      setError(describeSupabaseError(err, 'We couldn\'t send the email. Try again in a minute.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={send} noValidate className="space-y-4">
      <IconField id="callback-resend-email" label="Email" icon={Mail} type="email" autoComplete="email"
        value={email} onChange={(e) => { setEmail(e.target.value); setError(null); }} error={error} />
      <button type="submit" disabled={sending || cooldown > 0} className={secondaryButton} data-testid="callback-resend-btn">
        {sending ? <Spinner /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
        {cooldown > 0 ? `Send a new link in ${cooldown}s` : 'Send a new link'}
      </button>
    </form>
  );
}

/**
 * Public, `/auth/callback`: where the confirmation email's link lands (and where an interrupted sign-up resumes).
 *
 * Takes the confirmed Supabase identity's access token (from the link, or handed over by the sign-up or sign-in
 * page), reads the company details saved on it, and calls `/api/auth/self-service/complete`, which creates the
 * company and signs its first Tenant Admin in. Missing or rejected details are asked for here; an expired session
 * asks for the password again. The token is removed from the address bar at once and never stored.
 */
export default function SignupCallbackPage() {
  const { completeSignup, signInWithSupabase, token: appToken, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [redirect] = useState(() => readAuthRedirect(location));
  const supabaseToken = useRef(null);
  const started = useRef(false);

  // working | details | signin | link-error | problem
  const [phase, setPhase] = useState('working');
  const [workingText, setWorkingText] = useState('Confirming your email…');
  const [details, setDetails] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [detailsMessage, setDetailsMessage] = useState(null);
  const [problem, setProblem] = useState(null);
  const [linkError, setLinkError] = useState(null);
  const [email, setEmail] = useState(() => readPendingSignup()?.email || '');
  const [password, setPassword] = useState('');
  const [signinError, setSigninError] = useState(null);
  const [busy, setBusy] = useState(false);

  const finished = (session) => {
    releaseAccessToken();
    clearPendingSignup();
    supabaseToken.current = null;
    const firstName = session?.user?.name?.trim().split(/\s+/)[0];
    toast.success(firstName ? `Welcome to NVIP, ${firstName}!` : 'Welcome to NVIP!');
    navigate(homePath(session?.user), { replace: true });
  };

  const askToSignIn = (message) => {
    releaseAccessToken();
    supabaseToken.current = null;
    setSigninError(message);
    setPhase('signin');
  };

  const showOutcome = (outcome, chosen) => {
    if (outcome.kind === 'details') {
      setDetails(chosen);
      setFieldErrors(outcome.field ? { [outcome.field]: outcome.message } : {});
      setDetailsMessage(outcome.field ? null : outcome.message);
      setPhase('details');
    } else if (outcome.kind === 'signin') {
      askToSignIn(outcome.message);
    } else {
      if (outcome.kind !== 'retry') releaseAccessToken();
      setProblem({ ...outcome, details: chosen });
      setPhase('problem');
    }
  };

  const createWorkspace = async (chosen) => {
    const accessToken = supabaseToken.current;
    if (!accessToken) { askToSignIn(EXPIRED_SESSION); return; }
    setPhase('working');
    setWorkingText('Setting up your workspace…');
    try {
      finished(await completeSignup(completionPayload(accessToken, chosen)));
    } catch (error) {
      const outcome = completionOutcome(error);
      if (outcome.kind === 'closed') {
        // Sign-up was switched off after this person confirmed; if their company already exists they can still get in.
        try {
          finished(await signInWithSupabase(accessToken));
          return;
        } catch { /* no account yet: sign-up is closed for them */ }
      }
      showOutcome(outcome, chosen);
    }
  };

  const continueWith = async (accessToken) => {
    supabaseToken.current = accessToken;
    setPhase('working');
    setWorkingText('Confirming your email…');
    let identity;
    try {
      identity = await getUser(accessToken);
    } catch (error) {
      if (error.status === 401 || error.status === 403) askToSignIn(EXPIRED_SESSION);
      else showOutcome({ kind: 'retry', message: describeSupabaseError(error) }, null);
      return;
    }
    if (identity?.email) setEmail(identity.email);
    const found = detailsFromMetadata(identity?.user_metadata);
    if (!detailsComplete(found)) {
      setDetails(found);
      setFieldErrors({});
      setDetailsMessage(null);
      setPhase('details');
      return;
    }
    await createWorkspace(found);
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Take the token out of the address bar (and so out of history and any Referer) before anything else.
    if (redirect) navigate(location.pathname, { replace: true });
    (async () => {
      if (redirect?.error) {
        setLinkError(describeSupabaseError(redirect.error, 'This confirmation link isn\'t valid.'));
        setPhase('link-error');
        return;
      }
      let accessToken = redirect?.accessToken || heldAccessToken();
      if (!accessToken && redirect?.tokenHash) {
        try {
          accessToken = await verifyTokenHash(redirect.tokenHash, redirect.type);
        } catch (error) {
          setLinkError(describeSupabaseError(error, 'This confirmation link isn\'t valid.'));
          setPhase('link-error');
          return;
        }
      }
      if (accessToken) await continueWith(accessToken);
      else if (appToken) navigate(homePath(user), { replace: true });
      else setPhase('signin');
    })();
    // Runs once per visit: the redirect is read when the page opens.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submitDetails = async (event) => {
    event.preventDefault();
    const found = detailsErrors(details);
    setFieldErrors(found);
    setDetailsMessage(null);
    if (Object.keys(found).length) return;
    await createWorkspace(details);
  };

  const submitSignin = async (event) => {
    event.preventDefault();
    if (!validEmail(email) || !password) { setSigninError('Enter your email and password.'); return; }
    setBusy(true);
    setSigninError(null);
    try {
      const accessToken = await signInWithPassword(email.trim().toLowerCase(), password);
      setPassword('');
      await continueWith(accessToken);
    } catch (error) {
      setSigninError(describeSupabaseError(error, 'We couldn\'t sign you in. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const retry = () => {
    if (!supabaseToken.current) askToSignIn(null);
    else if (problem?.details) createWorkspace(problem.details);
    else continueWith(supabaseToken.current);
  };

  if (phase === 'working') {
    return (
      <AuthLayout compactMobile>
        <div className="flex flex-col items-center gap-4 py-14 text-center" role="status" aria-live="polite" data-testid="callback-working">
          <Spinner className="h-7 w-7 text-[var(--l-orange-text)]" />
          <p className="text-[0.95rem] font-medium">{workingText}</p>
          <p className="text-sm text-[var(--l-muted)]">This takes a few seconds.</p>
        </div>
      </AuthLayout>
    );
  }

  if (phase === 'details') {
    return (
      <AuthLayout compactMobile>
        <CardHeading title="Almost there">Confirm your company's details to create your workspace.</CardHeading>
        <form onSubmit={submitDetails} noValidate className="mt-6 space-y-4" data-testid="callback-details-form">
          {email && <p className="text-sm text-[var(--l-muted)]">Signing up as <strong className="font-semibold text-[var(--l-ink)] break-all">{email}</strong></p>}
          <CompanyDetailsFields idPrefix="callback" details={details} errors={fieldErrors}
            onChange={(field, value) => {
              setDetails((d) => ({ ...d, [field]: value }));
              setFieldErrors((e) => { const next = { ...e }; delete next[field]; return next; });
            }} />
          {detailsMessage && <Notice tone="error" icon={CircleAlert}>{detailsMessage}</Notice>}
          <button type="submit" className={primaryButton} data-testid="callback-details-submit">
            Create workspace <ArrowRight className="h-[18px] w-[18px] transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
          </button>
        </form>
      </AuthLayout>
    );
  }

  if (phase === 'signin') {
    return (
      <AuthLayout compactMobile>
        <CardHeading title="Finish setting up">Sign in with the email and password you used to sign up.</CardHeading>
        <form onSubmit={submitSignin} noValidate className="mt-7 space-y-5" data-testid="callback-signin-form">
          {signinError && <Notice tone="error" icon={CircleAlert}>{signinError}</Notice>}
          <IconField id="callback-email" label="Email" icon={Mail} type="email" autoComplete="email" value={email}
            onChange={(e) => setEmail(e.target.value)} disabled={busy} data-testid="callback-email-input" />
          <PasswordField id="callback-password" value={password} onChange={setPassword} autoComplete="current-password"
            disabled={busy} data-testid="callback-password-input" />
          <button type="submit" disabled={busy} className={primaryButton} data-testid="callback-signin-submit">
            {busy ? <><Spinner /> Signing in…</> : 'Continue'}
          </button>
        </form>
        <p className="mt-7 border-t border-[var(--l-field-line)] pt-6 text-center text-sm text-[var(--l-muted)]">
          Haven't signed up yet? <Link to="/register" className={linkButton}>Create an account</Link>
        </p>
      </AuthLayout>
    );
  }

  if (phase === 'link-error') {
    return (
      <AuthLayout compactMobile>
        <div className="space-y-6" data-testid="callback-link-error">
          <MailWarning className="h-8 w-8 text-[var(--l-orange-text)]" aria-hidden="true" />
          <CardHeading title="This link didn't work">{linkError} Request a new one below.</CardHeading>
          <ResendForm initialEmail={email} />
          <p className="border-t border-[var(--l-field-line)] pt-6 text-center text-sm text-[var(--l-muted)]">
            Already confirmed?{' '}
            <button type="button" onClick={() => askToSignIn(null)} className={linkButton}>Sign in to finish</button>
          </p>
        </div>
      </AuthLayout>
    );
  }

  // phase === 'problem'
  const VIEWS = {
    existing: { icon: UserRound, title: 'You already have an account' },
    unverified: { icon: MailWarning, title: 'Confirm your email first' },
    blocked: { icon: ShieldAlert, title: 'Account unavailable' },
    closed: { icon: Clock3, title: 'Sign-up is closed' },
    retry: { icon: CircleAlert, title: 'That didn\'t work' },
  };
  const view = VIEWS[problem?.kind] || VIEWS.retry;
  return (
    <AuthLayout compactMobile>
      <div className="space-y-6" data-testid={`callback-problem-${problem?.kind || 'retry'}`}>
        <view.icon className="h-8 w-8 text-[var(--l-orange-text)]" aria-hidden="true" />
        <CardHeading title={view.title}>{problem?.message}</CardHeading>
        {problem?.kind === 'retry' && (
          <button type="button" onClick={retry} className={primaryButton} data-testid="callback-retry-btn">Try again</button>
        )}
        {problem?.kind === 'unverified' && <ResendForm initialEmail={email} />}
        {problem?.kind === 'closed' && <Link to="/request-demo" className={primaryButton}>Book a demo</Link>}
        {problem?.kind === 'existing' ? (
          <>
            <Link to="/login" className={primaryButton}>Go to sign in</Link>
            <Link to="/register" onClick={clearPendingSignup} className={secondaryButton}>Use a different email</Link>
          </>
        ) : <Link to="/login" className={secondaryButton}>Go to sign in</Link>}
      </div>
    </AuthLayout>
  );
}
