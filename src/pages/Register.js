import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CircleAlert, Info, Mail, MailCheck, RefreshCw, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import AuthLayout, {
  CardHeading, IconField, Notice, Spinner, fieldClass, linkButton, linkClass, primaryButton, secondaryButton,
} from '@/components/auth/AuthLayout';
import { cn } from '@/lib/utils';
import { CompanyDetailsFields, PasswordChecklist, PasswordField } from '@/components/auth/SignupFields';
import useCooldown from '@/hooks/useCooldown';
import useSignupAvailability from '@/hooks/useSignupAvailability';
import { useAuth } from '@/lib/AuthContext';
import { homePath } from '@/lib/rbac';
import {
  DEFAULT_TIMEZONE, browserTimeZone, clearPendingSignup, detailsErrors, passwordMeetsPolicy, readPendingSignup,
  savePendingSignup, signupMetadata, validEmail,
} from '@/lib/signup';
import {
  describeSupabaseError, holdAccessToken, resendConfirmation, signUp, verifyEmailCode,
} from '@/lib/supabaseAuth';

// Supabase sends 6 digits by default; a project can choose up to 10.
const CODE = /^\d{6,10}$/;

const RESEND_COOLDOWN_S = 60;

const emptyForm = () => ({
  adminName: '', email: '', organizationName: '', timezone: browserTimeZone() || DEFAULT_TIMEZONE,
  password: '', confirm: '',
});

// The order fields are checked (and focused) in.
const FIELD_ORDER = ['adminName', 'email', 'organizationName', 'timezone', 'password', 'confirm'];
const FIELD_IDS = {
  adminName: 'register-name', email: 'register-email', organizationName: 'register-company',
  timezone: 'register-timezone', password: 'register-password', confirm: 'register-confirm',
};

function formErrors(form) {
  const errors = detailsErrors(form);
  if (!validEmail(form.email)) errors.email = 'Enter a valid work email.';
  if (!passwordMeetsPolicy(form.password)) errors.password = 'Your password doesn\'t meet all the requirements yet.';
  if (!form.confirm) errors.confirm = 'Enter your password again.';
  else if (form.confirm !== form.password) errors.confirm = 'The passwords don\'t match.';
  return errors;
}

/**
 * Public: a company signs itself up. The person creates a Supabase identity (with the company's details on it),
 * confirms their email, and /auth/callback creates the company and signs them in as its Tenant Admin.
 */
export default function RegisterPage() {
  const { user, token } = useAuth();
  const navigate = useNavigate();
  const availability = useSignupAvailability();
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // { email, organizationName } once the confirmation email is on its way (kept for this tab across reloads).
  const [sent, setSent] = useState(readPendingSignup);
  const [resending, setResending] = useState(false);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, startCooldown] = useCooldown(RESEND_COOLDOWN_S);

  useEffect(() => { if (user || token) navigate(homePath(user), { replace: true }); }, [user, token, navigate]);
  // Straight to the code box once the email is on its way.
  useEffect(() => { if (sent) document.getElementById('register-code')?.focus(); }, [sent]);

  const update = (field, value) => {
    setForm((f) => ({ ...f, [field]: value }));
    // Clear a field's error as soon as it's edited (a new password also clears the confirmation's); the rest stay
    // until the next submit.
    setErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      if (field === 'password') delete next.confirm;
      return next;
    });
    setFormError(null);
  };

  const submit = async (event) => {
    event.preventDefault();
    const found = formErrors(form);
    setErrors(found);
    setFormError(null);
    const first = FIELD_ORDER.find((field) => found[field]);
    if (first) {
      document.getElementById(FIELD_IDS[first])?.focus();
      return;
    }
    setSubmitting(true);
    const email = form.email.trim().toLowerCase();
    try {
      const result = await signUp({ email, password: form.password, metadata: signupMetadata(form) });
      if (result.alreadyRegistered) {
        setErrors({ email: 'An account with this email already exists. Sign in instead.' });
        document.getElementById(FIELD_IDS.email)?.focus();
        return;
      }
      if (result.accessToken) {
        // This Supabase project confirms emails automatically: finish now.
        holdAccessToken(result.accessToken);
        navigate('/auth/callback', { replace: true });
        return;
      }
      const pending = { email, organizationName: form.organizationName.trim() };
      savePendingSignup(pending);
      setSent(pending);
      startCooldown();
    } catch (error) {
      if (error.code === 'weak_password') setErrors({ password: describeSupabaseError(error) });
      else if (error.code === 'email_address_invalid') setErrors({ email: describeSupabaseError(error) });
      else if (error.code === 'user_already_exists' || error.code === 'email_exists') {
        setErrors({ email: 'An account with this email already exists. Sign in instead.' });
      } else setFormError(describeSupabaseError(error, 'We couldn\'t create your account. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const resend = async () => {
    setResending(true);
    try {
      await resendConfirmation(sent.email);
      toast.success('Confirmation email sent again.');
      startCooldown();
    } catch (error) {
      toast.error(describeSupabaseError(error, 'We couldn\'t resend the email. Try again in a minute.'));
    } finally {
      setResending(false);
    }
  };

  /** The code from the email confirms the address; /auth/callback then creates the workspace. */
  const verifyCode = async (event) => {
    event.preventDefault();
    const digits = code.replace(/\s+/g, '');
    if (!CODE.test(digits)) { setCodeError('Enter the code from the email.'); return; }
    setVerifying(true);
    setCodeError(null);
    try {
      holdAccessToken(await verifyEmailCode(sent.email, digits));
      navigate('/auth/callback', { replace: true });
    } catch (error) {
      setCodeError(error.code === 'otp_expired' || error.status === 403
        ? 'That code is wrong or has expired. Check it, or resend the email for a new one.'
        : describeSupabaseError(error, 'We couldn\'t check the code. Please try again.'));
      setVerifying(false);
    }
  };

  const startOver = () => {
    clearPendingSignup();
    setSent(null);
    setForm((f) => ({ ...f, email: sent?.email || f.email, password: '', confirm: '' }));
  };

  // ── Check your inbox ──
  if (sent) {
    return (
      <AuthLayout compactMobile>
        <div className="space-y-6" data-testid="register-sent">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--l-tile)] text-[var(--l-orange-text)] ring-1 ring-inset ring-[rgba(254,119,37,0.2)]">
            <MailCheck className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-[1.65rem] font-semibold leading-tight tracking-[-0.03em] sm:text-[1.8rem]">
              Check your inbox
            </h1>
            <p className="mt-1.5 text-[0.95rem] leading-relaxed text-[var(--l-muted)]">
              We emailed a confirmation code to <strong className="font-semibold text-[var(--l-ink)] break-all">{sent.email}</strong>.
              Enter it below to finish setting up{sent.organizationName ? <> <strong className="font-semibold text-[var(--l-ink)]">{sent.organizationName}</strong></> : ' your workspace'}.
            </p>
          </div>
          <form onSubmit={verifyCode} noValidate className="space-y-4" data-testid="register-code-form">
            <div className="space-y-2">
              <label htmlFor="register-code" className="block text-[0.85rem] font-medium">Confirmation code</label>
              <input id="register-code" value={code} autoComplete="one-time-code" inputMode="numeric"
                maxLength={12} placeholder="Enter code" disabled={verifying}
                onChange={(e) => { setCode(e.target.value.replace(/[^\d\s]/g, '')); setCodeError(null); }}
                aria-invalid={codeError ? true : undefined} aria-describedby={codeError ? 'register-code-error' : undefined}
                className={cn(fieldClass, 'pl-4 text-center font-mono text-xl tracking-[0.4em] placeholder:font-sans placeholder:text-[0.95rem] placeholder:tracking-normal')}
                data-testid="register-code-input" />
              {codeError && <p id="register-code-error" role="alert" className="text-[0.82rem] text-red-500">{codeError}</p>}
            </div>
            <button type="submit" disabled={verifying || !code.trim()} className={primaryButton} data-testid="register-code-submit">
              {verifying ? <><Spinner /> Checking…</> : (
                <>Verify and continue <ArrowRight className="h-[18px] w-[18px] transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" /></>
              )}
            </button>
          </form>
          <Notice icon={Info}>Can't find it? Check your spam or promotions folder. If the email has a link instead, clicking it works too.</Notice>
          <button type="button" onClick={resend} disabled={resending || cooldown > 0} className={secondaryButton}
            data-testid="register-resend-btn">
            {resending ? <Spinner /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
            {cooldown > 0 ? `Resend email in ${cooldown}s` : 'Resend email'}
          </button>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--l-field-line)] pt-6 text-sm">
            <button type="button" onClick={startOver} className={linkButton}>Use a different email</button>
            <Link to="/login" className="text-[var(--l-muted)] transition-colors hover:text-[var(--l-ink)]">Already confirmed? Sign in</Link>
          </div>
        </div>
      </AuthLayout>
    );
  }

  // ── Before the form: is sign-up open? ──
  if (availability.status === 'loading') {
    return (
      <AuthLayout compactMobile>
        <div className="flex flex-col items-center gap-3 py-16 text-[var(--l-muted)]" role="status">
          <Spinner className="h-6 w-6 text-[var(--l-orange-text)]" />
          <span className="text-sm">Loading…</span>
        </div>
      </AuthLayout>
    );
  }
  if (availability.status === 'unreachable') {
    return (
      <AuthLayout compactMobile>
        <div className="space-y-6" data-testid="register-unreachable">
          <WifiOff className="h-8 w-8 text-[var(--l-orange-text)]" aria-hidden="true" />
          <CardHeading title="We can't reach NVIP">Check your connection, then try again.</CardHeading>
          <button type="button" onClick={availability.retry} className={primaryButton}>Try again</button>
        </div>
      </AuthLayout>
    );
  }
  if (availability.status === 'closed') {
    return (
      <AuthLayout compactMobile>
        <div className="space-y-6" data-testid="register-closed">
          <CardHeading title="Sign-up is by invitation">
            New workspaces are set up with our team right now. Book a demo and we'll get you started, or sign in if
            you already have an account.
          </CardHeading>
          <Link to="/request-demo" className={primaryButton}>
            Book a demo <ArrowRight className="h-[18px] w-[18px] transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
          <Link to="/login" className={secondaryButton}>Sign in</Link>
        </div>
      </AuthLayout>
    );
  }

  // ── The form ──
  return (
    <AuthLayout compactMobile>
      <CardHeading title="Create your workspace">Set up NVIP for your company. You'll be its admin.</CardHeading>

      <form onSubmit={submit} noValidate className="mt-6 space-y-4" data-testid="register-form">
        <CompanyDetailsFields idPrefix="register" details={form} onChange={update} errors={errors} disabled={submitting}
          afterName={(
            <IconField id="register-email" label="Work email" icon={Mail} type="email" autoComplete="email"
              inputMode="email" placeholder="you@company.com" value={form.email} disabled={submitting}
              onChange={(e) => update('email', e.target.value)} error={errors.email} data-testid="register-email-input" />
          )} />
        <PasswordField id="register-password" value={form.password} disabled={submitting}
          onChange={(value) => update('password', value)}
          error={errors.password} placeholder="Create a password" data-testid="register-password-input"
          hint={<PasswordChecklist password={form.password} />} />
        <PasswordField id="register-confirm" label="Confirm password" value={form.confirm} disabled={submitting}
          onChange={(value) => update('confirm', value)} error={errors.confirm} placeholder="Enter it again"
          data-testid="register-confirm-input" />

        {formError && <Notice tone="error" icon={CircleAlert}>{formError}</Notice>}

        <button type="submit" disabled={submitting} className={primaryButton} data-testid="register-submit-btn">
          {submitting ? <><Spinner /> Creating your account…</> : (
            <>Create account <ArrowRight className="h-[18px] w-[18px] transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" /></>
          )}
        </button>
        <p className="text-center text-[0.8rem] leading-relaxed text-[var(--l-muted)]">
          We'll email you a link to confirm your address before your workspace is created.
        </p>
      </form>

      <p className="mt-6 border-t border-[var(--l-field-line)] pt-5 text-center text-sm text-[var(--l-muted)]">
        Already have an account?{' '}
        <Link to="/login" className={linkClass}>Sign in</Link>
      </p>
    </AuthLayout>
  );
}
