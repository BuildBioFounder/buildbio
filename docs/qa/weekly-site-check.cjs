// BuildBio weekly site check, the measuring half. Run by .github/workflows/weekly-site-check.yml.
//
// What it is for: the weekly site check used to run on the founder's laptop, which rendered every
// page in a browser and loaded the live site. A cloud session can do neither, so the measuring
// moved here, to GitHub's machines, and a cloud routine reads the result and does the judging
// (cleanup decision 7, ledger 1691). This script measures and reports. It never fixes anything.
//
// It first measures a built-in page with four known faults; if the ruler misses one, the run
// goes red. Then it does five things, in this order:
//   1. LAYOUT   every .html page found in this checkout, served from the checkout itself, in
//               headless Chrome at 360, 390 and 412 wide: viewport tag, sideways scroll, base and
//               input text size, controls under 44 px, the fonts actually used, script errors,
//               files a page asks for that are not in the repo.
//   2. BUILDER  the no-account builder opens and moves through every step. Save is never pressed.
//   3. EMAIL    the sign-up page's own email rule accepts six sample addresses and rejects three
//               malformed ones. The rule is read from the page; nothing is submitted.
//   4. LIVE     on the live site, every address in the sitemap answers 200 and every internal
//               link found in the pages resolves.
//   5. QR       a build's printed code redirects to its profile page.
//
// What it must never do, and how that is kept:
//   - No account, no sign-in, no form is submitted.
//   - In the browser every request that is not a plain read is refused before it leaves, and so
//     is all analytics. That covers the visit counter (funnel beacon) and anything a page might
//     try to save.
//   - The live checks are plain page reads with a user agent that names itself as automated.
//     The QR address does not count an automated read as a scan (api/v/[pid].js), so the scan
//     count is not touched. Its rate limiter counts the one read, like any other.
//   - Nothing private is printed: this repository's run logs are public. No build id, public
//     code, name or address appears in the output.
//
// A finding is a result, not a failure: the job stays green when pages have problems. It goes
// red only when the measuring itself broke, so a red run always means "this check needs fixing".
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(process.env.SITE_ROOT || process.cwd());
const SITE = (process.env.SITE || 'https://buildbio.app').replace(/\/+$/, '');
const OUT = process.env.SITE_CHECK_OUT || path.join(process.cwd(), 'site-check-result.json');
const ONLY = (process.env.SITE_CHECK_ONLY || '').split(',').map(s => s.trim()).filter(Boolean);
const WIDTHS = [{ w: 360, h: 800 }, { w: 390, h: 844 }, { w: 412, h: 915 }];
const UA_PHONE = 'Mozilla/5.0 (Linux; Android 14; SM-S921U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 BuildBioSiteCheck/1';
// "crawler" and "curl/" are two of the names api/v/[pid].js treats as automated, so no scan is recorded.
const UA_FETCH = 'BuildBioSiteCheck/1 (weekly site check; crawler; curl/8; not a visitor)';
const SKIP_DIRS = new Set(['node_modules', 'docs', 'api']);
const BRAND_FONTS = ['Barlow Condensed', 'DM Sans'];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.ttf': 'font/ttf', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json'
};

// A page with four known faults, never part of the site. Each run measures it first: if the
// ruler does not catch all four, the run goes red instead of reporting a clean site it cannot see.
const SELFTEST_PATH = '/__site_check_selftest.html';
const SELFTEST_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>site check self test</title>' +
  '<style>body{margin:0;font-size:14px}</style></head><body><div style="width:640px;height:12px;background:#ccc"></div><p>base text at 14</p>' +
  '<input type="text" style="font-size:12px" value="input at 12"><button type="button" style="height:30px;min-height:0;padding:0 8px">30 high</button></body></html>';
const SELFTEST_EXPECT = ['sideways scroll', 'base text 14', 'input text 12', 'control(s) under 44px'];

const wants = part => ONLY.length === 0 || ONLY.includes(part);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- the pages, counted from the folder ----------

function findPages(root) {
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full); continue; }
      if (e.name.endsWith('.html')) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  })(root);
  return out.sort();
}

// ---------- a small static server over the checkout ----------

function startServer(root) {
  const server = http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch (_e) { p = '/'; }
    if (p === '/') p = '/home.html';
    if (p === SELFTEST_PATH) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(SELFTEST_HTML); }
    let file = path.join(root, p);
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    // vercel.json serves /pricing from pricing.html; do the same so page links work here.
    if (!path.extname(file) && fs.existsSync(file + '.html')) file += '.html';
    fs.readFile(file, (err, buf) => {
      if (err) {
        const nf = path.join(root, '404.html');
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(fs.existsSync(nf) ? fs.readFileSync(nf) : 'not found');
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, base: 'http://127.0.0.1:' + server.address().port })));
}

// ---------- which requests a page may make ----------

// Returns 'allow' or the reason it is refused. Pure, so it can be tested without a browser.
function requestVerdict(method, url, base) {
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return 'allow';
  if (url.startsWith(base + '/') || url === base) return 'allow';
  let host = '';
  try { host = new URL(url).hostname; } catch (_e) { return 'unreadable address'; }
  if (/googletagmanager\.com$|google-analytics\.com$|doubleclick\.net$/.test(host)) return 'analytics';
  if (String(method).toUpperCase() !== 'GET') return 'not a plain read';
  if (host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com') return 'allow';
  if (host.endsWith('.supabase.co')) return 'allow'; // public reads only; every write was refused one line up
  return 'other site';
}

// ---------- what is measured on a page (runs inside the page) ----------

/* istanbul ignore next */
function measureInPage() {
  const de = document.documentElement;
  const vis = el => {
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity || '1') > 0.01;
  };
  const px = el => parseFloat(getComputedStyle(el).fontSize);
  const label = el => ((el.id ? '#' + el.id : '') || (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/)[0] : '') || el.tagName.toLowerCase()).slice(0, 32);
  const inputs = Array.from(document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea')).filter(vis);
  const controls = Array.from(document.querySelectorAll('button, select, input[type=submit], input[type=button], a.btn, a.ncta, a.cta-btn, .btn-primary, .btn-secondary, [role=button]')).filter(vis);
  const small = controls.filter(el => el.getBoundingClientRect().height < 43.5).map(el => label(el) + ':' + Math.round(el.getBoundingClientRect().height));
  const wide = Array.from(document.images).filter(vis).filter(img => img.getBoundingClientRect().width > de.clientWidth + 1).length;
  const fonts = {};
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node, seen = 0;
  while ((node = walker.nextNode()) && seen < 3000) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    const el = node.parentElement;
    if (!el || el.closest('script,style,noscript') || !vis(el)) continue;
    seen++;
    const fam = getComputedStyle(el).fontFamily.split(',')[0].replace(/["']/g, '').trim();
    fonts[fam] = (fonts[fam] || 0) + 1;
  }
  return {
    viewportMeta: !!document.querySelector('meta[name=viewport]'),
    overflow: de.scrollWidth - de.clientWidth,
    bodyFont: px(document.body),
    minInputFont: inputs.length ? Math.min.apply(null, inputs.map(px)) : null,
    smallCount: small.length,
    smallControls: Array.from(new Set(small)).slice(0, 6),
    wideImages: wide,
    fonts
  };
}

function problemsOf(m) {
  const out = [];
  if (m.loadError) { out.push('did not load: ' + m.loadError); return out; }
  if (m.viewportMeta === false) out.push('no viewport tag');
  if (m.overflow > 1) out.push('sideways scroll ' + Math.round(m.overflow) + 'px');
  if (typeof m.bodyFont === 'number' && m.bodyFont < 16) out.push('base text ' + m.bodyFont + 'px');
  if (typeof m.minInputFont === 'number' && m.minInputFont < 16) out.push('input text ' + m.minInputFont + 'px');
  if (m.smallCount > 0) out.push(m.smallCount + ' control(s) under 44px: ' + m.smallControls.join(', '));
  if (m.wideImages > 0) out.push(m.wideImages + ' image(s) wider than the screen');
  if (m.scriptErrors && m.scriptErrors.length) out.push('script error: ' + m.scriptErrors[0]);
  if (m.missing && m.missing.length) out.push('missing file: ' + m.missing.join(', '));
  return out;
}

async function openBrowser() {
  const puppeteer = require('puppeteer-core');
  const exe = process.env.CHROME;
  if (!exe) throw new Error('no Chrome found (CHROME is empty)');
  return puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
}

async function preparePage(browser, base, size, log) {
  const page = await browser.newPage();
  await page.setUserAgent(UA_PHONE);
  await page.setViewport({ width: size.w, height: size.h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setRequestInterception(true);
  page.on('request', r => {
    const verdict = requestVerdict(r.method(), r.url(), base);
    if (verdict === 'allow') return r.continue().catch(() => {});
    log.refused[verdict] = (log.refused[verdict] || 0) + 1;
    return r.abort().catch(() => {});
  });
  page.on('pageerror', e => log.errors.push(String((e && e.message) || e).slice(0, 140)));
  page.on('response', r => {
    if (r.status() === 404 && r.url().startsWith(base + '/')) log.missing.push(new URL(r.url()).pathname.slice(0, 80));
  });
  return page;
}

// ---------- 0. the ruler, checked against a page with known faults ----------

async function runSelfTest(browser, base) {
  const log = { refused: {}, errors: [], missing: [] };
  const page = await preparePage(browser, base, WIDTHS[0], log);
  try {
    await page.goto(base + SELFTEST_PATH, { waitUntil: 'networkidle2', timeout: 30000 });
    const found = problemsOf(await page.evaluate(measureInPage));
    const missed = SELFTEST_EXPECT.filter(want => !found.some(f => f.includes(want)));
    return { ok: missed.length === 0, caught: SELFTEST_EXPECT.length - missed.length, of: SELFTEST_EXPECT.length, missed };
  } finally { await page.close(); }
}

// ---------- 1. layout ----------

async function runLayout(browser, base, pages) {
  const rows = [];
  for (const size of WIDTHS) {
    const log = { refused: {}, errors: [], missing: [] };
    const page = await preparePage(browser, base, size, log);
    for (const rel of pages) {
      log.errors = []; log.missing = [];
      const row = { page: rel, width: size.w };
      try {
        const res = await page.goto(base + '/' + rel, { waitUntil: 'networkidle2', timeout: 30000 });
        row.status = res ? res.status() : 0;
        await sleep(300);
        let measured;
        // A page that sends a signed-out visitor elsewhere can swap under the first look; look once more.
        try { measured = await page.evaluate(measureInPage); } catch (_e) { await sleep(900); measured = await page.evaluate(measureInPage); }
        const landed = new URL(page.url()).pathname.replace(/^\//, '');
        if (landed !== rel) row.redirectedTo = landed.slice(0, 60); else Object.assign(row, measured);
      } catch (e) { row.loadError = String((e && e.message) || e).slice(0, 140); }
      row.scriptErrors = Array.from(new Set(log.errors)).slice(0, 3);
      // Addresses only the host serves (its functions and its own scripts) are not files in the repo.
      row.missing = Array.from(new Set(log.missing.filter(p => p !== '/' + rel && !/^\/(api|_vercel)\//.test(p)))).slice(0, 4);
      // A page that redirects when signed out is listed as such; the page it lands on has its own row.
      row.problems = row.redirectedTo ? [] : problemsOf(row);
      rows.push(row);
    }
    await page.close();
  }
  return rows;
}

function summarizeLayout(rows, pages) {
  const byPage = new Map();
  for (const r of rows) {
    if (!byPage.has(r.page)) byPage.set(r.page, { page: r.page, widths: {}, redirectedTo: null });
    const p = byPage.get(r.page);
    if (r.redirectedTo) p.redirectedTo = r.redirectedTo;
    for (const what of r.problems) (p.widths[what] = p.widths[what] || []).push(r.width);
  }
  // One row per page for the dated audit table: the worst number seen across the three widths.
  const table = new Map();
  for (const r of rows) {
    if (!table.has(r.page)) table.set(r.page, { page: r.page, result: 'clean', overflow: 0, base_text: null, input_text: null, small_controls: 0 });
    const t = table.get(r.page);
    if (r.redirectedTo) { t.result = 'redirects to ' + r.redirectedTo + ' when signed out'; continue; }
    if (r.problems.length) t.result = 'findings';
    if (typeof r.overflow === 'number') t.overflow = Math.max(t.overflow, Math.round(r.overflow));
    if (typeof r.bodyFont === 'number') t.base_text = t.base_text === null ? r.bodyFont : Math.min(t.base_text, r.bodyFont);
    if (typeof r.minInputFont === 'number') t.input_text = t.input_text === null ? r.minInputFont : Math.min(t.input_text, r.minInputFont);
    if (typeof r.smallCount === 'number') t.small_controls = Math.max(t.small_controls, r.smallCount);
  }
  const problems = [], redirects = [];
  for (const p of byPage.values()) {
    if (p.redirectedTo) redirects.push({ page: p.page, to: p.redirectedTo });
    const list = Object.entries(p.widths).map(([what, widths]) => ({ what, widths }));
    if (list.length) problems.push({ page: p.page, found: list });
  }
  const fonts = {};
  for (const r of rows) for (const [fam, n] of Object.entries(r.fonts || {})) fonts[fam] = (fonts[fam] || 0) + n;
  const total = Object.values(fonts).reduce((a, b) => a + b, 0) || 1;
  const fontShare = Object.entries(fonts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([family, n]) => ({ family, share: Math.round((n / total) * 1000) / 10, brand: BRAND_FONTS.includes(family) }));
  return {
    widths: WIDTHS.map(s => s.w),
    pages_measured: pages.length,
    loads: rows.length,
    pages_with_problems: problems.length,
    pages_redirecting_signed_out: redirects.length,
    pages_clean: pages.length - problems.length - redirects.length,
    problems,
    signed_out_redirects: redirects,
    fonts: fontShare,
    page_rows: Array.from(table.values())
  };
}

// ---------- 2. builder ----------

async function runBuilder(browser, base) {
  const out = { opened: false, steps: [], save_pressed: false, errors: [] };
  if (!fs.existsSync(path.join(ROOT, 'start.html'))) { out.note = 'start.html is not in the repo'; return out; }
  const log = { refused: {}, errors: [], missing: [] };
  const page = await preparePage(browser, base, WIDTHS[1], log);
  try {
    const res = await page.goto(base + '/start.html', { waitUntil: 'networkidle2', timeout: 30000 });
    out.opened = !!res && res.status() === 200 && await page.evaluate(() => !!document.querySelector('#step1.active'));
    if (!out.opened) return out;
    // Screen 1: a year, a listed make and its first model. All three lists ship with the page.
    out.filled = await page.evaluate(() => {
      const fire = el => el.dispatchEvent(new Event('change', { bubbles: true }));
      const pick = (sel, want) => {
        const el = document.querySelector(sel); if (!el) return false;
        const opts = Array.from(el.options).filter(o => o.value && !/^__/.test(o.value));
        const o = (want && opts.find(x => x.value === want)) || opts[0];
        if (!o) return false; el.value = o.value; fire(el); return true;
      };
      const year = pick('#v-year');
      const make = pick('#v-make', 'Toyota');
      const model = pick('#v-model');
      return { year, make, model };
    });
    const active = () => page.evaluate(() => { const p = document.querySelector('.panel.active'); return p ? p.id : null; });
    const total = await page.evaluate(() => document.querySelectorAll('.panel[id^=step]').length);
    for (let n = 1; n < total; n++) {
      // The page's own forward button on this screen; Save sits on the last screen and is never pressed.
      const pressed = await page.evaluate(step => {
        const btn = Array.from(document.querySelectorAll('#step' + step + ' button')).find(b => new RegExp('goStep\\(' + (step + 1) + '\\)').test(b.getAttribute('onclick') || ''));
        if (!btn) return false; btn.click(); return true;
      }, n);
      await sleep(250);
      const now = await active();
      out.steps.push({ from: n, to: n + 1, button_found: pressed, ok: pressed && now === 'step' + (n + 1) });
      if (now !== 'step' + (n + 1)) break;
    }
    out.screens = total;
    out.reached_last = out.steps.length === total - 1 && out.steps.every(s => s.ok);
  } catch (e) { out.errors.push(String((e && e.message) || e).slice(0, 140)); }
  out.errors = out.errors.concat(Array.from(new Set(log.errors))).slice(0, 4);
  out.requests_refused = log.refused;
  await page.close();
  return out;
}

// ---------- 3. the sign-up page's email rule ----------

const EMAIL_ACCEPT = ['chris@example.com', 'boss@example.com', 'first.last@example.com', 'name+tag@example.com', 'user@example.co.uk', 'a_b-c@mail.example.org'];
const EMAIL_REJECT = ['plainaddress', 'name@', 'name@domain'];

function emailRuleFrom(html) {
  const m = /\/(\^[^\n]{4,200}?\$)\/\.test\(email\)/.exec(html || '');
  return m ? m[1] : null;
}

function checkEmailRule(repoHtml, liveHtml) {
  const out = { found: false, accepts: 0, rejects: 0, wrong: [], live_matches_repo: null };
  const source = emailRuleFrom(repoHtml);
  if (!source) { out.note = 'the email rule was not found on signup.html'; return out; }
  let re;
  try { re = new RegExp(source); } catch (_e) { out.note = 'the email rule on signup.html could not be read'; return out; }
  out.found = true;
  for (const a of EMAIL_ACCEPT) { if (re.test(a)) out.accepts++; else out.wrong.push('refused a good address: ' + a); }
  for (const a of EMAIL_REJECT) { if (!re.test(a)) out.rejects++; else out.wrong.push('accepted a malformed address: ' + a); }
  out.ok = out.accepts === EMAIL_ACCEPT.length && out.rejects === EMAIL_REJECT.length;
  if (typeof liveHtml === 'string') out.live_matches_repo = emailRuleFrom(liveHtml) === source;
  return out;
}

// ---------- 4. the live site ----------

async function read(url, opts) {
  const o = opts || {};
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, { method: 'GET', redirect: o.manual ? 'manual' : 'follow', headers: Object.assign({ 'User-Agent': UA_FETCH }, o.headers || {}), signal: AbortSignal.timeout(20000) });
      const text = o.text ? await res.text() : (await res.arrayBuffer(), null);
      return { status: res.status, location: res.headers.get('location'), text };
    } catch (e) {
      if (attempt === 2) return { status: 0, error: String((e && e.message) || e).slice(0, 100) };
      await sleep(1500);
    }
  }
  return { status: 0 };
}

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}

// Internal links written in the pages' own markup. Scripts and styles are left out: links built
// in code carry a build's id and are covered by the sitemap and QR checks.
function internalLinks(pages, readPage) {
  const found = new Map();
  for (const rel of pages) {
    const html = String(readPage(rel)).replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<style\b[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
    const re = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let m;
    while ((m = re.exec(html))) {
      const raw = (m[1] !== undefined ? m[1] : m[2]).trim();
      if (!raw || raw.startsWith('#') || /^(mailto:|tel:|sms:|javascript:|data:)/i.test(raw) || /[${}<>\s]/.test(raw)) continue;
      let u;
      try { u = new URL(raw, 'https://buildbio.app/' + rel); } catch (_e) { continue; }
      if (u.hostname !== 'buildbio.app' && u.hostname !== 'www.buildbio.app') continue;
      if (/^\/(v|go|api|b)\//.test(u.pathname)) continue; // each of these records a visit or a click
      const key = u.pathname;
      if (!found.has(key)) found.set(key, { path: key, sample: u.pathname + u.search, from: rel });
    }
  }
  return Array.from(found.values()).sort((a, b) => a.path.localeCompare(b.path));
}

async function runLive(pages) {
  const out = { site: SITE };
  const sm = await read(SITE + '/sitemap.xml', { text: true });
  const locs = sm.status === 200 ? Array.from(sm.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)).map(m => m[1]) : [];
  const smResults = await inBatches(locs, 4, async loc => ({ loc, r: await read(loc.replace(/^https:\/\/(www\.)?buildbio\.app/, SITE)) }));
  out.sitemap = {
    status: sm.status, listed: locs.length, ok: smResults.filter(x => x.r.status === 200).length,
    failed: smResults.filter(x => x.r.status !== 200).map(x => ({ address: new URL(x.loc).pathname, status: x.r.status }))
  };
  // The builds sitemap lists one address per public build. Only the count and the answers are kept.
  const bs = await read(SITE + '/sitemap-builds.xml', { text: true });
  const builds = bs.status === 200 ? Array.from(bs.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)).map(m => m[1].replace(/&amp;/g, '&')) : [];
  const bResults = await inBatches(builds.slice(0, 5), 5, async loc => read(loc.replace(/^https:\/\/(www\.)?buildbio\.app/, SITE)));
  out.builds_sitemap = { status: bs.status, listed: builds.length, sampled: bResults.length, sampled_ok: bResults.filter(r => r.status === 200).length };

  const links = internalLinks(pages, rel => fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  const lResults = await inBatches(links, 4, async l => ({ l, r: await read(SITE + l.sample) }));
  out.links = {
    checked: links.length, ok: lResults.filter(x => x.r.status >= 200 && x.r.status < 400).length,
    failed: lResults.filter(x => !(x.r.status >= 200 && x.r.status < 400)).map(x => ({ link: x.l.path, status: x.r.status, on_page: x.l.from }))
  };
  const signup = await read(SITE + '/signup.html', { text: true });
  out.signup_live = signup.status === 200 ? signup.text : null;
  return out;
}

// ---------- 5. the printed code ----------

async function runQr() {
  const out = { ran: false };
  // The site's own public key and project address, read from the repo so they are written in one place.
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, 'api', 'sitemap-builds.js'), 'utf8'); } catch (_e) { /* handled below */ }
  const url = (/SUPABASE_URL\s*=\s*'([^']+)'/.exec(src) || [])[1];
  const key = (/SUPABASE_ANON_KEY\s*=\s*'(sb_publishable_[^']+)'/.exec(src) || [])[1];
  if (!url || !key) { out.note = 'the public key was not found in the repo'; return out; }
  const q = await read(url + '/rest/v1/vehicles?select=vehicle_public_id&garage_visibility=eq.public&primary_photo=not.is.null&vehicle_status=neq.stolen&vehicle_public_id=not.is.null&order=created_at.asc&limit=1', { text: true, headers: { apikey: key, Authorization: 'Bearer ' + key } });
  let pid = null;
  try { pid = (JSON.parse(q.text || '[]')[0] || {}).vehicle_public_id || null; } catch (_e) { pid = null; }
  if (!pid || !/^[0-9a-f]{8}$/i.test(pid)) { out.note = 'no public build with a printed code could be read (HTTP ' + q.status + ')'; return out; }
  out.ran = true;
  const first = await read(SITE + '/v/' + pid, { manual: true });
  out.status = first.status;
  const loc = first.location || '';
  out.points_to_profile = /^\/vehicle-profile\.html\?id=[0-9a-f-]{36}/i.test(loc);
  if (out.points_to_profile) out.profile_status = (await read(SITE + loc.replace(/&qr=1$/, ''))).status;
  out.ok = [301, 302, 307, 308].includes(out.status) && out.points_to_profile && out.profile_status === 200;
  return out;
}

// ---------- run ----------

function oneLine(result) {
  const L = result.layout, V = result.live, parts = [];
  if (result.selftest) parts.push('ruler ' + (result.selftest.ok ? `ok (${result.selftest.caught} of ${result.selftest.of} known faults caught)` : 'NOT ok'));
  if (L) parts.push(`${L.pages_measured} pages at ${L.widths.join('/')}: ${L.pages_clean} clean, ${L.pages_with_problems} with findings, ${L.pages_redirecting_signed_out} redirect when signed out`);
  if (result.builder) parts.push('builder ' + (result.builder.reached_last ? `ok (${result.builder.screens} screens)` : 'DID NOT reach the last screen'));
  if (result.email_rule) parts.push('email rule ' + (result.email_rule.ok ? `ok (${result.email_rule.accepts} accepted, ${result.email_rule.rejects} rejected)` : 'NOT ok'));
  if (V && V.sitemap) parts.push(`sitemap ${V.sitemap.ok}/${V.sitemap.listed}`);
  if (V && V.links) parts.push(`links ${V.links.ok}/${V.links.checked}`);
  if (result.qr) parts.push('printed code ' + (result.qr.ok ? 'ok' : (result.qr.ran ? 'NOT ok' : 'not run')));
  if (result.parts_failed.length) parts.push('COULD NOT RUN: ' + result.parts_failed.join(', '));
  return parts.join('; ');
}

async function main() {
  const pages = findPages(ROOT);
  const result = {
    version: 1,
    generated_at: new Date().toISOString(),
    commit: process.env.GITHUB_SHA || null,
    ref: process.env.GITHUB_REF || null,
    event: process.env.GITHUB_EVENT_NAME || 'local',
    pages_found: pages.length,
    pages,
    parts_failed: []
  };
  const part = async (name, fn) => {
    if (!wants(name)) return;
    try { await fn(); } catch (e) { result.parts_failed.push(name); console.error(`PART FAILED ${name}: ${(e && e.stack) || e}`); }
  };

  let rows = [];
  if (wants('selftest') || wants('layout') || wants('builder')) {
    let browser = null, srv = null;
    try {
      srv = await startServer(ROOT);
      browser = await openBrowser();
      await part('selftest', async () => {
        result.selftest = await runSelfTest(browser, srv.base);
        if (!result.selftest.ok) throw new Error('the ruler missed a known fault: ' + result.selftest.missed.join(', '));
      });
      await part('layout', async () => { rows = await runLayout(browser, srv.base, pages); result.layout = summarizeLayout(rows, pages); });
      await part('builder', async () => { result.builder = await runBuilder(browser, srv.base); });
    } catch (e) {
      result.parts_failed.push('browser');
      console.error(`PART FAILED browser: ${(e && e.stack) || e}`);
    } finally {
      if (browser) await browser.close().catch(() => {});
      if (srv) srv.server.close();
    }
  }
  await part('live', async () => { result.live = await runLive(pages); });
  await part('email', async () => {
    const repoHtml = fs.existsSync(path.join(ROOT, 'signup.html')) ? fs.readFileSync(path.join(ROOT, 'signup.html'), 'utf8') : '';
    result.email_rule = checkEmailRule(repoHtml, result.live ? result.live.signup_live : undefined);
  });
  if (result.live) delete result.live.signup_live;
  await part('qr', async () => { result.qr = await runQr(); });

  result.summary = oneLine(result);
  fs.writeFileSync(OUT, JSON.stringify(Object.assign({}, result, { layout_rows: rows }), null, 1));

  for (const r of rows) if (r.problems.length) console.log(`finding  ${r.page} @${r.width}: ${r.problems.join(' | ')}`);
  if (result.layout) for (const t of result.layout.page_rows) console.log(`page  ${t.page.padEnd(34)} ${t.result.padEnd(10)} sideways=${t.overflow}px base=${t.base_text} input=${t.input_text} small=${t.small_controls}`);
  console.log('\nSITE-CHECK-SUMMARY ' + result.summary);
  // One compact line for the routine that judges the result. The long page list stays in the file.
  const compact = Object.assign({}, result);
  delete compact.pages;
  if (compact.layout && compact.layout.problems.length > 60) compact.layout = Object.assign({}, compact.layout, { problems: compact.layout.problems.slice(0, 60), problems_cut_at: 60 });
  console.log('SITE-CHECK-RESULT ' + JSON.stringify(compact));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const L = result.layout, lines = ['## Weekly site check', '', result.summary, ''];
    if (L && L.problems.length) {
      lines.push('| Page | Finding | Widths |', '|---|---|---|');
      for (const p of L.problems.slice(0, 80)) for (const f of p.found) lines.push(`| ${p.page} | ${f.what.replace(/\|/g, '/')} | ${f.widths.join(', ')} |`);
    }
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
  if (result.parts_failed.length) process.exit(1);
}

if (require.main === module) {
  main().catch(e => { console.error('SITE-CHECK-FAILED ' + ((e && e.stack) || e)); process.exit(1); });
} else {
  module.exports = { findPages, startServer, requestVerdict, problemsOf, summarizeLayout, emailRuleFrom, checkEmailRule, internalLinks, oneLine, EMAIL_ACCEPT, EMAIL_REJECT };
}
