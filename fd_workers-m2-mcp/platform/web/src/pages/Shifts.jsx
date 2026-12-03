import { useState } from 'react';
import { Link } from 'react-router-dom';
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
import { todayPkt, addDays } from '../lib/format.js';

function Calendar({ from, items }) {
  const days = Array.from({ length: 14 }, (_, i) => addDays(from, i));
  const couriers = [...new Map(items.map((l) => [l.courier_id, l.courier_name])).entries()];
  return (
    <div className="table-wrap">
      <table className="cal">
        <thead>
          <tr>
            <th>Courier</th>
            {days.map((d) => (
              <th key={d} className={new Date(`${d}T00:00:00Z`).getUTCDay() === 0 ? 'sun' : ''}>
                {d.slice(8)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {couriers.map(([id, name]) => (
            <tr key={id}>
              <td>
                <Link to={`/couriers/${id}/shifts`}>{name}</Link>
              </td>
              {days.map((d) => {
                const l = items.find(
                  (x) => x.courier_id === id && x.from_date <= d && x.to_date >= d,
                );
                return (
                  <td key={d} className={l ? `leave ${l.status}` : ''} title={l?.reason ?? ''} />
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Shifts() {
  const { user } = useAuth();
  const [f, setF] = useQueryState({ status: '', courier_id: '', page: '1', from: todayPkt() });
  const list = useApi(`/leave${qs({ status: f.status, courier_id: f.courier_id, page: f.page })}`);
  const cal = useApi(
    `/leave${qs({ from: f.from, to: addDays(f.from, 13), per_page: 100, status: 'approved' })}`,
  );
  const [form, setForm] = useState(null);
  const a = useAction();
  const ops = hasRole(user, 'admin', 'dispatcher');
  const decide = (id, d) =>
    a.run(async () => {
      await post(`/leave/${id}/${d}`);
      list.reload();
      cal.reload();
    });
  return (
    <Page
      title="Shifts and leave"
      actions={
        <button
          className="primary"
          onClick={() =>
            setForm({
              courier_id: f.courier_id || user.courier_id || '',
              from_date: todayPkt(),
              to_date: todayPkt(),
              reason: '',
            })
          }
        >
          Request leave
        </button>
      }
    >
      <p className="muted">
        Leave is counted in working days: Sundays and public holidays inside the range are not
        counted.
      </p>
      <ErrorBox error={list.error || a.error} />
      {cal.data && cal.data.items.length > 0 && (
        <section className="card">
          <div className="row">
            <h2>Next two weeks</h2>
            <input type="date" value={f.from} onChange={(e) => setF({ from: e.target.value })} />
          </div>
          <Calendar from={f.from} items={cal.data.items} />
        </section>
      )}
      <div className="filters">
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['pending', 'approved', 'rejected', 'cancelled']}
          placeholder="Any status"
        />
        {ops && (
          <input
            placeholder="Courier ID"
            defaultValue={f.courier_id}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setF({ courier_id: e.currentTarget.value.toUpperCase() });
            }}
          />
        )}
      </div>
      {list.loading && !list.data ? (
        <Loading />
      ) : (
        list.data && (
          <>
            <Table
              rows={list.data.items}
              columns={[
                {
                  label: 'Courier',
                  render: (l) => (
                    <Link to={`/couriers/${l.courier_id}/shifts`}>{l.courier_name}</Link>
                  ),
                },
                { label: 'From', key: 'from_date' },
                { label: 'To', key: 'to_date' },
                { label: 'Working days', key: 'days', num: true },
                {
                  label: 'Used / allowance',
                  render: (l) => `${l.leave_used_days} / ${l.leave_allowance_days}`,
                },
                { label: 'Reason', key: 'reason' },
                { label: 'Status', render: (l) => <Badge value={l.status} /> },
                {
                  label: '',
                  render: (l) => (
                    <span className="row">
                      {ops && l.status === 'pending' && (
                        <>
                          <button disabled={a.busy} onClick={() => decide(l.id, 'approve')}>
                            Approve
                          </button>
                          <button disabled={a.busy} onClick={() => decide(l.id, 'reject')}>
                            Reject
                          </button>
                        </>
                      )}
                      {['pending', 'approved'].includes(l.status) && (
                        <button
                          className="link"
                          disabled={a.busy}
                          onClick={() => decide(l.id, 'cancel')}
                        >
                          Cancel
                        </button>
                      )}
                    </span>
                  ),
                },
              ]}
            />
            <Pager
              page={list.data.page}
              per={list.data.per_page}
              total={list.data.total}
              onPage={(page) => setF({ page })}
            />
          </>
        )
      )}
      {form && (
        <Modal
          title="Request leave"
          onClose={() => setForm(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await post('/leave', {
                    ...form,
                    courier_id: ops ? form.courier_id : undefined,
                    reason: form.reason || undefined,
                  });
                  setForm(null);
                  list.reload();
                })
              }
            >
              Submit
            </button>
          }
        >
          <ErrorBox error={a.error} />
          {ops && (
            <Field label="Courier ID">
              <input
                value={form.courier_id}
                onChange={(e) => setForm({ ...form, courier_id: e.target.value.toUpperCase() })}
              />
            </Field>
          )}
          <Field label="From">
            <input
              type="date"
              value={form.from_date}
              onChange={(e) => setForm({ ...form, from_date: e.target.value })}
            />
          </Field>
          <Field label="To">
            <input
              type="date"
              value={form.to_date}
              onChange={(e) => setForm({ ...form, to_date: e.target.value })}
            />
          </Field>
          <Field label="Reason">
            <input
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
