import { Link } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, qs } from '../lib/api.js';
import { Page, Table, Badge, ErrorBox, Loading, Pager, Select } from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';

export default function ReturnRequests() {
  const { user } = useAuth();
  const [f, setF] = useQueryState({ status: 'requested', page: '1' });
  const { data, error, loading, reload } = useApi(`/return-requests${qs(f)}`);
  const a = useAction();
  const decide = (id, approve) =>
    a.run(async () => {
      await post(`/return-requests/${id}/decide`, { approve });
      reload();
    });
  return (
    <Page title="Customer returns">
      <p className="muted">
        Recipients can ask to return a parcel within 7 days of delivery. Approving books a pickup
        from the customer back to you. Requests not answered in 3 working days are decided by your
        contract.
      </p>
      <div className="filters">
        <Select
          value={f.status}
          onChange={(status) => setF({ status })}
          options={['requested', 'approved', 'rejected']}
          placeholder="All"
        />
      </div>
      <ErrorBox error={error || a.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              empty="No return requests."
              columns={[
                { label: 'Request', key: 'id' },
                {
                  label: 'Shipment',
                  render: (r) => <Link to={`/shipments/${r.shipment_id}`}>{r.shipment_id}</Link>,
                },
                hasRole(user, 'admin', 'support') && { label: 'Merchant', key: 'merchant_name' },
                { label: 'Customer', key: 'recipient_name' },
                { label: 'Reason', render: (r) => label(r.reason) },
                { label: 'Comment', key: 'comment' },
                { label: 'Asked', render: (r) => dateTime(r.created_at) },
                {
                  label: 'Status',
                  render: (r) => (
                    <>
                      <Badge value={r.status} />
                      {r.auto_decided ? <Badge value="automatic" tone="grey" /> : null}
                    </>
                  ),
                },
                {
                  label: '',
                  render: (r) =>
                    r.status === 'requested' ? (
                      <span className="row">
                        <button
                          className="primary"
                          disabled={a.busy}
                          onClick={() => decide(r.id, true)}
                        >
                          Approve
                        </button>
                        <button
                          className="danger"
                          disabled={a.busy}
                          onClick={() => decide(r.id, false)}
                        >
                          Reject
                        </button>
                      </span>
                    ) : (
                      r.reverse_shipment_id && (
                        <Link to={`/shipments/${r.reverse_shipment_id}`}>
                          Return pickup {r.reverse_shipment_id}
                        </Link>
                      )
                    ),
                },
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
    </Page>
  );
}
