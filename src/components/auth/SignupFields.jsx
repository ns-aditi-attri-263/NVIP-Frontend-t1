import { useMemo, useState } from 'react';
import { Building2, Check, ChevronDown, Eye, EyeOff, Globe2, LockKeyhole, UserRound } from 'lucide-react';
import { IconField, fieldClass, fieldIconClass } from '@/components/auth/AuthLayout';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { PASSWORD_RULES, timeZoneGroups } from '@/lib/signup';
import { cn } from '@/lib/utils';

/** A password input with a show/hide button. */
export function PasswordField({ id, label = 'Password', value, onChange, error, hint, autoComplete = 'new-password', ...rest }) {
  const [shown, setShown] = useState(false);
  return (
    <IconField id={id} label={label} icon={LockKeyhole} error={error} hint={hint}
      type={shown ? 'text' : 'password'} autoComplete={autoComplete} value={value}
      onChange={(e) => onChange(e.target.value)} className="no-native-reveal" {...rest}
      trailing={(
        <button type="button" onClick={() => setShown((v) => !v)}
          aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}
          className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--l-muted)] transition-colors hover:text-[var(--l-ink)]">
          {shown ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
        </button>
      )} />
  );
}

/** The password policy as a checklist that fills in while the person types. */
export function PasswordChecklist({ password }) {
  return (
    <ul className="grid grid-cols-1 gap-x-4 gap-y-1 pt-0.5 text-[0.8rem] sm:grid-cols-2" aria-label="Password requirements">
      {PASSWORD_RULES.map((rule) => {
        const met = rule.test(password);
        return (
          <li key={rule.id} className={cn('flex items-center gap-1.5 transition-colors',
            met ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--l-muted)]')}>
            {met ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              : <span className="mx-[5px] h-1 w-1 shrink-0 rounded-full bg-current" aria-hidden="true" />}
            <span>{rule.label}<span className="sr-only">{met ? ' (done)' : ' (missing)'}</span></span>
          </li>
        );
      })}
    </ul>
  );
}

// Search on the label and the id, ignoring case, "_" and "/": "los angeles", "india", "+05:30" and "dubai" all match.
const normaliseZone = (text) => String(text || '').toLowerCase().replace(/[_/]/g, ' ');
const zoneMatches = (value, search, keywords = []) => {
  const wanted = normaliseZone(search).trim();
  if (!wanted) return 1;
  return [value, ...keywords].some((text) => normaliseZone(text).includes(wanted)) ? 1 : 0;
};

/** The company's time zone, searchable: the common ones first, then every zone by offset. */
export function TimezoneSelect({ id, value, onChange, error, disabled }) {
  const [open, setOpen] = useState(false);
  const groups = useMemo(() => timeZoneGroups(new Date(), value), [value]);
  const selected = useMemo(() => groups.flatMap((group) => group.options).find((option) => option.id === value), [groups, value]);
  const pick = (next) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-[0.85rem] font-medium">Time zone</label>
      <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
        <div className="relative">
          <PopoverTrigger asChild>
            <button type="button" id={id} role="combobox" aria-expanded={open} aria-haspopup="listbox" disabled={disabled}
              data-value={value} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : `${id}-hint`}
              className={cn(fieldClass, 'cursor-pointer pr-10 text-left disabled:cursor-not-allowed disabled:opacity-60')}>
              <span className={cn('block truncate', !selected && !value && 'text-[var(--l-muted)]')}>
                {selected?.label || value || 'Select a time zone'}
              </span>
            </button>
          </PopoverTrigger>
          <Globe2 className={fieldIconClass} aria-hidden="true" />
          <ChevronDown className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--l-muted)]" aria-hidden="true" />
        </div>
        <PopoverContent align="start" sideOffset={6}
          className="w-[--radix-popover-trigger-width] min-w-[280px] overflow-hidden rounded-xl p-0 shadow-lg">
          <Command filter={zoneMatches} label="Search time zones" className="rounded-xl">
            {/* The app-wide :focus-visible outline would box the auto-focused search input inside the popup. */}
            <CommandInput placeholder="Search city, region or offset…"
              className="h-11 rounded-none border-0 shadow-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0" />
            <CommandList>
              <CommandEmpty>No time zone found.</CommandEmpty>
              {groups.map((group) => (
                <CommandGroup key={group.label} heading={group.label}>
                  {group.options.map((option) => (
                    <CommandItem key={option.id} value={option.id} keywords={[option.label]} onSelect={() => pick(option.id)}>
                      <Check className={cn('h-4 w-4 shrink-0', option.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                      <span className="truncate">{option.label}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {error ? <p id={`${id}-error`} role="alert" className="text-[0.82rem] text-red-500">{error}</p>
        : <p id={`${id}-hint`} className="text-[0.8rem] text-[var(--l-muted)]">Used for calling hours and reports. You can change it later.</p>}
    </div>
  );
}

/**
 * Your name, the company's name and its time zone. `details` is `{ adminName, organizationName, timezone }`;
 * `onChange(field, value)`; `errors` keyed by the same fields; `afterName` is rendered between the name and the
 * company (the sign-up form puts the email there).
 */
export function CompanyDetailsFields({ idPrefix, details, onChange, errors = {}, disabled, afterName = null }) {
  return (
    <>
      <IconField id={`${idPrefix}-name`} label="Your full name" icon={UserRound} autoComplete="name"
        placeholder="Jane Doe" value={details.adminName} maxLength={255} disabled={disabled}
        onChange={(e) => onChange('adminName', e.target.value)} error={errors.adminName}
        data-testid={`${idPrefix}-name-input`} />
      {afterName}
      <IconField id={`${idPrefix}-company`} label="Company name" icon={Building2} autoComplete="organization"
        placeholder="Acme Realty" value={details.organizationName} maxLength={255} disabled={disabled}
        onChange={(e) => onChange('organizationName', e.target.value)} error={errors.organizationName}
        data-testid={`${idPrefix}-company-input`} />
      <TimezoneSelect id={`${idPrefix}-timezone`} value={details.timezone} disabled={disabled}
        onChange={(value) => onChange('timezone', value)} error={errors.timezone} />
    </>
  );
}
