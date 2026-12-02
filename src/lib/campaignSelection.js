// The campaign builder's lead selection (step 1), kept across pages, as one of:
//  - { mode: 'ids', ids: Set }                      explicit prospect ids (ticked rows, a CSV import, Prospecting);
//  - { mode: 'all', filters, excluded: Set, total, ready, first }
//                                                   every prospect matching `filters` (as the server lists them),
//                                                   less `excluded`; `first`: only the first that many in the list's
//                                                   order ("select the first 5,000").
// The server resolves an 'all' selection itself when the campaign is created (POST /api/campaigns prospect_filters +
// exclude_ids); no count from here is trusted.

export const MAX_PER_CAMPAIGN = 5000;

export const emptySelection = () => ({ mode: 'ids', ids: new Set() });

/** Filters as the list API and the create body take them: only the ones set. */
export function cleanFilters({ search = '', sources = [], lastContacted = 'all' } = {}) {
  const out = {};
  if (search.trim()) out.search = search.trim();
  if (sources.length) out.sources = [...sources];
  if (lastContacted && lastContacted !== 'all') out.last_contacted = lastContacted;
  return out;
}

export const filtersKey = (filters) => JSON.stringify(cleanFilters(filters));

/** Every prospect matching `filters`; `total` / `ready` are the server's counts for them. */
export const allMatching = (filters, total, ready) => ({
  mode: 'all', filters: cleanFilters(filters), excluded: new Set(), total, ready, first: null,
});

export function isSelected(selection, id) {
  return selection.mode === 'ids' ? selection.ids.has(id) : !selection.excluded.has(id);
}

/** How many prospects are selected. */
export function selectedCount(selection) {
  if (selection.mode === 'ids') return selection.ids.size;
  const left = Math.max(0, selection.total - selection.excluded.size);
  return selection.first ? Math.min(selection.first, left) : left;
}

/**
 * How many of the selection can be dialled (have a phone): the server's count for an 'all' selection less the
 * excluded rows known to have one; for ids, the known rows (`rowsById`) with a phone. null when not known exactly
 * ("the first 5,000": which of them have a phone is the server's to say).
 */
export function readyCount(selection, rowsById) {
  if (selection.mode === 'ids') {
    return [...selection.ids].filter((id) => rowsById.get(id)?.phone).length;
  }
  if (selection.first) return null;
  const excludedReady = [...selection.excluded].filter((id) => rowsById.get(id)?.phone).length;
  return Math.max(0, (selection.ready ?? 0) - excludedReady);
}

/** Tick or untick one row. */
export function toggleRow(selection, id) {
  if (selection.mode === 'ids') {
    const ids = new Set(selection.ids);
    if (ids.has(id)) ids.delete(id); else ids.add(id);
    return { ...selection, ids };
  }
  const excluded = new Set(selection.excluded);
  if (excluded.has(id)) excluded.delete(id); else excluded.add(id);
  return { ...selection, excluded };
}

/** The header checkbox: select (or deselect) every row of the current page, and only those. */
export function togglePage(selection, pageIds) {
  const all = pageIds.length > 0 && pageIds.every((id) => isSelected(selection, id));
  if (selection.mode === 'ids') {
    const ids = new Set(selection.ids);
    pageIds.forEach((id) => (all ? ids.delete(id) : ids.add(id)));
    return { ...selection, ids };
  }
  const excluded = new Set(selection.excluded);
  pageIds.forEach((id) => (all ? excluded.add(id) : excluded.delete(id)));
  return { ...selection, excluded };
}

/** Explicit ids added to an 'ids' selection (a CSV import, Prospecting's picks). */
export function withIds(selection, ids) {
  const base = selection.mode === 'ids' ? selection.ids : new Set();
  return { mode: 'ids', ids: new Set([...base, ...ids]) };
}

/** What POST /api/campaigns gets for this selection. */
export function selectionBody(selection) {
  if (selection.mode === 'ids') return { prospect_ids: [...selection.ids] };
  return {
    prospect_filters: { ...selection.filters, leads_only: true, ...(selection.first ? { first: selection.first } : {}) },
    exclude_ids: [...selection.excluded],
  };
}

/** Page numbers with gaps: [1, '…', 4, 5, 6, '…', 20]. */
export function pageList(current, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out = [1];
  const from = Math.max(2, current - 1);
  const to = Math.min(pages - 1, current + 1);
  if (from > 2) out.push('…');
  for (let p = from; p <= to; p += 1) out.push(p);
  if (to < pages - 1) out.push('…');
  out.push(pages);
  return out;
}
