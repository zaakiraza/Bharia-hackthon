// Operations command line. Works on the database file directly (stop the server for write commands).
//   node scripts/lm-admin.mjs <command> [args]
// Commands:
//   users [role]                         list users
//   create-user <email> <role> <name>    create a user and print a one-time password
//   reset-password <email>               set a new random password and end their sessions
//   unlock <email>                       clear failed sign-ins (lockout)
//   run-job <name>                       run a scheduled job now
//   backup <file>                        consistent copy of the database
//   stats                                row counts of the main tables
import crypto from 'node:crypto';
import path from 'node:path';
import { openDb, migrate } from '../server/lib/db.js';
import { createContext } from '../server/context.js';
import { hashPassword } from '../server/lib/crypto.js';
import { nextId } from '../server/lib/ids.js';

const ROLES = [
  'admin',
  'dispatcher',
  'finance',
  'support',
  'merchant',
  'merchant_admin',
  'courier',
];
const [cmd, ...args] = process.argv.slice(2);
const file = path.resolve(process.env.LM_DB ?? 'data/lastmile.db');
const db = openDb(file);
migrate(db);
const ctx = createContext({
  db,
  config: { storageDir: path.join(path.dirname(file), 'files'), log: console },
});
const password = () => crypto.randomBytes(9).toString('base64url') + '9!';

const commands = {
  users(role) {
    const rows = db
      .prepare(
        `SELECT id, email, role, active, merchant_id, courier_id FROM users ${role ? 'WHERE role = ?' : ''} ORDER BY role, email`,
      )
      .all(...(role ? [role] : []));
    console.table(rows);
  },
  'create-user'(email, role, ...name) {
    if (!email || !ROLES.includes(role) || !name.length)
      throw new Error(`usage: create-user <email> <${ROLES.join('|')}> <name>`);
    if (['merchant', 'merchant_admin', 'courier'].includes(role))
      throw new Error(
        'Create merchant and courier users in the app, where they are linked to their merchant or courier',
      );
    const pw = password();
    const id = nextId(db, 'users');
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO users (id, email, name, password_hash, role, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    ).run(id, email.toLowerCase(), name.join(' '), hashPassword(pw), role, now, now);
    console.log(`Created ${id} ${email} (${role}). One-time password: ${pw}`);
  },
  'reset-password'(email) {
    const u = db.prepare('SELECT id FROM users WHERE email = ?').get(String(email).toLowerCase());
    if (!u) throw new Error('No such user');
    const pw = password();
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?',
    ).run(hashPassword(pw), now, u.id);
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
      now,
      u.id,
    );
    console.log(`New password for ${email}: ${pw} (they must change it after signing in)`);
  },
  unlock(email) {
    const n = db
      .prepare('DELETE FROM login_attempts WHERE email = ? AND ok = 0')
      .run(String(email).toLowerCase()).changes;
    console.log(`Cleared ${n} failed sign-ins for ${email}`);
  },
  async 'run-job'(name) {
    const { runJob, JOBS } = await import('../server/modules/jobs/service.js');
    if (!JOBS[name]) throw new Error(`Jobs: ${Object.keys(JOBS).join(', ')}`);
    console.log(await runJob(ctx, name, 'manual'));
  },
  async backup(out) {
    if (!out) throw new Error('usage: backup <file>');
    await db.backup(path.resolve(out));
    console.log(`Backed up to ${path.resolve(out)}`);
  },
  stats() {
    for (const t of [
      'merchants',
      'couriers',
      'shipments',
      'invoices',
      'tickets',
      'pickups',
      'claims',
      'settlements',
    ]) {
      console.log(t.padEnd(12), db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n);
    }
  },
};

if (!commands[cmd]) {
  console.log('Commands: users, create-user, reset-password, unlock, run-job, backup, stats');
  process.exit(cmd ? 1 : 0);
}
try {
  await commands[cmd](...args);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
