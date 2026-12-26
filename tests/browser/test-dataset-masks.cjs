// Browser checks for masks on the Dataset bench: painting and clicking one,
// undoing it, what a crop leaves of it, and folders that bring their own. The
// store that keeps them is the real one; only what a click finds is scripted.
const assert = require('node:assert/strict');

require('./dataset-pages.cjs')(async ({ tab, make, drop, shot, row, saved, settle, undo, turn, ask, check }) => {
  const ID = 'mara', CLEAR = [255, 255, 255, 0], BLACK = [0, 0, 0, 255];
  const disc = async (given) => Buffer.from((await ask('disc', { w: 192, h: 149, x: 0.5, y: 0.5, r: 0.2, around: CLEAR, ...given }))[1], 'base64');
  const page = await tab();
  const stage = page.locator('.mmc-ds-stage'), says = page.locator('.mmc-ds-desk [role=status]');
  const press = (name) => page.locator('.mmc-ds-desk .mmc-ds-panel button', { hasText: name }).first().click();
  const counts = async () => Number(/(\d+) %/.exec(await says.textContent())?.[1] ?? -1);
  const files = async () => (await saved(ID)).files;
  /** Until the document on the disk has another mask than `before` for a file. */
  const kept = async (before, at = 0) => {
    for (let n = 0; n < 60; n += 1) { const mask = (await files())[at].mask; if (mask !== before) return mask; await page.waitForTimeout(50); }
    throw new Error('the mask was not kept');
  };
  /** Drag over the stage, from and to in fractions of it. */
  const drag = async (from, to) => {
    const box = await stage.boundingBox(), at = ([x, y]) => [box.x + x * box.width, box.y + y * box.height];
    await page.mouse.move(...at(from));
    await page.mouse.down();
    await page.mouse.move(...at(to), { steps: 8 });
    await page.mouse.up();
  };
  const clickAt = async (x, y, options = {}) => { const box = await stage.boundingBox(); await stage.click({ position: { x: x * box.width, y: y * box.height }, ...options }); };
  const ready = () => page.waitForFunction(() => /counts/.test(document.querySelector('.mmc-ds-desk [role=status]')?.textContent));
  let first;

  await make(page, 'Mara');
  await drop(page, [['a1.png', 'image/png'], ['b2.png', 'image/png'], ['c3.mp4', 'video/mp4']]);
  await page.waitForSelector('.mmc-ds-row');

  await check('a double click opens a picture, and there is no mask to begin with', async () => {
    await row(page, 0).locator('.mmc-ds-thumb').dblclick();
    await ready();
    assert.match(await says.textContent(), /the whole picture counts/);
    assert.equal(await page.locator('.mmc-ds-shot').count(), 2);
  });
  await check('what a click finds becomes the mask, and is saved', async () => {
    turn.found = await disc({});
    await clickAt(0.5, 0.5);
    first = await kept(null);
    assert.match(first, /^[0-9a-f]{24}$/);
    const [{ points, file }] = turn.clicks;
    assert.equal(file, (await files())[0].id);
    assert.ok(Math.abs(points[0].x - 0.5) < 0.02 && Math.abs(points[0].y - 0.5) < 0.02);
    // A disc a fifth of the width in radius.
    await page.waitForFunction(() => /1[5-8] %/.test(document.querySelector('.mmc-ds-desk [role=status]').textContent));
    await shot(page, 'mask');
  });
  await check('Alt-click takes away, and undo and redo go through the masks', async () => {
    turn.found = await disc({ x: 0.6 });
    await clickAt(0.6, 0.5, { modifiers: ['Alt'] });
    const less = await kept(first);
    const smaller = await counts();
    assert.ok(smaller > 0 && smaller < 13, `${smaller} %`);
    await undo(page);
    assert.equal(await kept(less), first);
    await page.waitForFunction(() => /1[5-8] %/.test(document.querySelector('.mmc-ds-desk [role=status]').textContent));
    await page.keyboard.press('Control+Shift+z');
    assert.equal(await kept(first), less);
    await undo(page);
    await kept(less);
  });
  await check('strokes made faster than they are kept are all there, a step each', async () => {
    await page.keyboard.press('b');
    const before = await counts();
    await drag([0.35, 0.3], [0.65, 0.3]);
    await drag([0.35, 0.75], [0.65, 0.75]);
    await page.keyboard.press('e');
    await drag([0.45, 0.5], [0.55, 0.5]);
    // Undo is pressed while the last is on its way: it is the step taken back.
    await undo(page);
    await settle(page);
    const two = (await files())[0].mask, both = await counts();
    assert.ok(both > before + 4, `${before} % became ${both} %`);
    await undo(page);
    await kept(two);
    await undo(page);
    await settle(page);
    assert.equal((await files())[0].mask, first);
    assert.equal(await counts(), before);
  });
  await check('grown, shrunk and turned inside out', async () => {
    const start = await counts();
    await press('Grow');
    const grown = await kept(first);
    assert.ok(await counts() > start);
    await press('Shrink');
    await kept(grown);
    assert.ok(Math.abs(await counts() - start) <= 1);
    await press('Invert');
    await settle(page);
    assert.ok(Math.abs(await counts() - (100 - start)) <= 1);
    for (let n = 0; n < 3; n += 1) await undo(page);
    await settle(page);
    assert.equal((await files())[0].mask, first);
  });
  await check('the eraser begins from the whole picture where there is no mask', async () => {
    await page.keyboard.press('ArrowRight');
    await ready();
    await page.keyboard.press('e');
    await drag([0.4, 0.5], [0.6, 0.5]);
    await kept(null, 1);
    const left = await counts();
    assert.ok(left > 70 && left < 100, `${left} %`);
    await press('Clear');
    await kept((await files())[1].mask, 1);
    assert.match(await says.textContent(), /the whole picture counts/);
    assert.equal((await files())[1].mask, null);
  });
  await check('one that is not kept is said, and is not shown as if it were', async () => {
    turn.noMasks = true;
    await drag([0.4, 0.5], [0.6, 0.5]);
    await page.waitForFunction(() => /The mask was not kept: the disk is full/.test(document.querySelector('.mmc-ds-say').textContent));
    await page.waitForFunction(() => /whole picture counts/.test(document.querySelector('.mmc-ds-desk [role=status]').textContent));
    turn.noMasks = false;
    await page.locator('.mmc-ds-say button', { hasText: 'Dismiss' }).click();
  });
  await check('Delete takes no file out of the set here, and Escape goes back to it', async () => {
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mmc-ds-row');
    assert.equal(await page.locator('.mmc-ds-row').count(), 3);
    assert.equal(await page.locator('.mmc-ds-hasmask').count(), 1);
    assert.equal(await page.locator('.mmc-ds-row .mmc-ds-shade').count(), 1);
    // Both have come: the picture, and over it what dims it.
    await page.waitForFunction(() => [...document.querySelectorAll('.mmc-ds-row .mmc-ds-thumb')][0].querySelectorAll('img').length === 2
      && [...document.querySelectorAll('.mmc-ds-row img, .mmc-ds-big img')].every((one) => one.complete && one.naturalWidth));
    await shot(page, 'masked-list');
    await page.locator('.mmc-ds-shader').click();
    assert.equal(await page.locator('.mmc-ds-row .mmc-ds-shade').count(), 0);
    await page.locator('.mmc-ds-shader').click();
    await page.locator('.mmc-ds-filter', { hasText: 'Without a mask' }).click();
    assert.equal(await page.locator('.mmc-ds-row').count(), 1);
    await page.locator('.mmc-ds-filter', { hasText: 'All' }).first().click();
  });
  await check('a crop, and a part added as another picture, both keep the mask', async () => {
    await row(page, 0).locator('.mmc-ds-meta').click();
    const crop = () => page.locator('.mmc-ds-panel button', { hasText: /^(Crop|Change the crop)$/ }).click();
    await crop();
    await page.waitForFunction(() => /Whole picture/.test(document.querySelector('.mmc-crop .mmc-trim-read')?.textContent));
    await page.locator('.mmc-crop .mmc-seg-opt', { hasText: '1:1' }).click();
    await page.locator('.mmc-crop button', { hasText: 'Add as another' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 4);
    await settle(page);
    const held = await files();
    assert.deepEqual([held[0].crop, held[3].mask, held[3].file, held[3].crop !== null], [null, first, held[0].file, true]);
    await row(page, 3).locator('.mmc-ds-thumb').dblclick();
    await ready();
    // The same disc in a narrower picture is more of it.
    assert.ok(await counts() > 18, `${await counts()} %`);
    await page.keyboard.press('Escape');
    await undo(page);
    await settle(page);
    assert.equal((await files()).length, 3);
  });
  await check('a folder brings its masks, by either name, and one of no picture is said', async () => {
    const mask = (await disc({ around: BLACK })).toString('base64');
    await page.evaluate((mask) => {
      const bytes = Uint8Array.from(atob(mask), (one) => one.charCodeAt(0)), data = new DataTransfer();
      for (const [name, body] of [['d4.png', 'x'], ['d4-masklabel.png', bytes], ['a1-masklabel.png', bytes], ['zz-masklabel.png', bytes], ['d4.txt', 'A disc.']]) {
        data.items.add(new File([body], name, { type: name.endsWith('txt') ? 'text/plain' : 'image/png' }));
      }
      document.querySelector('.mmc-bn-over').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    }, mask);
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 4);
    await settle(page);
    const said = await page.locator('.mmc-ds-say').textContent(), held = await files();
    assert.match(said, /1 files added, 1 with a caption\. Masks put on pictures: 2\. Masks without a picture of their name: zz-masklabel\.png/);
    assert.deepEqual([held[3].file.endsWith('d4.png'), held[3].mask === held[0].mask, held[3].mask !== null], [true, true, true]);
  });
  await check('the export says what becomes of them', async () => {
    await page.locator('.mmc-bn-bar button', { hasText: 'Export' }).click();
    await page.waitForFunction(() => /Masks: 2\. Each lies beside its picture/.test(document.querySelector('.mmc-ds-panel')?.textContent));
    await page.locator('.mmc-ds-panel select').nth(1).selectOption('ai-toolkit');
    await page.waitForFunction(() => /Masks: 2\. In a folder of their own\. 1 pictures without one/.test(document.querySelector('.mmc-ds-panel')?.textContent));
  });
  await check('closing waits for a stroke, and a narrow window holds the view', async () => {
    await page.locator('.mmc-bn-bar button', { hasText: 'Export' }).click();
    await page.setViewportSize({ width: 800, height: 800 });
    await row(page, 1).locator('.mmc-ds-thumb').dblclick();
    await ready();
    await shot(page, 'mask-narrow');
    assert.equal(await page.evaluate(() => document.querySelector('.mmc-ds').scrollWidth <= innerWidth), true);
    await page.keyboard.press('b');
    await drag([0.4, 0.5], [0.6, 0.5]);
    await page.locator('.mmc-ds .mmc-close').click();
    await page.waitForFunction(() => globalThis.shut);
    assert.notEqual((await files())[1].mask, null);
  });
});
