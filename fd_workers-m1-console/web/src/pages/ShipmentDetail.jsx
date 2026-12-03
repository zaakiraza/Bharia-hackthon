import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, patch, openHtml } from '../lib/api.js';
import {
  Page,
  Tabs,
  Badge,
  Money,
  KeyValue,
  Loading,
  ErrorBox,
  Table,
  Modal,
  Field,
  Select,
  Empty,
} from '../components/ui.jsx';
import { dateTime, label, kg, toPaisa, rupees } from '../lib/format.js';
import Comments from '../components/Comments.jsx';
import TagEditor from '../components/TagEditor.jsx';

const REASONS = [
  'recipient_absent',
  'wrong_address',
  'refused',
  'no_cash',
  'premises_closed',
  'unsafe',
  'other',
];

function EditModal({ s, onClose, onSaved }) {
  const [f, setF] = useState({
    recipient_name: s.recipient_name,
    recipient_phone: s.recipient_phone,
    line1: s.line1,
    line2: s.line2 ?? '',
    postcode: s.postcode,
    weight_g: s.weight_g,
    length_cm: s.length_cm,
    width_cm: s.width_cm,
    height_cm: s.height_cm,
    cod: rupees(s.cod_paisa).replace(/,/g, ''),
  });
  const a = useAction();
  const save = () =>
    a.run(async () => {
      const cod = toPaisa(f.cod || '0');
      if (Number.isNaN(cod)) throw new Error('COD must be an amount like 1500 or 1500.50');
      const { cod: _c, ...rest } = f;
      await patch(`/shipments/${s.id}`, {
        ...rest,
        line2: f.line2 || undefined,
        weight_g: Number(f.weight_g),
        length_cm: Number(f.length_cm),
        width_cm: Number(f.width_cm),
        height_cm: Number(f.height_cm),
        cod_paisa: cod,
      });
      onSaved();
    });
  const inp = (k, type = 'text') => (
    <input type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
  );
  return (
    <Modal
      title={`Edit ${s.id}`}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={a.busy} onClick={save}>
            Save changes
          </button>
        </>
      }
    >
      <ErrorBox error={a.error} />
      <div className="grid2">
        <Field label="Recipient">{inp('recipient_name')}</Field>
        <Field label="Phone">{inp('recipient_phone')}</Field>
        <Field label="Address line 1">{inp('line1')}</Field>
        <Field label="Address line 2">{inp('line2')}</Field>
        <Field label="Postcode">{inp('postcode')}</Field>
        <Field label="COD (PKR)">{inp('cod')}</Field>
        <Field label="Weight (g)">{inp('weight_g', 'number')}</Field>
        <Field label="Length (cm)">{inp('length_cm', 'number')}</Field>
        <Field label="Width (cm)">{inp('width_cm', 'number')}</Field>
        <Field label="Height (cm)">{inp('height_cm', 'number')}</Field>
      </div>
      <p className="muted small">
        The price is recalculated with the rate card in force on the booking day.
      </p>
    </Modal>
  );
}

function ActionsBar({ s, reload }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const a = useAction();
  const [modal, setModal] = useState(null);
  const [reason, setReason] = useState('recipient_absent');
  const [otp, setOtp] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const ops = hasRole(user, 'admin', 'dispatcher');
  const doIt = (fn) =>
    a.run(async () => {
      await fn();
      setModal(null);
      reload();
    });
  return (
    <div className="actions">
      <ErrorBox error={a.error} />
      {['draft', 'booked'].includes(s.status) &&
        hasRole(user, 'admin', 'dispatcher', 'merchant', 'merchant_admin') && (
          <button onClick={() => setModal('edit')}>Edit</button>
        )}
      {['booked', 'assigned'].includes(s.status) &&
        hasRole(user, 'admin', 'dispatcher', 'merchant', 'merchant_admin') && (
          <button className="danger" onClick={() => setModal('cancel')}>
            Cancel shipment
          </button>
        )}
      {s.hold_reason === 'cod_verification' && hasRole(user, 'admin', 'finance') && (
        <button onClick={() => doIt(() => post(`/shipments/${s.id}/release-hold`))}>
          Release COD hold
        </button>
      )}
      {ops && ['booked', 'attempted'].includes(s.status) && (
        <button
          onClick={() =>
            nav(
              `/dispatch?zone=${s.zone}&date=${s.next_attempt_date ?? s.promised_date}&focus=${s.id}`,
            )
          }
        >
          Assign on board
        </button>
      )}
      {hasRole(user, 'admin', 'dispatcher', 'courier') && s.status === 'assigned' && (
        <button onClick={() => doIt(() => post(`/shipments/${s.id}/out-for-delivery`))}>
          Out for delivery
        </button>
      )}
      {hasRole(user, 'admin', 'dispatcher', 'courier') && s.status === 'out_for_delivery' && (
        <>
          <button className="primary" onClick={() => setModal('deliver')}>
            Mark delivered
          </button>
          <button onClick={() => setModal('attempt')}>Failed attempt</button>
        </>
      )}
      {ops && s.status === 'attempted' && (
        <button onClick={() => setModal('return')}>Return to sender</button>
      )}
      {s.status !== 'draft' &&
        hasRole(user, 'admin', 'dispatcher', 'merchant', 'merchant_admin') && (
          <button onClick={() => openHtml(`/shipments/${s.id}/label`)}>Print label</button>
        )}
      {s.status === 'delivered' &&
        hasRole(
          user,
          'admin',
          'dispatcher',
          'support',
          'finance',
          'merchant',
          'merchant_admin',
        ) && (
          <button onClick={() => openHtml(`/shipments/${s.id}/receipt`)}>Delivery receipt</button>
        )}
      {modal === 'edit' && (
        <EditModal
          s={s}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            reload();
          }}
        />
      )}
      {modal === 'cancel' && (
        <Modal
          title="Cancel shipment"
          onClose={() => setModal(null)}
          footer={
            <button
              className="danger"
              disabled={a.busy}
              onClick={() =>
                doIt(() => post(`/shipments/${s.id}/cancel`, { reason: cancelReason || undefined }))
              }
            >
              Cancel shipment
            </button>
          }
        >
          <Field label="Reason (optional)">
            <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
          </Field>
        </Modal>
      )}
      {modal === 'deliver' && (
        <Modal
          title="Proof of delivery"
          onClose={() => setModal(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() => doIt(() => post(`/pod/${s.id}/deliver`, { otp }))}
            >
              Confirm delivery
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field
            label="Recipient's OTP"
            hint={
              s.cod_paisa ? 'Required for cash on delivery' : "4 digits from the recipient's SMS"
            }
          >
            <input
              inputMode="numeric"
              maxLength={4}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
            />
          </Field>
        </Modal>
      )}
      {modal === 'attempt' && (
        <Modal
          title="Failed attempt"
          onClose={() => setModal(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() => doIt(() => post(`/shipments/${s.id}/attempt`, { reason }))}
            >
              Record attempt
            </button>
          }
        >
          <p>
            Attempt {s.attempts + 1} of 3. After the third failed attempt the parcel goes back to
            the sender.
          </p>
          <Field label="Reason">
            <Select value={reason} onChange={setReason} options={REASONS} />
          </Field>
        </Modal>
      )}
      {modal === 'return' && (
        <Modal
          title="Return to sender"
          onClose={() => setModal(null)}
          footer={
            <button
              className="danger"
              disabled={a.busy || !cancelReason}
              onClick={() => doIt(() => post(`/returns/${s.id}`, { reason: cancelReason }))}
            >
              Start return
            </button>
          }
        >
          <Field label="Reason">
            <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
          </Field>
        </Modal>
      )}
    </div>
  );
}

export default function ShipmentDetail() {
  const { id, tab = 'overview' } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const { data: s, error, loading, reload } = useApi(`/shipments/${id}`);
  if (loading && !s) return <Loading />;
  if (error)
    return (
      <Page title={id} crumbs={[{ to: '/shipments', label: 'Shipments' }, { label: id }]}>
        <ErrorBox error={error} />
      </Page>
    );
  const staff = hasRole(user, 'admin', 'dispatcher', 'finance', 'support');
  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'timeline', label: 'Timeline', count: s.events.length },
    { id: 'pod', label: 'Proof of delivery', count: s.pod.length },
    { id: 'billing', label: 'Billing' },
    { id: 'tickets', label: 'Tickets', count: s.tickets.length },
    staff && { id: 'comments', label: 'Team comments' },
  ].filter(Boolean);
  return (
    <Page
      title={`Shipment ${s.id}`}
      crumbs={[{ to: '/shipments', label: 'Shipments' }, { label: s.id }]}
      actions={
        <>
          <Badge value={s.status} />
          {s.on_hold && <Badge value="held_for_cod_check" tone="red" />}
          {s.priority && <Badge value="priority" tone="purple" />}
        </>
      }
    >
      <ActionsBar s={s} reload={reload} />
      <TagEditor
        shipmentId={s.id}
        tags={s.tags}
        editable={hasRole(user, 'admin', 'dispatcher', 'support', 'merchant', 'merchant_admin')}
      />
      <Tabs
        tabs={tabs}
        active={tab}
        onChange={(t) =>
          nav(`/shipments/${s.id}${t === 'overview' ? '' : `/${t}`}`, { replace: true })
        }
      />
      {tab === 'overview' && (
        <div className="grid2">
          <section className="card">
            <h2>Delivery</h2>
            <KeyValue
              items={[
                [
                  'Recipient',
                  <>
                    {s.recipient_name}
                    {s.recipient_name_ur && <span className="urdu"> · {s.recipient_name_ur}</span>}
                  </>,
                ],
                ['Phone', s.recipient_phone],
                ['Address', [s.line1, s.line2, s.postcode].filter(Boolean).join(', ')],
                ['Zone', label(s.zone)],
                ['Service', label(s.service)],
                ['Promised day', s.promised_date],
                s.next_attempt_date && ['Re-attempt day', s.next_attempt_date],
                s.window_start && ['Time window', `${s.window_start} to ${s.window_end}`],
                ['Attempts', s.attempts],
                [
                  'Courier',
                  s.courier ? (
                    staff ? (
                      <Link to={`/couriers/${s.courier.id}`}>{s.courier.name}</Link>
                    ) : (
                      s.courier.name
                    )
                  ) : (
                    '—'
                  ),
                ],
                s.route_id && [
                  'Route',
                  staff || user.role === 'courier' ? (
                    <Link to={`/routes/${s.route_id}`}>{s.route_id}</Link>
                  ) : (
                    s.route_id
                  ),
                ],
                ['Delivered', dateTime(s.delivered_at)],
              ]}
            />
          </section>
          <section className="card">
            <h2>Parcel</h2>
            <KeyValue
              items={[
                [
                  'Merchant',
                  staff ? (
                    <Link to={`/merchants/${s.merchant.id}`}>{s.merchant.name}</Link>
                  ) : (
                    s.merchant.name
                  ),
                ],
                ['Reference', s.merchant_ref],
                ['Weight', kg(s.weight_g)],
                ['Size', `${s.length_cm} × ${s.width_cm} × ${s.height_cm} cm`],
                ['Fragile', s.fragile ? 'Yes' : 'No'],
                ['Cash on delivery', s.cod_paisa ? <Money paisa={s.cod_paisa} strong /> : 'None'],
                ['Items', s.items.map((i) => `${i.qty} × ${i.description}`).join(', ')],
                [
                  'Tracking link',
                  <Link to={`/track/${s.tracking_token}`}>/track/{s.tracking_token}</Link>,
                ],
                ['Booked', dateTime(s.booked_at)],
              ]}
            />
          </section>
          {s.return && (
            <section className="card">
              <h2>Return</h2>
              <KeyValue
                items={[
                  ['Reason', s.return.reason],
                  ['Status', <Badge value={s.return.status} />],
                  ['Started', dateTime(s.return.created_at)],
                ]}
              />
            </section>
          )}
        </div>
      )}
      {tab === 'timeline' && (
        <section className="card">
          <ol className="timeline">
            {s.events.map((e, i) => (
              <li key={i}>
                <span className="t">{dateTime(e.at)}</span> <Badge value={e.status} /> {e.note}
              </li>
            ))}
          </ol>
          {s.attempts.length > 0 && (
            <>
              <h3>Failed attempts</h3>
              <Table
                rowKey={(a) => a.at}
                rows={s.attempts}
                columns={[
                  { label: 'When', render: (a) => dateTime(a.at) },
                  { label: 'Reason', render: (a) => label(a.reason) },
                  { label: 'Next try', key: 'next_attempt_date' },
                ]}
              />
            </>
          )}
        </section>
      )}
      {tab === 'pod' && (
        <section className="card">
          {s.pod.length === 0 ? (
            <Empty>No proof of delivery yet.</Empty>
          ) : (
            s.pod.map((p, i) => (
              <div key={i} className="pod">
                <b>{label(p.kind)}</b> · {dateTime(p.captured_at)} {p.otp_ok ? '· OTP matched' : ''}
                {p.file_id && (
                  <div>
                    <a href={`/api/files/${p.file_id}`} target="_blank" rel="noreferrer">
                      Open file
                    </a>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}
      {tab === 'billing' && (
        <section className="card">
          <KeyValue
            items={[
              ['Base price', <Money paisa={s.base_paisa} />],
              ['Surcharges', <Money paisa={s.surcharge_paisa} />],
              ['Discount', <Money paisa={-s.discount_paisa} />],
              ['Sales tax', <Money paisa={s.tax_paisa} />],
              ['Total', <Money paisa={s.total_paisa} strong />],
              staff && ['Rate card version', s.rate_version_id],
              [
                'Invoice',
                s.invoice ? (
                  <Link to={`/invoices/${s.invoice.id}`}>{s.invoice.number}</Link>
                ) : (
                  'Not invoiced yet'
                ),
              ],
            ]}
          />
        </section>
      )}
      {tab === 'comments' && staff && <Comments shipmentId={s.id} />}
      {tab === 'tickets' && (
        <section className="card">
          <Table
            rows={s.tickets}
            empty="No tickets for this shipment."
            columns={[
              { label: '#', render: (t) => <Link to={`/tickets/${t.id}`}>{t.number}</Link> },
              { label: 'Subject', key: 'subject' },
              { label: 'Status', render: (t) => <Badge value={t.status} /> },
            ]}
          />
          <Link className="button" to={`/tickets?new=1&shipment_id=${s.id}`}>
            Open a ticket
          </Link>
        </section>
      )}
    </Page>
  );
}
