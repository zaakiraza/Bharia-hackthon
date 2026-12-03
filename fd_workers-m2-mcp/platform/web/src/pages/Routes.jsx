import { Link, useNavigate } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, qs } from '../lib/api.js';
import { Page, Table, Badge, ErrorBox, Loading, Select } from '../components/ui.jsx';
import { ZONES, todayPkt, label } from '../lib/format.js';

export default function RoutesPage() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useQueryState({ date: todayPkt(), zone: '' });
  const routes = useApi(`/routes${qs(f)}`);
  const ops = hasRole(user, 'admin', 'dispatcher');
  const couriers = useApi(
    ops && f.zone ? `/couriers${qs({ zone: f.zone, per_page: 100, date: f.date })}` : null,
  );
  const a = useAction();
  const build = (courierId) =>
    a.run(async () => {
      const r = await post('/routes/build', { courier_id: courierId, date: f.date });
      nav(`/routes/${r.id}`);
    });
  const planned = new Set((routes.data ?? []).map((r) => r.courier_id));
  return (
    <Page
      title="Routes"
      actions={
        <>
          {ops && (
            <Select
              value={f.zone}
              onChange={(zone) => setF({ zone })}
              options={ZONES}
              placeholder="All zones"
            />
          )}
          <input type="date" value={f.date} onChange={(e) => setF({ date: e.target.value })} />
        </>
      }
    >
      <ErrorBox error={routes.error || a.error} />
      {routes.loading && !routes.data ? (
        <Loading />
      ) : (
        <Table
          rows={routes.data}
          onRow={(r) => nav(`/routes/${r.id}`)}
          empty="No routes for this day yet."
          columns={[
            { label: 'Route', render: (r) => <Link to={`/routes/${r.id}`}>{r.id}</Link> },
            { label: 'Courier', key: 'courier_name' },
            { label: 'Zone', render: (r) => label(r.zone) },
            { label: 'Starts', key: 'start_time' },
            { label: 'Stops', key: 'stops', num: true },
            { label: 'Status', render: (r) => <Badge value={r.status} /> },
          ]}
        />
      )}
      {ops && f.zone && couriers.data && (
        <section className="card">
          <h2>Build a route</h2>
          <Table
            rows={couriers.data.items.filter((c) => c.load.stops > 0)}
            empty="No courier in this zone has assigned shipments that day."
            columns={[
              { label: 'Courier', key: 'name' },
              { label: 'Assigned stops', render: (c) => c.load.stops, num: true },
              {
                label: '',
                render: (c) => (
                  <button disabled={a.busy} onClick={() => build(c.id)}>
                    {planned.has(c.id) ? 'Rebuild route' : 'Build route'}
                  </button>
                ),
              },
            ]}
          />
        </section>
      )}
    </Page>
  );
}
