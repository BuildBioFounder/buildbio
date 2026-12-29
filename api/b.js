// Readable share links: buildbio.app/<username>/<build> (founder ruling 2026-12-29, ledger 1735).
// The link is looked up and the visitor is sent on to /v/<code>?src=share, the same handler every other link
// uses, so previews, private builds and scan counting stay in one place. src=share means it is counted as a
// share and never as a QR scan. Unknown, private or malformed links get the site's 404 page.
const SUPABASE_URL = 'https://bicmwjtkncjkguumbidq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_vt_RE80rfii-6Pb6wtPLhA_t_hyYiTE';
const USER_RE = /^[a-z0-9_-]{1,60}$/;
const BUILD_RE = /^[a-z0-9-]{1,60}$/;
const PUBLIC_ID_RE = /^[0-9a-f]{8}$/;
const NO_CACHE = { 'Cache-Control': 'no-store, no-cache, must-revalidate', 'Pragma': 'no-cache' };

function notFound(res) {
  res.writeHead(302, { Location: '/404', ...NO_CACHE });
  res.end();
}

module.exports = async (req, res) => {
  const q = req.query || {};
  const user = String(q.u || '').toLowerCase();
  const build = String(q.s || '').toLowerCase();
  if (!USER_RE.test(user) || !BUILD_RE.test(build)) return notFound(res);

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/resolve_build_link`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_user: user, p_build: build }),
      signal: ctl.signal,
    });
    const pid = r.ok ? await r.json() : null;
    if (typeof pid !== 'string' || !PUBLIC_ID_RE.test(pid)) return notFound(res);
    res.writeHead(302, { Location: `/v/${pid}?src=share`, ...NO_CACHE });
    res.end();
  } catch (e) {
    notFound(res);
  } finally {
    clearTimeout(timer);
  }
};
