import { useState } from 'react';
import { useApi, useAction } from '../lib/hooks.js';
import { post } from '../lib/api.js';
import { Page, Table, Badge, ErrorBox, Loading, Modal, Field } from '../components/ui.jsx';
import { label, dateTime } from '../lib/format.js';

export default function Team() {
  const team = useApi('/team');
  const [form, setForm] = useState(null);
  const [note, setNote] = useState('');
  const a = useAction();
  const active = (team.data ?? []).filter((u) => u.active).length;
  return (
    <Page
      title="My team"
      actions={
        <button
          className="primary"
          disabled={active >= 20}
          onClick={() => setForm({ email: '', name: '', phone: '' })}
        >
          Add team member
        </button>
      }
    >
      <p className="muted">
        Team members can book and track shipments, see invoices and open tickets. At most 20 active
        users.
      </p>
      <ErrorBox error={team.error || a.error} />
      {note && <div className="ok">{note}</div>}
      {team.loading && !team.data ? (
        <Loading />
      ) : (
        <Table
          rows={team.data}
          columns={[
            { label: 'Name', key: 'name' },
            { label: 'Email', key: 'email' },
            { label: 'Role', render: (u) => label(u.role) },
            { label: 'Added', render: (u) => dateTime(u.created_at) },
            {
              label: 'Status',
              render: (u) => (
                <Badge
                  value={u.active ? 'active' : 'disabled'}
                  tone={u.active ? 'green' : 'grey'}
                />
              ),
            },
            {
              label: '',
              render: (u) =>
                u.role === 'merchant' &&
                u.active === 1 && (
                  <span className="row">
                    <button
                      onClick={() =>
                        a.run(async () => {
                          await post(`/team/${u.id}/invite`);
                          setNote(`A new link was sent to ${u.email}`);
                        })
                      }
                    >
                      Resend link
                    </button>
                    <button
                      className="link danger"
                      onClick={() =>
                        a.run(async () => {
                          if (window.confirm(`Deactivate ${u.name}?`)) {
                            await post(`/team/${u.id}/deactivate`);
                            team.reload();
                          }
                        })
                      }
                    >
                      Deactivate
                    </button>
                  </span>
                ),
            },
          ]}
        />
      )}
      {form && (
        <Modal
          title="Add team member"
          onClose={() => setForm(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await post('/team', { ...form, phone: form.phone || undefined });
                  setForm(null);
                  setNote('They will get an email to set their password.');
                  team.reload();
                })
              }
            >
              Add
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="Name">
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Email">
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </Field>
          <Field label="Mobile (optional)">
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
