# QA site checks

Three checks from the pre-launch QA protocol that need a machine on the open internet.
They run on GitHub's machines through `.github/workflows/qa-site-checks.yml`: by hand
(Actions > QA site checks > Run workflow), or on a pull request that changes these files.

| File | Layer | What it measures |
|---|---|---|
| `phone-widths.cjs` | 4, mobile | Every public page at 360, 375, 390 and 412 wide and two sideways sizes: sideways scroll, text size, small buttons, the menu, script errors |
| `speed.sh` | 4, mobile | Lighthouse on a simulated phone, on LTE and on slow 4G |
| `load-test.k6.js` | 2, load | 10, then 50, then 200 visitors opening the demo build |

All three only read the live site. They sign in nowhere, submit nothing, block analytics and the
funnel beacon, and never open the QR address `/v/`, so they write no rows.
Results are in the job log: search for `QA-PHONE`, `QA-SPEED` and `QA-LOAD`.

This folder is not deployed (`docs/` is in `.vercelignore`).
