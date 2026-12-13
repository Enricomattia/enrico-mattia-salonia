# Πathos Cloudflare publishing

This Worker serves approved public copies from Cloudflare D1 on the Workers Free plan. Personal continues to run on its existing origin. Users choose entries and publish in the app. Each public link has one current copy and a private recovery code.

## Local verification

From this directory, prepare the local database and start the Worker.

```sh
npx --yes wrangler@4.173.1 d1 migrations apply pathos-publishing --local
npx --yes wrangler@4.173.1 dev --ip 127.0.0.1 --port 8787 --var PATHOS_APP_ORIGIN:http://127.0.0.1:3000
```

For a local app on `http://127.0.0.1:3000`, add that origin to the service map in `public/pathos-personal/publish-config.js` with `http://127.0.0.1:8787` as its value. Run the app from the repository root. The test suite also exercises the Worker and UI with isolated SQLite and a fresh browser context.

## Capacity

- The limit is 1 MB per public copy. Covers are compressed for the public copy in the app.
- New publications pause at 300 MB of public data or when D1 reports a physical database size of 350 MB. Storage accounting and admission update in the same SQL transaction.
- Existing links can use additional storage for updates. Growth pauses at 400 MB of public data or a 450 MB physical database size. Shrinking a copy and taking it offline release its stored public data.
- First publications are rate-limited per address at the edge. The database stores public copies and revisions and does not store client addresses.
- The Workers Free request quota also applies to opening public links. Personal's diary and backups run on the device.

## Deploy and recover

1. The Worker configuration pins the Workers Free account and separate preview and production D1 database IDs. Authenticate through Wrangler with account and user read access and `workers:write`, `workers_scripts:write`, and `d1:write`.
2. Apply preview migrations with `wrangler d1 migrations apply pathos-publishing-preview --env preview --remote`, then deploy with `wrangler deploy --env preview`. The app and Worker configurations must agree on the exact Netlify preview origin. Test first publish, update, anonymous read, recovery, takedown and offline app reload.
3. Before applying production migrations, export the production D1 database to an operator-controlled location outside version control. Apply with `wrangler d1 migrations apply pathos-publishing --remote`, then deploy the top-level Worker with `wrangler deploy --env=""`.
4. The service map in the Personal config pairs each app origin with its Worker. A rollback of the app can remove the canonical service map entry. Keep a Worker version that reads both tables so existing links continue to work. A database restore requires a separate approval because it can replace newer publications.

Migration 0002 adds open publishing alongside the existing tables. The Worker serves the original publication IDs and recovery codes through a shared view. Older public copies keep their URLs, and taking a public copy offline preserves its address for a later publish. Visitors may retain their own copies.
