// Browser checks for captioning on the Dataset bench: one press over a set, what
// goes stale, typing while a run writes, stopping, stills and shorter captions.
// The model is scripted (`dataset-pages.cjs`); the store, the checks and the
// caption writer behind it are the real ones.
const assert = require('node:assert/strict');

require('./dataset-pages.cjs')(async ({ tab, drop, shot, row, text, saved, settle, turn, check }) => {
  const page = await tab();
  // ---- captioning, with a scripted model over the real store, writer and checks
  await check('one press looks at every file once and writes a caption for each model', async () => {
    await page.locator('.mmc-ds-new input[type=text]').fill('Run');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.mmc-ds-start');
    await drop(page, [['a1.png', 'image/png'], ['b2.mp4', 'video/mp4'], ['c3.png', 'image/png'], ['d4.png', 'image/png'],
      ['e1.mp4', 'video/mp4'], ['e2.png', 'image/png'], ['e3.mp4', 'video/mp4'], ['e4.png', 'image/png'], ['e6.png', 'image/png'], ['e7.mp4', 'video/mp4']]);
    await page.waitForSelector('.mmc-ds-row');
    await page.locator('.mmc-ds-panel button', { hasText: 'Somebody new' }).click();
    await page.locator('.mmc-ds-pop input').nth(0).fill('Mara');
    await page.locator('.mmc-ds-pop input').nth(2).fill('woman');
    await page.keyboard.press('Enter');
    await shot(page, 'offer');
    await page.locator('.mmc-ds-say button', { hasText: 'Caption the new files' }).click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written: 30.'));
    assert.deepEqual([turn.asked.filter(([door]) => door === 'look').length, turn.asked.length], [10, 40]);
    assert.equal(turn.asked.findLastIndex(([door]) => door === 'look') < turn.asked.findIndex(([door]) => door === 'write'), true);
    assert.equal(await text(page, 0).textContent(), 'Mara with red hair waits.');
    const held = await saved('run');
    assert.deepEqual(held.files[1].still, { at: 2, by: 'stagehand' });
    assert.equal(await page.locator('.mmc-ds-go').count(), 0);
    await shot(page, 'captioned');
  });
  await check('what could not be told is on the file, until the person calls it good', async () => {
    assert.match(await row(page, 3).locator('.mmc-ds-flag').textContent(), /could not be told/);
    await page.locator('.mmc-ds-filter', { hasText: 'To look at' }).click();
    assert.equal(await page.locator('.mmc-ds-row').count(), 1);
    await row(page, 0).locator('.mmc-ds-meta').click();
    assert.match(await page.locator('.mmc-ds-found').textContent(), /Is the hair red/);
    await page.locator('.mmc-ds-panel .mmc-ds-tick', { hasText: 'Good example' }).click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-found').hidden);
    await page.locator('.mmc-ds-filter', { hasText: 'All' }).click();
  });
  await check('a new trigger word asks nothing of the model; a rule makes captions stale', async () => {
    turn.asked.length = 0;
    await page.locator('.mmc-bn-bar button', { hasText: 'The set' }).click();
    await page.locator('.mmc-ds-setup .mmc-ds-subject .mmc-ds-edit').first().click();
    await page.locator('.mmc-ds-pop input').nth(1).fill('vorlk');
    await page.keyboard.press('Enter');
    await settle(page);
    assert.equal(await page.locator('.mmc-ds-jobs button').count(), 0);
    await page.locator('.mmc-ds-rule textarea').nth(1).fill('Hair every time.');
    await page.locator('.mmc-ds-rule textarea').nth(2).click();
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelectorAll('.mmc-ds-rule textarea')[2]), true);
    await page.waitForFunction(() => document.querySelector('.mmc-ds-jobs').textContent.includes('Rewrite what changed (10)'));
    assert.equal(turn.asked.length, 0);
    await shot(page, 'set');
  });
  await check('rewriting leaves a caption by hand alone, and one that was typed in meanwhile', async () => {
    await page.locator('.mmc-bn-bar button', { hasText: 'The set' }).click();
    await text(page, 2).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' By hand.');
    await page.waitForFunction(() => document.querySelector('.mmc-ds-jobs').textContent.includes('(10)'));
    let typed = false;
    const first = (await saved('run')).files[0].id;
    turn.slow = async (door, given) => {
      if (typed || given.file !== first || given.for !== 'h3') return;
      typed = true;
      await text(page, 0).click();
      await page.keyboard.press('End');
      await page.keyboard.type(' Mine.');
    };
    await page.locator('.mmc-ds-jobs button').click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written'));
    turn.slow = null;
    assert.equal(turn.asked.some(([door]) => door === 'look'), false);
    assert.equal(await text(page, 0).textContent(), 'Mara with red hair waits. Mine.');
    assert.match(await row(page, 0).locator('.mmc-ds-flag').textContent(), /Kept yours/);
    assert.equal(await text(page, 2).textContent(), 'Mara with red hair waits. By hand.');
  });
  await check('stopping keeps what is done, and the rest is the same press again', async () => {
    await drop(page, [['e5.png', 'image/png'], ['f6.png', 'image/png'], ['g7.png', 'image/png']]);
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 13);
    let writes = 0;
    turn.slow = async (door) => {
      if (door === 'write' && (writes += 1) === 2) await page.locator('.mmc-ds-say button', { hasText: 'Stop' }).click();
    };
    await page.locator('.mmc-ds-go').click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written: 2.'));
    turn.slow = null;
    turn.asked.length = 0;
    await page.locator('.mmc-ds-go').click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written: 7.'));
    assert.deepEqual(turn.asked.filter(([door]) => door === 'look'), []);
  });
  await check('another still is chosen, and three lengths are three captions', async () => {
    await page.locator('.mmc-ds-model', { hasText: 'MOSS' }).click();
    await row(page, 1).locator('.mmc-ds-meta').click();
    await page.locator('.mmc-ds-panel button', { hasText: 'Pick another still' }).click();
    assert.equal(await page.locator('.mmc-ds-choice').count(), 3);
    await shot(page, 'still');
    await page.locator('.mmc-ds-choice').nth(2).click();
    await settle(page);
    assert.deepEqual((await saved('run')).files[1].still, { at: 3.5, by: 'hand' });
    await page.locator('.mmc-bn-bar button', { hasText: 'The set' }).click();
    await page.locator('.mmc-ds-setup select[aria-label="MOSS-Image"]').selectOption('three');
    await page.locator('.mmc-bn-bar button', { hasText: 'The set' }).click();
    turn.asked.length = 0;
    await page.locator('.mmc-ds-panel button', { hasText: 'Write again' }).click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written: 3.'));
    assert.equal(turn.asked[0][0], 'look');
    assert.equal(await page.locator('.mmc-ds-panel .mmc-ds-text').count(), 3);
    assert.equal((await page.locator('.mmc-ds-reads').textContent()).split('\n').length, 3);
    await shot(page, 'lengths');
  });
});
