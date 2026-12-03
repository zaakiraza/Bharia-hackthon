import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate, Link, useLocation } from 'react-router-dom';
import { useAuth, MENU, canSee } from '../lib/auth.jsx';
import { useT, LangToggle } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { useDebounced } from '../lib/hooks.js';
import { label } from '../lib/format.js';

function GlobalSearch() {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(false);
  const dq = useDebounced(q, 250);
  const nav = useNavigate();
  const box = useRef(null);
  useEffect(() => {
    if (dq.trim().length < 2) {
      setRes(null);
      return;
    }
    let live = true;
    api(`/search${qs({ q: dq })}`)
      .then((r) => {
        if (live) setRes(r);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [dq]);
  useEffect(() => {
    const h = (e) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        box.current?.focus();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const go = (to) => {
    setOpen(false);
    setQ('');
    nav(to);
  };
  const groups = res
    ? [
        [
          'Shipments',
          res.shipments,
          (s) => `/shipments/${s.id}`,
          (s) =>
            `${s.id} · ${s.recipient_name}${s.recipient_name_ur ? ` (${s.recipient_name_ur})` : ''} · ${label(s.status)}`,
        ],
        ['Merchants', res.merchants, (m) => `/merchants/${m.id}`, (m) => `${m.name} · ${m.code}`],
        [
          'Couriers',
          res.couriers,
          (c) => `/couriers/${c.id}`,
          (c) => `${c.name} · ${c.id} · ${label(c.zone)}`,
        ],
        ['Tickets', res.tickets, (t) => `/tickets/${t.id}`, (t) => `#${t.number} ${t.subject}`],
      ].filter(([, list]) => list?.length)
    : [];
  return (
    <div
      className="search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <input
        ref={box}
        value={q}
        placeholder={t('top.search')}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && q.trim()) go(`/shipments?q=${encodeURIComponent(q.trim())}`);
        }}
      />
      {open && res && (
        <div className="search-pop">
          {groups.length === 0 && <div className="muted pad">No matches</div>}
          {groups.map(([title, list, to, text]) => (
            <div key={title}>
              <div className="search-h">{title}</div>
              {list.map((x) => (
                <button key={x.id} className="search-item" onMouseDown={() => go(to(x))}>
                  {text(x)}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { t } = useT();
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setMenuOpen(false), [loc.pathname]);
  const items = MENU.filter((m) => canSee(m, user.role));
  return (
    <div className="shell">
      <aside className={`side${menuOpen ? ' open' : ''}`}>
        <Link to="/" className="brand">
          <span className="logo">LM</span> {t('app.name')}
        </Link>
        <nav>
          {items.map((m) => (
            <div key={m.to}>
              {m.section && <div className="nav-section">{t(`section.${m.section}`)}</div>}
              <NavLink to={m.to} end={m.to === '/' || m.to === '/shipments'}>
                {t(`nav.${m.to}`)}
              </NavLink>
            </div>
          ))}
        </nav>
      </aside>
      <div className="main">
        <div className="top">
          <button className="burger" onClick={() => setMenuOpen((v) => !v)} aria-label="Menu">
            ☰
          </button>
          {user.role !== 'courier' && <GlobalSearch />}
          <div className="me">
            <Link to="/profile">{user.name}</Link>
            <span className="badge grey">{label(user.role)}</span>
            <LangToggle />
            <button className="link" onClick={logout}>
              {t('top.signout')}
            </button>
          </div>
        </div>
        <main>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
