// Browser checks for captioning on the Dataset bench: one press over a set, what
// goes stale, typing while a run writes, stopping, stills and shorter captions.
// The model is scripted (`dataset-pages.cjs`); the store, the checks and the
// caption writer behind it are the real ones.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require('./dataset-pages.cjs')(async ({ tab, make, drop, shot, row, text, saved, settle, undo, turn, check }) => {
  const page = await tab();
  // ---- captioning, with a scripted model over the real store, writer and checks
  await check('one press measures every file once and writes a caption for each model', async () => {
    await make(page, 'Run');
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
    // Nothing is compared unless it is asked for, and nobody is described.
    assert.deepEqual([turn.compared, held.subjects[0].traits], [[], null]);
    assert.deepEqual(held.files[1].still, { at: 2, by: 'stagehand' });
    assert.equal(await page.locator('.mmc-ds-go').count(), 0);
    await shot(page, 'captioned');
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
    // Another still is another picture to caption, and nothing to measure.
    assert.equal(turn.asked[0][0], 'write');
    assert.equal(await page.locator('.mmc-ds-panel .mmc-ds-text').count(), 3);
    assert.equal((await page.locator('.mmc-ds-reads').textContent()).split('\n').length, 3);
    await shot(page, 'lengths');
  });
  await check('a captioned folder keeps its captions, and only the rest is offered', async () => {
    await page.locator('.mmc-ds-crumb').click();
    await page.waitForSelector('.mmc-ds-new');
    await make(page, 'Brought');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'captioned-'));
    const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true }); fs.writeFileSync(path.join(home, name), text); };
    put('a/2.png', 'x'); put('a/2.txt', 'zwxem waits.\r\nIt rains.\n');
    put('a/10.png', 'y'); put('a/10.png.txt', 'Ten.');
    put('b/2.png', 'z'); put('b/notes.json', '{}'); put('b/alone.txt', 'Nobody.');
    const asked = page.waitForEvent('filechooser');
    await page.locator('.mmc-ds-start button', { hasText: 'Import a folder' }).click();
    await (await asked).setFiles(home);
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 3);
    await settle(page);
    fs.rmSync(home, { recursive: true });
    const { files } = await saved('brought');
    assert.deepEqual(files.map((file) => Object.values(file.captions).map(({ by, parts }) => [by, parts[0][1]])),
      [Array(3).fill(['hand', 'zwxem waits. It rains.']), Array(3).fill(['hand', 'Ten.']), []]);
    const said = await page.locator('.mmc-ds-say').textContent();
    assert.match(said, /3 files added, 2 with a caption\..*alone\.txt/);
    assert.doesNotMatch(said, /Not added/);
    await shot(page, 'imported');
    // Without them, and back; then off the files that are selected.
    const words = async () => { await settle(page); return (await saved('brought')).files.map((file) => Object.keys(file.captions).length); };
    await page.locator('.mmc-ds-say button', { hasText: 'Leave the captions out' }).click();
    assert.deepEqual(await words(), [0, 0, 0]);
    assert.match(await page.locator('.mmc-ds-say').textContent(), /3 files added\..*Caption the new files/);
    await undo(page);
    assert.deepEqual(await words(), [3, 3, 0]);
    assert.match(await page.locator('.mmc-ds-say').textContent(), /1 files added\./);
    await page.locator('.mmc-ds-panel button', { hasText: 'Remove the captions of 2 files' }).click();
    assert.deepEqual(await words(), [0, 0, 0]);
    await undo(page);
    assert.deepEqual(await words(), [3, 3, 0]);
    turn.asked.length = 0;
    await page.locator('.mmc-ds-say button', { hasText: 'Caption the new files' }).click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written: 3.'));
    assert.deepEqual([...new Set(turn.asked.map(([, file]) => file))], [files[2].id]);
  });
  await check('a folder that is dropped is opened', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dropped-'));
    fs.mkdirSync(path.join(home, 'deep'));
    fs.writeFileSync(path.join(home, 'deep/d.png'), 'x');
    fs.writeFileSync(path.join(home, 'deep/d.txt'), 'Dropped.');
    const client = await page.context().newCDPSession(page);
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await client.send('Input.dispatchDragEvent', { type, x: 700, y: 500, data: { items: [], files: [home], dragOperationsMask: 1 } });
    }
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 4);
    assert.equal(await text(page, 3).textContent(), 'Dropped.');
    fs.rmSync(home, { recursive: true });
    await undo(page);
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 3);
  });
  await check('captions alone go on the files that have none', async () => {
    await drop(page, [['c.png', 'image/png']]);
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 4);
    await drop(page, [['c.txt', 'text/plain'], ['10.txt', 'text/plain']]);
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions put on files: 1.'));
    assert.deepEqual([await text(page, 3).textContent(), await text(page, 1).textContent()], ['x', 'Ten.']);
    await page.locator('.mmc-ds-crumb').click();
    await page.locator('.mmc-ds-cardopen', { hasText: 'Run' }).click();
    await page.waitForSelector('.mmc-ds-row');
  });
  await check('Revise has the captions of every model corrected', async () => {
    const at = (await saved('run')).files.findIndex((file) => file.kind === 'image');
    turn.asked.length = 0;
    await page.evaluate(() => document.activeElement?.blur());
    await page.locator('.mmc-ds-model', { hasText: 'H3' }).click();
    await row(page, at).locator('.mmc-ds-meta').click();
    await page.locator('.mmc-ds-panel button', { hasText: 'Revise' }).click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written: 3.'));
    await settle(page);
    const { id } = (await saved('run')).files[at];
    assert.deepEqual(turn.asked, ['h3', 'krea2', 'moss'].map((model) => ['write', id, model, true]));
  });
  await check('how captions are asked for is chosen for each model, and can be reworded', async () => {
    const asks = async () => { await settle(page); return (await saved('run')).asks; };
    const box = page.locator('.mmc-ds-setup .mmc-ds-asks'), pick = page.locator('.mmc-ds-setup select[aria-label="How captions are asked for"]');
    await page.locator('.mmc-bn-bar button', { hasText: 'The set' }).click();
    assert.equal(await pick.inputValue(), 'training');
    assert.match(await box.inputValue(), /^Write one factual training caption/);
    await pick.selectOption('short');
    assert.match(await box.inputValue(), /^Write one short factual caption/);
    assert.deepEqual(await asks(), { h3: { task: 'short' } });
    await box.fill('Say what is there.');
    await pick.focus();
    assert.deepEqual(await asks(), { h3: { task: 'short', text: 'Say what is there.' } });
    await page.waitForFunction(() => document.querySelector('.mmc-ds-jobs').textContent.includes('Rewrite what changed'));
    await shot(page, 'asks');
    await page.locator('.mmc-ds-model', { hasText: 'MOSS' }).click();
    assert.equal(await pick.inputValue(), 'exhaustive');
    await page.locator('.mmc-ds-model', { hasText: 'H3' }).click();
    await page.locator('.mmc-ds-setup button', { hasText: 'Back to the original instruction' }).click();
    assert.match(await box.inputValue(), /^Write one short factual caption/);
    await pick.selectOption('training');
    assert.deepEqual(await asks(), {});
  });
});
