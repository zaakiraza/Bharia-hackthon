// Public price list: the standard rate card (handbook 52).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { rupees, kg, label } from '../lib/format.js';

export default function Prices() {
  const [data, setData] = useState(null);
  useEffect(() => {
    document.title = 'Prices · Last Mile';
    fetch('/api/public/prices')
      .then((r) => r.json())
      .then(setData)
      .catch(() => setData(null));
  }, []);
  const zones = data ? [...new Set(data.bands.map((b) => b.zone))] : [];
  const weights = data
    ? [...new Set(data.bands.map((b) => b.max_weight_g))].sort((a, b) => a - b)
    : [];
  return (
    <div className="track">
      <header className="track-head">
        <span className="logo">LM</span> Last Mile · Standard prices
      </header>
      {!data ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <p>
            Prices in PKR before fuel surcharge ({data.fuel_bp / 100}%) and sales tax (
            {data.tax_bp / 100}%). Cash on delivery handling {data.cod_bp / 100}% (minimum{' '}
            {rupees(data.cod_min_paisa)}). Same-day express {rupees(data.same_day_paisa)}. Fragile{' '}
            {rupees(data.fragile_paisa)}.
          </p>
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
                          data.bands.find((b) => b.zone === z && b.max_weight_g === w)
                            ?.price_paisa ?? 0,
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small">
            Weight is the greater of the actual weight and length × width × height / 5000.{' '}
            <Link to="/apply">Open a merchant account</Link> for contract prices.
          </p>
        </>
      )}
    </div>
  );
}
