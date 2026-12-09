// Regression checks for the performance changes. Run: node tests/perf.check.mjs
// Needs playwright (+ chromium) and network access to the CDNs, or LIBS_DIR pointing at
// a folder holding gsap/dist/{gsap,ScrollTrigger}.min.js and lenis/dist/lenis.min.js.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const LIBS = process.env.LIBS_DIR;
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(fs.readFileSync(path.join(root, 'index.html'))); });
await new Promise(r => srv.listen(0, r));
const browser = await chromium.launch();
async function open(qs) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const u = route.request().url(), m = { 'gsap.min.js': 'gsap/dist/gsap.min.js', 'ScrollTrigger.min.js': 'gsap/dist/ScrollTrigger.min.js', 'lenis.min.js': 'lenis/dist/lenis.min.js' };
    if (LIBS) for (const f in m) if (u.endsWith('/' + f)) return route.fulfill({ body: fs.readFileSync(path.join(LIBS, m[f])), contentType: 'text/javascript' });
    if (/fonts\.(googleapis|gstatic)/.test(u)) return route.abort();
    route.continue();
  });
  await page.addInitScript(() => { window.__rf = 0; const t = setInterval(() => { if (window.ScrollTrigger) { clearInterval(t); ScrollTrigger.addEventListener('refresh', () => window.__rf++); } }, 0); });
  await page.goto(`http://localhost:${srv.address().port}/${qs}`); await page.waitForTimeout(5000);
  return { page, errors };
}
let ok = 0; const t = (name, fn) => fn().then(() => { console.log('ok  -', name); ok++; }, e => { console.error('FAIL -', name, '\n', e.message); process.exitCode = 1; });
{ const { page, errors } = await open('?quality=full');
  await t('no page errors', async () => assert.deepEqual(errors, []));
  await t('?quality=full never enables lite', async () => assert.equal(await page.evaluate(() => document.documentElement.classList.contains('lite')), false));
  await t('ScrollTrigger refreshes at most 2x at load (was 5)', async () => assert.ok(await page.evaluate(() => window.__rf) <= 2));
  await t('font stylesheet is loaded non-blocking (media=print swap)', async () => assert.ok(await page.evaluate(() => { const l = document.querySelector('link[href*="fonts.googleapis.com/css2"]'); return ['print', 'all'].includes(l.media) && /media\s*=/.test(l.getAttribute('onload') || l.media); })));
  await page.close(); }
{ const { page } = await open('?quality=lite');
  await t('?quality=lite enables lite and drops backdrop-filter', async () => {
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('lite')), true);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.glass')).backdropFilter), 'none'); });
  await page.close(); }
await browser.close(); srv.close(); console.log(`${ok} checks passed`);
