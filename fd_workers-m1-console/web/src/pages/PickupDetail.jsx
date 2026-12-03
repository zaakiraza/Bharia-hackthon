import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post } from '../lib/api.js';
import {
  Page,
  Badge,
  ErrorBox,
  Loading,
  KeyValue,
  Table,
  Modal,
  Field,
} from '../components/ui.jsx';
import { label, dateTime } from '../lib/format.js';

export default function PickupDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const { data: p, error, loading, reload } = useApi(`/pickups/${id}`);
  const [modal, setModal] = useState(null);
  const [value, setValue] = useState('');
  const a = useAction();
  if (loading && !p) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const field = hasRole(user, 'admin', 'dispatcher', 'courier');
  const owner = hasRole(user, 'admin', 'dispatcher', 'merchant', 'merchant_admin');
  const act = (fn) =>
    a.run(async () => {
      const r = await fn();
      setModal(null);
      setValue('');
      if (r?.id && r.id !== id) nav(`/pickups/${r.id}`);
      else reload();
    });
  return (
    <Page
      title={`Pickup ${p.id}`}
      crumbs={[{ to: '/pickups', label: 'Pickups' }, { label: p.id }]}
      actions={
        <>
          <Badge value={p.status} />
          {field && p.status === 'assigned' && (
            <>
              <button className="primary" onClick={() => setModal('complete')}>
                Collected
              </button>
              <button onClick={() => setModal('missed')}>Merchant not ready</button>
            </>
          )}
          {owner && p.status === 'missed' && !p.rescheduled_from && (
            <button onClick={() => setModal('reschedule')}>Reschedule</button>
          )}
          {owner && ['requested', 'assigned'].includes(p.status) && (
            <button className="danger" onClick={() => act(() => post(`/pickups/${id}/cancel`))}>
              Cancel
            </button>
          )}
        </>
      }
    >
      <ErrorBox error={a.error} />
      <KeyValue
        items={[
          ['Merchant', p.merchant_name],
          ['Day', p.date],
          ['Slot', label(p.slot)],
          ['Address', p.address],
          ['Zone', label(p.zone)],
          [
            'Courier',
            p.courier_id ? (
              <Link to={`/couriers/${p.courier_id}`}>{p.courier_name}</Link>
            ) : (
              'Not assigned'
            ),
          ],
          ['Expected parcels', p.expected_parcels],
          ['Collected parcels', p.collected_parcels],
          p.rescheduled_from && [
            'Rescheduled from',
            <Link to={`/pickups/${p.rescheduled_from}`}>{p.rescheduled_from}</Link>,
          ],
          ['Notes', p.notes],
          ['Requested', dateTime(p.created_at)],
        ]}
      />
      {p.shipments?.length > 0 && (
        <section className="card">
          <h2>Shipments collected ({p.shipments.length})</h2>
          <Table
            rows={p.shipments}
            columns={[
              { label: 'Shipment', render: (s) => <Link to={`/shipments/${s.id}`}>{s.id}</Link> },
              { label: 'Recipient', key: 'recipient_name' },
              { label: 'Status', render: (s) => <Badge value={s.status} /> },
            ]}
          />
        </section>
      )}
      {modal && (
        <Modal
          title={
            {
              complete: 'Parcels collected',
              missed: 'Merchant not ready',
              reschedule: 'Reschedule pickup',
            }[modal]
          }
          onClose={() => setModal(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                act(() =>
                  modal === 'complete'
                    ? post(`/pickups/${id}/complete`, { collected_parcels: Number(value) })
                    : modal === 'missed'
                      ? post(`/pickups/${id}/missed`, { reason: value || undefined })
                      : post(`/pickups/${id}/reschedule`, { date: value }),
                )
              }
            >
              Save
            </button>
          }
        >
          <ErrorBox error={a.error} />
          {modal === 'complete' && (
            <Field label="Number of parcels collected">
              <input inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
            </Field>
          )}
          {modal === 'missed' && (
            <Field label="What happened">
              <input value={value} onChange={(e) => setValue(e.target.value)} />
            </Field>
          )}
          {modal === 'reschedule' && (
            <Field label="New day" hint="A missed pickup can be moved once, to a later working day">
              <input type="date" value={value} onChange={(e) => setValue(e.target.value)} />
            </Field>
          )}
        </Modal>
      )}
    </Page>
  );
}
