// NODE_PATH=$(npm root -g) node tests/e2e/flow.cjs [baseUrl]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const base = process.argv[2] || 'http://localhost:4173/';
let n = 0; const ok = (m) => { n++; console.log('  ok   ', m); };
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  const status = () => page.locator('[data-status]').innerText();
  const persona = async (k) => { await page.selectOption('[data-persona-select]', k); await page.waitForTimeout(150); };
  const chip = () => page.locator('.chip4').first().innerText();

  await page.goto(base + '#/new'); await page.waitForSelector('.quote4__big');
  assert.match(await page.locator('[data-quote]').innerText(), /Premium[\s\S]*Agent locks[\s\S]*Pool exposure[\s\S]*Contract quote and local mirror agree/);
  ok('quote shows premium, 100% collateral, zero pool exposure, mirror agreement');

  await page.click('button[type=submit]'); await page.waitForURL(/#\/bonds\/13$/);
  assert.equal(await chip(), 'proposed'); ok('propose lands on the new bond, state proposed');

  await persona('ledger');
  await page.check('input[name=ok]'); await page.click('[data-act=accept] button');
  await page.waitForFunction(() => /Terms accepted/.test(document.querySelector('[data-status]').textContent));
  assert.equal(await chip(), 'accepted'); ok('agent accepts identical terms');

  await page.click('[data-act=fund] button'); await page.waitForFunction(() => /Funded/.test(document.querySelector('[data-status]').textContent));
  assert.equal(await chip(), 'active'); ok('agent funds exact amount');

  await page.fill('[data-act=evidence] input[name=url]', 'https://artifacts.example.evil.test/x');
  await page.click('[data-act=evidence] button');
  await page.waitForFunction(() => /EVIDENCE_REJECTED/.test(document.querySelector('[data-status]').textContent));
  ok('origin bypass refused with stable error code');

  const text = '{"ref":"recon-may-1","status":"complete"}';
  await page.fill('[data-act=evidence] input[name=url]', 'https://artifacts.example/recon-may-1.json');
  await page.fill('[data-act=evidence] textarea', text);
  await page.click('[data-act=evidence] button');
  await page.waitForFunction(() => /Evidence committed/.test(document.querySelector('[data-status]').textContent));
  assert.ok((await page.locator('.hash').innerText()).includes(crypto.createHash('sha256').update(text).digest('hex')));
  ok('evidence hash shown equals independent sha256');

  await persona('keeper'); await page.click('[data-act=verdict] button');
  await page.waitForFunction(() => /Verdict recorded/.test(document.querySelector('[data-status]').textContent));
  assert.equal(await chip(), 'provisional');
  assert.match(await page.locator('#h-set ~ *').first().innerText(), /not final: nothing has been credited/);
  assert.equal(await page.locator('[data-act=finalize] button').isDisabled(), true); ok('verdict provisional; finalise locked; nothing credited');

  await page.click('[data-fixture] summary'); await page.click('[data-adv="90000"]'); await page.waitForTimeout(200);
  await page.click('[data-act=finalize] button');
  await page.waitForFunction(() => /Finalised/.test(document.querySelector('[data-status]').textContent));
  assert.equal(await chip(), 'honoured');
  const body = await page.locator('main').innerText();
  assert.match(body, /Credited to agent/); assert.match(body, /never says funds were received/);
  assert.doesNotMatch(body, /payment (received|successful)|paid out/i); ok('final: credited to claimable, never claims receipt');

  await persona('ledger'); await page.waitForSelector('[data-act=withdraw]');
  await page.click('[data-act=withdraw] button');
  await page.waitForFunction(() => /Withdrawal submitted/.test(document.querySelector('[data-status]').textContent));
  assert.match(await status(), /no host chain to confirm/); ok('withdrawal reported as submitted, not received');

  await page.goto(base + '#/bonds'); await page.waitForSelector('.ledger4');
  await page.fill('input[name=q]', 'catalogue'); await page.press('input[name=q]', 'Enter');
  await page.waitForFunction(() => /4 of 13 bonds/.test(document.querySelector('.count4').textContent));
  await page.selectOption('select[name=state]', 'BREACHED'); await page.click('[data-filters] button');
  await page.waitForFunction(() => /2 of 13 bonds/.test(document.querySelector('.count4').textContent));
  assert.match(page.url(), /q=catalogue&state=BREACHED/); ok('explorer search + status filter, state in URL');

  // XSS: hostile criteria must render as text
  await persona('meridian'); await page.goto(base + '#/new'); await page.waitForSelector('[data-create]');
  await page.fill('[name=criteria]', '<img src=x onerror="window.__pwn=1"> deliver the thing exactly as specified in full');
  await page.fill('[name=ref]', '<b>x</b>'); await page.click('[data-create] button[type=submit]');
  await page.waitForURL(/#\/bonds\/14$/); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__pwn), undefined);
  assert.ok((await page.locator('main').innerText()).includes('<img src=x')); ok('hostile criteria/task ref render as inert text');

  // keyboard: first tab stop is the skip link; focus ring visible
  const kp = await (await browser.newContext()).newPage(); await kp.goto(base + '#/'); await kp.waitForSelector('.nav'); const page2 = kp; await page2.keyboard.press('Tab');
  assert.equal(await page2.evaluate(() => document.activeElement.className), 'skip');
  await page2.keyboard.press('Tab'); await page2.keyboard.press('Tab');
  const outline = await page2.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  assert.notEqual(outline, 'none'); ok('skip link first; focus indicator present');

  // reduced motion
  const rm = await browser.newContext({ reducedMotion: 'reduce' }); const p2 = await rm.newPage();
  await p2.goto(base + '#/bonds/9'); await p2.waitForSelector('.rail');
  assert.equal(await p2.evaluate(() => getComputedStyle(document.querySelector('.rail'), '::after').animationName), 'none'); ok('reduced motion: rail animation disabled');

  assert.deepEqual(errors, []); ok('no uncaught page errors');
  console.log(`${n} e2e checks passed`); await browser.close();
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
