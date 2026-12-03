import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApi, useAction, useUnsavedGuard } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { api, post, patch } from '../lib/api.js';
import { Page, Badge, ErrorBox, Loading, KeyValue, Select } from '../components/ui.jsx';
import TicketThread from '../components/TicketThread.jsx';
import { dateTime, label } from '../lib/format.js';

export default function TicketDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data: t, error, loading, reload } = useApi(`/tickets/${id}`);
  const staff = hasRole(user, 'admin', 'support');
  const team = useApi(hasRole(user, 'admin') ? '/users?role=support&per_page=50' : null);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState([]);
  const replies = useApi(hasRole(user, 'admin', 'support') ? '/canned-replies' : null);
  const [internal, setInternal] = useState(false);
  const a = useAction();
  useUnsavedGuard(body.trim().length > 0);
  if (loading && !t) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const send = () =>
    a.run(async () => {
      const file_ids = [];
      for (const f of files) {
        const r = await api('/files', {
          method: 'POST',
          body: f,
          headers: { 'Content-Type': f.type, 'X-File-Name': f.name },
        });
        file_ids.push(r.id);
      }
      await post(`/tickets/${id}/messages`, { body, internal, file_ids });
      setFiles([]);
      setBody('');
      setInternal(false);
      reload();
    });
  const upd = (p) =>
    a.run(async () => {
      await patch(`/tickets/${id}`, p);
      reload();
    });
  return (
    <Page
      title={`#${t.number} ${t.subject}`}
      crumbs={[{ to: '/tickets', label: 'Tickets' }, { label: `#${t.number}` }]}
      actions={
        <>
          <Badge value={t.status} />
          {t.escalated && <Badge value="escalated" tone="red" />}
          {staff && !t.escalated && (
            <button
              onClick={() =>
                a.run(async () => {
                  const reason = window.prompt('Why escalate?');
                  if (reason) {
                    await post(`/tickets/${id}/escalate`, { reason });
                    reload();
                  }
                })
              }
            >
              Escalate
            </button>
          )}
        </>
      }
    >
      <ErrorBox error={a.error} />
      <div className="grid-side">
        <div>
          <TicketThread messages={t.messages} />
          {t.status !== 'closed' && (
            <div className="card form">
              <textarea
                rows={4}
                placeholder={
                  staff ? 'Reply to the merchant, or add an internal note' : 'Write a reply'
                }
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              {staff && replies.data?.length > 0 && (
                <select
                  value=""
                  aria-label="Insert a canned reply"
                  onChange={(e) =>
                    e.target.value &&
                    a.run(async () => {
                      const r = await api(
                        `/canned-replies/${e.target.value}/render?ticket_id=${id}`,
                      );
                      setBody((x) => (x ? `${x}\n\n${r.body}` : r.body));
                    })
                  }
                >
                  <option value="">Insert a canned reply…</option>
                  {replies.data.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title}
                    </option>
                  ))}
                </select>
              )}
              <div className="row">
                {staff && (
                  <label className="inline">
                    <input
                      type="checkbox"
                      checked={internal}
                      onChange={(e) => setInternal(e.target.checked)}
                    />{' '}
                    Internal note (staff only)
                  </label>
                )}
                <input
                  type="file"
                  multiple
                  accept="image/*,application/pdf"
                  aria-label="Attach files"
                  onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 3))}
                />
                <button className="primary" disabled={!body.trim() || a.busy} onClick={send}>
                  {internal ? 'Add note' : 'Send reply'}
                </button>
              </div>
            </div>
          )}
        </div>
        <aside className="card">
          <KeyValue
            items={[
              ['Merchant', t.merchant_name],
              [
                'Shipment',
                t.shipment_id ? (
                  <Link to={`/shipments/${t.shipment_id}`}>{t.shipment_id}</Link>
                ) : (
                  '—'
                ),
              ],
              ['Category', label(t.category)],
              ['Opened', dateTime(t.created_at)],
              [
                'First response due',
                <>
                  {dateTime(t.first_response_due)} <Badge value={t.sla.first_response} />
                </>,
              ],
              [
                'Resolution due',
                <>
                  {dateTime(t.resolution_due)} <Badge value={t.sla.resolution} />
                </>,
              ],
            ]}
          />
          {staff && (
            <div className="form">
              <label className="field">
                <span className="l">Status</span>
                <Select
                  value={t.status}
                  onChange={(status) => upd({ status })}
                  options={['open', 'pending', 'resolved', 'closed']}
                />
              </label>
              <label className="field">
                <span className="l">Priority</span>
                <Select
                  value={t.priority}
                  onChange={(priority) => upd({ priority })}
                  options={['low', 'normal', 'high', 'urgent']}
                />
              </label>
              {team.data && (
                <label className="field">
                  <span className="l">Assignee</span>
                  <Select
                    value={t.assignee_id ?? ''}
                    onChange={(v) => upd({ assignee_id: v || null })}
                    placeholder="Unassigned"
                    options={team.data.items.map((u) => ({ value: u.id, label: u.name }))}
                  />
                </label>
              )}
              {!team.data && t.assignee_id !== user.id && (
                <button onClick={() => upd({ assignee_id: user.id })}>Assign to me</button>
              )}
            </div>
          )}
        </aside>
      </div>
    </Page>
  );
}
