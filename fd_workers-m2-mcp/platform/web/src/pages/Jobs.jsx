import { useApi, useAction } from '../lib/hooks.js';
import { post } from '../lib/api.js';
import { Table, Badge, ErrorBox, Loading } from '../components/ui.jsx';
import { dateTime } from '../lib/format.js';

export default function Jobs() {
  const jobs = useApi('/admin/jobs');
  const runs = useApi('/admin/jobs/runs?per_page=30');
  const a = useAction();
  if (jobs.loading && !jobs.data) return <Loading />;
  return (
    <>
      <ErrorBox error={jobs.error || a.error} />
      <section className="card">
        <h2>Scheduled jobs</h2>
        <Table
          rowKey="name"
          rows={jobs.data}
          columns={[
            { label: 'Job', key: 'label' },
            { label: 'Runs', key: 'every' },
            {
              label: 'Last run',
              render: (j) => (j.last_run ? dateTime(j.last_run.started_at) : 'Never'),
            },
            {
              label: 'Result',
              render: (j) =>
                j.last_run && (
                  <Badge
                    value={j.last_run.status}
                    tone={j.last_run.status === 'ok' ? 'green' : 'red'}
                  />
                ),
            },
            {
              label: '',
              render: (j) => (
                <button
                  disabled={a.busy}
                  onClick={() =>
                    a.run(async () => {
                      await post(`/admin/jobs/${j.name}/run`);
                      jobs.reload();
                      runs.reload();
                    })
                  }
                >
                  Run now
                </button>
              ),
            },
          ]}
        />
      </section>
      <section className="card">
        <h2>Recent runs</h2>
        <Table
          rows={runs.data?.items}
          columns={[
            { label: 'Job', key: 'job' },
            { label: 'Started', render: (r) => dateTime(r.started_at) },
            { label: 'Trigger', key: 'trigger' },
            {
              label: 'Status',
              render: (r) => (
                <Badge
                  value={r.status}
                  tone={r.status === 'ok' ? 'green' : r.status === 'failed' ? 'red' : 'amber'}
                />
              ),
            },
            { label: 'Result', render: (r) => r.error ?? r.result_json },
          ]}
        />
      </section>
    </>
  );
}
