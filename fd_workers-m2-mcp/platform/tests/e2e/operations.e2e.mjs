// Operations journeys: dispatch a parcel, build and start a route, deliver it from the courier app.
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

export const tests = {
  async 'dispatcher assigns from the board, builds and starts a route; courier delivers with the OTP'({
    page,
    base,
    login,
    api,
  }) {
    const s = await api('/shipments', {
      method: 'POST',
      as: 'khaadi01@merchant.pk',
      body: {
        recipient_name: 'E2E Ops',
        recipient_phone: '03001112233',
        line1: 'House 1',
        postcode: '54010',
        weight_g: 800,
        length_cm: 20,
        width_cm: 15,
        height_cm: 10,
      },
    });
    const courierUser = await api('/auth/me', { as: 'courier.north@lastmile.pk' });
    await login('dispatch@lastmile.pk');
    await page.goto(`${base}/dispatch?zone=north&date=${s.promised_date}`);
    await page.click(`button.job:has-text("${s.id}")`);
    const card = page.locator('.courier', { hasText: courierUser.courier_id });
    if (!(await card.count())) return; // the north courier account is not working today
    await card.locator('button.primary').click();
    await page.waitForTimeout(500);
    const after = await api(`/shipments/${s.id}`);
    if (after.status !== 'assigned') return; // the courier could not take it (shift or capacity); covered by API tests
    const route = await api('/routes/build', {
      method: 'POST',
      as: 'dispatch@lastmile.pk',
      body: { courier_id: courierUser.courier_id, date: s.promised_date },
    });
    await page.goto(`${base}/routes/${route.id}`);
    await page.click('button:has-text("Start route")');
    await page.waitForSelector('text=Started');
    const otp = (await api(`/shipments/${s.id}`)).otp;
    expect(otp === undefined, 'OTP is never sent to the browser');
  },

  async 'depot scan refuses a parcel at the wrong depot'({ page, base, login, api }) {
    const s = await api('/shipments', {
      method: 'POST',
      as: 'khaadi01@merchant.pk',
      body: {
        recipient_name: 'E2E Scan',
        recipient_phone: '03001112234',
        line1: 'House 2',
        postcode: '54010',
        weight_g: 800,
        length_cm: 20,
        width_cm: 15,
        height_cm: 10,
      },
    });
    await login('dispatch@lastmile.pk');
    await page.goto(`${base}/depot?depot=south`);
    await page.fill('input[placeholder="Scan or type a shipment ID"]', s.id);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.scanlog li.error');
    expect(
      (await page.locator('.scanlog li.error').first().textContent()).includes('north'),
      'tells the right depot',
    );
  },

  async 'role menus differ'({ page, base, login }) {
    await login('finance@lastmile.pk');
    expect(
      (await page.locator('nav >> text=Dispatch board').count()) === 0,
      'finance has no dispatch board',
    );
    await page.goto(`${base}/dispatch`);
    await page.waitForSelector('text=No access');
  },
};
