// Browser checks for the Dataset bench: making a set, adding files, saying who
// is in them, typing captions, undoing, and two tabs on one set. Captioning is
// `test-dataset-captions.cjs`; what both stand on is `dataset-pages.cjs`.
const assert = require('node:assert/strict');

require('./dataset-pages.cjs')(async ({ tab, make, start, drop, shot, row, text, count, saved, settle, undo, turn, ask, check }) => {
  let page = await tab();
  await check('an empty shelf offers a new set', async () => {
    assert.match(await page.locator('.mmc-ds-shelf').textContent(), /No sets yet/);
    assert.equal(await page.locator('.mmc-ds-new .mmc-add').isDisabled(), true);
    // Nor without a model: every one more is another caption for every file.
    await page.locator('.mmc-ds-new input[type=text]').fill('Mara');
    assert.deepEqual([await page.locator('.mmc-ds-for input').count(), await page.locator('.mmc-ds-for input:checked').count()], [3, 0]);
    assert.equal(await page.locator('.mmc-ds-new .mmc-add').isDisabled(), true);
    await page.locator('.mmc-ds-for input').first().check();
    assert.equal(await page.locator('.mmc-ds-new .mmc-add').isDisabled(), false);
    await shot(page, 'new');
    await page.locator('.mmc-ds-for input').first().uncheck();
    await page.locator('.mmc-ds-new input[type=text]').fill('');
  });
  await check('a set is made and opens empty', async () => {
    await make(page, 'Mara and Teo');
    assert.equal((await saved('mara-and-teo')).teaches, 'people');
    await shot(page, 'empty');
  });
  await check('dropped files land, and what is no file for a set is said', async () => {
    await drop(page, [['a1.png', 'image/png'], ['b2.mp4', 'video/mp4'], ['c3.wav', 'audio/wav'], ['d4.png', 'image/png'], ['notes.pdf', 'application/pdf']]);
    await page.waitForSelector('.mmc-ds-row');
    assert.equal(await page.locator('.mmc-ds-row').count(), 4);
    assert.match(await page.locator('.mmc-ds-say').textContent(), /Not added: notes\.pdf/);
    assert.equal(await count(page), '0 of 4 captioned');
  });
  await check('somebody new is named, and is in the file that was selected', async () => {
    await row(page, 0).locator('.mmc-ds-meta').click();
    await page.locator('.mmc-ds-panel button', { hasText: 'Somebody new' }).click();
    const fields = page.locator('.mmc-ds-pop input');
    assert.match(await fields.nth(1).inputValue(), /^[a-z]{4,6}$/);
    await fields.nth(1).fill('zwxem');
    await fields.nth(0).fill('Mara');
    await fields.nth(2).fill('woman');
    await page.keyboard.press('Enter');
    assert.match(await row(page, 0).locator('.mmc-ds-meta').textContent(), /Mara/);
    assert.match(await row(page, 1).locator('.mmc-ds-meta').textContent(), /Nobody named/);
  });
  await check('a chip and typing make a caption, and the panel says what training reads', async () => {
    await page.locator('.mmc-ds-panel .mmc-ds-names button').click();
    await page.keyboard.type('waves by a window.');
    assert.equal(await page.locator('.mmc-ds-reads').textContent(), 'zwxem, a woman waves by a window.');
    assert.equal(await text(page, 0).textContent(), 'Mara waves by a window.');
    assert.equal(await count(page), '1 of 4 captioned');
    await settle(page);
    const [file] = (await saved('mara-and-teo')).files;
    assert.match(file.captions.h3.parts[0][1], /^\{s\w+\} waves by a window\.$/);
    assert.equal(file.captions.h3.by, 'hand');
    await shot(page, 'list');
  });
  await check('a face is cropped out as a picture of that person, and one undo takes it back', async () => {
    const button = page.locator('.mmc-ds-panel button', { hasText: 'Crop the face of Mara' });
    await button.click();
    await page.waitForSelector('.mmc-crop-window');
    await page.locator('.mmc-crop .mmc-seg-opt', { hasText: '1:1' }).click();
    await shot(page, 'face');
    await page.locator('.mmc-crop .mmc-add', { hasText: 'Use' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 5);
    assert.match(await page.locator('.mmc-ds-say').textContent(), /A face crop of Mara was added\. There are 1/);
    assert.equal(await button.count(), 1);
    await settle(page);
    const { files } = await saved('mara-and-teo');
    const crop = files.at(-1);
    assert.deepEqual([crop.face, crop.file, crop.frame], [true, files[0].file, files[0].frame]);
    assert.ok(crop.crop.w < 1 || crop.crop.h < 1);
    await undo(page);
    assert.equal(await page.locator('.mmc-ds-row').count(), 4);
  });
  await check('typing in the middle keeps the caret where it is', async () => {
    await text(page, 0).click();
    await page.keyboard.press('End');
    for (let n = 0; n < 7; n += 1) await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('big ');
    assert.equal(await text(page, 0).textContent(), 'Mara waves by a big window.');
    await page.keyboard.press('Control+b');
    assert.equal(await text(page, 0).locator('b').count(), 0);
  });
  await check('Ctrl+Enter goes on to the next caption, and the graph never hears it', async () => {
    await page.keyboard.press('Control+Enter');
    await page.keyboard.type('A clip.');
    assert.equal(await text(page, 1).textContent(), 'A clip.');
    assert.equal(await page.evaluate(() => graphKeys.includes('Enter')), false);
    await page.keyboard.press('ArrowUp');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.mmc-ds-row').dataset.file === document.querySelector('.mmc-ds-row').dataset.file), true);
  });
  await check('undo takes back the sentence, then what came before it, and redo brings them again', async () => {
    await undo(page);
    assert.equal(await text(page, 1).textContent(), '');
    await undo(page);
    assert.equal(await text(page, 0).textContent(), 'Mara waves by a window.');
    await page.keyboard.press('Control+Shift+z');
    await page.keyboard.press('Control+Shift+z');
    assert.equal(await text(page, 1).textContent(), 'A clip.');
  });
  await check('each model has its own captions, and a recording has none for a picture model', async () => {
    await page.locator('.mmc-ds-model', { hasText: 'Krea 2' }).click();
    assert.equal(await count(page), '0 of 3 captioned');
    assert.match(await row(page, 2).textContent(), /trains on pictures only/);
    await page.locator('.mmc-ds-model', { hasText: 'MiniMax H3' }).click();
    assert.equal(await count(page), '2 of 4 captioned');
  });
  await check('several files are given a person at once, and a filter shows theirs', async () => {
    await row(page, 0).locator('.mmc-ds-meta').click();
    await row(page, 3).locator('.mmc-ds-meta').click({ modifiers: ['Shift'] });
    assert.match(await page.locator('.mmc-ds-count').textContent(), /4 files/);
    const mara = page.locator('.mmc-ds-person input');
    assert.equal(await mara.evaluate((box) => box.indeterminate), true);
    await mara.click();
    await page.locator('.mmc-ds-filter', { hasText: 'Mara' }).click();
    assert.equal(await page.locator('.mmc-ds-row').count(), 4);
    await undo(page);
    assert.equal(await page.locator('.mmc-ds-row').count(), 1);
    await page.locator('.mmc-ds-filter', { hasText: 'All' }).click();
  });
  await check('a new trigger word changes what is read and rewrites nothing', async () => {
    await settle(page);
    const before = (await saved('mara-and-teo')).files[0].captions;
    await row(page, 0).locator('.mmc-ds-meta').click();
    await page.locator('.mmc-ds-panel .mmc-ds-edit').click();
    await page.locator('.mmc-ds-pop input').nth(1).fill('vorlk');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.mmc-ds-reads').textContent(), 'vorlk, a woman waves by a big window.');
    await settle(page);
    const now = await saved('mara-and-teo');
    assert.deepEqual(now.files[0].captions, before);
    assert.equal(now.subjects[0].word, 'vorlk');
  });
  await check('Delete takes the file out of the set, and undo puts it back in its place', async () => {
    await row(page, 1).locator('.mmc-ds-meta').click();
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('.mmc-ds-row').count(), 3);
    await undo(page);
    assert.equal(await text(page, 1).textContent(), 'A clip.');
  });
  await check('the picker marks what is in the set, and takes a folder of both kinds', async () => {
    await page.evaluate(() => {
      const one = (path, kind) => ({ path, name: path.split('/').pop(), subfolder: path.split('/').slice(0, -1).join('/'), kind, size: 1, mtime: 1 });
      globalThis.shelf = [one('continuity/footage/a1.png', 'image'), one('x/e5.png', 'image'), one('x/f6.png', 'image')];
    });
    await page.evaluate(async () => { (await import('/ext/web/creator/api.js')).invalidate('input'); });
    await page.locator('.mmc-bn-bar button', { hasText: 'Add files' }).click();
    await page.waitForSelector('.mmc-cell');
    await shot(page, 'picker');
    assert.equal(await page.locator('.mmc-cell-held').count(), 1);
    await page.locator('.mmc-all').click();
    await page.locator('.mmc-overlay .mmc-add').last().click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 6);
    await settle(page);
  });
  await check('fifty files and their captions are there after a reload', async () => {
    await drop(page, Array.from({ length: 44 }, (_, at) => [`g${at}.png`, 'image/png']));
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 50);
    await text(page, 49).click();
    await page.keyboard.type('The last one.');
    await settle(page);
    const before = await saved('mara-and-teo');
    await start(page);
    await page.waitForSelector('.mmc-ds-row');
    assert.equal(await page.locator('.mmc-ds-row').count(), 50);
    assert.equal(await text(page, 49).textContent(), 'The last one.');
    assert.equal(await text(page, 0).textContent(), 'Mara waves by a big window.');
    assert.deepEqual(await saved('mara-and-teo'), before);
    await shot(page, 'fifty');
  });
  await check('two tabs cannot write over each other, and neither loses its captions', async () => {
    const other = await tab();
    await other.waitForSelector('.mmc-ds-row');
    await text(page, 1).click();
    await page.keyboard.type('First tab. ');
    await settle(page);
    await text(other, 2).click();
    await other.keyboard.type('Second tab.');
    await settle(other);
    assert.match(await other.locator('.mmc-ds-say').textContent(), /changed in another tab/);
    await shot(other, 'conflict');
    const held = await saved('mara-and-teo');
    assert.match(held.files[1].captions.h3.parts[0][1], /First tab/);
    assert.equal(held.files[2].captions.h3, undefined);
    await other.locator('.mmc-ds-say button', { hasText: 'Keep this one as a copy' }).click();
    await other.waitForFunction(() => !document.querySelector('.mmc-ds-say').textContent);
    const copy = (await ask('list'))[1].sets.find((set) => set.name.endsWith('(copy)'));
    assert.equal((await saved(copy.id)).files[2].captions.h3.parts[0][1], 'Second tab.');
    await other.close();
  });
  await check('closing waits for the last change', async () => {
    await text(page, 3).click();
    await page.keyboard.type('Just before closing.');
    await page.locator('.mmc-bn-home').click();
    await page.waitForFunction(() => globalThis.shut && globalThis.wentBack === 1);
    assert.equal((await saved('mara-and-teo')).files[3].captions.h3.parts[0][1], 'Just before closing.');
    assert.equal(await page.locator('.mmc-overlay').count(), 0);
  });
  await check('a save that fails is said, keeps the bench open once, and can be tried again', async () => {
    // The copy was open last, in the other tab: go to the set by its card.
    await page.evaluate(() => openBench());
    await page.waitForSelector('.mmc-ds-row');
    await page.locator('.mmc-ds-crumb').click();
    await page.waitForSelector('.mmc-ds-card');
    await shot(page, 'sets');
    await page.locator('.mmc-ds-cardopen', { hasNotText: '(copy)' }).click();
    await page.waitForSelector('.mmc-ds-row');
    turn.broken = true;
    await text(page, 4).click();
    await page.keyboard.type('On a full disk.');
    await page.locator('.mmc-close').click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Close again'));
    assert.match(await page.locator('.mmc-ds-say').textContent(), /Not saved: the disk is full/);
    turn.broken = false;
    await page.locator('.mmc-ds-say button', { hasText: 'Try again' }).click();
    await page.waitForFunction(() => !document.querySelector('.mmc-ds-say').textContent);
    assert.equal((await saved('mara-and-teo')).files[4].captions.h3.parts[0][1], 'On a full disk.');
  });
  await check('a set is taken off the list with two presses', async () => {
    await page.locator('.mmc-ds-crumb').click();
    await page.waitForSelector('.mmc-ds-card');
    const drop = page.locator('.mmc-ds-card', { hasText: '(copy)' }).locator('.mmc-ds-carddrop');
    await drop.click();
    assert.equal(await page.locator('.mmc-ds-card').count(), 2);
    await drop.click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-card').length === 1);
  });
  await check('a style has one trigger, and every file is under it', async () => {
    await make(page, 'Riso', 'A style');
    await drop(page, [['r1.png', 'image/png']]);
    await page.waitForSelector('.mmc-ds-row');
    assert.match(await page.locator('.mmc-ds-person .mmc-ds-word').textContent(), /^[a-z]{4,6}$/);
    await settle(page);
    const style = await saved('riso');
    assert.equal(style.files[0].frame, style.frames[0].id);
    await page.setViewportSize({ width: 820, height: 700 });
    await shot(page, 'narrow');
    const wide = await page.evaluate(() => document.querySelector('.mmc-ds').scrollWidth <= innerWidth);
    assert.equal(wide, true);
  });
});
