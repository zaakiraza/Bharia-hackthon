import { Link, useNavigate } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, qs } from '../lib/api.js';
import { download as dl } from '../lib/api.js';
import {
  Page,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Pager,
  Select,
  Money,
  Tabs,
} from '../components/ui.jsx';
import { todayPkt, mondayOf, addDays } from '../lib/format.js';

function Ageing() {
  const { data, error } = useApi('/invoices/ageing');
  if (error)
    return (
      <p>
        if (error) return{' '}
        <button className="link" onClick={() => dl('/exports/invoices.csv', 'invoices.csv')}>
          if (error) return Download CSV (last 90 days) if (error) return{' '}
        </button>
        if (error) return{' '}
      </p>
    );
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const cols = [
    ['current', 'Not due'],
    ['d1_30', '1-30 days'],
    ['d31_60', '31-60'],
    ['d61_90', '61-90'],
    ['d90_plus', 'Over 90'],
  ];
  return (
    <section className="card">
      <h2>Receivables ageing (as of {data.as_of})</h2>
      <div className="stats">
        {cols.map(([k, l]) => (
          <div className="stat" key={k}>
            <div className="v">
              <Money paisa={data.buckets[k]} />
            </div>
            <div className="l">{l}</div>
          </div>
        ))}
      </div>
      <Table
        rowKey="merchant_id"
        rows={data.merchants}
        columns={[
          {
            label: 'Merchant',
            render: (m) => (
              <Link to={`/merchants/${m.merchant_id}/invoices`}>{m.merchant_name}</Link>
            ),
          },
          ...cols.map(([k, l]) => ({
            label: l,
            num: true,
            render: (m) => (m[k] ? <Money paisa={m[k]} /> : ''),
          })),
          { label: 'Total', num: true, render: (m) => <Money paisa={m.total} strong /> },
        ]}
      />
    </section>
  );
}

export default function Invoices() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useQueryState({
    status: '',
    overdue: '',
    merchant_id: '',
    page: '1',
    view: 'list',
  });
  const { data, error, loading, reload } = useApi(
    f.view === 'list'
      ? `/invoices${qs({ status: f.status, overdue: f.overdue, merchant_id: f.merchant_id, page: f.page })}`
      : null,
  );
  const fin = hasRole(user, 'admin', 'finance');
  const a = useAction();
  const lastWeek = mondayOf(addDays(todayPkt(), -7));
  const run = () =>
    a.run(async () => {
      const r = await post('/invoices/run', { week_start: lastWeek });
      window.alert(`${r.created.length} invoices issued for the week of ${lastWeek}.`);
      reload();
    });
  return (
    <Page
      title="Invoices"
      actions={
        fin && (
          <button onClick={run} disabled={a.busy}>
            Invoice week of {lastWeek}
          </button>
        )
      }
    >
      {fin && (
        <Tabs
          tabs={[
            { id: 'list', label: 'Invoices' },
            { id: 'ageing', label: 'Ageing' },
          ]}
          active={f.view}
          onChange={(view) => setF({ view })}
        />
      )}
      <ErrorBox error={error || a.error} />
      {f.view === 'ageing' ? (
        <Ageing />
      ) : (
        <>
          <div className="filters">
            <Select
              value={f.status}
              onChange={(status) => setF({ status })}
              options={['issued', 'paid', 'void']}
              placeholder="Any status"
            />
            <label className="inline">
              <input
                type="checkbox"
                checked={f.overdue === 'true'}
                onChange={(e) => setF({ overdue: e.target.checked ? 'true' : '' })}
              />{' '}
              Overdue only
            </label>
          </div>
          {loading && !data ? (
            <Loading />
          ) : (
            data && (
              <>
                <Table
                  rows={data.items}
                  onRow={(i) => nav(`/invoices/${i.id}`)}
                  columns={[
                    {
                      label: 'Invoice',
                      render: (i) => (
                        <Link to={`/invoices/${i.id}`} onClick={(e) => e.stopPropagation()}>
                          {i.number}
                        </Link>
                      ),
                    },
                    fin && { label: 'Merchant', key: 'merchant_name' },
                    { label: 'Week', render: (i) => `${i.period_start} to ${i.period_end}` },
                    { label: 'Issued', key: 'issue_date' },
                    { label: 'Due', key: 'due_date' },
                    { label: 'Total', num: true, render: (i) => <Money paisa={i.total_paisa} /> },
                    {
                      label: 'Balance',
                      num: true,
                      render: (i) => <Money paisa={i.balance_paisa} />,
                    },
                    {
                      label: 'Status',
                      render: (i) =>
                        i.overdue ? (
                          <Badge value={`overdue ${i.days_overdue} days`} tone="red" />
                        ) : (
                          <Badge value={i.status} />
                        ),
                    },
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
        </>
      )}
    </Page>
  );
}
