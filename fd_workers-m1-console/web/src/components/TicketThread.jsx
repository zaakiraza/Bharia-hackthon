import { dateTime, label } from '../lib/format.js';
import { Badge } from './ui.jsx';

const URL_RE = /(https?:\/\/[^\s<>"']+)/g;

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ESC[c]);

/**
 * Turn plain text into HTML with links made clickable. The text is escaped first, so whatever a user
 * types is shown exactly as typed and never interpreted as HTML (handbook 16).
 */
export function linkify(text) {
  return escapeHtml(String(text ?? '')).replace(
    URL_RE,
    (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`,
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
          <div className="msg-body" dangerouslySetInnerHTML={{ __html: linkify(m.body) }} />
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
