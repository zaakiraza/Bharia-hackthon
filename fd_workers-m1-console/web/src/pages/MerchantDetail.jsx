import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, put, qs } from '../lib/api.js';
import {
  Page,
  Tabs,
  KeyValue,
  Badge,
  ErrorBox,
  Loading,
  Table,
  Money,
  Field,
  Select,
  Modal,
} from '../components/ui.jsx';
import { label, kg, rupees, toPaisa, todayPkt, dateTime } from '../lib/format.js';
import ApiKeys from '../components/ApiKeys.jsx';
import WebhookList from '../components/WebhookList.jsx';
import EmailPrefs from '../components/EmailPrefs.jsx';

function RateCard({ merchantId, canEdit }) {
  const card = useApi(`/rate-cards/merchant/${merchantId}`);
  const [vid, setVid] = useState(null);
  const version = useApi(
    (vid ?? card.data?.versions[0]?.id)
      ? `/rate-cards/versions/${vid ?? card.data.versions[0].id}`
      : null,
  );
  const [draft, setDraft] = useState(null);
  const a = useAction();
  if (!card.data) return <ErrorBox error={card.error} />;
  const v = version.data;
  const zones = v ? [...new Set(v.bands.map((b) => b.zone))] : [];
  const weights = v ? [...new Set(v.bands.map((b) => b.max_weight_g))].sort((x, y) => x - y) : [];
  const startDraft = () =>
    setDraft({
      effective_from: todayPkt(),
      fuel: String(v.fuel_bp / 100),
      bands: v.bands.map((b) => ({ ...b, price: rupees(b.price_paisa).replace(/,/g, '') })),
    });
  const saveDraft = () =>
    a.run(async () => {
      await post(`/rate-cards/merchant/${merchantId}/versions`, {
        effective_from: draft.effective_from,
        fuel_bp: Math.round(Number(draft.fuel) * 100),
        cod_bp: v.cod_bp,
        cod_min_paisa: v.cod_min_paisa,
        fragile_paisa: v.fragile_paisa,
        same_day_paisa: v.same_day_paisa,
        bands: draft.bands.map((b) => ({
          zone: b.zone,
          max_weight_g: b.max_weight_g,
          price_paisa: toPaisa(b.price),
        })),
      });
      setDraft(null);
      setVid(null);
      card.reload();
    });
  return (
    <section className="card">
      <div className="row">
        <h2>{card.data.name}</h2>
        <Select
          value={String(vid ?? card.data.versions[0]?.id ?? '')}
          onChange={(x) => setVid(Number(x))}
          options={card.data.versions.map((x) => ({
            value: String(x.id),
            label: `Version ${x.version} from ${x.effective_from}`,
          }))}
        />
        {canEdit && v && <button onClick={startDraft}>New version</button>}
      </div>
      <p className="muted small">
        A new version applies to shipments booked on or after its start date. Older shipments keep
        their price.
      </p>
      {v && (
        <>
          <KeyValue
            items={[
              ['Fuel surcharge', `${v.fuel_bp / 100}%`],
              ['COD handling', `${v.cod_bp / 100}% (min ${rupees(v.cod_min_paisa)})`],
              ['Fragile', rupees(v.fragile_paisa)],
              ['Same-day express', rupees(v.same_day_paisa)],
            ]}
          />
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Up to</th>
                  {zones.map((z) => (
                    <th key={z} className="n">
                      {label(z)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weights.map((w) => (
                  <tr key={w}>
                    <td>{kg(w)}</td>
                    {zones.map((z) => (
                      <td key={z} className="n">
                        {rupees(
                          v.bands.find((b) => b.zone === z && b.max_weight_g === w)?.price_paisa ??
                            0,
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {draft && (
        <Modal
          title="New rate card version"
          onClose={() => setDraft(null)}
          footer={
            <button className="primary" disabled={a.busy} onClick={saveDraft}>
              Save version
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="Effective from" hint="Today or later">
            <input
              type="date"
              value={draft.effective_from}
              onChange={(e) => setDraft({ ...draft, effective_from: e.target.value })}
            />
          </Field>
          <Field label="Fuel surcharge %">
            <input
              value={draft.fuel}
              onChange={(e) => setDraft({ ...draft, fuel: e.target.value })}
            />
          </Field>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Zone</th>
                  <th>Up to</th>
                  <th>Price (PKR)</th>
                </tr>
              </thead>
              <tbody>
                {draft.bands.map((b, i) => (
                  <tr key={i}>
                    <td>{label(b.zone)}</td>
                    <td>{kg(b.max_weight_g)}</td>
                    <td>
                      <input
                        value={b.price}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            bands: draft.bands.map((x, j) =>
                              j === i ? { ...x, price: e.target.value } : x,
                            ),
                          })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </section>
  );
}

function Contract({ merchantId, contract, canEdit, onSaved }) {
  const [f, setF] = useState(null);
  const a = useAction();
  const history = useApi(canEdit ? `/merchants/${merchantId}/contract` : null);
  return (
    <section className="card">
      <h2>Contract</h2>
      {contract ? (
        <KeyValue
          items={[
            ['Payment terms', `${contract.terms_days} days`],
            ['Discount', `${contract.discount_bp / 100}%`],
            [
              'Credit limit',
              contract.credit_limit_paisa ? <Money paisa={contract.credit_limit_paisa} /> : 'None',
            ],
            ['Net settlement', contract.net_settlement ? 'Yes' : 'No'],
            ['Customer returns', contract.customer_returns ? 'Allowed' : 'Ask each time'],
            ['Since', contract.starts_on],
          ]}
        />
      ) : (
        <p>No active contract.</p>
      )}
      {canEdit && (
        <button
          onClick={() =>
            setF({
              terms_days: String(contract?.terms_days ?? 15),
              discount: String((contract?.discount_bp ?? 0) / 100),
              credit: rupees(contract?.credit_limit_paisa ?? 0).replace(/,/g, ''),
              net: !!contract?.net_settlement,
              returns: !!contract?.customer_returns,
              starts_on: todayPkt(),
            })
          }
        >
          Change contract
        </button>
      )}
      {history.data?.length > 1 && (
        <Table
          rows={history.data}
          columns={[
            { label: 'From', key: 'starts_on' },
            { label: 'To', key: 'ends_on' },
            { label: 'Terms', key: 'terms_days' },
            { label: 'Discount', render: (c) => `${c.discount_bp / 100}%` },
            { label: 'Status', render: (c) => <Badge value={c.status} /> },
          ]}
        />
      )}
      {f && (
        <Modal
          title="Change contract"
          onClose={() => setF(null)}
          footer={
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await put(`/merchants/${merchantId}/contract`, {
                    terms_days: Number(f.terms_days),
                    discount_bp: Math.round(Number(f.discount) * 100),
                    credit_limit_paisa: toPaisa(f.credit || '0'),
                    net_settlement: f.net,
                    customer_returns: f.returns,
                    starts_on: f.starts_on,
                  });
                  setF(null);
                  onSaved();
                  history.reload();
                })
              }
            >
              Save
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <Field label="Starts on">
            <input
              type="date"
              value={f.starts_on}
              onChange={(e) => setF({ ...f, starts_on: e.target.value })}
            />
          </Field>
          <Field label="Payment terms">
            <Select
              value={f.terms_days}
              onChange={(terms_days) => setF({ ...f, terms_days })}
              options={[
                { value: '7', label: '7 days' },
                { value: '15', label: '15 days' },
                { value: '30', label: '30 days' },
              ]}
            />
          </Field>
          <Field label="Discount %">
            <input value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} />
          </Field>
          <Field label="Credit limit (PKR)">
            <input value={f.credit} onChange={(e) => setF({ ...f, credit: e.target.value })} />
          </Field>
          <label className="inline">
            <input
              type="checkbox"
              checked={f.net}
              onChange={(e) => setF({ ...f, net: e.target.checked })}
            />{' '}
            Net COD against invoices
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={f.returns}
              onChange={(e) => setF({ ...f, returns: e.target.checked })}
            />{' '}
            Accept customer returns automatically
          </label>
        </Modal>
      )}
    </section>
  );
}

export default function MerchantDetail() {
  const { id, tab = 'overview' } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const { data: m, error, loading, reload } = useApi(`/merchants/${id}`);
  const invoices = useApi(
    tab === 'invoices' ? `/invoices${qs({ merchant_id: id, per_page: 50 })}` : null,
  );
  if (loading && !m) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const fin = hasRole(user, 'admin', 'finance');
  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'rates', label: 'Rate card' },
    fin && { id: 'invoices', label: 'Invoices' },
    hasRole(user, 'admin') && { id: 'api', label: 'API keys' },
    hasRole(user, 'admin') && { id: 'webhooks', label: 'Webhooks' },
    hasRole(user, 'admin') && { id: 'emails', label: 'Emails' },
  ].filter(Boolean);
  return (
    <Page
      title={m.name}
      crumbs={[{ to: '/merchants', label: 'Merchants' }, { label: m.name }]}
      actions={
        <>
          <Badge value={m.status} />
          {m.over_credit_limit && <Badge value="over_credit_limit" tone="amber" />}
        </>
      }
    >
      <Tabs
        tabs={tabs}
        active={tab}
        onChange={(t) =>
          nav(`/merchants/${id}${t === 'overview' ? '' : `/${t}`}`, { replace: true })
        }
      />
      {tab === 'overview' && (
        <div className="grid2">
          <section className="card">
            <h2>Details</h2>
            <KeyValue
              items={[
                ['Code', m.code],
                ['Legal name', m.legal_name],
                ['NTN', m.ntn],
                ['Email', m.email],
                ['Phone', m.phone],
                ['Address', m.address],
                ['Zone', label(m.zone)],
                [
                  'Shipments',
                  <Link to={`/shipments?merchant_id=${m.id}`}>{m.stats.shipments}</Link>,
                ],
                ['Delivered', m.stats.delivered],
                ['Returned', m.stats.returned],
                fin && ['Open balance', <Money paisa={m.balance_paisa} />],
              ]}
            />
            {m.contacts.length > 0 && (
              <>
                <h3>Contacts</h3>
                <Table
                  rows={m.contacts}
                  columns={[
                    { label: 'Name', key: 'name' },
                    { label: 'Role', key: 'role' },
                    { label: 'Email', key: 'email' },
                    { label: 'Phone', key: 'phone' },
                  ]}
                />
              </>
            )}
          </section>
          <Contract merchantId={m.id} contract={m.contract} canEdit={fin} onSaved={reload} />
        </div>
      )}
      {tab === 'rates' && <RateCard merchantId={m.id} canEdit={fin} />}
      {tab === 'invoices' && invoices.data && (
        <Table
          rows={invoices.data.items}
          onRow={(i) => nav(`/invoices/${i.id}`)}
          columns={[
            { label: 'Invoice', key: 'number' },
            { label: 'Period', render: (i) => `${i.period_start} to ${i.period_end}` },
            { label: 'Due', key: 'due_date' },
            { label: 'Total', num: true, render: (i) => <Money paisa={i.total_paisa} /> },
            {
              label: 'Status',
              render: (i) => (
                <Badge
                  value={i.overdue ? 'overdue' : i.status}
                  tone={i.overdue ? 'red' : undefined}
                />
              ),
            },
          ]}
        />
      )}
      {tab === 'api' && <ApiKeys merchantId={m.id} />}
      {tab === 'webhooks' && <WebhookList merchantId={m.id} />}
      {tab === 'emails' && <EmailPrefs merchantId={m.id} />}
    </Page>
  );
}
