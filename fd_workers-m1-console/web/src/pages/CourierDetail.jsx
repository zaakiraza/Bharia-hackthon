import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi, useAction, useUnsavedGuard } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { api, put, patch, post, qs } from '../lib/api.js';
import {
  Page,
  Tabs,
  KeyValue,
  Badge,
  ErrorBox,
  Loading,
  Table,
  Field,
  Select,
  Money,
} from '../components/ui.jsx';
import {
  label,
  kg,
  litres,
  WEEKDAYS,
  ZONES,
  date,
  todayPkt,
  mondayOf,
  addDays,
} from '../lib/format.js';

function ShiftEditor({ courierId, shifts, onSaved }) {
  const [rows, setRows] = useState(shifts);
  const a = useAction();
  useEffect(() => setRows(shifts), [shifts]);
  const dirty = JSON.stringify(rows) !== JSON.stringify(shifts);
  useUnsavedGuard(dirty);
  const set = (i, k, v) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, [k]: k === 'weekday' ? Number(v) : v } : r)));
  return (
    <section className="card">
      <h2>Weekly shifts</h2>
      <p className="muted small">
        A shift may run past midnight: 16:00 to 00:00. Midnight is written 00:00.
      </p>
      <ErrorBox error={a.error} />
      {rows.map((r, i) => (
        <div className="row" key={i}>
          <Select
            value={String(r.weekday)}
            onChange={(v) => set(i, 'weekday', v)}
            options={WEEKDAYS.map((d, n) => ({ value: String(n), label: d }))}
          />
          <input
            type="time"
            value={r.start_time}
            onChange={(e) => set(i, 'start_time', e.target.value)}
          />
          <span>to</span>
          <input
            type="time"
            value={r.end_time}
            onChange={(e) => set(i, 'end_time', e.target.value)}
          />
          <button className="link" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <div className="row">
        <button
          onClick={() => setRows([...rows, { weekday: 1, start_time: '09:00', end_time: '18:00' }])}
        >
          Add shift
        </button>
        <button
          className="primary"
          disabled={!dirty || a.busy}
          onClick={() =>
            a.run(async () => {
              await put(`/couriers/${courierId}/shifts`, {
                shifts: rows.map(({ weekday, start_time, end_time }) => ({
                  weekday,
                  start_time,
                  end_time,
                })),
              });
              onSaved();
            })
          }
        >
          Save shifts
        </button>
      </div>
    </section>
  );
}

function DocumentForm({ courierId, onDone }) {
  const [f, setF] = useState({ kind: 'licence', number: '', expires_on: '' });
  const [file, setFile] = useState(null);
  const a = useAction();
  return (
    <div className="row" style={{ marginTop: 8 }}>
      <ErrorBox error={a.error} />
      <Select
        value={f.kind}
        onChange={(kind) => setF({ ...f, kind })}
        options={['cnic', 'licence', 'vehicle_registration', 'insurance']}
      />
      <input
        placeholder="Number"
        value={f.number}
        onChange={(e) => setF({ ...f, number: e.target.value })}
      />
      <input
        type="date"
        aria-label="Expires on"
        value={f.expires_on}
        onChange={(e) => setF({ ...f, expires_on: e.target.value })}
      />
      <input
        type="file"
        accept="image/*,application/pdf"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <button
        disabled={!f.number || a.busy}
        onClick={() =>
          a.run(async () => {
            let fileId;
            if (file)
              fileId = (
                await api('/files', {
                  method: 'POST',
                  body: file,
                  headers: { 'Content-Type': file.type, 'X-File-Name': file.name },
                })
              ).id;
            await post(`/couriers/${courierId}/documents`, {
              kind: f.kind,
              number: f.number,
              expires_on: f.expires_on || undefined,
              file_id: fileId,
            });
            setF({ kind: 'licence', number: '', expires_on: '' });
            setFile(null);
            onDone();
          })
        }
      >
        Add document
      </button>
    </div>
  );
}

export default function CourierDetail() {
  const { id, tab = 'overview' } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const { data: c, error, loading, reload } = useApi(`/couriers/${id}`);
  const ops = hasRole(user, 'admin', 'dispatcher');
  const shipments = useApi(
    tab === 'shipments'
      ? `/shipments${qs({ courier_id: id, per_page: 50, sort: '-promised_date' })}`
      : null,
  );
  const week = mondayOf(addDays(todayPkt(), -7));
  const payout = useApi(
    tab === 'pay' && hasRole(user, 'admin', 'finance')
      ? `/payouts/preview${qs({ courier_id: id, week_start: week })}`
      : null,
  );
  const [edit, setEdit] = useState(null);
  const a = useAction();
  if (loading && !c) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'shifts', label: 'Shifts and leave' },
    { id: 'shipments', label: 'Shipments' },
    { id: 'documents', label: 'Documents', count: c.documents.length },
    hasRole(user, 'admin', 'finance') && { id: 'pay', label: 'Pay' },
  ].filter(Boolean);
  const saveEdit = () =>
    a.run(async () => {
      await patch(`/couriers/${id}`, { ...edit, rating: Number(edit.rating) });
      setEdit(null);
      reload();
    });
  return (
    <Page
      title={c.name}
      crumbs={[{ to: '/couriers', label: 'Couriers' }, { label: c.name }]}
      actions={
        <>
          <Badge value={c.status} />
          {c.on_shift ? <Badge value="on_shift" tone="green" /> : <Badge value="off" tone="grey" />}
        </>
      }
    >
      <Tabs
        tabs={tabs}
        active={tab}
        onChange={(t) =>
          nav(`/couriers/${id}${t === 'overview' ? '' : `/${t}`}`, { replace: true })
        }
      />
      <ErrorBox error={a.error} />
      {tab === 'overview' && (
        <div className="grid2">
          <section className="card">
            <h2>Profile</h2>
            {edit ? (
              <div className="form">
                <Field label="Name">
                  <input
                    value={edit.name}
                    onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                  />
                </Field>
                <Field label="Zone">
                  <Select
                    value={edit.zone}
                    onChange={(zone) => setEdit({ ...edit, zone })}
                    options={ZONES}
                  />
                </Field>
                <Field label="Rating">
                  <input
                    value={edit.rating}
                    onChange={(e) => setEdit({ ...edit, rating: e.target.value })}
                  />
                </Field>
                <Field label="Status">
                  <Select
                    value={edit.status}
                    onChange={(status) => setEdit({ ...edit, status })}
                    options={['active', 'suspended', 'left']}
                  />
                </Field>
                <div className="row">
                  <button onClick={() => setEdit(null)}>Cancel</button>
                  <button className="primary" onClick={saveEdit}>
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <>
                <KeyValue
                  items={[
                    ['ID', c.id],
                    ['Phone', c.phone],
                    ['Zone', label(c.zone)],
                    ['Rating', `★ ${c.rating}`],
                    ['Hired', c.hired_on],
                    ['Leave', `${c.leave_used_days} of ${c.leave_allowance_days} days used`],
                  ]}
                />
                {ops && (
                  <button
                    onClick={() =>
                      setEdit({
                        name: c.name,
                        zone: c.zone,
                        rating: String(c.rating),
                        status: c.status,
                      })
                    }
                  >
                    Edit
                  </button>
                )}
              </>
            )}
          </section>
          <section className="card">
            <h2>Vehicle and load today</h2>
            {c.vehicle ? (
              <KeyValue
                items={[
                  ['Vehicle', `${label(c.vehicle.type)} ${c.vehicle.plate}`],
                  ['Max weight', kg(c.vehicle.max_weight_g)],
                  ['Max volume', litres(c.vehicle.max_volume_cm3)],
                  ['Stops today', c.load.stops],
                  ['Weight today', kg(c.load.weight_g)],
                  ['Volume today', litres(c.load.volume_cm3)],
                ]}
              />
            ) : (
              <p>No vehicle assigned.</p>
            )}
          </section>
        </div>
      )}
      {tab === 'shifts' && (
        <>
          {ops ? (
            <ShiftEditor courierId={id} shifts={c.shifts} onSaved={reload} />
          ) : (
            <Table
              rowKey={(s) => `${s.weekday}${s.start_time}`}
              rows={c.shifts}
              columns={[
                { label: 'Day', render: (s) => WEEKDAYS[s.weekday] },
                { label: 'From', key: 'start_time' },
                { label: 'To', key: 'end_time' },
              ]}
            />
          )}
          <section className="card">
            <h2>Leave</h2>
            <Table
              rows={c.leave}
              columns={[
                { label: 'From', key: 'from_date' },
                { label: 'To', key: 'to_date' },
                { label: 'Working days', key: 'days', num: true },
                { label: 'Status', render: (l) => <Badge value={l.status} /> },
              ]}
            />
            <Link to={`/shifts?courier_id=${id}`}>Manage leave</Link>
          </section>
        </>
      )}
      {tab === 'shipments' && shipments.data && (
        <Table
          rows={shipments.data.items}
          columns={[
            { label: 'Shipment', render: (s) => <Link to={`/shipments/${s.id}`}>{s.id}</Link> },
            { label: 'Promised', render: (s) => date(s.promised_date) },
            { label: 'Status', render: (s) => <Badge value={s.status} /> },
          ]}
        />
      )}
      {tab === 'documents' && (
        <section className="card">
          <Table
            rows={c.documents}
            empty="No documents."
            columns={[
              { label: 'Kind', render: (d) => label(d.kind) },
              { label: 'Number', key: 'number' },
              {
                label: 'Expires',
                render: (d) =>
                  d.expires_on ? (
                    <>
                      {d.expires_on}{' '}
                      {d.expires_on < todayPkt() ? (
                        <Badge value="expired" tone="red" />
                      ) : d.expires_on <= addDays(todayPkt(), 30) ? (
                        <Badge value="expiring" tone="amber" />
                      ) : null}
                    </>
                  ) : (
                    '—'
                  ),
              },
              {
                label: '',
                render: (d) =>
                  d.file_id && (
                    <a href={`/api/files/${d.file_id}`} target="_blank" rel="noreferrer">
                      File
                    </a>
                  ),
              },
            ]}
          />
          {ops && <DocumentForm courierId={id} onDone={reload} />}
        </section>
      )}
      {tab === 'pay' && payout.data && (
        <section className="card">
          <h2>Last week ({week})</h2>
          <KeyValue
            items={[
              ['Delivered', payout.data.delivered],
              ['Failed attempts', payout.data.failed],
              ['On time', `${(payout.data.on_time_bp / 100).toFixed(2)}%`],
              ['Late (over 2 h)', payout.data.late_count],
              ['Stop pay', <Money paisa={payout.data.stop_pay_paisa} />],
              ['Bonus', <Money paisa={payout.data.bonus_paisa} />],
              ['Penalties', <Money paisa={-payout.data.penalty_paisa} />],
              ['Total', <Money paisa={payout.data.total_paisa} strong />],
            ]}
          />
        </section>
      )}
    </Page>
  );
}
