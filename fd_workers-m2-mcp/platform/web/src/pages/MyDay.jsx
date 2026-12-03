// Courier app: today's route, one stop at a time. Built for phones.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useAction } from '../lib/hooks.js';
import { useAuth } from '../lib/auth.jsx';
import { api, post, qs } from '../lib/api.js';
import {
  Page,
  Badge,
  ErrorBox,
  Loading,
  Money,
  Modal,
  Field,
  Select,
  Empty,
  Stat,
} from '../components/ui.jsx';
import { time, todayPkt, label } from '../lib/format.js';
import { useT } from '../i18n/index.jsx';

const REASONS = [
  'recipient_absent',
  'wrong_address',
  'refused',
  'no_cash',
  'premises_closed',
  'unsafe',
  'other',
];

function StopCard({ stop, onDone }) {
  const { t } = useT();
  const [mode, setMode] = useState(null);
  const [otp, setOtp] = useState('');
  const [reason, setReason] = useState('recipient_absent');
  const [photo, setPhoto] = useState(null);
  const a = useAction();
  const deliver = () =>
    a.run(async () => {
      if (photo && !stop.cod_paisa) {
        const f = await api('/files', {
          method: 'POST',
          body: photo,
          headers: { 'Content-Type': photo.type, 'X-File-Name': photo.name },
        });
        await post(`/pod/${stop.shipment_id}/deliver`, { kind: 'photo', file_id: f.id });
      } else {
        await post(`/pod/${stop.shipment_id}/deliver`, { otp });
      }
      setMode(null);
      onDone();
    });
  const fail = () =>
    a.run(async () => {
      await post(`/shipments/${stop.shipment_id}/attempt`, { reason });
      setMode(null);
      onDone();
    });
  const done = ['delivered', 'attempted', 'return_to_origin'].includes(stop.status);
  return (
    <li className={done ? 'done' : ''}>
      <span className="seq">{stop.seq}</span>
      <div className="grow">
        <b>{stop.recipient_name}</b> · {stop.line1}, {stop.postcode}
        <div className="muted small">
          {t('myday.eta', { time: time(stop.eta) })}
          {stop.window_start
            ? ` · ${t('myday.window', { from: stop.window_start, to: stop.window_end })}`
            : ''}
          {stop.delivery_instructions
            ? ` · ${t('myday.instructions')}: ${stop.delivery_instructions}`
            : ''}
          {stop.cod_paisa ? (
            <>
              {' '}
              · {t('myday.collect')} <Money paisa={stop.cod_paisa} strong />
            </>
          ) : (
            ` · ${t('myday.prepaid')}`
          )}
        </div>
      </div>
      {done ? (
        <Badge value={stop.status} />
      ) : stop.status === 'out_for_delivery' ? (
        <span className="row">
          <button className="primary" onClick={() => setMode('deliver')}>
            {t('myday.delivered')}
          </button>
          <button onClick={() => setMode('fail')}>{t('myday.failed')}</button>
        </span>
      ) : (
        <Badge value={stop.status} />
      )}
      {mode && (
        <Modal
          title={
            mode === 'deliver'
              ? t('myday.deliver_title', { id: stop.shipment_id })
              : t('myday.fail_title', { id: stop.shipment_id })
          }
          onClose={() => setMode(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={mode === 'deliver' ? deliver : fail}
            >
              {t('myday.confirm')}
            </button>
          }
        >
          <ErrorBox error={a.error} />
          {mode === 'deliver' ? (
            <>
              <Field
                label={t('myday.otp')}
                hint={stop.cod_paisa ? t('myday.otp_cod') : t('myday.otp_photo')}
              >
                <input
                  inputMode="numeric"
                  maxLength={4}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
              {!stop.cod_paisa && (
                <Field label={t('myday.photo')}>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
                  />
                </Field>
              )}
            </>
          ) : (
            <Field label={t('myday.reason')}>
              <Select
                value={reason}
                onChange={setReason}
                options={REASONS.map((r) => ({ value: r, label: t(`reason.${r}`) }))}
              />
            </Field>
          )}
        </Modal>
      )}
    </li>
  );
}

function MyVehicle({ courierId }) {
  const { t } = useT();
  const me = useApi(`/couriers/${courierId}`);
  const pay = useApi('/my-pay');
  const [km, setKm] = useState('');
  const [defect, setDefect] = useState('');
  const [unsafe, setUnsafe] = useState(false);
  const [msg, setMsg] = useState('');
  const a = useAction();
  const vid = me.data?.vehicle_id;
  return (
    <section className="card form">
      {pay.data && (
        <>
          <h2>{t('myday.pay')}</h2>
          <p>
            <Money paisa={pay.data.total_paisa} strong /> ·{' '}
            {t('myday.pay_detail', { delivered: pay.data.delivered, failed: pay.data.failed })}
          </p>
        </>
      )}
      {vid && (
        <>
          <h2>
            {t('myday.vehicle')} · {me.data.vehicle?.plate}
          </h2>
          <ErrorBox error={a.error} />
          {msg && <div className="ok">{msg}</div>}
          <div className="row">
            <input
              inputMode="numeric"
              placeholder={t('myday.odometer')}
              value={km}
              onChange={(e) => setKm(e.target.value.replace(/\D/g, ''))}
            />
            <button
              disabled={!km || a.busy}
              onClick={() =>
                a.run(async () => {
                  await post(`/fleet/vehicles/${vid}/odometer`, { km: Number(km) });
                  setKm('');
                  setMsg(t('myday.saved'));
                })
              }
            >
              {t('myday.save')}
            </button>
          </div>
          <div className="row">
            <input
              style={{ flex: 1 }}
              placeholder={t('myday.defect')}
              value={defect}
              onChange={(e) => setDefect(e.target.value)}
            />
            <label className="inline">
              <input
                type="checkbox"
                checked={unsafe}
                onChange={(e) => setUnsafe(e.target.checked)}
              />{' '}
              {t('myday.unsafe')}
            </label>
            <button
              disabled={defect.trim().length < 5 || a.busy}
              onClick={() =>
                a.run(async () => {
                  await post(`/fleet/vehicles/${vid}/defects`, {
                    description: defect,
                    severity: unsafe ? 'unsafe' : 'minor',
                  });
                  setDefect('');
                  setUnsafe(false);
                  setMsg(t('myday.saved'));
                })
              }
            >
              {t('myday.report')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export default function MyDay() {
  const { user } = useAuth();
  const { t } = useT();
  const routes = useApi(`/routes${qs({ date: todayPkt() })}`);
  const route = routes.data?.[0];
  const detail = useApi(route ? `/routes/${route.id}` : null);
  const pickups = useApi(`/pickups${qs({ date: todayPkt(), status: 'assigned' })}`);
  const a = useAction();
  if (routes.loading && !routes.data) return <Loading />;
  const stops = detail.data?.stops ?? [];
  const cod = stops.filter((s) => s.status === 'delivered').reduce((t, s) => t + s.cod_paisa, 0);
  return (
    <Page title={t('myday.title', { name: user.name.split(' ')[0] })}>
      <ErrorBox error={routes.error || detail.error || a.error} />
      {!route ? (
        <Empty>{t('myday.none')}</Empty>
      ) : (
        <>
          <div className="stats">
            <Stat label={t('myday.stops')} value={stops.length} />
            <Stat
              label={t('myday.done')}
              value={stops.filter((s) => s.done_at).length}
              tone="green"
            />
            <Stat label={t('myday.cash')} value={<Money paisa={cod} />} tone="amber" />
          </div>
          {detail.data?.status === 'planned' && (
            <button
              className="primary wide"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await post(`/routes/${route.id}/start`);
                  detail.reload();
                })
              }
            >
              {t('myday.start')}
            </button>
          )}
          <ol className="stops">
            {stops.map((s) => (
              <StopCard key={s.id} stop={s} onDone={detail.reload} />
            ))}
          </ol>
        </>
      )}
      {pickups.data?.items.length > 0 && (
        <section className="card">
          <h2>{t('myday.pickups')}</h2>
          {pickups.data.items.map((p) => (
            <p key={p.id}>
              <Link to={`/pickups/${p.id}`}>{p.merchant_name}</Link> · {label(p.slot)} · {p.address}{' '}
              · {t('myday.parcels', { n: p.expected_parcels })}
            </p>
          ))}
        </section>
      )}
      <section className="card row">
        <button
          className="primary"
          disabled={a.busy}
          onClick={() =>
            a.run(async () => {
              const r = await post('/attendance/check-in');
              window.alert(r.late ? `Checked in, ${r.late_minutes} minutes late` : 'Checked in');
            })
          }
        >
          {t('myday.check_in')}
        </button>
        <button disabled={a.busy} onClick={() => a.run(() => post('/attendance/check-out'))}>
          {t('myday.check_out')}
        </button>
      </section>
      <MyVehicle courierId={user.courier_id} />
    </Page>
  );
}
