// Front door — Vercel Edge Middleware.
// SITE LIVE (founder ruling 2026-10-15). The coming-soon vault (teaser page and its APIs) was removed from the
// repo 2026-12-19 (ledger 1668 item 9); git history keeps it.
//
// Founder ruling 2026-09-08 (QR path never hits a wall) is now trivially true:
// nothing is gated.
//
// Home at root (founder ruling default R8, 2026-12-14): "/" SERVES home.html
// via an internal rewrite, so the address bar stays "/" and any query string
// (?src=ig etc., GTM strategy v1 2026-11-20) stays in location.search for the
// funnel beacon. The old home addresses permanently redirect (308) to "/",
// keeping the query string. No loop: "/" itself never redirects, and Vercel
// does not re-run middleware on a rewritten request.

const HOME_ALIASES = new Set(['/index.html', '/index', '/home.html', '/home']);

export default function middleware(req) {
  const url = new URL(req.url);
  if (url.pathname === '/') {
    const home = new URL('/home.html', url);
    home.search = url.search;
    // Same header @vercel/edge's rewrite() sets; inlined because this static
    // site has no package.json / dependencies.
    return new Response(null, { headers: { 'x-middleware-rewrite': home.toString() } });
  }
  if (HOME_ALIASES.has(url.pathname)) {
    const root = new URL('/', url);
    root.search = url.search;
    return Response.redirect(root, 308);
  }
}

export const config = {
  matcher: ['/((?!_vercel|_next|.*\.(?:png|jpg|jpeg|gif|svg|webp|avif|ico|css|js|woff2?|ttf|map)$).*)'],
};
