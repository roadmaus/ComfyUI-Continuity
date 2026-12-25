// Browser checks for the Library tab of the preset window: the categories,
// the tags, the cards, what is on the shot, and an entry's own page. presetlib.js is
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
    if (url === '/continuity/stagehand/personas') return ok({ attached: null, personas: [{ id: 'vera', name: 'Vera', role: 'Documentary photographer', card: 'Waits.', kit: ['35mm', 'Tri-X'], judges: '', judging: true, origin: 'builtin' }] });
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
  async function open({ prompt = '', category = 'clothing', scope = 'piece', entry = null, node = true, width = 1440, arch = null, keep = false } = {}) {
    if (keep) category = null;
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
  const card = (title) => page.locator('.mmc-lib-item', { hasText: title }).first();
  const pick = (title) => card(title).locator('.mmc-preset-card').click();
  const quick = (title) => card(title).locator('.mmc-lib-quick');
  const door = (name) => page.locator(`.mmc-preset-insp [data-act=${name}]`);
  const row = (name) => page.locator('.mmc-gal-folder', { has: page.locator('.mmc-gal-folder-name', { hasText: new RegExp(`^${name}$`) }) }).first();
  const lit = () => page.evaluate(() => document.querySelector('.mmc-preset-card[aria-selected=true] .mmc-preset-name')?.textContent ?? null);
  const names = () => page.locator('.mmc-lib-item .mmc-preset-name').allTextContents();
  const openPage = async (title) => { await pick(title); await door('open').click(); };
  const act = (name) => page.locator(`.mmc-lib-page [data-act=${name}]`);
  const writes = (door) => page.evaluate((door) => globalThis.writes.filter(([name]) => name === door).map(([, body]) => body), door);
  const settle = () => page.waitForTimeout(150);

  await check('the sidebar lists every category with how many it holds', async () => {
    await open({ category: 'clothing' });
    const rows = await page.evaluate(() => [...document.querySelectorAll('.mmc-gal-folder')].map((row) => [row.querySelector('.mmc-gal-folder-name').textContent, Number(row.querySelector('.mmc-gal-folder-n').textContent)]));
    const named = rows.map(([name]) => name), at = Object.fromEntries(rows.reverse());
    assert.deepEqual(named.slice(0, 5), ['All', 'Starred', 'Yours', 'By Stagehand', 'Built-in']);
    for (const name of ['Clothing', 'Pose', 'Expression', 'Camera', 'Lighting', 'Location', 'Style', 'Vehicles', 'New category', 'Personas']) assert.ok(named.includes(name), name);
    assert.equal(at.Clothing, 6);
    assert.ok(at.Style > 900, String(at.Style));
    await shot('clothing');
  });
  await check('sidebar, cards and panel stand side by side', async () => {
    const box = (name) => page.locator(name).boundingBox();
    const [side, grid, panel] = [await box('.mmc-gal-side'), await box('.mmc-preset-grid'), await box('.mmc-preset-insp')];
    assert.ok(side.x + side.width <= grid.x + 1 && grid.x + grid.width <= panel.x + 1, JSON.stringify([side, grid, panel]));
    assert.ok(Math.abs(side.y - panel.y) < 2);
  });
  await check('a press on a card only shows it', async () => {
    await pick('Denim jacket');
    assert.equal(await said(), '');
    assert.equal(await lit(), await card('Denim jacket').locator('.mmc-preset-name').textContent());
    assert.match(await page.locator('.mmc-preset-insp-title').textContent(), /Denim jacket/);
  });
  await check('the + puts an entry on, lights the card and lists it, and takes it off again', async () => {
    await card('Utility jacket with cargo').hover();
    await quick('Utility jacket with cargo').click();
    assert.match(await said(), /^Clothing: A heavy olive canvas utility jacket/);
    assert.deepEqual(await worn(), ['Utility jacket with cargo trousers']);
    assert.equal(await quick('Utility jacket with cargo').getAttribute('aria-pressed'), 'true');
    await shot('attached');
    await quick('Utility jacket with cargo').click();
    assert.equal(await said(), '');
  });
  await check('a double press and the button of the panel do the same, and × takes it off', async () => {
    await card('Denim jacket').locator('.mmc-preset-card').dblclick();
    assert.equal((await worn()).length, 1);
    await page.locator('.mmc-lib-worn-x').click();
    assert.equal(await said(), '');
    await door('attach').click();
    assert.equal((await worn()).length, 1);
    await door('attach').click();
    assert.equal(await said(), '');
    assert.equal(await quick('Denim jacket').getAttribute('aria-pressed'), 'false');
  });
  await check('the tags are one line, and one of them narrows the cards', async () => {
    const all = await names();
    const strip = await page.locator('.mmc-shelf-strip').boundingBox();
    assert.ok(strip.height < 45, String(strip.height));
    await page.locator('.mmc-shelf', { hasText: 'workwear' }).click();
    const left = await names();
    assert.ok(left.length && left.length < all.length, `${left.length} of ${all.length}`);
    await shot('tag');
    await page.locator('.mmc-shelf[aria-pressed=true]').click();
    assert.equal((await names()).length, all.length);
  });
  await check('As reference is on things, needs a preview, and is not on poses or a single shot', async () => {
    await pick('Utility jacket with cargo');
    assert.equal(await page.locator('.mmc-lib-ref').isEnabled(), true);
    await pick('Yellow raincoat');
    assert.equal(await page.locator('.mmc-lib-ref').isEnabled(), false);
    await row('Pose').click(); await settle();
    assert.equal(await page.locator('.mmc-lib-ref').count(), 0);
    await shot('pose');
    await open({ scope: 'shot', category: 'clothing' });
    await pick('Utility jacket with cargo');
    assert.equal(await page.locator('.mmc-lib-ref').count(), 0);
  });
  await check('it reopens on the category, the card and the place it was left on', async () => {
    await row('Style').click(); await settle();
    for (let n = 0; n < 6; n++) { await page.locator('.mmc-preset-grid').hover(); await page.mouse.wheel(0, 1500); await page.waitForTimeout(150); }
    const seen = () => page.evaluate(() => { const grid = document.querySelector('.mmc-preset-grid'), top = grid.getBoundingClientRect().top;
      return [...grid.querySelectorAll('.mmc-lib-item')].find((one) => one.getBoundingClientRect().bottom > top + 20)?.dataset.entry; });
    const at = await page.evaluate(() => { const grid = document.querySelector('.mmc-preset-grid'), box = grid.getBoundingClientRect();
      const one = [...grid.querySelectorAll('.mmc-lib-item')].find((card) => card.getBoundingClientRect().top > box.top + 80); one.querySelector('.mmc-preset-card').click(); return one.dataset.entry; });
    const first = await seen();
    await page.locator('.mmc-close').click();
    await open({ keep: true });
    assert.equal(await page.locator('.mmc-gal-folder[aria-pressed=true] .mmc-gal-folder-name').textContent(), 'Style');
    assert.equal(await page.evaluate(() => document.querySelector('.mmc-preset-card[aria-selected=true]')?.parentElement.dataset.entry), at);
    const near = await page.evaluate(([a, b]) => { const all = [...document.querySelectorAll('.mmc-lib-item')].map((one) => one.dataset.entry); return Math.abs(all.indexOf(a) - all.indexOf(b)); }, [first, await seen()]);
    assert.ok(near <= 6, `${near} cards off`);
    await shot('reopened');
  });
  await check('Open shows the page of an entry, without attaching it', async () => {
    await open({ category: 'clothing' });
    await openPage('Utility jacket with cargo');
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
    await openPage('Foundry kit');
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
    await openPage('Denim jacket');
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
    const cards = page.locator('.mmc-lib-item');
    await cards.nth(1).hover(); await cards.nth(1).locator('.mmc-lib-quick').click();
    assert.equal((await worn()).length, 1);
    await cards.nth(4).hover(); await cards.nth(4).locator('.mmc-lib-quick').click();
    assert.equal((await worn()).length, 1);
    assert.equal(await page.locator('.mmc-lib-quick[aria-pressed=true]').count(), 1);
    await shot('style');
    await cards.nth(1).locator('.mmc-preset-card').click();
    await settle();
    assert.equal(await page.locator('.mmc-lib-ref').isVisible(), true);
    await shot('look');
    assert.equal((await worn()).length, 1);
  });
  await check('a new category is made beside the cards', async () => {
    await row('New category').click();
    assert.equal(await page.locator('.mmc-preset-insp [data-field=label]').isVisible(), true);
    await shot('category');
  });
  await check('All shows every category under its name', async () => {
    await open({ category: 'clothing' });
    await row('All').click(); await settle();
    const groups = await page.locator('.mmc-preset-group').allTextContents();
    assert.deepEqual(groups.slice(0, 3), ['Clothing', 'Pose', 'Expression']);
    await shot('all');
  });
  await check('Personas stand where the cards are, and leaving them brings the cards back', async () => {
    await row('Personas').click(); await settle();
    assert.equal(await page.locator('.mmc-per-card').count(), 1);
    assert.equal(await page.locator('.mmc-lib-item').count(), 0);
    await shot('personas');
    await row('Clothing').click(); await settle();
    assert.equal((await names()).length, 6);
  });
  await check('a look is picked for a restyle, against the frame', async () => {
    await open({ keep: true });
    await page.locator('.mmc-close').click();
    await page.evaluate(async () => {
      const { openPresetLibrary } = await import('/ext/web/creator/presetlib.js');
      openPresetLibrary({ restyle: { frame: '', family: 'h3', file: 'style.safetensors', onRestyle: (got) => { globalThis.restyled = got.row.name; } } });
    });
    await page.waitForTimeout(700);
    assert.equal(await page.locator('.mmc-lib-quick').count(), 0);
    const looks = page.locator('.mmc-preset-holder .mmc-preset-card');
    assert.ok(await looks.count() > 20);
    assert.equal(await row('3D / CG & Game Renders').count(), 1);
    await looks.nth(2).click(); await settle();
    await shot('restyle');
    await page.locator('.mmc-preset-insp .mmc-preset-apply').click();
    assert.ok(await page.evaluate(() => globalThis.restyled));
  });
  await check('opened on an entry with no node behind it, as Stagehand does', async () => {
    await open({ entry: 'my.utility', node: false });
    assert.equal(await page.locator('.mmc-lib-page .mmc-lib-title').textContent(), 'Utility jacket with cargo trousers');
    assert.equal(await act('attach').count(), 0);
    await act('back').click();
    assert.equal(await page.locator('.mmc-lib-quick').count(), 0);
  });
  const prefs = () => page.locator('[data-act=prefs]').click();
  const picker = () => page.evaluate(() => { const box = document.querySelector('.mmc-lib-prefs [data-field=family]');
    return { shown: box.selectedOptions[0].textContent, all: [...box.options].map((one) => `${one.textContent}${one.disabled ? ' (off)' : ''}`) }; });
  await check("the preview model is the pre-stage's, by name, with every other one to pick", async () => {
    await open({ arch: 'krea2', category: 'clothing' }); await prefs();
    assert.deepEqual(await picker(), { shown: 'Krea 2 · as on the pre-stage', all: ['Krea 2 · as on the pre-stage', 'Ideogram 4.6', 'MOSS · not set up (off)'] });
    await page.locator('.mmc-lib-prefs [data-act=missing]').click();
    await settle();
    assert.equal((await writes('render')).at(-1).now, 'krea2');
  });
  await check('one that is picked stays, and the pre-stage can be gone back to', async () => {
    await page.locator('.mmc-lib-prefs [data-field=family]').selectOption('ideogram46');
    await settle();
    assert.deepEqual((await writes('settings')).at(-1), { family: 'ideogram46' });
    await row('Pose').click(); await prefs();
    assert.equal((await picker()).shown, 'Ideogram 4.6');
    await shot('model');
    await page.locator('.mmc-lib-prefs [data-field=family]').selectOption('');
    await settle();
    assert.deepEqual((await writes('settings')).at(-1), { family: '' });
  });
  await check('without a usable pre-stage it is the quickest', async () => {
    await open({ arch: 'moss' }); await prefs();
    assert.equal((await picker()).shown, 'Ideogram 4.6 · the quickest here');
    await open(); await prefs();
    assert.equal((await picker()).shown, 'Ideogram 4.6 · the quickest here');
  });
  await check('the other tabs have their search in the head, and the cards under it', async () => {
    await page.locator('.mmc-tab', { hasText: 'Piece' }).click();
    assert.equal(await page.locator('.mmc-lib-prefs').isVisible(), false);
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
