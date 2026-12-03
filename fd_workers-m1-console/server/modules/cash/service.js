// Depot safes, bank deposits and statement matching. Handbook section 31.
import { conflict, badRequest, notFound, HttpError } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { pktDate } from '../../lib/time.js';
import { parseCsvObjects } from '../../lib/csv.js';
import { parseRupees } from '../../lib/money.js';
import { reconciliation } from '../cod/service.js';

export const SAFE_LIMIT_PAISA = 200000000;
export const MISSING_AFTER_WORKING_DAYS = 3;

export function safeBalance(ctx, depot) {
  const handed = ctx.db
    .prepare(
      'SELECT COALESCE(SUM(h.amount_paisa), 0) v FROM cash_handovers h JOIN couriers c ON c.id = h.courier_id WHERE c.zone = ?',
    )
    .get(depot).v;
  const deposited = ctx.db
    .prepare('SELECT COALESCE(SUM(amount_paisa), 0) v FROM deposits WHERE depot = ?')
    .get(depot).v;
  return {
    depot,
    handed_paisa: handed,
    deposited_paisa: deposited,
    balance_paisa: handed - deposited,
    over_limit: handed - deposited > SAFE_LIMIT_PAISA,
  };
}

export function undeposited(ctx, depot) {
  return ctx.db
    .prepare(
      `SELECT h.*, c.name AS courier_name FROM cash_handovers h JOIN couriers c ON c.id = h.courier_id
       WHERE c.zone = ? AND h.deposit_id IS NULL ORDER BY h.date, h.id`,
    )
    .all(depot);
}

/** Handovers of a courier-day can be deposited only when that courier-day reconciles. */
function reconciled(ctx, courierId, date) {
  const r = reconciliation(ctx, date, courierId).rows[0];
  return !r || r.status === 'matched';
}

export function createDeposit(ctx, req, { depot, slip_number, handover_ids, deposited_on }) {
  handover_ids = [...new Set(handover_ids)]; // a handover can be deposited only once (handbook 31)
  if (!handover_ids.length) throw badRequest('Choose the handovers in this deposit');
  return ctx.db.transaction(() => {
    if (ctx.db.prepare('SELECT 1 FROM deposits WHERE slip_number = ?').get(slip_number))
      throw conflict('That deposit slip is already recorded');
    let amount = 0;
    for (const id of handover_ids) {
      const h = ctx.db
        .prepare(
          'SELECT h.*, c.zone FROM cash_handovers h JOIN couriers c ON c.id = h.courier_id WHERE h.id = ?',
        )
        .get(id);
      if (!h) throw badRequest(`Unknown handover ${id}`);
      if (h.zone !== depot)
        throw new HttpError(422, 'wrong_depot', `Handover ${id} belongs to the ${h.zone} depot`);
      if (h.deposit_id) throw conflict(`Handover ${id} is already in deposit ${h.deposit_id}`);
      if (!reconciled(ctx, h.courier_id, h.date))
        throw new HttpError(
          422,
          'not_reconciled',
          `Cash for ${h.courier_id} on ${h.date} does not reconcile yet`,
        );
      amount += h.amount_paisa;
    }
    const bal = safeBalance(ctx, depot).balance_paisa;
    if (amount > bal) throw conflict('The deposit is more than the cash in the safe');
    const id = nextId(ctx.db, 'deposits');
    ctx.db
      .prepare(
        `INSERT INTO deposits (id, depot, slip_number, amount_paisa, deposited_on, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        id,
        depot,
        slip_number,
        amount,
        deposited_on ?? pktDate(ctx.now()),
        req.user.id,
        ctx.nowIso(),
      );
    const upd = ctx.db.prepare('UPDATE cash_handovers SET deposit_id = ? WHERE id = ?');
    for (const hid of handover_ids) upd.run(id, hid);
    audit(ctx, req, {
      action: 'deposit.create',
      entity: 'deposit',
      entityId: id,
      after: { depot, slip_number, amount_paisa: amount, handovers: handover_ids.length },
    });
    return getDeposit(ctx, id);
  })();
}

export function getDeposit(ctx, id) {
  const d = ctx.db.prepare('SELECT * FROM deposits WHERE id = ?').get(id);
  if (!d) throw notFound('Deposit');
  d.handovers = ctx.db
    .prepare(
      'SELECT h.*, c.name AS courier_name FROM cash_handovers h JOIN couriers c ON c.id = h.courier_id WHERE h.deposit_id = ? ORDER BY h.date, h.id',
    )
    .all(id);
  d.bank_line = d.bank_line_id
    ? ctx.db.prepare('SELECT * FROM bank_lines WHERE id = ?').get(d.bank_line_id)
    : null;
  return d;
}

/** Upload a bank statement CSV (date,reference,amount) and match deposits by slip number and exact amount. */
export function uploadStatement(ctx, req, csv) {
  const rows = parseCsvObjects(csv);
  if (!rows.length) throw badRequest('The statement has no lines');
  if (!['date', 'reference', 'amount'].every((k) => k in rows[0]))
    throw badRequest('The statement needs the columns date, reference, amount');
  const statementId = `BS-${Date.now().toString(36).toUpperCase()}`;
  const out = {
    statement_id: statementId,
    lines: rows.length,
    matched: [],
    unmatched: [],
    errors: [],
  };
  ctx.db.transaction(() => {
    for (const r of rows) {
      let amount;
      try {
        amount = parseRupees(r.amount);
      } catch {
        out.errors.push({ line: r._line, error: 'amount is not a number' });
        continue;
      }
      const ins = ctx.db
        .prepare(
          'INSERT INTO bank_lines (statement_id, date, reference, amount_paisa, uploaded_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(statementId, r.date, r.reference, amount, ctx.nowIso());
      const dep = ctx.db
        .prepare(`SELECT * FROM deposits WHERE slip_number = ? AND status != 'confirmed'`)
        .get(r.reference);
      if (dep && dep.amount_paisa === amount) {
        ctx.db
          .prepare(`UPDATE deposits SET status = 'confirmed', bank_line_id = ? WHERE id = ?`)
          .run(ins.lastInsertRowid, dep.id);
        ctx.db
          .prepare('UPDATE bank_lines SET deposit_id = ? WHERE id = ?')
          .run(dep.id, ins.lastInsertRowid);
        out.matched.push({ line: r._line, deposit_id: dep.id });
      } else {
        out.unmatched.push({
          line: r._line,
          reference: r.reference,
          amount_paisa: amount,
          reason: dep ? 'amount differs' : 'no deposit with this slip number',
        });
      }
    }
  })();
  audit(ctx, req, {
    action: 'bank.statement',
    entity: 'bank_statement',
    entityId: statementId,
    after: { lines: rows.length, matched: out.matched.length },
  });
  return out;
}

/** Pending deposits not on a statement within 3 working days become `missing`. */
export function flagMissing(ctx) {
  const cal = ctx.calendar();
  const today = pktDate(ctx.now());
  let n = 0;
  for (const d of ctx.db.prepare(`SELECT * FROM deposits WHERE status = 'pending'`).all()) {
    let day = d.deposited_on;
    for (let i = 0; i < MISSING_AFTER_WORKING_DAYS; i++) day = cal.nextWorkingDay(day);
    if (today > day) {
      ctx.db.prepare(`UPDATE deposits SET status = 'missing' WHERE id = ?`).run(d.id);
      n++;
    }
  }
  return { flagged: n };
}
