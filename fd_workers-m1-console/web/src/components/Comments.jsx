import { useState } from 'react';
import { useApi, useAction } from '../lib/hooks.js';
import { post } from '../lib/api.js';
import { ErrorBox } from './ui.jsx';
import { dateTime } from '../lib/format.js';

/** Staff-only comments on a shipment (handbook 41). */
export default function Comments({ shipmentId }) {
  const list = useApi(`/shipments/${shipmentId}/comments`);
  const [body, setBody] = useState('');
  const a = useAction();
  return (
    <section className="card">
      <p className="muted small">Visible to staff only.</p>
      <ErrorBox error={list.error || a.error} />
      <ol className="thread">
        {(list.data ?? []).map((c) => (
          <li key={c.id} className="internal">
            <div className="meta">
              <b>{c.author_name ?? c.author_id}</b> · {dateTime(c.created_at)}
              {c.edited_at && <span className="muted"> (edited)</span>}
            </div>
            <div className="msg-body">{c.body}</div>
          </li>
        ))}
      </ol>
      <div className="row">
        <textarea
          rows={2}
          maxLength={1000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Add a comment for the team"
        />
        <button
          className="primary"
          disabled={!body.trim() || a.busy}
          onClick={() =>
            a.run(async () => {
              await post(`/shipments/${shipmentId}/comments`, { body });
              setBody('');
              list.reload();
            })
          }
        >
          Comment
        </button>
      </div>
    </section>
  );
}
