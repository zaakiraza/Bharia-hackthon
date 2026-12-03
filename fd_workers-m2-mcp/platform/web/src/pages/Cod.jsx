import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { post, qs, openHtml } from '../lib/api.js';
import {
  Page,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Money,
  Modal,
  Field,
  Stat,
  Select,
} from '../components/ui.jsx';
import { todayPkt, addDays, toPaisa, ZONES } from '../lib/format.js';

export default function Cod() {
  const [f, setF] = useQueryState({ date: addDays(todayPkt(), -1), only: '', depot: '' });
  const { data, error, loading, reload } = useApi(`/cod/reconciliation${qs({ date: f.date })}`);
  const [hand, setHand] = useState(null);
  const a = useAction();
  const rows = data
    ? f.only === 'problems'
      ? data.rows.filter((r) => r.status !== 'matched')
      : data.rows
    : [];
  return (
    <Page
      title="COD reconciliation"
      actions={
        <>
          <input type="date" value={f.date} onChange={(e) => setF({ date: e.target.value })} />
          <Select
            value={f.depot}
            onChange={(depot) => setF({ depot })}
            options={ZONES}
            placeholder="Handover sheet for…"
          />
          {f.depot && (
            <button
              onClick={() =>
                openHtml(`/analytics/handover-sheet?depot=${f.depot}&date=${f.date}&format=html`)
              }
            >
              Print sheet
            </button>
          )}
          <label className="inline">
            <input
              type="checkbox"
              checked={f.only === 'problems'}
              onChange={(e) => setF({ only: e.target.checked ? 'problems' : '' })}
            />{' '}
            Problems only
          </label>
        </>
      }
    >
      <p className="muted">Cash collected must equal cash handed over, to the paisa.</p>
      <ErrorBox error={error || a.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <div className="stats">
              <Stat label="Collected" value={<Money paisa={data.totals.collected_paisa} />} />
              <Stat label="Handed over" value={<Money paisa={data.totals.handed_paisa} />} />
              <Stat
                label="Difference"
                value={<Money paisa={data.totals.difference_paisa} />}
                tone={data.totals.difference_paisa ? 'red' : 'green'}
              />
              <Stat
                label="Couriers with a problem"
                value={data.mismatches}
                tone={data.mismatches ? 'red' : 'green'}
              />
            </div>
            <Table
              rowKey="courier_id"
              rows={rows}
              empty="No COD activity that day."
              columns={[
                {
                  label: 'Courier',
                  render: (r) => <Link to={`/couriers/${r.courier_id}`}>{r.courier_name}</Link>,
                },
                { label: 'Zone', key: 'zone' },
                { label: 'COD stops', key: 'shipments', num: true },
                {
                  label: 'Collected',
                  num: true,
                  render: (r) => <Money paisa={r.collected_paisa} />,
                },
                {
                  label: 'Handed over',
                  num: true,
                  render: (r) => <Money paisa={r.handed_paisa} />,
                },
                {
                  label: 'Difference',
                  num: true,
                  render: (r) => <Money paisa={r.difference_paisa} />,
                },
                { label: 'Status', render: (r) => <Badge value={r.status} /> },
                {
                  label: '',
                  render: (r) => (
                    <button
                      onClick={() =>
                        setHand({ courier_id: r.courier_id, name: r.courier_name, amount: '' })
                      }
                    >
                      Record handover
                    </button>
                  ),
                },
              ]}
            />
          </>
        )
      )}
      {hand && (
        <Modal
          title={`Cash handover: ${hand.name}`}
          onClose={() => setHand(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  const amount = toPaisa(hand.amount);
                  if (Number.isNaN(amount))
                    throw new Error('Enter an amount like 15000 or 15000.50');
                  await post('/cod/handovers', {
                    courier_id: hand.courier_id,
                    date: f.date,
                    amount_paisa: amount,
                  });
                  setHand(null);
                  reload();
                })
              }
            >
              Save
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="Amount received (PKR)">
            <input
              value={hand.amount}
              onChange={(e) => setHand({ ...hand, amount: e.target.value })}
              autoFocus
            />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
