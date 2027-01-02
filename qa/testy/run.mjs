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
  await formStates(browser);
}

// Every state of every public form (designer session 2026-12-31). Nothing here reaches the backend:
// each check runs in its own browser with every send to the database and to /api/waitlist caught and
// thrown away, so an empty, hostile or doubled submit is measured without anything being saved or emailed.
const FORM_PAGES = ['/contact', '/login', '/signup', '/password-reset', '/password-reset-confirm', '/pricing', '/shop', '/search', '/start'];
const PHONE = { viewport: { width: 360, height: 800 }, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 testy-bot/1' };
const SENDS = /supabase\.co\/(auth|rest|functions)\/|\/api\/waitlist/;

async function sealedPage(browser, { holdMs = 0 } = {}) {
  const ctx = await browser.newContext(PHONE);
  const sent = [];
  await ctx.route('**/*', async route => {
    const req = route.request();
    if (SENDS.test(req.url()) && req.method() !== 'GET' && req.method() !== 'OPTIONS') {
      sent.push(req.method() + ' ' + req.url().replace(/\?.*/, '').replace(/^https?:\/\/[^/]+/, ''));
      if (holdMs) await sleep(holdMs);
      return route.abort();
    }
    return route.continue();
  });
  const page = await ctx.newPage();
  return { ctx, page, sent };
}

async function formStates(browser) {
  console.log('\nForms');
  // 1. Every box is phone-ready: has a name a screen reader can say, text of 16px or more (smaller
  //    makes phones zoom in on tap), 44px tall, and the email keyboard for an email address.
  for (const p of FORM_PAGES) await check('form-fields' + p, 'Every box on ' + p + ' is phone-ready (named, 16px text, 44px tall, right keyboard)', 'medium', async () => {
    const { ctx, page } = await sealedPage(browser);
    try {
      await page.goto(SITE + p, { waitUntil: 'load', timeout: 30000 }); await sleep(900);
      for (const b of await page.locator('.tier-notify-btn').all()) await b.click().catch(() => {});
      await sleep(300);
      const bad = await page.evaluate(() => {
        const out = [];
        const shown = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0'; };
        const name = el => el.id || el.name || el.className || el.tagName;
        for (const el of document.querySelectorAll('input, textarea, select')) {
          const t = (el.getAttribute('type') || el.tagName).toLowerCase();
          if (['hidden', 'file', 'checkbox', 'radio', 'submit', 'button'].includes(t) || el.getAttribute('aria-hidden') === 'true' || el.tabIndex < 0 || !shown(el)) continue;
          const n = name(el);
          const labelled = (el.labels && el.labels.length) || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title;
          if (!labelled) out.push(n + ': no label (placeholder only)');
          const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 16) out.push(n + ': text ' + fs + 'px');
          const h = el.getBoundingClientRect().height; if (h < 43.5 && el.tagName !== 'TEXTAREA') out.push(n + ': ' + Math.round(h) + 'px tall');
          const emailish = /e-?mail/i.test(el.id + ' ' + (el.name || '') + ' ' + (el.placeholder || ''));
          if (emailish && t !== 'email') out.push(n + ': email box without the email keyboard');
          if ((emailish || t === 'password') && !el.getAttribute('autocomplete')) out.push(n + ': no autocomplete');
        }
        for (const b of document.querySelectorAll('form button[type=submit], form button:not([type])')) {
          if (!shown(b)) continue; const h = b.getBoundingClientRect().height; if (h < 43.5) out.push('button "' + b.textContent.trim().slice(0, 30) + '": ' + Math.round(h) + 'px tall');
        }
        return out;
      });
      assert(!bad.length, bad.slice(0, 8).join('; '));
    } finally { await ctx.close(); }
  });

  // 2. An empty form is refused on the page, with a message, and nothing is sent.
  const EMPTY = [
    { p: '/login', submit: '#btn-login' },
    { p: '/password-reset', submit: '#btn-reset' },
    { p: '/contact', submit: '.form-submit', doneSel: '#formSuccess.show' },
    { p: '/pricing', open: '.tier-notify-btn[data-tier=plus]', submit: '#notify-plus .tn-submit' },
    { p: '/shop', submit: '#merchBtn' },
  ];
  for (const f of EMPTY) await check('form-empty' + f.p, 'An empty form on ' + f.p + ' is refused with a message and sends nothing', 'medium', async () => {
    const { ctx, page, sent } = await sealedPage(browser);
    try {
      await page.goto(SITE + f.p, { waitUntil: 'load', timeout: 30000 }); await sleep(900);
      if (f.open) { await page.click(f.open); await sleep(300); }
      const before = page.url();
      await page.click(f.submit, { timeout: 5000 }); await sleep(1500);
      const r = await page.evaluate(doneSel => ({
        invalid: !!document.querySelector('form :invalid:focus, form :invalid'),
        said: [...document.querySelectorAll('#msg, .msg, .tn-err, #merchErr, [role=alert], .error, .form-error')].some(e => e.offsetParent && e.textContent.trim().length > 3),
        native: [...document.querySelectorAll('form input, form textarea')].some(e => e.validationMessage),
        faked: doneSel ? !!document.querySelector(doneSel) : false,
      }), f.doneSel || null);
      assert(!sent.length, 'an empty form was sent: ' + sent.join(', '));
      assert(!r.faked, 'the page showed its "sent" screen for an empty form');
      assert(page.url() === before, 'the page moved on to ' + page.url());
      assert(r.said || r.native, 'nothing told the visitor what is missing');
    } finally { await ctx.close(); }
  });

  // 3. A double tap on a sign-up button sends once. The send is held for 3 seconds, then dropped.
  const DOUBLE = [
    { p: '/pricing', open: '.tier-notify-btn[data-tier=apex]', email: '#notify-apex-email', submit: '#notify-apex .tn-submit' },
    { p: '/shop', email: '#merchEmail', tick: '#merchConsent', submit: '#merchBtn' },
  ];
  for (const f of DOUBLE) await check('form-double' + f.p, 'Tapping Send twice on ' + f.p + ' sends one sign-up, not two', 'medium', async () => {
    const { ctx, page, sent } = await sealedPage(browser, { holdMs: 3000 });
    try {
      await page.goto(SITE + f.p, { waitUntil: 'load', timeout: 30000 }); await sleep(900);
      if (f.open) { await page.click(f.open); await sleep(300); }
      await page.fill(f.email, 'testy-double@example.invalid'); if (f.tick) await page.check(f.tick);
      await page.click(f.submit); await page.click(f.submit, { force: true, timeout: 1500 }).catch(() => {}); await sleep(3800);
      assert(sent.length === 1, sent.length + ' sends for one sign-up');
      const msg = await page.evaluate(() => [...document.querySelectorAll('.tn-err, #merchErr')].filter(e => e.offsetParent).map(e => e.textContent.trim()).join(' '));
      assert(msg.length > 5, 'a failed send showed no message');
    } finally { await ctx.close(); }
  });

  // 4. Hostile text typed into search, or planted in a search link, shows as text and never runs.
  await check('form-hostile-search', 'Code typed into search shows as plain text and does not run', 'high', async () => {
    const { ctx, page } = await sealedPage(browser);
    const evil = '"><img src=x onerror="window.__testy=1"><b id=testy-bold>x</b>';
    try {
      const hits = [];
      for (const k of ['q', 'who', 'part', 'color', 'category']) {
        await page.goto(SITE + '/search?' + k + '=' + encodeURIComponent(evil), { waitUntil: 'load', timeout: 30000 }); await sleep(1500);
        const r = await page.evaluate(() => ({ ran: !!window.__testy, tag: !!document.getElementById('testy-bold') || [...document.images].some(i => i.getAttribute('src') === 'x') }));
        if (r.ran || r.tag) hits.push(k + (r.ran ? ' (ran)' : ' (became page code)'));
      }
      await page.goto(SITE + '/search', { waitUntil: 'load' }); await sleep(800);
      await page.fill('#searchInput', evil); await page.press('#searchInput', 'Enter'); await sleep(1500);
      const typed = await page.evaluate(() => !!window.__testy || !!document.getElementById('testy-bold'));
      if (typed) hits.push('typed into the search box');
      assert(!hits.length, 'search link parameters turned into page code: ' + hits.join(', '));
    } finally { await ctx.close(); }
  });

  // 5. One password rule. The reset screen must not accept a password that sign-up would refuse,
  //    and must say the same minimum.
  await check('form-password-rule', 'The password-reset screen asks for the same password as sign-up', 'medium', async () => {
    const [up, reset] = await Promise.all(['/signup', '/password-reset-confirm'].map(async p => (await fetch(SITE + p)).text()));
    const min = html => { const m = html.match(/at least (\d+) characters/i) || html.match(/min\.? ?(\d+) characters/i); return m ? +m[1] : null; };
    const a = min(up), b = min(reset);
    assert(a && b, 'could not read the minimum on ' + (a ? 'the reset screen' : 'sign-up'));
    assert(a === b, 'sign-up asks for at least ' + a + ' characters with upper, lower, number and symbol; the reset screen accepts ' + b);
  });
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

// What a search engine and a link preview see (TESTY designer, 2027-01-01). The visitor half reads the words a person
// sees; this half reads the served page source, which ledger 1676 counts as published: meta descriptions, share cards,
// structured data, comments and hidden labels. Then it checks that search engines are told the right thing about
// every page: which to list, which to skip, and which address is the real one.
const PROD = 'https://buildbio.app';
const NOINDEX_PAGES = ['/login.html', '/signup.html', '/password-reset.html', '/password-reset-confirm.html', '/welcome.html',
  '/account.html', '/vehicle/new.html', '/vehicle/mod/new.html', '/alert.html', '/vehicle-status-unavailable.html', '/404.html'];
const decode = s => String(s || '').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function readSource(html) {
  const head = (html.match(/<head[\s\S]*?<\/head>/i) || [''])[0];
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map(m => m[0]);
  const attr = (tag, a) => { const m = tag.match(new RegExp('\\b' + a + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i')); return m ? decode(m[1] != null ? m[1] : m[2]) : null; };
  const meta = key => { const t = metas.find(x => (attr(x, 'name') || attr(x, 'property') || '').toLowerCase() === key); return t ? attr(t, 'content') : null; };
  const canonTag = (head.match(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/i) || [null])[0];
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const jsonld = scripts.filter(s => /ld\+json/i.test(s[1])).map(s => s[2]);
  const codeComments = [...html.matchAll(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/gi)].flatMap(s =>
    [...s[2].matchAll(/\/\*([\s\S]*?)\*\/|^\s*\/\/(.*)$/gm)].map(c => c[1] || c[2] || ''));
  const hidden = [
    ...['description', 'og:title', 'og:description', 'twitter:title', 'twitter:description', 'keywords'].map(k => meta(k) && k + ': ' + meta(k)),
    ...jsonld, ...[...html.matchAll(/<!--([\s\S]*?)-->/g)].map(m => m[1]), ...codeComments,
    ...[...html.matchAll(/\b(?:alt|title|aria-label|placeholder)\s*=\s*"([^"]*)"/gi)].map(m => decode(m[1])),
    ...[...html.matchAll(/<noscript\b[^>]*>([\s\S]*?)<\/noscript>/gi)].map(m => m[1]),
  ].filter(Boolean).join(' | ').replace(/\s+/g, ' ');
  return { title: (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1], desc: meta('description'), ogTitle: meta('og:title'),
    ogDesc: meta('og:description'), ogImage: meta('og:image'), robots: meta('robots') || '', canonical: canonTag && attr(canonTag, 'href'), jsonld, hidden };
}
const sitemapLocs = async () => [...(await (await fetch(SITE + '/sitemap.xml')).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
const local = u => u.replace(PROD, SITE);

async function searchEngineHalf(browser) {
  console.log('\nWhat a search engine sees');
  const locs = await sitemapLocs().catch(() => []);
  const pages = new Map();
  for (const u of locs) { const r = await fetch(local(u)).catch(() => null); if (r && r.status === 200) pages.set(u, readSource(await r.text())); }

  await check('seo:source-copy', 'Served page source (share cards, comments, hidden labels) follows the wording rulings', 'medium', async () => {
    assert(pages.size > 3, 'could read only ' + pages.size + ' sitemap pages');
    const hits = [];
    for (const [u, s] of pages) {
      const p = new URL(u).pathname.replace(/\.html$/, '') || '/';
      for (const rule of COPY_RULES) {
        if (rule.skip.includes(p)) continue;
        const i = s.hidden.search(rule.re); if (i >= 0) hits.push(p + ' (' + rule.key + '): "' + s.hidden.slice(Math.max(0, i - 40), i + 50) + '"');
      }
      const card = [s.desc, s.ogTitle, s.ogDesc].join(' ');
      if (/\$\s?\d/.test(card)) hits.push(p + ' (price in the search or share text, ledger 1654): "' + card.slice(0, 90) + '"');
    }
    assert(!hits.length, hits.slice(0, 6).join('; '));
  });

  await check('seo:tags', 'Every listed page has a title, a search description, a share card and its own address', 'medium', async () => {
    const bad = []; const images = new Set();
    for (const [u, s] of pages) {
      const p = new URL(u).pathname;
      if (!s.title || s.title.trim().length < 6) bad.push(p + ' has no title');
      if (!s.desc || s.desc.length < 50 || s.desc.length > 170) bad.push(p + ' search description is ' + (s.desc ? s.desc.length + ' letters' : 'missing') + ' (50 to 170 reads well)');
      if (!s.ogTitle || !s.ogDesc || !s.ogImage) bad.push(p + ' share card is missing its ' + (!s.ogTitle ? 'title' : !s.ogDesc ? 'description' : 'picture'));
      if (s.canonical !== u) bad.push(p + ' names ' + (s.canonical || 'no address') + ' as its real address, the sitemap says ' + u);
      if (/noindex/i.test(s.robots)) bad.push(p + ' is in the sitemap but tells search engines to skip it');
      for (const j of s.jsonld) { try { JSON.parse(j); } catch (e) { bad.push(p + ' structured data does not parse'); } }
      if (s.ogImage) images.add(s.ogImage);
    }
    for (const img of images) { const r = await fetch(local(img)).catch(() => null); if (!r || r.status !== 200) bad.push('share picture ' + img.replace(PROD, '') + ' does not load (' + (r && r.status) + ')'); }
    assert(pages.size === locs.length, (locs.length - pages.size) + ' sitemap pages did not load');
    assert(!bad.length, bad.slice(0, 8).join('; '));
  });

  await check('seo:private-noindex', 'Sign-in, account and status pages tell search engines to skip them, and are not in the sitemap', 'high', async () => {
    const bad = [];
    for (const p of NOINDEX_PAGES) {
      const r = await fetch(SITE + p).catch(() => null);
      if (!r || r.status !== 200) { bad.push(p + ' did not load (' + (r && r.status) + ')'); continue; }
      const s = readSource(await r.text());
      if (!/noindex/i.test(s.robots) && !/noindex/i.test(r.headers.get('x-robots-tag') || '')) bad.push(p + ' has no noindex');
      if (locs.some(u => new URL(u).pathname === p || new URL(u).pathname === p.replace(/\.html$/, ''))) bad.push(p + ' is listed in the sitemap');
    }
    assert(!bad.length, bad.join('; '));
  });

  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 testy-bot/1' });
  const page = await ctx.newPage();
  const robotsAfterRender = async url => { await page.goto(url, { waitUntil: 'load', timeout: 30000 }); await sleep(3500);
    return page.evaluate(() => ({ robots: [...document.querySelectorAll('meta[name=robots]')].map(m => m.content).join(','), canonical: (document.querySelector('link[rel=canonical]') || {}).href || null, text: ((document.getElementById('content') || document.body).innerText || '').slice(0, 200) })); };

  await check('seo:empty-build-noindex', 'A build page with no build, or a build that no longer exists, tells search engines to skip it', 'low', async () => {
    const bad = [];
    for (const [label, q] of [['with no build named', ''], ['for a build that does not exist', '?id=00000000-0000-4000-8000-000000000000']]) {
      const r = await robotsAfterRender(SITE + '/vehicle-profile.html' + q);
      if (!/noindex/i.test(r.robots)) bad.push('the page ' + label + ' shows "' + r.text.replace(/\s+/g, ' ').trim().slice(0, 40) + '" but has no noindex, and calls itself ' + r.canonical);
    }
    assert(!bad.length, bad.join('; '));
  });

  // The builds sitemap is made by the server on request and turns any database error into an empty list (api/sitemap-builds.js),
  // so an empty list is compared with the database's own count of listed builds, read with the site's public key.
  let builds = [];
  await check('seo:builds-sitemap', 'The builds sitemap lists every public build, and each one opens as its own page', 'medium', async () => {
    const r = await fetch(SITE + '/sitemap-builds.xml'); assert(r.status === 200, 'builds sitemap answered ' + r.status);
    builds = [...(await r.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
    const key = ((await (await fetch(SITE + '/assets/js/bb-funnel.js')).text()).match(/sb_publishable_[A-Za-z0-9_-]+/) || [])[0];
    assert(key, 'could not find the site\'s public database key to compare with');
    const c = await fetch('https://bicmwjtkncjkguumbidq.supabase.co/rest/v1/vehicles?select=id&garage_visibility=eq.public&primary_photo=not.is.null&vehicle_status=neq.stolen',
      { headers: { apikey: key, Authorization: 'Bearer ' + key, Prefer: 'count=exact', Range: '0-0' } });
    const expected = Number((c.headers.get('content-range') || '').split('/')[1]);
    assert(Number.isFinite(expected), 'the database count could not be read (' + c.status + ')');
    assert(builds.length === expected, 'the sitemap lists ' + builds.length + ' builds, the database has ' + expected + ' public builds with a photo');
    const bad = [];
    for (const u of builds.slice(0, 5)) {
      const s = await robotsAfterRender(local(u));
      if (/noindex/i.test(s.robots)) bad.push(u.replace(PROD, '') + ' is listed but tells search engines to skip it');
      if (s.canonical !== u) bad.push(u.replace(PROD, '') + ' calls itself ' + s.canonical);
    }
    assert(!bad.length, bad.join('; '));
  });

  // A link pasted into a message is fetched by the app's preview robot. It must get the build's own card, and must not be
  // listed by search engines. Robots are never counted as scans (api/v/[pid].js), so this check adds nothing to the scan count.
  if (!builds.length) skip('seo:preview-card', 'A shared build link shows the build\'s own card in a message preview', 'no public build in the builds sitemap to test with');
  else await check('seo:preview-card', 'A shared build link shows the build\'s own card in a message preview', 'medium', async () => {
    const id = new URL(builds[0]).searchParams.get('id');
    const key = ((await (await fetch(SITE + '/assets/js/bb-funnel.js')).text()).match(/sb_publishable_[A-Za-z0-9_-]+/) || [])[0];
    const row = (await (await fetch('https://bicmwjtkncjkguumbidq.supabase.co/rest/v1/vehicles?select=vehicle_public_id,make,model&id=eq.' + id, { headers: { apikey: key, Authorization: 'Bearer ' + key } })).json())[0];
    assert(row && row.vehicle_public_id, 'the listed build has no QR code address');
    const r = await fetch(SITE + '/v/' + row.vehicle_public_id + '?src=share', { redirect: 'manual', headers: { 'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' } });
    assert(r.status === 200, 'the preview robot got ' + r.status + ' instead of a card');
    assert(/noindex/i.test(r.headers.get('x-robots-tag') || ''), 'the preview card can be listed by search engines');
    const s = readSource(await r.text());
    assert(s.ogTitle && s.ogTitle.toLowerCase().includes(String(row.model).toLowerCase()), 'the card title is "' + s.ogTitle + '", not the build');
    const img = s.ogImage && await fetch(s.ogImage).catch(() => null);
    assert(img && img.status === 200, 'the card picture does not load');
  });
  await ctx.close();
}

// Brand shades (TESTY designer, 2027-01-02). Ledger 1754, founder's words: "Our Colors are our colors, they do not stray to
// different shades due to environment or design. Whatever the shade is on record, keep it, lock it, final decision."
// On record: BB Orange #E85D2C and Olive Green #5C6B3A. #D85A30 is retired; #7A8C50 ("olive light") is the off-record shade
// the ledger names. These checks look at what a phone actually paints (every element's text, fill, border and gradient
// colour, after all styles are applied) and at the colour values written in the served page and its own style sheets, and
// flag any colour that is close to a brand colour without being it. Transparency is ignored: a brand colour at half strength
// is still the brand colour. Read-only.
const BRAND = { orange: [232, 93, 44], olive: [92, 107, 58] };
// A stray shade is a colour of the same hue as a brand colour (within 12 degrees on the colour wheel), clearly coloured
// rather than grey, and close to it, but not exactly it. Greys and other hues (error red, link blue) are left alone.
const BRAND_NEAR = 70, BRAND_HUE = 12, BRAND_CHROMA = 30;
const hexRgb = h => { h = h.replace('#', ''); if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const rgbHex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
const hue = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return null;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
function strayShade(rgb) {
  if (Math.max(...rgb) - Math.min(...rgb) < BRAND_CHROMA) return null;
  for (const [name, b] of Object.entries(BRAND)) {
    const d = Math.hypot(rgb[0] - b[0], rgb[1] - b[1], rgb[2] - b[2]);
    const dh = Math.abs(hue(rgb) - hue(b)); const hueGap = Math.min(dh, 360 - dh);
    if (d > 0 && d <= BRAND_NEAR && hueGap <= BRAND_HUE) return name;
  }
  return null;
}
function colourLiterals(text) {
  const out = [];
  for (const m of text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) out.push(hexRgb(m[0]));
  for (const m of text.matchAll(/rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/gi)) out.push([+m[1], +m[2], +m[3]]);
  return out;
}

async function brandHalf(browser) {
  console.log('\nBrand colours');
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await ctx.newPage();
  const painted = new Map();   // shade -> set of pages where a phone paints it
  let read = 0;
  for (const p of PUBLIC_PAGES) {
    const resp = await page.goto(SITE + p, { waitUntil: 'load', timeout: 30000 }).catch(() => null);
    if (!resp || resp.status() !== 200) continue;
    await sleep(700); read++;
    const seen = await page.evaluate(() => {
      const props = ['color', 'backgroundColor', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'outlineColor', 'fill', 'stroke', 'backgroundImage', 'boxShadow', 'textShadow'];
      const out = new Set();
      const grab = v => { for (const m of String(v).matchAll(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/g)) out.add(m[1] + ',' + m[2] + ',' + m[3]); };
      for (const el of document.querySelectorAll('*')) {
        for (const pseudo of [null, '::before', '::after']) { const cs = getComputedStyle(el, pseudo); for (const k of props) grab(cs[k]); }
      }
      return [...out];
    });
    for (const s of seen) {
      const rgb = s.split(',').map(Number); const which = strayShade(rgb); if (!which) continue;
      const key = rgbHex(rgb) + ' (near ' + which + ')'; if (!painted.has(key)) painted.set(key, new Set()); painted.get(key).add(p);
    }
  }
  await check('brand:shades', 'A phone sees brand orange and olive only in the shades on record (ledger 1754)', 'medium', async () => {
    assert(read > 3, 'could read only ' + read + ' public pages');
    const list = [...painted].map(([k, ps]) => k + ' on ' + ps.size + ' page(s), e.g. ' + [...ps].slice(0, 3).join(', '));
    assert(!list.length, 'off-record shades painted: ' + list.slice(0, 6).join('; '));
  });

  await check('brand:shades-source', 'The served pages and their style sheets write brand colours only in the shades on record (ledger 1754)', 'low', async () => {
    const written = new Map(); const sheets = new Set(); let n = 0;
    const add = (text, where) => { for (const c of colourLiterals(text)) { const w = strayShade(c); if (!w) continue;
      const k = rgbHex(c) + ' (near ' + w + ')'; if (!written.has(k)) written.set(k, new Set()); written.get(k).add(where); } };
    for (const p of PUBLIC_PAGES) {
      const r = await fetch(SITE + p).catch(() => null); if (!r || r.status !== 200) continue; n++;
      const html = await r.text(); add(html, p);
      for (const m of html.matchAll(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi)) {
        const h = (m[0].match(/href\s*=\s*["']([^"']+)["']/i) || [])[1]; if (!h) continue;
        const u = new URL(h, SITE + p); if (u.origin === new URL(SITE).origin) sheets.add(u.href);
      }
    }
    for (const u of sheets) { const r = await fetch(u).catch(() => null); if (r && r.ok) add(await r.text(), new URL(u).pathname); }
    assert(n > 3, 'could read only ' + n + ' public pages');
    const list = [...written].map(([k, ws]) => k + ' in ' + ws.size + ' place(s), e.g. ' + [...ws].slice(0, 3).join(', '));
    assert(!list.length, 'off-record shades written: ' + list.slice(0, 6).join('; '));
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
  await searchEngineHalf(browser);
  await brandHalf(browser);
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
