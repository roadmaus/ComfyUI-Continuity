// Browser checks for the preset library's own tabs: the folders beside the cards,
// filing a preset, and reopening where it was left. presetlib.js is loaded from
// this checkout into a headless page with ComfyUI's api and app stubbed; the
// stored presets are a small index kept in the page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://localhost:5997';
const families = execFileSync('python3', ['-c',
  'import sys; sys.path.insert(0, "tests"); import layout; sys.stdout.write(layout.catalog_json())'],
  { cwd: root, encoding: 'utf8' }).replace(/\}[^}]*$/, '}');
const covers = path.join(root, 'web/creator/presets/covers');
const pictures = fs.readdirSync(covers).filter((name) => name.endsWith('.webp'));

const body = (arch, aspect) => ({ look: { aspect }, weights: { arch, quality: 'quality', models: {} }, prompt: { prompt: 'A lighthouse at dusk' } });
const stills = [['Harbour at night', 'krea2', '16:9', 'Ads/Spring'], ['Portrait, window light', 'krea2', '9:16', 'Ads'],
  ['Product on stone', 'qwen21', '1:1', ''], ['Rain street', 'krea2', '21:9', ''], ['Book cover', 'ideogram4', '2:3', 'Books'],
  ...Array.from({ length: 14 }, (_, n) => [`Study ${n + 1}`, n % 2 ? 'krea2' : 'qwen21', n % 3 ? '3:2' : '4:5', ''])];
const index = [
  ...stills.map(([name, arch, aspect, folder], n) => ({ id: `still${n}`, name, scope: 'prestage', note: '', folder, starred: n === 0,
    sections: ['look', 'weights', 'prompt'], facts: { arch, aspect, quality: 'quality' }, canvas: { aspect },
    cover: n === 2 ? null : { path: `${n}.png [output]`, kind: 'image', mtime: 1 }, created: 1.76e12, updated: 1.76e12 })),
  { id: 'piece0', name: 'Three shots at sea', scope: 'piece', note: '', folder: '', starred: false, sections: ['look', 'strip'],
    facts: { shots: 3, passes: 2, seconds: 15, aspect: '16:9', route: 'auto', family: 'h3' }, frames: [],
    lane: { runs: [{ blocks: [{ at: 0, seconds: 5 }, { at: 1, seconds: 4 }] }, { blocks: [{ at: 2, seconds: 6 }] }] }, cover: null, created: 1.76e12, updated: 1.76e12 },
  { id: 'anna', name: 'anna', scope: 'cast', note: '', folder: '', starred: false, sections: ['cast'], portrait: 'a.png', blurb: 'A lighthouse keeper in her sixties.',
    facts: { takes: 'person', pictures: 2, clips: 0, mods: [], described: true, loras: 0, features: 0 }, cover: null, created: 1.76e12, updated: 1.76e12 },
  { id: 'boat', name: 'boat', scope: 'cast', note: '', folder: '', starred: false, sections: ['cast'],
    facts: { takes: 'object', pictures: 0, clips: 0, mods: [], described: true, loras: 0, features: 0 }, cover: null, created: 1.76e12, updated: 1.76e12 },
];
const apiStub = `
const ok = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
const files = globalThis.files = { 'continuity.presets.json': { version: 1, presets: ${JSON.stringify(index)} } };
export const api = {
  async fetchApi(url) {
    if (url.startsWith('/continuity/families')) return ok(${JSON.stringify(families)});
    if (url === '/continuity/library') return ok({ settings: { family: '', save: 'auto' }, marks: {}, presets: [], categories: [], entries: [] });
    if (url === '/continuity/library/families') return ok({ families: [], quickest: null });
    return ok('{}');
  },
  apiURL: (u) => u,
  getUserData: async (name) => (files[name] ? ok(files[name]) : /preset/.test(name) && !/styles/.test(name)
    ? ok({ data: ${JSON.stringify(body('krea2', '16:9'))} }) : new Response('{}', { status: 404 })),
  storeUserData: async (name, data) => { files[name] = typeof data === 'string' ? JSON.parse(data) : data; return new Response('{}'); },
  addEventListener() {}, removeEventListener() {},
};`;
const appStub = 'export const app = { graph: { _nodes: [] }, extensionManager: { setting: { get() {} } }, ui: { settings: { getSettingValue() {} } } };';
const results = [];
async function check(name, fn) { await fn(); results.push(name); }

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  let page;
  async function open({ scope = 'prestage', width = 1600, target = true } = {}) {
    await page?.close();
    page = await context.newPage();
    await page.setViewportSize({ width, height: 1000 });
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => errors.push(error.stack));
    await page.route('**/*', (route) => {
      const { pathname, search } = new URL(route.request().url());
      const js = (text) => route.fulfill({ contentType: 'text/javascript', body: text });
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
      if (pathname === '/scripts/api.js') return js(apiStub);
      if (pathname === '/scripts/app.js') return js(appStub);
      const file = path.join(root, pathname.replace('/ext/', ''));
      if (pathname.startsWith('/ext/web/') && fs.existsSync(file)) {
        return route.fulfill({ contentType: file.endsWith('.js') ? 'text/javascript' : 'image/webp', body: fs.readFileSync(file) });
      }
      const n = decodeURIComponent(pathname + search).match(/(\d+)\.png/);
      if (n || /a\.png/.test(search)) {
        return route.fulfill({ contentType: 'image/webp', body: fs.readFileSync(path.join(covers, pictures[Number(n?.[1] ?? 0) % pictures.length])) });
      }
      return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(ORIGIN);
    await page.evaluate(async ({ scope, target }) => {
      const { openPresetLibrary } = await import('/ext/web/creator/presetlib.js');
      const { installStyles } = await import('/ext/web/creator/styles.js');
      installStyles();
      document.documentElement.classList.add('mmc-force-dark');
      document.body.style.background = '#111';
      openPresetLibrary({ target: target ? { scope, label: 'Pre-stage', family: () => 'h3', arch: () => 'krea2',
        capture: () => ({ data: { look: { aspect: '1:1' } }, defaultName: 'New one' }), words: () => ({ style: '', words: '' }), apply() {} } : null });
    }, { scope, target });
    await page.waitForTimeout(500);
  }
  const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
  const folders = () => page.evaluate(() => [...document.querySelectorAll('.mmc-gal-folder')].map((row) =>
    [row.querySelector('.mmc-gal-folder-name').textContent, row.querySelector('.mmc-gal-folder-n').textContent].join(' ').trim()));
  const cards = () => page.evaluate(() => [...document.querySelectorAll('.mmc-preset-name')].map((node) => node.textContent));
  const picked = () => page.evaluate(() => document.querySelector('.mmc-preset-card[aria-selected=true] .mmc-preset-name')?.textContent ?? null);
  const folder = (name) => page.locator('.mmc-gal-folder', { hasText: name }).first();
  const card = (name) => page.locator('.mmc-preset-card', { hasText: name }).first();
  const settle = () => page.waitForTimeout(250);

  await check('the sidebar lists starred, yours, the models and the folders', async () => {
    await open();
    const rows = await folders();
    for (const row of ['Starred 1', `Yours ${stills.length}`, 'Ads 2', 'Spring 1', 'Books 1']) assert.ok(rows.includes(row), `${row} in ${rows}`);
    assert.ok(rows.some((row) => /^Krea 2/.test(row)), String(rows));
    assert.deepEqual(await page.locator('.mmc-preset-group').allTextContents(), ['Yours', 'Built-in', 'Without a picture']);
    await shot('prestage');
  });
  await check('the panel is never empty beside a full grid', async () => {
    assert.equal(await picked(), 'Harbour at night');
    assert.match(await page.locator('.mmc-preset-apply').textContent(), /Apply to Pre-stage/);
  });
  await check('a card has the shape of its picture, and one without any is a tile of words', async () => {
    const off = await page.evaluate(() => [...document.querySelectorAll('img.mmc-preset-cover')].filter((image) => image.naturalWidth).map((image) => {
      const box = image.closest('.mmc-preset-hero').getBoundingClientRect();
      return Math.abs(box.width / box.height - image.naturalWidth / image.naturalHeight) / (image.naturalWidth / image.naturalHeight);
    }));
    assert.ok(off.length > 5 && off.every((far) => far < 0.05), String(off));
    const plain = page.locator('.mmc-preset-holder.plain').first();
    assert.equal(await plain.locator('.mmc-preset-hero').count(), 0);
    assert.ok(await plain.locator('.mmc-preset-facts').textContent());
  });
  await check('a folder holds what is filed under it', async () => {
    await folder('Ads').click(); await settle();
    assert.deepEqual(await cards(), ['Harbour at night', 'Portrait, window light']);
  });
  await check('typing a folder files the preset, and makes the folder', async () => {
    await folder('All').click(); await card('Product on stone').click(); await settle();
    await page.locator('.mmc-preset-folder input').fill(' Shop / Stone ');
    await page.keyboard.press('Enter'); await settle();
    assert.ok((await folders()).includes('Stone 1'));
    const row = await page.evaluate(() => files['continuity.presets.json'].presets.find((one) => one.id === 'still2'));
    assert.equal(row.folder, 'Shop/Stone');
    assert.equal(row.updated, 1.76e12);
  });
  await check('dropping a card on a folder files it, and on All takes it out', async () => {
    await page.locator('.mmc-preset-holder', { hasText: 'Rain street' }).dragTo(folder('Books')); await settle();
    assert.ok((await folders()).includes('Books 2'));
    await page.locator('.mmc-preset-holder', { hasText: 'Rain street' }).dragTo(folder('All')); await settle();
    assert.ok((await folders()).includes('Books 1'));
  });
  await check('it reopens on the shelf, the preset and the place it was left on', async () => {
    await folder('Yours').click(); await settle();
    await card('Study 12').scrollIntoViewIfNeeded();
    await card('Study 12').click(); await settle();
    const top = await page.evaluate(() => { const grid = document.querySelector('.mmc-preset-grid'); grid.scrollTop = grid.scrollHeight; return grid.scrollTop; });
    assert.ok(top > 100, String(top));
    await page.locator('.mmc-close').click();
    await open();
    assert.equal(await page.locator('.mmc-gal-folder[aria-pressed=true] .mmc-gal-folder-name').textContent(), 'Yours');
    assert.equal(await picked(), 'Study 12');
    assert.ok(await page.evaluate(() => document.querySelector('.mmc-preset-grid').scrollTop) > 100);
  });
  await check('a preset of settings alone says what it sets, not that it has no shots', async () => {
    await page.locator('.mmc-tab', { hasText: 'Shot' }).click(); await settle();
    await shot('shot');
    await page.locator('.mmc-tab', { hasText: 'Piece' }).click(); await settle();
    const facts = await page.locator('.mmc-preset-facts').allTextContents();
    assert.ok(facts.length > 3 && !facts.some((line) => /^0 shots/.test(line)), String(facts));
  });
  await check('every tab keeps a shelf of its own, and saving shows what was saved', async () => {
    await page.locator('.mmc-tab', { hasText: 'Piece' }).click(); await settle();
    assert.equal(await page.locator('.mmc-gal-folder[aria-pressed=true] .mmc-gal-folder-name').textContent(), 'All');
    await shot('piece');
    await page.locator('.mmc-tab', { hasText: 'Pre-stage' }).click(); await settle();
    await folder('Books').click(); await settle();
    await page.locator('.mmc-upload').click(); await settle();
    assert.equal(await picked(), 'New one');
  });
  await check('the cast is sorted by what it is, beside its saved references', async () => {
    await page.locator('.mmc-tab', { hasText: 'Cast' }).click(); await settle();
    const rows = await folders();
    assert.ok(rows.includes('People 1') && rows.includes('Objects 1'), String(rows));
    await shot('cast');
    await card('@anna').click(); await settle();
    assert.equal(await page.locator('.mmc-cast-sheet').isVisible(), false);
    assert.match(await page.locator('.mmc-preset-insp').textContent(), /@anna/);
    await folder('Saved references').click(); await settle();
    assert.equal(await page.locator('.mmc-preset-grid .mmc-mod-panel').isVisible(), true);
    assert.equal(await page.locator('.mmc-preset-insp').isVisible(), false);
    await shot('references');
    await folder('All').click(); await settle();
    await card('@anna').dblclick(); await settle();
    await shot('member');
    assert.equal(await page.locator('.mmc-gal-side').isVisible(), false);
  });
  await check('the Library tab has the same sidebar', async () => {
    await open({ scope: 'piece' });
    await page.locator('.mmc-tab', { hasText: 'Library' }).click(); await page.waitForTimeout(700);
    assert.equal(await page.locator('.mmc-gal-side').isVisible(), true);
    assert.ok((await folders()).some((row) => /^Style 9\d\d/.test(row)));
  });
  await check('narrow, the folders fold into a button and nothing runs off the side', async () => {
    await open({ width: 700 });
    assert.equal(await page.locator('.mmc-gal-side').isVisible(), false);
    await shot('narrow');
    await page.locator('.mmc-gal-menu').click();
    assert.equal(await page.locator('.mmc-gal-side').isVisible(), true);
    assert.ok(await page.evaluate(() => { const modal = document.querySelector('.mmc-modal'); return modal.scrollWidth <= modal.clientWidth; }));
  });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log(`${results.length} checks passed`);
})().catch((error) => { console.error(`after: ${results.at(-1)}`); console.error(error); process.exit(1); });
