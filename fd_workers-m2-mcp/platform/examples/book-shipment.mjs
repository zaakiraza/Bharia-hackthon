// Example merchant integration: book a shipment with an API key and print its tracking link.
//   LM_URL=http://localhost:3000 LM_API_KEY=lm_live_... node examples/book-shipment.mjs
const URL_BASE = process.env.LM_URL ?? 'http://localhost:3000';
const KEY = process.env.LM_API_KEY;
if (!KEY) {
  console.error('Set LM_API_KEY (create one under API and webhooks as a merchant admin)');
  process.exit(1);
}

const order = {
  merchant_ref: `ORDER-${Date.now()}`,
  recipient_name: 'Ayesha Khan',
  recipient_name_ur: 'عائشہ خان',
  recipient_phone: '03001234567',
  line1: 'House 4, Street 9',
  line2: 'Gulberg',
  postcode: '54810',
  weight_g: 1200,
  length_cm: 30,
  width_cm: 20,
  height_cm: 10,
  cod_paisa: 250000, // 2,500.00 PKR
  items: [{ sku: 'SHOE-42', description: 'Running shoes', qty: 1, unit_value_paisa: 250000 }],
};

const res = await fetch(`${URL_BASE}/api/shipments`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Api-Key': KEY },
  body: JSON.stringify(order),
});
const body = await res.json();
if (!res.ok) {
  console.error(res.status, body.error);
  process.exit(1);
}
console.log(
  `${res.status === 201 ? 'Booked' : 'Already booked'} ${body.id}, promised ${body.promised_date}, price ${(body.total_paisa / 100).toFixed(2)} PKR`,
);
console.log(`Tracking: ${URL_BASE}/track/${body.tracking_token}`);
