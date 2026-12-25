// Browser checks for Stagehand's floating window and its buttons on the node's
// rails: stagehandwindow.js and stagehandhosts.js, loaded from this checkout
// into a headless page. The node body is a stand-in with the parts a NodeHost
// uses (timeline, root, commit). ComfyUI's api and app are stubbed, the
// Stagehand route answers from a script, and nothing renders.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://localhost:5999';
const families = JSON.parse(execFileSync('python3', ['-c',
  'import sys; sys.path.insert(0, "tests"); import layout; sys.stdout.write(layout.catalog_json())'],
  { cwd: root, encoding: 'utf8' }).replace(/\}[^}]*$/, '}'));
const apiStub = "const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });\n"
  + "const CATALOG = " + JSON.stringify(families) + ";\n"
  + "export const api = {\n"
  + "  clientId: 'tab-1',\n"
  + "  async fetchApi(url, init) { if (url.startsWith('/continuity/stagehand')) return fetch(url, init);\n"
  + "    return url.startsWith('/continuity/families') ? ok(CATALOG) : ok({}); },\n"
  + "  apiURL: (u) => u, getUserData: async () => new Response('{}', { status: 404 }),\n"
  + "  storeUserData: async () => {},\n"
  + "  addEventListener: (name, fn) => bus.addEventListener(name, fn), removeEventListener: (name, fn) => bus.removeEventListener(name, fn),\n"
  + "};\n"
  + "const bus = new EventTarget(); globalThis.apiBus = bus;\n";
const appStub = `export const app = { graph: { _nodes: [] }, extensionManager: { setting: { get() {} } }, ui: { settings: { getSettingValue() {} } } }; globalThis.app = app;`;

let script = [];
const sent = [];
// While set, the Stagehand route holds its answer until it is resolved: a
// model still writing.
let holding = null;
// The saved conversations, as the server would keep them.
const kept = new Map();
let clock = 1000;
const summary = (session) => { const { talk, updated } = kept.get(session);
  return { session, title: talk.title, piece: talk.piece, updated, pinned: talk.pinned === true, cover: '' }; };
const results = [];
async function check(name, fn) { await fn(); results.push({ name, passed: true }); }

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const memory = { enabled: true, entries: [] };
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.origin === ORIGIN) {
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
      if (url.pathname === '/scripts/api.js') return route.fulfill({ contentType: 'text/javascript', body: apiStub });
      if (url.pathname === '/scripts/app.js') return route.fulfill({ contentType: 'text/javascript', body: appStub });
      if (url.pathname.startsWith('/ext/web/creator/') && url.pathname.endsWith('.js')) {
        const file = path.join(root, url.pathname.slice('/ext/'.length));
        if (fs.existsSync(file)) return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(file) });
      }
      if (url.pathname === '/continuity/stagehand/memory') {
        return json({ enabled: memory.enabled, entries: memory.entries, used: memory.entries.length * 10, cap: 1500,
          families: [{ id: 'krea2', label: 'Krea 2' }] });
      }
      if (url.pathname.startsWith('/continuity/stagehand/memory/')) {
        const body = JSON.parse(route.request().postData());
        const what = url.pathname.split('/').pop();
        if (what === 'add') {
          const scope = body.scope === 'general' ? 'general' : `family:${String(body.scope).replace(/^family:/, '')}`;
          const entry = { id: `m-00000${memory.entries.length}`, text: body.text, scope, created: '', changed: '', session: body.session };
          memory.entries.push(entry);
          return json({ entry });
        }
        const at = memory.entries.findIndex((entry) => entry.id === (body.id ?? body.entry?.id));
        if (what === 'forget') return json({ entry: memory.entries.splice(at, 1)[0] });
        if (what === 'restore') { memory.entries.push(body.entry); return json({ entry: body.entry }); }
        if (what === 'change') { const was = memory.entries[at].text; memory.entries[at] = { ...memory.entries[at], text: body.text }; return json({ entry: memory.entries[at], was }); }
        if (what === 'enabled') { memory.enabled = body.on; return json({ enabled: body.on }); }
      }
      if (url.pathname === '/continuity/stagehand/stop') return json({ stopped: false });
      if (url.pathname === '/continuity/stagehand/keep') {
        const { session, talk } = JSON.parse(route.request().postData());
        const old = kept.get(session)?.talk ?? {};
        kept.set(session, { talk: { ...talk, pinned: talk.pinned ?? old.pinned }, updated: clock++ });
        return json(summary(session));
      }
      if (url.pathname === '/continuity/stagehand/talks') return json({ talks: [...kept.keys()].map(summary).sort((a, b) => b.updated - a.updated) });
      if (url.pathname === '/continuity/stagehand/talk') {
        const session = url.searchParams.get('session');
        return kept.has(session) ? json({ session, ...kept.get(session).talk }) : json({ error: 'there is no such conversation' }, 404);
      }
      if (url.pathname === '/continuity/stagehand/mark') {
        const { session, ...changes } = JSON.parse(route.request().postData());
        Object.assign(kept.get(session).talk, changes);
        return json(summary(session));
      }
      if (url.pathname === '/continuity/stagehand/forget') {
        const { session } = JSON.parse(route.request().postData());
        return json({ forgotten: kept.delete(session) });
      }
      if (url.pathname === '/continuity/stagehand') {
        sent.push(JSON.parse(route.request().postData()));
        if (holding) {
          const reply = await holding.promise;
          holding = null;
          return json({ result: reply });
        }
        const next = script.shift();
        const message = { role: 'assistant', content: next ? '' : 'Done.' };
        if (next) message.tool_calls = next.map(([name, given], at) => ({ id: `c${sent.length}-${at}`, type: 'function', function: { name, arguments: JSON.stringify(given) } }));
        return json({ result: { choices: [{ message, finish_reason: 'stop' }], usage: { total_tokens: 7 } } });
      }
    }
    return route.abort();
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => localStorage.setItem('continuity.refiner', JSON.stringify({ backend: 'remote', remoteModel: 'big' })));

  // Two pieces, each a node body with a Shot rail and a Pre-stage rail.
  await page.evaluate(async () => {
    await (await import('/ext/web/creator/manifest.js')).loadManifest?.();
    (await import('/ext/web/creator/styles.js')).installStyles();
    const S = await import('/ext/web/creator/state.js');
    const Hosts = await import('/ext/web/creator/stagehandhosts.js');
    const W = await import('/ext/web/creator/stagehandwindow.js');
    const body = (words) => {
      const timeline = S.parseTimeline(JSON.stringify({ segments: [{ prompt: words, duration_s: 6 }] }));
      S.syncTimeline(timeline);
      S.ensureCardIds(timeline);
      const made = { timeline, commits: 0, queued: 0, root: document.createElement('div'), preStage: null, openBlockout() {},
        commit() { made.commits += 1; }, nodeId: () => 7, queueLends: () => ({ queue: () => { made.queued += 1; } }) };
      document.body.append(made.root);
      return made;
    };
    const one = body('She climbs.'), two = body('He waits.');
    const rail = (piece, place, id) => { const button = Hosts.stagehandTool(() => piece, place); button.id = id; document.body.append(button); };
    rail(one, 'shot', 'shot1'); rail(one, 'prestage', 'pre1'); rail(two, 'shot', 'shot2');
    const lone = Hosts.stagehandTool(() => null, 'prestage'); lone.id = 'lone'; document.body.append(lone);
    Object.assign(window, { S, W, one, two, talk: W.talkOf(one.timeline) });
  });

  const state = () => page.evaluate(() => {
    const node = document.querySelector('.mmc-sh');
    const box = node?.getBoundingClientRect();
    return { open: Boolean(node && !node.hidden), windows: document.querySelectorAll('.mmc-sh').length,
      place: node?.querySelector('.mmc-sh-place')?.textContent ?? '', shape: node?.dataset.shape ?? '',
      box: box ? [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)] : null,
      pressed: ['shot1', 'pre1', 'shot2'].map((id) => document.getElementById(id).getAttribute('aria-pressed')),
      pill: Boolean(document.querySelector('.mmc-sh-pill') && !document.querySelector('.mmc-sh-pill').hidden) };
  });

  await check('The Shot rail button opens the window, its header saying Shot', async () => {
    await page.click('#shot1');
    const now = await state();
    assert.deepEqual([now.open, now.place, now.pressed], [true, 'Shot', ['true', 'false', 'false']]);
    assert.equal(await page.evaluate(() => talk.screen), 'shot');
  });

  await check('The Pre-stage button moves the same window to the Pre-stage tab; pressed again it closes', async () => {
    await page.click('#pre1');
    let now = await state();
    assert.deepEqual([now.open, now.windows, now.place, now.pressed], [true, 1, 'Pre-stage', ['false', 'true', 'false']]);
    assert.equal(await page.evaluate(() => talk.screen), 'prestage');
    await page.click('#pre1');
    now = await state();
    assert.deepEqual([now.open, now.windows], [false, 0]);
  });

  await check('A pre-stage with no Shot beside it has a button that says so and does nothing', async () => {
    assert.deepEqual(await page.evaluate(() => [document.getElementById('lone').disabled, document.getElementById('lone').title]),
      [true, 'Stagehand works on a film. Open this pre-stage from a Shot to use it here.']);
  });

  await check('Float and Side put the window where they say, and the shape is remembered', async () => {
    await page.click('#shot1');
    const shape = async (name) => { await page.click(`.mmc-sh-shapes [aria-label="${name}"]`); return state(); };
    const side = await shape('Dock to the side');
    assert.deepEqual([side.shape, side.box[0] + side.box[2], side.box[1], side.box[3]], ['side', 1400, 0, 900]);
    const float = await shape('Float');
    assert.equal(float.shape, 'float');
    assert.ok(float.box[1] >= 110 && float.box[1] + float.box[3] <= 900 - 200 + 1, `float box ${float.box}`);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('continuity-stagehand-window')).shape), 'float');
  });

  await check('Dragging the title moves it, the corner sizes it, and both are remembered', async () => {
    const before = (await state()).box;
    const handle = await page.locator('.mmc-sh-handle').boundingBox();
    await page.mouse.move(handle.x + 20, handle.y + 10);
    await page.mouse.down();
    await page.mouse.move(handle.x - 180, handle.y + 60, { steps: 4 });
    await page.mouse.up();
    const moved = (await state()).box;
    assert.deepEqual([moved[0], moved[1]], [before[0] - 200, before[1] + 50]);
    const grip = await page.locator('.mmc-sh-grip').boundingBox();
    await page.mouse.move(grip.x + 8, grip.y + 8);
    await page.mouse.down();
    await page.mouse.move(grip.x + 48, grip.y + 38, { steps: 4 });
    await page.mouse.up();
    const sized = (await state()).box;
    assert.deepEqual([sized[2], sized[3]], [moved[2] + 40, moved[3] + 30]);
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('continuity-stagehand-window')));
    assert.deepEqual([kept.x, kept.y, kept.w, kept.h], sized);
  });

  await check('Minimise folds it into a pill, which brings it back', async () => {
    await page.click('.mmc-sh-head [aria-label="Minimise"]');
    let now = await state();
    assert.deepEqual([now.open, now.pill], [false, true]);
    await page.click('.mmc-sh-pill');
    now = await state();
    assert.deepEqual([now.open, now.pill], [true, false]);
  });

  await check('One window at a time: opening another piece\'s closes this one, where it was put', async () => {
    const was = (await state()).box;
    await page.click('#shot2');
    const now = await state();
    assert.deepEqual([now.windows, now.pressed], [1, ['false', 'false', 'true']]);
    assert.deepEqual(now.box, was);
    await page.click('#shot2');
    await page.click('#shot1');
  });

  await check('A message on the Shot place changes the node through its commit, and Undo puts it back', async () => {
    const before = await page.evaluate(() => [one.timeline.prompt ?? '', one.commits]);
    script = [[['write_film_text', { look: 'Rain at night, sodium light.' }]]];
    await page.locator('.mmc-sh-box').fill('Make it rain.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => !talk.working && document.querySelector('.mmc-sh-turnbar button:not(.mmc-sh-retry)'));
    assert.equal(sent.at(-1).place, undefined, 'no place is sent: the agent is the same everywhere');
    const after = await page.evaluate(() => [S.serializeTimeline(one.timeline).includes('sodium light'), one.commits]);
    assert.deepEqual([after[0], after[1] > before[1]], [true, true]);
    await page.click('.mmc-sh-turnbar button:not(.mmc-sh-retry)');
    const undone = await page.evaluate(() => [S.serializeTimeline(one.timeline).includes('sodium light'),
      Boolean(document.querySelector('.mmc-sh-turnbar button:not(.mmc-sh-retry)')), document.querySelector('.mmc-sh-log').textContent.includes('Undone.')]);
    assert.deepEqual(undone, [false, false, true]);
  });

  await check('A picture is written into the pre-stage, which waits while Stagehand works, lights up, and Undo puts it back', async () => {
    await page.evaluate(() => {
      const pre = { text: 'the person\'s still', locks: [], lit: 0 };
      window.pre = pre;
      one.preStage = { painter: () => ({ label: 'Krea 2', aspect: '16:9', get prompt() { return pre.text; },
        snapshot: () => pre.text, restore: (text) => { pre.text = text; }, lock: (on) => pre.locks.push(on), lit: () => { pre.lit += 1; },
        make: async ({ text }) => { pre.text = text; pre.locksDuring = pre.locks.slice(); return 'gull.png [output]'; } }) };
    });
    // The window follows the host it was opened from: move it to this piece's Pre-stage tab.
    await page.click('#pre1');
    if (!(await state()).open) await page.click('#pre1');
    script = [[['make_picture', { text: 'a gull over the pier' }]]];
    await page.locator('.mmc-sh-box').fill('Make me a picture of a gull.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => !talk.working && document.querySelector('.mmc-sh-turnbar button:not(.mmc-sh-retry)'));
    const told = sent.at(-1).messages.filter((message) => message.role === 'user').at(-1).content;
    const during = await page.evaluate(() => ({ ...pre }));
    const toldText = typeof told === 'string' ? told : JSON.stringify(told);
    assert.equal(toldText.includes('the person\'s still'), true, 'on the Pre-stage tab Stagehand is told what its prompt reads');
    assert.ok(toldText.includes('The person moved to the pre-stage.') && !toldText.includes('Shot 1:'), `on the Pre-stage tab, nothing of the film: ${toldText}`);
    assert.deepEqual([during.text, during.locksDuring, during.locks, during.lit], ['a gull over the pier', [true], [true, false], 1]);
    await page.click('.mmc-sh-turnbar button:not(.mmc-sh-retry)');
    assert.equal(await page.evaluate(() => pre.text), 'the person\'s still');
    await page.evaluate(() => { one.preStage = null; });
    // Back to the Shot tab, where the checks after this one start.
    await page.click('#shot1');
  });

  await check('What the model writes shows while it writes it, and its thinking stays in the transcript', async () => {
    let release;
    holding = { promise: new Promise((resolve) => { release = resolve; }) };
    await page.locator('.mmc-sh-box').fill('Is it raining?');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => talk.working);
    const say = (detail) => page.evaluate((detail) => apiBus.dispatchEvent(Object.assign(new Event('mmc_stagehand_stream'),
      { detail: { session: talk.hand.session, ...detail } })), detail);
    await say({ thinking: [0, 'The film has '] });
    await say({ thinking: [13, 'rain in its text.'], words: [0, 'Yes, it'] });
    await say({ session: 'another-talk', words: [0, 'Not this one'] });
    await page.waitForFunction(() => document.querySelector('.mmc-sh-live .mmc-sh-say')?.textContent === 'Yes, it');
    const live = await page.evaluate(() => ({
      thinking: document.querySelector('.mmc-sh-live .mmc-sh-thought .mmc-sh-live-text').textContent,
      calls: document.querySelector('.mmc-sh-live .mmc-sh-live-calls').hidden,
      working: Boolean(document.querySelector('.mmc-sh-working')) }));
    assert.deepEqual(live, { thinking: 'The film has rain in its text.', calls: true, working: true });
    await say({ calls: [0, 'see_film {}'] });
    await page.waitForFunction(() => document.querySelector('.mmc-sh-live .mmc-sh-live-calls')?.textContent === 'see_film {}');
    release({ choices: [{ message: { role: 'assistant', content: 'Yes, it rains.', reasoning_content: 'The film has rain in its text.' }, finish_reason: 'stop' }] });
    await page.waitForFunction(() => !talk.working);
    const after = await page.evaluate(() => ({
      live: Boolean(document.querySelector('.mmc-sh-live')),
      thought: [...document.querySelectorAll('details.mmc-sh-thought')].at(-1)?.textContent,
      said: [...document.querySelectorAll('.mmc-sh-say')].at(-1)?.textContent,
      kept: talk.items.slice(-2).map((item) => item.kind) }));
    assert.deepEqual(after, { live: false, thought: 'ThoughtThe film has rain in its text.', said: 'Yes, it rains.', kept: ['thought', 'say'] });
  });

  await check('A Stop under a reply keeps what had been written', async () => {
    let release;
    holding = { promise: new Promise((resolve) => { release = resolve; }) };
    await page.locator('.mmc-sh-box').fill('Write me a long one.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => talk.working);
    await page.evaluate(() => apiBus.dispatchEvent(Object.assign(new Event('mmc_stagehand_stream'),
      { detail: { session: talk.hand.session, thinking: [0, 'Planning the shots'], words: [0, 'First, the pier'] } })));
    await page.waitForFunction(() => document.querySelector('.mmc-sh-live'));
    await page.evaluate(() => talk.stop());
    await page.waitForFunction(() => !talk.working);
    release({ choices: [{ message: { role: 'assistant', content: 'late' }, finish_reason: 'stop' }] });
    const kept = await page.evaluate(() => talk.items.slice(-3).map((item) => [item.kind, item.text]));
    assert.deepEqual(kept, [['thought', 'Planning the shots'], ['say', 'First, the pier'], ['note', 'Stopped. What was done stays, as one step to undo.']]);
  });

  await check('A render card queues the node only when Render is pressed, and Stagehand hears what was pressed', async () => {
    const say = async (words, replies) => {
      script = replies;
      await page.locator('.mmc-sh-box').fill(words);
      await page.locator('.mmc-sh-box').press('Enter');
      await page.waitForFunction(() => !talk.working);
    };
    await say('Is it ready?', [[['ask_render', {}]]]);
    const card = () => page.evaluate(() => [...document.querySelectorAll('.mmc-sh-render')].map((node) => ({
      what: node.querySelector('.mmc-sh-render-what').textContent, doors: node.querySelectorAll('.mmc-sh-render-doors button').length,
      said: node.querySelector('.mmc-sh-quiet')?.textContent ?? '' })));
    let cards = await card();
    assert.equal(cards.length, 1);
    assert.match(cards[0].what, /, one shot, 6 s, 16:9 at \d+x\d+$/);
    assert.equal(cards[0].doors, 2);
    assert.equal(await page.evaluate(() => one.queued), 0);
    await page.click('.mmc-sh-render-doors button.primary');
    assert.equal(await page.evaluate(() => one.queued), 1);
    cards = await card();
    assert.deepEqual([cards[0].doors, cards[0].said], [0, 'Queued.']);
    await say('Thanks.', []);
    assert.ok(JSON.stringify(sent.at(-1).messages).includes('pressed Render on your card'));
    // A newer offer retires the older; Not yet is said and queues nothing.
    await say('Again?', [[['ask_render', {}]]]);
    await say('And again?', [[['ask_render', {}]]]);
    cards = await card();
    assert.deepEqual(cards.map((c) => c.doors), [0, 0, 2]);
    assert.match(cards[1].said, /^No longer offered/);
    await page.click('.mmc-sh-render-doors button:not(.primary)');
    assert.deepEqual([(await card()).at(-1).said, await page.evaluate(() => one.queued)], ['Not rendered.', 1]);
    await say('Fine.', []);
    assert.ok(JSON.stringify(sent.at(-1).messages).includes('said Not yet'));
    assert.ok(!JSON.stringify(sent.at(-1).messages.at(-1)).includes('pressed Render'));
  });

  await check('The chips allow or refuse a group for this conversation, and the model is told', async () => {
    const chips = () => page.evaluate(() => [...document.querySelectorAll('.mmc-sh-allow')].map((chip) => `${chip.dataset.group}:${chip.getAttribute('aria-pressed')}`));
    assert.deepEqual(await chips(), ['film:true', 'frame:true', 'model:true', 'pictures:true', 'loras:true', 'library:true', 'render:true', 'memory:true', 'checking:false']);
    await page.click('.mmc-sh-quietbtn[aria-expanded]:not(.mmc-sh-personabtn)');
    await page.click('.mmc-sh-allow[data-group="model"]');
    assert.deepEqual((await chips())[2], 'model:false');
    script = [[['set_model', { model: 'ltx25' }]]];
    await page.locator('.mmc-sh-box').fill('Use LTX.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => !talk.working);
    const first = JSON.stringify(sent.at(-2).messages.at(-1));
    assert.ok(first.includes('No longer allowed: the model.'), first);
    assert.ok(first.includes('has not allowed these in this conversation, and a call to one is refused: the model.'), first);
    assert.ok(JSON.stringify(sent.at(-1).messages).includes('the person has not allowed the model'));
    assert.equal(await page.evaluate(() => talk.pack().permissions.model), false);
    await page.click('.mmc-sh-allow[data-group="model"]');
    assert.deepEqual(await page.evaluate(() => talk.pack().permissions), {});
    // Checking is off until turned on, and is the machine's, not the conversation's.
    await page.click('.mmc-sh-allow[data-group="checking"]');
    assert.deepEqual([(await chips()).at(-1), await page.evaluate(() => localStorage.getItem('mmc.stagehand.checking'))], ['checking:true', 'on']);
    assert.equal(await page.evaluate(() => talk.hand.checking()), true);
    await page.click('.mmc-sh-allow[data-group="checking"]');
    assert.equal(await page.evaluate(() => talk.hand.checking()), false);
    // The pre-stage has the same tools, so the same chips.
    await page.click('#pre1');
    assert.deepEqual(await chips(), ['film:true', 'frame:true', 'model:true', 'pictures:true', 'loras:true', 'library:true', 'render:true', 'memory:true', 'checking:false']);
    await page.click('#shot1');
    if (!(await state()).open) await page.click('#shot1');
  });

  await check('A question waits with the film free, and is answered by choosing, by typing, or closed by Stop', async () => {
    const ask = { questions: [{ question: 'Which light?', options: [{ label: 'Dawn', detail: 'cold and pale' }, { label: 'Dusk' }] }] };
    const open = async (words) => {
      script = [[['ask_person', ask]]];
      await page.locator('.mmc-sh-box').fill(words);
      await page.locator('.mmc-sh-box').press('Enter');
      await page.waitForFunction(() => talk.pending);
    };
    const waiting = () => page.evaluate(() => [talk.working, talk.busy, document.querySelector('.mmc-sh-box').contentEditable,
      document.querySelectorAll('.mmc-sh-ask:not(.done) .mmc-sh-option').length]);
    const answered = () => sent.at(-1).messages.at(-1).content;
    await open('Light it.');
    assert.deepEqual(await waiting(), [true, false, 'true', 2]);
    await page.click('.mmc-sh-ask:not(.done) .mmc-sh-option:has-text("Dusk")');
    await page.waitForFunction(() => !talk.working);
    assert.equal(answered(), 'Which light? They chose "Dusk".');
    await open('Again.');
    await page.locator('.mmc-sh-box').fill('Noon, flat.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => !talk.working);
    assert.equal(answered(), 'Which light? They wrote: "Noon, flat.".');
    await open('Once more.');
    await page.click('.mmc-sh-send.stop');
    await page.waitForFunction(() => !talk.working);
    assert.deepEqual(await page.evaluate(() => [talk.pending, talk.items.findLast((item) => item.kind === 'question').state,
      document.querySelectorAll('.mmc-sh-option:not(:disabled)').length]), [null, 'expired', 0]);
  });

  await check('The window sits over a surface it works on and under a picker or a dialog', async () => {
    const over = await page.evaluate(async () => {
      const { mountOverlay, el } = await import('/ext/web/creator/dom.js');
      const win = document.querySelector('.mmc-sh');
      const tick = () => new Promise((done) => setTimeout(done, 20));
      const layer = async (surface) => {
        const overlay = el('div', { class: 'mmc-overlay' });
        if (surface) overlay.dataset.surface = '';
        const unmount = mountOverlay(overlay, () => {});
        await tick();
        return [overlay, unmount];
      };
      const above = (overlay) => Number(win.style.zIndex) > Number(overlay.style.zIndex);
      const [surface, shut] = await layer(true);
      const first = above(surface);
      const [picker, close] = await layer(false);
      const second = [above(surface), above(picker)];
      close(); await tick();
      const third = above(surface);
      shut();
      return [first, ...second, third];
    });
    assert.deepEqual(over, [true, true, false, true]);
  });

  const history = () => page.evaluate(() => [...document.querySelectorAll('.mmc-sh-hrow')].map((row) =>
    `${row.classList.contains('current') ? '*' : ''}${row.querySelector('.mmc-sh-htitle').textContent}`));
  const waitFor = (fn) => page.waitForFunction(fn);

  await check('A message is saved with its title and piece', async () => {
    await page.waitForTimeout(100);
    const session = await page.evaluate(() => talk.hand.session);
    const saved = kept.get(session)?.talk;
    assert.ok(saved, 'saved');
    assert.deepEqual([saved.title, saved.place, saved.piece, saved.items[0].text],
      ['Make it rain.', undefined, await page.evaluate(() => one.timeline.segments[0].card_id), 'Make it rain.']);
    assert.ok(saved.messages.length >= 2);
    assert.equal(await page.locator('.mmc-sh-title').textContent(), 'Make it rain.');
  });

  await check('The history lists it, marked as the one open; a new conversation is a second one', async () => {
    await page.click('.mmc-sh-head [aria-label="Earlier conversations"]');
    await waitFor(() => document.querySelectorAll('.mmc-sh-hrow').length === 1);
    assert.deepEqual(await history(), ['*Make it rain.']);
    await page.click('.mmc-sh-head [aria-label="Earlier conversations"]');
    await page.click('.mmc-sh-btn:has-text("New")');
    script = [];
    await page.locator('.mmc-sh-box').fill('Who is in it?');
    await page.locator('.mmc-sh-box').press('Enter');
    await waitFor(() => !talk.working);
    await page.waitForTimeout(100);
    await page.click('.mmc-sh-head [aria-label="Earlier conversations"]');
    await waitFor(() => document.querySelectorAll('.mmc-sh-hrow').length === 2);
    assert.deepEqual(await history(), ['*Who is in it?', 'Make it rain.']);
  });

  await check('Opening an earlier one goes on with it here: its transcript and messages are back', async () => {
    await page.click('.mmc-sh-hrow:not(.current) .mmc-sh-hopen');
    await waitFor(() => document.querySelector('.mmc-sh-history').hidden);
    const now = await page.evaluate(() => ({ first: talk.items[0].text, title: document.querySelector('.mmc-sh-title').textContent,
      messages: talk.hand.messages.length, session: talk.hand.session }));
    assert.deepEqual([now.first, now.title], ['Make it rain.', 'Make it rain.']);
    assert.equal(now.messages, kept.get(now.session).talk.messages.length);
    script = [];
    await page.locator('.mmc-sh-box').fill('And thunder.');
    await page.locator('.mmc-sh-box').press('Enter');
    await waitFor(() => !talk.working);
    const asked = sent.at(-1).messages;
    assert.equal(asked.filter((message) => message.role === 'user' && JSON.stringify(message.content).includes('Make it rain.')).length, 1,
      'the model is sent the earlier messages');
  });

  await check('One about another piece opens on this one with a note', async () => {
    await page.click('.mmc-sh-head [aria-label="Close Stagehand"]');
    await page.click('#shot2');
    await page.click('.mmc-sh-head [aria-label="Earlier conversations"]');
    await waitFor(() => document.querySelectorAll('.mmc-sh-hrow').length === 2);
    await page.click('.mmc-sh-hrow:has-text("Make it rain.") .mmc-sh-hopen');
    await waitFor(() => window.W.talkOf(window.two.timeline).items.some((item) => item.kind === 'note'));
    assert.equal(await page.evaluate(() => window.W.talkOf(window.two.timeline).items.at(-1).text),
      'This conversation was about another piece. From here it works on this one.');
    await page.click('.mmc-sh-head [aria-label="Close Stagehand"]');
    await page.click('#shot1');
  });

  await check('Pin keeps one on top; delete asks once, then deletes', async () => {
    await page.click('.mmc-sh-head [aria-label="Earlier conversations"]');
    await waitFor(() => document.querySelectorAll('.mmc-sh-hrow').length === 2);
    await page.click('.mmc-sh-hrow:has-text("Who is in it?") [aria-label="Pin"]');
    await waitFor(() => document.querySelector('.mmc-sh-group')?.textContent === 'Pinned');
    assert.equal((await history())[0], 'Who is in it?');
    await page.click('.mmc-sh-hrow:has-text("Who is in it?") .mmc-sh-forget');
    assert.equal(await page.locator('.mmc-sh-hrow:has-text("Who is in it?") .mmc-sh-forget').textContent(), 'Delete?');
    await page.click('.mmc-sh-hrow:has-text("Who is in it?") .mmc-sh-forget');
    await waitFor(() => document.querySelectorAll('.mmc-sh-hrow').length === 1);
    assert.equal(kept.size, 1);
    await page.click('.mmc-sh-head [aria-label="Earlier conversations"]');
  });

  await check('A double click on the title renames the conversation', async () => {
    await page.dblclick('.mmc-sh-title');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Storm on the pier');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    const session = await page.evaluate(() => talk.hand.session);
    assert.deepEqual([await page.locator('.mmc-sh-title').textContent(), kept.get(session).talk.title], ['Storm on the pier', 'Storm on the pier']);
  });

  await check('A memory it saves is a row with Undo; Undo takes it out and the model is told; the panel lists, adds and removes', async () => {
    script = [[['remember', { text: 'Frame is 16:9 unless the person says otherwise.', scope: 'general' }]]];
    await page.locator('.mmc-sh-box').fill('No, I always want 16:9.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => !talk.working && document.querySelector('.mmc-sh-mem'));
    const row = () => page.evaluate(() => { const mem = [...document.querySelectorAll('.mmc-sh-mem')].at(-1);
      return { text: mem.textContent, doors: [...mem.querySelectorAll('button')].map((door) => door.textContent), done: mem.classList.contains('done') }; });
    const first = await row();
    assert.ok(first.text.startsWith('✦Remembered: Frame is 16:9') && first.text.includes('General'), first.text);
    assert.deepEqual([first.doors, memory.entries.length, memory.entries[0].session.length > 0], [['Edit', 'Undo'], 1, true]);
    await page.click('.mmc-sh-mem button:text("Undo")');
    await page.waitForFunction(() => document.querySelector('.mmc-sh-mem.done'));
    assert.deepEqual([(await row()).doors, memory.entries.length], [[], 0]);
    await page.locator('.mmc-sh-box').fill('Thanks.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => !talk.working);
    assert.ok(JSON.stringify(sent.at(-1).messages).includes('undid a memory you saved'), 'the model hears of the undo');
    // The panel: written by hand, under the family it holds for, and removed.
    await page.click('.mmc-sh-head [aria-label="Memory"]');
    await page.waitForFunction(() => !document.querySelector('.mmc-sh-memory').hidden && document.querySelector('.mmc-sh-memadd'));
    await page.locator('.mmc-sh-memadd input').fill('Muted colour, film grain.');
    await page.locator('.mmc-sh-memadd select').selectOption('family:krea2');
    await page.click('.mmc-sh-memadd button');
    await page.waitForFunction(() => document.querySelector('.mmc-sh-memrow'));
    const listed = await page.evaluate(() => [...document.querySelectorAll('.mmc-sh-memory .mmc-sh-group, .mmc-sh-memory .mmc-sh-memwords')].map((node) => node.textContent));
    assert.deepEqual([listed, memory.entries[0].scope], [['Krea 2', 'Muted colour, film grain.'], 'family:krea2']);
    await page.click('.mmc-sh-memrow [aria-label="Delete"]');
    await page.waitForFunction(() => !document.querySelector('.mmc-sh-memrow'));
    assert.equal(memory.entries.length, 0);
    const memoryTools = () => sent.at(-1).tools.map((tool) => tool.function.name).filter((name) => /memory|remember/.test(name));
    assert.deepEqual(memoryTools(), ['remember', 'change_memory', 'forget_memory'], 'on: sent from the start, never loaded');
    // Switched off in the panel: not sent at all.
    await page.click('.mmc-sh-memory .mmc-sh-chipbtn');
    await page.waitForFunction(() => document.querySelector('.mmc-sh-memory .mmc-sh-chipbtn')?.textContent === 'Memory off');
    await page.locator('.mmc-sh-box').fill('Hello.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => !talk.working);
    assert.deepEqual([memoryTools(), memory.enabled], [[], false]);
    await page.click('.mmc-sh-memory .mmc-sh-chipbtn');
    await page.waitForFunction(() => document.querySelector('.mmc-sh-memory .mmc-sh-chipbtn')?.textContent === 'Memory on');
    await page.click('.mmc-sh-head [aria-label="Memory"]');
  });

  await check('Escape inside the window closes it', async () => {
    // Focused, not clicked: a click on the empty box opens its menu, and the
    // first Escape is that menu's.
    await page.locator('.mmc-sh-box').focus();
    await page.keyboard.press('Escape');
    assert.equal((await state()).open, false);
  });

  await check('Nothing on the page failed', async () => {
    assert.deepEqual(errors, []);
  });

  await browser.close();
  console.log(JSON.stringify({ passed: results.length, results }, null, 2));
})().catch(async (error) => {
  console.error(error);
  process.exit(1);
});
