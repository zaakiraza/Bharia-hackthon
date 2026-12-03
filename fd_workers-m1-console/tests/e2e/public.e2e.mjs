// Public pages: tracking (with recipient actions) and merchant sign-up.
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

export const tests = {
  async 'tracking hides private data and lets the recipient move the day'({ page, base, api }) {
    const s = await api('/shipments', {
      method: 'POST',
      as: 'khaadi01@merchant.pk',
      body: {
        recipient_name: 'E2E Track',
        recipient_phone: '03007654321',
        line1: 'House 9',
        postcode: '54010',
        weight_g: 500,
        length_cm: 10,
        width_cm: 10,
        height_cm: 10,
        cod_paisa: 123400,
      },
    });
    await page.goto(`${base}/track/${s.tracking_token}`);
    await page.waitForSelector('text=Booked');
    const text = await page.locator('body').textContent();
    expect(!text.includes('03007654321'), 'no phone number');
    expect(!text.includes('1,234.00'), 'no COD amount');
    const select = page.locator('select').first();
    const options = await select.locator('option').allTextContents();
    await select.selectOption(options[2]);
    await page.click('button:has-text("Move delivery")');
    await page.waitForSelector(`text=Delivery moved to ${options[2]}`);
  },

  async 'unknown tracking number'({ page, base }) {
    await page.goto(`${base}/track/AAAAAAAAAAAAAAAA`);
    await page.waitForSelector('text=We could not find that tracking number.');
  },

  async 'Urdu switch on the tracking page'({ page, base }) {
    await page.goto(`${base}/track`);
    await page.click('button:has-text("اردو")');
    await page.waitForSelector('text=اپنا پارسل ٹریک کریں');
    expect((await page.locator('html').getAttribute('dir')) === 'rtl', 'right to left');
  },

  async 'merchant sign-up form validates and submits'({ page, base }) {
    await page.goto(`${base}/apply`);
    const field = (label) =>
      page.locator('label.field', { hasText: label }).locator('input').first();
    await field('Business name').fill('E2E Traders');
    await field('Your name').fill('Ali E2E');
    await field('Email').fill('ali@e2e-traders.pk');
    await field('Mobile').fill('03001234567');
    await field('NTN').fill('1234567');
    await field("Owner's CNIC").fill('35202-1234567-1');
    await field('Pickup address').fill('12 Main Boulevard');
    await field('Postcode').fill('54810');
    await page.click('button:has-text("Apply")');
    await page.waitForSelector('text=must look like 1234567-8');
    await field('NTN').fill('1234567-8');
    await page.click('button:has-text("Apply")');
    await page.waitForSelector('text=Application APP-');
  },
};
