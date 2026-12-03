import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { api, post, qs } from '../lib/api.js';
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
  Money,
} from '../components/ui.jsx';
import { dateTime, label, toPaisa, rupees } from '../lib/format.js';

function NewClaim({ shipmentId, onClose, onDone }) {
  const [f, setF] = useState({
    shipment_id: shipmentId ?? '',
    kind: 'damage',
    description: '',
    amount: '',
  });
  const [check, setCheck] = useState(null);
  const [file, setFile] = useState(null);
  const a = useAction();
  useEffect(() => {
    if (!/^SHP-\d{6}$/.test(f.shipment_id)) {
      setCheck(null);
      return;
    }
    api(`/claims/check/${f.shipment_id}`)
      .then(setCheck)
      .catch(() => setCheck(null));
  }, [f.shipment_id]);
  const problem = check?.[f.kind];
  const submit = () =>
    a.run(async () => {
      const amount = toPaisa(f.amount);
      if (Number.isNaN(amount)) throw new Error('Enter an amount like 2500 or 2500.50');
      let evidence;
      if (file) {
        const r = await api('/files', {
          method: 'POST',
          body: file,
          headers: { 'Content-Type': file.type, 'X-File-Name': file.name },
        });
        evidence = r.id;
      }
      const c = await post('/claims', {
        shipment_id: f.shipment_id,
        kind: f.kind,
        description: f.description,
        amount_claimed_paisa: amount,
        evidence_file_id: evidence,
      });
      onDone(c);
    });
  return (
    <Modal
      title="New claim"
      onClose={onClose}
      footer={
        <button className="primary" disabled={a.busy || !!problem || !check} onClick={submit}>
          Submit claim
        </button>
      }
    >
      <ErrorBox error={a.error} />
      <Field label="Shipment">
        <input
          value={f.shipment_id}
          onChange={(e) => setF({ ...f, shipment_id: e.target.value.toUpperCase() })}
          placeholder="SHP-000123"
        />
      </Field>
      <Field label="Type" error={problem}>
        <Select
          value={f.kind}
          onChange={(kind) => setF({ ...f, kind })}
          options={[
            { value: 'damage', label: 'Arrived damaged (within 7 days of delivery)' },
            { value: 'loss', label: 'Lost (14 days past the promised day)' },
          ]}
        />
      </Field>
      {check?.existing && (
        <div className="error">This shipment already has claim {check.existing.id}.</div>
      )}
      <Field
        label="Amount (PKR)"
        hint={
          check ? `At most ${rupees(check.max_claim_paisa)} (declared value, capped at 25,000)` : ''
        }
      >
        <input value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
      </Field>
      <Field label="What happened">
        <textarea
          rows={4}
          value={f.description}
          onChange={(e) => setF({ ...f, description: e.target.value })}
        />
      </Field>
      <Field label="Photo or document (optional)">
        <input
          type="file"
          accept="image/*,application/pdf"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </Field>
    </Modal>
  );
}

export default function Claims() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [f, setF] = useQueryState({ status: '', kind: '', page: '1' });
  const { data, error, loading, reload } = useApi(`/claims${qs(f)}`);
  const [creating, setCreating] = useState(!!params.get('shipment_id'));
  const fin = hasRole(user, 'admin', 'finance');
  return (
    <Page
      title="Claims"
      actions={
        hasRole(user, 'admin', 'support', 'merchant', 'merchant_admin') && (
          <button className="primary" onClick={() => setCreating(true)}>
            New claim
          </button>
        )
      }
    >
      <div className="filters">
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['submitted', 'under_review', 'approved', 'rejected', 'settled']}
          placeholder="Any status"
        />
        <Select
          value={f.kind}
          onChange={(kind) => setF({ kind })}
          options={['damage', 'loss']}
          placeholder="Any type"
        />
      </div>
      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              onRow={(c) => nav(`/claims/${c.id}`)}
              columns={[
                { label: 'Claim', render: (c) => <Link to={`/claims/${c.id}`}>{c.id}</Link> },
                { label: 'Shipment', key: 'shipment_id' },
                fin && { label: 'Merchant', key: 'merchant_name' },
                { label: 'Type', render: (c) => label(c.kind) },
                {
                  label: 'Claimed',
                  num: true,
                  render: (c) => <Money paisa={c.amount_claimed_paisa} />,
                },
                {
                  label: 'Approved',
                  num: true,
                  render: (c) =>
                    c.amount_approved_paisa ? <Money paisa={c.amount_approved_paisa} /> : '',
                },
                { label: 'Filed', render: (c) => dateTime(c.created_at) },
                { label: 'Status', render: (c) => <Badge value={c.status} /> },
              ].filter(Boolean)}
            />
            <Pager
              page={data.page}
              per={data.per_page}
              total={data.total}
              onPage={(page) => setF({ page })}
            />
          </>
        )
      )}
      {creating && (
        <NewClaim
          shipmentId={params.get('shipment_id')}
          onClose={() => setCreating(false)}
          onDone={(c) => {
            setCreating(false);
            reload();
            nav(`/claims/${c.id}`);
          }}
        />
      )}
    </Page>
  );
}
