import { useState } from 'react';
import { useAuth } from '../lib/auth.jsx';
import { patch } from '../lib/api.js';
import { useAction, useUnsavedGuard } from '../lib/hooks.js';
import { Page, Field, ErrorBox, KeyValue } from '../components/ui.jsx';
import { label } from '../lib/format.js';
import SecurityPanel from '../components/SecurityPanel.jsx';

export default function Profile() {
  const { user, setUser } = useAuth();
  const [form, setForm] = useState({ name: user.name, phone: user.phone ?? '' });
  const [pw, setPw] = useState({ current_password: '', password: '' });
  const [saved, setSaved] = useState('');
  const a = useAction();
  const dirty = form.name !== user.name || form.phone !== (user.phone ?? '');
  useUnsavedGuard(dirty);
  const save = (e) => {
    e.preventDefault();
    a.run(async () => {
      const u = await patch('/auth/me', {
        name: form.name,
        ...(form.phone ? { phone: form.phone } : {}),
      });
      setUser({ ...user, ...u });
      setSaved('Profile saved');
    });
  };
  const change = (e) => {
    e.preventDefault();
    a.run(async () => {
      await patch('/auth/me', pw);
      setPw({ current_password: '', password: '' });
      setSaved('Password changed');
    });
  };
  return (
    <Page title="My profile">
      <KeyValue
        items={[
          ['Email', user.email],
          ['Role', label(user.role)],
          user.merchant_id && ['Merchant', user.merchant_id],
          user.courier_id && ['Courier', user.courier_id],
        ]}
      />
      {user.must_change_password ? (
        <div className="error">Your administrator asked you to choose a new password.</div>
      ) : null}
      <ErrorBox error={a.error} />
      {saved && <div className="ok">{saved}</div>}
      <form className="card form" onSubmit={save}>
        <h2>Details</h2>
        <Field label="Name">
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Mobile" hint="03001234567">
          <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </Field>
        <button className="primary" disabled={!dirty || a.busy}>
          Save
        </button>
      </form>
      <form className="card form" onSubmit={change}>
        <h2>Password</h2>
        <Field label="Current password">
          <input
            type="password"
            value={pw.current_password}
            onChange={(e) => setPw({ ...pw, current_password: e.target.value })}
          />
        </Field>
        <Field label="New password" hint="At least 10 characters">
          <input
            type="password"
            value={pw.password}
            onChange={(e) => setPw({ ...pw, password: e.target.value })}
          />
        </Field>
        <button className="primary" disabled={!pw.password || a.busy}>
          Change password
        </button>
      </form>
      <SecurityPanel />
    </Page>
  );
}
