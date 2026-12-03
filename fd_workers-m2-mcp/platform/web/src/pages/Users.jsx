import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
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
  KeyValue,
} from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';

const ROLES = [
  'admin',
  'dispatcher',
  'finance',
  'support',
  'merchant',
  'merchant_admin',
  'courier',
];

function UserModal({ id, onClose, onSaved }) {
  const isNew = id === 'new';
  const existing = useApi(isNew ? null : `/users/${id}`);
  const [f, setF] = useState(
    isNew
      ? { email: '', name: '', role: 'dispatcher', password: '', merchant_id: '', courier_id: '' }
      : null,
  );
  const a = useAction();
  if (!isNew && existing.data && !f)
    setF({
      name: existing.data.name,
      role: existing.data.role,
      merchant_id: existing.data.merchant_id ?? '',
      courier_id: existing.data.courier_id ?? '',
      active: !!existing.data.active,
    });
  const save = () =>
    a.run(async () => {
      const links = { merchant_id: f.merchant_id || null, courier_id: f.courier_id || null };
      if (isNew)
        await post('/users', {
          email: f.email,
          name: f.name,
          role: f.role,
          password: f.password,
          merchant_id: f.merchant_id || undefined,
          courier_id: f.courier_id || undefined,
        });
      else await patch(`/users/${id}`, { name: f.name, role: f.role, active: f.active, ...links });
      onSaved();
    });
  return (
    <Modal
      title={isNew ? 'Add user' : `User ${id}`}
      onClose={onClose}
      footer={
        <button className="primary" disabled={!f || a.busy} onClick={save}>
          Save
        </button>
      }
    >
      <ErrorBox error={a.error} />
      {!f ? (
        <Loading />
      ) : (
        <>
          {!isNew && (
            <KeyValue
              items={[
                ['Email', existing.data.email],
                ['Created', dateTime(existing.data.created_at)],
              ]}
            />
          )}
          {isNew && (
            <Field label="Email">
              <input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </Field>
          )}
          <Field label="Name">
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Role" hint="Changing the role signs the user out everywhere">
            <Select value={f.role} onChange={(role) => setF({ ...f, role })} options={ROLES} />
          </Field>
          {['merchant', 'merchant_admin'].includes(f.role) && (
            <Field label="Merchant ID">
              <input
                value={f.merchant_id}
                onChange={(e) => setF({ ...f, merchant_id: e.target.value.toUpperCase() })}
              />
            </Field>
          )}
          {f.role === 'courier' && (
            <Field label="Courier ID">
              <input
                value={f.courier_id}
                onChange={(e) => setF({ ...f, courier_id: e.target.value.toUpperCase() })}
              />
            </Field>
          )}
          {isNew && (
            <Field label="Temporary password" hint="At least 10 characters">
              <input
                type="password"
                value={f.password}
                onChange={(e) => setF({ ...f, password: e.target.value })}
              />
            </Field>
          )}
          {!isNew && (
            <label className="inline">
              <input
                type="checkbox"
                checked={f.active}
                onChange={(e) => setF({ ...f, active: e.target.checked })}
              />{' '}
              Active
            </label>
          )}
          {!isNew && (
            <button
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  if (
                    window.confirm(
                      'Sign this user out everywhere and email them a link to choose a new password?',
                    )
                  ) {
                    await post(`/users/${id}/force-reset`);
                    onSaved();
                  }
                })
              }
            >
              Force password reset
            </button>
          )}
          {!isNew && existing.data.sessions?.length > 0 && (
            <>
              <h3>Recent sessions</h3>
              <Table
                rows={existing.data.sessions}
                columns={[
                  { label: 'Started', render: (s) => dateTime(s.created_at) },
                  { label: 'Browser', key: 'user_agent' },
                  { label: 'Ended', render: (s) => dateTime(s.revoked_at) },
                ]}
              />
            </>
          )}
        </>
      )}
    </Modal>
  );
}

export default function Users() {
  const { id } = useParams();
  const nav = useNavigate();
  const [f, setF] = useQueryState({ role: '', q: '', page: '1' });
  const { data, error, loading, reload } = useApi(`/users${qs(f)}`);
  return (
    <Page
      title="Users and roles"
      actions={
        <button className="primary" onClick={() => nav('/users/new')}>
          Add user
        </button>
      }
    >
      <div className="filters">
        <input
          placeholder="Name or email"
          defaultValue={f.q}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setF({ q: e.currentTarget.value });
          }}
        />
        <Select
          value={f.role}
          onChange={(role) => setF({ role })}
          options={ROLES}
          placeholder="All roles"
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
              onRow={(u) => nav(`/users/${u.id}${window.location.search}`)}
              columns={[
                { label: 'Name', key: 'name' },
                { label: 'Email', key: 'email' },
                { label: 'Role', render: (u) => label(u.role) },
                { label: 'Linked to', render: (u) => u.merchant_id ?? u.courier_id ?? '' },
                {
                  label: 'Status',
                  render: (u) => (
                    <Badge
                      value={u.active ? 'active' : 'disabled'}
                      tone={u.active ? 'green' : 'grey'}
                    />
                  ),
                },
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
      {id && (
        <UserModal
          id={id}
          onClose={() => nav(`/users${window.location.search}`)}
          onSaved={() => {
            reload();
            nav(`/users${window.location.search}`);
          }}
        />
      )}
    </Page>
  );
}
