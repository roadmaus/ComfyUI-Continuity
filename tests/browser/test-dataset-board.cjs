// Browser checks for the Dataset bench's board and grid: saying who is in a file
// by where it lies, notes on a marked part of a picture and how they reach
// Stagehand, 300 files under a moving window, and the grid's keys.
const assert = require('node:assert/strict');

const sent = [];
let script = [];

require('./dataset-pages.cjs')(async ({ tab, make, start, ask, drop, shot, saved, settle, undo, turn, check }) => {
  turn.talk = (door, body) => {
    if (door === '/keep') return { session: body.session };
    if (door === '/talks') return { talks: [] };
    if (door === '/memory') return { enabled: true, entries: [], used: 0, cap: 1500, families: [] };
    if (door === '/personas') return { personas: [], attached: '' };
    if (door) return null;
    sent.push(body);
    const next = script.shift();
    const message = { role: 'assistant', content: next ? '' : 'Done.' };
    if (next) message.tool_calls = next(body).map(([name, given], at) => ({ id: `c${sent.length}-${at}`, type: 'function', function: { name, arguments: JSON.stringify(given) } }));
    return { result: { choices: [{ message, finish_reason: 'stop' }], usage: { total_tokens: 7 } } };
  };
  const page = await tab();
  await page.evaluate(() => localStorage.setItem('continuity.refiner', JSON.stringify({ backend: 'remote', remoteModel: 'big' })));
  const look = (name) => page.locator('.mmc-ds-looks button', { hasText: name }).click();
  const tile = (at) => page.locator('.mmc-ds-tile').nth(at);
  const middle = async (one) => { const box = await one.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
  const dragged = async (from, to) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    await page.mouse.move(...to);
    await page.mouse.up();
  };
  await check('a file dropped in a frame is of whoever the frame is for, and one step takes it back', async () => {
    await make(page, 'Mara');
    await drop(page, [['a1.png', 'image/png'], ['b2.mp4', 'video/mp4'], ['c3.png', 'image/png']]);
    await page.waitForSelector('.mmc-ds-row');
    await look('Board');
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-tile img').length === 3);
    assert.equal(await page.locator('.mmc-ds-loose:visible').count(), 3);
    await page.locator('.mmc-ds-tools button[aria-label^="Add a frame"]').click();
    await page.locator('.mmc-ds-pop button', { hasText: 'Somebody new' }).click();
    await page.locator('.mmc-ds-pop input').nth(0).fill('Mara');
    await page.locator('.mmc-ds-pop input').nth(2).fill('woman');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.mmc-ds-frame');
    await page.locator('.mmc-ds-board').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('f');
    await dragged(await middle(tile(0)), await middle(page.locator('.mmc-ds-frame')));
    await settle(page);
    let doc = await saved('mara');
    assert.equal(doc.files[0].frame, doc.frames[0].id);
    assert.equal(await page.locator('.mmc-ds-loose:visible').count(), 2);
    await undo(page);
    await settle(page);
    assert.equal((await saved('mara')).files[0].frame, null);
    await page.keyboard.press('Control+Shift+z');
  });
  await check('dragging the frame takes its files along, and Escape lets go without a change', async () => {
    await settle(page);
    const before = await saved('mara'), box = await tile(0).boundingBox();
    const head = await page.locator('.mmc-ds-frame header').boundingBox();
    const from = [head.x + 8, head.y + head.height / 2];
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 60, from[1] + 30, { steps: 3 });
    assert.equal(Math.round((await tile(0).boundingBox()).x - box.x), 60);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(Math.round((await tile(0).boundingBox()).x - box.x), 0);
    await dragged(from, [from[0] + 60, from[1] + 30]);
    await settle(page);
    const after = await saved('mara');
    assert.equal(after.frames[0].x > before.frames[0].x, true);
    assert.deepEqual([after.files[0].x, after.files[0].y], [before.files[0].x, before.files[0].y]);
    assert.equal(await page.locator('.mmc-ds-board').count(), 1);
  });
  await check('a part of a picture is marked and noted, and the note makes its caption stale', async () => {
    await page.keyboard.press('Control+a');
    await page.locator('.mmc-ds-go').click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written: 9.'));
    await page.locator('.mmc-ds-board').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('f');
    await page.keyboard.press('a');
    const box = await tile(0).boundingBox();
    await dragged([box.x + box.width * 0.6, box.y + box.height * 0.1], [box.x + box.width * 0.95, box.y + box.height * 0.5]);
    await page.keyboard.type('Not Mara. Keep her a stranger.');
    await shot(page, 'board-note');
    await page.keyboard.press('Escape');
    await settle(page);
    const { notes: [note], files } = await saved('mara');
    assert.deepEqual([note.text, note.on.file, note.state], ['Not Mara. Keep her a stranger.', files[0].id, 'waiting']);
    assert.equal(note.on.area.every((side, at) => Math.abs(side - [0.6, 0.1, 0.35, 0.4][at]) < 0.03), true, String(note.on.area));
    assert.equal(await page.locator('.mmc-ds-lines line.waiting').count(), 1);
    await page.waitForFunction(() => document.querySelector('.mmc-ds-jobs').textContent.includes('Rewrite what changed (1)'));
  });
  await check('Send says the note with the marked part as a picture, and its answer turns it grey', async () => {
    script = [() => [['write_captions', { files: ['changed'] }]], (body) => [['answer_note', { note: /- (n\w+), on a marked part/.exec(JSON.stringify(body.messages))[1], answer: 'She is a stranger in all three captions now.' }]]];
    await page.locator('.mmc-ds-noted button').click();
    await page.waitForSelector('.mmc-ds-note.done');
    const first = sent[0].messages.find((message) => message.role === 'user').content;
    assert.equal(first.filter((part) => part.type === 'image_url').length, 1);
    assert.match(first.at(-1).text, /My notes on the set:\n- n\w+, on a marked part of f\w+ a1\.png, picture 1: Not Mara\. Keep her a stranger\./);
    assert.equal(await page.locator('.mmc-ds-note.done p').textContent(), 'She is a stranger in all three captions now.');
    assert.equal(await page.locator('.mmc-ds-noted').count(), 0);
    await page.waitForFunction(() => document.querySelector('.mmc-sh-send').textContent === '↑');
    await shot(page, 'board');
    await page.locator('.mmc-ds-hand').click();
    await page.locator('.mmc-ds-note textarea').fill('Not Mara at all.');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.mmc-ds-note.waiting').count(), 1);
  });
  await check('the grid goes through the files with the arrow keys, and one part is read down all captions', async () => {
    await look('Grid');
    await page.locator('.mmc-ds-cell').nth(0).click();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.mmc-ds-cell.on').count(), 1);
    assert.equal(await page.locator('.mmc-ds-cell').nth(1).evaluate((node) => node.classList.contains('on')), true);
    // A caption in one piece has nothing to read for; one that came apart does.
    const reads = page.locator('.mmc-ds-top > select[aria-label="Read for"]');
    assert.equal(await reads.isVisible(), false);
    await settle(page);
    const held = await saved('mara');
    for (const file of held.files) if (file.captions[held.shown]) file.captions[held.shown].parts = [['who', 'Mara'], ['does', ' waits.']];
    assert.equal((await ask('save', { set: held }))[0], 200);
    await page.reload();
    await start(page);
    await page.waitForSelector('.mmc-ds-cell');
    await reads.selectOption('does');
    assert.deepEqual(await page.evaluate(() => [...CSS.highlights.get('mmc-ds-part')].map(String)), [' waits.', ' waits.', ' waits.']);
    await shot(page, 'grid');
    await look('List');
    assert.equal(await page.evaluate(() => CSS.highlights.get('mmc-ds-part').size), 3);
    await page.locator('.mmc-ds-top > select[aria-label="Read for"]').selectOption('');
  });
  await check('two fingers move the board, a pinch and a mouse wheel zoom it at the pointer, and the Hand drags it', async () => {
    await look('Board');
    const where = () => page.evaluate(() => { const at = new DOMMatrix(getComputedStyle(document.querySelector('.mmc-ds-layer')).transform); return [at.e, at.f, at.a]; });
    // What Chromium sends: a trackpad's wheelDelta is three to one, a notch's is 120.
    const scroll = (given, on = '.mmc-ds-board') => page.evaluate(([given, on]) => {
      const box = document.querySelector('.mmc-ds-board').getBoundingClientRect();
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: box.x + 100, clientY: box.y + 100, ...given });
      document.querySelector(on).dispatchEvent(event);
      return event.defaultPrevented;
    }, [given, on]);
    const rest = () => page.waitForTimeout(250);
    const near = (got, want) => assert.equal(got.every((one, at) => Math.abs(one - want[at]) < 0.01), true, `${got} is not ${want}`);
    // The first drawing after the reload fits the board to its files.
    await rest();
    const [x, y, z] = await where();
    await scroll({ deltaX: 30, deltaY: 12, wheelDeltaX: -90, wheelDeltaY: -36 });
    await scroll({ deltaX: 0, deltaY: 40, wheelDeltaY: -120 });
    // A step in the middle of a swipe that could be a notch is still the swipe.
    await scroll({ deltaX: 0, deltaY: 36, wheelDeltaY: -120 });
    near(await where(), [x - 30, y - 88, z]);
    await rest();
    assert.equal(await scroll({ deltaY: -10, wheelDeltaY: 30, ctrlKey: true }, '.mmc-ds-tools button'), true);
    const pinched = await where();
    near([pinched[2] / z, (100 - pinched[0]) / pinched[2]], [Math.exp(0.1), (100 - x + 30) / z]);
    await rest();
    await scroll({ deltaY: -4.000244140625, wheelDeltaY: 120 });
    near([(await where())[2] / pinched[2]], [1.2]);
    await page.locator('.mmc-ds-board').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('h');
    const before = await where(), from = await middle(tile(0));
    await dragged(from, [from[0] + 50, from[1] - 20]);
    near(await where(), [before[0] + 50, before[1] - 20, before[2]]);
    await shot(page, 'board-hand');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.mmc-ds-tools .on').first().textContent(), 'Select');
    await page.keyboard.press('f');
    await shot(page, 'board-fit');
    await look('List');
  });
  await check('300 files pan smoothly, and only those near the window are in the page', async () => {
    await page.locator('.mmc-ds-crumb').click();
    await make(page, 'Many');
    await drop(page, Array.from({ length: 300 }, (_, at) => [`p${at}.png`, 'image/png']));
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 300);
    await look('Board');
    await page.locator('.mmc-ds-tools button[aria-label^="Tidy"]').click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-tile').length === 300);
    await shot(page, 'board-300');
    const board = await page.locator('.mmc-ds-board').boundingBox();
    const [x, y] = [board.x + board.width / 2, board.y + board.height / 2];
    await page.mouse.move(x, y);
    const pan = async (steps) => {
      await page.evaluate(() => { globalThis.frameTimes = []; let last = performance.now(); const tick = (now) => { frameTimes.push(now - last); last = now; globalThis.ticking = requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      await page.mouse.down({ button: 'middle' });
      for (let at = 1; at <= steps; at += 1) await page.mouse.move(x + Math.sin(at / 9) * 380, y + Math.cos(at / 7) * 300);
      await page.mouse.up({ button: 'middle' });
      return page.evaluate(() => { cancelAnimationFrame(ticking); const all = frameTimes.slice(2).sort((a, b) => a - b); return [all[Math.floor(all.length / 2)], all[Math.floor(all.length * 0.95)], all.length].map(Math.round); });
    };
    const far = await pan(90);
    for (let at = 0; at < 8; at += 1) await page.mouse.wheel(0, -120);
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-tile').length < 120);
    const close = await pan(90);
    console.log(`panning: median and 95th percentile ms per frame, frames: all in view ${far}, close ${close}`);
    assert.equal(far[0] <= 34 && close[0] <= 34, true, `too slow: ${far} and ${close}`);
  });
});
