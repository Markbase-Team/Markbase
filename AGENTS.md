<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# One definition for every shared question

Some questions are asked all over the codebase: "is this the desktop app?",
"who is calling?", "how do I reach the API?". Each has exactly one function, in
`packages/shared` (or `packages/platform` when it needs a runtime), and every
caller imports it. Never re-derive one locally, even as a one-liner — the local
copy drifts, and the bug it causes shows up somewhere else.

| Question | Use | Not |
|---|---|---|
| Is this a page the desktop app renders? | `isDesktopApp()` — `@markbase/shared/host` | `/Electron\//.test(navigator.userAgent)`, reading `window.markbase` |
| Is this web page / request inside the desktop app's window? | `isDesktopUserAgent(ua)` — `@markbase/shared/host` | matching the user agent yourself |
| Can this host do X (pick a folder, run an agent)? | the port: `useDocsPorts().vaults !== null` | "is it the desktop?" |
| Who is the caller (route handler)? | `callerFromHeaders(req.headers)` — `@markbase/shared/auth` | `req.headers.get("x-markbase-…")` |
| Call the API from UI | `api` — `@markbase/shared/api-client` | bare `fetch("/api/…")` |
| Record a funnel event | the funnel's `track(name, source)` (`defineFunnelEvents`) | posting to `/api/v1/funnel-events` by hand |
| Link to the Mac download | `MAC_DOWNLOAD_URL` — `@markbase/shared/downloads` | a hard-coded GitHub URL |
| Answer an error the handler did not plan for (the catch at the end) | `answerFailure(where, err, { kind })` — `@markbase/shared/failure`: the shared sentence and a code to the caller, the detail to the log | `Response.json({ error: err.message }, { status: 500 })`, or letting it throw |
| Is this database error the database being behind the build (a migration not applied)? | `schemaGap(error)` — `@markbase/shared/schema-behind` (`answerFailure` already tells both readers) | matching `42P01`, `23502` or "does not exist" yourself |

Before writing a helper, search for one (`git grep`) and add a row here when
you create a new shared one. A rule only holds if a test checks it:
`packages/shared/test/package-boundary.test.ts` fails the build on a local
desktop check, a `next/*` import or a `window.markbase` read in a package — add
a check there when you add a row that can be broken.
