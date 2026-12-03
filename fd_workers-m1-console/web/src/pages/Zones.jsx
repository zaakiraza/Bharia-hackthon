import { useState } from 'react';
import { useApi } from '../lib/hooks.js';
import { api, qs, put } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { Page, Table, ErrorBox, Loading, Field, KeyValue } from '../components/ui.jsx';
import { label } from '../lib/format.js';

function Map({ zones }) {
  const lats = zones.map((z) => z.depot_lat);
  const lngs = zones.map((z) => z.depot_lng);
  const [minLat, maxLat, minLng, maxLng] = [
    Math.min(...lats) - 0.05,
    Math.max(...lats) + 0.05,
    Math.min(...lngs) - 0.05,
    Math.max(...lngs) + 0.05,
  ];
  const x = (lng) => ((lng - minLng) / (maxLng - minLng)) * 400;
  const y = (lat) => 300 - ((lat - minLat) / (maxLat - minLat)) * 300;
  return (
    <svg
      viewBox="0 0 400 300"
      className="card"
      style={{ width: '100%', maxWidth: 520 }}
      role="img"
      aria-label="Depot map"
    >
      {zones.map((z) => (
        <g key={z.code}>
          <circle
            cx={x(z.depot_lng)}
            cy={y(z.depot_lat)}
            r="40"
            fill="currentColor"
            opacity="0.08"
          />
          <circle cx={x(z.depot_lng)} cy={y(z.depot_lat)} r="6" fill="#155e75" />
          <text x={x(z.depot_lng) + 10} y={y(z.depot_lat) + 4} fontSize="12" fill="currentColor">
            {z.name}
          </text>
        </g>
      ))}
    </svg>
  );
}

export default function Zones() {
  const { data, error, loading, reload } = useApi('/zones');
  const { user } = useAuth();
  const [edit, setEdit] = useState(null);
  const [saveErr, setSaveErr] = useState(null);
  const [pc, setPc] = useState('');
  const [found, setFound] = useState(null);
  const look = async (v) => {
    setPc(v);
    if (!/^\d{5}$/.test(v)) return setFound(null);
    try {
      setFound(await api(`/zones/lookup${qs({ postcode: v })}`));
    } catch {
      setFound(false);
    }
  };
  if (loading && !data) return <Loading />;
  return (
    <Page title="Zones and depots">
      <ErrorBox error={error || saveErr} />
      <div className="grid2">
        <div>
          <Table
            rowKey="code"
            rows={data}
            columns={[
              { label: 'Zone', key: 'name' },
              { label: 'Depot', render: (z) => `${z.depot_name}, ${z.depot_address}` },
              { label: 'Postcodes', render: (z) => `${z.postcode_from} to ${z.postcode_to}` },
              {
                label: 'Average speed',
                render: (z) =>
                  edit?.code === z.code ? (
                    <span className="row">
                      <input
                        style={{ width: 70 }}
                        value={edit.speed}
                        onChange={(e) => setEdit({ ...edit, speed: e.target.value })}
                      />
                      <button
                        onClick={async () => {
                          try {
                            await put(`/zones/${z.code}`, { avg_speed_kmh: Number(edit.speed) });
                            setEdit(null);
                            reload();
                          } catch (err) {
                            setSaveErr(err);
                          }
                        }}
                      >
                        Save
                      </button>
                    </span>
                  ) : (
                    <>
                      {z.avg_speed_kmh} km/h{' '}
                      {user.role === 'admin' && (
                        <button
                          className="link"
                          onClick={() => setEdit({ code: z.code, speed: String(z.avg_speed_kmh) })}
                        >
                          Change
                        </button>
                      )}
                    </>
                  ),
              },
            ]}
          />
          <section className="card">
            <Field label="Find the zone for a postcode">
              <input
                value={pc}
                maxLength={5}
                inputMode="numeric"
                onChange={(e) => look(e.target.value)}
              />
            </Field>
            {found === false && <p className="err">Outside our delivery area.</p>}
            {found && (
              <KeyValue
                items={[
                  ['Zone', label(found.code)],
                  ['Depot', found.depot_name],
                ]}
              />
            )}
          </section>
        </div>
        {data && <Map zones={data} />}
      </div>
    </Page>
  );
}
