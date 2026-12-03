import { useState } from 'react';
import { useApi, useAction } from '../lib/hooks.js';
import { post, del, qs } from '../lib/api.js';
import { Table, ErrorBox, Badge, Field, Modal } from './ui.jsx';
import { dateTime } from '../lib/format.js';

const EVENTS = [
  'shipment.booked',
  'shipment.assigned',
  'shipment.out_for_delivery',
  'shipment.delivered',
  'shipment.attempted',
  'shipment.return_to_origin',
  'shipment.returned',
  'shipment.cancelled',
  'invoice.issued',
];

export default function WebhookList({ merchantId }) {
  const hooks = useApi(`/webhooks${qs({ merchant_id: merchantId })}`);
  const [form, setForm] = useState(null);
  const [secret, setSecret] = useState(null);
  const [log, setLog] = useState(null);
  const [result, setResult] = useState(null);
  const a = useAction();
  const deliveries = useApi(log ? `/webhooks/${log}/deliveries` : null);
  return (
    <section className="card">
      <h2>Webhooks</h2>
      <p className="muted small">
        Each request is signed: <code>X-LM-Signature: sha256=&lt;hex&gt;</code>, the HMAC-SHA256 of
        the exact body with your secret. Only public https URLs are accepted.
      </p>
      <ErrorBox error={a.error || hooks.error} />
      {secret && (
        <div className="ok">
          Signing secret (shown once): <code className="secret">{secret}</code>
        </div>
      )}
      {result && (
        <div className={result.ok ? 'ok' : 'error'}>
          Test event:{' '}
          {result.ok
            ? `delivered (HTTP ${result.status})`
            : `failed (${result.status ?? 'no response'})`}
        </div>
      )}
      <Table
        rows={hooks.data}
        empty="No webhooks."
        columns={[
          { label: 'URL', key: 'url' },
          { label: 'Events', render: (h) => h.events.join(', ') },
          { label: 'Secret', render: (h) => `••••${h.secret_last4}` },
          {
            label: 'Status',
            render: (h) => (
              <Badge value={h.active ? 'active' : 'disabled'} tone={h.active ? 'green' : 'grey'} />
            ),
          },
          {
            label: '',
            render: (h) =>
              h.active && (
                <span className="row">
                  <button
                    onClick={() =>
                      a.run(async () => setResult(await post(`/webhooks/${h.id}/test`)))
                    }
                  >
                    Send test event
                  </button>
                  <button onClick={() => setLog(h.id)}>Deliveries</button>
                  <button
                    className="link danger"
                    onClick={() =>
                      a.run(async () => {
                        await del(`/webhooks/${h.id}`);
                        hooks.reload();
                      })
                    }
                  >
                    Disable
                  </button>
                </span>
              ),
          },
        ]}
      />
      <button
        className="primary"
        onClick={() => setForm({ url: 'https://', events: ['shipment.delivered'] })}
      >
        Add webhook
      </button>
      {form && (
        <Modal
          title="Add webhook"
          onClose={() => setForm(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  const h = await post('/webhooks', { ...form, merchant_id: merchantId });
                  setSecret(h.secret);
                  setForm(null);
                  hooks.reload();
                })
              }
            >
              Add
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="URL">
            <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
          </Field>
          <fieldset>
            <legend>Events</legend>
            {EVENTS.map((ev) => (
              <label key={ev} className="inline">
                <input
                  type="checkbox"
                  checked={form.events.includes(ev)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      events: e.target.checked
                        ? [...form.events, ev]
                        : form.events.filter((x) => x !== ev),
                    })
                  }
                />{' '}
                {ev}
              </label>
            ))}
          </fieldset>
        </Modal>
      )}
      {log && (
        <Modal title="Recent deliveries" onClose={() => setLog(null)}>
          <Table
            rows={deliveries.data?.items}
            empty="No deliveries yet."
            columns={[
              { label: 'Event', key: 'event' },
              { label: 'When', render: (d) => dateTime(d.created_at) },
              { label: 'Tries', key: 'attempts', num: true },
              { label: 'HTTP', key: 'response_code' },
              { label: 'Status', render: (d) => <Badge value={d.status} /> },
              {
                label: '',
                render: (d) =>
                  d.status !== 'pending' && (
                    <button
                      className="link"
                      onClick={() =>
                        a.run(async () => {
                          await post(`/webhooks/deliveries/${d.id}/replay`);
                          deliveries.reload();
                        })
                      }
                    >
                      Send again
                    </button>
                  ),
              },
            ]}
          />
        </Modal>
      )}
    </section>
  );
}
