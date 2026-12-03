import { Link, useNavigate } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { post, qs } from '../lib/api.js';
import { Page, Table, Badge, ErrorBox, Loading, Money, Pager } from '../components/ui.jsx';
import { todayPkt, mondayOf, addDays } from '../lib/format.js';

export default function Payouts() {
  const nav = useNavigate();
  const [f, setF] = useQueryState({ page: '1' });
  const { data, error, loading } = useApi(`/payouts/runs${qs(f)}`);
  const a = useAction();
  const week = mondayOf(addDays(todayPkt(), -7));
  return (
    <Page
      title="Courier payouts"
      actions={
        <button
          className="primary"
          disabled={a.busy}
          onClick={() =>
            a.run(async () => {
              const r = await post('/payouts/runs', { week_start: week });
              nav(`/payouts/${r.id}`);
            })
          }
        >
          Create run for week of {week}
        </button>
      }
    >
      <p className="muted">
        120 PKR per delivery, 60 PKR per failed attempt, +10% when 95% or more were on time, −50 PKR
        per delivery over 2 hours late. A run must be approved by a second person.
      </p>
      <ErrorBox error={error || a.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              onRow={(r) => nav(`/payouts/${r.id}`)}
              columns={[
                { label: 'Run', render: (r) => <Link to={`/payouts/${r.id}`}>{r.id}</Link> },
                { label: 'Week of', key: 'week_start' },
                { label: 'Couriers', key: 'couriers', num: true },
                { label: 'Total', num: true, render: (r) => <Money paisa={r.total_paisa} /> },
                { label: 'Status', render: (r) => <Badge value={r.status} /> },
              ]}
            />
            <Pager
              page={data.page}
              per={data.per_page}
              total={data.total}
              onPage={(page) => setF({ page })}
            />
          </>
        )
      )}
    </Page>
  );
}
