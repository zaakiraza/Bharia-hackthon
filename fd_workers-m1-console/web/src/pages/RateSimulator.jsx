import { useEffect, useState } from 'react';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { useApi, useDebounced } from '../lib/hooks.js';
import { post } from '../lib/api.js';
import { Page, Field, Select, KeyValue, Money, ErrorBox } from '../components/ui.jsx';
import { ZONES, toPaisa, kg, todayPkt } from '../lib/format.js';

export default function RateSimulator() {
  const { user } = useAuth();
  const staff = hasRole(user, 'admin', 'finance', 'dispatcher', 'support');
  const merchants = useApi(staff ? '/merchants?per_page=100' : null);
  const [f, setF] = useState({
    merchant_id: '',
    date: todayPkt(),
    zone: 'central',
    weight: '1',
    l: '20',
    w: '15',
    h: '10',
    cod: '',
    fragile: false,
    service: 'standard',
  });
  const [q, setQ] = useState(null);
  const [err, setErr] = useState(null);
  const df = useDebounced(f, 300);
  useEffect(() => {
    if (staff && !df.merchant_id) return;
    const cod = df.cod ? toPaisa(df.cod) : 0;
    if (Number.isNaN(cod)) return;
    post('/rate-cards/quote', {
      merchant_id: staff ? df.merchant_id : undefined,
      date: df.date,
      zone: df.zone,
      weight_g: Math.round(Number(df.weight) * 1000),
      length_cm: Number(df.l),
      width_cm: Number(df.w),
      height_cm: Number(df.h),
      cod_paisa: cod,
      fragile: df.fragile,
      service: df.service,
    })
      .then((r) => {
        setQ(r);
        setErr(null);
      })
      .catch((e) => {
        setQ(null);
        setErr(e);
      });
  }, [df, staff]);
  const set = (k) => (v) =>
    setF({
      ...f,
      [k]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v,
    });
  return (
    <Page title="Price calculator">
      <p className="muted">
        Prices follow the rate card in force on the chosen booking day. Amounts are in PKR.
      </p>
      <div className="grid2">
        <section className="card form">
          {staff && (
            <Field label="Merchant">
              <Select
                value={f.merchant_id}
                onChange={set('merchant_id')}
                placeholder="Choose…"
                options={(merchants.data?.items ?? []).map((m) => ({ value: m.id, label: m.name }))}
              />
            </Field>
          )}
          <Field label="Booking day">
            <input type="date" value={f.date} onChange={set('date')} />
          </Field>
          <Field label="Delivery zone">
            <Select value={f.zone} onChange={set('zone')} options={ZONES} />
          </Field>
          <Field label="Weight (kg)">
            <input value={f.weight} onChange={set('weight')} />
          </Field>
          <div className="row">
            <Field label="L (cm)">
              <input style={{ width: 70 }} value={f.l} onChange={set('l')} />
            </Field>
            <Field label="W (cm)">
              <input style={{ width: 70 }} value={f.w} onChange={set('w')} />
            </Field>
            <Field label="H (cm)">
              <input style={{ width: 70 }} value={f.h} onChange={set('h')} />
            </Field>
          </div>
          <Field label="Cash on delivery">
            <input value={f.cod} onChange={set('cod')} placeholder="0" />
          </Field>
          <Field label="Service">
            <Select value={f.service} onChange={set('service')} options={['standard', 'express']} />
          </Field>
          <label className="inline">
            <input type="checkbox" checked={f.fragile} onChange={set('fragile')} /> Fragile
          </label>
        </section>
        <section className="card">
          <h2>Price</h2>
          <ErrorBox error={err} />
          {q && (
            <KeyValue
              items={[
                ['Chargeable weight', kg(q.chargeable_g)],
                ['Rate card version', q.version],
                ['Base', <Money paisa={q.base} />],
                ['Fuel', <Money paisa={q.surcharges.fuel} />],
                ['COD handling', <Money paisa={q.surcharges.cod} />],
                ['Fragile', <Money paisa={q.surcharges.fragile} />],
                ['Same-day', <Money paisa={q.surcharges.same_day} />],
                ['Discount', <Money paisa={-q.discount} />],
                ['Taxable', <Money paisa={q.taxable} />],
                ['Sales tax', <Money paisa={q.tax} />],
                ['Total', <Money paisa={q.total} strong />],
              ]}
            />
          )}
        </section>
      </div>
    </Page>
  );
}
