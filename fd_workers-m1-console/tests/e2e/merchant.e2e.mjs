// Merchant journeys: book a shipment with the wizard, find it, open a ticket about it.
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

export const tests = {
  async 'books a shipment with the four-step wizard'({ page, base, login }) {
    await login('khaadi01@merchant.pk');
    await page.goto(`${base}/shipments/new`);
    const field = (label) =>
      page.locator('label.field', { hasText: label }).locator('input, select').first();
    await field('Recipient name').fill('E2E Recipient');
    await field('Mobile').fill('03001239876');
    await field('Address line 1').fill('House 7, Street 3');
    await field('Postcode').fill('54810');
    await page.waitForSelector('text=Zone: Central');
    await page.click('button:has-text("Next")');
    await field('Weight (kg)').fill('1.2');
    await field('Length (cm)').fill('30');
    await field('Width (cm)').fill('20');
    await field('Height (cm)').fill('10');
    await page.click('button:has-text("Next")');
    await field('Cash on delivery (PKR)').fill('2500');
    await page.click('button:has-text("Next")');
    await page.waitForSelector('text=Total');
    await page.click('button:has-text("Book shipment")');
    await page.waitForURL(/\/shipments\/SHP-\d+$/);
    expect(
      await page
        .locator('h1')
        .textContent()
        .then((t) => t.startsWith('Shipment SHP-')),
      'shipment page opens',
    );
    expect(await page.locator('text=2,500.00').count(), 'COD shown');
  },

  async 'wizard blocks a postcode outside the area'({ page, base, login }) {
    await login('khaadi01@merchant.pk');
    await page.goto(`${base}/shipments/new`);
    const field = (label) =>
      page.locator('label.field', { hasText: label }).locator('input').first();
    await field('Recipient name').fill('X');
    await field('Mobile').fill('03001239876');
    await field('Address line 1').fill('Somewhere');
    await field('Postcode').fill('75500');
    await page.waitForTimeout(500);
    await page.click('button:has-text("Next")');
    await page.waitForSelector('text=Outside our delivery area');
  },

  async 'filters stay in the URL after reload'({ page, base, login }) {
    await login('khaadi01@merchant.pk');
    await page.goto(`${base}/shipments`);
    await page.locator('select').first().selectOption('delivered');
    await page.waitForURL(/status=delivered/);
    await page.reload();
    expect(
      (await page.locator('select').first().inputValue()) === 'delivered',
      'status filter kept after reload',
    );
  },

  async 'opens a support ticket'({ page, base, login }) {
    await login('khaadi01@merchant.pk');
    await page.goto(`${base}/tickets`);
    await page.click('button:has-text("New ticket")');
    await page
      .locator('label.field', { hasText: 'Subject' })
      .locator('input')
      .fill('E2E question about a parcel');
    await page
      .locator('label.field', { hasText: 'Message' })
      .locator('textarea')
      .fill('Hello, where is it?');
    await page.click('button:has-text("Open ticket")');
    await page.waitForURL(/\/tickets\/TCK-/);
    await page.waitForSelector('text=Hello, where is it?');
  },
};
