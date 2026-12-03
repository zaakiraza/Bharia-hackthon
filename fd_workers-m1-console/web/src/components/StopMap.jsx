/** Plain SVG map of a route: depot, stops in order and the path between them. */
export default function StopMap({ depot, stops }) {
  const pts = [depot, ...stops].filter((p) => p && p.lat != null);
  if (pts.length < 2) return null;
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const pad = 0.003;
  const [minLat, maxLat, minLng, maxLng] = [
    Math.min(...lats) - pad,
    Math.max(...lats) + pad,
    Math.min(...lngs) - pad,
    Math.max(...lngs) + pad,
  ];
  const W = 480;
  const H = 320;
  const x = (lng) => ((lng - minLng) / (maxLng - minLng || 1)) * W;
  const y = (lat) => H - ((lat - minLat) / (maxLat - minLat || 1)) * H;
  const path = pts.map((p) => `${x(p.lng).toFixed(1)},${y(p.lat).toFixed(1)}`).join(' ');
  return (
    <svg
      viewBox={`-10 -10 ${W + 20} ${H + 20}`}
      className="card"
      style={{ width: '100%', maxWidth: 560 }}
      role="img"
      aria-label="Route map"
    >
      <polyline points={path} fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="4 3" />
      <rect x={x(depot.lng) - 7} y={y(depot.lat) - 7} width="14" height="14" fill="#155e75" />
      {stops.map((s, i) => (
        <g key={s.id}>
          <circle
            cx={x(s.lng)}
            cy={y(s.lat)}
            r="9"
            fill={s.priority ? '#7e22ce' : s.done_at ? '#16a34a' : '#2563eb'}
          />
          <text x={x(s.lng)} y={y(s.lat) + 4} textAnchor="middle" fontSize="10" fill="#fff">
            {i + 1}
          </text>
        </g>
      ))}
    </svg>
  );
}
