import { useState } from 'react';
import { Link } from 'react-router-dom';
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
  Field,
  Select,
} from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';

function Lookup({ onLog }) {
  const [phone, setPhone] = useState('');
  const [found, setFound] = useState(null);
  const a = useAction();
  return (
    <section className="card">
      <h2>Caller lookup</h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          a.run(async () => setFound(await api(`/calls/lookup${qs({ phone })}`)));
        }}
      >
        <input placeholder="03001234567" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <button>Find</button>
      </form>
      <ErrorBox error={a.error} />
      {found && (
        <>
          {found.opted_out && <Badge value="sms_opted_out" tone="amber" />}
          <h3>Shipments</h3>
          <Table
            rows={found.shipments}
            empty="No shipments to this number."
            columns={[
              { label: 'Shipment', render: (s) => <Link to={`/shipments/${s.id}`}>{s.id}</Link> },
              { label: 'Merchant', key: 'merchant_id' },
              { label: 'Promised', key: 'promised_date' },
              { label: 'Status', render: (s) => <Badge value={s.status} /> },
              {
                label: '',
                render: (s) => (
                  <button onClick={() => onLog({ phone: found.phone, shipment_id: s.id })}>
                    Log call
                  </button>
                ),
              },
            ]}
          />
          <h3>Earlier calls</h3>
          <Table
            rows={found.calls}
            empty="No calls yet."
            columns={[
              { label: 'When', render: (c) => dateTime(c.at) },
              { label: 'Outcome', render: (c) => label(c.outcome) },
              { label: 'Notes', key: 'notes' },
            ]}
          />
        </>
      )}
    </section>
  );
}

function LogForm({ initial, onDone }) {
  const [f, setF] = useState({
    direction: 'in',
    phone: '',
    shipment_id: '',
    outcome: 'resolved',
    callback_at: '',
    notes: '',
    ...initial,
  });
  const a = useAction();
  return (
    <section className="card form">
      <h2>Log a call</h2>
      <ErrorBox error={a.error} />
      <div className="grid2">
        <Field label="Direction">
          <Select
            value={f.direction}
            onChange={(direction) => setF({ ...f, direction })}
            options={[
              { value: 'in', label: 'Incoming' },
              { value: 'out', label: 'Outgoing' },
            ]}
          />
        </Field>
        <Field label="Phone">
          <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="Shipment (optional)">
          <input
            value={f.shipment_id}
            onChange={(e) => setF({ ...f, shipment_id: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label="Outcome">
          <Select
            value={f.outcome}
            onChange={(outcome) => setF({ ...f, outcome })}
            options={['resolved', 'callback', 'no_answer', 'escalated']}
          />
        </Field>
        {f.outcome === 'callback' && (
          <Field label="Call back at" hint="09:00 to 18:00 on a working day">
            <input
              type="datetime-local"
              value={f.callback_at}
              onChange={(e) => setF({ ...f, callback_at: e.target.value })}
            />
          </Field>
        )}
      </div>
      <Field label="Notes">
        <textarea
          rows={3}
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </Field>
      <button
        className="primary"
        disabled={a.busy}
        onClick={() =>
          a.run(async () => {
            await post('/calls', {
              ...f,
              shipment_id: f.shipment_id || undefined,
              notes: f.notes || undefined,
              callback_at:
                f.outcome === 'callback' && f.callback_at
                  ? new Date(`${f.callback_at}:00+05:00`).toISOString()
                  : undefined,
            });
            onDone();
          })
        }
      >
        Save call
      </button>
    </section>
  );
}

export default function Calls() {
  const [f, setF] = useQueryState({ view: 'log', page: '1' });
  const list = useApi(f.view === 'log' ? `/calls${qs({ page: f.page })}` : null);
  const due = useApi(f.view === 'callbacks' ? '/calls?callbacks=due' : null);
  const [prefill, setPrefill] = useState(null);
  const a = useAction();
  return (
    <Page title="Calls">
      <Tabs
        tabs={[
          { id: 'log', label: 'Call log' },
          { id: 'callbacks', label: 'Callbacks due' },
        ]}
        active={f.view}
        onChange={(view) => setF({ view })}
      />
      <Lookup onLog={setPrefill} />
      {prefill !== null && (
        <LogForm
          key={JSON.stringify(prefill)}
          initial={prefill}
          onDone={() => {
            setPrefill(null);
            list.reload();
          }}
        />
      )}
      {prefill === null && <button onClick={() => setPrefill({})}>Log a call</button>}
      <ErrorBox error={list.error || due.error || a.error} />
      {f.view === 'log' &&
        (list.loading && !list.data ? (
          <Loading />
        ) : (
          list.data && (
            <>
              <Table
                rows={list.data.items}
                columns={[
                  { label: 'When', render: (c) => dateTime(c.at) },
                  { label: 'Agent', key: 'agent_name' },
                  {
                    label: 'In/out',
                    render: (c) => (c.direction === 'in' ? 'Incoming' : 'Outgoing'),
                  },
                  { label: 'Phone', key: 'phone' },
                  {
                    label: 'Shipment',
                    render: (c) =>
                      c.shipment_id && (
                        <Link to={`/shipments/${c.shipment_id}`}>{c.shipment_id}</Link>
                      ),
                  },
                  {
                    label: 'Outcome',
                    render: (c) => (
                      <Badge
                        value={c.outcome}
                        tone={
                          c.outcome === 'resolved'
                            ? 'green'
                            : c.outcome === 'callback'
                              ? 'amber'
                              : 'grey'
                        }
                      />
                    ),
                  },
                  { label: 'Notes', key: 'notes' },
                ]}
              />
              <Pager
                page={list.data.page}
                per={list.data.per_page}
                total={list.data.total}
                onPage={(page) => setF({ page })}
              />
            </>
          )
        ))}
      {f.view === 'callbacks' && due.data && (
        <Table
          rows={due.data.items}
          empty="No callbacks due."
          columns={[
            { label: 'Due', render: (c) => dateTime(c.callback_at) },
            { label: 'Phone', key: 'phone' },
            { label: 'Notes', key: 'notes' },
            {
              label: '',
              render: (c) => (
                <button
                  onClick={() =>
                    a.run(async () => {
                      await post(`/calls/${c.id}/callback-done`);
                      due.reload();
                    })
                  }
                >
                  Done
                </button>
              ),
            },
          ]}
        />
      )}
    </Page>
  );
}
