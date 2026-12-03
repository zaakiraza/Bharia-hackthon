import { useState } from 'react';
import { useApi, useAction } from '../lib/hooks.js';
import { put } from '../lib/api.js';
import { Table, ErrorBox } from './ui.jsx';
import { label } from '../lib/format.js';

/** Which emails a merchant gets and to whom (handbook 44). */
export default function EmailPrefs({ merchantId }) {
  const prefs = useApi(`/email-prefs/${merchantId}`);
  const [edit, setEdit] = useState({});
  const a = useAction();
  const save = (kind, enabled, recipients) =>
    a.run(async () => {
      await put(`/email-prefs/${merchantId}/${kind}`, {
        enabled,
        recipients: recipients?.trim() ? recipients : null,
      });
      setEdit((e) => ({ ...e, [kind]: undefined }));
      prefs.reload();
    });
  return (
    <section className="card">
      <h2>Emails</h2>
      <p className="muted small">
        Leave the addresses empty to use the merchant's main email. Up to 5 addresses, separated by
        commas.
      </p>
      <ErrorBox error={a.error || prefs.error} />
      <Table
        rowKey="kind"
        rows={prefs.data}
        columns={[
          { label: 'Email', render: (x) => label(x.kind) },
          {
            label: 'On',
            render: (x) => (
              <input
                type="checkbox"
                aria-label={`Send ${x.kind} emails`}
                checked={x.enabled}
                onChange={(e) => save(x.kind, e.target.checked, x.recipients)}
              />
            ),
          },
          {
            label: 'Send to',
            render: (x) =>
              edit[x.kind] !== undefined ? (
                <span className="row">
                  <input
                    value={edit[x.kind]}
                    onChange={(e) => setEdit({ ...edit, [x.kind]: e.target.value })}
                    placeholder="a@shop.pk, b@shop.pk"
                  />
                  <button onClick={() => save(x.kind, x.enabled, edit[x.kind])}>Save</button>
                </span>
              ) : (
                <button
                  className="link"
                  onClick={() => setEdit({ ...edit, [x.kind]: x.recipients ?? '' })}
                >
                  {x.recipients ?? 'Main email'}
                </button>
              ),
          },
        ]}
      />
    </section>
  );
}
