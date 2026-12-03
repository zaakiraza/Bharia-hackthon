import { useNavigate, useParams } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { qs, download, post, del } from '../lib/api.js';
import { useState } from 'react';
import { Page, Tabs, Table, ErrorBox, Loading, Money, Select } from '../components/ui.jsx';
import { todayPkt, addDays, label, ZONES } from '../lib/format.js';

const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);

function Bars({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.shipments));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div
          key={r.date}
          className="bar"
          title={`${r.date}: ${r.on_time} of ${r.delivered} on time`}
        >
          <div className="fill" style={{ height: `${(r.shipments / max) * 100}%` }}>
            <div
              className="ok"
              style={{ height: `${r.delivered ? (r.on_time / r.shipments) * 100 : 0}%` }}
            />
          </div>
          <span>{r.date.slice(8)}</span>
        </div>
      ))}
    </div>
  );
}

function Schedules() {
  const list = useApi('/exports/schedules');
  const [f, setF] = useState({ report: 'revenue', recipients: '' });
  const a = useAction();
  return (
    <section className="card">
      <h2>Weekly report emails</h2>
      <p className="muted small">
        Every Monday at 07:30 the chosen report for the week before is emailed as CSV.
      </p>
      <ErrorBox error={a.error} />
      <Table
        rows={(list.data ?? []).filter((x) => x.active)}
        empty="No scheduled reports."
        columns={[
          { label: 'Report', render: (x) => label(x.report) },
          { label: 'To', key: 'recipients' },
          { label: 'Last sent for week', key: 'last_sent_week' },
          {
            label: '',
            render: (x) => (
              <button
                className="link danger"
                onClick={() =>
                  a.run(async () => {
                    await del(`/exports/schedules/${x.id}`);
                    list.reload();
                  })
                }
              >
                Stop
              </button>
            ),
          },
        ]}
      />
      <div className="row">
        <Select
          value={f.report}
          onChange={(report) => setF({ ...f, report })}
          options={['revenue', 'zones']}
        />
        <input
          placeholder="a@lastmile.pk, b@lastmile.pk"
          value={f.recipients}
          onChange={(e) => setF({ ...f, recipients: e.target.value })}
        />
        <button
          disabled={!f.recipients || a.busy}
          onClick={() =>
            a.run(async () => {
              await post('/exports/schedules', f);
              setF({ ...f, recipients: '' });
              list.reload();
            })
          }
        >
          Schedule
        </button>
      </div>
    </section>
  );
}

export default function Reports() {
  const { tab = 'zones' } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useQueryState({
    from: addDays(todayPkt(), -14),
    to: addDays(todayPkt(), -1),
    zone: '',
  });
  const fin = hasRole(user, 'admin', 'finance');
  const path = {
    zones: '/reports/zones',
    'on-time': '/reports/on-time',
    revenue: '/reports/revenue',
    failures: '/analytics/failure-reasons',
    couriers: '/analytics/courier-performance',
    pickups: '/analytics/pickups',
    cod: '/reports/cod-ageing',
  }[tab];
  const query =
    tab === 'cod'
      ? ''
      : qs({
          from: f.from,
          to: f.to,
          zone: ['on-time', 'failures', 'couriers'].includes(tab) ? f.zone : undefined,
        });
  const { data, error, loading } = useApi(`${path}${query}`);
  const a = useAction();
  const tabs = [
    { id: 'zones', label: 'Zone performance' },
    { id: 'on-time', label: 'On-time by day' },
    fin && { id: 'revenue', label: 'Revenue' },
    fin && { id: 'cod', label: 'COD ageing' },
    { id: 'failures', label: 'Failure reasons' },
    { id: 'couriers', label: 'Courier performance' },
    { id: 'pickups', label: 'Pickups' },
  ].filter(Boolean);
  return (
    <Page
      title="Reports"
      actions={
        <>
          {tab !== 'cod' && (
            <>
              <input type="date" value={f.from} onChange={(e) => setF({ from: e.target.value })} />
              <input type="date" value={f.to} onChange={(e) => setF({ to: e.target.value })} />
            </>
          )}
          {['on-time', 'failures', 'couriers'].includes(tab) && (
            <Select
              value={f.zone}
              onChange={(zone) => setF({ zone })}
              options={ZONES}
              placeholder="All zones"
            />
          )}
          <button
            disabled={a.busy || tab === 'pickups'}
            onClick={() =>
              a.run(() => download(`${path}${query}${query ? '&' : '?'}format=csv`, `${tab}.csv`))
            }
          >
            Download CSV
          </button>
        </>
      }
    >
      <Tabs
        tabs={tabs}
        active={tab}
        onChange={(t) => nav(`/reports/${t}?${new URLSearchParams(window.location.search)}`)}
      />
      <p className="muted small">
        Days are PKT. On time = delivered on or before the promised day (and inside the time window
        when one was booked).
      </p>
      <ErrorBox error={error || a.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            {tab === 'zones' && (
              <Table
                rowKey="zone"
                rows={[...data.zones, { ...data.total, zone: 'total', name: 'All zones' }]}
                columns={[
                  { label: 'Zone', key: 'name' },
                  { label: 'Shipments', key: 'shipments', num: true },
                  { label: 'Delivered', key: 'delivered', num: true },
                  { label: 'On time', key: 'on_time', num: true },
                  { label: 'On time %', num: true, render: (r) => pct(r.on_time_pct) },
                  { label: 'With failed attempt', key: 'with_failed_attempt', num: true },
                  { label: 'Returned', key: 'returned', num: true },
                  { label: 'Open', key: 'open', num: true },
                ]}
              />
            )}
            {tab === 'on-time' && (
              <>
                <Bars rows={data.days} />
                <Table
                  rowKey="date"
                  rows={data.days}
                  columns={[
                    { label: 'Day', key: 'date' },
                    { label: 'Shipments', key: 'shipments', num: true },
                    { label: 'Delivered', key: 'delivered', num: true },
                    { label: 'On time %', num: true, render: (r) => pct(r.on_time_pct) },
                  ]}
                />
              </>
            )}
            {tab === 'revenue' && (
              <Table
                rowKey="merchant_id"
                rows={data.merchants}
                columns={[
                  { label: 'Merchant', key: 'merchant_name' },
                  { label: 'Shipments', key: 'shipments', num: true },
                  {
                    label: 'Revenue (ex tax)',
                    num: true,
                    render: (m) => <Money paisa={m.revenue_paisa} />,
                  },
                  {
                    label: 'At current rates',
                    num: true,
                    render: (m) => <Money paisa={m.at_current_rates_paisa} />,
                  },
                  { label: 'Change', num: true, render: (m) => pct(m.change_pct) },
                ]}
              />
            )}
            {tab === 'failures' && (
              <Table
                rowKey="reason"
                rows={data.reasons}
                empty="No failed attempts in this range."
                columns={[
                  { label: 'Reason', render: (r) => label(r.reason) },
                  { label: 'Attempts', key: 'attempts', num: true },
                  { label: 'Shipments', key: 'shipments', num: true },
                ]}
              />
            )}
            {tab === 'couriers' && (
              <Table
                rowKey="courier_id"
                rows={data.couriers}
                columns={[
                  { label: 'Courier', key: 'name' },
                  { label: 'Zone', render: (c) => label(c.zone) },
                  { label: 'Delivered', key: 'delivered', num: true },
                  { label: 'Failed', key: 'failed', num: true },
                  { label: 'Success', num: true, render: (c) => pct(c.success_pct) },
                  { label: 'On time', num: true, render: (c) => pct(c.on_time_pct) },
                  { label: 'COD', num: true, render: (c) => <Money paisa={c.cod_paisa} /> },
                ]}
              />
            )}
            {tab === 'pickups' && (
              <Table
                rowKey="zone"
                rows={data.zones}
                columns={[
                  { label: 'Zone', render: (z) => label(z.zone) },
                  { label: 'Pickups', key: 'pickups', num: true },
                  { label: 'Done', key: 'done', num: true },
                  { label: 'Missed', key: 'missed', num: true },
                  { label: 'Cancelled', key: 'cancelled', num: true },
                  { label: 'Parcels expected', key: 'expected', num: true },
                  { label: 'Parcels collected', key: 'parcels', num: true },
                ]}
              />
            )}
            {tab === 'cod' && (
              <Table
                rowKey={(r) => `${r.courier_id}${r.date}`}
                rows={data.rows}
                empty="All collected cash has been handed over."
                columns={[
                  { label: 'Courier', key: 'courier_name' },
                  { label: 'Zone', render: (r) => label(r.zone) },
                  { label: 'Day', key: 'date' },
                  { label: 'Days open', key: 'days', num: true },
                  {
                    label: 'Not handed over',
                    num: true,
                    render: (r) => <Money paisa={r.open_paisa} />,
                  },
                ]}
              />
            )}
          </>
        )
      )}
      {fin && <Schedules />}
    </Page>
  );
}
