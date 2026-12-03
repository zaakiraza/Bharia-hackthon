import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { qs, post, del, download, api } from '../lib/api.js';
import { Page, Table, Pager, Badge, Money, Loading, ErrorBox, Select } from '../components/ui.jsx';
import { STATUSES, ZONES, label, date } from '../lib/format.js';
import { afterBulk, afterChange, pageFullySelected, toggleOne, togglePage, viewQuery } from '../lib/selection.js';

const DEFAULTS = {
  q: '',
  status: '',
  zone: '',
  service: '',
  priority: '',
  on_hold: '',
  cod: '',
  promised_date: '',
  date_from: '',
  date_to: '',
  merchant_id: '',
  courier_id: '',
  sort: '',
  page: '1',
};

function SavedFilters({ current, apply }) {
  const saved = useApi('/auth/me/filters?screen=shipments');
  const [name, setName] = useState('');
  const save = async () => {
    if (!name.trim()) return;
    await post('/auth/me/filters', { screen: 'shipments', name: name.trim(), query: current });
    setName('');
    saved.reload();
  };
  return (
    <div className="saved">
      <span className="muted">Saved views:</span>
      {saved.data?.map((f) => (
        <span key={f.id} className="chip">
          <button className="link" onClick={() => apply(f.query)}>
            {f.name}
          </button>
          <button
            className="x"
            aria-label={`Delete ${f.name}`}
            onClick={async () => {
              await del(`/auth/me/filters/${f.id}`);
              saved.reload();
            }}
          >
            ×
          </button>
        </span>
      ))}
      <input
        className="small-input"
        placeholder="Name this view"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button onClick={save} disabled={!name.trim()}>
        Save view
      </button>
    </div>
  );
}

function BulkBar({ ids, clear, done, reload, staff }) {
  const [courier, setCourier] = useState('');
  const [result, setResult] = useState(null);
  const a = useAction();
  const run = (path, body) =>
    a.run(async () => {
      const r = await post(`/bulk/${path}`, { ids, ...body });
      setResult(r);
      done(r);
      reload();
    });
  const labels = () =>
    a.run(async () => {
      const w = window.open('', '_blank');
      const r = await api('/bulk/labels', { method: 'POST', body: { ids }, raw: true });
      w.location = URL.createObjectURL(new Blob([await r.text()], { type: 'text/html' }));
    });
  return (
    <div className="card row">
      <b>{ids.length} selected</b>
      <button onClick={labels} disabled={a.busy}>
        Print labels
      </button>
      <button
        className="danger"
        disabled={a.busy}
        onClick={() =>
          window.confirm(`Cancel ${ids.length} shipments?`) &&
          run('cancel', { reason: 'Bulk cancel' })
        }
      >
        Cancel
      </button>
      {staff && (
        <>
          <input
            placeholder="Courier ID"
            value={courier}
            onChange={(e) => setCourier(e.target.value.toUpperCase())}
            style={{ width: 110 }}
          />
          <button
            disabled={!courier || a.busy}
            onClick={() => run('assign', { courier_id: courier })}
          >
            Assign
          </button>
        </>
      )}
      <button className="link" onClick={clear}>
        Clear selection
      </button>
      <ErrorBox error={a.error} />
      {result && (
        <span className={result.failed ? 'err' : 'muted'}>
          Done: {result.ok} ok, {result.failed} failed
          {result.failed > 0 &&
            `: ${result.results
              .filter((x) => !x.ok)
              .map((x) => `${x.id} (${x.error})`)
              .slice(0, 3)
              .join(', ')}`}
        </span>
      )}
    </div>
  );
}

export default function Shipments() {
  const { user } = useAuth();
  const [f, setFilters] = useQueryState(DEFAULTS);
  const [q, setQ] = useState(f.q);
  const nav = useNavigate();
  const params = { ...f, per_page: 25 };
  const { data, error, loading, reload } = useApi(`/shipments${qs(params)}`);
  const [sel, setSel] = useState([]);
  const setF = (patch) => {
    setSel((cur) => afterChange(cur, patch));
    setFilters(patch);
  };
  const canBulk = hasRole(user, 'admin', 'dispatcher', 'merchant', 'merchant_admin');
  const staff = hasRole(user, 'admin', 'dispatcher', 'finance', 'support');
  const exp = useAction();
  const current = qs(viewQuery(f));
  const apply = (query) => {
    setSel([]);
    nav(`/shipments${query}`);
  };
  return (
    <Page
      title="Shipments"
      actions={
        <>
          {hasRole(user, 'merchant', 'merchant_admin') && (
            <button
              disabled={exp.busy}
              onClick={() => exp.run(() => download('/exports/shipments.csv', 'my-shipments.csv'))}
            >
              Export CSV
            </button>
          )}
          {hasRole(user, 'admin', 'dispatcher', 'finance') && (
            <button
              disabled={exp.busy}
              onClick={() =>
                exp.run(() => download(`/reports/shipments.csv${current}`, 'shipments.csv'))
              }
            >
              Export CSV
            </button>
          )}
          {hasRole(user, 'admin', 'dispatcher', 'merchant', 'merchant_admin') && (
            <Link className="button primary" to="/shipments/new">
              New shipment
            </Link>
          )}
        </>
      }
    >
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setF({ q });
        }}
      >
        <input
          placeholder="ID, reference, phone or name"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          value={f.status}
          onChange={(v) => setF({ status: v })}
          options={STATUSES}
          placeholder="Any status"
        />
        <Select
          value={f.zone}
          onChange={(v) => setF({ zone: v })}
          options={ZONES}
          placeholder="Any zone"
        />
        <Select
          value={f.service}
          onChange={(v) => setF({ service: v })}
          options={['standard', 'express']}
          placeholder="Any service"
        />
        <label className="inline">
          <input
            type="checkbox"
            checked={f.priority === 'true'}
            onChange={(e) => setF({ priority: e.target.checked ? 'true' : '' })}
          />{' '}
          Priority
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={f.cod === 'true'}
            onChange={(e) => setF({ cod: e.target.checked ? 'true' : '' })}
          />{' '}
          COD
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={f.on_hold === 'true'}
            onChange={(e) => setF({ on_hold: e.target.checked ? 'true' : '' })}
          />{' '}
          On hold
        </label>
        <label className="inline">
          From{' '}
          <input
            type="date"
            value={f.date_from}
            onChange={(e) => setF({ date_from: e.target.value })}
          />
        </label>
        <label className="inline">
          To{' '}
          <input
            type="date"
            value={f.date_to}
            onChange={(e) => setF({ date_to: e.target.value })}
          />
        </label>
        <Select
          value={f.sort}
          onChange={(v) => setF({ sort: v })}
          placeholder="Newest first"
          options={[
            { value: 'promised_date', label: 'Promised day, earliest' },
            { value: '-promised_date', label: 'Promised day, latest' },
            { value: '-total_paisa', label: 'Price, highest' },
            { value: '-cod_paisa', label: 'COD, highest' },
            { value: 'recipient_name', label: 'Recipient A-Z' },
          ]}
        />
        <button type="submit">Search</button>
        <button
          type="button"
          className="link"
          onClick={() => {
            setQ('');
            setSel([]);
            nav('/shipments');
          }}
        >
          Clear
        </button>
      </form>
      <SavedFilters current={current} apply={apply} />
      {sel.length > 0 && (
        <BulkBar
          ids={sel}
          clear={() => setSel([])}
          done={(r) => setSel((cur) => afterBulk(cur, r))}
          reload={reload}
          staff={staff}
        />
      )}
      <ErrorBox error={error || exp.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              onRow={(s) => nav(`/shipments/${s.id}`)}
              empty="No shipments match these filters."
              columns={[
                canBulk && {
                  label: (
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={pageFullySelected(sel, data.items.map((x) => x.id))}
                      onChange={(e) =>
                        setSel(togglePage(sel, data.items.map((x) => x.id), e.target.checked))
                      }
                    />
                  ),
                  key: 'sel',
                  render: (s) => (
                    <input
                      type="checkbox"
                      aria-label={`Select ${s.id}`}
                      checked={sel.includes(s.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setSel(toggleOne(sel, s.id, e.target.checked))}
                    />
                  ),
                },
                {
                  label: 'Shipment',
                  render: (s) => (
                    <Link to={`/shipments/${s.id}`} onClick={(e) => e.stopPropagation()}>
                      {s.id}
                    </Link>
                  ),
                },
                { label: 'Reference', key: 'merchant_ref' },
                staff && { label: 'Merchant', key: 'merchant_id' },
                {
                  label: 'Recipient',
                  render: (s) => (
                    <>
                      {s.recipient_name}
                      {s.recipient_name_ur && <div className="urdu">{s.recipient_name_ur}</div>}
                    </>
                  ),
                },
                { label: 'Zone', render: (s) => label(s.zone) },
                { label: 'Promised', render: (s) => date(s.promised_date) },
                {
                  label: 'Status',
                  render: (s) => (
                    <>
                      <Badge value={s.status} />
                      {s.on_hold && <Badge value="on_hold" tone="red" />}
                      {s.priority && <Badge value="priority" tone="purple" />}
                    </>
                  ),
                },
                {
                  label: 'COD',
                  num: true,
                  render: (s) => (s.cod_paisa ? <Money paisa={s.cod_paisa} /> : ''),
                },
                { label: 'Price', num: true, render: (s) => <Money paisa={s.total_paisa} /> },
              ].filter(Boolean)}
            />
            <Pager
              page={data.page}
              per={data.per_page}
              total={data.total}
              onPage={(page) => setF({ page })}
            />
          </>
        )
      )}
    </Page>
  );
}
