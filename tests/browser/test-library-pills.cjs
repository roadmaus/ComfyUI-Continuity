// Browser checks for the prompt library in the prompt box: the `/` menu, and
// the pills an entry's words are drawn as (PromptBox.pill). prompt.js is loaded
// from this checkout into a headless page with ComfyUI's api and app stubbed;
// the library route answers with the shipped entries, late, refused or never.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://localhost:5999';
const families = execFileSync('python3', ['-c',
  'import sys; sys.path.insert(0, "tests"); import layout; sys.stdout.write(layout.catalog_json())'],
  { cwd: root, encoding: 'utf8' }).replace(/\}[^}]*$/, '}');
const shipped = JSON.parse(fs.readFileSync(path.join(root, 'creator/prompts/library/library.json'), 'utf8'));
const held = JSON.stringify({ settings: {}, marks: {}, presets: [],
  categories: shipped.categories.map((kind) => ({ ...kind, origin: 'builtin' })),
  entries: [{ id: 'my.riso', category: 'style', title: 'Riso print', prompt: 'Two-colour risograph print, coarse halftone', tags: [], origin: 'user' },
    ...shipped.entries.map((item) => ({ ...item, origin: 'builtin', pinned: false, uses: 0,
      ...(item.id === 'clothing.wool-coat' ? { preview: { stamp: '1' } } : {}) }))] });
const picture = fs.readdirSync(path.join(root, 'web/creator/presets/atlas')).find((name) => name.endsWith('.webp'));
const entry = (id) => shipped.entries.find((item) => item.id === id);
const apiStub = `
const ok = (body) => new Response(body, { status: 200 });
export const api = {
  async fetchApi(url) {
    if (url.startsWith('/continuity/families')) return ok(${JSON.stringify(families)});
    if (url === '/continuity/library') {
      if (globalThis.libraryIs === 'stalled') return new Promise(() => {});
      if (globalThis.libraryIs === 'refused') return new Response('404: Not Found', { status: 404 });
      return ok(${JSON.stringify(held)});
    }
    return ok('{}');
  },
  apiURL: (u) => u, getUserData: async () => new Response('{}', { status: 404 }), storeUserData: async () => {},
  addEventListener() {}, removeEventListener() {},
};`;
const appStub = 'export const app = { graph: { _nodes: [] }, extensionManager: { setting: { get() {} } }, ui: { settings: { getSettingValue() {} } } };';
const results = [];
async function check(name, fn) { await fn(); results.push(name); }

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, headless: true });
  const context = await browser.newContext({ viewport: { width: 900, height: 700 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const errors = [];
  let page;
  async function open({ library = 'there', prompt = '', casts = false } = {}) {
    await page?.close();
    page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => {
      const { pathname } = new URL(route.request().url());
      const js = (body) => route.fulfill({ contentType: 'text/javascript', body });
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
      if (pathname === '/scripts/api.js') return js(apiStub);
      if (pathname === '/scripts/app.js') return js(appStub);
      if (pathname === '/continuity/library/preview') return route.fulfill({ contentType: 'image/webp', body: fs.readFileSync(path.join(root, 'web/creator/presets/atlas', picture)) });
      const file = path.join(root, pathname.replace('/ext/', ''));
      if (pathname.startsWith('/ext/web/') && fs.existsSync(file)) {
        return route.fulfill({ contentType: file.endsWith('.js') ? 'text/javascript' : 'image/webp', body: fs.readFileSync(file) });
      }
      return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(ORIGIN);
    await page.evaluate(async ({ library, prompt, casts }) => {
      globalThis.libraryIs = library;
      const { PromptBox } = await import('/ext/web/creator/prompt.js');
      const { installStyles } = await import('/ext/web/creator/styles.js');
      installStyles();
      document.documentElement.classList.add('mmc-force-dark');
      const state = { prompt, assets: [] };
      const doors = [];
      const box = new PromptBox({ getState: () => state, onInput: (text) => { state.prompt = text; }, attachBlocked: () => null,
        getCast: () => [{ handle: 'anna', takes: 'person', from: [] }],
        castStyle: casts ? () => 'look' : null, openLibrary: (...door) => doors.push(door) });
      Object.assign(globalThis, { box, state, doors });
      const host = document.createElement('div');
      host.className = 'mmc-root';
      host.style.cssText = 'position:absolute;left:60px;top:330px;width:640px;padding:16px';
      host.append(box.frame);
      document.body.style.background = '#111';
      document.body.append(host);
      box.setValue(prompt);
    }, { library, prompt, casts });
    await page.waitForTimeout(400);
  }
  const text = () => page.evaluate(() => state.prompt);
  const rows = () => page.evaluate(() => [...document.querySelectorAll('.mmc-mention-row .mmc-mention-handle')].map((row) => row.textContent));
  const pills = () => page.evaluate(() => [...document.querySelectorAll('.mmc-lib-pill')].map((pill) => pill.querySelector('.mmc-lib-pill-title').textContent));
  const type = async (words) => { await page.evaluate(() => box.root.focus()); await page.keyboard.press('ControlOrMeta+ArrowDown'); await page.keyboard.type(words); await page.waitForTimeout(250); };
  const pick = (title) => page.locator('.mmc-mention-row', { hasText: title }).first().click();
  const act = (label) => page.locator('.mmc-lib-act', { hasText: label }).click();
  const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
  const coat = entry('clothing.wool-coat'), denim = entry('clothing.denim-jacket'), sun = entry('lighting.golden-hour');
  const said = (item) => item.prompt.replace(/[.]$/, '');
  const inside = (item) => said(item)[0].toLowerCase() + said(item).slice(1);

  for (const library of ['stalled', 'refused', 'there']) {
    await check(`the shipped styles are found with the library ${library}`, async () => {
      await open({ library });
      await type('/clay');
      assert.ok((await rows()).some((row) => /^claymation/i.test(row)), String(await rows()));
    });
  }
  await check('slash lists every category of the library', async () => {
    await open();
    await type('/');
    assert.deepEqual(await rows(), ['Style', 'Clothing', 'Pose', 'Expression', 'Camera', 'Lighting', 'Location', 'Cast', 'References']);
    await shot('menu');
  });
  await check('a box that cannot cast still lists looks, and takes one as words', async () => {
    await pick('Style');
    await page.waitForTimeout(400);
    assert.ok((await rows()).length > 30);
    await pick('Riso print');
    assert.equal((await pills())[0], 'Riso print');
    assert.ok((await text()).startsWith('Two-colour risograph print, coarse halftone'));
  });
  await check('an entry goes in after a word that leads into it, as a pill', async () => {
    await open();
    await type('She waits at the gate wearing /coat');
    await pick(coat.title);
    assert.equal(await text(), `She waits at the gate wearing ${inside(coat)} `);
    assert.deepEqual(await pills(), [coat.title]);
  });
  await check('and the writing goes on after it', async () => {
    await page.keyboard.type('and smiles. /golden');
    await page.waitForTimeout(250);
    await pick(sun.title);
    assert.equal((await text()).trim(), `She waits at the gate wearing ${inside(coat)} and smiles. Lighting: ${said(sun)}.`);
    assert.deepEqual(await pills(), [coat.title, sun.title]);
    await shot('closed');
  });
  await check('a press opens a pill onto its words, and closes it', async () => {
    const before = await text();
    await page.locator('.mmc-lib-pill-name').first().click();
    assert.equal(await page.locator('.mmc-lib-pill-words').first().textContent(), coat.prompt);
    await shot('open');
    assert.equal(await page.evaluate(() => box.getValue()), before);
    await page.locator('.mmc-lib-pill-name').first().click();
    assert.equal(await page.locator('.mmc-lib-pill-words').count(), 0);
  });
  await check('it is changed for another of its category, in place', async () => {
    await page.locator('.mmc-lib-pill-swap').first().click();
    await page.waitForTimeout(100);
    await shot('swap');
    const listed = await rows();
    assert.ok(!listed.includes(coat.title) && listed.includes(denim.title) && !listed.includes(sun.title), String(listed));
    await page.keyboard.type('denim');
    await page.keyboard.press('Enter');
    assert.equal((await text()).trim(), `She waits at the gate wearing ${inside(denim)} and smiles. Lighting: ${said(sun)}.`);
  });
  await check('it is dragged to another place in the sentence', async () => {
    await open({ prompt: `She waits at the gate. Lighting: ${said(sun)}. He leaves.` });
    const from = await page.locator('.mmc-lib-pill-title').boundingBox();
    const to = await page.evaluate(() => { const range = document.createRange(); const node = [...box.root.childNodes].find((one) => one.nodeValue?.includes('He leaves'));
      range.setStart(node, node.nodeValue.length); range.setEnd(node, node.nodeValue.length); const rect = range.getBoundingClientRect(); return { x: rect.right, y: rect.top + rect.height / 2 }; });
    await page.mouse.move(from.x + 20, from.y + 6);
    await page.mouse.down();
    await page.mouse.move(to.x - 30, to.y, { steps: 4 });
    await page.mouse.move(to.x - 1, to.y, { steps: 4 });
    assert.equal(await page.locator('.mmc-lib-drop').count(), 1);
    await shot('drag');
    await page.mouse.up();
    assert.equal((await text()).trim(), `She waits at the gate. He leaves. Lighting: ${said(sun)}.`);
    assert.equal(await page.locator('.mmc-lib-drop').count(), 0);
    assert.equal(await page.locator('.mmc-lib-pill-words').count(), 0, 'the drag must not also open it');
  });
  await check('Escape puts a lifted pill back', async () => {
    const before = await text();
    const from = await page.locator('.mmc-lib-pill-title').boundingBox();
    await page.mouse.move(from.x + 20, from.y + 6);
    await page.mouse.down();
    await page.mouse.move(80, 360, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await text(), before);
    assert.equal(await page.locator('.lifted').count(), 0);
  });
  await check('a copy of a pill is its words, and a paste is a pill again', async () => {
    const before = (await text()).trim();
    await page.evaluate(() => box.root.focus());
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+x');
    assert.equal(await text(), '');
    await page.keyboard.press('ControlOrMeta+v');
    assert.equal((await text()).trim(), before);
    assert.deepEqual(await pills(), [sun.title]);
  });
  await check('Backspace takes a pill out whole', async () => {
    await open({ prompt: `Lighting: ${said(sun)}. ` });
    await type('');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    assert.equal(await text(), '');
  });
  await check('its words can be edited in place, and are then nobody\'s', async () => {
    await open({ prompt: `She waits. Lighting: ${said(sun)}. He leaves.` });
    await page.locator('.mmc-lib-pill-swap').click();
    await act('Edit the words here');
    assert.deepEqual(await pills(), []);
    await page.keyboard.press('Backspace');
    await page.keyboard.type(' and fog.');
    assert.equal(await text(), `She waits. Lighting: ${said(sun)} and fog. He leaves.`);
  });
  await check('it is taken out, and leaves the sentences as they were', async () => {
    await open({ prompt: `She waits. Lighting: ${said(sun)}. He leaves.` });
    await page.locator('.mmc-lib-pill-swap').click();
    await act('Take it out');
    assert.equal(await text(), 'She waits. He leaves.');
  });
  await check('a style is swapped at the front', async () => {
    await open({ prompt: 'Two-colour risograph print, coarse halftone, she waits.' });
    assert.deepEqual(await pills(), ['Riso print']);
    await page.locator('.mmc-lib-pill-swap').click();
    await page.waitForTimeout(300);
    await page.keyboard.type('claymation');
    await page.keyboard.press('Enter');
    assert.match(await text(), /^Claymation.*, she waits\.$/);
    assert.equal((await pills()).length, 1);
    await shot('style');
  });
  await check('the library opens on the pill\'s own category', async () => {
    await open({ prompt: `Lighting: ${said(sun)}.` });
    await page.locator('.mmc-lib-pill-swap').click();
    await act('Library');
    assert.deepEqual(await page.evaluate(() => doors), [['style', 'lighting']]);
  });
  await check('nothing threw', async () => assert.deepEqual(errors, []));
  for (const name of results) console.log(`ok - ${name}`);
  console.log(`${results.length} checks passed`);
  await browser.close();
})().catch((error) => { for (const name of results) console.log(`ok - ${name}`); console.error(error); process.exit(1); });
