import { useState } from 'react';
import { useApi, useQueryState } from '../lib/hooks.js';
import { qs } from '../lib/api.js';
import { download as dl } from '../lib/api.js';
import { Page, Table, ErrorBox, Loading, Pager, Modal } from '../components/ui.jsx';
import { dateTime } from '../lib/format.js';

export default function Audit() {
  const [f, setF] = useQueryState({
    entity: '',
    entity_id: '',
    actor_id: '',
    action: '',
    page: '1',
  });
  const { data, error, loading } = useApi(`/audit${qs(f)}`);
  const [open, setOpen] = useState(null);
  const box = (k, ph) => (
    <input
      placeholder={ph}
      defaultValue={f[k]}
      onKeyDown={(e) => {
        if (e.key === 'Enter') setF({ [k]: e.currentTarget.value });
      }}
    />
  );
  return (
    <Page title="Audit log">
      <p className="muted">
        Every change to money, roles, rate cards, settings and shipment states. The log cannot be
        edited.
      </p>
      <div className="filters">
        {box('entity', 'Entity (shipment, merchant…)')}
        {box('entity_id', 'Entity ID')}
        {box('actor_id', 'User ID')}
        {box('action', 'Action')}
      </div>
      <p>
        <button className="link" onClick={() => dl('/exports/audit.csv', 'audit.csv')}>
          Download CSV (last 90 days)
        </button>
      </p>
      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              onRow={setOpen}
              columns={[
                { label: 'When', render: (x) => dateTime(x.at) },
                { label: 'User', key: 'actor_id' },
                { label: 'Action', key: 'action' },
                { label: 'Entity', render: (x) => `${x.entity} ${x.entity_id}` },
                { label: 'IP', key: 'ip' },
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
      {open && (
        <Modal
          title={`${open.action} · ${open.entity} ${open.entity_id}`}
          onClose={() => setOpen(null)}
        >
          <div className="grid2">
            <div>
              <h3>Before</h3>
              <pre>{JSON.stringify(open.before, null, 2)}</pre>
            </div>
            <div>
              <h3>After</h3>
              <pre>{JSON.stringify(open.after, null, 2)}</pre>
            </div>
          </div>
        </Modal>
      )}
    </Page>
  );
}
