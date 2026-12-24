// Browser checks for the Dataset bench: making a set, adding files, saying who
// is in them, typing captions, undoing, and two tabs on one set. dataset.js is
// loaded from this checkout into headless pages with ComfyUI's api and app
// stubbed. The store behind them is the real one: creator/dataset.py, in a
// python3 process on a temporary folder, which outlives a page's reload.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { execFileSync, spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://localhost:5997';
const families = execFileSync('python3', ['-c',
  'import sys; sys.path.insert(0, "tests"); import layout; sys.stdout.write(layout.catalog_json())'],
  { cwd: root, encoding: 'utf8' }).replace(/\}[^}]*$/, '}');
const STORE = `
import json, sys, tempfile
sys.path.insert(0, "tests")
import layout
dataset = layout.load("crop", "dataset").dataset
root = tempfile.mkdtemp(prefix="dataset-bench-")
for line in sys.stdin:
    door, given = json.loads(line)
    try:
        if door == "list": answer = [200, {"sets": dataset.listing(root), "models": dataset.models()}]
        elif door == "set": answer = [200, {"set": dataset.load(root, given["id"]), "facts": {}, "gone": [], "models": dataset.models()}]
        elif door == "save": answer = [200, dataset.save(root, given["set"])]
        else: answer = [200, dataset.remove(root, given["id"])]
    except dataset.Conflict as problem: answer = [409, {"error": str(problem)}]
    except dataset.Missing as problem: answer = [404, {"error": str(problem)}]
    except ValueError as problem: answer = [400, {"error": str(problem)}]
    print("@@" + json.dumps(answer), flush=True)
`;
const store = spawn('python3', ['-u', '-c', STORE], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = [];
readline.createInterface({ input: store.stdout }).on('line', (line) => { if (line.startsWith('@@')) waiting.shift()(JSON.parse(line.slice(2))); });
const ask = (door, given = {}) => new Promise((done) => { waiting.push(done); store.stdin.write(`${JSON.stringify([door, given])}\n`); });

const apiStub = `
const ok = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
export const api = {
  async fetchApi(url, options) {
    if (url.startsWith('/continuity/families')) return ok(${JSON.stringify(families)});
    if (url.startsWith('/continuity/dataset/')) return fetch(url, options);
    if (url === '/upload/image') { const file = options.body.get('image'); return ok({ name: file.name, subfolder: options.body.get('subfolder') }); }
    if (url.startsWith('/continuity/assets')) return ok({ assets: globalThis.shelf ?? [], folders: [] });
    if (url.startsWith('/continuity/probe')) return ok({ has_audio: true, duration: 8, width: 64, height: 48 });
    return ok('{}');
  },
  apiURL: (u) => u, getUserData: async () => new Response('{}', { status: 404 }), storeUserData: async () => new Response('{}'),
  addEventListener() {}, removeEventListener() {},
};`;
const appStub = 'export const app = globalThis.comfy = { graph: { _nodes: [] }, extensionManager: { setting: { get() {} } }, ui: { settings: { getSettingValue() {} } } };';
const atlas = path.join(root, 'web/creator/presets/atlas');
const pictures = fs.readdirSync(atlas).filter((name) => name.endsWith('.webp')).slice(0, 5);
const results = [];
async function check(name, fn) { await fn(); results.push(name); }

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  let broken = false;
  async function tab() {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const js = (body) => route.fulfill({ contentType: 'text/javascript', body });
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
      if (url.pathname === '/scripts/api.js') return js(apiStub);
      if (url.pathname === '/scripts/app.js') return js(appStub);
      if (url.pathname.startsWith('/continuity/dataset/')) {
        const door = url.pathname.split('/').pop();
        if (broken && door === 'save') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"the disk is full"}' });
        const [status, body] = await ask(door, route.request().postDataJSON() ?? Object.fromEntries(url.searchParams));
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      }
      if (url.pathname === '/continuity/thumb' || url.pathname === '/view') {
        const name = url.searchParams.get('filename') || '';
        return route.fulfill({ contentType: 'image/webp', body: fs.readFileSync(path.join(atlas, pictures[(name.match(/\d+/)?.[0] ?? 0) % pictures.length])) });
      }
      const file = path.join(root, url.pathname.replace('/ext/', ''));
      if (url.pathname.startsWith('/ext/web/') && fs.existsSync(file)) {
        return route.fulfill({ contentType: file.endsWith('.js') ? 'text/javascript' : 'image/webp', body: fs.readFileSync(file) });
      }
      return route.fulfill({ status: 404, body: '' });
    });
    await start(page);
    return page;
  }
  async function start(page) {
    await page.goto(ORIGIN);
    await page.evaluate(async () => {
      const { openDataset } = await import('/ext/web/creator/dataset.js');
      const { installStyles } = await import('/ext/web/creator/styles.js');
      installStyles();
      document.documentElement.classList.add('mmc-force-dark');
      document.body.style.background = '#111';
      globalThis.graphKeys = [];
      window.addEventListener('keydown', (event) => graphKeys.push(event.key));
      globalThis.wentBack = 0;
      globalThis.openBench = () => { globalThis.shut = false; openDataset({ back: () => { globalThis.wentBack += 1; } }).then(() => { globalThis.shut = true; }); };
      openBench();
    });
    await page.waitForFunction(() => document.querySelector('.mmc-ds-list, .mmc-ds-start, .mmc-ds-shelf'));
  }
  const drop = (page, names) => page.evaluate((names) => {
    const data = new DataTransfer();
    for (const [name, type] of names) data.items.add(new File(['x'], name, { type }));
    document.querySelector('.mmc-bn-over').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, names);
  const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `dataset-${name}.png`) }); };
  const row = (page, at) => page.locator('.mmc-ds-row').nth(at);
  const text = (page, at) => row(page, at).locator('.mmc-ds-text');
  const count = (page) => page.locator('.mmc-ds-done').textContent();
  const saved = async (id) => (await ask('set', { id }))[1].set;
  const settle = (page) => page.waitForTimeout(900);
  const undo = (page) => page.keyboard.press('Control+z');

  let page = await tab();
  await check('an empty shelf offers a new set', async () => {
    assert.match(await page.locator('.mmc-ds-shelf').textContent(), /No sets yet/);
    assert.equal(await page.locator('.mmc-ds-new .mmc-add').isDisabled(), true);
    await shot(page, 'new');
  });
  await check('a set is made and opens empty', async () => {
    await page.locator('.mmc-ds-new input[type=text]').fill('Mara and Teo');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.mmc-ds-start');
    assert.equal((await saved('mara-and-teo')).teaches, 'people');
    await shot(page, 'empty');
  });
  await check('dropped files land, and what is no file for a set is said', async () => {
    await drop(page, [['a1.png', 'image/png'], ['b2.mp4', 'video/mp4'], ['c3.wav', 'audio/wav'], ['d4.png', 'image/png'], ['notes.txt', 'text/plain']]);
    await page.waitForSelector('.mmc-ds-row');
    assert.equal(await page.locator('.mmc-ds-row').count(), 4);
    assert.match(await page.locator('.mmc-ds-say').textContent(), /Not added: notes\.txt/);
    assert.equal(await count(page), '0 of 4 captioned');
  });
  await check('somebody new is named, and is in the file that was selected', async () => {
    await row(page, 0).locator('.mmc-ds-meta').click();
    await page.locator('.mmc-ds-panel button', { hasText: 'Somebody new' }).click();
    const fields = page.locator('.mmc-ds-pop input');
    assert.equal(await fields.nth(1).inputValue(), 'zwxem');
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
    broken = true;
    await text(page, 4).click();
    await page.keyboard.type('On a full disk.');
    await page.locator('.mmc-close').click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Close again'));
    assert.match(await page.locator('.mmc-ds-say').textContent(), /Not saved: the disk is full/);
    broken = false;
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
    await page.locator('.mmc-ds-new input[type=text]').fill('Riso');
    await page.locator('.mmc-ds-teach', { hasText: 'A style' }).click();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.mmc-ds-start');
    await drop(page, [['r1.png', 'image/png']]);
    await page.waitForSelector('.mmc-ds-row');
    assert.match(await page.locator('.mmc-ds-person').textContent(), /zwxem/);
    await settle(page);
    const style = await saved('riso');
    assert.equal(style.files[0].frame, style.frames[0].id);
    await page.setViewportSize({ width: 820, height: 700 });
    await shot(page, 'narrow');
    const wide = await page.evaluate(() => document.querySelector('.mmc-ds').scrollWidth <= innerWidth);
    assert.equal(wide, true);
  });
  assert.deepEqual(errors, []);
  console.log(results.map((name) => `ok  ${name}`).join('\n'));
  console.log(`${results.length} checks passed`);
  await browser.close();
  store.stdin.end();
})().catch((error) => { console.error(results.map((name) => `ok  ${name}`).join('\n')); console.error(error); store.kill(); process.exit(1); });
