import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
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
import { dateTime, label } from '../lib/format.js';

const CATS = ['general', 'delivery', 'damage', 'cod', 'billing', 'api', 'other'];

export default function Tickets() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [f, setF] = useQueryState({
    status: 'open,pending',
    priority: '',
    q: '',
    breached: '',
    assignee_id: '',
    sort: '',
    page: '1',
  });
  const { data, error, loading } = useApi(`/tickets${qs(f)}`);
  const [form, setForm] = useState(null);
  const a = useAction();
  useEffect(() => {
    if (params.get('new'))
      setForm({
        subject: '',
        body: '',
        category: 'delivery',
        priority: 'normal',
        shipment_id: params.get('shipment_id') ?? '',
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const staff = hasRole(user, 'admin', 'support');
  return (
    <Page
      title="Support tickets"
      actions={
        <button
          className="primary"
          onClick={() =>
            setForm({
              subject: '',
              body: '',
              category: 'general',
              priority: 'normal',
              shipment_id: '',
            })
          }
        >
          New ticket
        </button>
      }
    >
      <div className="filters">
        <input
          placeholder="Subject or shipment"
          defaultValue={f.q}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setF({ q: e.currentTarget.value });
          }}
        />
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={[
            { value: 'open,pending', label: 'Open and pending' },
            { value: 'open', label: 'Open' },
            { value: 'pending', label: 'Waiting for customer' },
            { value: 'resolved,closed', label: 'Resolved and closed' },
          ]}
          placeholder="All"
        />
        <Select
          value={f.priority}
          onChange={(priority) => setF({ priority })}
          options={['low', 'normal', 'high', 'urgent']}
          placeholder="Any priority"
        />
        {staff && (
          <label className="inline">
            <input
              type="checkbox"
              checked={f.breached === 'true'}
              onChange={(e) => setF({ breached: e.target.checked ? 'true' : '' })}
            />{' '}
            Past first-response SLA
          </label>
        )}
        {staff && (
          <label className="inline">
            <input
              type="checkbox"
              checked={f.assignee_id === user.id}
              onChange={(e) => setF({ assignee_id: e.target.checked ? user.id : '' })}
            />{' '}
            Mine
          </label>
        )}
        <Select
          value={f.sort}
          onChange={(sort) => setF({ sort })}
          options={[
            { value: 'first_response_due', label: 'First response due' },
            { value: 'resolution_due', label: 'Resolution due' },
          ]}
          placeholder="Newest first"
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
              onRow={(t) => nav(`/tickets/${t.id}`)}
              columns={[
                {
                  label: '#',
                  render: (t) => (
                    <Link to={`/tickets/${t.id}`} onClick={(e) => e.stopPropagation()}>
                      {t.number}
                    </Link>
                  ),
                },
                { label: 'Subject', key: 'subject' },
                staff && { label: 'Merchant', key: 'merchant_name' },
                { label: 'Shipment', key: 'shipment_id' },
                { label: 'Opened', render: (t) => dateTime(t.created_at) },
                {
                  label: 'Priority',
                  render: (t) => (
                    <Badge
                      value={t.priority}
                      tone={
                        t.priority === 'urgent' ? 'red' : t.priority === 'high' ? 'orange' : 'grey'
                      }
                    />
                  ),
                },
                { label: 'First response', render: (t) => <Badge value={t.sla.first_response} /> },
                { label: 'Status', render: (t) => <Badge value={t.status} /> },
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
          title="New ticket"
          onClose={() => setForm(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  const t = await post('/tickets', {
                    ...form,
                    shipment_id: form.shipment_id || undefined,
                  });
                  nav(`/tickets/${t.id}`);
                })
              }
            >
              Open ticket
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="Subject">
            <input
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
            />
          </Field>
          <div className="grid2">
            <Field label="Shipment (optional)">
              <input
                value={form.shipment_id}
                onChange={(e) => setForm({ ...form, shipment_id: e.target.value.toUpperCase() })}
              />
            </Field>
            <Field label="Category">
              <Select
                value={form.category}
                onChange={(category) => setForm({ ...form, category })}
                options={CATS}
              />
            </Field>
          </div>
          <Field label="Message">
            <textarea
              rows={5}
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
