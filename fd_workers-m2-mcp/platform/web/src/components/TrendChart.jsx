import { useApi } from '../lib/hooks.js';

/** Last 14 days: bars for shipments, green part for on-time deliveries. */
export default function TrendChart() {
  const { data } = useApi('/dashboard/trend');
  if (!data?.days?.length) return null;
  const max = Math.max(1, ...data.days.map((d) => d.shipments));
  return (
    <section className="card">
      <h2>Last 14 days</h2>
      <div className="bars" role="img" aria-label="Shipments and on-time deliveries by day">
        {data.days.map((d) => (
          <div
            key={d.date}
            className="bar"
            title={`${d.date}: ${d.shipments} shipments, ${d.delivered} delivered, ${d.on_time} on time`}
          >
            <div className="fill" style={{ height: `${(d.shipments / max) * 100}%` }}>
              <div
                className="ok"
                style={{ height: `${d.shipments ? (d.on_time / d.shipments) * 100 : 0}%` }}
              />
            </div>
            <span>{d.date.slice(8)}</span>
          </div>
        ))}
      </div>
      <p className="muted small">Grey: shipments promised that day. Green: delivered on time.</p>
    </section>
  );
}
