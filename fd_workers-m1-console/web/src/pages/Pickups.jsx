import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, qs } from '../lib/api.js';
import {
  Page,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Pager,
  Select,
  Modal,
  Field,
  Tabs,
} from '../components/ui.jsx';
import { ZONES, label, todayPkt, dateTime } from '../lib/format.js';
import PickupPlan from '../components/PickupPlan.jsx';

function RequestModal({ onClose, onDone }) {
  const { user } = useAuth();
  const staff = hasRole(user, 'admin', 'dispatcher');
  const slots = useApi('/pickups/slots');
  const merchants = useApi(staff ? '/merchants?per_page=100' : null);
  const [f, setF] = useState({
    merchant_id: '',
    slot: 'morning',
    date: '',
    expected_parcels: '10',
    notes: '',
  });
  const a = useAction();
  const slot = slots.data?.find((s) => s.slot === f.slot);
  const submit = () =>
    a.run(async () => {
      const p = await post('/pickups', {
        merchant_id: staff ? f.merchant_id : undefined,
        slot: f.slot,
        date: f.date || undefined,
        expected_parcels: Number(f.expected_parcels),
        notes: f.notes || undefined,
      });
      onDone(p);
    });
  return (
    <Modal
      title="Request a pickup"
      onClose={onClose}
      footer={
        <button className="primary" disabled={a.busy} onClick={submit}>
          Request pickup
        </button>
      }
    >
      <ErrorBox error={a.error} />
      {staff && (
        <Field label="Merchant">
          <Select
            value={f.merchant_id}
            onChange={(merchant_id) => setF({ ...f, merchant_id })}
            placeholder="Choose…"
            options={(merchants.data?.items ?? []).map((m) => ({ value: m.id, label: m.name }))}
          />
        </Field>
      )}
      <Field
        label="Slot"
        hint={
          slot ? `${slot.start} to ${slot.end}; book before ${slot.cutoff} for the same day` : ''
        }
      >
        <Select
          value={f.slot}
          onChange={(v) => setF({ ...f, slot: v })}
          options={[
            { value: 'morning', label: 'Morning (09:00 to 13:00)' },
            { value: 'afternoon', label: 'Afternoon (13:00 to 18:00)' },
          ]}
        />
      </Field>
      <Field label="Day" hint={slot ? `Earliest: ${slot.earliest_date}` : ''}>
        <input
          type="date"
          value={f.date}
          min={slot?.earliest_date}
          onChange={(e) => setF({ ...f, date: e.target.value })}
        />
      </Field>
      <Field label="Expected parcels">
        <input
          inputMode="numeric"
          value={f.expected_parcels}
          onChange={(e) => setF({ ...f, expected_parcels: e.target.value })}
        />
      </Field>
      <Field label="Notes for the courier">
        <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </Field>
    </Modal>
  );
}

function Board({ date }) {
  const board = useApi(`/pickups/board/${date}`);
  const couriers = useApi(`/couriers${qs({ per_page: 100, status: 'active' })}`);
  const a = useAction();
  if (board.error) return <ErrorBox error={board.error} />;
  if (!board.data) return <Loading />;
  const assign = (id, courier_id) =>
    a.run(async () => {
      await post(`/pickups/${id}/assign`, { courier_id });
      board.reload();
    });
  return (
    <>
      <ErrorBox error={a.error} />
      {ZONES.map((z) => (
        <section className="card" key={z}>
          <h2>
            {label(z)} ({board.data.zones[z]?.length ?? 0})
          </h2>
          <Table
            rows={board.data.zones[z] ?? []}
            empty="No pickups."
            columns={[
              { label: 'Pickup', render: (p) => <Link to={`/pickups/${p.id}`}>{p.id}</Link> },
              { label: 'Merchant', key: 'merchant_name' },
              { label: 'Slot', render: (p) => label(p.slot) },
              { label: 'Parcels', key: 'expected_parcels', num: true },
              { label: 'Status', render: (p) => <Badge value={p.status} /> },
              {
                label: 'Courier',
                render: (p) =>
                  ['requested', 'assigned'].includes(p.status) ? (
                    <Select
                      value={p.courier_id ?? ''}
                      onChange={(v) => v && assign(p.id, v)}
                      placeholder="Assign…"
                      options={(couriers.data?.items ?? [])
                        .filter((c) => c.zone === z)
                        .map((c) => ({ value: c.id, label: c.name }))}
                    />
                  ) : (
                    p.courier_name
                  ),
              },
            ]}
          />
        </section>
      ))}
    </>
  );
}

export default function Pickups() {
  const { user } = useAuth();
  const ops = hasRole(user, 'admin', 'dispatcher');
  const [f, setF] = useQueryState({
    view: ops ? 'board' : 'list',
    date: todayPkt(),
    status: '',
    zone: '',
    page: '1',
  });
  const list = useApi(
    f.view === 'list' ? `/pickups${qs({ status: f.status, zone: f.zone, page: f.page })}` : null,
  );
  const [asking, setAsking] = useState(false);
  return (
    <Page
      title="Pickups"
      actions={
        <>
          {f.view === 'board' && (
            <input type="date" value={f.date} onChange={(e) => setF({ date: e.target.value })} />
          )}
          {hasRole(user, 'admin', 'dispatcher', 'merchant', 'merchant_admin') && (
            <button className="primary" onClick={() => setAsking(true)}>
              Request pickup
            </button>
          )}
        </>
      }
    >
      {ops && (
        <Tabs
          tabs={[
            { id: 'board', label: 'Day board' },
            { id: 'list', label: 'All pickups' },
          ]}
          active={f.view}
          onChange={(view) => setF({ view })}
        />
      )}
      {f.view === 'board' ? (
        <Board date={f.date} />
      ) : (
        <>
          <div className="filters">
            <Select
              value={f.status}
              onChange={(status) => setF({ status })}
              options={['requested', 'assigned', 'picked_up', 'missed', 'cancelled']}
              placeholder="Any status"
            />
            {ops && (
              <Select
                value={f.zone}
                onChange={(zone) => setF({ zone })}
                options={ZONES}
                placeholder="All zones"
              />
            )}
          </div>
          <ErrorBox error={list.error} />
          {list.loading && !list.data ? (
            <Loading />
          ) : (
            list.data && (
              <>
                <Table
                  rows={list.data.items}
                  columns={[
                    { label: 'Pickup', render: (p) => <Link to={`/pickups/${p.id}`}>{p.id}</Link> },
                    { label: 'Day', key: 'date' },
                    { label: 'Slot', render: (p) => label(p.slot) },
                    ops && { label: 'Merchant', key: 'merchant_name' },
                    { label: 'Expected', key: 'expected_parcels', num: true },
                    { label: 'Collected', key: 'collected_parcels', num: true },
                    { label: 'Courier', key: 'courier_name' },
                    { label: 'Status', render: (p) => <Badge value={p.status} /> },
                    { label: 'Requested', render: (p) => dateTime(p.created_at) },
                  ].filter(Boolean)}
                />
                <Pager
                  page={list.data.page}
                  per={list.data.per_page}
                  total={list.data.total}
                  onPage={(page) => setF({ page })}
                />
              </>
            )
          )}
        </>
      )}
      {asking && (
        <RequestModal
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            setF({ view: 'list' });
            list.reload();
          }}
        />
      )}
      {hasRole(user, 'merchant', 'merchant_admin') && <PickupPlan />}
    </Page>
  );
}
