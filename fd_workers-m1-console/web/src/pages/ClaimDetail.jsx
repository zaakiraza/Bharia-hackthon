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
  Modal,
  Field,
} from '../components/ui.jsx';
import { dateTime, label, toPaisa, rupees } from '../lib/format.js';

export default function ClaimDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data: c, error, loading, reload } = useApi(`/claims/${id}`);
  const [decision, setDecision] = useState(null);
  const a = useAction();
  if (loading && !c) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const fin = hasRole(user, 'admin', 'finance');
  const open = ['submitted', 'under_review'].includes(c.status);
  const decide = () =>
    a.run(async () => {
      const amount = decision.approve ? toPaisa(decision.amount) : undefined;
      if (decision.approve && Number.isNaN(amount)) throw new Error('Enter the approved amount');
      await post(`/claims/${id}/decide`, {
        approve: decision.approve,
        amount_approved_paisa: amount,
        note: decision.note || undefined,
      });
      setDecision(null);
      reload();
    });
  return (
    <Page
      title={`Claim ${c.id}`}
      crumbs={[{ to: '/claims', label: 'Claims' }, { label: c.id }]}
      actions={
        <>
          <Badge value={c.status} />
          {hasRole(user, 'admin', 'finance', 'support') && c.status === 'submitted' && (
            <button
              onClick={() =>
                a.run(async () => {
                  await post(`/claims/${id}/review`);
                  reload();
                })
              }
            >
              Start review
            </button>
          )}
          {fin && open && (
            <>
              <button
                className="primary"
                onClick={() =>
                  setDecision({
                    approve: true,
                    amount: rupees(c.amount_claimed_paisa).replace(/,/g, ''),
                    note: '',
                  })
                }
              >
                Approve
              </button>
              <button className="danger" onClick={() => setDecision({ approve: false, note: '' })}>
                Reject
              </button>
            </>
          )}
        </>
      }
    >
      <ErrorBox error={a.error} />
      <KeyValue
        items={[
          ['Merchant', c.merchant_name],
          ['Shipment', <Link to={`/shipments/${c.shipment_id}`}>{c.shipment_id}</Link>],
          ['Shipment status', label(c.shipment_status)],
          ['Type', label(c.kind)],
          ['Claimed', <Money paisa={c.amount_claimed_paisa} />],
          c.amount_approved_paisa && ['Approved', <Money paisa={c.amount_approved_paisa} strong />],
          ['What happened', <span className="msg-body">{c.description}</span>],
          c.evidence_file_id && [
            'Evidence',
            <a href={`/api/files/${c.evidence_file_id}`} target="_blank" rel="noreferrer">
              Open file
            </a>,
          ],
          ['Filed', dateTime(c.created_at)],
          c.decided_at && ['Decided', dateTime(c.decided_at)],
          c.decision_note && ['Decision note', c.decision_note],
          c.settlement_id && [
            'Paid in settlement',
            <Link to={`/settlements/${c.settlement_id}`}>{c.settlement_id}</Link>,
          ],
        ]}
      />
      {decision && (
        <Modal
          title={decision.approve ? 'Approve claim' : 'Reject claim'}
          onClose={() => setDecision(null)}
          footer={
            <button
              className={decision.approve ? 'primary' : 'danger'}
              disabled={a.busy}
              onClick={decide}
            >
              {decision.approve ? 'Approve' : 'Reject'}
            </button>
          }
        >
          <ErrorBox error={a.error} />
          {decision.approve && (
            <Field label="Approved amount (PKR)" hint="Can be lower than the amount claimed">
              <input
                value={decision.amount}
                onChange={(e) => setDecision({ ...decision, amount: e.target.value })}
              />
            </Field>
          )}
          <Field label={decision.approve ? 'Note (optional)' : 'Reason'}>
            <textarea
              rows={3}
              value={decision.note}
              onChange={(e) => setDecision({ ...decision, note: e.target.value })}
            />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
