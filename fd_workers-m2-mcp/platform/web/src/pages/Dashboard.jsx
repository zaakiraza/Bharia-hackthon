import { Link, Navigate } from 'react-router-dom';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { useApi } from '../lib/hooks.js';
import { Page, Stat, Loading, ErrorBox, Table, Badge } from '../components/ui.jsx';
import { label, dateTime } from '../lib/format.js';
import TrendChart from '../components/TrendChart.jsx';

export default function Dashboard() {
  const { user } = useAuth();
  const { data, error, loading } = useApi(user.role === 'courier' ? null : '/dashboard');
  const staff = hasRole(user, 'admin', 'dispatcher', 'finance', 'support');
  const tickets = useApi(
    hasRole(user, 'admin', 'support')
      ? '/tickets?status=open,pending&sort=first_response_due&per_page=5'
      : null,
  );
  const route = useApi(user.role === 'courier' ? '/routes' : null);
  if (user.role === 'courier') return <Navigate to="/my-day" replace />;
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const t = data.today;
  return (
    <Page title={`Good day, ${user.name.split(' ')[0]}`}>
      <p className="muted">Today is {data.date} (PKT).</p>
      <div className="stats">
        <Stat
          label="Booked for today"
          value={(t.booked ?? 0) + (t.attempted ?? 0)}
          to={`/shipments?promised_date=${data.date}&status=booked,attempted`}
        />
        <Stat
          label="Assigned"
          value={t.assigned ?? 0}
          to={`/shipments?promised_date=${data.date}&status=assigned`}
        />
        <Stat
          label="Out for delivery"
          value={t.out_for_delivery ?? 0}
          tone="amber"
          to={`/shipments?promised_date=${data.date}&status=out_for_delivery`}
        />
        <Stat
          label="Delivered"
          value={t.delivered ?? 0}
          tone="green"
          to={`/shipments?promised_date=${data.date}&status=delivered`}
        />
        <Stat
          label="Overdue"
          value={data.overdue}
          tone={data.overdue ? 'red' : ''}
          to={`/shipments?status=booked,assigned,attempted&date_to=${data.date}`}
        />
        <Stat label="Held for COD check" value={data.on_hold} to="/shipments?on_hold=true" />
      </div>
      {staff && (
        <div className="stats">
          {data.open_tickets !== undefined && (
            <Stat label="Open tickets" value={data.open_tickets} to="/tickets" />
          )}
          {data.breached_tickets !== undefined && (
            <Stat
              label="Tickets past first-response SLA"
              value={data.breached_tickets}
              tone={data.breached_tickets ? 'red' : ''}
              to="/tickets?breached=true"
            />
          )}
          {hasRole(user, 'admin', 'finance') && (
            <Stat
              label="Overdue invoices"
              value={data.overdue_invoices}
              to="/invoices?overdue=true"
            />
          )}
          {hasRole(user, 'admin', 'finance') && (
            <Stat
              label="Merchants over credit limit"
              value={data.over_credit_limit}
              tone={data.over_credit_limit ? 'amber' : ''}
              to="/merchants"
            />
          )}
          {hasRole(user, 'admin', 'support') && (
            <Stat
              label="Failed messages"
              value={data.failed_messages}
              to="/notifications?status=failed"
            />
          )}
        </div>
      )}
      <TrendChart />
      {tickets.data && (
        <section className="card">
          <h2>Tickets due next</h2>
          <Table
            rows={tickets.data.items}
            columns={[
              { label: '#', render: (x) => <Link to={`/tickets/${x.id}`}>{x.number}</Link> },
              { label: 'Subject', key: 'subject' },
              { label: 'First response due', render: (x) => dateTime(x.first_response_due) },
              { label: 'SLA', render: (x) => <Badge value={x.sla.first_response} /> },
            ]}
          />
        </section>
      )}
      {route.data && (
        <section className="card">
          <h2>My route today</h2>
          {route.data.length ? (
            route.data.map((r) => (
              <p key={r.id}>
                <Link to={`/routes/${r.id}`}>{r.id}</Link> · {r.stops} stops · {label(r.status)}
              </p>
            ))
          ) : (
            <p className="muted">No route planned for today.</p>
          )}
        </section>
      )}
    </Page>
  );
}
