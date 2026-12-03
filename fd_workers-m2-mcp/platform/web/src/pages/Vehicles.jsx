import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { post, patch, qs } from '../lib/api.js';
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
import { kg, litres, label } from '../lib/format.js';

export default function Vehicles() {
  const [f, setF] = useQueryState({ type: '', page: '1' });
  const { data, error, loading, reload } = useApi(`/vehicles${qs(f)}`);
  const [form, setForm] = useState(null);
  const a = useAction();
  const save = () =>
    a.run(async () => {
      const body = {
        max_weight_g: Math.round(Number(form.kg) * 1000),
        max_volume_cm3: Math.round(Number(form.litres) * 1000),
      };
      if (form.id) await patch(`/vehicles/${form.id}`, { ...body, status: form.status });
      else await post('/vehicles', { ...body, plate: form.plate, type: form.type });
      setForm(null);
      reload();
    });
  return (
    <Page
      title="Vehicles"
      actions={
        <>
          <Select
            value={f.type}
            onChange={(type) => setF({ type })}
            options={['bike', 'car', 'van', 'truck']}
            placeholder="All types"
          />
          <button
            className="primary"
            onClick={() =>
              setForm({ plate: '', type: 'bike', kg: '40', litres: '120', status: 'active' })
            }
          >
            Add vehicle
          </button>
        </>
      }
    >
      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              onRow={(v) =>
                setForm({
                  id: v.id,
                  plate: v.plate,
                  type: v.type,
                  kg: String(v.max_weight_g / 1000),
                  litres: String(v.max_volume_cm3 / 1000),
                  status: v.status,
                })
              }
              columns={[
                { label: 'Plate', key: 'plate' },
                { label: 'Type', render: (v) => label(v.type) },
                { label: 'Max weight', render: (v) => kg(v.max_weight_g) },
                { label: 'Max volume', render: (v) => litres(v.max_volume_cm3) },
                {
                  label: 'Courier',
                  render: (v) =>
                    v.courier_id ? (
                      <Link to={`/couriers/${v.courier_id}`} onClick={(e) => e.stopPropagation()}>
                        {v.courier_name}
                      </Link>
                    ) : (
                      'Unassigned'
                    ),
                },
                { label: 'Status', render: (v) => <Badge value={v.status} /> },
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
      {form && (
        <Modal
          title={form.id ? `Vehicle ${form.plate}` : 'Add vehicle'}
          onClose={() => setForm(null)}
          footer={
            <button className="primary" disabled={a.busy} onClick={save}>
              Save
            </button>
          }
        >
          <ErrorBox error={a.error} />
          {!form.id && (
            <>
              <Field label="Plate">
                <input
                  value={form.plate}
                  onChange={(e) => setForm({ ...form, plate: e.target.value })}
                />
              </Field>
              <Field label="Type">
                <Select
                  value={form.type}
                  onChange={(type) => setForm({ ...form, type })}
                  options={['bike', 'car', 'van', 'truck']}
                />
              </Field>
            </>
          )}
          <Field label="Max weight (kg)">
            <input value={form.kg} onChange={(e) => setForm({ ...form, kg: e.target.value })} />
          </Field>
          <Field label="Max volume (litres)" hint="1 litre = 1000 cm³">
            <input
              value={form.litres}
              onChange={(e) => setForm({ ...form, litres: e.target.value })}
            />
          </Field>
          {form.id && (
            <Field label="Status">
              <Select
                value={form.status}
                onChange={(status) => setForm({ ...form, status })}
                options={['active', 'maintenance', 'retired']}
              />
            </Field>
          )}
        </Modal>
      )}
    </Page>
  );
}
