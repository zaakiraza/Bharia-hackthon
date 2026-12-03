import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { post, del, qs } from '../lib/api.js';
import { Page, Badge, Money, ErrorBox, Loading, Select, Empty } from '../components/ui.jsx';
import { ZONES, todayPkt, label, kg, litres } from '../lib/format.js';

function Meter({ used, max, unit }) {
  const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="meter" title={`${unit(used)} of ${unit(max)}`}>
      <div className={pct > 90 ? 'hot' : ''} style={{ width: `${pct}%` }} />
      <span>{pct}%</span>
    </div>
  );
}

export default function Dispatch() {
  const [f, setF] = useQueryState({ zone: 'north', date: todayPkt(), focus: '' });
  const { data, error, loading, reload } = useApi(
    `/dispatch/board${qs({ zone: f.zone, date: f.date })}`,
  );
  const [selected, setSelected] = useState(f.focus || null);
  const [check, setCheck] = useState({});
  const a = useAction();
  const pickShipment = async (id) => {
    setSelected(id);
    setCheck({});
    try {
      await post(`/dispatch/lock/${id}`);
    } catch (e) {
      a.setError(e);
    }
  };
  const assign = (courierId) =>
    a.run(async () => {
      await post('/dispatch/assign', { shipment_id: selected, courier_id: courierId });
      setSelected(null);
      reload();
    });
  const probe = async (courierId) => {
    if (!selected || check[courierId]) return;
    const r = await post('/dispatch/check', { shipment_id: selected, courier_id: courierId }).catch(
      () => null,
    );
    if (r) setCheck((c) => ({ ...c, [courierId]: r }));
  };
  const auto = () =>
    a.run(async () => {
      const r = await post('/dispatch/auto', { zone: f.zone, date: f.date });
      window.alert(`Assigned ${r.assigned.length}, could not place ${r.skipped.length}.`);
      reload();
    });
  const release = async () => {
    if (selected) await del(`/dispatch/lock/${selected}`).catch(() => {});
    setSelected(null);
  };
  return (
    <Page
      title="Dispatch board"
      actions={
        <>
          <Select value={f.zone} onChange={(zone) => setF({ zone })} options={ZONES} />
          <input type="date" value={f.date} onChange={(e) => setF({ date: e.target.value })} />
          <button onClick={auto} disabled={a.busy}>
            Auto-dispatch
          </button>
          <Link className="button" to={`/routes?date=${f.date}&zone=${f.zone}`}>
            Routes
          </Link>
        </>
      }
    >
      <ErrorBox error={error || a.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <div className="board">
            <section className="col">
              <h2>
                Waiting ({data.unassigned.length})
                {data.overdue > 0 && (
                  <Badge value={`${data.overdue} overdue from earlier days`} tone="red" />
                )}
              </h2>
              {data.unassigned.length === 0 && <Empty>Everything for this day is assigned.</Empty>}
              {data.unassigned.map((s) => {
                const locked = data.locks.find((l) => l.shipment_id === s.id);
                return (
                  <button
                    key={s.id}
                    className={`job${selected === s.id ? ' sel' : ''}${s.on_hold ? ' held' : ''}`}
                    onClick={() => (selected === s.id ? release() : pickShipment(s.id))}
                    disabled={s.on_hold}
                  >
                    <div className="row">
                      <b>{s.id}</b>
                      {s.priority && <Badge value="priority" tone="purple" />}
                      {s.attempts > 0 && (
                        <Badge value={`attempt ${s.attempts + 1}`} tone="orange" />
                      )}
                      {s.on_hold && <Badge value="held" tone="red" />}
                      {locked && <Badge value="locked" tone="grey" />}
                    </div>
                    <div>
                      {s.recipient_name} · {s.postcode}
                    </div>
                    <div className="muted small">
                      {kg(s.weight_g)} · {s.length_cm}×{s.width_cm}×{s.height_cm} cm
                      {s.cod_paisa ? (
                        <>
                          {' '}
                          · COD <Money paisa={s.cod_paisa} />
                        </>
                      ) : (
                        ''
                      )}
                      {s.window_start ? ` · ${s.window_start}-${s.window_end}` : ''}
                    </div>
                  </button>
                );
              })}
            </section>
            <section className="col wide">
              <h2>Couriers in {label(f.zone)}</h2>
              {!selected && <p className="muted">Pick a waiting shipment, then a courier.</p>}
              <div className="couriers">
                {data.couriers.map((c) => {
                  const ch = check[c.id];
                  return (
                    <div
                      key={c.id}
                      className={`courier${!c.works_today ? ' off' : ''}`}
                      onMouseEnter={() => probe(c.id)}
                    >
                      <div className="row">
                        <Link to={`/couriers/${c.id}`}>
                          <b>{c.name}</b>
                        </Link>
                        <span className="muted">{c.id}</span>
                        <span>★ {c.rating}</span>
                        {c.works_today ? (
                          c.on_shift_now ? (
                            <Badge value="on_shift" tone="green" />
                          ) : (
                            <Badge value="works_today" tone="blue" />
                          )
                        ) : (
                          <Badge value="off" tone="grey" />
                        )}
                      </div>
                      <div className="muted small">
                        {c.vehicle ? `${label(c.vehicle.type)} ${c.vehicle.plate}` : 'No vehicle'} ·{' '}
                        {c.load.stops} stops
                      </div>
                      {c.vehicle && (
                        <>
                          <Meter used={c.load.weight_g} max={c.vehicle.max_weight_g} unit={kg} />
                          <Meter
                            used={c.load.volume_cm3}
                            max={c.vehicle.max_volume_cm3}
                            unit={litres}
                          />
                        </>
                      )}
                      {selected && (
                        <div className="row">
                          <button
                            className="primary"
                            disabled={a.busy || (ch && !ch.ok)}
                            onClick={() => assign(c.id)}
                          >
                            Assign {selected}
                          </button>
                          {ch && !ch.ok && <span className="err small">{ch.reason}</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )
      )}
    </Page>
  );
}
