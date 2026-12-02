// Usage: NODE_PATH=$(npm root -g) node tests/e2e/shots.cjs <outdir> [baseUrl]
// Screenshots every route at the five required widths; reports overflow and console errors.
const { chromium } = require('playwright');
const routes = ['#/', '#/bonds', '#/bonds/12', '#/new', '#/agents', '#/agents/0x00000000000000000000000000000000000000b2', '#/underwrite', '#/developers'];
(async () => {
  const out = process.argv[2], base = process.argv[3] || 'http://localhost:4173/';
  const b = await chromium.launch(); let bad = 0;
  for (const w of [320, 375, 768, 1024, 1440]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    for (const r of routes) {
      const p = await ctx.newPage(); const errs = [];
      p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errs.push(m.text()); });
      await p.goto(base + r, { waitUntil: 'load' }); await p.waitForTimeout(700);
      const name = r.replace(/[#/]+/g, '_').replace(/0x0+/, '') || '_home';
      await p.screenshot({ path: `${out}/${name}-w${w}.png`, fullPage: true });
      const sw = await p.evaluate(() => document.documentElement.scrollWidth);
      if (sw > w || errs.length) { bad++; console.log('PROBLEM', w, r, 'scrollWidth', sw, errs.join(' | ')); }
      await p.close();
    }
    await ctx.close();
  }
  await b.close(); console.log(bad ? `${bad} problems` : 'all routes x 5 widths: no horizontal overflow, no console errors');
  process.exit(bad ? 1 : 0);
})();
