// Browser checks for what is heard on the Dataset bench: typed in where nothing
// listens, written down and corrected where something does. The listener's
// answers are scripted; how they become a record, the checks and the caption
// writer are the real ones.
const assert = require('node:assert/strict');

require('./dataset-pages.cjs')(async ({ tab, start, drop, shot, row, saved, settle, undo, turn, check }) => {
  const page = await tab();
  const part = page.locator('.mmc-ds-panel .mmc-ds-part', { hasText: 'What is heard' });
  const doors = () => turn.asked.map(([door]) => door).join(' ');
  const said = (text) => page.waitForFunction((text) => document.querySelector('.mmc-ds-say').textContent.includes(text), text);

  await check('without a listener the words are typed in, and a recording is captioned from them', async () => {
    await page.locator('.mmc-ds-new input[type=text]').fill('Heard');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.mmc-ds-start');
    await drop(page, [['c3.wav', 'audio/wav'], ['b2.mp4', 'video/mp4']]);
    await page.waitForSelector('.mmc-ds-row');
    await page.locator('.mmc-ds-panel button', { hasText: 'Somebody new' }).click();
    await page.locator('.mmc-ds-pop input').nth(0).fill('Mara');
    await page.keyboard.press('Enter');
    await row(page, 0).locator('.mmc-ds-meta').click();
    assert.match(await part.textContent(), /moss-audio-4b\/model-00001/);
    assert.equal(await part.locator('button', { hasText: 'Listen' }).count(), 0);
    assert.equal(await page.locator('.mmc-ds-panel button', { hasText: 'Write the captions' }).count(), 0);
    await part.locator('button', { hasText: 'Add words' }).click();
    await page.keyboard.type('We land at six.');
    await page.keyboard.press('Enter');
    await settle(page);
    assert.deepEqual((await saved('heard')).files[0].heard.words, [{ start: 0, text: 'We land at six.', sure: true }]);
    await shot(page, 'heard-typed');
    await page.locator('.mmc-ds-panel button', { hasText: 'Write the captions' }).click();
    await said('Captions written: 1.');
    assert.equal(doors(), 'write');
  });

  await check('with one, a run listens before it looks, and only for the model that hears', async () => {
    turn.listener = { available: true, missing: [] };
    turn.asked.length = 0;
    await page.reload();
    await start(page);
    await page.waitForSelector('.mmc-ds-row');
    await row(page, 1).locator('.mmc-ds-meta').click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-panel').textContent.includes('Not listened to yet'));
    await page.locator('.mmc-ds-panel button', { hasText: 'Write the captions' }).click();
    await said('Captions written: 3.');
    assert.equal(doors(), 'hear look write write write');
    assert.match(await page.locator('.mmc-ds-found').textContent(), /not sure of some of the words/);
    await shot(page, 'heard');
  });

  await check('the words are called right, and no caption goes stale by it', async () => {
    await part.locator('button', { hasText: 'Yes' }).click();
    await settle(page);
    const { heard } = (await saved('heard')).files[1];
    assert.deepEqual([heard.by, heard.words[0].sure], ['hand', true]);
    assert.equal((await page.locator('.mmc-ds-found').textContent()).includes('not sure'), false);
    assert.equal(await page.locator('.mmc-ds-jobs button', { hasText: 'Rewrite' }).count(), 0);
  });

  await check('a corrected word makes the caption stale, and Undo takes it back', async () => {
    await part.locator('.mmc-ds-heard input[type=text]').first().fill('We land at seven.');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.mmc-ds-jobs').textContent.includes('Rewrite what changed (1)'));
    await undo(page);
    await settle(page);
    assert.equal((await saved('heard')).files[1].heard.words[0].text, 'We land at six.');
  });

  await check('listening again replaces the correction, as one more step to undo', async () => {
    turn.asked.length = 0;
    await part.locator('button', { hasText: 'Listen again' }).click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-found').textContent.includes('not sure'));
    assert.equal(doors(), 'hear');
    assert.equal((await saved('heard')).files[1].heard, null);
    // The button that asked has the focus, and the panel is drawn all the same.
    await page.waitForFunction(() => document.querySelector('.mmc-ds-panel .mmc-ds-heard.unsure') !== null);
  });

  await check('Whisper is offered where it is there, and changes nothing until its words are taken', async () => {
    assert.equal(await part.locator('button', { hasText: 'Check with Whisper' }).count(), 0);
    turn.listener = { available: true, missing: [], whisper: 'large-v3' };
    await page.reload();
    await start(page);
    await page.waitForSelector('.mmc-ds-row');
    await row(page, 1).locator('.mmc-ds-meta').click();
    const second = part.locator('.mmc-ds-second');
    const whisper = part.locator('button', { hasText: 'Check with Whisper' });
    turn.whisper = [{ start: 0.4, end: 1.9, text: 'we land at six', language: 'English', sure: true }];
    await whisper.click();
    await second.waitFor();
    assert.equal(await second.textContent(), 'Whisper hears the same words.');
    turn.whisper = [{ start: 0.5, end: 1.8, text: 'We land at sea.', language: 'English', sure: true }];
    await whisper.click();
    await page.waitForFunction(() => document.querySelector('.mmc-ds-second')?.textContent.includes('We land at sea.'));
    await settle(page);
    assert.equal((await saved('heard')).files[1].heard, null);
    await shot(page, 'heard-whisper');
    await second.locator('button', { hasText: 'Use these words' }).click();
    assert.equal(await second.textContent(), 'Whisper hears the same words.');
    await settle(page);
    const { heard } = (await saved('heard')).files[1];
    assert.deepEqual([heard.by, heard.words.map(({ text, sure }) => [text, sure]), heard.sounds.length], ['hand', [['We land at sea.', true]], 1]);
    await undo(page);
    await settle(page);
    assert.equal((await saved('heard')).files[1].heard, null);
  });
});
