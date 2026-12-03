import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { post, qs } from '../lib/api.js';
import {
  Page,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Pager,
  Select,
  Modal,
  Field,
  KeyValue,
} from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';

function Detail({ id, onClose, onChanged }) {
  const app = useApi(`/applications/${id}`);
  const [mode, setMode] = useState(null);
  const [text, setText] = useState('');
  const a = useAction();
  const d = app.data;
  const act = (path, body) =>
    a.run(async () => {
      await post(`/applications/${id}/${path}`, body);
      setMode(null);
      setText('');
      app.reload();
      onChanged();
    });
  return (
    <Modal
      title={d ? d.business_name : 'Application'}
      onClose={onClose}
      footer={
        d && (
          <>
            {d.status === 'submitted' && (
              <button onClick={() => act('review')}>Start review</button>
            )}
            {d.status === 'in_review' && (
              <>
                <button onClick={() => setMode('more-info')}>Ask for more</button>
                <button className="danger" onClick={() => setMode('reject')}>
                  Reject
                </button>
                <button className="primary" onClick={() => setMode('approve')}>
                  Approve
                </button>
              </>
            )}
          </>
        )
      }
    >
      <ErrorBox error={app.error || a.error} />
      {!d ? (
        <Loading />
      ) : (
        <>
          <KeyValue
            items={[
              ['Status', <Badge value={d.status} />],
              ['Contact', `${d.contact_name}, ${d.email}, ${d.phone}`],
              ['NTN', d.ntn],
              ['Owner CNIC', d.owner_cnic],
              ['Address', `${d.address}, ${d.postcode}`],
              ['Parcels a month', d.expected_monthly_parcels],
              ['Submitted', dateTime(d.created_at)],
              d.note && ['Note', d.note],
            ]}
          />
          <h3>Documents</h3>
          <Table
            rows={d.documents}
            empty="No documents yet."
            columns={[
              { label: 'Kind', render: (x) => label(x.kind) },
              {
                label: 'File',
                render: (x) => (
                  <a href={`/api/files/${x.file_id}`} target="_blank" rel="noreferrer">
                    {x.original_name ?? x.file_id}
                  </a>
                ),
              },
            ]}
          />
          {mode && (
            <div className="form card">
              <Field
                label={
                  mode === 'approve'
                    ? 'Merchant code (capitals and digits)'
                    : mode === 'reject'
                      ? 'Reason'
                      : 'What is missing'
                }
              >
                <input
                  value={text}
                  onChange={(e) =>
                    setText(mode === 'approve' ? e.target.value.toUpperCase() : e.target.value)
                  }
                />
              </Field>
              <button
                className="primary"
                disabled={!text || a.busy}
                onClick={() => act(mode, mode === 'approve' ? { code: text } : { note: text })}
              >
                Confirm
              </button>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

export default function Applications() {
  const { id } = useParams();
  const nav = useNavigate();
  const [f, setF] = useQueryState({ status: '', page: '1' });
  const list = useApi(`/applications${qs(f)}`);
  return (
    <Page title="Merchant applications">
      <div className="filters">
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['submitted', 'in_review', 'more_info', 'approved', 'rejected', 'expired']}
          placeholder="Any status"
        />
      </div>
      <ErrorBox error={list.error} />
      {list.loading && !list.data ? (
        <Loading />
      ) : (
        list.data && (
          <>
            <Table
              rows={list.data.items}
              onRow={(x) => nav(`/applications/${x.id}`)}
              columns={[
                { label: 'Application', key: 'id' },
                { label: 'Business', key: 'business_name' },
                { label: 'Contact', key: 'contact_name' },
                { label: 'Parcels a month', key: 'expected_monthly_parcels', num: true },
                { label: 'Submitted', render: (x) => dateTime(x.created_at) },
                { label: 'Status', render: (x) => <Badge value={x.status} /> },
              ]}
            />
            <Pager
              page={list.data.page}
              per={list.data.per_page}
              total={list.data.total}
              onPage={(page) => setF({ page })}
            />
          </>
        )
      )}
      {id && <Detail id={id} onClose={() => nav('/applications')} onChanged={list.reload} />}
    </Page>
  );
}
