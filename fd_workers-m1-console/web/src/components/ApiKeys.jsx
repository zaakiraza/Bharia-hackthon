import { useState } from 'react';
import { useApi, useAction } from '../lib/hooks.js';
import { post, del } from '../lib/api.js';
import { Table, ErrorBox, Badge, Field } from './ui.jsx';
import { dateTime } from '../lib/format.js';

export default function ApiKeys({ merchantId }) {
  const keys = useApi(`/merchants/${merchantId}/api-keys`);
  const [name, setName] = useState('');
  const [shown, setShown] = useState(null);
  const a = useAction();
  return (
    <section className="card">
      <h2>API keys</h2>
      <p className="muted small">
        Send the key in the <code>X-Api-Key</code> header. A key is shown once; up to 5 can be
        active.
      </p>
      <ErrorBox error={a.error || keys.error} />
      {shown && (
        <div className="ok">
          New key (copy it now, it will not be shown again): <code className="secret">{shown}</code>
        </div>
      )}
      <Table
        rows={keys.data}
        empty="No keys yet."
        columns={[
          { label: 'Name', key: 'name' },
          { label: 'Key', render: (k) => `••••${k.last4}` },
          { label: 'Created', render: (k) => dateTime(k.created_at) },
          { label: 'Last used', render: (k) => dateTime(k.last_used_at) || 'Never' },
          {
            label: 'Status',
            render: (k) => (
              <Badge
                value={k.revoked_at ? 'revoked' : 'active'}
                tone={k.revoked_at ? 'grey' : 'green'}
              />
            ),
          },
          {
            label: '',
            render: (k) =>
              !k.revoked_at && (
                <button
                  className="link danger"
                  onClick={() =>
                    a.run(async () => {
                      if (window.confirm(`Revoke ${k.name}? Apps using it stop working.`)) {
                        await del(`/merchants/${merchantId}/api-keys/${k.id}`);
                        keys.reload();
                      }
                    })
                  }
                >
                  Revoke
                </button>
              ),
          },
        ]}
      />
      <div className="row">
        <Field label="New key name">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Shopify store"
          />
        </Field>
        <button
          className="primary"
          disabled={!name.trim() || a.busy}
          onClick={() =>
            a.run(async () => {
              const k = await post(`/merchants/${merchantId}/api-keys`, { name });
              setShown(k.key);
              setName('');
              keys.reload();
            })
          }
        >
          Create key
        </button>
      </div>
    </section>
  );
}
