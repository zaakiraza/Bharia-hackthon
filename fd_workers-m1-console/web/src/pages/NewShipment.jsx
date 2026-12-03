import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { api, post, qs } from '../lib/api.js';
import { useApi, useUnsavedGuard, useDebounced } from '../lib/hooks.js';
import { Page, Field, ErrorBox, Money, KeyValue, Select } from '../components/ui.jsx';
import { toPaisa, kg, label } from '../lib/format.js';

const STEPS = ['Recipient', 'Parcel', 'Service and payment', 'Review'];
const EMPTY = {
  merchant_id: '',
  merchant_ref: '',
  recipient_name: '',
  recipient_name_ur: '',
  recipient_phone: '',
  line1: '',
  line2: '',
  postcode: '',
  weight_kg: '',
  length_cm: '',
  width_cm: '',
  height_cm: '',
  description: '',
  fragile: false,
  service: 'standard',
  priority: false,
  cod: '',
  window_start: '',
  window_end: '',
};

function toBody(f) {
  const grams = Math.round(Number(f.weight_kg) * 1000);
  return {
    merchant_id: f.merchant_id || undefined,
    merchant_ref: f.merchant_ref || undefined,
    recipient_name: f.recipient_name,
    recipient_name_ur: f.recipient_name_ur || undefined,
    recipient_phone: f.recipient_phone,
    line1: f.line1,
    line2: f.line2 || undefined,
    postcode: f.postcode,
    weight_g: grams,
    length_cm: Number(f.length_cm),
    width_cm: Number(f.width_cm),
    height_cm: Number(f.height_cm),
    description: f.description || undefined,
    fragile: f.fragile,
    service: f.service,
    priority: f.priority,
    cod_paisa: f.cod ? toPaisa(f.cod) : 0,
    window_start: f.window_start || undefined,
    window_end: f.window_end || undefined,
  };
}

function stepErrors(step, f, zone) {
  const e = {};
  if (step === 0) {
    if (!f.recipient_name.trim()) e.recipient_name = 'Required';
    if (!/^(\+92|0)3\d{9}$/.test(f.recipient_phone.replace(/[\s-]/g, '')))
      e.recipient_phone = 'A mobile number like 03001234567';
    if (!f.line1.trim()) e.line1 = 'Required';
    if (!/^\d{5}$/.test(f.postcode)) e.postcode = '5 digits';
    else if (zone === null) e.postcode = 'Outside our delivery area';
  }
  if (step === 1) {
    if (!(Number(f.weight_kg) > 0)) e.weight_kg = 'Weight in kg';
    for (const k of ['length_cm', 'width_cm', 'height_cm'])
      if (!(Number.isInteger(Number(f[k])) && Number(f[k]) > 0)) e[k] = 'Whole cm';
  }
  if (step === 2) {
    if (f.cod && Number.isNaN(toPaisa(f.cod))) e.cod = 'An amount like 1500 or 1500.50';
    if ((f.window_start && !f.window_end) || (!f.window_start && f.window_end))
      e.window_end = 'Give both start and end';
    if (f.window_start && f.window_end && f.window_start >= f.window_end)
      e.window_end = 'End must be after start';
  }
  return e;
}

export default function NewShipment() {
  const { user } = useAuth();
  const nav = useNavigate();
  const staff = hasRole(user, 'admin', 'dispatcher');
  const merchants = useApi(staff ? '/merchants?per_page=100' : null);
  const addresses = useApi(`/addresses${staff ? '' : ''}`);
  const [step, setStep] = useState(0);
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [zone, setZone] = useState(undefined);
  const [quote, setQuote] = useState(null);
  const dirty = !done && JSON.stringify(f) !== JSON.stringify(EMPTY);
  useUnsavedGuard(dirty);
  const set = (k) => (e) =>
    setF({
      ...f,
      [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e,
    });
  const pc = useDebounced(f.postcode, 300);
  useEffect(() => {
    if (!/^\d{5}$/.test(pc)) {
      setZone(undefined);
      return;
    }
    api(`/zones/lookup${qs({ postcode: pc })}`)
      .then((z) => setZone(z.code))
      .catch(() => setZone(null));
  }, [pc]);
  const body = useMemo(() => toBody(f), [f]);
  useEffect(() => {
    if (step !== 3 || !zone) return;
    setQuote(null);
    post('/rate-cards/quote', {
      merchant_id: body.merchant_id,
      zone,
      weight_g: body.weight_g,
      length_cm: body.length_cm,
      width_cm: body.width_cm,
      height_cm: body.height_cm,
      cod_paisa: body.cod_paisa,
      fragile: body.fragile,
      service: body.service,
    })
      .then(setQuote)
      .catch(setError);
  }, [step, zone, body]);

  const next = () => {
    const e = stepErrors(step, f, zone);
    if (staff && step === 0 && !f.merchant_id) e.merchant_id = 'Choose the merchant';
    setErrors(e);
    if (!Object.keys(e).length) setStep(step + 1);
  };
  useEffect(() => {
    if (done) nav(`/shipments/${done}`, { replace: true });
  }, [done, nav]);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const s = await post('/shipments', body);
      // Navigate after the render that clears the unsaved-changes guard.
      setDone(s.id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const [params] = useSearchParams();
  useEffect(() => {
    const id = params.get('address');
    const a = id && addresses.data?.find((x) => x.id === id);
    if (a) fill(a);
  }, [addresses.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const fill = (a) =>
    setF({
      ...f,
      recipient_name: a.name,
      recipient_phone: a.phone ?? '',
      line1: a.line1,
      line2: a.line2 ?? '',
      postcode: a.postcode,
    });
  const inp = (k, props = {}) => <input value={f[k]} onChange={set(k)} {...props} />;

  return (
    <Page
      title="New shipment"
      crumbs={[{ to: '/shipments', label: 'Shipments' }, { label: 'New' }]}
      actions={<Link to="/imports">Many at once? Bulk import</Link>}
    >
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>
      <ErrorBox error={error} />
      <div className="card form">
        {step === 0 && (
          <>
            {staff && (
              <Field label="Merchant" error={errors.merchant_id}>
                <Select
                  value={f.merchant_id}
                  onChange={set('merchant_id')}
                  placeholder="Choose…"
                  options={(merchants.data?.items ?? []).map((m) => ({
                    value: m.id,
                    label: `${m.name} (${m.code})`,
                  }))}
                />
              </Field>
            )}
            {addresses.data?.length > 0 && (
              <Field label="From address book">
                <Select
                  value=""
                  onChange={(id) => fill(addresses.data.find((a) => a.id === id))}
                  placeholder="Choose a saved address…"
                  options={addresses.data.map((a) => ({
                    value: a.id,
                    label: `${a.label} · ${a.name}`,
                  }))}
                />
              </Field>
            )}
            <div className="grid2">
              <Field label="Recipient name" error={errors.recipient_name}>
                {inp('recipient_name')}
              </Field>
              <Field label="Name in Urdu (optional)">
                {inp('recipient_name_ur', { dir: 'rtl' })}
              </Field>
              <Field label="Mobile" error={errors.recipient_phone}>
                {inp('recipient_phone', { placeholder: '03001234567' })}
              </Field>
              <Field
                label="Your order reference"
                hint="Sending the same reference twice within 10 minutes creates one shipment"
              >
                {inp('merchant_ref')}
              </Field>
              <Field label="Address line 1" error={errors.line1}>
                {inp('line1')}
              </Field>
              <Field label="Address line 2">{inp('line2')}</Field>
              <Field
                label="Postcode"
                error={errors.postcode}
                hint={zone ? `Zone: ${label(zone)}` : ''}
              >
                {inp('postcode', { inputMode: 'numeric', maxLength: 5 })}
              </Field>
            </div>
          </>
        )}
        {step === 1 && (
          <div className="grid2">
            <Field label="Weight (kg)" error={errors.weight_kg}>
              {inp('weight_kg', { inputMode: 'decimal' })}
            </Field>
            <Field label="Contents">{inp('description')}</Field>
            <Field label="Length (cm)" error={errors.length_cm}>
              {inp('length_cm', { inputMode: 'numeric' })}
            </Field>
            <Field label="Width (cm)" error={errors.width_cm}>
              {inp('width_cm', { inputMode: 'numeric' })}
            </Field>
            <Field label="Height (cm)" error={errors.height_cm}>
              {inp('height_cm', { inputMode: 'numeric' })}
            </Field>
            <label className="inline">
              <input type="checkbox" checked={f.fragile} onChange={set('fragile')} /> Fragile
            </label>
          </div>
        )}
        {step === 2 && (
          <div className="grid2">
            <Field label="Service">
              <Select
                value={f.service}
                onChange={set('service')}
                options={[
                  { value: 'standard', label: 'Standard (same day if booked before 12:00)' },
                  { value: 'express', label: 'Same-day express (until 15:00)' },
                ]}
              />
            </Field>
            <label className="inline">
              <input type="checkbox" checked={f.priority} onChange={set('priority')} /> Priority
              (hospitals, pharmacies)
            </label>
            <Field
              label="Cash on delivery (PKR)"
              error={errors.cod}
              hint="Leave empty if prepaid. Over 50,000 is held for verification."
            >
              {inp('cod', { inputMode: 'decimal' })}
            </Field>
            <span />
            <Field label="Window start (optional)">
              <input type="time" value={f.window_start} onChange={set('window_start')} />
            </Field>
            <Field label="Window end" error={errors.window_end}>
              <input type="time" value={f.window_end} onChange={set('window_end')} />
            </Field>
          </div>
        )}
        {step === 3 && (
          <>
            <KeyValue
              items={[
                ['Recipient', `${f.recipient_name}, ${f.recipient_phone}`],
                ['Address', [f.line1, f.line2, f.postcode].filter(Boolean).join(', ')],
                ['Zone', label(zone)],
                [
                  'Parcel',
                  `${kg(body.weight_g)}, ${f.length_cm} × ${f.width_cm} × ${f.height_cm} cm${f.fragile ? ', fragile' : ''}`,
                ],
                ['Service', label(f.service)],
                ['COD', body.cod_paisa ? <Money paisa={body.cod_paisa} /> : 'Prepaid'],
              ]}
            />
            {quote ? (
              <KeyValue
                items={[
                  ['Chargeable weight', kg(quote.chargeable_g)],
                  ['Base', <Money paisa={quote.base} />],
                  ['Surcharges', <Money paisa={quote.surcharge} />],
                  ['Discount', <Money paisa={-quote.discount} />],
                  ['Sales tax', <Money paisa={quote.tax} />],
                  ['Total', <Money paisa={quote.total} strong />],
                ]}
              />
            ) : (
              <p className="muted">Calculating price…</p>
            )}
          </>
        )}
        <div className="wizard-nav">
          {step > 0 && <button onClick={() => setStep(step - 1)}>Back</button>}
          {step < 3 ? (
            <button className="primary" onClick={next}>
              Next
            </button>
          ) : (
            <button className="primary" disabled={busy} onClick={submit}>
              {busy ? 'Booking…' : 'Book shipment'}
            </button>
          )}
        </div>
      </div>
    </Page>
  );
}
