import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { post, qs } from '../lib/api.js';
import {
  Page,
  Tabs,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Modal,
  Field,
  KeyValue,
  Money,
  Select,
} from '../components/ui.jsx';
import { label, todayPkt, rupees, toPaisa } from '../lib/format.js';

function VehicleModal({ id, onClose }) {
  const v = useApi(`/fleet/vehicles/${id}`);
  const [form, setForm] = useState(null);
  const a = useAction();
  const d = v.data;
  return (
    <Modal title={d ? `${d.plate} (${label(d.type)})` : 'Vehicle'} onClose={onClose}>
      <ErrorBox error={v.error || a.error} />
      {!d ? (
        <Loading />
      ) : (
        <>
          <KeyValue
            items={[
              [
                'Status',
                d.grounded ? (
                  <Badge value="grounded" tone="red" />
                ) : (
                  <Badge value="ok" tone="green" />
                ),
              ],
              ['Odometer', `${d.service.odometer_km.toLocaleString()} km`],
              [
                'Next service',
                `${d.service.due_km.toLocaleString()} km${d.service.due_date ? ` or ${d.service.due_date}` : ''}`,
              ],
              ['Km left', d.service.km_left.toLocaleString()],
            ]}
          />
          <div className="row">
            <button
              onClick={() =>
                setForm({
                  kind: 'service',
                  odometer_km: String(d.service.odometer_km),
                  workshop: '',
                  cost: '',
                })
              }
            >
              Log service
            </button>
            <button onClick={() => setForm({ kind: 'defect', description: '', severity: 'minor' })}>
              Report defect
            </button>
          </div>
          {form?.kind === 'service' && (
            <div className="form card">
              <Field label="Odometer (km)">
                <input
                  value={form.odometer_km}
                  onChange={(e) => setForm({ ...form, odometer_km: e.target.value })}
                />
              </Field>
              <Field label="Workshop">
                <input
                  value={form.workshop}
                  onChange={(e) => setForm({ ...form, workshop: e.target.value })}
                />
              </Field>
              <Field label="Cost (PKR)">
                <input
                  value={form.cost}
                  onChange={(e) => setForm({ ...form, cost: e.target.value })}
                />
              </Field>
              <button
                className="primary"
                onClick={() =>
                  a.run(async () => {
                    await post(`/fleet/vehicles/${id}/services`, {
                      odometer_km: Number(form.odometer_km),
                      workshop: form.workshop || undefined,
                      cost_paisa: form.cost ? toPaisa(form.cost) : 0,
                    });
                    setForm(null);
                    v.reload();
                  })
                }
              >
                Save
              </button>
            </div>
          )}
          {form?.kind === 'defect' && (
            <div className="form card">
              <Field label="What is wrong">
                <input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </Field>
              <Field label="Severity">
                <Select
                  value={form.severity}
                  onChange={(severity) => setForm({ ...form, severity })}
                  options={['minor', 'unsafe']}
                />
              </Field>
              <button
                className="primary"
                onClick={() =>
                  a.run(async () => {
                    await post(`/fleet/vehicles/${id}/defects`, {
                      description: form.description,
                      severity: form.severity,
                    });
                    setForm(null);
                    v.reload();
                  })
                }
              >
                Report
              </button>
            </div>
          )}
          <h3>Defects</h3>
          <Table
            rows={d.defects}
            empty="None."
            columns={[
              { label: 'Reported', key: 'reported_at' },
              { label: 'What', key: 'description' },
              {
                label: 'Severity',
                render: (x) => (
                  <Badge value={x.severity} tone={x.severity === 'unsafe' ? 'red' : 'grey'} />
                ),
              },
              {
                label: '',
                render: (x) =>
                  x.status === 'open' ? (
                    <button
                      onClick={() =>
                        a.run(async () => {
                          await post(`/fleet/defects/${x.id}/fix`);
                          v.reload();
                        })
                      }
                    >
                      Fixed
                    </button>
                  ) : (
                    <Badge value="fixed" tone="green" />
                  ),
              },
            ]}
          />
          <h3>Services</h3>
          <Table
            rows={d.services}
            columns={[
              { label: 'Date', key: 'serviced_on' },
              { label: 'Km', key: 'odometer_km', num: true },
              { label: 'Workshop', key: 'workshop' },
              { label: 'Cost', num: true, render: (x) => <Money paisa={x.cost_paisa} /> },
            ]}
          />
        </>
      )}
    </Modal>
  );
}

export default function Fleet() {
  const [f, setF] = useQueryState({ view: 'due', month: todayPkt().slice(0, 7) });
  const due = useApi(f.view === 'due' ? '/fleet/due' : null);
  const fuel = useApi(f.view === 'fuel' ? `/fleet/fuel-report${qs({ month: f.month })}` : null);
  const [open, setOpen] = useState(null);
  return (
    <Page
      title="Fleet maintenance"
      actions={
        f.view === 'fuel' && (
          <input type="month" value={f.month} onChange={(e) => setF({ month: e.target.value })} />
        )
      }
    >
      <Tabs
        tabs={[
          { id: 'due', label: 'Service due and grounded' },
          { id: 'fuel', label: 'Fuel' },
        ]}
        active={f.view}
        onChange={(view) => setF({ view })}
      />
      <ErrorBox error={due.error || fuel.error} />
      {f.view === 'due' &&
        (due.loading && !due.data ? (
          <Loading />
        ) : (
          <Table
            rows={due.data}
            onRow={(v) => setOpen(v.id)}
            empty="Every vehicle is fine."
            columns={[
              { label: 'Vehicle', key: 'plate' },
              { label: 'Type', render: (v) => label(v.type) },
              {
                label: 'Odometer',
                num: true,
                render: (v) => v.service.odometer_km.toLocaleString(),
              },
              {
                label: 'Service due at',
                num: true,
                render: (v) => v.service.due_km.toLocaleString(),
              },
              { label: 'By date', render: (v) => v.service.due_date },
              {
                label: 'Status',
                render: (v) =>
                  v.service.overdue || v.unsafe_defects ? (
                    <Badge value="grounded" tone="red" />
                  ) : (
                    <Badge value="due_soon" tone="amber" />
                  ),
              },
            ]}
          />
        ))}
      {f.view === 'fuel' && fuel.data && (
        <Table
          rowKey="vehicle_id"
          rows={fuel.data}
          onRow={(v) => setOpen(v.vehicle_id)}
          columns={[
            { label: 'Vehicle', key: 'vehicle_id' },
            { label: 'Fills', key: 'fills', num: true },
            { label: 'Litres', num: true, render: (r) => (r.ml / 1000).toFixed(1) },
            { label: 'Km', key: 'km', num: true },
            { label: 'Km per litre', key: 'km_per_litre', num: true },
            { label: 'Spent', num: true, render: (r) => rupees(r.paisa) },
          ]}
        />
      )}
      {open && <VehicleModal id={open} onClose={() => setOpen(null)} />}
      <p className="muted small">
        <Link to="/vehicles">All vehicles</Link>
      </p>
    </Page>
  );
}
