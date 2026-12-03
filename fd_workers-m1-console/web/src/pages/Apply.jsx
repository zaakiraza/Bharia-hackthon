// Public merchant sign-up. No login: the applicant keeps an access key to upload documents and check status.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Field, ErrorBox, Badge } from '../components/ui.jsx';
import { label } from '../lib/format.js';

const EMPTY = {
  business_name: '',
  contact_name: '',
  email: '',
  phone: '',
  ntn: '',
  owner_cnic: '',
  address: '',
  postcode: '',
  expected_monthly_parcels: '',
};
const KEY = 'lm.application';

async function call(path, opts = {}) {
  const r = await fetch(`/api/onboarding${path}`, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.error?.message ?? 'Request failed');
    e.details = data.error?.details;
    throw e;
  }
  return data;
}

export default function Apply() {
  const [saved, setSaved] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(KEY));
    } catch {
      return null;
    }
  });
  const [f, setF] = useState(EMPTY);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [kind, setKind] = useState('business_registration');
  useEffect(() => {
    document.title = 'Ship with Last Mile';
  }, []);
  useEffect(() => {
    if (!saved) return;
    call(`/applications/${saved.id}`, { headers: { 'X-Application-Key': saved.key } })
      .then(setStatus)
      .catch(setError);
  }, [saved]);
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const r = await call('/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...f,
          expected_monthly_parcels: Number(f.expected_monthly_parcels || 0),
        }),
      });
      const s = { id: r.application.id, key: r.access_key };
      localStorage.setItem(KEY, JSON.stringify(s));
      setSaved(s);
    } catch (err) {
      setError(err);
    }
  };
  const upload = async (file) => {
    setError(null);
    try {
      setStatus(
        await call(`/applications/${saved.id}/documents?kind=${kind}`, {
          method: 'POST',
          body: file,
          headers: {
            'Content-Type': file.type,
            'X-File-Name': file.name,
            'X-Application-Key': saved.key,
          },
        }),
      );
    } catch (err) {
      setError(err);
    }
  };
  const inp = (k, props = {}) => (
    <input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} />
  );
  return (
    <div className="track">
      <header className="track-head">
        <span className="logo">LM</span> Ship with Last Mile
      </header>
      <ErrorBox error={error} />
      {saved && status ? (
        <section className="card form">
          <h2>
            Application {status.id} <Badge value={status.status} />
          </h2>
          {status.message && <div className="error">{status.message}</div>}
          <p>
            Documents:{' '}
            {status.documents.length
              ? status.documents.map((d) => `${label(d.kind)} (${d.name ?? 'file'})`).join(', ')
              : 'none yet'}
          </p>
          {['submitted', 'in_review', 'more_info'].includes(status.status) && (
            <div className="row">
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                {['business_registration', 'utility_bill', 'cnic_copy', 'other'].map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
              </select>
              <input
                type="file"
                accept="image/*,application/pdf"
                onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
              />
            </div>
          )}
          {status.status === 'approved' && (
            <p>
              Welcome aboard. Check your email for the link to set your password, then{' '}
              <Link to="/login">sign in</Link>.
            </p>
          )}
          <button
            className="link"
            onClick={() => {
              localStorage.removeItem(KEY);
              setSaved(null);
              setStatus(null);
            }}
          >
            Start a new application
          </button>
        </section>
      ) : (
        <form className="card form" onSubmit={submit}>
          <p>Tell us about your business. We reply within two working days.</p>
          <div className="grid2">
            <Field label="Business name">{inp('business_name')}</Field>
            <Field label="Your name">{inp('contact_name')}</Field>
            <Field label="Email">{inp('email', { type: 'email' })}</Field>
            <Field label="Mobile">{inp('phone', { placeholder: '03001234567' })}</Field>
            <Field label="NTN" hint="1234567-8">
              {inp('ntn')}
            </Field>
            <Field label="Owner's CNIC" hint="35202-1234567-1">
              {inp('owner_cnic')}
            </Field>
            <Field label="Pickup address">{inp('address')}</Field>
            <Field label="Postcode">
              {inp('postcode', { maxLength: 5, inputMode: 'numeric' })}
            </Field>
            <Field label="Parcels a month">
              {inp('expected_monthly_parcels', { inputMode: 'numeric' })}
            </Field>
          </div>
          <button className="primary">Apply</button>
        </form>
      )}
    </div>
  );
}
