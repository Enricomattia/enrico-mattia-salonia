# Πathos Cloudflare publishing

This Worker serves approved public snapshots from a dedicated Cloudflare D1 database. Personal continues to run on its existing origin. The public reader runs on the Worker’s origin. Use the Workers Free plan and its D1 allowance for the pilot.

## Local verification

From this directory, prepare the local database and start the Worker.

```sh
npx --yes wrangler@4.173.1 d1 migrations apply pathos-publishing --local
npx --yes wrangler@4.173.1 dev --ip 127.0.0.1 --port 8787 --var PATHOS_APP_ORIGIN:http://127.0.0.1:3000
```

For a local app on `http://127.0.0.1:3000`, set `cloudflareOrigin` to `http://127.0.0.1:8787` in `public/pathos-personal/publish-config.js`. Run the app from the repository root. Read the invitation instructions below and use `--local` for the invite SQL. The test suite also exercises the Worker and UI with isolated SQLite and a fresh browser context.

## Pilot setup

1. In the intended Cloudflare account on Workers Free, create a dedicated database with `wrangler d1 create pathos-publishing`. Replace the placeholder database ID in the Worker configuration with the returned ID. Database and service IDs are public configuration. Authenticate using Wrangler on the operator's device.
2. Keep the allowed origin equal to the exact Personal app origin. For a live preview, use a separate D1 database and configure the exact Netlify preview origin. The Workers build bundles the checked-in public reader assets.
3. Apply the migration with `wrangler d1 migrations apply pathos-publishing --remote`, then deploy from this directory with `wrangler deploy`. Use the live Worker address or the configured branded subdomain `https://share.enricomattiasalonia.com`.
4. Put the exact Worker origin, without a trailing slash, in `cloudflareOrigin` in the Personal publishing config. Load the app through that environment before inviting anyone. Verify first publish, update, public read, recovery, takedown and offline app reload with synthetic content.

The production publication switch is the app’s `cloudflareOrigin` setting. An empty value leaves the earlier publishing flow available. A rollback of the app does not delete the Worker’s public snapshots. Keep the Worker online while existing Cloudflare links should remain available.

## Issue a pilot invitation

Run `node invite.mjs 1` for slot 1, using each slot from 1 through 20 once. Share the private invitation with the intended publisher and apply only the generated SQL statement to the chosen D1 database. Use `wrangler d1 execute pathos-publishing --local --command "<SQL>"` for local testing or `--remote` for the pilot. The statement stores only the invitation hash. In Πathos Personal, the publisher chooses entries, enters the invitation and presses **Publish**. The private recovery code is generated and stored by their browser.

A used invitation stays attached to its publication even after it is taken offline. A publisher can republish at the same address using their recovery code. A 20-slot limit and a 1 MB snapshot cap bound storage. Public pages use noindex and load without publisher credentials. Anyone with the link can read the selected public data until it is taken offline, and readers may retain copies.
