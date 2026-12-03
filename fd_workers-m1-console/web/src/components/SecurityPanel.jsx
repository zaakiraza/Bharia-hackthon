import { useApi, useAction } from '../lib/hooks.js';
import { del, post } from '../lib/api.js';
import { Table, Badge, ErrorBox } from './ui.jsx';
import { dateTime } from '../lib/format.js';

/** Your sessions and sign-in history (handbook 34). */
export default function SecurityPanel() {
  const sessions = useApi('/auth/me/sessions');
  const logins = useApi('/auth/me/logins');
  const a = useAction();
  return (
    <>
      <section className="card">
        <div className="row">
          <h2>Where you are signed in</h2>
          <button
            disabled={a.busy || (sessions.data ?? []).length < 2}
            onClick={() =>
              a.run(async () => {
                await post('/auth/me/sessions/revoke-others');
                sessions.reload();
              })
            }
          >
            Sign out everywhere else
          </button>
        </div>
        <ErrorBox error={a.error || sessions.error} />
        <Table
          rows={sessions.data}
          columns={[
            { label: 'Browser', render: (s) => s.user_agent ?? 'Unknown' },
            { label: 'Signed in', render: (s) => dateTime(s.created_at) },
            { label: 'Last active', render: (s) => dateTime(s.last_used_at) },
            {
              label: '',
              render: (s) =>
                s.current ? (
                  <Badge value="this_browser" tone="green" />
                ) : (
                  <button
                    className="link danger"
                    onClick={() =>
                      a.run(async () => {
                        await del(`/auth/me/sessions/${s.id}`);
                        sessions.reload();
                      })
                    }
                  >
                    Sign out
                  </button>
                ),
            },
          ]}
        />
      </section>
      <section className="card">
        <h2>Recent sign-in attempts</h2>
        <Table
          rowKey={(x) => x.at}
          rows={logins.data}
          columns={[
            { label: 'When', render: (x) => dateTime(x.at) },
            { label: 'From', key: 'ip' },
            {
              label: 'Result',
              render: (x) => <Badge value={x.ok ? 'ok' : 'failed'} tone={x.ok ? 'green' : 'red'} />,
            },
          ]}
        />
      </section>
    </>
  );
}
