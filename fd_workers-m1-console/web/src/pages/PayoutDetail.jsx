import { Link, useParams } from 'react-router-dom';
import { useApi, useAction } from '../lib/hooks.js';
import { post } from '../lib/api.js';
import { Page, Table, Badge, ErrorBox, Loading, Money } from '../components/ui.jsx';

export default function PayoutDetail() {
  const { id } = useParams();
  const { data: run, error, loading, reload } = useApi(`/payouts/runs/${id}`);
  const a = useAction();
  if (loading && !run) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  return (
    <Page
      title={`Payout run ${run.id}`}
      crumbs={[{ to: '/payouts', label: 'Payouts' }, { label: run.id }]}
      actions={
        <>
          <Badge value={run.status} />
          {run.status === 'draft' && (
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await post(`/payouts/runs/${id}/approve`);
                  reload();
                })
              }
            >
              Approve
            </button>
          )}
        </>
      }
    >
      <p>
        Week of {run.week_start} · {run.lines.length} couriers · total{' '}
        <Money paisa={run.total_paisa} strong />
      </p>
      <ErrorBox error={a.error} />
      <Table
        rows={run.lines}
        columns={[
          {
            label: 'Courier',
            render: (l) => <Link to={`/couriers/${l.courier_id}/pay`}>{l.courier_name}</Link>,
          },
          { label: 'Zone', key: 'zone' },
          { label: 'Delivered', key: 'delivered', num: true },
          { label: 'Failed', key: 'failed', num: true },
          { label: 'On time', num: true, render: (l) => `${(l.on_time_bp / 100).toFixed(1)}%` },
          { label: 'Late', key: 'late_count', num: true },
          { label: 'Stop pay', num: true, render: (l) => <Money paisa={l.stop_pay_paisa} /> },
          { label: 'Bonus', num: true, render: (l) => <Money paisa={l.bonus_paisa} /> },
          { label: 'Penalty', num: true, render: (l) => <Money paisa={-l.penalty_paisa} /> },
          { label: 'Total', num: true, render: (l) => <Money paisa={l.total_paisa} strong /> },
        ]}
      />
    </Page>
  );
}
