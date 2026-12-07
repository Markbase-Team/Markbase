// The Google Analytics events, end to end, against the local stack: a new
// account reports sign_up once, and an agent connected (a dashboard key, a
// connector approved on the authorize page) reports connect_agent.
//
// GA only runs on markbase.so, so the browser is told markbase.so is this
// machine (--host-resolver-rules) and opens https://markbase.so:3443, a TLS
// proxy in front of the local server (a production build on the local
// Supabase stack): the page sees the hostname it tracks. Nothing reaches Google: gtag.js and every request to
// Google Analytics are answered here, and the test reads what the page
// queued for GA instead (dataLayer, recorded as it is pushed, so an event
// sent just before the page navigates away is kept).
//
// Also checked: a page on another host (localhost) and the desktop app's
// window load no GA at all.
//
// Usage (see README.md): node run.mjs [port of the local server]. Screenshots go to $OUT
// (default ./out). The test account is deleted at the end unless KEEP=1.
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:https";
import { createServer as createHttpServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = Number(process.argv[2] ?? 3013);
const TLS_PORT = 3443;
const BASE = `https://markbase.so:${TLS_PORT}`;
const OTHER_HOST = `http://localhost:${PORT}`;
const MEASUREMENT_ID = "G-0BYMHHF3LY";
const CALLBACK = "http://127.0.0.1:8799/callback";
const AGENT = "GA e2e agent";
const OUT = process.env.OUT ?? new URL("./out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const supabase = Object.fromEntries(
  execSync("npx supabase@2 status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
    .trim()
    .split("\n")
    .map((line) => line.split(/=(.*)/s).slice(0, 2))
    .map(([k, v]) => [k, v.replace(/^"|"$/g, "")]),
);

const stamp = new Date().toISOString().slice(5, 16).replace(/[-T:]/g, "");
const EMAIL = `ga-e2e-${stamp}@example.com`;
const PASSWORD = randomBytes(12).toString("base64url");

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

/** A browser context that thinks markbase.so is this machine, and records what pages queue for GA. */
async function gaContext(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true, ...options });
  const queued = [];
  const leaked = [];
  await context.exposeFunction("__recordGa", (args) => queued.push(args));
  await context.addInitScript(() => {
    const layer = [];
    const push = Array.prototype.push;
    layer.push = function (...items) {
      for (const item of items) {
        try {
          window.__recordGa(JSON.parse(JSON.stringify(Array.from(item))));
        } catch {
          // Not an arguments object; gtag.js itself never pushes one of those here.
        }
      }
      return push.apply(this, items);
    };
    window.dataLayer = layer;
  });
  // gtag.js is answered with nothing, so the queue is all there is; anything
  // still addressed to Google Analytics is a leak.
  await context.route(/googletagmanager\.com/, (route) => route.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
  await context.route(/google-analytics\.com|analytics\.google\.com/, (route) => {
    leaked.push(route.request().url());
    return route.fulfill({ status: 204, body: "" });
  });
  return { context, queued, leaked };
}

const events = (queued, name) => queued.filter((a) => a[0] === "event" && a[1] === name);
const configs = (queued) => queued.filter((a) => a[0] === "config");

async function waitFor(fn, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return fn();
}

async function shot(page, name) {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
}

/**
 * Delete the test account. Its documents, assets and vaults (the connector
 * approval makes a first vault) hold on to it, so they go first, through the
 * local database URL.
 */
async function deleteAccount() {
  const id = execSync(`psql "${supabase.DB_URL}" -At -c "select id from auth.users where email = '${EMAIL}'"`, { encoding: "utf8" }).trim();
  if (!id) return "not found";
  execSync(
    `psql "${supabase.DB_URL}" -q -c "begin; delete from docs.assets where owner_id = '${id}'; delete from docs.documents where owner_id = '${id}'; delete from docs.vaults where owner_id = '${id}'; delete from auth.users where id = '${id}'; commit;"`,
    { stdio: "ignore" },
  );
  return "deleted";
}

// Served over https, as markbase.so is: a self-signed certificate in front of
// the local server. Chrome sends Sec-Fetch-Site only to secure origins, and
// the approve route takes a form only when that header says it came from its
// own site.
const certDir = mkdtempSync(join(tmpdir(), "ga-e2e-"));
execSync(
  `openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 1 -subj "/CN=markbase.so" -addext "subjectAltName=DNS:markbase.so"`,
  { cwd: certDir, stdio: "ignore" },
);
const tls = createServer({ key: readFileSync(join(certDir, "key.pem")), cert: readFileSync(join(certDir, "cert.pem")) }, (req, res) => {
  const upstream = request(
    { host: "127.0.0.1", port: PORT, path: req.url, method: req.method, headers: { ...req.headers, "x-forwarded-proto": "https" } },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => res.writeHead(502).end());
  req.pipe(upstream);
});
await new Promise((resolve) => tls.listen(TLS_PORT, "127.0.0.1", resolve));

// The agent's own address, where the approval sends it back with a code.
const agent = createHttpServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<h1>Back in the agent</h1>"));
await new Promise((resolve) => agent.listen(new URL(CALLBACK).port, "127.0.0.1", resolve));

const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP markbase.so 127.0.0.1`] });
try {
  // 1. A visitor to markbase.so: GA is set up, nothing else is reported.
  const { context, queued, leaked } = await gaContext(browser);
  const page = await context.newPage();
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await waitFor(() => configs(queued).length > 0, 15000);
  check("markbase.so sets up GA with the property id", configs(queued).some((a) => a[1] === MEASUREMENT_ID));
  await shot(page, "1-home");

  // 2. An email sign-up reports sign_up once, and the cookie that carried it is gone.
  await page.goto(`${BASE}/signup`, { waitUntil: "load" });
  await page.fill('input[name="email"]', EMAIL);
  await page.fill('input[name="password"]', PASSWORD);
  await shot(page, "2-signup");
  await page.click('button[type="submit"]');
  const signedUp = await waitFor(() => events(queued, "sign_up").length > 0);
  check("an email sign-up reports sign_up", signedUp, JSON.stringify(events(queued, "sign_up")[0] ?? null));
  check("sign_up says the method is email", events(queued, "sign_up")[0]?.[2]?.method === "email");
  await page.waitForURL((url) => !url.pathname.startsWith("/signup"), { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  const cookies = await context.cookies(BASE);
  check("the sign-up cookie is cleared", !cookies.some((c) => c.name === "mb_ga_sign_up"));
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(3000);
  check("sign_up is reported once, not again on the next page", events(queued, "sign_up").length === 1, `${events(queued, "sign_up").length} sent`);
  await shot(page, "3-after-signup");

  // 3. A key made on the dashboard reports connect_agent, via api_key.
  await page.goto(`${BASE}/dashboard/api-keys`, { waitUntil: "load" });
  const keyName = page.getByPlaceholder("e.g. Claude on my laptop");
  await keyName.waitFor({ timeout: 30000 });
  await keyName.fill("GA e2e key");
  await keyName.press("Enter");
  const keyed = await waitFor(() => events(queued, "connect_agent").length > 0);
  check("a dashboard key reports connect_agent", keyed, JSON.stringify(events(queued, "connect_agent")[0] ?? null));
  check("that connect_agent is via api_key, with no agent name", JSON.stringify(events(queued, "connect_agent")[0]?.[2]) === JSON.stringify({ via: "api_key" }));
  await shot(page, "4-api-key");

  // 4. Approving a connector on the authorize page reports connect_agent, via
  // connector with its name, before the page goes back to the agent.
  const registered = await fetch(`http://127.0.0.1:${PORT}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: AGENT, redirect_uris: [CALLBACK] }),
  }).then((r) => r.json());
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorize = new URL(`${BASE}/oauth/authorize`);
  for (const [k, v] of Object.entries({
    response_type: "code",
    client_id: registered.client_id,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "e2e",
  }))
    authorize.searchParams.set(k, v);
  await page.goto(authorize.toString(), { waitUntil: "load" });
  await page.getByRole("button", { name: "Connect" }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(1000);
  await shot(page, "5-authorize");
  page.on("response", async (res) => {
    if (res.url().includes("/oauth/authorize/approve") && res.status() !== 303) {
      console.log(`approve answered ${res.status()}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
    }
  });
  await Promise.all([page.waitForURL(`${CALLBACK}**`, { timeout: 30000 }), page.getByRole("button", { name: "Connect" }).click()]);
  const back = new URL(page.url());
  check("the approval goes back to the agent with a code", back.searchParams.has("code") && back.searchParams.get("state") === "e2e");
  await waitFor(() => events(queued, "connect_agent").length > 1, 5000);
  const viaConnector = events(queued, "connect_agent").find((a) => a[2]?.via === "connector");
  check("the approval reports connect_agent via connector, with the agent's name", viaConnector?.[2]?.agent === AGENT, JSON.stringify(viaConnector ?? null));
  check("nothing was sent to Google Analytics", leaked.length === 0, `${leaked.length} requests`);
  await context.close();

  // 5. No GA on another host, or in the desktop app's window.
  const other = await gaContext(browser);
  const otherPage = await other.context.newPage();
  await otherPage.goto(`${OTHER_HOST}/`, { waitUntil: "load" });
  await otherPage.waitForTimeout(4000);
  check("localhost loads no GA", other.queued.length === 0, `${other.queued.length} queued`);
  await other.context.close();

  const desktopUa =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36 MarkbaseDesktop/2.2.5";
  const desktop = await gaContext(browser, { userAgent: desktopUa });
  const desktopPage = await desktop.context.newPage();
  await desktopPage.goto(`${BASE}/`, { waitUntil: "load" });
  await desktopPage.waitForTimeout(4000);
  check("the desktop app's window loads no GA on markbase.so", desktop.queued.length === 0, `${desktop.queued.length} queued`);
  await desktop.context.close();
} finally {
  await browser.close();
  tls.close();
  agent.close();
  if (process.env.KEEP !== "1") console.log(`test account ${EMAIL}: ${await deleteAccount()}`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed. Screenshots in ${OUT}`);
process.exit(failed.length ? 1 : 0);
