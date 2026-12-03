import { Link } from 'react-router-dom';
import { useApi, useQueryState, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, qs } from '../lib/api.js';
import { Page, Table, Badge, ErrorBox, Loading, Pager, Select } from '../components/ui.jsx';
import { ZONES, dateTime, label } from '../lib/format.js';

export default function Returns() {
  const { user } = useAuth();
  const [f, setF] = useQueryState({ status: 'open', zone: '', page: '1' });
  const { data, error, loading, reload } = useApi(`/returns${qs(f)}`);
  const a = useAction();
  const ops = hasRole(user, 'admin', 'dispatcher');
  return (
    <Page
      title="Returns"
      actions={
        <>
          <Select
            value={f.status}
            onChange={(status) => setF({ status })}
            options={['open', 'received']}
            placeholder="All"
          />
          <Select
            value={f.zone}
            onChange={(zone) => setF({ zone })}
            options={ZONES}
            placeholder="All zones"
          />
        </>
      }
    >
      <ErrorBox error={error || a.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <Table
              rows={data.items}
              empty="No returns."
              columns={[
                { label: 'Return', key: 'id' },
                {
                  label: 'Shipment',
                  render: (r) => <Link to={`/shipments/${r.shipment_id}`}>{r.shipment_id}</Link>,
                },
                { label: 'Merchant', key: 'merchant_id' },
                { label: 'Recipient', key: 'recipient_name' },
                { label: 'Zone', render: (r) => label(r.zone) },
                { label: 'Attempts', key: 'attempts', num: true },
                { label: 'Reason', key: 'reason' },
                { label: 'Started', render: (r) => dateTime(r.created_at) },
                { label: 'Status', render: (r) => <Badge value={r.status} /> },
                ops && {
                  label: '',
                  render: (r) =>
                    r.status === 'open' && (
                      <button
                        disabled={a.busy}
                        onClick={() =>
                          a.run(async () => {
                            await post(`/returns/${r.id}/receive`);
                            reload();
                          })
                        }
                      >
                        Received by merchant
                      </button>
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
