// Browser checks for sorting a set out: measuring the files, the filters and the
// order that come of it, and the window for files that look alike.
const assert = require('node:assert/strict');

require('./dataset-pages.cjs')(async ({ tab, start, make, drop, shot, row, saved, settle, undo, check }) => {
  const page = await tab();
  const files = async () => { await settle(page); return (await saved('mara')).files; };
  const button = (name) => page.locator('.mmc-ds-top button', { hasText: name });
  const says = (text) => page.waitForFunction((text) => document.querySelector('.mmc-ds-say').textContent.includes(text), text);
  const rows = (n) => page.waitForFunction((n) => document.querySelectorAll('.mmc-ds-row').length === n, n);
  const cards = page.locator('.mmc-ds-twin');
  const names = () => page.locator('.mmc-ds-row .mmc-ds-file').allTextContents();
  const outs = async () => (await files()).map((file) => Number(file.out)).join('');

  await make(page, 'Mara');
  await drop(page, ['a1.png', 'a2.png', 'a3-half.png', 'b1.png', 'b2.png', 'c1-soft.png', 'd1-broken.png'].map((name) => [name, 'image/png']));
  await rows(7);

  await check('nothing is said of the files before they are measured', async () => {
    assert.equal(await button('Look alike').isVisible(), false);
    assert.equal(await page.locator('select[aria-label="Order"]').isVisible(), false);
  });
  await check('one press measures them, and says what was found', async () => {
    await button('Sort out').click();
    await says('Files measured: 6. Groups that look alike: 2.');
    assert.equal(await button('Sort out').isVisible(), false);
    assert.match(await row(page, 5).textContent(), /The picture is blurred/);
    assert.match(await row(page, 6).textContent(), /could not be read/);
    assert.equal(await outs(), '0000000');
    await shot(page, 'sorted-out');
  });
  await check('the poor ones have a filter, and the list an order', async () => {
    await page.locator('.mmc-ds-filter', { hasText: 'Blurred' }).click();
    await rows(1);
    await page.locator('.mmc-ds-filter', { hasText: 'All' }).first().click();
    await page.locator('select[aria-label="Order"]').selectOption('sharp');
    assert.equal((await names())[0], 'c1-soft.png');
    assert.equal((await names()).at(-1), 'd1-broken.png');
    await page.locator('select[aria-label="Order"]').selectOption('');
    assert.equal((await names())[0], 'a1.png');
  });
  await check('look-alikes stand side by side, with the best to stay', async () => {
    await button('Look alike (2)').click();
    assert.equal(await cards.count(), 3);
    assert.equal(await page.locator('.mmc-ds-twin.out').count(), 2);
    assert.match(await cards.last().textContent(), /720 × 540/);
    await shot(page, 'look-alike');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-twin').length === 2);
    assert.match(await outs(), /^(011|101)0000$/);
  });
  await check('the last answer is taken back from in there', async () => {
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-twin').length === 3);
    assert.equal(await outs(), '0000000');
  });
  await check('two are kept by their numbers, and are not brought up again', async () => {
    await page.keyboard.press('2');
    assert.equal(await page.locator('.mmc-ds-twin.out').count(), 1);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-twin').length === 2);
    await page.keyboard.press('a');
    await page.waitForFunction(() => !document.querySelector('.mmc-ds-alike'));
    assert.equal(await outs(), '0010000');
    assert.equal(await button('Look alike').isVisible(), false);
  });
  await check('what was measured is there when the set is opened again', async () => {
    await undo(page);
    await settle(page);
    await start(page);
    await page.waitForFunction(() => [...document.querySelectorAll('.mmc-ds-top button')].some((one) => !one.hidden && one.textContent === 'Look alike (1)'));
  });
});
