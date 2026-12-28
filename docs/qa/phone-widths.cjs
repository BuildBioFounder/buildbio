// BuildBio pre-launch QA, Layer 4 (phone widths). Run by .github/workflows/qa-site-checks.yml.
//
// (.cjs: a plain Node script. The folder's package.json marks .js files here as ES modules, for the k6 script.)
// Opens each public page of the live site in headless Chrome at the phone widths the QA
// protocol names (360, 375, 390, 412) and at two sideways sizes, and measures:
//   sideways scroll, base and input text size, small buttons, the menu, script errors, failed requests.
// Reads only: analytics and the funnel beacon are blocked, nothing is typed or submitted,
// and the QR address /v/ is never opened.
const puppeteer = require('puppeteer-core');

const SITE = process.env.SITE || 'https://buildbio.app';
const DEMO = '9a9385b0-86eb-4dc0-8f21-e8e92003356e';
const PAGES = [
  '/home.html', '/how-it-works.html', '/pricing.html', '/faq.html', '/about.html', '/mission.html', '/community.html',
  '/contact.html', '/brands.html', '/categories.html', '/disciplines.html', '/search.html', '/search.html?make=Toyota',
  '/shop.html', '/start.html', '/signup.html', '/login.html', '/password-reset.html', '/terms.html', '/privacy.html',
  '/vehicle-profile.html?id=' + DEMO, '/vehicle-status-unavailable.html', '/not-a-real-page'
];
const SIZES = [
  { w: 360, h: 800, name: '360' }, { w: 375, h: 812, name: '375' }, { w: 390, h: 844, name: '390' }, { w: 412, h: 915, name: '412' },
  { w: 740, h: 360, name: '740 sideways' }, { w: 915, h: 412, name: '915 sideways' }
];
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-S921U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 BuildBioQA/1';
const BLOCK = /googletagmanager\.com|google-analytics\.com|doubleclick\.net|log_funnel_event/;

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const rows = [];
  for (const size of SIZES) {
    const page = await browser.newPage();
    await page.setUserAgent(UA);
    await page.setViewport({ width: size.w, height: size.h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.setRequestInterception(true);
    let errors = [], failed = [];
    page.on('request', r => (BLOCK.test(r.url()) ? r.abort() : r.continue()));
    page.on('pageerror', e => errors.push(String(e.message || e).slice(0, 160)));
    page.on('console', m => { if (m.type() === 'error') errors.push(('console: ' + m.text()).slice(0, 160)); });
    page.on('response', r => { if (r.status() >= 400 && !BLOCK.test(r.url())) failed.push(r.status() + ' ' + r.url().slice(0, 120)); });
    for (const path of PAGES) {
      errors = []; failed = [];
      const row = { page: path, size: size.name };
      try {
        const t0 = Date.now();
        const res = await page.goto(SITE + path, { waitUntil: 'networkidle2', timeout: 45000 });
        row.status = res ? res.status() : 0;
        row.ms = Date.now() - t0;
        await new Promise(r => setTimeout(r, 400));
        Object.assign(row, await page.evaluate(() => {
          const de = document.documentElement;
          const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity || '1') > 0.01; };
          const px = el => parseFloat(getComputedStyle(el).fontSize);
          const inputs = Array.from(document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea')).filter(vis);
          const controls = Array.from(document.querySelectorAll('button, select, input[type=submit], a.btn, a.ncta, a.cta-btn, .btn-primary, .btn-secondary')).filter(vis);
          const small = controls.filter(el => el.getBoundingClientRect().height < 43.5).map(el => (el.className || el.tagName).toString().slice(0, 30) + ':' + Math.round(el.getBoundingClientRect().height));
          const ham = document.querySelector('.ham'), logo = document.querySelector('.nav .logo');
          const links = Array.from(document.querySelectorAll('.nav-r .nl, .nav-r .ncta')).filter(vis);
          let navClash = false;
          if (logo && links.length) {
            const lr = logo.getBoundingClientRect();
            navClash = links.some(a => { const r = a.getBoundingClientRect(); return r.left < lr.right - 1 || r.height > 60; });
          }
          return {
            overflow: de.scrollWidth - de.clientWidth,
            bodyFont: px(document.body),
            minInputFont: inputs.length ? Math.min.apply(null, inputs.map(px)) : null,
            smallControls: small.slice(0, 6), smallCount: small.length,
            menuButton: !!(ham && vis(ham)), desktopLinks: links.length, navClash
          };
        }));
      } catch (e) { row.fail = String(e.message || e).slice(0, 160); }
      row.errors = errors.slice(0, 4); row.failed = failed.slice(0, 4);
      rows.push(row);
    }
    await page.close();
  }
  await browser.close();

  const bad = r => r.fail || (r.status >= 400 && r.page !== '/not-a-real-page') || r.overflow > 1 || r.bodyFont < 16 || (r.minInputFont !== null && r.minInputFont < 16) || r.navClash || r.errors.length || r.failed.filter(f => !/not-a-real-page/.test(f)).length;
  for (const r of rows) console.log((bad(r) ? 'CHECK ' : 'ok    ') + JSON.stringify(r));
  const bySize = {};
  for (const r of rows) {
    const s = bySize[r.size] = bySize[r.size] || { pages: 0, overflow: 0, smallText: 0, navClash: 0, scriptErrors: 0, failedLoads: 0, smallControls: 0, slowest_ms: 0 };
    s.pages++; if (r.overflow > 1) s.overflow++; if (r.bodyFont < 16 || (r.minInputFont !== null && r.minInputFont < 16)) s.smallText++;
    if (r.navClash) s.navClash++; if (r.errors.length) s.scriptErrors++; if (r.fail || (r.status >= 400 && r.page !== '/not-a-real-page')) s.failedLoads++;
    if (r.smallCount) s.smallControls++; s.slowest_ms = Math.max(s.slowest_ms, r.ms || 0);
  }
  console.log('\nQA-PHONE ' + JSON.stringify(bySize));
})().catch(e => { console.error('QA-PHONE-FAILED ' + (e && e.stack || e)); process.exit(1); });
