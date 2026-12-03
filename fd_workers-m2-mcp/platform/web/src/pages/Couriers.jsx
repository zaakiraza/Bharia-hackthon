import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
} from '../components/ui.jsx';
import { ZONES, label, todayPkt } from '../lib/format.js';

function NewCourier({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', phone: '', zone: 'north', rating: '4', vehicle_id: '' });
  const vehicles = useApi('/vehicles?per_page=100');
  const a = useAction();
  const free = (vehicles.data?.items ?? []).filter((v) => !v.courier_id && v.status === 'active');
  return (
    <Modal
      title="Add courier"
      onClose={onClose}
      footer={
        <button
          className="primary"
          disabled={a.busy}
          onClick={() =>
            a.run(async () => {
              const c = await post('/couriers', {
                ...f,
                rating: Number(f.rating),
                vehicle_id: f.vehicle_id || undefined,
              });
              onDone(c);
            })
          }
        >
          Add
        </button>
      }
    >
      <ErrorBox error={a.error} />
      <Field label="Name">
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Field>
      <Field label="Mobile">
        <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      </Field>
      <Field label="Zone">
        <Select value={f.zone} onChange={(zone) => setF({ ...f, zone })} options={ZONES} />
      </Field>
      <Field label="Rating">
        <input value={f.rating} onChange={(e) => setF({ ...f, rating: e.target.value })} />
      </Field>
      <Field label="Vehicle">
        <Select
          value={f.vehicle_id}
          onChange={(vehicle_id) => setF({ ...f, vehicle_id })}
          placeholder="None yet"
          options={free.map((v) => ({ value: v.id, label: `${v.plate} (${label(v.type)})` }))}
        />
      </Field>
    </Modal>
  );
}

export default function Couriers() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useQueryState({
    zone: '',
    status: 'active',
    q: '',
    on_shift: '',
    sort: '',
    page: '1',
  });
  const { data, error, loading } = useApi(`/couriers${qs({ ...f, date: todayPkt() })}`);
  const [adding, setAdding] = useState(false);
  return (
    <Page
      title="Couriers"
      actions={
        hasRole(user, 'admin', 'dispatcher') && (
          <button className="primary" onClick={() => setAdding(true)}>
            Add courier
          </button>
        )
      }
    >
      <div className="filters">
        <input
          placeholder="Name, ID or phone"
          defaultValue={f.q}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setF({ q: e.currentTarget.value });
          }}
        />
        <Select
          value={f.zone}
          onChange={(zone) => setF({ zone })}
          options={ZONES}
          placeholder="All zones"
        />
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['active', 'suspended', 'left']}
          placeholder="Any status"
        />
        <Select
          value={f.on_shift}
          onChange={(on_shift) => setF({ on_shift })}
          options={[
            { value: 'true', label: 'On shift now' },
            { value: 'false', label: 'Off shift now' },
          ]}
          placeholder="Shift: any"
        />
        <Select
          value={f.sort}
          onChange={(sort) => setF({ sort })}
          options={[
            { value: '-rating', label: 'Best rated' },
            { value: 'hired_on', label: 'Longest serving' },
          ]}
          placeholder="Name A-Z"
        />
      </div>
      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              onRow={(c) => nav(`/couriers/${c.id}`)}
              columns={[
                {
                  label: 'Courier',
                  render: (c) => (
                    <Link to={`/couriers/${c.id}`} onClick={(e) => e.stopPropagation()}>
                      {c.name}
                    </Link>
                  ),
                },
                { label: 'ID', key: 'id' },
                { label: 'Zone', render: (c) => label(c.zone) },
                { label: 'Rating', key: 'rating', num: true },
                {
                  label: 'Vehicle',
                  render: (c) => (c.plate ? `${label(c.vehicle_type)} ${c.plate}` : '—'),
                },
                { label: 'Today', render: (c) => `${c.load.stops} stops` },
                {
                  label: 'Now',
                  render: (c) => (
                    <Badge
                      value={c.on_shift ? 'on_shift' : 'off'}
                      tone={c.on_shift ? 'green' : 'grey'}
                    />
                  ),
                },
                { label: 'Status', render: (c) => <Badge value={c.status} /> },
              ]}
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
      {adding && (
        <NewCourier onClose={() => setAdding(false)} onDone={(c) => nav(`/couriers/${c.id}`)} />
      )}
    </Page>
  );
}
