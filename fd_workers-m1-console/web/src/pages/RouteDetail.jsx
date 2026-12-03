import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApi, useAction, useUnsavedGuard } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, openHtml } from '../lib/api.js';
import StopMap from '../components/StopMap.jsx';
import { Page, Badge, Money, ErrorBox, Loading } from '../components/ui.jsx';
import { time, label } from '../lib/format.js';

export default function RouteDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data, error, loading, reload } = useApi(`/routes/${id}`);
  const [order, setOrder] = useState([]);
  const a = useAction();
  const [note, setNote] = useState('');
  const zone = useApi('/zones');
  useEffect(() => {
    if (data) setOrder(data.stops);
  }, [data]);
  const dirty = !!data && order.map((s) => s.id).join() !== data.stops.map((s) => s.id).join();
  useUnsavedGuard(dirty);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const move = (i, d) => {
    const o = [...order];
    const [x] = o.splice(i, 1);
    o.splice(i + d, 0, x);
    setOrder(o);
  };
  const save = () =>
    a.run(async () => {
      await post(`/routes/${id}/reorder`, { stop_ids: order.map((s) => s.id) });
      reload();
    });
  const start = () =>
    a.run(async () => {
      await post(`/routes/${id}/start`);
      reload();
    });
  const ops = hasRole(user, 'admin', 'dispatcher');
  const editable = ops && data.status === 'planned';
  return (
    <Page
      title={`Route ${data.id}`}
      crumbs={[{ to: '/routes', label: 'Routes' }, { label: data.id }]}
      actions={
        <>
          <Badge value={data.status} />
          {data.status === 'started' && hasRole(user, 'admin', 'dispatcher') && (
            <button
              disabled={a.busy}
              onClick={() => {
                const to = window.prompt('Hand the remaining stops to which courier ID?');
                const reason = to && window.prompt('Why?');
                if (to && reason)
                  a.run(async () => {
                    const r = await post(`/routes/${id}/handover`, {
                      courier_id: to.toUpperCase(),
                      reason,
                    });
                    setNote(`${r.moved.length} stops moved to route ${r.to_route}`);
                    reload();
                  });
              }}
            >
              Hand over
            </button>
          )}
          <button onClick={() => openHtml(`/analytics/manifest/${id}?format=html`)}>
            Print manifest
          </button>
          {editable && !dirty && (
            <button
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  const r = await post(`/routes/${id}/improve`);
                  setNote(`Travel time ${r.travel_before_min} → ${r.travel_after_min} minutes`);
                  reload();
                })
              }
            >
              Improve order
            </button>
          )}
          {editable && dirty && (
            <button className="primary" onClick={save} disabled={a.busy}>
              Save order
            </button>
          )}
          {data.status === 'planned' && !dirty && (
            <button className="primary" onClick={start} disabled={a.busy}>
              Start route
            </button>
          )}
        </>
      }
    >
      <p>
        {data.courier_name} · {label(data.zone)} · {data.date} · starts {data.start_time} ·{' '}
        {data.stops.length} stops
      </p>
      <ErrorBox error={a.error} />
      {note && <div className="ok">{note}</div>}
      {zone.data && (
        <StopMap
          depot={{
            lat: zone.data.find((z) => z.code === data.zone)?.depot_lat,
            lng: zone.data.find((z) => z.code === data.zone)?.depot_lng,
          }}
          stops={order}
        />
      )}
      <ol className="stops">
        {order.map((s, i) => (
          <li key={s.id} className={s.done_at ? 'done' : ''}>
            <span className="seq">{i + 1}</span>
            <div className="grow">
              <Link to={`/shipments/${s.shipment_id}`}>{s.shipment_id}</Link> · {s.recipient_name} ·{' '}
              {s.line1}, {s.postcode}
              <div className="muted small">
                ETA {dirty ? '(save to update)' : time(s.eta)}
                {s.window_start ? ` · window ${s.window_start}-${s.window_end}` : ''}
                {s.cod_paisa ? (
                  <>
                    {' '}
                    · COD <Money paisa={s.cod_paisa} />
                  </>
                ) : (
                  ''
                )}
                {s.priority ? ' · priority' : ''}
              </div>
            </div>
            <Badge value={s.status} />
            {editable && (
              <span className="row">
                <button disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                  ↑
                </button>
                <button
                  disabled={i === order.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label="Move down"
                >
                  ↓
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
    </Page>
  );
}
