import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Activity, AudioLines, ShieldCheck } from 'lucide-react';
import { motion, MotionConfig } from 'framer-motion';
import HeroWave3D from '@/components/marketing/HeroWave3D';
import ThemeToggle from '@/components/shared/ThemeToggle';
import { NetsmartzLogo } from '@/components/shared/BrandLockup';
import { cn } from '@/lib/utils';

/**
 * The public auth pages (sign in, create an account, confirm an email) share one look: the NVIP hero on the left and
 * a glass card on the right. Colours come from the `.nv-login` CSS variables in index.css (light and dark).
 */

// Only what the platform does today (DESIGN.md, The True Claims Rule): no "at scale" or compliance claims.
const FEATURES = [
  { icon: AudioLines, t: 'Voice agents with guardrails', d: 'Consent, do-not-call lists and calling hours are checked before every dial.' },
  { icon: Activity, t: 'Every call on record', d: 'Transcripts, recordings and lead scores for each conversation.' },
  { icon: ShieldCheck, t: 'Your CRM stays in charge', d: 'Leads and outcomes sync to Zoho CRM.' },
];

const EASE_OUT = [0.16, 1, 0.3, 1];

// Field colours live in CSS variables so the autofill override can repaint Chrome's blue autofill background with
// the same surface colour.
export const fieldClass = cn(
  'peer w-full h-12 rounded-xl border pl-11 pr-4 text-[0.95rem] outline-none transition-[border-color,box-shadow,background-color] duration-200',
  'bg-[var(--l-field)] border-[var(--l-field-line)] text-[var(--l-ink)] caret-[#FE7725] placeholder:text-[var(--l-muted)]',
  'hover:border-[rgba(254,119,37,0.45)] focus:border-[#FE7725] focus:ring-4 focus:ring-[rgba(254,119,37,0.16)] focus-visible:outline-none',
  'autofill:shadow-[inset_0_0_0_1000px_var(--l-field)] autofill:[-webkit-text-fill-color:var(--l-ink)]',
  'aria-[invalid=true]:border-red-500 aria-[invalid=true]:focus:ring-red-500/15',
);
export const fieldIconClass = 'pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-[var(--l-muted)] transition-colors peer-focus:text-[#FE7725]';
export const primaryButton = cn(
  'group flex h-12 w-full items-center justify-center gap-2 rounded-full text-[0.95rem] font-semibold text-[#0B1220]',
  'bg-[#FE7725] shadow-[0_14px_28px_-16px_rgba(254,119,37,0.9)]',
  'transition-[transform,box-shadow,background-color] duration-200 hover:-translate-y-px hover:bg-[#FF8A45] hover:shadow-[0_18px_34px_-16px_rgba(254,119,37,1)] active:translate-y-0',
  'disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none disabled:hover:translate-y-0 disabled:hover:brightness-100',
);
export const secondaryButton = cn(
  'flex h-12 w-full items-center justify-center gap-2 rounded-full border border-[var(--l-field-line)] text-[0.95rem] font-semibold',
  'text-[var(--l-ink)] transition-colors hover:border-[rgba(254,119,37,0.45)] hover:text-[var(--l-link)]',
  'disabled:cursor-not-allowed disabled:opacity-60',
);
export const linkButton = 'rounded-md font-semibold text-[var(--l-link)] underline-offset-4 transition-colors hover:underline';
export const linkClass = 'font-semibold text-[var(--l-link)] underline-offset-4 transition-colors hover:underline';

export function Spinner({ className }) {
  return (
    <svg className={cn('h-4 w-4 animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
    </svg>
  );
}

/** The card's heading and one supporting line. */
export function CardHeading({ title, children }) {
  return (
    <div>
      <h1 className="text-[1.65rem] font-semibold leading-tight tracking-[-0.03em] sm:text-[1.8rem]">{title}</h1>
      {children && <p className="mt-1.5 text-[0.95rem] leading-relaxed text-[var(--l-muted)]">{children}</p>}
    </div>
  );
}

/** A labelled input with a leading icon and an inline error tied to it for screen readers. */
export function IconField({ id, label, icon: Icon, error, hint, trailing, className, ...input }) {
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-[0.85rem] font-medium">{label}</label>
      <div className="relative">
        <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy}
          className={cn(fieldClass, trailing && 'pr-12', className)} {...input} />
        {Icon && <Icon className={fieldIconClass} aria-hidden="true" />}
        {trailing}
      </div>
      {hint && <div id={`${id}-hint`}>{hint}</div>}
      {error && <p id={`${id}-error`} role="alert" className="text-[0.82rem] text-red-500">{error}</p>}
    </div>
  );
}

/** A notice inside the card: `tone` is info (orange) or error (red). */
export function Notice({ tone = 'info', icon: Icon, children, ...rest }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} {...rest}
      className={cn('flex gap-2.5 rounded-xl border px-3.5 py-3 text-[0.85rem] leading-relaxed',
        tone === 'error' ? 'border-red-500/30 bg-red-500/[0.06]' : 'border-[rgba(254,119,37,0.3)] bg-[var(--l-tile)]')}>
      {Icon && <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', tone === 'error' ? 'text-red-500' : 'text-[var(--l-orange-text)]')}
        aria-hidden="true" />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// The hero's entrance plays once per visit, not again on every move between sign-in, sign-up and confirmation
// (each is its own route, so the layout mounts again and would otherwise re-animate the whole left side).
let heroHasEntered = false;

/**
 * `compactMobile`: on small screens, leave out the feature list so a long form (sign-up) isn't pushed below the fold.
 *
 * On wide screens the hero sits in its own sticky column, pinned just under the header (68px) where it starts, so it never moves when the card is
 * taller (sign-up), grows (an error, the password checklist) or scrolls.
 */
export default function AuthLayout({ children, cardClassName, compactMobile = false }) {
  const [animateHero] = useState(() => !heroHasEntered);
  useEffect(() => { heroHasEntered = true; }, []);
  const enter = (from) => (animateHero ? from : false);

  return (
    <MotionConfig reducedMotion="user">
    <div className="nv-login relative isolate flex min-h-screen flex-col">

      {/* ── Backdrop: orange light behind the orb, a faint grid (dark), the dotted sound wave along the bottom.
             Purely decorative and always behind the content; the 3D wave is skipped on small screens.
             It clips its own glows, so the page itself needs no overflow clipping (which would break the sticky hero). ── */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        {/* Ambient light centred on the orb (left/main column on desktop, top of the page on small screens). */}
        <div className="absolute inset-0 [background:radial-gradient(55%_38%_at_20%_30%,var(--l-glow),transparent_72%)] lg:[background:radial-gradient(36%_42%_at_24%_40%,var(--l-glow),transparent_72%)]" />
        <div className="absolute -left-40 -top-40 h-[34rem] w-[34rem] rounded-full" style={{ background: 'radial-gradient(circle, rgba(254,119,37,0.16), transparent 62%)' }} />
        <div className="absolute -bottom-48 -right-40 h-[30rem] w-[30rem] rounded-full" style={{ background: 'radial-gradient(circle, rgba(254,119,37,0.1), transparent 62%)' }} />
        <div className="nvl-grid absolute inset-0" />
        <HeroWave3D className="absolute inset-x-0 bottom-0 hidden h-[26%] opacity-60 md:block" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-[linear-gradient(to_top,var(--l-bg),transparent)] opacity-70" />
      </div>

      {/* ── Top bar: the Netsmartz logo alone at left, Back to home and the theme toggle at right ── */}
      {/* Full width (not the centred content width), so the logo sits at the page's left edge on wide screens. */}
      <header className="relative z-10 flex w-full items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-6 lg:px-10">
        <Link to="/" aria-label="NVIP by Netsmartz, home" className="flex min-w-0 items-center gap-3 rounded-md sm:gap-4">
          <NetsmartzLogo className="h-[34px] shrink-0 sm:h-[44px]" />
        </Link>
        <div className="flex shrink-0 items-center gap-2 sm:gap-4">
          <Link to="/" aria-label="Back to home" className="group flex items-center gap-2 rounded-md px-1 py-1.5 text-sm font-medium text-[var(--l-muted)] transition-colors hover:text-[var(--l-ink)]">
            <ArrowLeft className="h-4 w-4 transition-transform duration-200 group-hover:-translate-x-1" aria-hidden="true" />
            <span className="hidden sm:inline">Back to home</span>
          </Link>
          <ThemeToggle className="h-10 w-10 border-[var(--l-field-line)] text-[var(--l-muted)] hover:text-[var(--l-link)]" />
        </div>
      </header>

      <main className="relative z-10 mx-auto grid w-full max-w-[90rem] flex-1 items-center gap-10 px-5 pb-12 pt-6 sm:px-8 lg:items-start lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-12 lg:px-10 lg:py-0 xl:gap-20 xl:grid-cols-[minmax(0,1fr)_minmax(0,27rem)]">

        {/* ── Hero: type leads (no 3D figure, no decoration above it). The product name in two big lines,
               the supporting line, the description, and the three features together in a row at the bottom.
               A size container, so the type scales with the column (cqi) rather than the viewport. ── */}
        <section aria-label="NVIP" className="relative isolate flex flex-col items-start text-left [container-type:inline-size] lg:sticky lg:top-[4.25rem] lg:h-[calc(100svh-4.25rem)] lg:justify-center lg:pb-10">
          <motion.div className="w-full" initial={enter({ opacity: 0, y: 16 })} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease: EASE_OUT }}>
            <p className="nvl-title">
              <span className="block">Netsmartz</span>
              <span className="block"><span className="text-[var(--l-orange-text)]">Voice Intelligence</span> Platform</span>
              <span className="sr-only"> (NVIP)</span>
            </p>
            <p className="nvl-subtitle mt-4 sm:mt-5">
              Your voice agents, <span className="text-[var(--l-orange-text)]">one workspace.</span>
            </p>
            <p className="mt-4 max-w-[36rem] text-[0.98rem] leading-relaxed text-[var(--l-muted)] sm:text-[1.08rem]">
              Run calling campaigns, review every conversation and book meetings with the AI voice agents your
              organisation uses.
            </p>
          </motion.div>

          <ul className={cn('nvl-features mt-10 w-full max-w-[56rem] gap-px overflow-hidden rounded-2xl border border-[var(--l-field-line)] bg-[var(--l-field-line)] text-left lg:mt-12',
            compactMobile ? 'hidden lg:grid' : 'grid')}>
            {FEATURES.map((f, i) => (
              <motion.li key={f.t} className="flex items-start gap-3 bg-[var(--l-feature)] px-4 py-4 backdrop-blur-md sm:px-5"
                initial={enter({ opacity: 0, y: 12 })} animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.3 + i * 0.1, ease: EASE_OUT }}>
                <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--l-tile)] text-[var(--l-orange-text)] ring-1 ring-inset ring-[rgba(254,119,37,0.2)]">
                  <f.icon className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
                </span>
                <span>
                  <span className="block text-[0.92rem] font-semibold tracking-[-0.01em]">{f.t}</span>
                  <span className="mt-1 block text-[0.84rem] leading-relaxed text-[var(--l-muted)]">{f.d}</span>
                </span>
              </motion.li>
            ))}
          </ul>
        </section>

        {/* ── The card: glass, a hairline orange edge and a soft light along the top ── */}
        {/* At least a viewport tall and centred, so a short card sits level with the hero; a tall one simply scrolls. */}
        <section className="flex justify-center lg:min-h-[calc(100svh-4.25rem)] lg:items-center lg:justify-end lg:py-8">
          <motion.div
            initial={enter({ opacity: 0, y: 18 })} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.12, ease: EASE_OUT }}
            className={cn('relative w-full max-w-[27rem] rounded-[1.5rem] border border-[var(--l-card-edge)] bg-[var(--l-card)] p-7 shadow-[var(--l-card-shadow)] backdrop-blur-xl sm:p-9', cardClassName)}
          >
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[inherit]"
              style={{ background: 'radial-gradient(120% 55% at 0% 0%, rgba(254,119,37,0.14), transparent 60%)' }} />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-10 top-0 h-px bg-[linear-gradient(90deg,transparent,rgba(254,119,37,0.85),transparent)]" />
            <div className="relative">{children}</div>
          </motion.div>
        </section>
      </main>
    </div>
    </MotionConfig>
  );
}
