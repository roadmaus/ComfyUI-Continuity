// Browser checks for Stagehand on the Dataset bench: its tools over the real
// bench, store and checks, what it changed in the list, and one step back for
// one message. Its replies and the caption model are scripted.
const assert = require('node:assert/strict');

const kept = new Map(), sent = [];
let script = [];

require('./dataset-pages.cjs')(async ({ tab, make, start, drop, shot, row, text, saved, settle, undo, turn, ask, check }) => {
  turn.talk = (door, body) => {
    if (door === '/keep') { kept.set(body.session, body.talk); return { session: body.session }; }
    if (door === '/talks') return { talks: [...kept].map(([session, talk], at) => ({ session, title: talk.title, piece: talk.piece, updated: at + 1, pinned: false, cover: '' })) };
    if (door === '/talk') return { session: body.session, ...kept.get(body.session) };
    if (door === '/memory') return { enabled: true, entries: [], used: 0, cap: 1500, families: [] };
    if (door === '/personas') return { personas: [], attached: '' };
    if (door === '/stop') return { stopped: false };
    if (door) return null;
    sent.push(body);
    const next = script.shift();
    const message = { role: 'assistant', content: next ? '' : 'Done.' };
    if (next) message.tool_calls = next.map(([name, given], at) => ({ id: `c${sent.length}-${at}`, type: 'function', function: { name, arguments: JSON.stringify(given) } }));
    return { result: { choices: [{ message, finish_reason: 'stop' }], usage: { total_tokens: 7 } } };
  };
  const page = await tab();
  await page.evaluate(() => localStorage.setItem('continuity.refiner', JSON.stringify({ backend: 'remote', remoteModel: 'big' })));
  const idle = () => page.waitForFunction(() => document.querySelector('.mmc-sh-send').textContent === '↑');
  /** Say something, with the calls the model makes to it -> their answers. */
  const say = async (words, ...calls) => {
    script = [...calls];
    const before = sent.length;
    await page.locator('.mmc-sh-box').fill(words);
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction((words) => document.querySelector('.mmc-sh-log').textContent.includes(words), words);
    await idle();
    assert.equal(sent.length > before, true, 'the message was not sent');
    return sent.at(-1).messages.filter((message) => message.role === 'tool').slice(-calls.flat().length).map(({ content }) => (typeof content === 'string' ? content : content[0].text));
  };
  const changes = () => page.locator('.mmc-ds-change:visible');
  let ids;

  await check('it opens on the set, over the bench, with the tools and the prompt of this room', async () => {
    await make(page, 'Mara');
    await drop(page, [['a1.png', 'image/png'], ['b2.mp4', 'video/mp4'], ['c3.png', 'image/png']]);
    await page.waitForSelector('.mmc-ds-row');
    // The first files: Stagehand can be let ask about them, once.
    const asks = page.locator('.mmc-ds-say button', { hasText: 'Let Stagehand ask about the set' });
    assert.equal(sent.length, 0);
    script = [[['ask_person', { questions: [{ question: 'What should the set teach?', options: [{ label: 'People' }, { label: 'A style' }] }] }]]];
    await asks.click();
    await page.locator('.mmc-sh-log', { hasText: 'What should the set teach?' }).waitFor();
    assert.match(JSON.stringify(sent[0].messages.at(-1)), /I have added the first files/);
    assert.equal(await asks.count(), 0);
    await shot(page, 'first-run');
    await page.locator('.mmc-sh-box').fill('People.');
    await page.locator('.mmc-sh-box').press('Enter');
    await idle();
    assert.match(sent.at(-1).messages.at(-1).content, /People\./);
    await page.locator('.mmc-ds-hand').click();
    await page.locator('.mmc-ds-panel button', { hasText: 'Somebody new' }).click();
    await page.locator('.mmc-ds-pop input').nth(0).fill('Mara');
    await page.locator('.mmc-ds-pop input').nth(2).fill('woman');
    await page.keyboard.press('Enter');
    await page.locator('.mmc-ds-say button', { hasText: 'Caption the new files' }).click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-say').textContent.includes('Captions written: 9.'));
    ids = (await saved('mara')).files.map((file) => file.id);
    await page.locator('.mmc-ds-hand').click();
    await page.waitForSelector('.mmc-sh');
    assert.equal(await page.locator('.mmc-ds-hand').getAttribute('aria-pressed'), 'true');
    const [set, one] = await say('What is this?', [['see_set', {}], ['read_captions', { part: 'whole' }]]);
    assert.match(set, /^The set "Mara"\. It teaches people, as a LoRA trained with Fizgig/);
    assert.match(set, /\{s\w+\} Mara: trigger word [a-z]{4,6}, class woman/);
    assert.equal(one.split('\n').length, 4);
    const asked = sent.at(-1);
    assert.deepEqual([asked.room, asked.shown, asked.family, asked.film], ['dataset', 'h3', null, null]);
    assert.match(asked.messages[0].content, /The person is on the Dataset bench, on the set "Mara"/);
    const names = asked.tools.map((tool) => tool.function.name);
    assert.equal(names.includes('write_captions') && names.includes('remember') && !names.includes('make_picture') && !names.includes('set_teaches'), true);
    await shot(page, 'stagehand');
    // Held to a group or to these, so that a new tool cannot slip past the chips.
    const [loose, unlisted] = await page.evaluate(async () => {
      const { SET } = await import('/ext/web/creator/datasettools.js');
      const names = Object.keys(SET.tools), grouped = Object.values(SET.groups).flat(), index = SET.index.flatMap(([, rows]) => Object.keys(rows));
      return [names.filter((name) => !grouped.includes(name)).sort(), names.filter((name) => !index.includes(name)).concat(index.filter((name) => !names.includes(name)))];
    });
    assert.deepEqual([loose, unlisted], [['answer_note', 'ask_person', 'find_files', 'load_tools', 'look_at_file', 'read_captions', 'read_personas', 'review_files', 'see_set'], []]);
  });

  await check('"always say her hair colour" is a rule, rewrites only what it must, and is one step back', async () => {
    // One caption is the person's own, and stays.
    await text(page, 2).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Mine.');
    await settle(page);
    const before = await saved('mara');
    turn.asked.length = 0;
    const [rule, wrote] = await say('Always say her hair colour.', [['set_rule', { part: 'who', text: 'Her hair colour, every time.' }]], [['write_captions', { files: ['changed'] }]]);
    assert.match(rule, /^The rule for who is now: Her hair colour, every time\.\n8 captions in 3 files were written from what stood before/);
    assert.match(wrote, /^Wrote 8 of 8 captions\./);
    assert.deepEqual([turn.asked.length, turn.asked.some(([door]) => door === 'look')], [8, false]);
    assert.equal(await text(page, 0).textContent(), 'Mara with dark red hair waits.');
    assert.equal(await text(page, 2).textContent(), 'Mara with red hair waits. Mine.');
    const log = await page.locator('.mmc-sh-log').textContent();
    assert.equal(log.includes('Wrote 2 captions for MiniMax H3.') && log.includes('Wrote 3 captions for MOSS-Image.'), true, log);
    assert.equal(await changes().count(), 2);
    assert.equal(await changes().first().locator('ins').textContent(), 'dark ');
    await shot(page, 'changed');
    await row(page, 0).locator('.mmc-ds-meta').click();
    await undo(page);
    await settle(page);
    const after = await saved('mara');
    assert.deepEqual([after.rules, after.files], [before.rules, before.files]);
    await page.keyboard.press('Control+Shift+z');
    assert.equal(await changes().count(), 2);
  });

  await check('a change is kept, or put back, one at a time and all at once', async () => {
    await page.locator('.mmc-ds-filter', { hasText: 'Just changed' }).click();
    assert.equal(await page.locator('.mmc-ds-row').count(), 2);
    await changes().first().locator('button', { hasText: 'Put back' }).click();
    assert.equal(await text(page, 0).textContent(), 'Mara with red hair waits.');
    await text(page, 1).click();
    await page.keyboard.press('Control+Enter');
    assert.equal(await changes().count(), 0);
    await settle(page);
    let held = (await saved('mara')).files.map((file) => file.captions.h3);
    assert.deepEqual(held.map((one) => [one.by, 'was' in one]), [['hand', false], ['stagehand', false], ['hand', false]]);
    await page.locator('.mmc-ds-model', { hasText: 'MOSS' }).click();
    await page.locator('.mmc-ds-filters button', { hasText: 'Put all back' }).click();
    await settle(page);
    held = (await saved('mara')).files.map((file) => file.captions.moss);
    assert.equal(held.every((one) => one.by === 'hand' && !('was' in one)), true);
    await page.locator('.mmc-ds-filter', { hasText: 'All' }).click();
    await page.locator('.mmc-ds-model', { hasText: 'H3' }).click();
  });

  await check('the small changes land where they are asked for, and a refusal says why', async () => {
    const [one, all, nobody, none, still] = await say('Fix these.', [
      ['fix_captions', { fixes: [{ file: ids[0], models: ['h3'], part: 'whole', text: 'Mara with red hair waits by Mara\'s door' }] }],
      ['replace_words', { find: 'red hair', put: 'auburn hair' }],
      ['fix_captions', { fixes: [{ file: ids[0], models: ['h3'], part: 'whole', text: '{s9zz} waves' }] }],
      ['write_captions', { files: ['missing'] }],
      ['pick_still', { file: ids[0], at: 1 }]]);
    assert.match(one, /now reads:\n\{(s\w+)\} with red hair waits by \{\1\}'s door\./);
    assert.match(all, /^Changed \d captions: h3: /);
    assert.match(nobody, /^Error: Fix 1: \{s9zz\} is nobody in the set/);
    assert.equal(none, 'No caption is missing.');
    assert.match(still, /^Error: \w+ is a picture: only a clip has a still/);
    assert.equal(await text(page, 0).textContent(), 'Mara with auburn hair waits by Mara\'s door.');
    const [asked] = await say('She limps.', [['write_captions', { files: [ids[1]], models: ['h3'], asked: 'and limps' }]]);
    assert.match(asked, /^Wrote 1 of 1 caption/);
    assert.equal(await text(page, 1).textContent(), 'Mara with dark red hair waits and limps.');
  });

  await check('it goes through what is in doubt a few files at a time', async () => {
    await page.locator('.mmc-sh-box').fill('');
    await drop(page, [...Array.from({ length: 5 }, (_, at) => [`w${at}.png`, 'image/png']), ['w5.mp4', 'video/mp4']]);
    await page.waitForFunction(() => document.querySelectorAll('.mmc-ds-row').length === 9);
    await settle(page);
    const all = (await saved('mara')).files.map((file) => file.id), fresh = all.filter((id) => !ids.includes(id));
    const [none] = await say('Do it yourself.', [['fix_captions', { fixes: [{ file: fresh[0], models: ['h3'], part: 'who', text: 'A stranger' }] }]]);
    assert.match(none, /^Error: Fix 1: \w+ has no caption for h3 yet: write_captions writes them/);
    turn.compared.length = 0;
    const [wrote] = await say('Then write them.', [['write_captions', { files: ['missing'] }]]);
    assert.match(wrote, /^Wrote 18 of 18 captions/);
    assert.deepEqual(turn.compared, []);
    turn.wrong = () => ({ whole: 'a red coat' });
    const [doubted] = await say('Check them.', [['check_files', { files: fresh }]]);
    assert.match(doubted, new RegExp(`- ${fresh[0]}: whole \\(h3, krea2, moss\\) may be wrong, it looks like: a red coat\\.`));
    // One request a file, whatever the number of models.
    assert.deepEqual([...turn.compared].sort(), [...fresh].sort());
    await say('Go through them.', [['review_files', {}]]);
    const seen = sent.at(-1).messages.filter((message) => message.role === 'tool').at(-1).content;
    assert.deepEqual([seen.filter((part) => part.type === 'image_url').length, seen[0].text], [4, '4 files. 2 more in doubt: call review_files again when these are done.']);
    assert.match(seen[1].text, /h3:\n  whole: .*\n[^]*In doubt: whole \(h3, krea2, moss\) may be wrong/);
    const [many] = await say('All of them.', [['review_files', { files: all }]]);
    assert.match(many, /^Error: 9 files are too many to see at once/);
    const [fixed] = await say('Put them right.', [['fix_captions', {
      fixes: [{ file: fresh[0], part: 'whole', text: 'A stranger in a red coat' }, { file: fresh[1], models: ['moss'], part: 'whole', text: 'A stranger in a red coat' }, { file: 'f0', part: 'whole', text: 'x' },
        { file: fresh[3], part: 'wears', text: 'a red coat' }],
      fine: [fresh[2]] }]]);
    assert.match(fixed, /for MOSS-Image now reads:\n.*a red coat/);
    assert.match(fixed, new RegExp(`Fine as they stand: ${fresh[2]}\\.\nNot done:\nFix 3: there is no file "f0"`));
    assert.match(fixed, /Fix 4: .* is in one piece/);
    // The second is still wrong for the two models that were not named.
    assert.match(fixed, /4 files still in doubt\.$/);
    const held = (await saved('mara')).files.find((file) => file.id === fresh[0]).captions;
    assert.deepEqual(Object.values(held).map((one) => ['fixed' in one, one.checked.wrong]), Array(3).fill([false, {}]));
    turn.wrong = () => ({});
    const [again] = await say('Write it again.', [['write_captions', { files: [fresh[0]], models: ['h3'] }]]);
    assert.match(again, /^Wrote 1 of 1 caption/);
    turn.compared.length = 0;
    const [checked] = await say('Are they right?', [['check_files', { files: fresh.slice(0, 2) }]]);
    assert.equal(checked, 'Compared 2 of 2 files.\nEverything fits.');
    assert.deepEqual(turn.compared, fresh.slice(0, 2));
    await page.evaluate(() => document.activeElement?.blur());
    for (const id of all.filter((one) => !ids.includes(one))) {
      await row(page, (await saved('mara')).files.findIndex((file) => file.id === id)).locator('.mmc-ds-meta').click();
      await page.locator('.mmc-ds-remove').click();
      await settle(page);
    }
  });

  await check('what the person types while it writes is theirs, and stays when its message is taken back', async () => {
    let typed = false;
    turn.slow = async (door) => {
      if (typed || door !== 'write') return;
      typed = true;
      await text(page, 2).click();
      await page.keyboard.press('End');
      await page.keyboard.type(' Typed.');
    };
    await say('Again, all of it.', [['set_rule', { part: 'cam', text: 'Nothing.' }]], [['write_captions', { files: ['all'], models: ['h3'], by_hand: true }]]);
    turn.slow = null;
    assert.match(await text(page, 2).textContent(), / Typed\.$/);
    assert.equal(await page.evaluate(() => document.activeElement?.closest('.mmc-ds-row') !== null), true, 'the caret was taken out of the caption');
    await settle(page);
    await undo(page);
    await undo(page);
    await settle(page);
    const held = await saved('mara');
    assert.equal('cam' in held.rules, false);
    assert.doesNotMatch(held.files[2].captions.h3.parts.map(([, words]) => words).join(''), /Typed/);
  });

  await check('a group that is not allowed is refused, and the bench has its own Undo', async () => {
    await page.locator('.mmc-sh-quietbtn[aria-expanded]:not(.mmc-sh-personabtn)').click();
    assert.deepEqual(await page.locator('.mmc-sh-allow[data-group]').evaluateAll((chips) => chips.map((chip) => chip.dataset.group)), ['captions', 'set', 'memory']);
    await page.locator('.mmc-sh-allow[data-group="set"]').click();
    const [refused] = await say('A rule.', [['set_rule', { part: 'who', text: 'x' }]]);
    assert.match(refused, /the person has not allowed changes to the set in this conversation/);
    assert.equal(await page.locator('.mmc-sh-log button', { hasText: 'Undo what it did' }).count(), 0);
  });

  await check('Stop ends the writing, and leaving the set closes the window; the conversation comes back with it', async () => {
    turn.slow = async (door) => { if (door === 'write') { turn.slow = null; await page.locator('.mmc-sh-send').click(); } };
    script = [[['write_captions', { files: ['all'], by_hand: true }]]];
    turn.asked.length = 0;
    await page.locator('.mmc-sh-box').fill('All again.');
    await page.locator('.mmc-sh-box').press('Enter');
    await page.waitForFunction(() => document.querySelector('.mmc-sh-log').textContent.includes('Stopped.'));
    await idle();
    assert.equal(turn.asked.filter(([door]) => door === 'write').length, 1);
    await settle(page);
    await page.locator('.mmc-ds-crumb').click();
    await page.waitForSelector('.mmc-ds-shelf');
    assert.equal(await page.locator('.mmc-sh').count(), 0);
    await start(page);
    await page.evaluate(() => 0);
    await page.waitForSelector('.mmc-ds-card, .mmc-ds-row');
    if (await page.locator('.mmc-ds-cardopen').count()) await page.locator('.mmc-ds-cardopen').click();
    await page.waitForSelector('.mmc-ds-row');
    await page.locator('.mmc-ds-hand').click();
    await page.waitForFunction(() => document.querySelector('.mmc-sh-log')?.textContent.includes('Always say her hair colour.'));
  });
});
