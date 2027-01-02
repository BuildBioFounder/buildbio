#!/usr/bin/env bash
# BuildBio pre-launch QA, Layer 4 (speed). Run by .github/workflows/qa-site-checks.yml.
# Lighthouse on a simulated phone, twice per page: "LTE" (70 ms, 12 Mbps) and Lighthouse's
# own "slow 4G" (150 ms, 1.6 Mbps). Analytics and the funnel beacon are blocked, so no rows are written.
set -u
SITE="${SITE:-https://buildbio.app}"
DEMO="9a9385b0-86eb-4dc0-8f21-e8e92003356e"
PAGES=("/home.html" "/start.html" "/vehicle-profile.html?id=${DEMO}" "/search.html?make=Toyota" "/signup.html")
COMMON=(--quiet --only-categories=performance --form-factor=mobile --output=json
  --chrome-flags="--headless=new --no-sandbox --disable-dev-shm-usage"
  --blocked-url-patterns="*googletagmanager.com*" --blocked-url-patterns="*google-analytics.com*" --blocked-url-patterns="*log_funnel_event*")
for p in "${PAGES[@]}"; do
  for net in lte slow4g; do
    out="lh-$(echo "$p" | tr -c 'a-zA-Z0-9' '_')-$net.json"
    if [ "$net" = lte ]; then
      EXTRA=(--throttling-method=simulate --throttling.rttMs=70 --throttling.throughputKbps=12000 --throttling.cpuSlowdownMultiplier=4)
    else
      EXTRA=(--throttling-method=simulate)
    fi
    npx -y lighthouse@12 "${SITE}${p}" "${COMMON[@]}" "${EXTRA[@]}" --output-path="$out" >/dev/null 2>lh-err.txt || { echo "QA-SPEED-FAILED $p $net $(tail -2 lh-err.txt | tr '\n' ' ')"; continue; }
    node -e '
      const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), a = r.audits, n = k => a[k] && a[k].numericValue != null ? Math.round(a[k].numericValue) : null;
      console.log("QA-SPEED " + JSON.stringify({ page: process.argv[2], net: process.argv[3], score: Math.round((r.categories.performance.score || 0) * 100),
        first_paint_ms: n("first-contentful-paint"), main_content_ms: n("largest-contentful-paint"), speed_index_ms: n("speed-index"),
        blocked_ms: n("total-blocking-time"), layout_shift: a["cumulative-layout-shift"] ? Math.round(a["cumulative-layout-shift"].numericValue * 1000) / 1000 : null,
        page_kb: n("total-byte-weight") != null ? Math.round(n("total-byte-weight") / 1024) : null, requests: a["network-requests"] && a["network-requests"].details ? a["network-requests"].details.items.length : null,
        final_url: r.finalDisplayedUrl || r.finalUrl, warning: (r.runWarnings || []).join(" | ").slice(0, 200) || undefined }));
    ' "$out" "$p" "$net"
  done
done
