import { str, int, bool, oneOf, phone, time, arrayOf, num } from '../../lib/validate.js';

const item = {
  check: (v) => {
    if (!v || typeof v !== 'object') return 'must be an object';
    if (typeof v.description !== 'string' || !v.description.trim()) return 'needs a description';
    if (v.qty !== undefined && (!Number.isInteger(v.qty) || v.qty < 1 || v.qty > 999))
      return 'qty must be 1 to 999';
    if (
      v.unit_value_paisa !== undefined &&
      (!Number.isInteger(v.unit_value_paisa) || v.unit_value_paisa < 0)
    )
      return 'unit_value_paisa must be whole paisa';
  },
};

export const shipmentSchema = {
  merchant_id: str({ max: 20 }),
  merchant_ref: str({ max: 60 }),
  service: oneOf(['standard', 'express'], { default: 'standard' }),
  priority: bool({ default: false }),
  fragile: bool({ default: false }),
  recipient_name: str({ required: true, min: 1, max: 100 }),
  recipient_name_ur: str({ max: 100 }),
  recipient_phone: phone({ required: true }),
  line1: str({ required: true, min: 1, max: 200 }),
  line2: str({ max: 200 }),
  postcode: str({ required: true, pattern: /^\d{5}$/ }),
  lat: num({ min: -90, max: 90 }),
  lng: num({ min: -180, max: 180 }),
  weight_g: int({ required: true, min: 1, max: 100000 }),
  length_cm: int({ required: true, min: 1, max: 300 }),
  width_cm: int({ required: true, min: 1, max: 300 }),
  height_cm: int({ required: true, min: 1, max: 300 }),
  cod_paisa: int({ min: 0, max: 100000000, default: 0 }),
  window_start: time(),
  window_end: time(),
  description: str({ max: 200 }),
  items: arrayOf(item, { max: 100 }),
};

export function checkWindow(b) {
  if ((b.window_start && !b.window_end) || (!b.window_start && b.window_end))
    return 'a time window needs both start and end';
  if (b.window_start && b.window_end && b.window_start >= b.window_end)
    return 'window_end must be after window_start';
}
