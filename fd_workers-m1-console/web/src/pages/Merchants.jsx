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
import { ZONES, label, toPaisa } from '../lib/format.js';

export default function Merchants() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useQueryState({ q: '', status: '', zone: '', page: '1' });
  const { data, error, loading } = useApi(`/merchants${qs(f)}`);
  const [form, setForm] = useState(null);
  const a = useAction();
  const create = () =>
    a.run(async () => {
      const m = await post('/merchants', {
        code: form.code.toUpperCase(),
        name: form.name,
        email: form.email || undefined,
        zone: form.zone,
        terms_days: Number(form.terms_days),
        discount_bp: Math.round(Number(form.discount) * 100),
        credit_limit_paisa: form.credit ? toPaisa(form.credit) : 0,
      });
      nav(`/merchants/${m.id}`);
    });
  return (
    <Page
      title="Merchants"
      actions={
        hasRole(user, 'admin') && (
          <button
            className="primary"
            onClick={() =>
              setForm({
                code: '',
                name: '',
                email: '',
                zone: 'central',
                terms_days: '15',
                discount: '0',
                credit: '',
              })
            }
          >
            Add merchant
          </button>
        )
      }
    >
      <div className="filters">
        <input
          placeholder="Name or code"
          defaultValue={f.q}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setF({ q: e.currentTarget.value });
          }}
        />
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['active', 'suspended', 'closed']}
          placeholder="Any status"
        />
        <Select
          value={f.zone}
          onChange={(zone) => setF({ zone })}
          options={ZONES}
          placeholder="All zones"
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
              onRow={(m) => nav(`/merchants/${m.id}`)}
              columns={[
                {
                  label: 'Merchant',
                  render: (m) => (
                    <Link to={`/merchants/${m.id}`} onClick={(e) => e.stopPropagation()}>
                      {m.name}
                    </Link>
                  ),
                },
                { label: 'Code', key: 'code' },
                { label: 'Zone', render: (m) => label(m.zone) },
                { label: 'Email', key: 'email' },
                { label: 'Status', render: (m) => <Badge value={m.status} /> },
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
          title="Add merchant"
          onClose={() => setForm(null)}
          footer={
            <button className="primary" disabled={a.busy} onClick={create}>
              Create
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <div className="grid2">
            <Field label="Code" hint="Capitals and digits">
              <input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
            </Field>
            <Field label="Name">
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Email">
              <input
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </Field>
            <Field label="Zone">
              <Select
                value={form.zone}
                onChange={(zone) => setForm({ ...form, zone })}
                options={ZONES}
              />
            </Field>
            <Field label="Payment terms">
              <Select
                value={form.terms_days}
                onChange={(terms_days) => setForm({ ...form, terms_days })}
                options={[
                  { value: '7', label: '7 days' },
                  { value: '15', label: '15 days' },
                  { value: '30', label: '30 days' },
                ]}
              />
            </Field>
            <Field label="Discount %">
              <input
                value={form.discount}
                onChange={(e) => setForm({ ...form, discount: e.target.value })}
              />
            </Field>
            <Field label="Credit limit (PKR)" hint="Empty for no limit">
              <input
                value={form.credit}
                onChange={(e) => setForm({ ...form, credit: e.target.value })}
              />
            </Field>
          </div>
        </Modal>
      )}
    </Page>
  );
}
