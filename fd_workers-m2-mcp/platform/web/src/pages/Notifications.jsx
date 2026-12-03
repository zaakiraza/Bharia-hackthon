import { useState } from 'react';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, put, qs } from '../lib/api.js';
import {
  Page,
  Tabs,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Pager,
  Select,
  Field,
  Modal,
} from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';

export default function Notifications() {
  const { user } = useAuth();
  const [f, setF] = useQueryState({ view: 'outbox', status: '', channel: '', page: '1' });
  const outbox = useApi(
    f.view === 'outbox'
      ? `/notifications/outbox${qs({ status: f.status, channel: f.channel, page: f.page })}`
      : null,
  );
  const templates = useApi(f.view === 'templates' ? '/notifications/templates' : null);
  const optouts = useApi(f.view === 'optouts' ? '/notifications/optouts' : null);
  const [tpl, setTpl] = useState(null);
  const [phone, setPhone] = useState('');
  const a = useAction();
  return (
    <Page
      title="Notifications"
      actions={
        f.view === 'outbox' && (
          <button
            disabled={a.busy}
            onClick={() =>
              a.run(async () => {
                const r = await post('/notifications/outbox/run');
                window.alert(`Sent ${r.sent}, will retry ${r.retry}, failed ${r.failed}.`);
                outbox.reload();
              })
            }
          >
            Send due messages now
          </button>
        )
      }
    >
      <Tabs
        tabs={[
          { id: 'outbox', label: 'Outbox' },
          { id: 'templates', label: 'Templates' },
          { id: 'optouts', label: 'SMS opt-outs' },
        ]}
        active={f.view}
        onChange={(view) => setF({ view })}
      />
      <ErrorBox error={a.error || outbox.error} />
      {f.view === 'outbox' && (
        <>
          <div className="filters">
            <Select
              value={f.status}
              onChange={(status) => setF({ status })}
              options={['pending', 'sent', 'failed', 'skipped']}
              placeholder="Any status"
            />
            <Select
              value={f.channel}
              onChange={(channel) => setF({ channel })}
              options={['sms', 'email']}
              placeholder="Any channel"
            />
          </div>
          {outbox.loading && !outbox.data ? (
            <Loading />
          ) : (
            outbox.data && (
              <>
                <Table
                  rows={outbox.data.items}
                  columns={[
                    { label: 'To', key: 'to_addr' },
                    { label: 'Channel', render: (m) => label(m.channel) },
                    { label: 'Template', key: 'template' },
                    { label: 'Created', render: (m) => dateTime(m.created_at) },
                    { label: 'Tries', key: 'attempts', num: true },
                    {
                      label: 'Next try',
                      render: (m) => (m.status === 'pending' ? dateTime(m.next_attempt_at) : ''),
                    },
                    { label: 'Error', key: 'last_error' },
                    { label: 'Status', render: (m) => <Badge value={m.status} /> },
                    {
                      label: '',
                      render: (m) =>
                        m.status === 'failed' && (
                          <button
                            onClick={() =>
                              a.run(async () => {
                                await post(`/notifications/outbox/${m.id}/retry`);
                                outbox.reload();
                              })
                            }
                          >
                            Retry
                          </button>
                        ),
                    },
                  ]}
                />
                <Pager
                  page={outbox.data.page}
                  per={outbox.data.per_page}
                  total={outbox.data.total}
                  onPage={(page) => setF({ page })}
                />
              </>
            )
          )}
        </>
      )}
      {f.view === 'templates' && (
        <Table
          rowKey="code"
          rows={templates.data}
          onRow={hasRole(user, 'admin') ? setTpl : undefined}
          columns={[
            { label: 'Code', key: 'code' },
            { label: 'Channel', key: 'channel' },
            { label: 'Text', key: 'body' },
          ]}
        />
      )}
      {f.view === 'optouts' && (
        <>
          <div className="row">
            <Field label="Phone">
              <input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <button
              onClick={() =>
                a.run(async () => {
                  await post('/notifications/optouts', { phone });
                  setPhone('');
                  optouts.reload();
                })
              }
            >
              Opt out
            </button>
          </div>
          <Table
            rowKey="phone"
            rows={optouts.data}
            columns={[
              { label: 'Phone', key: 'phone' },
              { label: 'Since', render: (o) => dateTime(o.at) },
              {
                label: '',
                render: (o) => (
                  <button
                    className="link"
                    onClick={() =>
                      a.run(async () => {
                        await post('/notifications/optouts', { phone: o.phone, action: 'remove' });
                        optouts.reload();
                      })
                    }
                  >
                    Remove
                  </button>
                ),
              },
            ]}
          />
        </>
      )}
      {tpl && (
        <Modal
          title={`Template ${tpl.code}`}
          onClose={() => setTpl(null)}
          footer={
            <button
              className="primary"
              onClick={() =>
                a.run(async () => {
                  await put(`/notifications/templates/${tpl.code}`, {
                    subject: tpl.subject,
                    body: tpl.body,
                  });
                  setTpl(null);
                  templates.reload();
                })
              }
            >
              Save
            </button>
          }
        >
          {tpl.channel === 'email' && (
            <Field label="Subject">
              <input
                value={tpl.subject ?? ''}
                onChange={(e) => setTpl({ ...tpl, subject: e.target.value })}
              />
            </Field>
          )}
          <Field label="Text" hint="Placeholders like {{id}} are filled in when sending">
            <textarea
              rows={4}
              value={tpl.body}
              onChange={(e) => setTpl({ ...tpl, body: e.target.value })}
            />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
