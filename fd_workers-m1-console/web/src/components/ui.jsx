import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { label, rupees } from '../lib/format.js';

export function Page({ title, actions, crumbs, children }) {
  useEffect(() => {
    document.title = `${title} · Last Mile`;
  }, [title]);
  return (
    <div className="page">
      {crumbs && (
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i}>
              {c.to ? <Link to={c.to}>{c.label}</Link> : c.label}
              {i < crumbs.length - 1 && <span className="sep">/</span>}
            </span>
          ))}
        </nav>
      )}
      <header className="page-head">
        <h1>{title}</h1>
        {actions && <div className="actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

const TONE = {
  booked: 'blue',
  assigned: 'indigo',
  out_for_delivery: 'amber',
  attempted: 'orange',
  delivered: 'green',
  return_to_origin: 'red',
  returned: 'grey',
  cancelled: 'grey',
  open: 'blue',
  pending: 'amber',
  resolved: 'green',
  closed: 'grey',
  issued: 'blue',
  paid: 'green',
  void: 'grey',
  draft: 'amber',
  approved: 'green',
  rejected: 'red',
  sent: 'green',
  failed: 'red',
  skipped: 'grey',
  delivered_hook: 'green',
  planned: 'blue',
  started: 'amber',
  done: 'green',
  matched: 'green',
  mismatch: 'red',
  missing: 'orange',
  ok: 'green',
  due_soon: 'amber',
  breached: 'red',
  met: 'green',
  received: 'green',
  active: 'green',
  suspended: 'orange',
  left: 'grey',
};
export function Badge({ value, tone }) {
  return <span className={`badge ${tone ?? TONE[value] ?? 'grey'}`}>{label(value)}</span>;
}

export function Money({ paisa, strong }) {
  const t = <span className="num">{rupees(paisa)}</span>;
  return strong ? <b>{t}</b> : t;
}

export function Loading() {
  return <div className="muted pad">Loading…</div>;
}

export function ErrorBox({ error }) {
  if (!error) return null;
  const d =
    error.details && typeof error.details === 'object'
      ? Object.entries(error.details).filter(([k]) => k !== 'retry_after')
      : [];
  return (
    <div className="error" role="alert">
      {error.message}
      {d.length > 0 && (
        <ul>
          {d.map(([k, v]) => (
            <li key={k}>
              <b>{label(k)}</b> {String(v)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Empty({ children = 'Nothing here yet.' }) {
  return <div className="empty">{children}</div>;
}

export function Table({ columns, rows, rowKey = 'id', onRow, empty }) {
  if (!rows?.length) return <Empty>{empty}</Empty>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key ?? c.label} className={c.num ? 'n' : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={typeof rowKey === 'function' ? rowKey(r) : r[rowKey]}
              onClick={onRow ? () => onRow(r) : undefined}
              className={onRow ? 'click' : undefined}
            >
              {columns.map((c) => (
                <td key={c.key ?? c.label} className={c.num ? 'n' : undefined}>
                  {c.render ? c.render(r) : r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, per, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / per));
  return (
    <div className="pager">
      <span className="muted">{total.toLocaleString()} results</span>
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span>
        Page {page} of {pages}
      </span>
      <button disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </div>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={active === t.id}
          className={active === t.id ? 'on' : ''}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.count !== undefined && <span className="count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, footer }) {
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', h);
    ref.current?.querySelector('input, select, textarea, button')?.focus();
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div
      className="modal-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button className="x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export function Field({ label: l, hint, error, children }) {
  return (
    <label className={`field${error ? ' bad' : ''}`}>
      <span className="l">{l}</span>
      {children}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="err">{error}</span>}
    </label>
  );
}

export function Stat({ label: l, value, tone, to }) {
  const body = (
    <>
      <div className="v">{value}</div>
      <div className="l">{l}</div>
    </>
  );
  return to ? (
    <Link className={`stat ${tone ?? ''}`} to={to}>
      {body}
    </Link>
  ) : (
    <div className={`stat ${tone ?? ''}`}>{body}</div>
  );
}

export function KeyValue({ items }) {
  return (
    <dl className="kv">
      {items.filter(Boolean).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Select({ value, onChange, options, placeholder }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) =>
        typeof o === 'string' ? (
          <option key={o} value={o}>
            {label(o)}
          </option>
        ) : (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ),
      )}
    </select>
  );
}
