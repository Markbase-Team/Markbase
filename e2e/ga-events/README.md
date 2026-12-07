# Google Analytics events, end to end

`run.mjs` checks the events Google Analytics gets from markbase.so, against the local stack:

- a new account reports `sign_up` (method `email`) once, and the cookie that carried it is cleared;
- a key made on the dashboard reports `connect_agent` (via `api_key`);
- approving a connector on the authorize page reports `connect_agent` (via `connector`, with the agent's name), and the agent gets its code;
- a page on another host, and the desktop app's window, load no GA;
- nothing is sent to Google: the test reads what the page queued for GA.

GA only runs on markbase.so. The browser resolves markbase.so to this machine and opens `https://markbase.so:3443`, a TLS proxy the script runs in front of the local server.

## Running it

The local Supabase stack must be up (`npx supabase@2 status`). Start a production build of the web app on it, with `APP_URL=https://markbase.so`. A dev server will not do: it blocks its own scripts for any host but localhost. From the repo root:

```bash
eval "$(npx supabase@2 status -o env)" && cd apps/web && export SUPABASE_URL=$API_URL NEXT_PUBLIC_SUPABASE_URL=$API_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$ANON_KEY SUPABASE_KEY=$SERVICE_ROLE_KEY SUPABASE_SECRET_KEY=$SERVICE_ROLE_KEY APP_URL=https://markbase.so && npm run build && npm run start -- -p 3013
```

Then in `e2e/ga-events`:

```bash
npm init -y && npm install playwright@1.62.1 && npx playwright install chromium
```

```bash
node run.mjs 3013
```

It makes an account `ga-e2e-<time>@example.com` and deletes it at the end (`KEEP=1` keeps it). Screenshots go to `./out`, or `$OUT`. It needs `psql` and `openssl`, and ports 3443 and 8799 free.
