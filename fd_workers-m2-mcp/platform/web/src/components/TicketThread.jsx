import { dateTime, label } from '../lib/format.js';
import { Badge } from './ui.jsx';

const URL_RE = /(https?:\/\/[^\s<>"']+)/g;

/** Turn plain text into React nodes with links made clickable. The text is never treated as HTML. */
export function linkify(text) {
  const parts = String(text ?? '').split(URL_RE);
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <a key={i} href={p} target="_blank" rel="noopener noreferrer">
        {p}
      </a>
    ) : (
      p
    ),
  );
}

export default function TicketThread({ messages }) {
  return (
    <ol className="thread">
      {messages.map((m) => (
        <li key={m.id} className={m.internal ? 'internal' : ''}>
          <div className="meta">
            <b>{m.author_name ?? 'Customer'}</b>{' '}
            {m.author_role && <span className="muted">({label(m.author_role)})</span>} ·{' '}
            {dateTime(m.created_at)}
            {m.internal && <Badge value="internal_note" tone="amber" />}
          </div>
          <div className="msg-body">{linkify(m.body)}</div>
          {m.attachments?.length > 0 && (
            <div className="row small">
              {m.attachments.map((f) => (
                <a key={f.id} href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
                  📎 {f.original_name ?? f.id}
                </a>
              ))}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
