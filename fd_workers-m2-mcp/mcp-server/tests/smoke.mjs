// Manual smoke run against a local platform: node tests/smoke.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'smoke', version: '1' });
await client.connect(
  new StdioClientTransport({
    command: 'node',
    args: ['src/server.js'],
    env: { ...process.env, LM_URL: 'http://localhost:3000', LM_USER: 'dispatch@lastmile.pk', LM_PASSWORD: 'Password123!' },
  }),
);
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  const t = r.content?.[0]?.text ?? '';
  let shown = t;
  try {
    const j = JSON.parse(t);
    shown = JSON.stringify(Array.isArray(j) ? { count: j.length, first: j.slice(0, 2) } : j).slice(0, 600);
  } catch {}
  console.log(`\n## ${name} ${JSON.stringify(args)}${r.isError ? '  [ERROR]' : ''}\n${shown}`);
  try { return JSON.parse(t); } catch { return t; }
};

const all = await call('search_shipments', {});
await call('search_shipments', { zone: 'north', status: 'booked', unassigned: true });
const wd = '2026-12-09';
await call('search_shipments', { zone: 'north', work_date: wd });
await call('get_shipment', { shipment_id: 'SHP-000001' });
await call('quote_price', { merchant_id: 'MER-0001', postcode: '54010', weight_kg: 1.15, length_cm: 20, width_cm: 15, height_cm: 10, cod: '2027.50' });
await call('quote_price', { merchant_id: 'MER-0001', postcode: '54010', weight_kg: 1, length_cm: 20, width_cm: 15, height_cm: 10, cod: '1.234' });
const b1 = await call('book_shipment', { merchant_id: 'MER-0001', merchant_ref: 'SMOKE-1', recipient_name: 'Ali', recipient_phone: '03001234567', address: '1 Test Road', postcode: '54010', weight_kg: 0.29, length_cm: 10, width_cm: 10, height_cm: 10, cod: 0.29 });
await call('book_shipment', { merchant_id: 'MER-0001', merchant_ref: 'SMOKE-1', recipient_name: 'Ali', recipient_phone: '03001234567', address: '1 Test Road', postcode: '54010', weight_kg: 0.29, length_cm: 10, width_cm: 10, height_cm: 10 });
await call('list_couriers', { zone: 'north' });
await call('list_couriers', { zone: 'north', available_on: wd });
const target = (Array.isArray(all) ? all : []).find((s) => s.zone === 'north' && ['booked', 'attempted'].includes(s.status) && !s.courier_id && !s.on_hold);
if (target) {
  const sug = await call('suggest_courier', { shipment_id: target.id });
  if (sug?.courier_id) await call('assign_shipment', { shipment_id: target.id, courier_id: sug.courier_id });
}
await call('assign_shipment', { shipment_id: 'SHP-000001', courier_id: 'CR-0001' });
await call('dispatch_zone', { zone: 'north', date: wd });
await call('dispatch_zone', { zone: 'north', date: wd, dry_run: true });
await call('dispatch_zone', { zone: 'south', date: wd, confirm: true });
const cs = await call('list_couriers', { zone: 'south' });
if (Array.isArray(cs) && cs[0]) await call('courier_day', { courier_id: cs[0].id, date: wd });
await call('cod_summary', { date: '2026-12-08' });
await call('cod_summary', { date: '2026-12-08', zone: 'north' });
await client.close();
