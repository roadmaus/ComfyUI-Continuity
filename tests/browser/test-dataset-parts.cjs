// Browser checks for parts of a file on the Dataset bench: a contact sheet split
// into its panels, a clip cut at its shot changes, files that are left out, and
// masks from words for many pictures at once.
const assert = require('node:assert/strict');

require('./dataset-pages.cjs')(async ({ tab, make, drop, shot, row, saved, settle, undo, turn, ask, check }) => {
  const page = await tab();
  const files = async () => { await settle(page); return (await saved('mara')).files; };
  const panel = (name) => page.locator('.mmc-ds-panel button', { hasText: name }).first();
  const rows = (n) => page.waitForFunction((n) => document.querySelectorAll('.mmc-ds-row').length === n, n);
  const says = (text) => page.waitForFunction((text) => document.querySelector('.mmc-ds-say').textContent.includes(text), text);
  const box = page.locator('.mmc-ds-split');

  // A sheet of three panels, and a film the browser made itself, eight seconds long.
  turn.sheet = Buffer.from(await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 420 }), ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 420);
    for (const [x, y, w, h, hue] of [[10, 10, 305, 195, 10], [325, 10, 305, 195, 120], [10, 215, 620, 195, 220]]) {
      for (let i = 0; i < w; i += 15) for (let j = 0; j < h; j += 15) { ctx.fillStyle = `hsl(${hue + i / 6} 60% ${20 + ((i * 7 + j * 3) % 50)}%)`; ctx.fillRect(x + i, y + j, Math.min(15, w - i), Math.min(15, h - j)); }
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }), 'base64');
  turn.film = Buffer.from(await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }), ctx = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(24), { mimeType: 'video/webm' }), parts = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    recorder.start();
    const from = performance.now();
    await new Promise((done) => { const draw = () => { const at = (performance.now() - from) / 1000; ctx.fillStyle = `hsl(${at * 40} 70% 50%)`; ctx.fillRect(0, 0, 320, 180); if (at < 3) requestAnimationFrame(draw); else done(); }; draw(); });
    await new Promise((done) => { recorder.onstop = done; recorder.stop(); });
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let text = ''; for (const one of bytes) text += String.fromCharCode(one);
    return btoa(text);
  }), 'base64');

  await make(page, 'Mara');
  await drop(page, [['sheet.png', 'image/png'], ['b2.png', 'image/png'], ['c3.mp4', 'video/mp4']]);
  await rows(3);

  await check('the panels of a sheet are found, and one can be left out', async () => {
    await row(page, 0).locator('.mmc-ds-meta').click();
    await panel(/^Split$/).click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-pane').length === 3);
    await box.locator('.mmc-ds-pane').nth(1).click();
    assert.match(await box.locator('[role=status]').textContent(), /2 of 3 panels/);
    await shot(page, 'split');
    await box.locator('button', { hasText: 'Add 2 files' }).click();
    await rows(5);
    await says('2 files added. The whole one is left out.');
    const held = await files();
    assert.deepEqual(held.map((file) => file.out), [true, false, false, false, false]);
    assert.equal(held[3].file, held[0].file);
    const { x, y, w, h } = held[3].crop;
    for (const [got, want] of [[x, 10 / 640], [y, 10 / 420], [w, 305 / 640], [h, 195 / 420]]) assert.ok(Math.abs(got - want) < 0.006, `${got} for ${want}`);
    await undo(page);
    await rows(3);
    assert.equal((await files())[0].out, false);
  });
  await check('an edge that is dragged takes its neighbour along, and is no click', async () => {
    await row(page, 0).locator('.mmc-ds-meta').click();
    await panel(/^Split$/).click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-pane').length === 3);
    await box.locator('button', { hasText: 'Even grid' }).click();
    assert.equal(await box.locator('.mmc-ds-pane').count(), 4);
    const pane = await box.locator('.mmc-ds-pane').first().boundingBox();
    await page.mouse.move(pane.x + pane.width - 1, pane.y + pane.height / 2);
    await page.mouse.down();
    await page.mouse.move(pane.x + pane.width + 60, pane.y + pane.height / 2, { steps: 5 });
    await page.mouse.up();
    const [left, right] = [await box.locator('.mmc-ds-pane').nth(0).boundingBox(), await box.locator('.mmc-ds-pane').nth(1).boundingBox()];
    assert.ok(Math.abs(left.width - pane.width - 60) < 4, `${left.width} from ${pane.width}`);
    assert.ok(Math.abs(left.x + left.width - right.x) < 2);
    assert.match(await box.locator('[role=status]').textContent(), /4 of 4 panels/);
    await page.keyboard.press('Escape');
    assert.equal(await box.count(), 0);
    assert.equal(await page.locator('.mmc-ds-row').count(), 3);
  });
  await check('a clip is cut at its shot changes and where the playhead is', async () => {
    turn.cuts = [1.0];
    await row(page, 2).locator('.mmc-ds-meta').click();
    await panel('Cut into pieces').click();
    await box.waitFor();
    // The film says no length of its own until it has been played to its end.
    await page.waitForFunction(() => document.querySelector('.mmc-ds-cutbar span'));
    await box.locator('button', { hasText: 'Cut at every shot change' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-cutrow').length === 2);
    const bar = await box.locator('.mmc-ds-cutbar').boundingBox();
    await page.mouse.click(bar.x + bar.width * 0.7, bar.y + 20);
    await page.keyboard.press('s');
    assert.equal(await box.locator('.mmc-ds-cutrow').count(), 3);
    await shot(page, 'cut');
    await box.locator('.mmc-ds-cutrow input').nth(1).uncheck();
    await box.locator('button', { hasText: 'Add 2 files' }).click();
    await rows(5);
    const held = await files();
    assert.deepEqual([held[2].out, held[3].trim, held[4].trim.start > 1.5, held[4].kind], [true, { start: 0, end: 1 }, true, 'video']);
    await undo(page);
    await rows(3);
  });
  await check('a file is left out by a key, stays in sight, and is not captioned', async () => {
    await row(page, 1).locator('.mmc-ds-meta').click();
    await page.keyboard.press('x');
    await page.waitForSelector('.mmc-ds-row.out .mmc-ds-isout');
    assert.match(await row(page, 1).textContent(), /it does not train/);
    assert.equal((await files())[1].out, true);
    assert.match(await page.locator('.mmc-ds-filter', { hasText: 'No caption yet' }).textContent(), /2$/);
    await page.locator('.mmc-ds-filter', { hasText: 'Left out' }).click();
    await rows(1);
    await shot(page, 'left-out');
    await panel('Take in again').click();
    await page.locator('.mmc-ds-filter', { hasText: 'All' }).first().click();
    await rows(3);
    assert.equal((await files())[1].out, false);
  });
  await check('words mask every picture of the list, as one step', async () => {
    turn.found = Buffer.from((await ask('disc', { w: 192, h: 149, x: 0.5, y: 0.5, r: 0.2, around: [255, 255, 255, 0] }))[1], 'base64');
    const [sheet, picture] = await files();
    turn.none = [sheet.id];
    await page.locator('.mmc-ds-worder').click();
    await page.locator('.mmc-ds-pop input[type=text]').first().fill('person');
    await page.locator('.mmc-ds-pop input[type=text]').nth(1).fill('hat');
    await shot(page, 'words');
    await page.locator('.mmc-ds-pop button', { hasText: 'Mask 2 pictures' }).click();
    await says('Masks put on pictures: 1. Nothing was found in 1 pictures.');
    assert.deepEqual([turn.sought[0].files, turn.sought[0].words, turn.sought[0].but], [[sheet.id, picture.id], 'person', 'hat']);
    assert.match((await files())[1].mask, /^[0-9a-f]{24}$/);
    await undo(page);
    assert.equal((await files())[1].mask, null);
  });
  await check('in the masking view a thing can be named too', async () => {
    await row(page, 1).locator('.mmc-ds-thumb').dblclick();
    await page.waitForFunction(() => /counts/.test(document.querySelector('.mmc-ds-desk [role=status]')?.textContent));
    turn.clicks.length = 0;
    await page.locator('.mmc-ds-byword input').fill('hair');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /1[5-8] %/.test(document.querySelector('.mmc-ds-desk [role=status]').textContent));
    assert.deepEqual([turn.clicks[0].words, turn.clicks[0].points], ['hair', []]);
    await page.keyboard.press('Escape');
  });
  await check('the trim window sets its ends by key and says what trains', async () => {
    await page.waitForSelector('.mmc-ds-row');
    await row(page, 2).locator('.mmc-ds-meta').click();
    await page.locator('.mmc-ds-panel .mmc-ds-fileline button').click();
    await page.waitForFunction(() => /trains on/.test(document.querySelector('.mmc-trim-read')?.textContent));
    await page.locator('.mmc-trim-name').click();
    for (let n = 0; n < 12; n += 1) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('i');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('o');
    await shot(page, 'trim');
    await page.locator('.mmc-trim button', { hasText: 'Use' }).click();
    const { trim } = (await files())[2];
    assert.ok(Math.abs(trim.start - 0.5) < 0.05, JSON.stringify(trim));
    // A second and a frame is nearest to 22 frames only by more than two: it stays.
    assert.ok(trim.end - trim.start > 0.85 && trim.end - trim.start < 1.15, JSON.stringify(trim));
  });
});
