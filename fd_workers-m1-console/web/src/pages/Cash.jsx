import { useState } from 'react';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { api, post, qs } from '../lib/api.js';
import {
  Page,
  Tabs,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Pager,
  Select,
  Money,
  Stat,
  Field,
  Modal,
} from '../components/ui.jsx';
import { ZONES, label, dateTime, todayPkt } from '../lib/format.js';

function Safes() {
  const safes = useApi('/cash/safes');
  const [depot, setDepot] = useState(null);
  const hs = useApi(depot ? `/cash/safes/${depot}/handovers` : null);
  const [picked, setPicked] = useState([]);
  const [slip, setSlip] = useState('');
  const a = useAction();
  if (!safes.data) return <Loading />;
  const total = (hs.data ?? [])
    .filter((h) => picked.includes(h.id))
    .reduce((t, h) => t + h.amount_paisa, 0);
  return (
    <>
      <div className="stats">
        {safes.data.map((s) => (
          <button
            key={s.depot}
            className={`stat ${s.over_limit ? 'red' : ''}`}
            onClick={() => {
              setDepot(s.depot);
              setPicked([]);
            }}
            style={{ textAlign: 'left' }}
          >
            <div className="v">
              <Money paisa={s.balance_paisa} />
            </div>
            <div className="l">
              {label(s.depot)} safe{s.over_limit ? ' · deposit today' : ''}
            </div>
          </button>
        ))}
      </div>
      <ErrorBox error={a.error} />
      {depot && (
        <section className="card">
          <h2>{label(depot)} safe: handovers not yet deposited</h2>
          <Table
            rows={hs.data}
            empty="Nothing waiting."
            columns={[
              {
                label: '',
                render: (h) => (
                  <input
                    type="checkbox"
                    checked={picked.includes(h.id)}
                    onChange={(e) =>
                      setPicked(
                        e.target.checked ? [...picked, h.id] : picked.filter((x) => x !== h.id),
                      )
                    }
                  />
                ),
              },
              { label: 'Day', key: 'date' },
              { label: 'Courier', key: 'courier_name' },
              { label: 'Received', render: (h) => dateTime(h.at) },
              { label: 'Amount', num: true, render: (h) => <Money paisa={h.amount_paisa} /> },
            ]}
          />
          <div className="row">
            <Field label="Deposit slip number">
              <input
                value={slip}
                onChange={(e) => setSlip(e.target.value.toUpperCase())}
                placeholder="HBL-123456"
              />
            </Field>
            <span>
              Total <Money paisa={total} strong />
            </span>
            <button
              className="primary"
              disabled={!picked.length || slip.length < 4 || a.busy}
              onClick={() =>
                a.run(async () => {
                  await post('/cash/deposits', {
                    depot,
                    slip_number: slip,
                    handover_ids: picked,
                    deposited_on: todayPkt(),
                  });
                  setPicked([]);
                  setSlip('');
                  hs.reload();
                  safes.reload();
                })
              }
            >
              Record deposit
            </button>
          </div>
        </section>
      )}
    </>
  );
}

function Deposits() {
  const [f, setF] = useQueryState({ depot: '', status: '', page: '1' });
  const list = useApi(`/cash/deposits${qs(f)}`);
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const a = useAction();
  return (
    <>
      <section className="card">
        <h2>Upload bank statement</h2>
        <p className="muted small">
          CSV with columns date, reference, amount. Lines match deposits by slip number and exact
          amount.
        </p>
        <div className="row">
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <button
            disabled={!file || a.busy}
            onClick={() =>
              a.run(async () => {
                setResult(
                  await api('/cash/statements', {
                    method: 'POST',
                    body: await file.text(),
                    headers: { 'Content-Type': 'text/csv' },
                  }),
                );
                list.reload();
              })
            }
          >
            Match
          </button>
        </div>
        <ErrorBox error={a.error} />
        {result && (
          <p>
            {result.lines} lines: {result.matched.length} matched, {result.unmatched.length} not
            matched, {result.errors.length} unreadable.
          </p>
        )}
      </section>
      <div className="filters">
        <Select
          value={f.depot}
          onChange={(depot) => setF({ depot })}
          options={ZONES}
          placeholder="All depots"
        />
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['pending', 'confirmed', 'missing']}
          placeholder="Any status"
        />
      </div>
      {list.data && (
        <>
          <Table
            rows={list.data.items}
            columns={[
              { label: 'Deposit', key: 'id' },
              { label: 'Depot', render: (d) => label(d.depot) },
              { label: 'Slip', key: 'slip_number' },
              { label: 'Deposited', key: 'deposited_on' },
              { label: 'Amount', num: true, render: (d) => <Money paisa={d.amount_paisa} /> },
              {
                label: 'Status',
                render: (d) => (
                  <Badge
                    value={d.status}
                    tone={
                      d.status === 'confirmed' ? 'green' : d.status === 'missing' ? 'red' : 'amber'
                    }
                  />
                ),
              },
            ]}
          />
          <Pager
            page={list.data.page}
            per={list.data.per_page}
            total={list.data.total}
            onPage={(page) => setF({ page })}
          />
        </>
      )}
    </>
  );
}

export default function Cash() {
  const [f, setF] = useQueryState({ view: 'safes' });
  return (
    <Page title="Depot cash">
      <Tabs
        tabs={[
          { id: 'safes', label: 'Safes' },
          { id: 'deposits', label: 'Deposits and bank' },
        ]}
        active={f.view}
        onChange={(view) => setF({ view })}
      />
      {f.view === 'safes' ? <Safes /> : <Deposits />}
    </Page>
  );
}
