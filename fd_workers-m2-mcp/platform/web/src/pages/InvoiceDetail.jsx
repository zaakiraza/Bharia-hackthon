import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApi, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, openHtml } from '../lib/api.js';
import {
  Page,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Money,
  KeyValue,
  Modal,
  Field,
  Select,
} from '../components/ui.jsx';
import { dateTime, toPaisa, todayPkt, label } from '../lib/format.js';

export default function InvoiceDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data: inv, error, loading, reload } = useApi(`/invoices/${id}`);
  const [modal, setModal] = useState(null);
  const [f, setF] = useState({});
  const a = useAction();
  if (loading && !inv) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const fin = hasRole(user, 'admin', 'finance');
  const submit = () =>
    a.run(async () => {
      const amount = toPaisa(f.amount);
      if (Number.isNaN(amount)) throw new Error('Enter an amount like 1500.50');
      if (modal === 'credit')
        await post(`/invoices/${id}/credit-notes`, { amount_paisa: amount, reason: f.reason });
      else
        await post(`/invoices/${id}/payments`, {
          amount_paisa: amount,
          method: f.method,
          paid_on: f.paid_on,
          reference: f.reference || undefined,
        });
      setModal(null);
      reload();
    });
  return (
    <Page
      title={`Invoice ${inv.number}`}
      crumbs={[{ to: '/invoices', label: 'Invoices' }, { label: inv.number }]}
      actions={
        <>
          {inv.disputed && <Badge value="disputed" tone="amber" />}
          {inv.overdue ? (
            <Badge value={`overdue ${inv.days_overdue} days`} tone="red" />
          ) : (
            <Badge value={inv.status} />
          )}
          <button onClick={() => openHtml(`/invoices/${id}/print`)}>Print</button>
          {fin && inv.status === 'issued' && (
            <>
              <button
                onClick={() => {
                  setF({ amount: '', reason: '' });
                  setModal('credit');
                }}
              >
                Credit note
              </button>
              <button
                className="primary"
                onClick={() => {
                  setF({ amount: '', method: 'bank', paid_on: todayPkt(), reference: '' });
                  setModal('pay');
                }}
              >
                Record payment
              </button>
            </>
          )}
        </>
      }
    >
      <div className="grid2">
        <KeyValue
          items={[
            [
              'Merchant',
              fin ? (
                <Link to={`/merchants/${inv.merchant_id}`}>{inv.merchant_name}</Link>
              ) : (
                inv.merchant_name
              ),
            ],
            ['Week', `${inv.period_start} to ${inv.period_end}`],
            ['Issued', inv.issue_date],
            ['Due', inv.due_date],
          ]}
        />
        <KeyValue
          items={[
            ['Subtotal', <Money paisa={inv.subtotal_paisa} />],
            ['Sales tax', <Money paisa={inv.tax_paisa} />],
            ['Total', <Money paisa={inv.total_paisa} strong />],
            ['Credited', <Money paisa={inv.credited_paisa} />],
            ['Paid', <Money paisa={inv.paid_paisa} />],
            ['Balance', <Money paisa={inv.balance_paisa} strong />],
          ]}
        />
      </div>
      <section className="card">
        <h2>Lines ({inv.lines.length})</h2>
        <Table
          rows={inv.lines}
          columns={[
            {
              label: 'Item',
              render: (l) =>
                l.shipment_id ? (
                  <Link to={`/shipments/${l.shipment_id}/billing`}>{l.description}</Link>
                ) : (
                  l.description
                ),
            },
            { label: 'Type', render: (l) => label(l.kind) },
            { label: 'Amount', num: true, render: (l) => <Money paisa={l.amount_paisa} /> },
            { label: 'Tax', num: true, render: (l) => <Money paisa={l.tax_paisa} /> },
            { label: 'Total', num: true, render: (l) => <Money paisa={l.total_paisa} /> },
            hasRole(user, 'merchant', 'merchant_admin') &&
              inv.status === 'issued' && {
                label: '',
                render: (l) => (
                  <button
                    className="link"
                    onClick={() => {
                      const reason = window.prompt(
                        'What is wrong with this line? (at least 10 characters)',
                      );
                      if (reason)
                        a.run(async () => {
                          await post('/disputes', { line_id: l.id, reason });
                          reload();
                        });
                    }}
                  >
                    Dispute
                  </button>
                ),
              },
          ].filter(Boolean)}
        />
      </section>
      {(inv.credit_notes.length > 0 || inv.payments.length > 0) && (
        <div className="grid2">
          <section className="card">
            <h2>Credit notes</h2>
            <Table
              rows={inv.credit_notes}
              columns={[
                { label: 'Number', key: 'number' },
                { label: 'Reason', key: 'reason' },
                { label: 'When', render: (c) => dateTime(c.created_at) },
                { label: 'Amount', num: true, render: (c) => <Money paisa={c.amount_paisa} /> },
              ]}
            />
          </section>
          <section className="card">
            <h2>Payments</h2>
            <Table
              rows={inv.payments}
              columns={[
                { label: 'Paid on', key: 'paid_on' },
                { label: 'Method', render: (p) => label(p.method) },
                { label: 'Reference', key: 'reference' },
                { label: 'Amount', num: true, render: (p) => <Money paisa={p.amount_paisa} /> },
              ]}
            />
          </section>
        </div>
      )}
      {modal && (
        <Modal
          title={modal === 'credit' ? 'Issue credit note' : 'Record payment'}
          onClose={() => setModal(null)}
          footer={
            <button className="primary" disabled={a.busy} onClick={submit}>
              Save
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="Amount (PKR)">
            <input value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          </Field>
          {modal === 'credit' ? (
            <Field label="Reason">
              <input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
            </Field>
          ) : (
            <>
              <Field label="Method">
                <Select
                  value={f.method}
                  onChange={(method) => setF({ ...f, method })}
                  options={['bank', 'cheque', 'cod_netting', 'cash']}
                />
              </Field>
              <Field label="Paid on">
                <input
                  type="date"
                  value={f.paid_on}
                  onChange={(e) => setF({ ...f, paid_on: e.target.value })}
                />
              </Field>
              <Field label="Reference">
                <input
                  value={f.reference}
                  onChange={(e) => setF({ ...f, reference: e.target.value })}
                />
              </Field>
            </>
          )}
        </Modal>
      )}
    </Page>
  );
}
