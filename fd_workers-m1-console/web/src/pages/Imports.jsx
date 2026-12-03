import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { api, qs, download } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { Page, Table, ErrorBox, Badge, Field, Select, Pager } from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';

function Report({ job }) {
  return (
    <section className="card">
      <h2>
        {job.dry_run ? 'Check result' : 'Import result'}: {job.ok} of {job.total} rows{' '}
        {job.dry_run ? 'are valid' : 'booked'}
      </h2>
      <Table
        rowKey="line"
        rows={job.report}
        columns={[
          { label: 'Line', key: 'line' },
          {
            label: 'Result',
            render: (r) => (
              <Badge
                value={r.ok ? (r.duplicate ? 'duplicate' : 'ok') : 'failed'}
                tone={r.ok ? (r.duplicate ? 'amber' : 'green') : 'red'}
              />
            ),
          },
          {
            label: 'Shipment',
            render: (r) =>
              r.shipment_id && <Link to={`/shipments/${r.shipment_id}`}>{r.shipment_id}</Link>,
          },
          {
            label: 'Problems',
            render: (r) =>
              r.errors &&
              Object.entries(r.errors)
                .map(([k, v]) => `${label(k)} ${v}`)
                .join('; '),
          },
        ]}
      />
    </section>
  );
}

export default function Imports() {
  const { id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const staff = hasRole(user, 'admin', 'dispatcher');
  const merchants = useApi(staff ? '/merchants?per_page=100' : null);
  const [page, setPage] = useState(1);
  const list = useApi(`/imports${qs({ page })}`);
  const job = useApi(id ? `/imports/${id}` : null);
  const [file, setFile] = useState(null);
  const [merchant, setMerchant] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const send = async (dry) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const text = await file.text();
      const r = await api(
        `/imports${qs({ dry_run: dry ? 1 : undefined, merchant_id: staff ? merchant : undefined })}`,
        {
          method: 'POST',
          body: text,
          headers: { 'Content-Type': 'text/csv', 'X-File-Name': file.name },
        },
      );
      setResult(r);
      if (!dry) {
        list.reload();
        nav(`/imports/${r.id}`, { replace: true });
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page
      title="Bulk import"
      crumbs={[{ to: '/shipments', label: 'Shipments' }, { label: 'Bulk import' }]}
      actions={
        <button onClick={() => download('/imports/template.csv', 'lastmile-import-template.csv')}>
          Download template
        </button>
      }
    >
      <div className="card form">
        <p>
          Upload a CSV with one shipment per row (up to 2,000 rows). Check it first: nothing is
          booked until you press Import.
        </p>
        {staff && (
          <Field label="Merchant">
            <Select
              value={merchant}
              onChange={setMerchant}
              placeholder="Choose…"
              options={(merchants.data?.items ?? []).map((m) => ({ value: m.id, label: m.name }))}
            />
          </Field>
        )}
        <Field label="CSV file">
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
        <div className="row">
          <button disabled={!file || busy || (staff && !merchant)} onClick={() => send(true)}>
            Check file
          </button>
          <button
            className="primary"
            disabled={!file || busy || (staff && !merchant)}
            onClick={() => send(false)}
          >
            Import
          </button>
        </div>
      </div>
      <ErrorBox error={error} />
      {result && result.dry_run && <Report job={result} />}
      {id && job.data && <Report job={job.data} />}
      <section className="card">
        <h2>Earlier imports</h2>
        {list.data && (
          <>
            <Table
              rows={list.data.items}
              onRow={(j) => nav(`/imports/${j.id}`)}
              columns={[
                { label: 'Import', key: 'id' },
                { label: 'File', key: 'filename' },
                { label: 'When', render: (j) => dateTime(j.created_at) },
                { label: 'Rows', key: 'total', num: true },
                { label: 'Booked', key: 'ok', num: true },
                { label: 'Failed', key: 'failed', num: true },
                { label: 'Type', render: (j) => (j.dry_run ? 'Check' : 'Import') },
              ]}
            />
            <Pager
              page={list.data.page}
              per={list.data.per_page}
              total={list.data.total}
              onPage={setPage}
            />
          </>
        )}
      </section>
    </Page>
  );
}
