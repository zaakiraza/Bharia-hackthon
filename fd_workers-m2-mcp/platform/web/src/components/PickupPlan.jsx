import { useEffect, useState } from 'react';
import { useApi, useAction } from '../lib/hooks.js';
import { put } from '../lib/api.js';
import { ErrorBox } from './ui.jsx';
import { WEEKDAYS } from '../lib/format.js';

/** A merchant's weekly pickup plan (handbook 46). */
export default function PickupPlan() {
  const plan = useApi('/pickups/plan/mine');
  const [rows, setRows] = useState({});
  const a = useAction();
  useEffect(() => {
    if (plan.data)
      setRows(
        Object.fromEntries(
          plan.data.map((p) => [`${p.weekday}-${p.slot}`, String(p.expected_parcels)]),
        ),
      );
  }, [plan.data]);
  const save = () =>
    a.run(async () => {
      const list = Object.entries(rows)
        .filter(([, v]) => Number(v) > 0)
        .map(([k, v]) => ({
          weekday: Number(k.split('-')[0]),
          slot: k.split('-')[1],
          expected_parcels: Number(v),
        }));
      await put('/pickups/plan/mine', { plan: list });
      plan.reload();
    });
  return (
    <section className="card">
      <h2>Weekly pickup plan</h2>
      <p className="muted small">
        Each working day at 06:00 we create the pickups below automatically. Leave a box empty for
        no pickup.
      </p>
      <ErrorBox error={a.error || plan.error} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Day</th>
              <th>Morning parcels</th>
              <th>Afternoon parcels</th>
            </tr>
          </thead>
          <tbody>
            {[1, 2, 3, 4, 5, 6].map((d) => (
              <tr key={d}>
                <td>{WEEKDAYS[d]}</td>
                {['morning', 'afternoon'].map((slot) => (
                  <td key={slot}>
                    <input
                      inputMode="numeric"
                      style={{ width: 80 }}
                      aria-label={`${WEEKDAYS[d]} ${slot}`}
                      value={rows[`${d}-${slot}`] ?? ''}
                      onChange={(e) =>
                        setRows({ ...rows, [`${d}-${slot}`]: e.target.value.replace(/\D/g, '') })
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="primary" disabled={a.busy} onClick={save}>
        Save plan
      </button>
    </section>
  );
}
