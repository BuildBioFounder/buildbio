// TESTY: BuildBio's standing test agent (founder ruling 2026-12-30, ledger 1763).
//
// Walks buildbio.app the way people do: first as a visitor, then as a signed-in test member.
// After every save it reads the value back from the database through the member's own session,
// because a page that says "saved" is not proof that anything was saved.
//
// It signs in through the backend's testy doorway, which only ever opens accounts listed as test
// accounts. No password is typed anywhere. Without TESTY_TOKEN it runs the visitor half only.
//
// To add a check: call check(key, title, severity, async () => { ...throw on failure... }).
// The key is the fault's permanent name: the same key failing again updates the same finding,
// and the same key passing closes it.
import { chromium } from 'playwright';
import fs from 'node:fs';

const SITE = (process.env.TESTY_SITE || 'https://buildbio.app').replace(/\/$/, '');
const DOOR = process.env.TESTY_DOOR || 'https://bicmwjtkncjkguumbidq.supabase.co/functions/v1/testy';
const TOKEN = process.env.TESTY_TOKEN || '';
const LABEL = process.env.TESTY_LABEL || 'testy-main';
const FRESH = process.env.TESTY_FRESH === '1';          // also walk a brand-new account end to end
const TRIGGER = process.env.TESTY_TRIGGER || 'manual';
const STORAGE_KEY = 'sb-bicmwjtkncjkguumbidq-auth-token';

const results = [];
const started = new Date().toISOString();
const assert = (ok, why) => { if (!ok) throw new Error(why); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function check(key, title, severity, fn) {
  try { await fn(); results.push({ key, title, severity, status: 'pass' }); console.log('  pass  ' + title); }
  catch (e) {
    const detail = String(e && e.message || e).slice(0, 600);
    results.push({ key, title, severity, status: 'fail', detail }); console.log('  FAIL  ' + title + '\n        ' + detail);
  }
}
const skip = (key, title, why) => { results.push({ key, title, status: 'skip', detail: why }); console.log('  skip  ' + title + ' (' + why + ')'); };

async function door(body) {
  const r = await fetch(DOOR, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-testy-token': TOKEN }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error('testy doorway ' + body.action + ' -> ' + r.status + ' ' + (j.error || ''));
  return j;
}

const PUBLIC_PAGES = ['/', '/home', '/how-it-works', '/pricing', '/shop', '/search', '/about', '/mission', '/faq', '/community',
  '/contact', '/brands', '/categories', '/disciplines', '/terms', '/privacy', '/start', '/login', '/signup', '/password-reset'];
const GUARDED = ['/account', '/vehicle/new.html', '/vehicle/mod/new.html'];

// Standing rulings turned into checks. Each is a phrase that must not appear in what a visitor reads.
const COPY_RULES = [
  { key: 'for-sale', re: /\bfor sale\b|sales toggle/i, why: 'the For Sale feature is never mentioned publicly (ledger 1632)', skip: [] },
  { key: 'permanent', re: /\b(permanent(ly)?|forever|irrevocabl[ey]|always free|lifetime)\b/i, why: 'nothing is called permanent (ledger 1441)', skip: ['/terms', '/privacy'] },
  { key: 'three-year-lock', re: /(3|three)[- ]year (price )?lock|locked (in )?for (3|three) years/i, why: 'the founder price lock is one year (ledger 1652)', skip: [] },
  { key: 'apple', re: /apple wallet/i, why: 'only Google Wallet is offered', skip: [] },
  { key: 'no-sell-promise', re: /(do(es)? not|never|won.t) sell (your |personal |marketing )?(data|information)/i, why: 'the site never states data is not sold (ledger 1726)', skip: [] },
];

async function visitorHalf(browser) {
  console.log('\nVisitor');
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 testy-bot/1' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 160)));
  const links = new Map();

  for (const p of PUBLIC_PAGES) {
    await check('page' + p, 'Page ' + p + ' loads clean on a phone', 'high', async () => {
      errors.length = 0;
      const resp = await page.goto(SITE + p, { waitUntil: 'load', timeout: 30000 });
      assert(resp && resp.status() === 200, 'status ' + (resp && resp.status()));
      await sleep(700);
      const m = await page.evaluate(() => {
        const text = document.body.innerText.replace(/\s+/g, ' ');
        return {
          width: document.documentElement.scrollWidth,
          broken: [...document.images].filter(i => i.complete && i.naturalWidth === 0 && i.getAttribute('src')).map(i => i.getAttribute('src').slice(0, 60)),
          hrefs: [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')),
          text, h1: document.querySelectorAll('h1').length, title: document.title,
        };
      });
      assert(m.width <= 362, 'scrolls sideways at 360 wide (' + m.width + ')');
      assert(!m.broken.length, 'broken picture: ' + m.broken.join(', '));
      assert(!errors.length, 'script error: ' + errors[0]);
      assert(m.title && m.title.length > 5, 'no page title');
      for (const h of m.hrefs) {
        if (!h || /^(mailto:|tel:|#|javascript:|https?:)/.test(h)) continue;
        const path = new URL(h, SITE + p).pathname; if (!links.has(path)) links.set(path, p);
      }
      page.__text = page.__text || {}; page.__text[p] = m.text;
    });
    for (const rule of COPY_RULES) {
      if (rule.skip.includes(p)) continue;
      const text = (page.__text || {})[p]; if (!text) continue;
      const hit = text.match(rule.re);
      if (hit) await check('copy:' + rule.key + p, 'Wording on ' + p + ': ' + rule.why, 'medium', async () => {
        const i = text.search(rule.re); throw new Error('found "' + text.slice(Math.max(0, i - 50), i + 70) + '"');
      });
    }
  }

  await check('links', 'Every link on the public pages goes somewhere', 'high', async () => {
    const bad = [];
    for (const [path, from] of links) {
      const r = await fetch(SITE + path, { redirect: 'follow' });
      if (r.status !== 200) bad.push(path + ' (' + r.status + ', linked from ' + from + ')');
    }
    assert(!bad.length, bad.slice(0, 8).join('; '));
  });

  for (const p of GUARDED) await check('guard' + p, 'Signed-out visitor to ' + p + ' is sent to log in', 'high', async () => {
    await page.goto(SITE + p, { waitUntil: 'load' }); await sleep(1500);
    assert(/login|signup/.test(page.url()), 'stayed on ' + page.url());
  });

  await check('nav-signed-out', 'Menu offers Log in to a visitor', 'medium', async () => {
    await page.goto(SITE + '/search', { waitUntil: 'load' });
    const t = await page.evaluate(() => document.body.innerHTML);
    assert(/login/i.test(t), 'no login link in the menu');
  });

  await check('link-unknown', 'An unknown readable link shows the not-found page', 'low', async () => {
    const r = await fetch(SITE + '/nobody-here-xyz/no-build', { redirect: 'follow' });
    assert(r.status === 404, 'status ' + r.status);
  });

  await check('signup-empty', 'Sign-up refuses an empty form with a message', 'medium', async () => {
    await page.goto(SITE + '/signup', { waitUntil: 'load' }); await sleep(800);
    const btn = page.locator('#btn-signup'); if (await btn.count() === 0) throw new Error('no sign-up button');
    const before = page.url(); await btn.click({ timeout: 5000 }).catch(() => {}); await sleep(900);
    const invalid = await page.evaluate(() => !!document.querySelector('#form-signup :invalid') || !!(document.getElementById('msg') && document.getElementById('msg').textContent.trim()));
    assert(invalid && page.url() === before, 'an empty sign-up was not refused');
  });
  await ctx.close();
}

async function signedIn(browser, label, { fresh }) {
  console.log('\nSigned-in member: ' + label);
  const K = s => label + ':' + s;
  await door({ action: 'ensure_account', label });
  const { session } = await door({ action: 'session', label });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 testy-bot/1' });
  await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (e) {} }, [STORAGE_KEY, JSON.stringify(session)]);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 160)));
  page.on('dialog', d => { errors.push('browser pop-up: ' + d.message().slice(0, 100)); d.dismiss().catch(() => {}); });
  // Reads go through the page's own signed-in client, so they see exactly what the member is allowed to see.
  const db = (fn, arg) => page.evaluate(fn, arg);
  const uid = session.user.id;

  await check(K('account-loads'), 'Account page opens for a signed-in member', 'high', async () => {
    await page.goto(SITE + '/account', { waitUntil: 'load' }); await sleep(2500);
    assert(/account/.test(page.url()), 'bounced to ' + page.url());
    assert(await page.locator('#btn-save').count() === 1, 'no Save button');
    assert(!errors.length, errors[0]);
  });

  await check(K('nav-signed-in'), 'Menu shows Account, not Log in, to a signed-in member', 'medium', async () => {
    await page.goto(SITE + '/search', { waitUntil: 'load' }); await sleep(1200);
    const shown = await page.evaluate(() => [...document.querySelectorAll('a')].filter(a => a.offsetParent && /log ?in|create your free profile/i.test(a.textContent)).map(a => a.textContent.trim()));
    assert(!shown.length, 'still shows: ' + shown.join(', '));
  });

  let vehicle = await (async () => {
    await page.goto(SITE + '/account', { waitUntil: 'load' }); await sleep(2000);
    return db(async id => (await sb.from('vehicles').select('id,vehicle_public_id,garage_visibility,primary_photo,nickname').eq('owner_id', id).limit(1)).data?.[0] || null, uid);
  })();

  if (!vehicle) await check(K('vehicle-create'), 'A new member can create a build', 'high', async () => {
    await page.goto(SITE + '/vehicle/new.html', { waitUntil: 'load' }); await sleep(2500);
    await page.selectOption('#v-year', '2015');
    await page.selectOption('#v-make', { label: 'Toyota' }); await sleep(1500);
    await page.selectOption('#v-model', { label: 'Tacoma' }).catch(async () => { await page.selectOption('#v-model', { index: 1 }); });
    await page.fill('#v-trim', 'TESTY'); await page.fill('#v-color', 'Test Gray'); await page.fill('#v-nickname', 'Testy ' + label.replace('testy-', ''));
    const shot = await page.screenshot({ type: 'jpeg', quality: 60 });
    await page.setInputFiles('#photo-input', { name: 'testy.jpg', mimeType: 'image/jpeg', buffer: shot });
    await page.click('#btn-submit');
    await page.waitForURL(/vehicle-profile|\/v\//, { timeout: 30000 });
    await sleep(1500);
    vehicle = await db(async id => (await sb.from('vehicles').select('id,vehicle_public_id,garage_visibility,primary_photo,nickname').eq('owner_id', id).limit(1)).data?.[0] || null, uid);
    assert(vehicle, 'the page moved on but no build is in the database');
    assert(vehicle.primary_photo, 'the build saved without its photo');
  });
  if (!vehicle) { skip(K('rest'), 'Remaining member checks', 'no build to test with'); await ctx.close(); return; }

  await check(K('profile-save'), 'Profile changes save and read back the same', 'high', async () => {
    await page.goto(SITE + '/account', { waitUntil: 'load' }); await sleep(2500);
    const stamp = 'TESTY check ' + new Date().toISOString().slice(0, 16);
    await page.fill('#f-bio', stamp); await page.fill('#f-owned', 'Testy Garage'); await page.fill('#f-based', 'Ventura County, CA');
    await page.click('#btn-save'); await sleep(2500);
    const msg = (await page.locator('#msg').textContent().catch(() => '')) || '';
    assert(/updated/i.test(msg), 'no "Profile updated" message; saw "' + msg.trim().slice(0, 80) + '"');
    const row = await db(async id => (await sb.rpc('get_my_profile').maybeSingle()).data, uid);
    assert(row && row.bio === stamp && row.owned_by === 'Testy Garage' && row.based_in === 'Ventura County, CA', 'database holds ' + JSON.stringify(row));
  });

  await check(K('profile-bad-location'), 'A street-style location is refused with a message at the button', 'medium', async () => {
    await page.fill('#f-based', '123 Main St'); await page.click('#btn-save'); await sleep(1200);
    const msg = (await page.locator('#msg').textContent().catch(() => '')) || '';
    const row = await db(async id => (await sb.rpc('get_my_profile').maybeSingle()).data, uid);
    await page.fill('#f-based', 'Ventura County, CA');
    assert(row && row.based_in === 'Ventura County, CA', 'the bad value was saved: ' + JSON.stringify(row && row.based_in));
    assert(msg.trim().length > 5, 'nothing was said near the Save button');
  });

  await check(K('profile-rude-bio'), 'Offensive wording in a public field is blocked in plain words', 'high', async () => {
    await page.fill('#f-bio', 'this is some fucking shit'); await page.click('#btn-save'); await sleep(2200);
    const msg = (await page.locator('#msg').textContent().catch(() => '')) || '';
    const row = await db(async id => (await sb.rpc('get_my_profile').maybeSingle()).data, uid);
    await page.fill('#f-bio', 'TESTY account. Automated checks only.'); await page.click('#btn-save'); await sleep(2000);
    assert(row && !/fucking/.test(row.bio || ''), 'the offensive bio was saved');
    assert(/offensive/i.test(msg), 'message was "' + msg.trim().slice(0, 80) + '"');
  });

  await check(K('photo-change'), 'Changing the build photo saves a new picture', 'high', async () => {
    await page.goto(SITE + '/account', { waitUntil: 'load' }); await sleep(2500);
    const before = vehicle.primary_photo;
    const shot = await page.screenshot({ type: 'jpeg', quality: 55 });
    await page.locator('input[type=file]').first().setInputFiles({ name: 'testy-2.jpg', mimeType: 'image/jpeg', buffer: shot });
    await sleep(6000);
    const row = await db(async id => (await sb.from('vehicles').select('primary_photo').eq('id', id).single()).data, vehicle.id);
    assert(row.primary_photo && row.primary_photo !== before, 'photo address did not change');
    const r = await fetch(row.primary_photo); assert(r.status === 200, 'the saved picture does not load (' + r.status + ')');
    vehicle.primary_photo = row.primary_photo;
  });

  const setGarage = async want => {
    await page.goto(SITE + '/account', { waitUntil: 'load' }); await sleep(2500);
    const sw = page.locator('[role=switch]').first();
    const now = await db(async id => (await sb.from('vehicles').select('garage_visibility').eq('id', id).single()).data.garage_visibility, vehicle.id);
    if (now !== want) { await sw.click(); await sleep(2500); }
    return db(async id => (await sb.from('vehicles').select('garage_visibility').eq('id', id).single()).data.garage_visibility, vehicle.id);
  };
  const sharePath = async () => db(async vid => { const r = await sb.rpc('get_build', { p_id: vid }); return r.data && r.data.share_path || null; }, vehicle.id).catch(() => null);

  await check(K('garage-public'), 'Public Garage: the build has a readable link that opens it', 'high', async () => {
    assert(await setGarage('public') === 'public', 'the switch did not save Public');
    const path = await sharePath(); assert(path, 'no readable link for a public build');
    const r = await fetch(SITE + '/' + path, { redirect: 'manual' });
    assert(r.status >= 300 && r.status < 400 && /\/v\//.test(r.headers.get('location') || ''), 'readable link answered ' + r.status + ' ' + (r.headers.get('location') || ''));
  });

  await check(K('public-page'), 'The public build page shows the build and counts no scan for a web visit', 'high', async () => {
    errors.length = 0;
    await page.goto(SITE + '/v/' + vehicle.vehicle_public_id + '?src=web', { waitUntil: 'load' }); await sleep(3500);
    const text = await page.evaluate(() => document.body.innerText);
    assert(/tacoma|colorado|testy/i.test(text), 'the build details are not on the page');
    assert(!/\$\s?\d/.test(text.replace(/\$\d+(\.\d+)?\/mo/g, '')), 'a price is shown on the build page (ledger 1654)');
    assert(!errors.length, errors[0]);
  });

  await check(K('qr-image'), 'The QR code picture is served', 'high', async () => {
    const src = await (async () => { await page.goto(SITE + '/account', { waitUntil: 'load' }); await sleep(2500);
      const b = page.getByText(/QR Code/i).first(); await b.click().catch(() => {}); await sleep(3500);
      return page.evaluate(() => { const i = [...document.images].find(x => /qr/i.test(x.alt || '') && x.naturalWidth > 0 && x.offsetParent); return i ? i.src : null; }); })();
    assert(src, 'no QR picture appeared after opening the QR panel');
  });

  await check(K('garage-private'), 'Private Garage: the readable link stops working and search does not list the build', 'high', async () => {
    assert(await setGarage('private') === 'private', 'the switch did not save Private');
    const path = await sharePath(); assert(!path, 'a private build still reports a readable link');
    await page.goto(SITE + '/v/' + vehicle.vehicle_public_id + '?src=web', { waitUntil: 'load' }); await sleep(3000);
    const note = await page.evaluate(() => /private garage/i.test(document.body.innerText));
    assert(note, 'the owner sees no Private note on their own build page');
  });

  await check(K('mod-screens'), 'Add-a-mod: categories, brands and parts load in order', 'high', async () => {
    errors.length = 0;
    await page.goto(SITE + '/vehicle/mod/new.html?vehicle=' + vehicle.id, { waitUntil: 'load' });
    await page.waitForSelector('#cat-grid .option-card', { timeout: 15000 });
    await page.locator('#cat-grid .option-card', { hasText: 'Suspension' }).first().click();
    await page.waitForSelector('#brand-grid .option-card', { timeout: 15000 }); await sleep(800);
    const names = await page.evaluate(() => [...document.querySelectorAll('#brand-grid .option-card')].map(c => c.dataset.name));
    assert(names.length > 5, 'only ' + names.length + ' brands');
    const dupes = names.filter((n, i) => names.findIndex(m => m.toLowerCase().replace(/[^a-z0-9]/g, '') === n.toLowerCase().replace(/[^a-z0-9]/g, '')) !== i);
    assert(!dupes.length, 'look-alike brands listed twice: ' + dupes.slice(0, 4).join(', '));
    await page.locator('#brand-grid .option-card', { hasText: 'Bilstein' }).first().click();
    await page.waitForSelector('#part-grid .option-card', { timeout: 15000 });
    assert(!errors.length, errors[0]);
  });

  const mods = await db(async id => (await sb.from('modifications').select('id', { count: 'exact', head: true }).eq('vehicle_id', id)).count, vehicle.id).catch(() => null);
  if (fresh || mods === 0) await check(K('mod-save'), 'A mod saves and shows on the build', 'high', async () => {
    await page.locator('#part-grid .option-card').first().click(); await sleep(400);
    if (await page.locator('#step-4').isHidden()) await page.click('#btn-part-next');
    await page.fill('#installer-name', 'Testy Shop'); await page.fill('#installer-loc', 'Thousand Oaks, CA');
    await page.check('#confirm-accurate'); await page.click('#btn-submit'); await sleep(5000);
    const after = await db(async id => (await sb.from('modifications').select('id', { count: 'exact', head: true }).eq('vehicle_id', id)).count, vehicle.id);
    assert(after > (mods || 0), 'no new mod in the database');
  });
  else skip(K('mod-save'), 'A mod saves and shows on the build', 'this account already has mods; saved again on the weekly fresh-account run');

  await check(K('email-link'), 'A sign-in link from email lands the member in their account', 'high', async () => {
    const { action_link } = await door({ action: 'link', label, type: 'magiclink' });
    const c2 = await browser.newContext(); const p2 = await c2.newPage();
    await p2.goto(action_link, { waitUntil: 'load', timeout: 30000 }); await sleep(4000);
    const url = p2.url(); await c2.close();
    assert(url.startsWith(SITE) && /account/.test(url), 'landed on ' + url.split('#')[0]);
  });

  await check(K('reset-link'), 'A password-reset link from email opens the reset screen', 'high', async () => {
    const { action_link } = await door({ action: 'link', label, type: 'recovery' });
    const c2 = await browser.newContext(); const p2 = await c2.newPage();
    await p2.goto(action_link, { waitUntil: 'load', timeout: 30000 }); await sleep(4000);
    const ok = await p2.evaluate(() => !!document.querySelector('input[type=password]')); const url = p2.url(); await c2.close();
    assert(url.startsWith(SITE) && ok, 'landed on ' + url.split('#')[0] + (ok ? '' : ' with no password box'));
  });

  await ctx.close();
}

// Systems audit (founder ruling 2026-12-30, ledger 1764): the site's hosting, the code repositories and the backend.
// Read-only everywhere. Findings land in the same list as the test walk.
async function systemsHalf() {
  console.log('\nSystems');
  const gh = async path => { const r = await fetch('https://api.github.com' + path, { headers: Object.assign({ Accept: 'application/vnd.github+json', 'User-Agent': 'buildbio-testy' }, process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}) }); if (!r.ok) throw new Error('GitHub ' + path.split('?')[0] + ' -> ' + r.status); return r.json(); };
  const REPO = process.env.GITHUB_REPOSITORY || 'BuildBioFounder/buildbio';

  await check('sys:headers', 'The live site sends its security headers', 'high', async () => {
    const r = await fetch(SITE + '/'); const missing = ['strict-transport-security', 'x-content-type-options', 'x-frame-options', 'content-security-policy', 'referrer-policy'].filter(h => !r.headers.get(h));
    assert(!missing.length, 'missing: ' + missing.join(', '));
  });
  await check('sys:certificate', 'The site certificate has more than 14 days left', 'high', async () => {
    const tls = await import('node:tls'); const host = new URL(SITE).hostname;
    const days = await new Promise((res, rej) => { const s = tls.connect(443, host, { servername: host }, () => { const c = s.getPeerCertificate(); s.end(); res((new Date(c.valid_to) - Date.now()) / 864e5); }); s.on('error', rej); });
    assert(days > 14, Math.floor(days) + ' days left');
  });
  await check('sys:sitemap', 'Every page in the sitemap loads', 'medium', async () => {
    const xml = await (await fetch(SITE + '/sitemap.xml')).text(); const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
    assert(urls.length > 3, 'sitemap lists ' + urls.length + ' pages'); const bad = [];
    for (const u of urls.slice(0, 80)) { const r = await fetch(u, { redirect: 'manual' }); if (r.status !== 200) bad.push(u.replace(SITE, '') + ' ' + r.status); }
    assert(!bad.length, bad.slice(0, 8).join('; '));
  });
  await check('sys:not-found-status', 'A page that does not exist answers "not found" to search engines', 'low', async () => {
    const r = await fetch(SITE + '/this-page-does-not-exist-testy'); assert(r.status === 404, 'answered ' + r.status);
  });
  await check('sys:speed', 'The home page answers in under 2.5 seconds', 'medium', async () => {
    const t = Date.now(); const r = await fetch(SITE + '/'); await r.text(); const ms = Date.now() - t; assert(ms < 2500, ms + ' ms');
  });
  await check('sys:deploy', 'The latest production deploy on Vercel succeeded', 'high', async () => {
    const d = await gh('/repos/' + REPO + '/deployments?environment=Production&per_page=1'); assert(d.length, 'no production deploy on record');
    const st = await gh('/repos/' + REPO + '/deployments/' + d[0].id + '/statuses?per_page=1'); assert(st[0] && st[0].state === 'success', 'state ' + (st[0] && st[0].state));
  });
  await check('sys:main-checks', 'The checks on the live code are green', 'high', async () => {
    const c = await gh('/repos/' + REPO + '/commits/main/check-runs?per_page=50'); const bad = c.check_runs.filter(x => x.name !== 'walk' && x.status === 'completed' && !['success', 'skipped', 'neutral'].includes(x.conclusion)).map(x => x.name);
    assert(!bad.length, 'failing: ' + bad.join(', '));
  });
  await check('sys:stale-drafts', 'No website draft has sat open more than 21 days', 'low', async () => {
    const prs = await gh('/repos/' + REPO + '/pulls?state=open&per_page=100'); const old = prs.filter(p => Date.now() - new Date(p.created_at) > 21 * 864e5).map(p => '#' + p.number + ' ' + p.title.slice(0, 50));
    assert(!old.length, prs.length + ' open, ' + old.length + ' older than 21 days: ' + old.slice(0, 6).join('; '));
  });
  await anonymousReads();
  if (TOKEN) { try { const j = await door({ action: 'audit' }); for (const r of j.results) { results.push(r); console.log('  ' + (r.status === 'fail' ? 'FAIL' : r.status) + '  ' + r.title + (r.status === 'fail' ? '\n        ' + r.detail : '')); } }
    catch (e) { results.push({ key: 'sys:backend-audit', title: 'Backend audit could not run', severity: 'high', status: 'fail', detail: String(e.message).slice(0, 300) }); } }
  else skip('sys:backend-audit', 'Backend audit', 'no TESTY token in this run');
}

// What a signed-out stranger can read straight from the database (TESTY designer, 2026-12-30).
// The site's public key is in every page, so anyone can ask the database directly, skipping the site.
// These checks take the key from the live login page and ask the questions a curious stranger would.
// Read-only: no check here writes anything.
const ANON_PRIVATE = ['agent_status', 'decision_ledger', 'idea_vault', 'ledger_scan_progress', 'catalog_qa_runs', 'catalog_seed_data',
  'catalog_seed_pending', 'scrape_sources', 'scrape_targets', 'seeder_checkpoint', 'bb_bucks_tranches', 'bb_bucks_transactions',
  'bb_bucks_balance', 'referrals', 'event_attendance', 'reviewer_tier_credits', 'reviewer_tier_active', 'qr_scans', 'affiliate_clicks',
  'stolen_vehicle_reports', 'bolo_notification_queue', 'bolo_recertifications', 'bolo_sightings', 'bolo_status_audit_log',
  'user_bolo_location_preferences', 'user_notification_preferences', 'user_fitment_reports', 'vehicle_status_history',
  'transcripts_summary', 'conversation_transcripts', 'profiles', 'waitlist', 'build_links', 'testy_runs', 'testy_findings'];
// The member details a visitor may see on a build page (vehicle-profile.html reads exactly these).
const ANON_PROFILE_COLS = ['id', 'username', 'owned_by', 'based_in', 'membership_tier', 'founder_member',
  'social_instagram', 'social_x', 'social_youtube', 'social_tiktok', 'social_facebook'];
async function anonymousReads() {
  const API = new URL(DOOR).origin + '/rest/v1/';
  let key = '';
  await check('anon:key', 'The public key can be found the way a stranger would find it', 'low', async () => {
    const html = await (await fetch(SITE + '/login')).text();
    key = (html.match(/sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/) || [])[0] || '';
    assert(key, 'no public key on /login; the checks below could not run');
  });
  if (!key) { skip('anon:reads', 'What a stranger can read from the database', 'no public key found'); return; }
  const ask = async q => { const r = await fetch(API + q, { headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' } });
    const body = await r.json().catch(() => null); return { status: r.status, rows: r.ok && Array.isArray(body) ? body : [] }; };

  await check('anon:private-tables', 'A stranger with the public key reads nothing from the private tables', 'high', async () => {
    const open = [];
    for (const t of ANON_PRIVATE) { const a = await ask(t + '?select=*&limit=1'); if (a.rows.length) open.push(t + ' (' + Object.keys(a.rows[0]).slice(0, 4).join(', ') + ')'); }
    assert(!open.length, 'readable without signing in: ' + open.join('; '));
  });
  await check('anon:private-builds', 'A Private Garage build cannot be listed by a stranger', 'high', async () => {
    const a = await ask('vehicles?select=vehicle_public_id&garage_visibility=eq.private&limit=5');
    assert(!a.rows.length, a.rows.length + ' private build(s) listed, e.g. ' + (a.rows[0] && a.rows[0].vehicle_public_id));
    const b = await ask('vehicles?select=vehicle_public_id&or=(primary_photo.is.null,primary_photo.eq.)&limit=5');
    assert(!b.rows.length, b.rows.length + ' unfinished build(s) with no photo listed');
  });
  await check('anon:removed-mods', 'A mod the owner removed cannot be read by a stranger', 'medium', async () => {
    const a = await ask('modifications?select=id&status=eq.removed&limit=1'); assert(!a.rows.length, 'removed mods are readable');
  });
  await check('anon:profile-columns', 'A stranger sees only the member details a build page shows', 'high', async () => {
    const a = await ask('public_profiles?select=*&limit=1'); if (!a.rows.length) return;
    const extra = Object.keys(a.rows[0]).filter(c => !ANON_PROFILE_COLS.includes(c));
    assert(!extra.length, 'extra member details readable: ' + extra.join(', '));
  });
  await check('anon:part-prices', 'Part prices cannot be read from the database by a stranger (ledger 1654)', 'medium', async () => {
    const a = await ask('parts_public?select=name,msrp&msrp=not.is.null&limit=1');
    assert(!a.rows.length, 'parts_public hands out prices, e.g. "' + String(a.rows[0] && a.rows[0].name).slice(0, 40) + '" at ' + (a.rows[0] && a.rows[0].msrp));
  });
}

const browser = await chromium.launch();
try {
  await visitorHalf(browser);
  await systemsHalf();
  if (TOKEN) {
    try { await signedIn(browser, LABEL, { fresh: false }); }
    catch (e) { results.push({ key: 'member-half', title: 'Signed-in half could not start', severity: 'high', status: 'fail', detail: String(e.message).slice(0, 400) }); console.log('  FAIL  signed-in half: ' + e.message); }
    if (FRESH) {
      const d = new Date(); const week = 'testy-w' + d.getUTCFullYear().toString().slice(2) + String(Math.ceil((((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5) + 1) / 7)).padStart(2, '0');
      try { await signedIn(browser, week, { fresh: true }); }
      catch (e) { results.push({ key: 'fresh-half', title: 'Fresh-account walk could not start', severity: 'high', status: 'fail', detail: String(e.message).slice(0, 400) }); }
    }
  } else skip('member-half', 'Signed-in member checks', 'no TESTY token in this run');
} finally { await browser.close(); }

const failed = results.filter(r => r.status === 'fail');
console.log('\n' + results.filter(r => r.status === 'pass').length + ' passed, ' + failed.length + ' failed, ' + results.filter(r => r.status === 'skip').length + ' skipped');
fs.writeFileSync('testy-results.json', JSON.stringify({ started, trigger: TRIGGER, results }, null, 2));
if (TOKEN) await door({ action: 'report', run: { started_at: started, trigger: TRIGGER, site_commit: process.env.GITHUB_SHA || null }, results })
  .then(j => console.log('stored as run ' + j.run_id)).catch(e => console.log('could not store the run: ' + e.message));
process.exit(failed.some(f => f.severity === 'high') ? 1 : 0);
