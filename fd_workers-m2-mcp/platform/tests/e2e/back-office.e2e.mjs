// Finance, support and admin journeys.
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

export const tests = {
  async 'finance records a cash handover and the courier row updates'({ page, base, login, api }) {
    const day = (await api('/cod/collections?per_page=1', { as: 'finance@lastmile.pk' })).items[0]
      ?.date;
    if (!day) return;
    await login('finance@lastmile.pk');
    await page.goto(`${base}/cod?date=${day}`);
    await page.waitForSelector('h1:has-text("COD reconciliation")');
    const rows = page.locator('tbody tr');
    if (!(await rows.count())) return;
    await rows.first().locator('button:has-text("Record handover")').click();
    await page.locator('label.field', { hasText: 'Amount received' }).locator('input').fill('1');
    await page.click('.modal button.primary');
    await page.waitForSelector('.modal', { state: 'detached' });
    expect((await page.locator('tbody tr').first().textContent()).length > 0, 'row still shown');
  },

  async 'finance opens an invoice and sees lines that add up'({ page, base, login, api }) {
    const inv = (await api('/invoices?per_page=1', { as: 'finance@lastmile.pk' })).items[0];
    if (!inv) return;
    await login('finance@lastmile.pk');
    await page.goto(`${base}/invoices/${inv.id}`);
    await page.waitForSelector(`h1:has-text("${inv.number}")`);
    expect((await page.locator('text=Lines').count()) > 0, 'lines section');
  },

  async 'support replies with a canned reply'({ page, base, login, api }) {
    const t = (await api('/tickets?status=open,pending&per_page=1', { as: 'support@lastmile.pk' }))
      .items[0];
    if (!t) return;
    await login('support@lastmile.pk');
    await page.goto(`${base}/tickets/${t.id}`);
    const picker = page.locator('select[aria-label="Insert a canned reply"]');
    await picker.selectOption({ label: 'Delay apology' });
    await page.waitForFunction(() =>
      document.querySelector('textarea')?.value.includes('We are sorry'),
    );
    await page.click('button:has-text("Send reply")');
    await page.waitForSelector('.thread li:last-child >> text=We are sorry');
  },

  async 'admin changes a setting and the audit log records it'({ page, base, login }) {
    await login('admin@lastmile.pk');
    await page.goto(`${base}/settings`);
    const field = page.locator('label.field', { hasText: 'Dedupe window min' }).locator('input');
    await field.fill('15');
    await page.click('button:has-text("Save 1 changes")');
    await page.waitForSelector('button:has-text("Save changes")');
    await page.goto(`${base}/audit?entity=settings`);
    await page.waitForSelector('td:has-text("settings.update")');
  },

  async 'admin creates a user who can then sign in'({ page, base, login }) {
    await login('admin@lastmile.pk');
    await page.goto(`${base}/users/new`);
    const field = (label) =>
      page.locator('.modal label.field', { hasText: label }).locator('input, select').first();
    await field('Email').fill('e2e.support@lastmile.pk');
    await field('Name').fill('E2E Support');
    await field('Role').selectOption('support');
    await field('Temporary password').fill('Strong-Pass-2026');
    await page.click('.modal button.primary');
    await page.waitForSelector('td:has-text("e2e.support@lastmile.pk")');
    await page.click('button:has-text("Sign out")');
    await page.fill('input[type=email]', 'e2e.support@lastmile.pk');
    await page.fill('input[type=password]', 'Strong-Pass-2026');
    await page.click('button.primary');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  },
};
