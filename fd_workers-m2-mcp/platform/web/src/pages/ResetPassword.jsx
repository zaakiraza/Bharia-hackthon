import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ErrorBox, Field } from '../components/ui.jsx';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);

  const ask = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/auth/password/forgot', { method: 'POST', body: { email } });
      setDone(true);
    } catch (err) {
      setError(err);
    }
  };
  const reset = async (e) => {
    e.preventDefault();
    setError(null);
    if (pw !== pw2) {
      setError(new Error('The passwords do not match'));
      return;
    }
    try {
      await api('/auth/password/reset', { method: 'POST', body: { token, password: pw } });
      setDone(true);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="auth">
      {token ? (
        <form className="auth-card" onSubmit={reset}>
          <h1>Choose a new password</h1>
          {done ? (
            <p>
              Your password is changed. <Link to="/login">Sign in</Link>
            </p>
          ) : (
            <>
              <ErrorBox error={error} />
              <Field label="New password" hint="At least 10 characters">
                <input
                  type="password"
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  minLength={10}
                  required
                />
              </Field>
              <Field label="Repeat password">
                <input
                  type="password"
                  value={pw2}
                  onChange={(e) => setPw2(e.target.value)}
                  required
                />
              </Field>
              <button className="primary wide">Change password</button>
            </>
          )}
        </form>
      ) : (
        <form className="auth-card" onSubmit={ask}>
          <h1>Reset your password</h1>
          {done ? (
            <p>
              If that email has an account, a reset link is on its way. It works once, for 30
              minutes.
            </p>
          ) : (
            <>
              <ErrorBox error={error} />
              <Field label="Email">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </Field>
              <button className="primary wide">Send reset link</button>
            </>
          )}
          <p className="small">
            <Link to="/login">Back to sign in</Link>
          </p>
        </form>
      )}
    </div>
  );
}
