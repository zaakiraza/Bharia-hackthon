import { useState } from 'react';
import { Link } from 'react-router-dom';
import { put } from '../lib/api.js';
import { ErrorBox } from './ui.jsx';

/** Tags on a shipment (handbook 45). */
export default function TagEditor({ shipmentId, tags: initial, editable }) {
  const [tags, setTags] = useState(initial ?? []);
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const save = async (next) => {
    setError(null);
    try {
      setTags((await put(`/shipments/${shipmentId}/tags`, { tags: next })).tags);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <div className="row">
      {tags.map((t) => (
        <span key={t} className="chip">
          <Link to={`/shipments?tag=${t}`}>#{t}</Link>
          {editable && (
            <button
              className="x"
              aria-label={`Remove ${t}`}
              onClick={() => save(tags.filter((x) => x !== t))}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {editable && tags.length < 5 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) save([...tags, text.trim().toLowerCase()]).then(() => setText(''));
          }}
        >
          <input
            className="small-input"
            placeholder="Add a tag"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </form>
      )}
      <ErrorBox error={error} />
    </div>
  );
}
