import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { ErrorBox, Field } from '../components/ui.jsx';
import { useT, LangToggle } from '../i18n/index.jsx';

export default function Login() {
  const { user, login } = useAuth();
  const { t } = useT();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needOtp, setNeedOtp] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const next = params.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
  if (user) return <Navigate to={safeNext} replace />;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password, otp);
      nav(safeNext, { replace: true });
    } catch (err) {
      if (err.code === 'otp_required') setNeedOtp(true);
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand big">
          <span className="logo">LM</span> {t('app.name')}
        </div>
        <h1>{t('login.title')}</h1>
        <ErrorBox error={error} />
        <Field label={t('login.email')}>
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </Field>
        <Field label={t('login.password')}>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>
        {needOtp && (
          <Field label={t('login.otp')} hint={t('login.otp_hint')}>
            <input
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              autoFocus
            />
          </Field>
        )}
        <button className="primary wide" disabled={busy}>
          {busy ? t('login.busy') : t('login.submit')}
        </button>
        <p className="muted small">
          <Link to="/reset">{t('login.forgot')}</Link> · <Link to="/track">{t('login.track')}</Link>{' '}
          · <Link to="/apply">{t('login.apply')}</Link> · <LangToggle />
        </p>
      </form>
    </div>
  );
}
