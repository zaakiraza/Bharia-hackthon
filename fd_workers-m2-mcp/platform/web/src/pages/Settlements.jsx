import { Link, useNavigate } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, qs } from '../lib/api.js';
import { download as dl } from '../lib/api.js';
import { Page, Table, Badge, ErrorBox, Loading, Pager, Select, Money } from '../components/ui.jsx';
import { todayPkt, mondayOf, addDays } from '../lib/format.js';

export default function Settlements() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useQueryState({ status: '', page: '1' });
  const { data, error, loading, reload } = useApi(`/settlements${qs(f)}`);
  const fin = hasRole(user, 'admin', 'finance');
  const week = mondayOf(addDays(todayPkt(), -7));
  const a = useAction();
  return (
    <Page
      title="COD settlements"
      actions={
        fin && (
          <button
            disabled={a.busy}
            onClick={() =>
              a.run(async () => {
                const r = await post('/settlements/run', { week_start: week });
                window.alert(`${r.created.length} statements for the week of ${week}.`);
                reload();
              })
            }
          >
            Settle week of {week}
          </button>
        )
      }
    >
      <p className="muted">
        Each week: COD collected plus approved claims, minus open invoices for merchants on net
        settlement. A statement is never negative.
      </p>
      <div className="filters">
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['draft', 'paid']}
          placeholder="Any status"
        />
      </div>
      <p>
        <button className="link" onClick={() => dl('/exports/settlements.csv', 'settlements.csv')}>
          Download CSV (last 90 days)
        </button>
      </p>
      <ErrorBox error={error || a.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              onRow={(s) => nav(`/settlements/${s.id}`)}
              columns={[
                {
                  label: 'Statement',
                  render: (s) => <Link to={`/settlements/${s.id}`}>{s.id}</Link>,
                },
                fin && { label: 'Merchant', key: 'merchant_name' },
                { label: 'Week of', key: 'week_start' },
                { label: 'COD', num: true, render: (s) => <Money paisa={s.cod_paisa} /> },
                { label: 'Claims', num: true, render: (s) => <Money paisa={s.claims_paisa} /> },
                { label: 'Netted', num: true, render: (s) => <Money paisa={-s.netted_paisa} /> },
                {
                  label: 'To pay',
                  num: true,
                  render: (s) => <Money paisa={s.total_paisa} strong />,
                },
                { label: 'Status', render: (s) => <Badge value={s.status} /> },
              ].filter(Boolean)}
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
