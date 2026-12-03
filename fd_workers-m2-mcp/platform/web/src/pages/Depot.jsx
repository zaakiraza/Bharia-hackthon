import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { post, qs } from '../lib/api.js';
import { Page, Badge, ErrorBox, Loading, Select, Stat, Table } from '../components/ui.jsx';
import { ZONES, todayPkt, label, time } from '../lib/format.js';

const KINDS = ['inbound', 'sorted', 'outbound'];

function Scanner({ depot, onScan }) {
  const [kind, setKind] = useState('inbound');
  const [code, setCode] = useState('');
  const [bag, setBag] = useState('');
  const [log, setLog] = useState([]);
  const box = useRef(null);
  useEffect(() => box.current?.focus(), [kind]);
  const submit = async (e) => {
    e.preventDefault();
    const id = code.trim().toUpperCase();
    if (!id) return;
    setCode('');
    try {
      const r = await post('/depot/scans', {
        shipment_id: id,
        kind,
        depot,
        route_id: kind === 'sorted' && bag ? bag : undefined,
      });
      setLog((l) =>
        [
          {
            id,
            kind,
            ok: true,
            text: r.duplicate ? 'Already scanned' : `${label(kind)} OK`,
            at: new Date().toISOString(),
          },
          ...l,
        ].slice(0, 30),
      );
      onScan();
    } catch (err) {
      setLog((l) =>
        [{ id, kind, ok: false, text: err.message, at: new Date().toISOString() }, ...l].slice(
          0,
          30,
        ),
      );
    }
    box.current?.focus();
  };
  return (
    <section className="card">
      <h2>Scan station</h2>
      <div className="row">
        {KINDS.map((k) => (
          <button key={k} className={kind === k ? 'primary' : ''} onClick={() => setKind(k)}>
            {label(k)}
          </button>
        ))}
        {kind === 'sorted' && (
          <input
            placeholder="Bag (route ID, optional)"
            value={bag}
            onChange={(e) => setBag(e.target.value.toUpperCase())}
          />
        )}
      </div>
      <form onSubmit={submit} className="row" style={{ marginTop: 8 }}>
        <input
          ref={box}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Scan or type a shipment ID"
          autoComplete="off"
          style={{ flex: 1, fontSize: 18 }}
        />
        <button className="primary">Record</button>
      </form>
      <ol className="scanlog">
        {log.map((l, i) => (
          <li key={i} className={l.ok ? 'ok' : 'error'}>
            {time(l.at)} · <b>{l.id}</b> · {label(l.kind)} · {l.text}
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function Depot() {
  const [f, setF] = useQueryState({ depot: 'north', date: todayPkt() });
  const board = useApi(`/depot/board${qs(f)}`);
  const a = useAction();
  const d = board.data;
  return (
    <Page
      title={`${label(f.depot)} depot`}
      actions={
        <>
          <Select value={f.depot} onChange={(depot) => setF({ depot })} options={ZONES} />
          <input type="date" value={f.date} onChange={(e) => setF({ date: e.target.value })} />
        </>
      }
    >
      <ErrorBox error={board.error || a.error} />
      {!d ? (
        <Loading />
      ) : (
        <>
          <div className="stats">
            <Stat label="Expected today" value={d.expected} />
            <Stat label="Inbound" value={d.inbound} />
            <Stat label="Sorted" value={d.sorted} />
            <Stat label="Outbound" value={d.outbound} tone="green" />
            <Stat
              label="Open misroutes"
              value={d.open_misroutes}
              tone={d.open_misroutes ? 'red' : ''}
              to={`/exceptions?kind=misroute&status=open&zone=${f.depot}`}
            />
          </div>
          {f.date === d.today && <Scanner depot={f.depot} onScan={board.reload} />}
          <section className="card">
            <h2>Route bags</h2>
            <Table
              rows={d.bags}
              empty="No routes built for this day."
              columns={[
                { label: 'Route', render: (b) => <Link to={`/routes/${b.id}`}>{b.id}</Link> },
                { label: 'Courier', key: 'courier_name' },
                { label: 'Sorted', render: (b) => `${b.sorted} / ${b.stops}` },
                { label: 'Status', render: (b) => <Badge value={b.status} /> },
                {
                  label: '',
                  render: (b) =>
                    b.status === 'planned' && (
                      <button
                        disabled={a.busy || b.sorted < b.stops}
                        onClick={() =>
                          a.run(async () => {
                            await post(`/depot/routes/${b.id}/outbound`);
                            board.reload();
                          })
                        }
                      >
                        Bag out
                      </button>
                    ),
                },
              ]}
            />
          </section>
        </>
      )}
    </Page>
  );
}
