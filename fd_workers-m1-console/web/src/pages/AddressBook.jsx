import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useAction } from '../lib/hooks.js';
import { useAuth, hasRole } from '../lib/auth.jsx';
import { post, del, qs } from '../lib/api.js';
import { Page, Table, ErrorBox, Loading, Modal, Field, Select } from '../components/ui.jsx';

const EMPTY = { label: '', name: '', phone: '', line1: '', line2: '', postcode: '' };

export default function AddressBook() {
  const { user } = useAuth();
  const staff = hasRole(user, 'admin', 'dispatcher');
  const merchants = useApi(staff ? '/merchants?per_page=100' : null);
  const [merchant, setMerchant] = useState('');
  const list = useApi(
    !staff || merchant ? `/addresses${qs({ merchant_id: staff ? merchant : undefined })}` : null,
  );
  const [form, setForm] = useState(null);
  const [q, setQ] = useState('');
  const a = useAction();
  const rows = (list.data ?? []).filter(
    (x) =>
      !q || `${x.label} ${x.name} ${x.line1} ${x.postcode}`.toLowerCase().includes(q.toLowerCase()),
  );
  const save = () =>
    a.run(async () => {
      await post('/addresses', {
        ...form,
        merchant_id: staff ? merchant : undefined,
        phone: form.phone || undefined,
        line2: form.line2 || undefined,
      });
      setForm(null);
      list.reload();
    });
  return (
    <Page
      title="Address book"
      actions={
        (!staff || merchant) && (
          <button className="primary" onClick={() => setForm(EMPTY)}>
            Add address
          </button>
        )
      }
    >
      <div className="filters">
        {staff && (
          <Select
            value={merchant}
            onChange={setMerchant}
            placeholder="Choose a merchant…"
            options={(merchants.data?.items ?? []).map((m) => ({ value: m.id, label: m.name }))}
          />
        )}
        <input placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ErrorBox error={list.error || a.error} />
      {list.loading && !list.data ? (
        <Loading />
      ) : (
        <Table
          rows={rows}
          empty={
            staff && !merchant
              ? 'Choose a merchant to see its address book.'
              : 'No saved addresses.'
          }
          columns={[
            { label: 'Label', key: 'label' },
            { label: 'Name', key: 'name' },
            { label: 'Phone', key: 'phone' },
            { label: 'Address', render: (x) => [x.line1, x.line2].filter(Boolean).join(', ') },
            { label: 'Postcode', key: 'postcode' },
            {
              label: '',
              render: (x) => (
                <span className="row">
                  <Link to={`/shipments/new?address=${x.id}`}>Ship here</Link>
                  <button
                    className="link danger"
                    onClick={() =>
                      a.run(async () => {
                        if (window.confirm(`Delete ${x.label}?`)) {
                          await del(`/addresses/${x.id}`);
                          list.reload();
                        }
                      })
                    }
                  >
                    Delete
                  </button>
                </span>
              ),
            },
          ]}
        />
      )}
      {form && (
        <Modal
          title="Add address"
          onClose={() => setForm(null)}
          footer={
            <button className="primary" disabled={a.busy} onClick={save}>
              Save
            </button>
          }
        >
          <ErrorBox error={a.error} />
          <div className="grid2">
            {Object.keys(EMPTY).map((k) => (
              <Field
                key={k}
                label={
                  {
                    label: 'Label',
                    name: 'Name',
                    phone: 'Mobile',
                    line1: 'Address line 1',
                    line2: 'Address line 2',
                    postcode: 'Postcode',
                  }[k]
                }
              >
                <input
                  value={form[k]}
                  onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                />
              </Field>
            ))}
          </div>
        </Modal>
      )}
    </Page>
  );
}
