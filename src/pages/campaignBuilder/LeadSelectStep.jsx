// Step 1 of the campaign builder: select leads. One page of prospects at a time, filtered and paged by the server
// (GET /api/v1/prospects?page&page_size&search&sources&last_contacted), in a box of fixed height: the page never grows
// with the number of prospects. The selection (lib/campaignSelection) survives page changes: explicit ids, or every
// prospect matching the filters less the ones unticked.

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Search, Upload } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import OpsButton from '@/components/ops/OpsButton';
import ConfirmDialog from '@/components/ops/ConfirmDialog';
import ImportLeadsDialog from '@/components/voice/ImportLeadsDialog';
import { Pill } from '@/components/setup/SetupUi';
import { getProspectSources, getProspectsPage } from '@/lib/api';
import { toLeadRow } from '@/lib/prospects';
import {
  MAX_PER_CAMPAIGN, allMatching, cleanFilters, emptySelection, isSelected, pageList, readyCount, selectedCount,
  toggleRow, togglePage, withIds,
} from '@/lib/campaignSelection';
import { cn } from '@/lib/utils';

export const PAGE_SIZES = [25, 50, 100];
const SEARCH_DELAY_MS = 300;
const LAST_CONTACTED = [
  { value: 'all', label: 'Any time' }, { value: 'never', label: 'Never contacted' },
  { value: 'recent', label: 'Within 30 days' }, { value: 'old', label: 'More than 30 days ago' },
];
const CSV_HINT = 'Needs name and phone. Other columns are optional.';
const fmt = (n) => (n ?? 0).toLocaleString();

export const leadCompany = (lead) => lead?.company || lead?.custom_fields?.company || '';
export const leadStatus = (lead) => (lead?.phone ? 'ready' : 'no_phone');

/** "Source: All" / "Source: 3 of 7", opening a checklist with Select all and Done (closes on outside click and Esc). */
function SourceFilter({ sources, chosen, onChange }) {
  const [open, setOpen] = useState(false);
  const all = sources || [];
  const label = chosen.length === 0 || chosen.length === all.length ? 'All' : `${chosen.length} of ${all.length}`;
  const toggle = (value) => onChange(chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm hover:bg-muted"
          data-testid="source-filter">
          Source: {label} <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="ops w-64 p-3">
        {all.length === 0 ? <p className="text-sm text-muted-foreground">No sources yet.</p> : (
          <ul className="max-h-60 space-y-1.5 overflow-y-auto" aria-label="Sources">
            {all.map((s) => (
              <li key={s.value}>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]"
                    checked={chosen.length === 0 || chosen.includes(s.value)}
                    onChange={() => toggle(s.value)} aria-label={s.label} />
                  <span className="flex-1 truncate">{s.label}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{fmt(s.count)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex justify-between border-t border-border pt-2">
          <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={() => onChange([])}>Select all</button>
          <button type="button" className="text-sm font-semibold" onClick={() => setOpen(false)}>Done</button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * `selection` / `setSelection`: the builder's selection; `rowsById` / `rememberRows`: every row seen (for the counts
 * and the next steps' sample leads); `onPageRows`: the rows on screen; `agentLabel`: "Agent: Outbound SDR · Priya · v3".
 */
export default function LeadSelectStep({ selection, setSelection, rowsById, rememberRows, onPageRows, agentLabel, onContinue }) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sources, setSources] = useState([]); // [] = every source
  const [contacted, setContacted] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [data, setData] = useState(null); // { rows, total, ready }
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [sourceList, setSourceList] = useState(null);
  const [importing, setImporting] = useState(false);
  const [replaceOnImport, setReplaceOnImport] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [reload, setReload] = useState(0);
  const ticket = useRef(0);
  // The latest selection, for the debounced search (its timer outlives the render that set it).
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const filters = { search, sources, lastContacted: contacted };

  // A filter changed: back to page 1; an "all matching" selection no longer describes what is shown, so it is cleared.
  const filtersChanged = () => {
    setPage(1);
    if (selectionRef.current.mode === 'all') {
      setSelection(emptySelection());
      toast.info('Selection cleared because the filters changed.');
    }
  };
  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput.trim() !== search) { setSearch(searchInput.trim()); filtersChanged(); }
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [searchInput]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    getProspectSources({ leads_only: true }).then((r) => setSourceList(r?.data?.sources || [])).catch(() => setSourceList([]));
  }, [reload]);

  useEffect(() => {
    const mine = ticket.current + 1;
    ticket.current = mine;
    setLoading(true);
    getProspectsPage({ leads_only: true, page, page_size: pageSize, ...cleanFilters({ search, sources, lastContacted: contacted }) })
      .then((r) => {
        if (ticket.current !== mine) return;
        const rows = (r?.data?.prospects || []).map(toLeadRow);
        setData({ rows, total: r?.data?.total ?? rows.length, ready: r?.data?.ready_to_call ?? null });
        setError(null);
        rememberRows(rows);
        onPageRows?.(rows);
      })
      .catch(() => { if (ticket.current === mine) setError('The prospects could not be loaded.'); })
      .finally(() => { if (ticket.current === mine) setLoading(false); });
  }, [search, sources, contacted, page, pageSize, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = data?.rows || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const pageIds = rows.map((r) => r.id);
  const pageSelected = pageIds.length > 0 && pageIds.every((id) => isSelected(selection, id));
  const count = selectedCount(selection);
  const ready = readyCount(selection, rowsById);
  const over = count > MAX_PER_CAMPAIGN;
  const allMode = selection.mode === 'all';
  const filtered = Boolean(search || sources.length || contacted !== 'all');

  const clearFilters = () => {
    setSearchInput(''); setSearch(''); setSources([]); setContacted('all');
    filtersChanged();
  };
  const startUpload = () => {
    if (allMode && count > 0) { setConfirmReplace(true); return; }
    setReplaceOnImport(false);
    setImporting(true);
  };
  const imported = (result) => {
    const ids = result?.prospect_ids || [];
    // Imported rows have a phone (the upload needs one): known as ready until their page is loaded.
    rememberRows(ids.filter((id) => !rowsById.has(id)).map((id) => ({ id, phone: 'imported', stub: true })));
    if (ids.length) setSelection(replaceOnImport ? withIds(emptySelection(), ids) : withIds(selection, ids));
    setReplaceOnImport(false);
    setPage(1);
    setReload((n) => n + 1);
  };

  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="space-y-4 pb-24" data-testid="lead-select-step">
      {/* One filter bar, wrapping on small screens; Upload CSV at the right end. */}
      <div className="flex flex-wrap items-center gap-2" data-testid="filter-bar">
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input type="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} aria-label="Search prospects"
            placeholder="Name, company or phone"
            className="h-9 w-full rounded-lg border border-border bg-card pl-8 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
        </div>
        <SourceFilter sources={sourceList} chosen={sources}
          onChange={(next) => { setSources(next.length === (sourceList || []).length ? [] : next); filtersChanged(); }} />
        <label className="inline-flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Last contacted</span>
          <select value={contacted} aria-label="Last contacted" onChange={(e) => { setContacted(e.target.value); filtersChanged(); }}
            className="h-9 rounded-lg border border-border bg-card px-2 text-sm">
            {LAST_CONTACTED.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <div className="ml-auto">
          <OpsButton variant="outline" onClick={startUpload} title={CSV_HINT} aria-describedby="csv-hint">
            <Upload className="h-4 w-4" aria-hidden="true" /> Upload CSV
          </OpsButton>
          <span id="csv-hint" className="sr-only">{CSV_HINT}</span>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5 text-sm" role="status" aria-live="polite">
          <span data-testid="selection-summary">
            <strong>{fmt(count)}</strong> selected{ready != null && <> · <span className="text-emerald-600">{fmt(ready)} ready to call</span></>}
          </span>
          <span className="text-xs text-muted-foreground">Duplicates are removed when the campaign is created. Do-not-call numbers are never dialled.</span>
        </div>

        {/* The whole page ticked, or every matching prospect selected: one line, above the rows. */}
        {!loading && allMode && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-primary/5 px-4 py-2 text-sm" data-testid="all-matching-bar">
            {selection.total > MAX_PER_CAMPAIGN && !selection.first ? (
              <>
                <span>{fmt(selection.total)} match. A campaign holds up to {fmt(MAX_PER_CAMPAIGN)}. Narrow the filters, or select the first {fmt(MAX_PER_CAMPAIGN)}.</span>
                <button type="button" className="font-semibold text-primary hover:underline"
                  onClick={() => setSelection({ ...selection, first: MAX_PER_CAMPAIGN })}>Select the first {fmt(MAX_PER_CAMPAIGN)}</button>
              </>
            ) : (
              <span>{selection.first ? `The first ${fmt(count)} matching prospects are selected.` : `All ${fmt(count)} matching prospects are selected.`}</span>
            )}
            <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setSelection(emptySelection())}>Clear selection</button>
          </div>
        )}
        {!loading && !allMode && pageSelected && total > rows.length && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-primary/5 px-4 py-2 text-sm" data-testid="page-selected-bar">
            <span>All {rows.length} on this page are selected.</span>
            <button type="button" className="font-semibold text-primary hover:underline"
              onClick={() => setSelection(allMatching(filters, total, data?.ready))}>Select all {fmt(total)} matching prospects</button>
          </div>
        )}

        {/* A box of fixed height: rows scroll inside it, the page never grows. */}
        <div className="h-[min(460px,55vh)] overflow-auto" role="region" aria-label="Prospects" tabIndex={0} data-testid="prospect-scroll">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="sticky top-0 z-10 bg-card text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground shadow-[0_1px_0_hsl(var(--border))]">
              <tr>
                <th className="w-10 px-4 py-3">
                  <input type="checkbox" aria-label="Select all on this page" className="h-4 w-4 accent-[hsl(var(--primary))]"
                    checked={pageSelected} disabled={loading || rows.length === 0}
                    onChange={() => setSelection(togglePage(selection, pageIds))} />
                </th>
                <th className="px-3 py-3">Name</th><th className="px-3 py-3">Company</th><th className="px-3 py-3">Phone</th>
                <th className="px-3 py-3">City</th><th className="px-3 py-3">Source</th><th className="px-3 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 8 }, (_, i) => (
                <tr key={`s-${i}`} className="border-b border-border" data-testid="skeleton-row">
                  {Array.from({ length: 7 }, (__, j) => (
                    <td key={j} className="px-3 py-3"><span className="block h-4 animate-pulse rounded bg-muted" /></td>
                  ))}
                </tr>
              ))}
              {!loading && error && <tr><td colSpan={7} className="px-4 py-10 text-center text-red-600">{error}</td></tr>}
              {!loading && !error && rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                    <p>No prospects match these filters</p>
                    {filtered && <button type="button" className="mt-2 font-semibold text-primary hover:underline" onClick={clearFilters}>Clear filters</button>}
                  </td>
                </tr>
              )}
              {!loading && rows.map((l) => {
                const on = isSelected(selection, l.id);
                return (
                  <tr key={l.id} className={cn('border-b border-border last:border-0', on && 'bg-primary/5')} data-selected={on ? 'true' : undefined}>
                    <td className="px-4 py-3">
                      <input type="checkbox" aria-label={`Select ${l.name || l.phone}`} className="h-4 w-4 accent-[hsl(var(--primary))]"
                        checked={on} onChange={() => setSelection(toggleRow(selection, l.id))} />
                    </td>
                    <td className="px-3 py-3 font-semibold">{l.name || '—'}</td>
                    <td className="px-3 py-3">{leadCompany(l) || '—'}</td>
                    <td className="px-3 py-3">{l.phone || <span className="text-amber-600">Missing</span>}</td>
                    <td className="px-3 py-3">{l.city || '—'}</td>
                    <td className="px-3 py-3">{l.source || '—'}</td>
                    <td className="px-3 py-3">{leadStatus(l) === 'ready' ? <Pill tone="good">Ready</Pill> : <Pill tone="warn">No phone</Pill>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-sm" data-testid="pagination">
          <label className="inline-flex items-center gap-2 text-muted-foreground">Rows per page
            <select value={pageSize} aria-label="Rows per page" onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
              className="h-8 rounded-md border border-border bg-card px-2 text-sm text-foreground">
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <span className="tabular-nums text-muted-foreground" data-testid="page-range">{fmt(from)}–{fmt(to)} of {fmt(total)}</span>
          <nav aria-label="Pages" className="flex items-center gap-1">
            <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}
              className="rounded-md p-1.5 hover:bg-muted disabled:opacity-40"><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            {pageList(page, pages).map((p, i) => (p === '…'
              ? <span key={`gap-${i}`} className="px-1 text-muted-foreground">…</span>
              : (
                <button key={p} type="button" aria-current={p === page ? 'page' : undefined} onClick={() => setPage(p)}
                  className={cn('min-w-8 rounded-md px-2 py-1 tabular-nums', p === page ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                  {p}
                </button>
              )))}
            <button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}
              className="rounded-md p-1.5 hover:bg-muted disabled:opacity-40"><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          </nav>
        </div>
      </div>

      {/* The page's action bar, stuck to the bottom of the screen. */}
      <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6"
        data-testid="lead-action-bar">
        <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />{agentLabel}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm"><strong>{fmt(count)}</strong> prospect{count === 1 ? '' : 's'} selected</span>
          {over && <span className="text-xs text-amber-700" data-testid="over-limit">Up to {fmt(MAX_PER_CAMPAIGN)} per campaign</span>}
          <OpsButton variant="primary" disabled={count === 0 || over} onClick={onContinue}>
            Continue to configure <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </OpsButton>
        </div>
      </div>

      <ConfirmDialog open={confirmReplace} onOpenChange={setConfirmReplace} title="Replace your selection?"
        description={`Uploading replaces your current selection (${fmt(count)} prospects) with the imported ones.`}
        confirmLabel="Upload" onConfirm={() => { setReplaceOnImport(true); setImporting(true); return true; }} />
      <ImportLeadsDialog open={importing} onOpenChange={setImporting} onImported={imported} />
    </div>
  );
}
