import { badRequest } from './errors.js';

export function pageParams(query, { maxPer = 100, defPer = 25 } = {}) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const per = query.per_page === undefined ? defPer : Number(query.per_page);
  if (!Number.isInteger(page) || page < 1) throw badRequest('page must be a whole number from 1');
  if (!Number.isInteger(per) || per < 1 || per > maxPer)
    throw badRequest(`per_page must be 1 to ${maxPer}`);
  return { page, per, limit: per, offset: (page - 1) * per };
}

/**
 * Run a paged query. `sql` must select rows with WHERE already built; `order` must be a total order
 * (end with a unique column) so pages never overlap.
 */
export function paged(db, { select, from, where = '', params = [], order }, query, opts) {
  const { page, per, limit, offset } = pageParams(query, opts);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM ${from} ${where}`).get(...params).n;
  const items = db
    .prepare(`SELECT ${select} FROM ${from} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  return { items, page, per_page: per, total };
}

/** Build a sort clause from a whitelist: sort=-created_at -> "created_at DESC". */
export function sortClause(sort, allowed, fallback, tiebreak) {
  let clause = fallback;
  if (sort) {
    const desc = sort.startsWith('-');
    const col = desc ? sort.slice(1) : sort;
    if (!allowed.includes(col)) throw badRequest(`cannot sort by ${col}`);
    clause = `${col} ${desc ? 'DESC' : 'ASC'}`;
  }
  // A total order is needed so pages never overlap or skip rows.
  if (tiebreak && clause !== tiebreak) clause = `${clause}, ${tiebreak}`;
  return clause;
}
