import { useApi, useQueryState } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { qs } from '../lib/api.js';
import { Page, ErrorBox, Loading, Stat, Table, Money, Select } from '../components/ui.jsx';
import { todayPkt, addDays, label, rupees } from '../lib/format.js';

function Trend({ days }) {
  const max = Math.max(1, ...days.map((d) => d.shipments));
  const w = 640;
  const h = 160;
  const step = w / Math.max(1, days.length - 1);
  const line = (key) =>
    days
      .map((d, i) => `${(i * step).toFixed(1)},${(h - (d[key] / max) * (h - 10)).toFixed(1)}`)
      .join(' ');
  return (
    <svg
      viewBox={`0 0 ${w} ${h + 20}`}
      className="card"
      style={{ width: '100%' }}
      role="img"
      aria-label="Shipments and deliveries by day"
    >
      <polyline points={line('shipments')} fill="none" stroke="#94a3b8" strokeWidth="2" />
      <polyline points={line('delivered')} fill="none" stroke="#16a34a" strokeWidth="2" />
      {days.map(
        (d, i) =>
          i % Math.ceil(days.length / 8) === 0 && (
            <text key={d.date} x={i * step} y={h + 16} fontSize="10" fill="currentColor">
              {d.date.slice(5)}
            </text>
          ),
      )}
    </svg>
  );
}

export default function Analytics() {
  const { user } = useAuth();
  const staff = hasRole(user, 'admin', 'finance', 'dispatcher');
  const [f, setF] = useQueryState({
    from: addDays(todayPkt(), -29),
    to: todayPkt(),
    merchant_id: '',
  });
  const merchants = useApi(staff ? '/merchants?per_page=100' : null);
  const ready = !staff || f.merchant_id;
  const { data, error, loading } = useApi(ready ? `/analytics/merchant${qs(f)}` : null);
  return (
    <Page
      title="Analytics"
      actions={
        <>
          {staff && (
            <Select
              value={f.merchant_id}
              onChange={(merchant_id) => setF({ merchant_id })}
              placeholder="Choose a merchant…"
              options={(merchants.data?.items ?? []).map((m) => ({ value: m.id, label: m.name }))}
            />
          )}
          <input type="date" value={f.from} onChange={(e) => setF({ from: e.target.value })} />
          <input type="date" value={f.to} onChange={(e) => setF({ to: e.target.value })} />
        </>
      }
    >
      <ErrorBox error={error} />
      {!ready ? (
        <p className="muted">Choose a merchant.</p>
      ) : loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <div className="stats">
              <Stat label="Shipments" value={data.totals.shipments} />
              <Stat label="Delivered" value={`${data.totals.success_pct ?? '—'}%`} tone="green" />
              <Stat
                label="First-attempt deliveries"
                value={`${data.totals.first_attempt_pct ?? '—'}%`}
              />
              <Stat label="On time" value={`${data.totals.on_time_pct ?? '—'}%`} />
              <Stat
                label="COD collected"
                value={<Money paisa={data.totals.cod_collected_paisa} />}
              />
              <Stat label="Shipping spend" value={<Money paisa={data.totals.spend_paisa} />} />
            </div>
            <Trend days={data.days} />
            <p className="muted small">Grey: shipments promised that day. Green: delivered.</p>
            <div className="grid2">
              <section className="card">
                <h2>By zone</h2>
                <Table
                  rowKey="zone"
                  rows={data.zones}
                  columns={[
                    { label: 'Zone', render: (z) => label(z.zone) },
                    { label: 'Shipments', key: 'shipments', num: true },
                    { label: 'Delivered', key: 'delivered', num: true },
                  ]}
                />
              </section>
              <section className="card">
                <h2>Busiest days</h2>
                <Table
                  rowKey="date"
                  rows={[...data.days].sort((a, b) => b.shipments - a.shipments).slice(0, 7)}
                  columns={[
                    { label: 'Day', key: 'date' },
                    { label: 'Shipments', key: 'shipments', num: true },
                    { label: 'COD', num: true, render: (d) => rupees(d.cod_paisa) },
                  ]}
                />
              </section>
            </div>
          </>
        )
      )}
    </Page>
  );
}
