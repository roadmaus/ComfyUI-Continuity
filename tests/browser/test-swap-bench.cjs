// Isolated browser checks for the swap bench: the real swap.js, trim.js,
// queue.js and CSS from this checkout, with ComfyUI's `api` stubbed and the
// server's answers scripted. The clip is recorded in the page. Renders nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://localhost:5998';
const SHOTS = process.env.SHOTS;
const catalog = execFileSync('python3', ['-c',
  'import sys; sys.path.insert(0, "tests"); import layout; sys.stdout.write(layout.catalog_json())'],
  { cwd: root, encoding: 'utf8' }).replace(/\}[^}]*$/, '}');
const apiStub = "const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });\n"
  + "const CATALOG = " + catalog + ";\n"
  + "const bus = new EventTarget();\n"
  + "globalThis.say = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));\n"
  + "globalThis.userdata = JSON.parse(sessionStorage.userdata ?? '{}');\n"
  + "export const api = { clientId: 'tab',\n"
  + "  async fetchApi(url, init) { return url.startsWith('/continuity/families') ? ok(CATALOG) : fetch(url, init); },\n"
  + "  apiURL: (u) => u, fileURL: (u) => u,\n"
  + "  getUserData: async (f) => new Response(JSON.stringify(userdata[f] ?? {}), { status: userdata[f] ? 200 : 404 }),\n"
  + "  storeUserData: async (f, d) => { userdata[f] = typeof d === 'string' ? JSON.parse(d) : d; sessionStorage.userdata = JSON.stringify(userdata); return new Response('{}'); },\n"
  + "  addEventListener: (...a) => bus.addEventListener(...a), removeEventListener: (...a) => bus.removeEventListener(...a),\n"
  + "};\n";
const appStub = `export const app = { graph: { _nodes: [] }, extensionManager: { setting: { get() {} } }, ui: { settings: { getSettingValue() {} } } }; globalThis.app = app;`;

const RECIPE = { key: 'bfs_v1_1', label: 'Character Swap v1.1', source: 'Alissonerdx/Minimax-H3-ComfyUI',
  needs: 'minimax_h3_character_swap_v1.1_ref2va_fro.safetensors', installed: 'swap.safetensors', strength: 1,
  pending: [], distill: { name: 'dmd.safetensors', strength: 1, fallback: false },
  row: { steps: 8, cfg: 1, sampler_name: 'euler', scheduler: 'simple', shift_video: 12, shift_audio: 3 } };
const STATUS = { recipes: [RECIPE], segment: true, cutout: true, backdrop: 0.5, fps: 24, min_frames: 124, max_frames: 362, test_frames: 124, test_edge: 384, short_edge: 768, edges: [384, 2048, 32],
  lists: { sampler_name: ['euler', 'heun', 'res_multistep'], scheduler: ['simple', 'beta'], block_cache: ['off', 'fast'], attention: ['default', 'sage'] } };
const FILES = { ref2va: ['ref2va_a.safetensors', 'ref2va_b.safetensors'], clip: ['te.safetensors'], vae: ['vae.safetensors'] };
const server = { status: STATUS, settings: { weights: { h3: { ref2va: 'ref2va_a.safetensors', clip: 'te.safetensors', vae: 'vae.safetensors' } }, refiner: { backend: 'local', model: 'qwen3vl' } }, posts: [], fails: {}, running: [], history: {}, film: null, duration: 3, n: 0 };
const PNG = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="${fill}"/><circle cx="160" cy="110" r="55" fill="#fff8"/><path d="M60 320a100 110 0 01200 0z" fill="#fff8"/></svg>`;

const results = [];
async function check(name, fn) { await fn(); results.push(name); }
const sent = (route) => server.posts.filter((post) => post.route === route).map((post) => post.body);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  page.setDefaultTimeout(5000);
  const errors = [], unknown = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    const at = url.pathname;
    if (at === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
    if (at === '/scripts/api.js') return route.fulfill({ contentType: 'text/javascript', body: apiStub });
    if (at === '/scripts/app.js') return route.fulfill({ contentType: 'text/javascript', body: appStub });
    if (at.startsWith('/ext/web/')) return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, at.slice(5))) });
    if (at === '/view' || at === '/continuity/thumb') {
      const file = url.searchParams.get('filename');
      if (/\.mp4/.test(file) && at === '/view') return route.fulfill({ contentType: 'video/webm', headers: { 'Accept-Ranges': 'bytes' }, body: server.film });
      return route.fulfill({ contentType: 'image/svg+xml', body: PNG(/anna/.test(file) ? '#8a5a34' : /ben/.test(file) ? '#345c4a' : '#334a78') });
    }
    if (at === '/continuity/probe') return json(route, { has_audio: true, duration: server.duration, width: 640, height: 360 });
    if (at === '/continuity/settings') {
      if (route.request().method() === 'POST') Object.assign(server.settings, JSON.parse(route.request().postData()));
      return json(route, { settings: server.settings });
    }
    if (at === '/continuity/models') return json(route, { files: FILES, folders: {}, dtypes: ['default'], devices: [] });
    if (at === '/queue' && route.request().method() === 'GET') return json(route, { queue_running: server.running.map((id) => [0, id]), queue_pending: [] });
    if (at.startsWith('/history/')) return json(route, server.history);
    if (at === '/continuity/swap' && route.request().method() === 'GET') return json(route, server.status);
    if (route.request().method() === 'POST') {
      const body = JSON.parse(route.request().postData() || '{}');
      server.posts.push({ route: at, body });
      const answers = {
        '/continuity/swap/pick': server.alone ? { outline: server.outline, who: '', alone: true } : { outline: server.outline, who: 'the person on the left', alone: false },
        '/continuity/swap/looks': { gender: 'female', looks: ['tall', 'red wool coat', 'black boots'] },
        '/continuity/plate': { path: '_plates/plate-1.png', width: 320, height: 320 },
      };
      if (server.fails[at]) return json(route, { error: server.fails[at], problem: server.fails[at] }, 400);
      if (answers[at]) return json(route, { result: answers[at] });
      if (at === '/continuity/swap/run') {
        const start = body.trim?.[0] ?? 0, end = body.trim?.[1] ?? server.duration;
        return json(route, { prompt_id: `run-${++server.n}`, recipe: body.recipe, distill: RECIPE.distill, seed: body.seed,
          frames: 72, span: [start, Math.min(end, start + 124 / 24)], canvas: body.test ? [672, 384] : [1344, 768], notes: [] });
      }
      if (at === '/continuity/render') return json(route, { prompt_id: `run-${++server.n}` });
      if (at === '/queue' || at === '/interrupt') return json(route, {});
    }
    unknown.push(`${route.request().method()} ${at}`);
    return json(route, {}, 404);
  });
  await page.goto(`${ORIGIN}/`);
  await page.addStyleTag({ content: ':root{--comfy-menu-bg:#353535;--input-text:#ddd;--descrip-text:#999;--fg-color:#fff;--bg-color:#202020;--error-text:#f44;--primary-background:#0b8ce9} body{margin:0;background:#202020;font-family:Arial}' });

  // Two people walking, and the line around the left one.
  const made = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    const c = canvas.getContext('2d');
    const person = (x, coat) => {
      c.fillStyle = '#d9b08c'; c.beginPath(); c.arc(x, 120, 22, 0, 7); c.fill();
      c.fillStyle = coat; c.fillRect(x - 28, 145, 56, 95);
      c.fillStyle = '#222'; c.fillRect(x - 22, 240, 18, 80); c.fillRect(x + 4, 240, 18, 80);
    };
    const draw = (n) => { c.fillStyle = '#5b7f95'; c.fillRect(0, 0, 640, 360); c.fillStyle = '#7d766b'; c.fillRect(0, 290, 640, 70); person(200 + n, '#8b8b90'); person(430 + n, '#2d5a3d'); };
    const recorder = new MediaRecorder(canvas.captureStream(24), { mimeType: 'video/webm' }), parts = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const done = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();
    for (let n = 0; n < 72; n += 1) { draw(n * 0.4); await new Promise((next) => setTimeout(next, 1000 / 24)); }
    recorder.stop();
    await done;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    const line = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    const l = line.getContext('2d');
    l.strokeStyle = '#fff'; l.lineWidth = 4; l.lineJoin = 'round';
    l.beginPath(); l.arc(200, 120, 25, 2.2, 0.9); l.lineTo(231, 145); l.lineTo(231, 242); l.lineTo(225, 323); l.lineTo(175, 323); l.lineTo(169, 242); l.lineTo(169, 145); l.closePath(); l.stroke();
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return { film: btoa(text), outline: line.toDataURL('image/png') };
  });
  server.film = Buffer.from(made.film, 'base64');
  server.outline = made.outline;

  // Every player the page makes, to see that each is given back.
  await page.evaluate(() => {
    globalThis.players = [];
    const make = document.createElement.bind(document);
    document.createElement = (name, ...rest) => {
      const node = make(name, ...rest);
      if (name === 'video') players.push(node);
      return node;
    };
  });

  // A clip of its own each time: a bench opened on one it had comes back as it was.
  let opened = 0;
  const fresh = () => ({ path: opened++ ? `walk-${opened}.mp4` : 'walk.mp4', kind: 'video' });
  const start = async (source = fresh(), shot = null) => {
    server.posts.length = 0;
    await page.evaluate(async ({ source, shot }) => {
      document.querySelectorAll('.mmc-overlay').forEach((node) => node.remove());
      (await import('/ext/web/creator/styles.js')).installStyles();
      const P = await import('/ext/web/creator/presets.js');
      if (!(await P.listPresets()).length) {
        const save = (name, cast) => P.savePreset({ name, scope: 'cast', data: { cast: { handle: name, takes: 'person', ...cast } } });
        await save('nora', { description: 'words only', files: [] });
        await save('mira', { files: [], wears: { h3: { loras: [{ name: 'people/mira.safetensors', strength: 0.8, triggers: ['mira woman'] }] } } });
        await save('kim', { files: [], wears: { krea2: { loras: [{ name: 'people/kim.safetensors', strength: 1 }] } } });
        await save('ben', { files: [{ slot: 'from', kind: 'image', filename: 'ben.png' }] });
        await save('anna', { description: 'a tall woman', features: [{ attr: 'hair', is: 'short black hair' }, { attr: 'clothing', is: 'a blue coat', instead: 'a red coat' }],
          files: [{ slot: 'from', kind: 'image', filename: 'anna.png' }, { slot: 'from', kind: 'image', filename: 'anna2.png' }] });
      }
      const { openSwap } = await import('/ext/web/creator/swap.js');
      globalThis.shotPiece = shot;
      openSwap({ source, shot: shot && { piece: shot, value: (name, fallback) => shot.sampling[name] ?? fallback }, back: () => {}, targets: [{ id: 'shot', label: 'Attach to the shot', does: 'x', take: (file) => { globalThis.sentFile = file; } }] });
    }, { source, shot });
    await page.waitForSelector('.mmc-sw-face');
    await page.waitForSelector('.mmc-sw-setup');
  };
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  const press = (name) => page.getByRole('button', { name, exact: true }).click();
  const face = (name) => page.locator('.mmc-sw-face', { hasText: name });
  const lit = () => page.locator('.mmc-bn-run').innerText();
  const field = () => page.locator('.mmc-sw-who').inputValue();
  const chips = () => page.locator('.mmc-sw-looks .mmc-restyle-chip > span').allInnerTexts();
  const finish = (n, file) => page.evaluate(({ n, file }) => {
    say('execution_start', { prompt_id: `run-${n}` });
    say('executed', { prompt_id: `run-${n}`, node: 'x', output: { mmc_video: [{ filename: file, subfolder: 'continuity/swapped', type: 'output' }] } });
    say('execution_success', { prompt_id: `run-${n}` });
  }, { n, file });
  const clip = async (x, y, options) => { const box = await page.locator('.mmc-bn-frame').boundingBox(); await page.mouse.click(box.x + box.width * x, box.y + box.height * y, options); };
  const ready = () => page.waitForFunction(() => document.querySelector('.mmc-sw-layer')?.width > 300);

  await check('an empty bench asks for a clip', async () => {
    await start(null);
    assert.match(await page.locator('.mmc-bn-dropline').innerText(), /Drop a clip/);
    assert.equal(await page.getByRole('button', { name: 'Test', exact: true }).isDisabled(), true);
    await shot('empty');
  });

  await start();
  await ready();
  await check('the clip is on the glass at its own shape', async () => {
    const box = await page.locator('.mmc-bn-frame').boundingBox();
    assert.ok(Math.abs(box.width / box.height - 640 / 360) < 0.01);
    assert.match(await page.locator('.mmc-bn-filenote').first().innerText(), /640×360 · 0:0[23]\.\d · \d\d frames/);
  });
  await check('nobody in the cast is greyed out', async () => {
    assert.equal(await page.locator('.mmc-sw-face:disabled').count(), 0);
  });
  await check('a click outlines somebody and says where they stand, with no model asked', async () => {
    await clip(0.31, 0.5);
    await page.waitForFunction(() => document.querySelector('.mmc-sw-who').value);
    assert.equal(await field(), 'the person on the left');
    assert.equal(server.posts.filter((post) => /looks|who|refine/.test(post.route)).length, 0);
    const [ask] = sent('/continuity/swap/pick');
    assert.ok(Math.abs(ask.points[0].x - 0.31) < 0.01 && ask.points[0].include);
    assert.equal(await page.locator('.mmc-sw-line').isVisible(), true);
  });
  await check('a second click adds a point, and Alt takes away', async () => {
    await page.keyboard.down('Alt'); await clip(0.67, 0.5); await page.keyboard.up('Alt');
    await page.waitForFunction(() => document.querySelectorAll('.mmc-sw-dots span').length === 2);
    assert.deepEqual(sent('/continuity/swap/pick')[1].points.map((p) => p.include), [true, false]);
  });
  await check('a click on nobody says so and keeps who was picked', async () => {
    server.fails['/continuity/swap/pick'] = 'Nothing there to pick. Click on the person.';
    await clip(0.5, 0.1);
    await page.waitForSelector('.mmc-bn-bad');
    assert.match(await page.locator('.mmc-bn-bad').innerText(), /Nothing there/);
    assert.equal(await page.locator('.mmc-sw-dots span').count(), 2);
    assert.equal(await field(), 'the person on the left');
    delete server.fails['/continuity/swap/pick'];
  });
  await check('a member brings their words, changed rows as changed, and their pictures', async () => {
    await face('@anna').click();
    await page.waitForSelector('.mmc-sw-looks .mmc-restyle-chip');
    assert.deepEqual(await chips(), ['a tall woman', 'short black hair', 'a red coat']);
    assert.equal(await page.locator('[aria-label="Gender"] .on').innerText(), 'Female');
    assert.equal(await page.locator('.mmc-sw-shots button').count(), 2);
    assert.equal(sent('/continuity/swap/looks').length, 0);
  });
  await check('a chip can go, and one half typed already counts', async () => {
    await page.locator('.mmc-restyle-x').first().click();
    const add = page.locator('.mmc-sw-looks .mmc-restyle-add');
    await add.click(); await add.type('white shoes');
    await shot('ready');
    await press('Test');
    await page.waitForFunction(() => document.querySelector('.mmc-bn-run.busy'));
    await page.waitForTimeout(150);
    const [ask] = sent('/continuity/swap/run');
    assert.equal(ask.details, 'Female, short black hair, a red coat, white shoes');
    assert.equal(ask.who, 'the person on the left');
    assert.deepEqual([ask.test, ask.picture, ask.name, ask.clip], [true, '_plates/plate-1.png', 'anna', 'walk.mp4']);
    assert.deepEqual(sent('/continuity/plate')[0].panels, [{ path: 'anna.png', cut: true }]);
  });
  await check('progress is shown, and the test lands beside the footage', async () => {
    const line = () => page.locator('.mmc-sw-progress .mmc-sw-say').innerText();
    const count = (value, max = 8) => page.evaluate(({ value, max }) => say('progress_state', { prompt_id: 'run-1', nodes: { a: { state: 'running', value, max } } }), { value, max });
    assert.match(await line(), /^Starting… · 0:0\d so far$/);
    await page.evaluate(() => say('execution_start', { prompt_id: 'run-1' }));
    await count(30, 40);
    assert.match(await line(), /^Loading the models and reading the clip/);
    await count(1);
    assert.match(await line(), /^Step 2 of 8 · 0:0\d so far$/);
    await page.waitForTimeout(1100);
    await count(2);
    assert.match(await line(), /^Step 3 of 8 · 0:0\d so far · about 0:0[67] of steps left$/);
    await count(4);
    assert.equal(await page.locator('.mmc-sw-meter').getAttribute('aria-valuenow'), '50');
    const step = (prompt, w, h) => page.evaluate(({ prompt, w, h }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const c = canvas.getContext('2d'); c.fillStyle = '#a63'; c.fillRect(0, 0, w, h);
      say('mmc_preview', { prompt_id: prompt, step: 4, total: 8, mime: 'image/png', w, h, image: canvas.toDataURL('image/png').split(',')[1] });
    }, { prompt, w, h });
    await step('somebody-else', 320, 180);
    assert.equal(await page.locator('.mmc-sw-live').count(), 0);
    await step('run-1', 336, 192);
    await page.waitForFunction(() => document.querySelector('.mmc-sw-live')?.naturalWidth === 336);
    const glass = await page.locator('.mmc-bn-frame').boundingBox();
    assert.ok(Math.abs(glass.width / glass.height - 336 / 192) < 0.01);
    await shot('rendering');
    await press('Show the clip');
    assert.equal(await page.locator('.mmc-sw-live').count(), 0);
    await step('run-1', 336, 192);
    assert.equal(await page.locator('.mmc-sw-live').count(), 0);
    await press('Show the preview');
    assert.equal(await page.locator('.mmc-sw-live').count(), 1);
    await count(8);
    await count(3, 20);
    assert.match(await line(), /^Steps done, making the file/);
    await finish(1, 'walk_anna_test_00001_.mp4');
    await page.waitForSelector('.mmc-bn-tag.right');
    assert.equal(await page.locator('.mmc-sw-live').count(), 0);
    await page.waitForFunction(() => [...document.querySelectorAll('.mmc-sw-layer')].every((c) => c.width > 300));
    assert.equal(await lit(), 'Swap the whole clip');
    assert.equal(await page.locator('.mmc-bn-out.on').count(), 0);
    await shot('tested');
  });
  await check('both halves play in step', async () => {
    await page.locator('.mmc-trim-play').click();
    await page.waitForTimeout(900);
    await page.locator('.mmc-trim-play').click();
    assert.equal(errors.length, 0);
  });
  await check('a change puts the test out of date, and going back brings it back', async () => {
    await page.locator('.mmc-sw-who').fill('the man');
    assert.equal(await lit(), 'Test');
    assert.equal(await page.locator('.mmc-bn-box.held').count(), 1);
    await page.locator('.mmc-sw-who').fill('the person on the left');
    assert.equal(await lit(), 'Swap the whole clip');
    assert.equal(await page.locator('.mmc-bn-box.held').count(), 0);
  });
  await check('the whole clip keeps the test\'s settings and gets its doors', async () => {
    await press('Swap the whole clip');
    await page.waitForFunction(() => document.querySelector('.mmc-bn-run.busy'));
    await page.waitForTimeout(100);
    const [first, second] = sent('/continuity/swap/run');
    assert.equal(second.test, false);
    assert.equal(second.seed, first.seed);
    await finish(2, 'walk_anna_00001_.mp4');
    await page.waitForSelector('.mmc-bn-out.on');
    assert.equal(await page.locator('.mmc-bn-outname').innerText(), 'walk_anna_00001_.mp4');
    await page.locator('.mmc-bn-door', { hasText: 'Attach to the shot' }).click();
    assert.deepEqual(await page.evaluate(() => sentFile), { path: 'continuity/swapped/walk_anna_00001_.mp4 [output]', kind: 'video' });
    await shot('swapped');
  });
  await check('only the clip and the newest swap hold a player', async () => {
    assert.equal(await page.evaluate(() => players.filter((video) => video.readyState > 0).length), 2);
  });
  await check('Stop takes the render off the queue', async () => {
    await press('Swap again with another seed');
    await page.waitForFunction(() => document.querySelector('.mmc-bn-run.busy'));
    await page.waitForTimeout(100);
    await press('Stop');
    await page.waitForTimeout(100);
    assert.ok(sent('/interrupt').some((body) => body.prompt_id === 'run-3'));
    await page.evaluate(() => say('execution_interrupted', { prompt_id: 'run-3' }));
    await page.waitForSelector('.mmc-bn-bad');
    assert.equal(await page.locator('.mmc-bn-bad').innerText(), 'Stopped.');
  });
  await check('a member without words can go as they are, or be described and keep it', async () => {
    await face('@ben').click();
    await page.waitForSelector('text=You can leave this empty');
    assert.equal(await page.getByRole('button', { name: 'Test', exact: true }).isDisabled(), false);
    assert.equal(sent('/continuity/swap/looks').length, 0);
    await press('Write it from the picture');
    await page.waitForFunction(() => /red wool coat/.test(document.querySelector('.mmc-sw-looks')?.textContent));
    assert.deepEqual(await chips(), ['tall', 'red wool coat', 'black boots']);
    await press('Keep these with @ben');
    await page.waitForSelector('text=Kept with @ben');
    await face('@anna').click();
    await face('@ben').click();
    await page.waitForFunction(() => document.querySelectorAll('.mmc-sw-looks .mmc-restyle-chip').length === 3);
    assert.equal(sent('/continuity/swap/looks').length, 1);
    assert.equal(await page.locator('[aria-label="Gender"] .on').innerText(), 'Female');
  });
  await check('a refused run says the server\'s sentence', async () => {
    server.fails['/continuity/swap/run'] = 'The swap needs the ref2va checkpoint.';
    await press('Skip the test');
    await page.waitForSelector('.mmc-bn-bad');
    assert.match(await page.locator('.mmc-bn-bad').innerText(), /ref2va/);
    delete server.fails['/continuity/swap/run'];
  });
  await check('without SAM 3 and a model it still runs', async () => {
    server.status = { ...STATUS, segment: false, cutout: false };
    await page.evaluate(async () => (await import('/ext/web/creator/refine.js')).saveSettings({ model: '' }));
    await start();
    await ready();
    await clip(0.3, 0.5);
    assert.equal(sent('/continuity/swap/pick').length, 0);
    assert.match(await page.locator('.mmc-bn-needs', { hasText: 'SAM 3' }).innerText(), /models\/checkpoints/);
    await face('@anna').click();
    await page.waitForSelector('text=Choose a model to write it');
    await press('Test');
    await page.waitForTimeout(100);
    const [ask] = sent('/continuity/swap/run');
    assert.deepEqual([ask.who, ask.picture], ['', 'anna.png']);
    assert.equal(sent('/continuity/plate').length, 0);
    await finish(server.n, 'a.mp4');
  });
  await check('somebody alone in the picture needs no words', async () => {
    server.status = STATUS; server.alone = true;
    await start();
    await ready();
    await clip(0.31, 0.5);
    await page.waitForSelector('text=There is nobody else in the picture');
    assert.equal(await field(), '');
    server.alone = false;
  });
  await check('a member who is a LoRA goes in with it, and with no picture', async () => {
    await face('@mira').click();
    await page.waitForSelector('text=their LoRA alone says who they are');
    await shot('lora');
    await press('Test');
    await page.waitForTimeout(150);
    const ask = sent('/continuity/swap/run').at(-1);
    assert.deepEqual([ask.picture, ask.details, ask.loras], ['', 'Person, mira woman', [{ name: 'people/mira.safetensors', strength: 0.8 }]]);
    await finish(server.n, 'm.mp4');
  });
  await check('a LoRA for another model draws them a picture first', async () => {
    await face('@kim').click();
    await page.waitForSelector('text=Their LoRA is for Krea 2');
    assert.equal(await page.locator('.mmc-bn-run').isDisabled(), true);
    await press('Make a picture of them');
    await page.waitForTimeout(150);
    const [ask] = sent('/continuity/render');
    assert.deepEqual([ask.family, ask.still, /@kim\b/.test(ask.prompt)], ['krea2', true, true]);
    await page.evaluate((n) => {
      say('executed', { prompt_id: `run-${n}`, node: 'x', output: { mmc_image: [{ filename: 'kim_1.png', subfolder: 'stills', type: 'output' }] } });
      say('execution_success', { prompt_id: `run-${n}` });
    }, server.n);
    await page.waitForFunction(() => !document.querySelector('.mmc-bn-run').disabled);
    await press('Test');
    await page.waitForTimeout(250);
    assert.deepEqual(sent('/continuity/plate').at(-1).panels, [{ path: 'stills/kim_1.png [output]', cut: true }]);
    await finish(server.n, 'k.mp4');
  });
  await check('missing files are named, with where they go', async () => {
    server.status = { ...STATUS, recipes: [{ ...RECIPE, installed: '', distill: null }] };
    await start();
    const links = await page.locator('.mmc-sw-files a').allInnerTexts();
    assert.deepEqual(links, [RECIPE.needs, 'minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors']);
    assert.equal(await page.getByRole('button', { name: 'Test', exact: true }).isDisabled(), true);
    await shot('missing');
  });
  await check('a long clip opens at the longest one swap holds', async () => {
    server.status = { ...STATUS, max_frames: 48 };
    await start({ path: 'long.mp4', kind: 'video' });
    await page.waitForFunction(() => /0:02\.0 of 0:0\d\.\d · 48 frames/.test(document.querySelector('.mmc-bn-filenote')?.textContent ?? ''));
    const reset = page.locator('.mmc-trim-inline-foot button').first();
    assert.equal(await reset.innerText(), 'First 2 s');
    assert.equal(await reset.isDisabled(), true);
    assert.match(await page.locator('.mmc-trim-read').innerText(), /2 s at most/);
    await page.locator('.mmc-trim-sel').press('ArrowRight');
    assert.equal(await reset.isDisabled(), false);
    await face('@ben').click();
    await press('Test');
    await page.waitForTimeout(200);
    await finish(server.n, 'l.mp4');
    await page.waitForFunction(() => document.querySelector('.mmc-bn-run')?.innerText === 'Swap these 2 seconds');
    await shot('long');
    await press('Swap these 2 seconds');
    await page.waitForTimeout(200);
    const { trim } = sent('/continuity/swap/run').at(-1);
    assert.ok(trim[0] > 0 && Math.abs(trim[1] - trim[0] - 2) < 0.01);
    await finish(server.n, 'l2.mp4');
    server.status = STATUS;
  });
  await check('a bench that is closed comes back as it was, with its render', async () => {
    const reopen = (options) => page.evaluate(async (options) => { (await import('/ext/web/creator/swap.js')).openSwap(options); }, options);
    const leave = () => page.locator('.mmc-bn-bar .mmc-close').click();
    const frame = (n) => page.evaluate((n) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 336, height: 192 });
      say('mmc_preview', { prompt_id: `run-${n}`, step: 3, total: 8, mime: 'image/png', w: 336, h: 192, image: canvas.toDataURL('image/png').split(',')[1] });
    }, n);
    const tick = (n, value) => page.evaluate(({ n, value }) => say('progress_state', { prompt_id: `run-${n}`, nodes: { a: { state: 'running', value, max: 8 } } }), { n, value });
    await start({ path: 'stay.mp4', kind: 'video' });
    await ready();
    await clip(0.31, 0.5);
    await page.waitForFunction(() => document.querySelector('.mmc-sw-who').value);
    await face('@anna').click();
    await page.locator('.mmc-restyle-x').first().click();
    await page.locator('.mmc-trim-end').press('Shift+ArrowLeft');
    const note = await page.locator('.mmc-bn-filenote').first().innerText();
    await press('Test');
    await page.waitForTimeout(200);
    const n = server.n;
    await tick(n, 2);
    await leave();
    assert.equal(await page.locator('.mmc-sw').count(), 0);
    // Steps go on while nobody looks, and the dashboard offers another clip.
    await tick(n, 3); await frame(n);
    await reopen({ resume: true, source: { path: 'other.mp4', kind: 'video' } });
    await page.waitForSelector('.mmc-sw-live');
    assert.match(await page.locator('.mmc-sw-progress .mmc-sw-say').innerText(), /^Step 4 of 8/);
    assert.equal(await field(), 'the person on the left');
    assert.deepEqual(await chips(), ['short black hair', 'a red coat']);
    assert.equal(await page.locator('.mmc-sw-face.on').innerText(), '@anna');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.mmc-bn-filenote').first().innerText(), note);
    await shot('returned');
    // ...and it lands while the bench is away.
    await leave();
    await finish(n, 'stay_test.mp4');
    await reopen({ source: { path: 'stay.mp4', kind: 'video' } });
    await page.waitForSelector('.mmc-bn-tag.right');
    await page.waitForFunction(() => [...document.querySelectorAll('.mmc-sw-layer')].every((c) => c.width > 300));
    assert.match(await lit(), /^Swap these \d seconds$/);
    assert.equal(await page.locator('.mmc-bn-box.held').count(), 0);
    assert.equal(sent('/continuity/swap/run').length, 1);
    // Another clip is another bench, and the first is still there after it.
    await leave();
    await reopen({ source: { path: 'other.mp4', kind: 'video' } });
    await page.waitForSelector('.mmc-sw-setup');
    assert.equal(await field(), '');
    await leave();
    await reopen({ source: { path: 'stay.mp4', kind: 'video' } });
    await page.waitForSelector('.mmc-bn-tag.right');
    assert.equal(await field(), 'the person on the left');
  });
  await check('a reload of the page keeps the bench and finds its render again', async () => {
    const reload = async () => {
      await page.reload();
      await page.addStyleTag({ content: ':root{--comfy-menu-bg:#353535;--input-text:#ddd;--descrip-text:#999;--fg-color:#fff;--bg-color:#202020;--error-text:#f44;--primary-background:#0b8ce9} body{margin:0;background:#202020;font-family:Arial}' });
      await page.evaluate(async () => {
        (await import('/ext/web/creator/styles.js')).installStyles();
        await import('/ext/web/creator/swap.js');
      });
    };
    const reopen = async () => {
      await page.evaluate(async () => { (await import('/ext/web/creator/swap.js')).openSwap({ resume: true, source: { path: 'other.mp4', kind: 'video' } }); });
      await page.waitForSelector('.mmc-sw-setup');
    };
    await start({ path: 'reload.mp4', kind: 'video' });
    await ready();
    await clip(0.31, 0.5);
    await page.waitForFunction(() => document.querySelector('.mmc-sw-who').value);
    await face('@anna').click();
    await page.locator('.mmc-sw-shots button').nth(1).click();
    await page.locator('.mmc-restyle-x').first().click();
    await page.locator('.mmc-pills [title="Denoising steps"] .mmc-step').last().click();
    const seed = await page.locator('[data-field="seed"]').inputValue();
    await press('Test');
    await page.waitForTimeout(200);
    const n = server.n;
    const tick = (value) => page.evaluate(({ n, value }) => say('progress_state', { prompt_id: `run-${n}`, nodes: { a: { state: 'running', value, max: 9 } } }), { n, value });
    await tick(2);
    // With the bench open and the render running.
    server.running = [`run-${n}`];
    await reload();
    await reopen();
    const said = () => page.locator('.mmc-sw-progress .mmc-sw-say').innerText();
    assert.match(await said(), /^Step 3 of 9/);
    await tick(4);
    assert.match(await said(), /^Step 5 of 9/);
    assert.equal(await field(), 'the person on the left');
    assert.deepEqual(await chips(), ['short black hair', 'a red coat']);
    assert.equal(await page.locator('.mmc-sw-face.on').innerText(), '@anna');
    assert.equal(await page.locator('.mmc-sw-shots button').nth(1).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-field="seed"]').inputValue(), seed);
    // It ends while the page is away, and is found in the history.
    server.running = [];
    server.history = { [`run-${n}`]: { status: { status_str: 'success', messages: [] }, outputs: { x: { mmc_video: [{ filename: 'reload_test.mp4', subfolder: 'continuity/swapped' }] } } } };
    await reload();
    await reopen();
    await page.waitForSelector('.mmc-bn-tag.right');
    await page.waitForFunction(() => [...document.querySelectorAll('.mmc-sw-layer')].every((c) => c.width > 300));
    assert.equal(await lit(), 'Swap the whole clip');
    assert.equal(await page.locator('.mmc-bn-box.held').count(), 0);
    // One that fails while away says why, and the test is still there.
    await press('Swap the whole clip');
    await page.waitForTimeout(200);
    server.history = { [`run-${server.n}`]: { status: { status_str: 'error', messages: [['execution_error', { exception_message: 'out of memory' }]] }, outputs: {} } };
    await reload();
    await reopen();
    await page.waitForFunction(() => /out of memory/.test(document.querySelector('.mmc-bn-bad')?.textContent ?? ''));
    assert.equal(await lit(), 'Swap the whole clip');
    // One ComfyUI has forgotten does not wait for ever.
    await press('Swap the whole clip');
    await page.waitForTimeout(200);
    server.history = {};
    await reload();
    await reopen();
    await page.waitForFunction(() => /no longer knows/.test(document.querySelector('.mmc-bn-bad')?.textContent ?? ''));
  });
  const SHOT = { family: 'h3', short_edge: 640, models: { ref2va: 'ref2va_b.safetensors', clip: 'te.safetensors', vae: 'vae.safetensors' },
    turbo: { on: true, lora: 'lightx_turbo.safetensors' }, loras: [{ name: 'lightx_turbo.safetensors', strength: 0.6 }],
    sampling: { steps: 6, cfg: 1, sampler_name: 'res_multistep', scheduler: 'beta', shift_video: 6, shift_audio: 3 }, segments: [] };
  const last = async () => { await press('Test'); await page.waitForTimeout(200); const ask = sent('/continuity/swap/run').at(-1); await finish(server.n, 's.mp4'); await page.waitForSelector('.mmc-bn-tag.right'); return ask; };
  const slot = (name) => page.locator(`[data-slot="${name}"]`);
  const on = () => page.locator('[aria-label="Settings from"] .on').allInnerTexts();
  await check('opened from a shot, it runs on the shot\'s files, turbo, row and size', async () => {
    server.status = STATUS;
    await start(undefined, SHOT);
    await ready();
    await face('@ben').click();
    assert.equal(await slot('ref2va').innerText(), 'ref2va_b.safetensors');
    assert.deepEqual(await on(), ["The shot's"]);
    await page.waitForTimeout(200);
    await page.evaluate(() => document.querySelector('.mmc-sw-setup').previousElementSibling.scrollIntoView());
    await shot('setup');
    const ask = await last();
    assert.equal(ask.models.ref2va, 'ref2va_b.safetensors');
    assert.deepEqual([ask.sampling.steps, ask.sampling.sampler_name, ask.sampling.scheduler, ask.sampling.shift_video], [6, 'res_multistep', 'beta', 6]);
    assert.deepEqual([ask.distill, ask.short_edge, 'vdn' in ask.sampling], [{ name: 'lightx_turbo.safetensors', strength: 0.6 }, 640, false]);
  });
  await check('all of it can be changed, for the swap alone', async () => {
    const before = JSON.stringify(await page.evaluate(() => shotPiece));
    await slot('ref2va').click();
    await page.locator('.mmc-pop').getByText('ref2va_a.safetensors').click();
    assert.equal(await lit(), 'Test');
    await page.locator('.mmc-pills button', { hasText: 'res_multistep' }).click();
    await page.locator('.mmc-pop').getByText('heun').click();
    await page.locator('.mmc-pills [title="Denoising steps"] .mmc-step').last().click();
    await page.locator('.mmc-pills button', { hasText: 'attention default' }).click();
    await page.locator('.mmc-pop').getByText('sage').click();
    assert.deepEqual(await on(), []);
    const ask = await last();
    assert.deepEqual([ask.models.ref2va, ask.sampling.sampler_name, ask.sampling.steps, ask.sampling.attention], ['ref2va_a.safetensors', 'heun', 7, 'sage']);
    assert.equal(JSON.stringify(await page.evaluate(() => shotPiece)), before);
    assert.equal(server.settings.accel, undefined);
    assert.equal(sent('/continuity/settings').length, 0);
  });
  await check('the author\'s settings and the shot\'s are one press each', async () => {
    await press("The LoRA author's");
    let ask = await last();
    assert.deepEqual([ask.sampling.steps, ask.sampling.sampler_name, ask.distill.name, ask.models.ref2va], [8, 'euler', 'dmd.safetensors', 'ref2va_a.safetensors']);
    await press("The shot's");
    assert.deepEqual(await on(), ["The shot's"]);
    ask = await last();
    assert.deepEqual([ask.sampling.steps, ask.distill.strength, ask.models.ref2va], [6, 0.6, 'ref2va_b.safetensors']);
  });
  await check('a shot that a swap cannot copy says why', async () => {
    await start(undefined, { ...SHOT, family: 'ltx25' });
    await page.waitForSelector('text=This shot is not on H3');
    assert.deepEqual(await on(), ["The LoRA author's"]);
    assert.equal(await slot('ref2va').innerText(), 'ref2va_a.safetensors');
    await start(undefined, { ...SHOT, sampling: { ...SHOT.sampling, vdn: 'stage' } });
    await page.waitForSelector('text=The shot runs on VDN-H3');
    await start(undefined, { ...SHOT, loras: [{ name: 'lightx_turbo.safetensors', strength: 1, modes: ['fl2va'] }] });
    await page.waitForSelector('text=not for Ref2VA');
  });
  await check('the dashboard card draws, and the bench fits a narrow window', async () => {
    await page.evaluate(async () => {
      document.querySelectorAll('.mmc-overlay').forEach((node) => node.remove());
      const { buildDashboard } = await import('/ext/web/creator/navigate.js');
      const host = Object.assign(document.createElement('div'), { className: 'mmc-overlay dashcheck' });
      host.append(buildDashboard({ groups: [{ title: 'Tools', items: [{ label: 'Swap', sub: 'x', art: { kind: 'swap' }, go() {} }] }] }));
      document.body.append(host);
    });
    assert.equal(await page.locator('.mmc-dash-swap circle').count(), 4);
    await shot('card');
    await page.setViewportSize({ width: 700, height: 900 });
    await start();
    await ready();
    const wide = await page.evaluate(() => document.querySelector('.mmc-bn').scrollWidth - document.querySelector('.mmc-bn').clientWidth);
    assert.ok(wide <= 0, `overflows by ${wide}`);
    await shot('narrow');
  });
  assert.deepEqual(errors, []);
  await browser.close();
  for (const name of results) console.log(`ok  ${name}`);
  console.log(`${results.length} checks passed${unknown.length ? `; unanswered: ${[...new Set(unknown)].join(', ')}` : ''}`);
})().catch((error) => { for (const name of results) console.log(`ok  ${name}`); console.error(error); process.exit(1); });
