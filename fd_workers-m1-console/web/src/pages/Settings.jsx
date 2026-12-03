import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useApi, useAction, useUnsavedGuard } from '../lib/hooks.js';
import { api, put, post, del } from '../lib/api.js';
import { Page, Tabs, Table, ErrorBox, Loading, Field } from '../components/ui.jsx';
import { label, rupees } from '../lib/format.js';
import Jobs from './Jobs.jsx';
import Health from './Health.jsx';

function DispatchRules() {
  const { data, reload } = useApi('/dispatch/rules');
  const a = useAction();
  const save = (id, patch) =>
    a.run(async () => {
      await put(`/dispatch/rules/${id}`, patch);
      reload();
    });
  return (
    <section className="card">
      <h2>Auto-dispatch rules</h2>
      <p className="muted small">
        The most specific enabled rule for a zone applies; the rule without a zone is the default.
      </p>
      <ErrorBox error={a.error} />
      <Table
        rows={data}
        columns={[
          { label: 'Rule', key: 'name' },
          { label: 'Zone', render: (r) => (r.zone ? label(r.zone) : 'All zones') },
          {
            label: 'On',
            render: (r) => (
              <input
                type="checkbox"
                aria-label={`Enable ${r.name}`}
                checked={!!r.enabled}
                onChange={(e) => save(r.id, { enabled: e.target.checked })}
              />
            ),
          },
          {
            label: 'Priority first',
            render: (r) => (
              <input
                type="checkbox"
                aria-label={`Priority first for ${r.name}`}
                checked={!!r.priority_first}
                onChange={(e) => save(r.id, { priority_first: e.target.checked })}
              />
            ),
          },
          {
            label: 'Max stops per courier',
            render: (r) => (
              <input
                style={{ width: 70 }}
                defaultValue={r.max_per_courier}
                onBlur={(e) =>
                  Number(e.target.value) !== r.max_per_courier &&
                  save(r.id, { max_per_courier: Number(e.target.value) })
                }
              />
            ),
          },
        ]}
      />
    </section>
  );
}

const GROUPS = [
  ['Booking', ['cutoff_standard', 'cutoff_express', 'dedupe_window_min', 'cod_hold_paisa']],
  ['Delivery', ['max_attempts', 'service_min_stop', 'service_min_cod', 'priority_min_rating']],
  [
    'Money',
    [
      'tax_bp',
      'returns_fee_bp',
      'payout_stop_paisa',
      'payout_failed_paisa',
      'payout_bonus_bp',
      'payout_bonus_threshold_bp',
      'payout_late_penalty_paisa',
      'payout_late_minutes',
    ],
  ],
  ['Support', ['sla_first_response_min', 'sla_resolution_days', 'business_open', 'business_close']],
  [
    'Security',
    [
      'lockout_attempts',
      'lockout_window_min',
      'reset_ttl_min',
      'access_ttl_min',
      'refresh_ttl_days',
      'refresh_grace_s',
    ],
  ],
  ['Messages and leave', ['outbox_max_attempts', 'leave_allowance_days']],
];
const hint = (k, v) =>
  k.endsWith('_paisa')
    ? `${rupees(Number(v))} PKR`
    : k.endsWith('_bp')
      ? `${Number(v) / 100}%`
      : '';

function SettingsForm() {
  const { data, error, reload } = useApi('/settings');
  const [f, setF] = useState(null);
  const a = useAction();
  useEffect(() => {
    if (data) setF(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])));
  }, [data]);
  const changed = f && data ? Object.keys(f).filter((k) => f[k] !== String(data[k])) : [];
  useUnsavedGuard(changed.length > 0);
  if (error) return <ErrorBox error={error} />;
  if (!f) return <Loading />;
  const save = () =>
    a.run(async () => {
      const body = {};
      for (const k of changed) body[k] = typeof data[k] === 'number' ? Number(f[k]) : f[k];
      await put('/settings', body);
      reload();
    });
  return (
    <div>
      <ErrorBox error={a.error} />
      {GROUPS.map(([g, keys]) => (
        <section className="card" key={g}>
          <h2>{g}</h2>
          <div className="grid2">
            {keys.map((k) => (
              <Field key={k} label={label(k)} hint={hint(k, f[k])}>
                <input value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              </Field>
            ))}
          </div>
        </section>
      ))}
      <button className="primary" disabled={!changed.length || a.busy} onClick={save}>
        Save {changed.length || ''} changes
      </button>
    </div>
  );
}

function Flags() {
  const { data, reload } = useApi('/flags');
  const a = useAction();
  return (
    <Table
      rowKey="key"
      rows={data}
      columns={[
        { label: 'Flag', key: 'key' },
        { label: 'What it does', key: 'description' },
        {
          label: 'On',
          render: (x) => (
            <input
              type="checkbox"
              checked={x.enabled}
              onChange={(e) =>
                a.run(async () => {
                  await put(`/flags/${x.key}`, { enabled: e.target.checked });
                  reload();
                })
              }
            />
          ),
        },
      ]}
    />
  );
}

function Holidays() {
  const year = new Date().getFullYear();
  const [y, setY] = useState(String(year));
  const { data, reload } = useApi(`/holidays?year=${y}`);
  const [f, setF] = useState({ date: '', name: '' });
  const a = useAction();
  return (
    <section className="card">
      <div className="row">
        <h2>Public holidays</h2>
        <input value={y} onChange={(e) => setY(e.target.value)} style={{ width: 80 }} />
      </div>
      <p className="muted small">
        Holidays are not working days: no same-day promise, SLA clocks pause, leave does not count
        them.
      </p>
      <ErrorBox error={a.error} />
      <Table
        rowKey="date"
        rows={data}
        columns={[
          { label: 'Date', key: 'date' },
          { label: 'Name', key: 'name' },
          {
            label: '',
            render: (h) => (
              <button
                className="link danger"
                onClick={() =>
                  a.run(async () => {
                    await del(`/holidays/${h.date}`);
                    reload();
                  })
                }
              >
                Remove
              </button>
            ),
          },
        ]}
      />
      <div className="row">
        <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <input
          placeholder="Name"
          value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value })}
        />
        <label className="button">
          Import CSV
          <input
            type="file"
            accept=".csv,text/csv"
            hidden
            onChange={(e) =>
              e.target.files?.[0] &&
              a.run(async () => {
                await api('/holidays/import', {
                  method: 'POST',
                  body: await e.target.files[0].text(),
                  headers: { 'Content-Type': 'text/csv' },
                });
                reload();
              })
            }
          />
        </label>
        <button
          disabled={!f.date || !f.name}
          onClick={() =>
            a.run(async () => {
              await post('/holidays', f);
              setF({ date: '', name: '' });
              reload();
            })
          }
        >
          Add holiday
        </button>
      </div>
    </section>
  );
}

export default function Settings() {
  const { tab = 'general' } = useParams();
  const nav = useNavigate();
  return (
    <Page title="Settings">
      <Tabs
        tabs={[
          { id: 'general', label: 'Business rules' },
          { id: 'holidays', label: 'Holidays' },
          { id: 'flags', label: 'Feature flags' },
          { id: 'jobs', label: 'Jobs' },
          { id: 'health', label: 'System health' },
          { id: 'dispatch', label: 'Dispatch rules' },
        ]}
        active={tab}
        onChange={(t) => nav(`/settings${t === 'general' ? '' : `/${t}`}`)}
      />
      {tab === 'general' && <SettingsForm />}
      {tab === 'holidays' && <Holidays />}
      {tab === 'flags' && <Flags />}
      {tab === 'jobs' && <Jobs />}
      {tab === 'health' && <Health />}
      {tab === 'dispatch' && <DispatchRules />}
    </Page>
  );
}
