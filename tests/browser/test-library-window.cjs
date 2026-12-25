// Browser checks for the Library tab of the preset window: the category rail,
// the cards, what is on the shot, and an entry's own page. presetlib.js is
// loaded from this checkout into a headless page with ComfyUI's api and app
// stubbed; the library route is a small library kept in the page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://localhost:5998';
const families = execFileSync('python3', ['-c',
  'import sys; sys.path.insert(0, "tests"); import layout; sys.stdout.write(layout.catalog_json())'],
  { cwd: root, encoding: 'utf8' }).replace(/\}[^}]*$/, '}');
const shipped = JSON.parse(fs.readFileSync(path.join(root, 'creator/prompts/library/library.json'), 'utf8'));
const drawn = { stamp: '1', label: 'Ideogram 4.6', family: 'ideogram', template: 2, seed: 4600, date: '2026-12-16T12:00:00Z' };
const own = { category: 'clothing', tags: ['workwear'], subject: 'any', created: '2026-12-16T12:00:00Z', pinned: false, uses: 3 };
const held = { settings: { family: '', save: 'auto' }, marks: {}, template_version: 2,
  presets: [['object', 'Object on white'], ['figure', 'Reference figure on white'], ['head', 'Head and shoulders on white'],
    ['plate', 'Empty place'], ['scene', 'Reference scene']].map(([id, label]) => ({ id, label })),
  categories: [...shipped.categories.map((kind) => ({ ...kind, origin: 'builtin', aspect: shipped.presets[kind.preview_preset].aspect })),
    { id: 'vehicles', label: 'Vehicles', description: 'Cars and bikes.', preview_preset: 'object', preview_hint: '', attach_mode: 'multi', origin: 'stagehand', aspect: '1:1' }],
  entries: [
    { ...own, id: 'my.utility', title: 'Utility jacket with cargo trousers', prompt: 'A heavy olive canvas utility jacket with four flap pockets and loose charcoal cargo trousers.', origin: 'stagehand', preview: drawn },
    { ...own, id: 'my.raincoat', title: 'Yellow raincoat, rubber boots', prompt: 'A glossy mustard-yellow hooded raincoat and black rubber rain boots.', origin: 'user', render: { state: 'rendering' } },
    { ...own, id: 'my.wagon', category: 'vehicles', title: 'Rusted station wagon', prompt: 'A boxy 1970s station wagon with faded mint paint.', origin: 'stagehand' },
    { ...own, id: 'my.riso', category: 'style', title: 'Riso print', prompt: 'Two-colour risograph print, coarse halftone', origin: 'user' },
    ...shipped.entries.map((item, at) => ({ ...item, origin: 'builtin', pinned: false, uses: 0, ...(at % 4 < 2 ? { preview: drawn } : {}) }))] };
const models = [{ id: 'krea2', label: 'Krea 2', ready: true }, { id: 'ideogram46', label: 'Ideogram 4.6', ready: true }, { id: 'moss', label: 'MOSS', ready: false }];
const apiStub = `
const ok = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
const held = globalThis.held = ${JSON.stringify(held)};
globalThis.writes = [];
globalThis.models = ${JSON.stringify(models)};
export const api = {
  async fetchApi(url, options) {
    if (url.startsWith('/continuity/families')) return ok(${JSON.stringify(families)});
    if (url === '/continuity/library/families') return ok({ families: globalThis.models, quickest: 'ideogram46' });
    if (url === '/continuity/library') return ok(held);
    if (url.startsWith('/continuity/library/')) {
      const door = url.slice('/continuity/library/'.length), body = JSON.parse(options.body);
      writes.push([door, body]);
      if (door === 'mark') { const item = held.entries.find((one) => one.id === body.id); if (item && 'pinned' in body) item.pinned = body.pinned; return ok({ mark: {} }); }
      if (door === 'entry' && body.id) {
        const item = held.entries.find((one) => one.id === body.id);
        if (body.entry.title === '') return new Response(JSON.stringify({ error: 'the entry has no title' }), { status: 400 });
        Object.assign(item, body.entry); return ok({ entry: item });
      }
      if (door === 'entry') { const item = { id: 'my.new' + held.entries.length, origin: 'user', uses: 0, ...body.entry }; held.entries.unshift(item); return ok({ entry: item }); }
      if (door === 'entry/remove') { held.entries = held.entries.filter((one) => one.id !== body.id); return ok({ entry: body }); }
      if (door === 'settings') { Object.assign(held.settings, body); return ok({ settings: held.settings }); }
      if (door === 'reference') return ok({ filename: 'continuity/library/a.webp' });
      return ok({});
    }
    return ok('{}');
  },
  apiURL: (u) => u, getUserData: async () => new Response('{}', { status: 404 }), storeUserData: async () => new Response('{}'),
  addEventListener() {}, removeEventListener() {},
};`;
const appStub = 'export const app = globalThis.comfy = { graph: { _nodes: [] }, extensionManager: { setting: { get() {} } }, ui: { settings: { getSettingValue() {} } } };';
const atlas = path.join(root, 'web/creator/presets/atlas');
const picture = fs.readdirSync(atlas).find((name) => name.endsWith('.webp'));
const results = [];
async function check(name, fn) { await fn(); results.push(name); }

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  let page;
  async function open({ prompt = '', category = 'clothing', scope = 'piece', entry = null, node = true, width = 1440, arch = null } = {}) {
    await page?.close();
    page = await context.newPage();
    await page.setViewportSize({ width, height: 900 });
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => {
      const { pathname } = new URL(route.request().url());
      const js = (body) => route.fulfill({ contentType: 'text/javascript', body });
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
      if (pathname === '/scripts/api.js') return js(apiStub);
      if (pathname === '/scripts/app.js') return js(appStub);
      if (pathname === '/continuity/library/preview') return route.fulfill({ contentType: 'image/webp', body: fs.readFileSync(path.join(atlas, picture)) });
      const file = path.join(root, pathname.replace('/ext/', ''));
      if (pathname.startsWith('/ext/web/') && fs.existsSync(file)) {
        return route.fulfill({ contentType: file.endsWith('.js') ? 'text/javascript' : 'image/webp', body: fs.readFileSync(file) });
      }
      return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(ORIGIN);
    await page.evaluate(async ({ prompt, category, scope, entry, node, arch }) => {
      const { openPresetLibrary } = await import('/ext/web/creator/presetlib.js');
      const { applyToShot, applyToPiece } = await import('/ext/web/creator/presets.js');
      const { installStyles } = await import('/ext/web/creator/styles.js');
      installStyles();
      if (arch) globalThis.comfy.graph._nodes.push({ id: 7, comfyClass: 'MiniMaxH3PreStage', mmcBody: { state: { arch } } });
      document.documentElement.classList.add('mmc-force-dark');
      document.body.style.background = '#111';
      const shot = { prompt, assets: [], loras: [], duration_s: 5 };
      const piece = { prompt: '', segments: [shot], subjects: [], assets: [], family: 'h3' };
      Object.assign(globalThis, { shot, piece });
      const io = { get: () => undefined, set() {} };
      openPresetLibrary({ scope: 'style', category, entry, target: !node ? null : { scope, label: 'Shot 4', family: () => 'h3', capture: () => ({ data: {} }),
        words: () => (scope === 'shot' ? { style: shot.prompt, words: shot.prompt } : { style: piece.prompt, words: shot.prompt }),
        apply: (body, keys, from) => (scope === 'shot' ? applyToShot(body, keys, shot, io, { from, piece }) : applyToPiece(body, keys, piece, io, { from })) } });
    }, { prompt, category, scope, entry, node, arch });
    await page.waitForTimeout(700);
  }
  const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
const said = () => page.evaluate(() => globalThis.shot.prompt);
  const worn = () => page.evaluate(() => [...document.querySelectorAll('.mmc-lib-worn-name')].map((row) => row.textContent));
  const card = (title) => page.locator('.mmc-lib-card', { hasText: title }).first();
  const act = (name) => page.locator(`.mmc-lib-page [data-act=${name}]`);
  const writes = (door) => page.evaluate((door) => globalThis.writes.filter(([name]) => name === door).map(([, body]) => body), door);
  const settle = () => page.waitForTimeout(150);

  await check('the rail lists every category with how many it holds', async () => {
    await open();
    const rail = await page.evaluate(() => [...document.querySelectorAll('.mmc-lib-cat')].map((row) => [row.querySelector('.mmc-lib-cat-name').textContent, Number(row.querySelector('.mmc-lib-count').textContent)]));
    assert.deepEqual(rail.map(([name]) => name), ['Clothing', 'Pose', 'Expression', 'Camera', 'Lighting', 'Location', 'Style', 'Vehicles', 'Personas']);
    assert.equal(rail[0][1], 6);
    assert.ok(rail[6][1] > 900, String(rail[6]));
    await shot('clothing');
  });
  await check('rail, cards and shot stand side by side', async () => {
    const box = (name) => page.locator(name).boundingBox();
    const [rail, grid, side] = [await box('.mmc-lib-rail'), await box('.mmc-preset-grid'), await box('.mmc-preset-insp')];
    assert.ok(rail.x + rail.width <= grid.x && grid.x + grid.width <= side.x, JSON.stringify([rail, grid, side]));
    assert.ok(Math.abs(rail.y - side.y) < 2);
  });
  await check('Attach puts an entry on, lights the card and lists it, and takes it off again', async () => {
    const attach = card('Utility jacket with cargo').locator('.mmc-lib-attach');
    await attach.click();
    assert.match(await said(), /^Clothing: A heavy olive canvas utility jacket/);
    assert.deepEqual(await worn(), ['Utility jacket with cargo trousers']);
    assert.equal(await attach.getAttribute('aria-pressed'), 'true');
    await shot('attached');
    await attach.click();
    assert.equal(await said(), '');
    assert.equal(await attach.textContent(), 'Attach');
  });
  await check('the picture does what Attach does, and × takes it off', async () => {
    await card('Denim jacket').locator('.mmc-lib-plate').click();
    assert.equal((await worn()).length, 1);
    await page.locator('.mmc-lib-worn-x').click();
    assert.equal(await said(), '');
    assert.equal(await card('Denim jacket').locator('.mmc-lib-attach').getAttribute('aria-pressed'), 'false');
  });
  await check('As ref is on things, needs a preview, and is not on poses or a single shot', async () => {
    assert.equal(await card('Utility jacket with cargo').locator('.mmc-lib-ref').isEnabled(), true);
    assert.equal(await card('Yellow raincoat').locator('.mmc-lib-ref').isEnabled(), false);
    await page.locator('[data-category=pose]').click();
    assert.equal(await page.locator('.mmc-lib-ref').count(), 0);
    await shot('pose');
    await open({ scope: 'shot' });
    assert.equal(await page.locator('.mmc-lib-ref').count(), 0);
  });
  await check('the words of a card open its page, without attaching it', async () => {
    await open();
    await card('Utility jacket with cargo').locator('.mmc-lib-words').click();
    assert.equal(await said(), '');
    assert.equal(await page.locator('.mmc-preset-grid').isVisible(), false);
    assert.equal(await page.locator('.mmc-lib-page .mmc-lib-title').textContent(), 'Utility jacket with cargo trousers');
    await shot('page');
  });
  await check('Save takes the field that was just typed in, then goes back to the cards', async () => {
    await page.locator('[data-field=title]').fill('Foundry kit');
    await act('save').click();
    await settle();
    assert.deepEqual((await writes('entry')).at(-1), { id: 'my.utility', entry: { title: 'Foundry kit' } });
    assert.equal(await page.locator('.mmc-preset-grid').isVisible(), true);
    assert.equal(await card('Foundry kit').count(), 1);
  });
  await check('what the server refuses is said, and the page stays', async () => {
    await card('Foundry kit').locator('.mmc-lib-words').click();
    await page.locator('[data-field=title]').fill('');
    await act('save').click();
    await settle();
    assert.equal(await page.locator('.mmc-lib-page').isVisible(), true);
    assert.equal(await page.locator('.mmc-preset-problem').textContent(), 'the entry has no title');
    await page.locator('[data-field=title]').fill('Foundry kit');
  });
  await check('tags, subject and star are changed in place', async () => {
    await page.locator('.mmc-lib-tag.new').fill('rugged');
    await page.keyboard.press('Enter');
    await settle();
    await page.keyboard.type('olive');
    await page.keyboard.press('Enter');
    await settle();
    assert.deepEqual((await writes('entry')).at(-1).entry, { tags: ['workwear', 'rugged', 'olive'] });
    await page.locator('.mmc-lib-page [data-subject=male]').click();
    await settle();
    assert.equal(await page.locator('.mmc-lib-page [data-subject=male]').getAttribute('aria-pressed'), 'true');
    await page.locator('.mmc-lib-pin').click();
    await settle();
    assert.equal(await page.locator('.mmc-lib-pin').getAttribute('aria-pressed'), 'true');
  });
  await check('Delete asks for a second press', async () => {
    await act('delete').click();
    assert.equal((await writes('entry/remove')).length, 0);
    await act('delete').click();
    await settle();
    assert.equal((await writes('entry/remove')).length, 1);
    assert.equal(await card('Foundry kit').count(), 0);
  });
  await check('an entry that ships is read, not edited, and its copy opens', async () => {
    await card('Denim jacket').locator('.mmc-lib-words').click();
    assert.equal(await page.locator('.mmc-lib-page [data-field]').count(), 0);
    assert.equal(await act('save').count(), 0);
    await act('duplicate').click();
    await settle();
    assert.match(await page.locator('[data-field=title]').inputValue(), / copy$/);
  });
  await check('a new entry is a draft until it is added', async () => {
    await act('back').click();
    const before = (await writes('entry')).length;
    await page.locator('[data-act=new]').click();
    await page.locator('[data-field=title]').fill('Linen suit');
    await page.locator('[data-field=prompt]').fill('A loose cream linen suit.');
    assert.equal((await writes('entry')).length, before);
    await act('save').click();
    await settle();
    assert.equal((await writes('entry')).at(-1).entry.title, 'Linen suit');
    assert.equal(await page.locator('.mmc-lib-page .mmc-lib-title').textContent(), 'Linen suit');
  });
  await check('a style of the atlas attaches in place, one at a time, and is listed', async () => {
    await open({ category: 'style' });
    const cards = page.locator('.mmc-lib-card');
    await cards.nth(1).locator('.mmc-lib-attach').click();
    assert.equal((await worn()).length, 1);
    await cards.nth(4).locator('.mmc-lib-attach').click();
    assert.equal((await worn()).length, 1);
    assert.equal(await page.locator('.mmc-lib-attach[aria-pressed=true]').count(), 1);
    await shot('style');
    await cards.nth(1).locator('.mmc-lib-words').click();
    await settle();
    assert.equal(await page.locator('.mmc-style-cast').isVisible(), true);
    await shot('look');
    await page.locator('.mmc-preset-insp [data-act=back]').click();
    assert.equal((await worn()).length, 1);
  });
  await check('a new category is made beside the cards', async () => {
    await page.locator('.mmc-lib-newcat').click();
    assert.equal(await page.locator('.mmc-preset-insp [data-field=label]').isVisible(), true);
    await shot('category');
  });
  await check('opened on an entry with no node behind it, as Stagehand does', async () => {
    await open({ entry: 'my.utility', node: false });
    assert.equal(await page.locator('.mmc-lib-page .mmc-lib-title').textContent(), 'Utility jacket with cargo trousers');
    assert.equal(await act('attach').count(), 0);
    await act('back').click();
    assert.equal(await page.locator('.mmc-lib-attach').count(), 0);
  });
  const picker = () => page.evaluate(() => { const box = document.querySelector('.mmc-lib-model select');
    return { shown: box.selectedOptions[0].textContent, all: [...box.options].map((one) => `${one.textContent}${one.disabled ? ' (off)' : ''}`) }; });
  await check("the preview model is the pre-stage's, by name, with every other one to pick", async () => {
    await open({ arch: 'krea2' });
    assert.deepEqual(await picker(), { shown: 'Krea 2 · as on the pre-stage', all: ['Krea 2 · as on the pre-stage', 'Ideogram 4.6', 'MOSS · not set up (off)'] });
    await page.locator('.mmc-lib-missing').click();
    await settle();
    assert.equal((await writes('render')).at(-1).now, 'krea2');
  });
  await check('one that is picked stays, and the pre-stage can be gone back to', async () => {
    await page.locator('.mmc-lib-model select').selectOption('ideogram46');
    await settle();
    assert.deepEqual((await writes('settings')).at(-1), { family: 'ideogram46' });
    await page.locator('[data-category=pose]').click();
    assert.equal((await picker()).shown, 'Ideogram 4.6');
    await shot('model');
    await page.locator('.mmc-lib-model select').selectOption('');
    await settle();
    assert.deepEqual((await writes('settings')).at(-1), { family: '' });
  });
  await check('without a usable pre-stage it is the quickest', async () => {
    await open({ arch: 'moss' });
    assert.equal((await picker()).shown, 'Ideogram 4.6 · the quickest here');
    await open();
    assert.equal((await picker()).shown, 'Ideogram 4.6 · the quickest here');
  });
  await check('the other tabs have their search in the head, and the cards under it', async () => {
    await page.locator('.mmc-tab', { hasText: 'Piece' }).click();
    assert.equal(await page.locator('.mmc-lib-rail').isVisible(), false);
    assert.equal(await page.locator('.mmc-lib-model').isVisible(), false);
    const [bar, split] = [await page.locator('.mmc-modal-bar').boundingBox(), await page.locator('.mmc-preset-split').boundingBox()];
    assert.ok(bar.x > 300 && split.y >= bar.y + bar.height, JSON.stringify([bar, split]));
    await shot('piece');
  });
  await check("Stagehand's cards say what was done with an entry, and open it", async () => {
    await open({ node: false });
    await page.locator('.mmc-close').click();
    await page.evaluate(async () => {
      const { StagehandWindow } = await import('/ext/web/creator/stagehandwindow.js');
      const win = Object.assign(Object.create(StagehandWindow.prototype), { talk: { items: [] }, say() {} });
      const at = (id) => ({ label: 'Clothing', ...globalThis.held.entries.find((one) => one.id === id) });
      const host = document.createElement('div');
      host.className = 'mmc-root';
      host.style.cssText = 'position:absolute;left:40px;top:40px;width:440px;height:auto;display:flex;flex-direction:column;gap:8px';
      host.append(win.drawEntry({ used: true, entry: at('clothing.denim-jacket') }), win.drawEntry({ entry: at('my.raincoat') }),
        win.drawEntry({ used: true, gone: true, entry: at('my.utility') }));
      document.body.append(host);
    });
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.mmc-sh-entry small')].map((node) => node.textContent)),
      ['Reused · Clothing', 'New entry · Clothing · Rendering', 'Reused · Clothing · No longer in the library']);
    await shot('stagehand');
    await page.locator('.mmc-sh-entry.wrote .mmc-sh-link', { hasText: 'Open' }).click();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.mmc-lib-page .mmc-lib-title').textContent(), 'Yellow raincoat, rubber boots');
  });
  for (const width of [960, 620]) {
    await check(`nothing overflows at ${width} pixels`, async () => {
      await open({ width, prompt: 'A man waits.' });
      const wide = await page.evaluate(() => [...document.querySelectorAll('.mmc-modal-bar, .mmc-shelves, .mmc-preset-grid, .mmc-preset-insp')].filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.className));
      assert.deepEqual(wide, []);
      const close = await page.locator('.mmc-close').boundingBox();
      assert.ok(close.x + close.width <= width - 40, `the close button ends at ${close.x + close.width}`);
      assert.ok((await page.locator('.mmc-preset-grid').boundingBox()).height > 150);
      await shot(`narrow-${width}`);
    });
  }
  await browser.close();
  assert.deepEqual(errors, []);
  console.log(`${results.length} checks passed`);
})().catch((error) => { console.error(results.join('\n')); console.error(error); process.exit(1); });
