import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { dateTime } from '../lib/format.js';
import { Badge } from '../components/ui.jsx';
import { useT, LangToggle } from '../i18n/index.jsx';

function RecipientActions({ token, onChanged }) {
  const { t } = useT();
  const [opt, setOpt] = useState(null);
  const [day, setDay] = useState('');
  const [text, setText] = useState('');
  const [stars, setStars] = useState(0);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState(null);
  const load = useCallback(() => {
    fetch(`/api/track/${token}/options`)
      .then((r) => (r.ok ? r.json() : null))
      .then((o) => {
        setOpt(o);
        setText(o?.instructions ?? '');
      });
  }, [token]);
  useEffect(load, [load]);
  const send = async (path, body, ok) => {
    const r = await fetch(`/api/track/${token}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    setMsg(
      r.ok ? { ok: true, text: ok } : { ok: false, text: data.error?.message ?? t('track.error') },
    );
    load();
    onChanged();
  };
  if (!opt) return null;
  return (
    <section className="card">
      {msg && <div className={msg.ok ? 'ok' : 'error'}>{msg.text}</div>}
      {opt.can_reschedule && (
        <div className="row">
          <b>{t('track.not_home')}</b>
          <select value={day} onChange={(e) => setDay(e.target.value)}>
            <option value="">{t('track.choose_day')}</option>
            {opt.reschedule_dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <button
            disabled={!day}
            onClick={() => send('reschedule', { date: day }, t('track.moved', { date: day }))}
          >
            {t('track.move')}
          </button>
        </div>
      )}
      {opt.can_leave_instructions && (
        <div className="row" style={{ marginTop: 8 }}>
          <input
            style={{ flex: 1 }}
            maxLength={200}
            placeholder={t('track.instructions')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            disabled={!text.trim()}
            onClick={() => send('instructions', { text }, t('track.saved'))}
          >
            {t('track.save')}
          </button>
        </div>
      )}
      {opt.can_return && (
        <div className="row" style={{ marginTop: 8 }}>
          <b>{t('track.return')}</b>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-label={t('track.return_reason')}
          >
            <option value="">{t('track.return_reason')}</option>
            {['damaged', 'wrong_item', 'not_as_described', 'changed_mind'].map((r) => (
              <option key={r} value={r}>
                {t(`return.${r}`)}
              </option>
            ))}
          </select>
          <button
            disabled={!reason}
            onClick={() => send('return', { reason }, t('track.return_sent'))}
          >
            {t('track.return_send')}
          </button>
        </div>
      )}
      {opt.can_rate && (
        <div className="row" style={{ marginTop: 8 }}>
          <b>{t('track.rate')}</b>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              className="link"
              aria-label={`${n} stars`}
              onClick={() => setStars(n)}
              style={{ fontSize: 22 }}
            >
              {n <= stars ? '★' : '☆'}
            </button>
          ))}
          <button disabled={!stars} onClick={() => send('feedback', { stars }, t('track.thanks'))}>
            {t('track.send')}
          </button>
        </div>
      )}
    </section>
  );
}

export default function Track() {
  const { t } = useT();
  const { token } = useParams();
  const nav = useNavigate();
  const [input, setInput] = useState(token ?? '');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    document.title = `${t('track.title')} · ${t('app.name')}`;
    if (!token) return;
    setData(null);
    setError(null);
    fetch(`/api/track/${encodeURIComponent(token)}`)
      .then(async (r) => {
        if (!r.ok)
          throw new Error(r.status === 404 ? t('track.not_found') : t('track.unavailable'));
        setData(await r.json());
      })
      .catch(setError);
  }, [token]);
  return (
    <div className="track">
      <header className="track-head">
        <span className="logo">LM</span> {t('app.name')} · {t('track.title')} <LangToggle />
      </header>
      <form
        className="track-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim()) nav(`/track/${input.trim()}`);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t('track.placeholder')}
        />
        <button className="primary">{t('track.button')}</button>
      </form>
      {error && <div className="error">{error.message}</div>}
      {data && (
        <section className="card">
          <h2>
            {t(`status.${data.status}`)} <Badge value={data.status} />
          </h2>
          <p>{t('track.from', { merchant: data.merchant, ref: data.reference })}</p>
          {!['delivered', 'returned', 'cancelled'].includes(data.status) && (
            <p>{t('track.expected', { date: data.promised_date })}</p>
          )}
          <ol className="timeline">
            {data.timeline.map((e, i) => (
              <li key={i}>
                <span className="t">{dateTime(e.at)}</span> {t(`status.${e.status}`)}
              </li>
            ))}
          </ol>
        </section>
      )}
      {data && <RecipientActions token={token} onChanged={() => setVersion((v) => v + 1)} />}
    </div>
  );
}
