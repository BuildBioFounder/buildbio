const crypto = require('crypto');

const SUPABASE_URL = 'https://bicmwjtkncjkguumbidq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_vt_RE80rfii-6Pb6wtPLhA_t_hyYiTE';

const NO_CACHE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Pragma': 'no-cache',
};

// Public IDs are generated as substr(replace(gen_random_uuid()::text,'-',''),1,8):
// exactly 8 lowercase hex chars. Validate against that exact shape so malformed
// or oversized input is rejected before it ever reaches the database.
const PUBLIC_ID_RE = /^[0-9a-f]{8}$/i;

// Where the visit came from (qr_scans.source). Only a bare hit, which is what a
// camera scan of the sticker produces, counts as a QR scan. BuildBio's own links
// tag themselves: ?src=email (welcome email), ?src=share (a link the member sends
// out), ?src=web (on-site links). Anything else, including no src, records 'qr'.
const TAGGED_SOURCES = new Set(['email', 'share', 'web']);
function scanSource(src) {
  const s = typeof src === 'string' ? src.toLowerCase() : '';
  return TAGGED_SOURCES.has(s) ? s : 'qr';
}

// Automated fetchers. A link pasted into a message is fetched by the app's
// preview crawler before any person opens it; search and SEO crawlers follow
// links too. None of these is a scan, so none is written to qr_scans (the scan
// count is the data moat and must count people). Patterns name crawlers
// explicitly: in-app browsers (Instagram, Snapchat, LinkedIn, Facebook) carry
// the app's name in a real person's user agent and must keep counting.
const AUTOMATED_RE = /bot\/\d|bot;|Googlebot|bingbot|Applebot|DuckDuckBot|crawler|spider|facebookexternalhit|Facebot|WhatsApp\/|Slackbot|Slack-ImgProxy|Discordbot|TelegramBot|LinkedInBot|Pinterestbot|Embedly|Iframely|SkypeUriPreview|vkShare|Snap URL Preview|HeadlessChrome|Lighthouse|curl\/|wget\/|python-requests|Go-http-client|node-fetch|axios\//i;
// Link-preview crawlers only. They do not run JavaScript and most do not read
// tags behind a redirect usefully, so they get a small page carrying this
// build's own title, photo and mod count instead of the 307.
const PREVIEW_RE = /facebookexternalhit|Facebot|Twitterbot|Slackbot|Slack-ImgProxy|Discordbot|WhatsApp\/|TelegramBot|LinkedInBot|Pinterestbot|redditbot|SkypeUriPreview|Embedly|Iframely|vkShare|Snap URL Preview|Mastodon\/|Bluesky/i;

const DEFAULT_OG_IMAGE = 'https://buildbio.app/images/bg/web/overland-camp-fire.jpg';
const GENERIC_TITLE = 'Vehicle Profile — BuildBio';
const GENERIC_DESC = 'Your Aftermarket Blueprint. See every mod, scan the QR, find the parts.';

function escHtml(x) {
  return String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function previewPage(pid, title, desc, image) {
  const url = `https://buildbio.app/v/${pid}`;
  const t = escHtml(title), d = escHtml(desc), i = escHtml(image);
  return '<!doctype html><html lang="en"><head><meta charset="UTF-8">' +
    `<title>${t}</title><meta name="description" content="${d}">` +
    `<link rel="canonical" href="${url}">` +
    '<meta property="og:site_name" content="BuildBio"><meta property="og:type" content="website">' +
    `<meta property="og:url" content="${url}"><meta property="og:title" content="${t}">` +
    `<meta property="og:description" content="${d}"><meta property="og:image" content="${i}">` +
    '<meta name="twitter:card" content="summary_large_image">' +
    `<meta name="twitter:title" content="${t}"><meta name="twitter:description" content="${d}"><meta name="twitter:image" content="${i}">` +
    `</head><body><h1>${t}</h1><p>${d}</p><p><a href="${url}">Open this build on BuildBio</a></p></body></html>`;
}

// Title, description and image for one vehicle, read with the public key (the
// same rows the profile page reads). Any failure falls back to the generic card.
async function previewFor(vehicleId) {
  const out = { title: GENERIC_TITLE, desc: GENERIC_DESC, image: DEFAULT_OG_IMAGE };
  const h = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 2500);
  try {
    const id = encodeURIComponent(vehicleId);
    const vr = await fetch(`${SUPABASE_URL}/rest/v1/vehicles?id=eq.${id}&select=year,make,model,trim,primary_photo`, { headers: h, signal: ctl.signal });
    const vs = vr.ok ? await vr.json() : [];
    if (!vs || !vs[0]) return out;
    const v = vs[0];
    const name = [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ').trim();
    if (name) out.title = `${name} — BuildBio`;
    if (typeof v.primary_photo === 'string' && v.primary_photo.indexOf(`${SUPABASE_URL}/storage/v1/object/public/`) === 0) out.image = v.primary_photo;
    const mr = await fetch(`${SUPABASE_URL}/rest/v1/modifications?vehicle_id=eq.${id}&select=id`, { method: 'HEAD', headers: { ...h, Prefer: 'count=exact' }, signal: ctl.signal });
    const range = mr.headers.get('content-range') || '';
    const n = parseInt(range.split('/')[1], 10);
    if (n > 0) out.desc = `${n} mod${n === 1 ? '' : 's'} documented. See every mod, scan the QR, find the parts.`;
  } catch (e) {
    console.error(`preview lookup failed for vehicle_id=${vehicleId}: ${e}`);
  } finally {
    clearTimeout(timer);
  }
  return out;
}

module.exports = async (req, res) => {
  const { pid, src } = req.query;
  const source = scanSource(Array.isArray(src) ? src[0] : src);
  const ua = String(req.headers['user-agent'] || '');
  const automated = AUTOMATED_RE.test(ua);
  const previewBot = PREVIEW_RE.test(ua);

  if (process.env.BOLO_RESOLVER_KILLSWITCH === 'true') {
    res.writeHead(307, { ...NO_CACHE, Location: '/vehicle-status-unavailable.html' });
    return res.end();
  }

  if (!pid || !PUBLIC_ID_RE.test(pid)) {
    res.writeHead(302, { Location: '/' });
    return res.end();
  }

  // Rate-limit key: SHA-256 of the caller IP. Hashing keeps a raw IP out of the
  // bb_private.qr_resolver_hits table; the DB enforces 30 resolutions/minute per
  // key (misses count too, which is what throttles public-id enumeration).
  const fwd = req.headers['x-forwarded-for'];
  const callerIp = (typeof fwd === 'string' && fwd.split(',')[0].trim()) ||
    (req.socket && req.socket.remoteAddress) || 'unknown';
  const callerKey = crypto.createHash('sha256').update(callerIp).digest('hex');

  try {
    const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/resolve_vehicle_qr_limited`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({ p_public_id: pid, p_caller_key: callerKey }),
    });

    if (!rpcRes.ok) {
      // Surface the failure in the Vercel function logs instead of silently
      // bouncing home — a clean dashboard must not hide a broken resolver.
      console.error(`resolve_vehicle_qr_limited failed: HTTP ${rpcRes.status} for pid=${pid}`);
      res.writeHead(302, { Location: '/' });
      return res.end();
    }

    const rows = await rpcRes.json();

    if (rows && rows.length > 0 && rows[0].rate_limited) {
      res.writeHead(429, { 'Content-Type': 'text/html', 'Retry-After': '60', ...NO_CACHE });
      return res.end('<!doctype html><html><head><title>Slow down</title></head><body style="background:#0f0f0f;color:#ccc;font-family:sans-serif;text-align:center;padding:80px"><h1>Too many scans</h1><p>Give it a minute and scan again.</p><a href="/" style="color:#E85D2C">Return home</a></body></html>');
    }

    if (!rows || rows.length === 0) {
      res.writeHead(404, { 'Content-Type': 'text/html', ...NO_CACHE });
      return res.end('<!doctype html><html><head><title>Not Found</title></head><body style="background:#0f0f0f;color:#ccc;font-family:sans-serif;text-align:center;padding:80px"><h1>Vehicle not found</h1><p>This QR code does not match any vehicle.</p><a href="/" style="color:#E85D2C">Return home</a></body></html>');
    }

    const v = rows[0];

    // Record the scan. AWAIT it (bounded) so the serverless invocation cannot
    // freeze or return before the write lands — qr_scans is the data moat and a
    // dropped scan is unrecoverable. There is no package.json in this repo, so
    // Vercel's waitUntil (@vercel/functions) is unavailable without adding a
    // build step; a timeout-bounded await is the reliable alternative. A slow or
    // failing insert can delay the redirect by at most the timeout, never hang
    // it, and never throws. Automated fetchers are not scans and are skipped.
    if (!automated) try {
      const scanController = new AbortController();
      const scanTimeout = setTimeout(() => scanController.abort(), 2500);
      try {
        await fetch(`${SUPABASE_URL}/rest/v1/qr_scans`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
            'Prefer': 'return=minimal',
          },
          body: JSON.stringify({ vehicle_id: v.vehicle_id, source }),
          signal: scanController.signal,
        });
      } finally {
        clearTimeout(scanTimeout);
      }
    } catch (scanErr) {
      console.error(`qr_scans insert failed for vehicle_id=${v.vehicle_id}: ${scanErr}`);
    }

    const isStolen = v.vehicle_status === 'stolen' && v.active_report_id;
    const isTotalLoss = v.vehicle_status === 'total_loss';

    // Link-preview crawlers get the build's own card. A stolen or total-loss
    // vehicle gets the generic card: its status page is for a person to read,
    // not for a preview to broadcast.
    if (previewBot) {
      const pv = (isStolen || isTotalLoss)
        ? { title: GENERIC_TITLE, desc: GENERIC_DESC, image: DEFAULT_OG_IMAGE }
        : await previewFor(v.vehicle_id);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', ...NO_CACHE });
      return res.end(previewPage(pid, pv.title, pv.desc, pv.image));
    }

    if (isStolen) {
      res.writeHead(307, { ...NO_CACHE, Location: `/alert.html?vid=${v.vehicle_id}` });
      return res.end();
    }

    if (isTotalLoss) {
      res.writeHead(307, { ...NO_CACHE, Location: `/vehicle-profile.html?id=${v.vehicle_id}&archived=true` });
      return res.end();
    }

    res.writeHead(307, { ...NO_CACHE, Location: `/vehicle-profile.html?id=${v.vehicle_id}&qr=1` });
    return res.end();
  } catch (err) {
    console.error(`QR resolver error for pid=${pid}: ${err}`);
    res.writeHead(302, { Location: '/' });
    return res.end();
  }
};
