// Lists every PUBLIC build for search engines (founder 2026-12-17, ledger 1650). Private Garage and stolen-flagged
// builds are left out here, and their pages also carry noindex. Served at /sitemap-builds.xml (vercel.json).
// So is a build with no main photo: a photo is required to go public (founder 2026-12-27).
const SUPABASE_URL = 'https://bicmwjtkncjkguumbidq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_vt_RE80rfii-6Pb6wtPLhA_t_hyYiTE';

module.exports = async (req, res) => {
  let rows = [];
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/vehicles?select=id,updated_at&garage_visibility=eq.public&primary_photo=not.is.null&vehicle_status=neq.stolen&order=updated_at.desc&limit=5000',
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY } });
    if (r.ok) rows = await r.json();
  } catch (e) { /* an empty sitemap is valid; never fail the crawl */ }
  const urls = (Array.isArray(rows) ? rows : []).filter(v => /^[0-9a-f-]{36}$/i.test(v.id)).map(v =>
    '  <url><loc>https://buildbio.app/vehicle-profile.html?id=' + v.id + '</loc>' +
    (v.updated_at ? '<lastmod>' + String(v.updated_at).slice(0, 10) + '</lastmod>' : '') + '</url>').join('\n');
  res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=3600' });
  res.end('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '\n</urlset>\n');
};
