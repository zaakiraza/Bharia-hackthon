// Row selection on list screens (handbook section 54).
export const FILTER_FREE_KEYS = ['page', 'sort'];

export const toggleOne = (sel, id, on) => (on ? (sel.includes(id) ? sel : [...sel, id]) : sel.filter((x) => x !== id));

export const pageFullySelected = (sel, pageIds) => pageIds.length > 0 && pageIds.every((id) => sel.includes(id));

/** The header checkbox: adds or removes the current page's rows only. */
export const togglePage = (sel, pageIds, on) =>
  on ? [...new Set([...sel, ...pageIds])] : sel.filter((id) => !pageIds.includes(id));

/** Changing a filter clears the selection; changing only the page or the sort keeps it. */
export const afterChange = (sel, patch) => (Object.keys(patch).every((k) => FILTER_FREE_KEYS.includes(k)) ? sel : []);

/** After a bulk action: rows that worked are unticked, rows that failed stay ticked. */
export const afterBulk = (sel, result) => {
  const worked = new Set((result?.results ?? []).filter((r) => r.ok).map((r) => r.id));
  return sel.filter((id) => !worked.has(id));
};

/** Filters and sort that a saved view stores (never the page). */
export const viewQuery = (f) => Object.fromEntries(Object.entries(f).filter(([k, v]) => k !== 'page' && v));
