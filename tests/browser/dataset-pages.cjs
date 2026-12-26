// What the Dataset bench's scripts share: dataset.js from this checkout in
// headless pages, ComfyUI's api and app stubbed, over the real store, checks and
// caption writer (creator/dataset*.py) in a python3 process on a temporary
// folder, which outlives a page's reload. Only the model is scripted.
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
import base64, io, json, sys, tempfile
sys.path.insert(0, "tests")
import layout
pkg = layout.load("prompting", "crop", "dataset", "dataset_look", "dataset_write", "dataset_checks", "dataset_masks", "dataset_export", "dataset_sift", "hear")
dataset, look = pkg.dataset, pkg.dataset_look
def sifted(ident):
    held, records = dataset.load(root, ident), pkg.dataset_sift.load(root, ident)
    return {one["id"]: records[one["id"]] for one in held["files"] if one["id"] in records and pkg.dataset_sift.fresh(records[one["id"]], one, [1, 1])}
def drawn(name):
    # The same letter is the same picture, seen a little otherwise by each number; "soft" is blurred.
    import numpy as np
    from PIL import Image, ImageFilter
    made = Image.fromarray(np.kron(np.random.default_rng(ord(name[0])).integers(0, 256, (12, 16, 3), dtype=np.uint8), np.ones((90, 90, 1), dtype=np.uint8)))
    at = int(name[1]) * 4
    made = made.crop((at, at, 1440, 1080)).resize((1440 // (2 if "half" in name else 1), 1080 // (2 if "half" in name else 1)))
    return made.filter(ImageFilter.GaussianBlur(14)) if "soft" in name else made
def state(ident):
    facts = dataset.facts(root, ident)
    return {"facts": facts, "gone": [], "changed": [], "checks": pkg.dataset_checks.run(dataset.load(root, ident), facts, masks=pkg.dataset_masks.wrong(root, dataset.load(root, ident)), measured=sifted(ident))}
def seen(file, who):
    person = {"subject": who[0] if who else "", "looks": "", "hair": "red hair", "wears": "", "does": "waits", "where": "", "face": "full"}
    out = {"seen": {"people": [person], "things": [], "happens": [], "cuts": [], "place": "a yard", "background": "", "text": [],
                    "camera": {}, "light": "", "look": "", "unsure": ["Is the hair red?"] if file["file"].endswith("d4.png") else []},
           "of": {"trim": file["trim"], "crop": file["crop"], "stamp": [1, 1], "seconds": 4.0, "rate": 24.0}, "by": "scripted"}
    if file["kind"] == "video": out["still"] = {"at": (file["still"] or {}).get("at", 2.0), "shows": "Waiting.", "best": 9, "blurred": False, "choices": [0.5, 2.0, 3.5]}
    return out
def scripted(held, file, asked):
    who = " ".join("{%s}" % one for one in dataset.who_in(held, file)) or "A stranger"
    hair = " with dark red hair" if "who" in held["rules"] and "colour" in held["rules"]["who"] else " with red hair"
    one = [{"part": "who", "text": who + hair}, {"part": "does", "text": " waits" + (" " + asked if asked else "") + "."}]
    return lambda system, content, schema, tokens: json.dumps({"parts": one, "shorter": [one] * 2})
def heard(file):
    start = (file["trim"] or {}).get("start") or 0.0
    said = {"words": "[0.4]We land at six.[1.9]", "language": "English", "check": "We land at sea." if file["file"].endswith("b2.mp4") else "We land at six.",
            "sounds": "Heels on a hard floor are heard in the background.", "music": ""}
    return {"listened": {"stamp": [1, 1], "trim": file["trim"], "sound": True}, "heard": pkg.hear.matched(pkg.hear.record(said, start, 4.0, [(0.4, 1.9, "a woman, low and calm")]), None, start)}
root = tempfile.mkdtemp(prefix="dataset-bench-")
for line in sys.stdin:
    door, given = json.loads(line)
    try:
        if door == "list": answer = [200, {"sets": dataset.listing(root), "models": dataset.models()}]
        elif door == "set": answer = [200, {"set": dataset.load(root, given["id"]), **state(given["id"]), "models": dataset.models()}]
        elif door == "save":
            kept = dataset.save(root, given["set"], given.get("masks_from"))
            answer = [200, {**state(kept["id"]), **kept}]
        elif door == "settle": answer = [200, {"result": {"traits": "red hair"}}]
        elif door in ("look", "check", "write", "hear"):
            held = dataset.load(root, given["id"])
            file = next(one for one in held["files"] if one["id"] == given["file"])
            before = dataset.facts(root, given["id"]).get(file["id"]) or {}
            kept = {key: before[key] for key in ("listened", "heard") if key in before}
            if door == "look": result = {"facts": dataset.keep_facts(root, given["id"], file["id"], {**seen(file, dataset.who_in(held, file)), **kept})}
            elif door == "check": result = {"checked": {model: {"wrong": given["wrong"]} for model in given["for"]}}
            elif door == "hear": result = {"facts": dataset.keep_facts(root, given["id"], file["id"], {**before, **heard(file)})}
            else: result = {"caption": pkg.dataset_write.write(held, file, given["for"], dataset.facts(root, given["id"]).get(file["id"]), scripted(held, file, given.get("asked") or ""), given.get("asked") or "")}
            answer = [200, {"result": result}]
        elif door == "plan":
            held = dataset.load(root, given["id"])
            measured = {"seconds": 8.0, "width": 1280, "height": 720, "plain": ".png", "sound": True, "channels": 2, "rate": 48000}
            answer = [200, {"rev": held["rev"], "rows": pkg.dataset_export.plan(held, dataset.facts(root, given["id"]), given["for"], lambda file: measured, given.get("file"))}]
        elif door == "measure":
            sift, done, failed = pkg.dataset_sift, {}, {}
            for one in dataset.load(root, given["id"])["files"]:
                name = one["file"].split("/")[-1]
                if one["id"] not in given["files"]: continue
                if "broken" in name: failed[one["id"]] = "the picture could not be read"; continue
                made = drawn(name)
                done[one["id"]] = {"of": {"v": sift.VERSION, "stamp": [1, 1], "trim": one["trim"], "crop": one["crop"]}, "width": made.width, "height": made.height,
                                   **sift.judge(made), "print": base64.b64encode(sift._print(made)).decode()}
            sift.keep(root, given["id"], done)
            answer = [200, {"result": {"failed": failed}}]
        elif door == "sift":
            answer = [200, {"measured": sifted(given["id"]), "pairs": pkg.dataset_sift.alike(dataset.load(root, given["id"])["files"], sifted(given["id"]))}]
        elif door == "keep_mask": answer = [200, {"mask": pkg.dataset_masks.keep(root, given["id"], base64.b64decode(given["data"]))}]
        elif door == "mask":
            crop = pkg.crop.parse(json.loads(given["crop"])) if given.get("crop") else None
            answer = [200, base64.b64encode(pkg.dataset_masks.drawn(pkg.dataset_masks.path(root, given["id"], given["name"]), given["as"], crop)).decode()]
        elif door == "disc":
            # What a click finds, or a mask to import: a white disc, clear around it or black.
            from PIL import Image, ImageDraw
            made = Image.new("RGBA", (given["w"], given["h"]), tuple(given["around"]))
            x, y, r = given["x"] * given["w"], given["y"] * given["h"], given["r"] * given["w"]
            ImageDraw.Draw(made).ellipse((x - r, y - r, x + r, y + r), fill=(255, 255, 255, 255))
            held = io.BytesIO(); made.save(held, "PNG")
            answer = [200, base64.b64encode(held.getvalue()).decode()]
        elif door == "stop": answer = [200, {"stopped": True}]
        elif door == "remove": answer = [200, dataset.remove(root, given["id"])]
        else: answer = [404, {"error": "no such door: " + door}]
    except dataset.Conflict as problem: answer = [409, {"error": str(problem)}]
    except dataset.Missing as problem: answer = [404, {"error": str(problem)}]
    except ValueError as problem: answer = [400, {"error": str(problem)}]
    print("@@" + json.dumps(answer), flush=True)
`;
const store = spawn('python3', ['-u', '-c', STORE], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
// Without it every question would wait for ever.
let over = false;
store.on('exit', () => { if (!over) { console.error('the store has stopped'); process.exit(1); } });
const waiting = [];
readline.createInterface({ input: store.stdout }).on('line', (line) => { if (line.startsWith('@@')) waiting.shift()(JSON.parse(line.slice(2))); });
const ask = (door, given = {}) => new Promise((done) => { waiting.push(done); store.stdin.write(`${JSON.stringify([door, given])}\n`); });

const apiStub = `
const ok = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
export const api = {
  async fetchApi(url, options) {
    if (url.startsWith('/continuity/families')) return ok(${JSON.stringify(families)});
    if (url.startsWith('/continuity/dataset/') || url.startsWith('/continuity/stagehand')) return fetch(url, options);
    if (url === '/upload/image') {
      // The name that goes over the wire, which is not always the File's: core fails on one with a folder in it.
      const name = /name="image"; filename="([^"]*)"/.exec(await new Response(options.body).text())[1];
      return name.includes('/') ? new Response('', { status: 500 }) : ok({ name, subfolder: options.body.get('subfolder') });
    }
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

async function open(work) {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  // What a script turns: `broken` fails every save, `slow` runs before an answer,
  // `wrong(file, times)` is what a comparison doubts, the nth time it is asked;
  // `listener` is whether something can listen, `whisper` the words Whisper hears.
  const turn = { broken: false, slow: null, asked: [], compared: [], settled: [], clicks: [], found: null, sought: [], none: [], cuts: [], sheet: null, film: null, wrong: () => ({}), talk: null, whisper: [], listener: { available: false, missing: [{ file: 'moss-audio-4b/model-00001-of-00003.safetensors', folder: 'audio_encoders', url: 'https://example.com/1' }] } };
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
        if (turn.broken && door === 'save') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"the disk is full"}' });
        if (door === 'listener') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(turn.listener) });
        if (['look', 'write', 'hear', 'whisper'].includes(door)) { const given = route.request().postDataJSON(); turn.asked.push([door, given.file, given.for]); if (turn.slow) await turn.slow(door, given); }
        if (door === 'whisper') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: { words: turn.whisper } }) });
        if (door === 'mask') {
          const asked = Object.fromEntries(url.searchParams), sent = route.request().postDataBuffer();
          if (turn.noMasks) return route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"the disk is full"}' });
          const [status, body] = sent ? await ask('keep_mask', { ...asked, data: sent.toString('base64') }) : await ask('mask', asked);
          return sent || status !== 200 ? route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
            : route.fulfill({ contentType: 'image/png', body: Buffer.from(body, 'base64') });
        }
        if (door === 'matte') {
          turn.clicks.push(route.request().postDataJSON());
          return route.fulfill({ contentType: 'application/json', body: '{"result":{"path":"continuity/matte.png [temp]"}}' });
        }
        if (door === 'words') {
          // A disc for every file but those in `none`, kept as the server does.
          const given = route.request().postDataJSON(), masks = {}, none = [];
          turn.sought.push(given);
          if (turn.slow) await turn.slow(door, given);
          for (const file of given.files) {
            if (turn.none.includes(file)) none.push(file);
            else masks[file] = (await ask('keep_mask', { id: given.id, data: turn.found.toString('base64') }))[1].mask;
          }
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: { masks, none, failed: {} } }) });
        }
        if (door === 'shots') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: { cuts: turn.cuts, rate: 24 } }) });
        const given = route.request().postDataJSON() ?? Object.fromEntries(url.searchParams);
        if (door === 'settle') turn.settled.push(given.subject);
        if (door === 'check') { turn.compared.push(given.file); given.wrong = turn.wrong(given.file, turn.compared.filter((id) => id === given.file).length); }
        const [status, body] = await ask(door, given);
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      }
      // Stagehand's own doors are the script's, where it has any.
      if (url.pathname.startsWith('/continuity/stagehand')) {
        const body = await turn.talk?.(url.pathname.slice('/continuity/stagehand'.length), route.request().postDataJSON() ?? Object.fromEntries(url.searchParams));
        return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body ?? {}) });
      }
      if (url.pathname === '/continuity/thumb' || url.pathname === '/view') {
        const name = url.searchParams.get('filename') || '';
        if (turn.sheet && name.includes('sheet')) return route.fulfill({ contentType: 'image/png', body: turn.sheet });
        if (turn.film && name.endsWith('.mp4') && url.pathname === '/view') return route.fulfill({ contentType: 'video/webm', headers: { 'Accept-Ranges': 'bytes' }, body: turn.film });
        if (name === 'matte.png') return route.fulfill({ contentType: 'image/png', body: turn.found });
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
  /** Fill in the page for a new set and make it, for every model. */
  const make = async (page, name, teaches = null) => {
    // The page is drawn again once the sets are read, and a tick set before that is lost.
    await page.waitForFunction(() => { const shelf = document.querySelector('.mmc-ds-shelf'); return shelf && !shelf.textContent.includes('Reading the sets'); });
    await page.locator('.mmc-ds-new input[type=text]').fill(name);
    if (teaches) await page.locator('.mmc-ds-teach', { hasText: teaches }).click();
    for (const tick of await page.locator('.mmc-ds-for input').all()) await tick.check();
    await page.locator('.mmc-ds-new input[type=text]').press('Enter');
    await page.waitForSelector('.mmc-ds-start');
  };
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

  await work({ tab, start, make, drop, shot, row, text, count, saved, settle, undo, turn, ask, check });
  assert.deepEqual(errors, []);
  console.log(results.map((name) => `ok  ${name}`).join('\n'));
  console.log(`${results.length} checks passed`);
  await browser.close();
  over = true;
  store.stdin.end();
}

module.exports = (work) => open(work).catch((error) => {
  console.error(results.map((name) => `ok  ${name}`).join('\n'));
  console.error(error);
  over = true;
  store.kill();
  process.exit(1);
});
