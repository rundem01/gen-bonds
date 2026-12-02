// NODE_PATH=$(npm root -g) AXE=/path/to/axe.min.js node tests/e2e/axe.cjs  (axe-core is installed out of tree)
const { chromium } = require('playwright'); const fs = require('fs');
const axe = fs.readFileSync(process.env.AXE, 'utf8'); const base = 'http://localhost:4173/';
(async () => { const b = await chromium.launch(); let total = 0;
  for (const theme of ['dark', 'light']) for (const r of ['#/', '#/bonds', '#/bonds/9', '#/new', '#/agents', '#/underwrite', '#/developers']) {
    const ctx = await b.newContext({ colorScheme: theme, viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage();
    await p.goto(base + r); await p.waitForTimeout(600); await p.evaluate(`document.documentElement.dataset.theme='${theme}'`); await p.waitForTimeout(100);
    await p.evaluate(axe); const res = await p.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] }));
    for (const v of res.violations) { total++; console.log(theme, r, v.id, v.impact, v.nodes.length, v.nodes[0].target.join(' '), '|', (v.nodes[0].failureSummary || '').split('\n')[1] || ''); }
    await ctx.close(); }
  await b.close(); console.log(total ? total + ' violation groups' : 'axe: 0 violations (wcag2a/aa, 2.1aa, 2.2aa, best-practice) on 7 routes x 2 themes'); })();
