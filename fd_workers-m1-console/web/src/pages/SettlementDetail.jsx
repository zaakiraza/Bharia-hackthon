import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApi, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post } from '../lib/api.js';
import {
  Page,
  Badge,
  ErrorBox,
  Loading,
  KeyValue,
  Money,
  Table,
  Modal,
  Field,
} from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';

const linkFor = (l) =>
  l.kind === 'cod'
    ? `/shipments/${l.reference}`
    : l.kind === 'claim'
      ? `/claims/${l.reference}`
      : `/invoices/${l.reference}`;

export default function SettlementDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data: s, error, loading, reload } = useApi(`/settlements/${id}`);
  const [ref, setRef] = useState(null);
  const a = useAction();
  if (loading && !s) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  return (
    <Page
      title={`Statement ${s.id}`}
      crumbs={[{ to: '/settlements', label: 'Settlements' }, { label: s.id }]}
      actions={
        <>
          <Badge value={s.status} />
          {hasRole(user, 'admin', 'finance') && s.status === 'draft' && (
            <button className="primary" onClick={() => setRef('')}>
              Mark paid
            </button>
          )}
        </>
      }
    >
      <ErrorBox error={a.error} />
      <KeyValue
        items={[
          ['Merchant', s.merchant_name],
          ['Week of', s.week_start],
          ['COD collected', <Money paisa={s.cod_paisa} />],
          ['Approved claims', <Money paisa={s.claims_paisa} />],
          ['Netted against invoices', <Money paisa={-s.netted_paisa} />],
          ['To pay', <Money paisa={s.total_paisa} strong />],
          s.bank_reference && ['Bank reference', s.bank_reference],
          s.paid_at && ['Paid', dateTime(s.paid_at)],
        ]}
      />
      <section className="card">
        <h2>Lines ({s.lines.length})</h2>
        <Table
          rows={s.lines}
          columns={[
            { label: 'Type', render: (l) => label(l.kind) },
            { label: 'Item', render: (l) => <Link to={linkFor(l)}>{l.description}</Link> },
            { label: 'Amount', num: true, render: (l) => <Money paisa={l.amount_paisa} /> },
          ]}
        />
      </section>
      {ref !== null && (
        <Modal
          title="Mark statement paid"
          onClose={() => setRef(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy || ref.length < 4}
              onClick={() =>
                a.run(async () => {
                  await post(`/settlements/${id}/paid`, { bank_reference: ref });
                  setRef(null);
                  reload();
                })
              }
            >
              Save
            </button>
          }
        >
          <Field label="Bank transfer reference">
            <input value={ref} onChange={(e) => setRef(e.target.value)} />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
