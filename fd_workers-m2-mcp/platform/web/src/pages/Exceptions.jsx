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
import { ZONES, dateTime, label } from '../lib/format.js';

const KINDS = [
  'address_problem',
  'damaged_in_depot',
  'misroute',
  'missing',
  'customs_hold',
  'other',
];

export default function Exceptions() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useQueryState({
    status: 'open',
    kind: '',
    priority: '',
    zone: '',
    overdue: '',
    page: '1',
  });
  const { data, error, loading, reload } = useApi(`/exceptions${qs(f)}`);
  const [form, setForm] = useState(null);
  const [resolving, setResolving] = useState(null);
  const a = useAction();
  const staff = hasRole(user, 'admin', 'dispatcher', 'support');
  return (
    <Page
      title="Exceptions"
      actions={
        staff && (
          <button
            className="primary"
            onClick={() =>
              setForm({
                shipment_id: '',
                kind: 'address_problem',
                priority: 'normal',
                description: '',
              })
            }
          >
            Report a problem
          </button>
        )
      }
    >
      <p className="muted">
        High priority: resolve within 4 business hours. Normal: within 1 business day. A parcel with
        an open exception cannot be dispatched.
      </p>
      <div className="filters">
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['open', 'resolved']}
          placeholder="All"
        />
        <Select
          value={f.kind}
          onChange={(kind) => setF({ kind })}
          options={KINDS}
          placeholder="Any type"
        />
        <Select
          value={f.priority}
          onChange={(priority) => setF({ priority })}
          options={['high', 'normal']}
          placeholder="Any priority"
        />
        {staff && (
          <Select
            value={f.zone}
            onChange={(zone) => setF({ zone })}
            options={ZONES}
            placeholder="All zones"
          />
        )}
        <label className="inline">
          <input
            type="checkbox"
            checked={f.overdue === 'true'}
            onChange={(e) => setF({ overdue: e.target.checked ? 'true' : '' })}
          />{' '}
          Overdue
        </label>
      </div>
      <ErrorBox error={error || a.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              columns={[
                { label: 'Exception', key: 'id' },
                {
                  label: 'Shipment',
                  render: (e) => <Link to={`/shipments/${e.shipment_id}`}>{e.shipment_id}</Link>,
                },
                { label: 'Type', render: (e) => label(e.kind) },
                {
                  label: 'Priority',
                  render: (e) => (
                    <Badge value={e.priority} tone={e.priority === 'high' ? 'red' : 'grey'} />
                  ),
                },
                { label: 'Zone', render: (e) => label(e.zone) },
                { label: 'What', key: 'description' },
                {
                  label: 'Due',
                  render: (e) => (
                    <>
                      {dateTime(e.due_at)} {e.overdue && <Badge value="overdue" tone="red" />}
                    </>
                  ),
                },
                {
                  label: 'Status',
                  render: (e) => (
                    <Badge value={e.status} tone={e.status === 'open' ? 'amber' : 'green'} />
                  ),
                },
                staff && {
                  label: '',
                  render: (e) =>
                    e.status === 'open' && (
                      <button onClick={() => setResolving({ id: e.id, resolution: '' })}>
                        Resolve
                      </button>
                    ),
                },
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
      {form && (
        <Modal
          title="Report a problem"
          onClose={() => setForm(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await post('/exceptions', form);
                  setForm(null);
                  reload();
                })
              }
            >
              Open exception
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="Shipment">
            <input
              value={form.shipment_id}
              onChange={(e) => setForm({ ...form, shipment_id: e.target.value.toUpperCase() })}
            />
          </Field>
          <Field label="Type">
            <Select
              value={form.kind}
              onChange={(kind) => setForm({ ...form, kind })}
              options={KINDS}
            />
          </Field>
          <Field label="Priority">
            <Select
              value={form.priority}
              onChange={(priority) => setForm({ ...form, priority })}
              options={['normal', 'high']}
            />
          </Field>
          <Field label="What is wrong">
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </Field>
        </Modal>
      )}
      {resolving && (
        <Modal
          title={`Resolve ${resolving.id}`}
          onClose={() => setResolving(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await post(`/exceptions/${resolving.id}/resolve`, {
                    resolution: resolving.resolution,
                  });
                  setResolving(null);
                  reload();
                })
              }
            >
              Resolve
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="How was it resolved">
            <textarea
              rows={3}
              value={resolving.resolution}
              onChange={(e) => setResolving({ ...resolving, resolution: e.target.value })}
            />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
