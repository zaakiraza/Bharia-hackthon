import { useApi } from '../lib/hooks.js';
import { Table, ErrorBox, Loading, Stat } from '../components/ui.jsx';

export default function Health() {
  const { data, error, loading, reload } = useApi('/admin/health');
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  return (
    <>
      <div className="stats">
        <Stat label="Database" value={`${(data.database_bytes / 1048576).toFixed(1)} MB`} />
        <Stat label="Up for" value={`${Math.round(data.uptime_s / 60)} min`} />
        <Stat label="Messages waiting" value={data.outbox.pending ?? 0} />
        <Stat
          label="Messages failed"
          value={data.outbox.failed ?? 0}
          tone={data.outbox.failed ? 'red' : ''}
        />
        <Stat label="Webhooks waiting" value={data.webhooks.pending ?? 0} />
        <Stat
          label="Cache hit rate"
          value={`${data.cache.hits + data.cache.misses ? Math.round((data.cache.hits * 100) / (data.cache.hits + data.cache.misses)) : 0}%`}
        />
      </div>
      {data.job_failures_24h.length > 0 && (
        <section className="card">
          <h2>Job failures in the last 24 hours</h2>
          <Table
            rowKey="job"
            rows={data.job_failures_24h}
            columns={[
              { label: 'Job', key: 'job' },
              { label: 'Failures', key: 'n', num: true },
            ]}
          />
        </section>
      )}
      <section className="card">
        <div className="row">
          <h2>Tables</h2>
          <button onClick={reload}>Refresh</button>
        </div>
        <Table
          rowKey="table"
          rows={data.tables}
          columns={[
            { label: 'Table', key: 'table' },
            { label: 'Rows', num: true, render: (t) => t.rows.toLocaleString() },
          ]}
        />
      </section>
    </>
  );
}
