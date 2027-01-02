import { isFlagName } from "../src/flags";
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// The browser imports this package, and none of it may reach Node.
//
// The old version of this test lived in @ticketing/core and followed only
// RELATIVE imports. That left a hole: core's barrel re-exported
// vault-sync-manager, which imports @ticketing/docs, and nothing checked what
// came back through that edge. If a node builtin had ever become reachable via
// docs, the test would have passed anyway.
//
// So this walker follows @markbase/* specifiers too. It is also why the split
// exists at all: the boundary is now the package graph rather than a promise a
// barrel makes about itself, and the two modules that used to straddle it
// (crdt-supabase, vault-sync-manager) live in the packages that own them.

// The three top-level folders, and the one direction imports may run:
//   packages/features/*  may import platform and shared
//   packages/platform/*  may import shared
//   packages/shared      imports neither. It is ONE package (src/ directly
//                        inside), not a folder of packages.
const PKGS = resolve(__dirname, "../..");
const SHARED = join(PKGS, "shared");
const PLATFORM = join(PKGS, "platform");
const FEATURES = join(PKGS, "features");
const REPO = resolve(PKGS, "..");

/**
 * Published package name → its directory, across all three folders.
 *
 * Scanned rather than listed, and keyed by the name an import specifier
 * actually says. The previous version carried two hand-kept arrays plus an
 * inline `m[1] === "node" ? "server"` fixup, because three directories
 * disagreed with the package they published. The reorg aligned every directory
 * with its name so the fixups are gone — scanning is what keeps them gone.
 */
const PKG_DIR: Record<string, string> = Object.fromEntries([
  ["@markbase/shared", SHARED],
  ...[PLATFORM, FEATURES].flatMap((group) =>
    readdirSync(group, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e): [string, string] => [
        JSON.parse(readFileSync(join(group, e.name, "package.json"), "utf8"))
          .name as string,
        join(group, e.name),
      ])
  ),
]);

/**
 * The package directory a workspace file belongs to: platform/<x> and features/<x>
 * both give <x>, and anything under shared/ gives "shared".
 */
const pkgOf = (file: string): string => {
  const [group, name] = file.slice(PKGS.length + 1).split("/");
  return group === "shared" ? "shared" : name;
};

/** Resolve one import specifier to a file, or null if it leaves the workspace. */
function resolveSpec(fromFile: string, spec: string): string | null {
  const candidates: string[] = [];
  if (spec.startsWith(".")) {
    const base = resolve(dirname(fromFile), spec);
    candidates.push(`${base}.ts`, join(base, "index.ts"));
  } else if (spec.startsWith("@markbase/")) {
    const [scope, name, ...rest] = spec.split("/");
    const dir = PKG_DIR[`${scope}/${name}`];
    if (!dir) return null;
    const src = join(dir, "src");
    candidates.push(
      rest.length ? `${join(src, ...rest)}.ts` : join(src, "index.ts"),
      join(src, ...rest, "index.ts")
    );
  }
  return candidates.find((c) => existsSync(c)) ?? null;
}

/** Every workspace module reachable from an entry, across packages. */
function importGraph(entry: string): string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/from\s+"([^"]+)"/g)) {
      const next = resolveSpec(file, m[1]);
      if (next) queue.push(next);
    }
  }
  return [...seen];
}

const nodeDependents = (entry: string): string[] =>
  importGraph(entry)
    .filter((f) => /from\s+"node:|require\("node:/.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(PKGS.length + 1))
    .sort();

/**
 * Which OTHER workspace packages an entry pulls in.
 *
 * Excluding the entry's own package, not a hardcoded name — the first version
 * filtered out one package name literally, so asking about docs reported
 * ["docs"] (itself) and silently dropped the real edge it was meant to check.
 */
function packagesReached(entry: string): string[] {
  const own = pkgOf(entry);
  return [
    ...new Set(importGraph(entry).map(pkgOf).filter((p) => p !== own)),
  ].sort();
}

/**
 * Which packages are FEATURES — things a release may leave out.
 *
 * Read from the manifests under `packages/features/` rather than listed here: a
 * feature is exactly a package that declares itself in `markbase.json`, and two
 * lists of that would drift the first time someone added a feature and updated
 * only one of them.
 *
 * The vault is platform: the memory layer, owning the container (which files exist,
 * what appears on disk). docs is a feature: it supplies what goes INSIDE a vault
 * file. ui and server's llm folder are shared capabilities rather than features —
 * everything may depend on them, and nothing ships without them.
 */
const FEATURE_PKG_DIRS = readdirSync(FEATURES, { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(join(FEATURES, e.name, "markbase.json")))
  .map((e) => e.name)
  .sort();

/**
 * Node-only packages, by name — which is now also their directory. Each is
 * named for where it runs: server on the web server, local on the user's
 * machine.
 */
const NODE_PKGS = ["server", "local"];

/** Every .ts/.tsx file under one package's src. */
function sourceFiles(dir: string, acc: string[] = []): string[] {
  if (!existsSync(dir)) return acc;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, acc);
    else if (/\.tsx?$/.test(p)) acc.push(p);
  }
  return acc;
}

/**
 * Direct feature-to-feature imports, as "a → b".
 *
 * Direct rather than transitive on purpose: the question this answers is "can a
 * release drop this package", and that is decided by who imports it, not by what
 * it reaches. A feature importing the kernel is fine and expected.
 */
function crossFeatureEdges(): string[] {
  const found: string[] = [];
  for (const dir of FEATURE_PKG_DIRS) {
    const declared = manifestOf(dir).requires ?? [];
    for (const f of sourceFiles(join(FEATURES, dir, "src"))) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/from\s+"@markbase\/([a-z-]+)/g)) {
        if (m[1] !== dir && FEATURE_PKG_DIRS.includes(m[1]) && !declared.includes(m[1])) {
          found.push(`${dir} → ${m[1]}`);
        }
      }
    }
  }
  return [...new Set(found)].sort();
}

/** A feature's manifest, parsed but not validated — the registry does that. */
function manifestOf(dir: string): { requires?: string[] } {
  return JSON.parse(readFileSync(join(FEATURES, dir, "markbase.json"), "utf8"));
}

/**
 * The feature-to-feature edges a manifest declares with `requires`, as
 * "a → b". The only imports `crossFeatureEdges` lets through, so they are
 * pinned here: a new one is a release decision, not a convenience.
 */
function declaredFeatureEdges(): string[] {
  return FEATURE_PKG_DIRS.flatMap((dir) =>
    (manifestOf(dir).requires ?? []).map((req) => `${dir} → ${req}`)
  ).sort();
}

/** Client components that reach a node-only package, as "file → package". */
function clientFilesImportingNodePackages(): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".next") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      if (!/\.tsx?$/.test(p)) continue;
      const text = readFileSync(p, "utf8");
      // The directive must be the first statement, so only the head matters.
      if (!/^\s*["']use client["']/.test(text)) continue;
      for (const m of text.matchAll(/from\s+"@markbase\/([a-z-]+)/g)) {
        if (NODE_PKGS.includes(m[1])) {
          found.push(`${p.slice(REPO.length + 1)} → @markbase/${m[1]}`);
        }
      }
    }
  };
  walk(join(REPO, "apps/web/src"));
  return [...new Set(found)].sort();
}

/**
 * Packages that import `next/*`, as "file → specifier".
 *
 * A package that imports `next/*` can only ever be rendered by a Next app, so
 * it cannot be reused by the Electron shell or anything else. This is the one
 * rule that decides whether a second shell is a new entry point or a rewrite.
 *
 * The packages are clean today. This pins it before the features move in from
 * `apps/web`, because a leak that arrives with a move is cheap to reject and
 * expensive to find six packages later.
 *
 * Narrow on purpose: `next/*` only. Touching a database, being a server module,
 * or rendering React are all fine — assuming a Next *runtime* is not.
 */
function packagesImportingNext(): string[] {
  const found: string[] = [];
  for (const dir of Object.values(PKG_DIR)) {
    for (const f of sourceFiles(join(dir, "src"))) {
      for (const m of readFileSync(f, "utf8").matchAll(
        /from\s+"(next(?:\/[a-z/-]+)?)"/g
      )) {
        found.push(`${f.slice(PKGS.length + 1)} → ${m[1]}`);
      }
    }
  }
  return [...new Set(found)].sort();
}

describe("package boundary", () => {
  it("shared reaches no node builtins, even through another package", () => {
    expect(nodeDependents(join(SHARED, "src/index.ts"))).toEqual([]);
  });

  // The cycle this split exists to break: docs imports shared, so shared
  // must not import docs back. Nor may the isomorphic half
  // reach the node half — that is the whole point of separating them.
  it("shared depends on no other workspace package", () => {
    expect(packagesReached(join(SHARED, "src/index.ts"))).toEqual([]);
  });

  // The barrel is one entry of many: most of shared is imported by subpath
  // (@markbase/shared/api-client), so the layering rule is checked on every
  // file. Nothing in packages/shared may import packages/platform or
  // packages/features.
  it("no file in shared imports a platform or feature package", () => {
    const found: string[] = [];
    for (const f of sourceFiles(join(SHARED, "src"))) {
      for (const m of readFileSync(f, "utf8").matchAll(/from\s+"(@markbase\/[a-z-]+)/g)) {
        if (m[1] !== "@markbase/shared") found.push(`${f.slice(PKGS.length + 1)} → ${m[1]}`);
      }
    }
    expect(found).toEqual([]);
  });

  // The document engine (src/docs) is imported by the browser editor, so it
  // carries the same obligation. It is not re-exported from the barrel, so the
  // two tests above never walk it: every file in the folder is an entry here,
  // because most are imported by subpath (@markbase/shared/docs/crdt-api).
  const DOC_ENGINE = sourceFiles(join(SHARED, "src/docs"));

  it("the document engine reaches no node builtins", () => {
    expect(DOC_ENGINE.length).toBeGreaterThan(30);
    expect([...new Set(DOC_ENGINE.flatMap(nodeDependents))]).toEqual([]);
  });

  // It used to be the docs feature's logic/ layer, which made the vault (platform)
  // import a feature. Inside shared it may reach nothing outside shared.
  it("the document engine depends on no other workspace package", () => {
    expect([...new Set(DOC_ENGINE.flatMap(packagesReached))]).toEqual([]);
  });

  /**
   * Platform is split by where code runs, and the three places only meet over
   * HTTP: ui (where there is a screen), server (the web server) and local (the
   * user's machine) may each import shared and nothing in platform.
   *
   * There are no exceptions. The last one was @markbase/node (repo-state,
   * repos, vercel-preview), which the runner and three project routes on the
   * web server both ran; the routes ask the worker now, so those files are
   * local's.
   */
  it("ui, server and local import no other platform package", () => {
    const platformDirs = readdirSync(PLATFORM, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
    const found: string[] = [];
    for (const pkg of ["ui", "server", "local"]) {
      for (const f of sourceFiles(join(PLATFORM, pkg, "src"))) {
        for (const m of readFileSync(f, "utf8").matchAll(/from\s+"@markbase\/([a-z-]+)/g)) {
          if (m[1] !== pkg && platformDirs.includes(m[1])) {
            found.push(`${pkg} → ${m[1]}`);
          }
        }
      }
    }
    expect([...new Set(found)].sort()).toEqual([]);
  });

  // local runs on the user's machine. A feature's code runs in a browser or on
  // the web server, so a feature importing local would be the web server
  // reaching for a disk it does not have. What a feature needs from the
  // machine it asks the worker for, over HTTP (see worker-refresh.ts).
  it("no feature imports @markbase/local", () => {
    const found: string[] = [];
    for (const dir of FEATURE_PKG_DIRS) {
      for (const f of sourceFiles(join(FEATURES, dir, "src"))) {
        if (/from\s+"@markbase\/local/.test(readFileSync(f, "utf8"))) found.push(f.slice(PKGS.length + 1));
      }
    }
    expect(found).toEqual([]);
  });

  // The rule the layout exists for: platform never imports a feature.
  it("no platform package imports a feature", () => {
    const found: string[] = [];
    for (const pkg of readdirSync(PLATFORM, { withFileTypes: true })) {
      if (!pkg.isDirectory()) continue;
      for (const f of sourceFiles(join(PLATFORM, pkg.name, "src"))) {
        for (const m of readFileSync(f, "utf8").matchAll(/from\s+"@markbase\/([a-z-]+)/g)) {
          if (FEATURE_PKG_DIRS.includes(m[1])) found.push(`${f.slice(PKGS.length + 1)} → @markbase/${m[1]}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  // The node packages are allowed — expected — to reach builtins. These assert
  // the entries are real and wired, not that they are pure.
  it.each(NODE_PKGS)("packages/platform/%s exists and does touch node", (dir) => {
    const entry = join(PLATFORM, dir, "src/index.ts");
    expect(existsSync(entry)).toBe(true);
    expect(importGraph(entry).length).toBeGreaterThan(1);
  });

  // The package graph above keeps shared clean, but nothing in it stops a
  // browser component importing @markbase/local directly — which is how chokidar
  // and node:fs reach a client bundle. The plan asks for a lint rule; this is a
  // test instead, because ESLint conditions on paths and `"use client"` is a
  // string inside the file.
  it('no "use client" file imports a node-only package', () => {
    expect(clientFilesImportingNodePackages()).toEqual([]);
  });

  /**
   * Phase 1a: a feature a release may leave out must not be imported by another
   * feature. No plugin system rescues a feature that other features import.
   *
   * This was pinned at ["attention → email"] while that edge existed. The
   * unsubscribe slot removed it, so the set is empty and stays empty: every
   * feature package now builds with every other one deleted.
   */
  it("no feature imports another feature it has not declared", () => {
    expect(crossFeatureEdges()).toEqual([]);
  });

  /**
   * The one declared edge. attention's page is the boards beside the inbox,
   * and its sweep, clear and search reach Gmail through email's server layer;
   * when those left apps/web for the package, the composition went with them
   * and the manifest says so. `enabledFeatures` refuses a build that names
   * attention without email, so the edge never surprises a release.
   */
  it("declared requirements are exactly the ones a release has decided on", () => {
    expect(declaredFeatureEdges()).toEqual(["attention → email"]);
  });

  /**
   * Why chatJson moved here: a shared capability inside a feature package makes
   * that feature un-droppable. llm must stay a leaf, or every feature that wants
   * a model inherits whatever it grows. It is a folder of @markbase/server now
   * rather than a package, so this also checks it imports nothing else in there.
   */
  it("llm depends on nothing", () => {
    const reached = importGraph(join(PLATFORM, "server/src/llm/index.ts"));
    expect(reached.filter((f) => !f.startsWith(join(PLATFORM, "server/src/llm/")))).toEqual([]);
  });
});

/**
 * Files under packages/ that read the desktop bridge off the window.
 *
 * The Electron shell exposes `window.markbase` to its pages. A feature that
 * reads it is pinned to one shell's global — and to the shape of that global,
 * which the preload now cuts per window. What a feature needs from its host it
 * asks for as a port (see @markbase/docs/ui/ports) and the shell hands in.
 */
function packagesReadingDesktopBridge(): string[] {
  const found: string[] = [];
  for (const dir of Object.values(PKG_DIR)) {
    for (const f of sourceFiles(join(dir, "src"))) {
      if (!/\bwindow\.markbase\b/.test(readFileSync(f, "utf8"))) continue;
      found.push(f.slice(REPO.length + 1));
    }
  }
  return found.sort();
}

/**
 * Files that work out for themselves whether they run in the desktop app.
 *
 * There is one answer, in @markbase/shared/host: `isDesktopApp()` for a page
 * the app renders itself, `isDesktopUserAgent(ua)` for a web page or request
 * inside its window. A local check drifts from it — the one that matched
 * "Electron/" took every Electron app, our own window showing a web page
 * included, for the desktop app. Looked for in every package and app source.
 */
const DESKTOP_SNIFF = /Electron\\?\/|userAgent\s*\)?\s*\.\s*(includes|indexOf|match|test)\b|\.test\(\s*navigator\.userAgent/;
const DESKTOP_CHECK_HOME = "packages/shared/src/host.ts";

function filesSniffingDesktop(): string[] {
  const roots = [...Object.values(PKG_DIR).map((d) => join(d, "src")), join(REPO, "apps")];
  const found: string[] = [];
  for (const root of roots) {
    for (const f of sourceFiles(root)) {
      const rel = f.slice(REPO.length + 1);
      if (rel === DESKTOP_CHECK_HOME || rel.includes("/test/") || rel.includes("/.next/")) continue;
      // Comments may name the thing; code may not do it.
      const code = readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join("\n");
      if (DESKTOP_SNIFF.test(code)) found.push(rel);
    }
  }
  return [...new Set(found)].sort();
}

describe("shell independence", () => {
  it("no package imports next/*", () => {
    expect(packagesImportingNext()).toEqual([]);
  });

  it("no package reads window.markbase", () => {
    expect(packagesReadingDesktopBridge()).toEqual([]);
  });

  it("only @markbase/shared/host decides whether this is the desktop app", () => {
    expect(filesSniffingDesktop()).toEqual([]);
  });
});

/**
 * Routes that mint credentials, and must therefore stay session-only.
 *
 * Every other route resolves its caller through the shared path, which accepts
 * a scoped API key as well as a browser session. These may not: a `write` key
 * issued for one purpose could otherwise mint a second key with any scopes it
 * liked, turning a narrow credential into a general one. Signing in is the only
 * way to create a key.
 */
const SESSION_ONLY = ["apps/web/src/app/api/admin/api-keys"];

function sessionOnlyRoutesUsingSharedAuth(): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      if (e.name !== "route.ts") continue;
      if (/\bauthenticateAgent\b/.test(readFileSync(p, "utf8"))) {
        found.push(p.slice(REPO.length + 1));
      }
    }
  };
  for (const d of SESSION_ONLY) walk(join(REPO, d));
  return found.sort();
}

describe("credential minting", () => {
  // Not a style rule. Unifying this one alongside the other 61 would let a
  // leaked key escalate itself, and the change would look like tidying up.
  it("the api-keys routes accept a session and nothing else", () => {
    expect(sessionOnlyRoutesUsingSharedAuth()).toEqual([]);
  });

  // …and the guard above is only meaningful while those routes exist.
  it("the api-keys routes are still there to guard", () => {
    expect(existsSync(join(REPO, SESSION_ONLY[0], "route.ts"))).toBe(true);
  });
});

/**
 * Feature packages that spell out a shell's URLs, as "file:line".
 *
 * The navigation port took the framework out of these packages; this is the
 * other half. A component that builds "/dashboard/documents/<id>" still knows
 * the shell's URL scheme, so a desktop shell routing on different paths would
 * be silently wrong — the code compiles, renders, and navigates to nothing.
 *
 * Comments are exempt: describing where something is mounted is not a
 * dependency on it.
 */
function featuresSpellingOutUrls(): string[] {
  const found: string[] = [];
  for (const dir of FEATURE_PKG_DIRS) {
    for (const f of sourceFiles(join(FEATURES, dir, "src"))) {
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "");
          if (/["'`]\/dashboard\b/.test(code)) {
            found.push(`${f.slice(PKGS.length + 1)}:${i + 1}`);
          }
        });
    }
  }
  return found.sort();
}

describe("route ownership", () => {
  // The shell owns its URLs. A feature says "take me to this document" and is
  // handed back whatever that means here — see @markbase/docs/ui's DocsRouting.
  it("no feature package spells out a shell URL", () => {
    expect(featuresSpellingOutUrls()).toEqual([]);
  });

  // A document's address is built in one place (document-url.ts). The link an
  // agent is given and the page the shells route to are then the same.
  it("nothing builds a document's path by hand", () => {
    const APPS = join(REPO, "apps");
    const byHand = [join(APPS, "web/src"), join(APPS, "app/src"), join(APPS, "markbase/src"), join(PKGS, "shared/src"), join(PKGS, "platform/server/src")]
      .flatMap((d) => sourceFiles(d))
      .filter((f) => /\/dashboard\/documents\/\$\{/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(REPO.length + 1));
    expect(byHand).toEqual([]);
  });
});

describe("the three folders", () => {
  // packages/shared is one package, not a folder of packages: its
  // package.json and src/ sit directly inside it.
  it("shared is a single package with no manifest", () => {
    const pkg = JSON.parse(readFileSync(join(SHARED, "package.json"), "utf8"));
    expect(pkg.name).toBe("@markbase/shared");
    expect(existsSync(join(SHARED, "src/index.ts"))).toBe(true);
    expect(existsSync(join(SHARED, "markbase.json"))).toBe(false);
  });

  /**
   * The reorg's own invariant. `packages/shared` and `packages/platform/*` ship in
   * every release; `packages/features/*` is what a release may leave out. Anything under
   * features/ without a manifest is invisible to the build composer — it would
   * never reach `transpilePackages`, and the failure looks like a missing module
   * at build time rather than a missing manifest.
   */
  it("every package under features/ declares a manifest", () => {
    const dirs = readdirSync(FEATURES, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    expect(dirs).toEqual(FEATURE_PKG_DIRS);
  });

  it("no package under platform/ declares one", () => {
    const withManifest = readdirSync(PLATFORM, { withFileTypes: true })
      .filter(
        (e) => e.isDirectory() && existsSync(join(PLATFORM, e.name, "markbase.json"))
      )
      .map((e) => e.name);
    expect(withManifest).toEqual([]);
  });

  /**
   * Three directories used to disagree with the package they published
   * (agent-chat/@markbase/agent, server/@markbase/node, features/…). Every
   * lookup that crossed that gap needed a hand-written fixup, and each one was
   * a place to forget. The reorg closed it; this keeps it closed.
   */
  it("every directory is named after the package it publishes", () => {
    const mismatched = Object.entries(PKG_DIR)
      .filter(([name, dir]) => dir.split("/").pop() !== name.split("/").pop())
      .map(([name, dir]) => `${dir.slice(PKGS.length + 1)} publishes ${name}`);
    expect(mismatched).toEqual([]);
  });
});

describe("feature manifests", () => {
  // R4 makes a feature "a package with a markbase.json". This asserts the
  // definition has teeth: the set the boundary test guards is the same set the
  // build composes from, so a feature can never be droppable by one and not the
  // other.
  it("the known features are there, and no kernel package is", () => {
    expect(FEATURE_PKG_DIRS).toContain("docs");
    expect(FEATURE_PKG_DIRS).toContain("attention");
    for (const kernel of [
      "shared", "ui", "server", "local", "registry",
      // Demoted from features deliberately: every release ships them.
      // agent is the agent rail.
      "agent",
    ]) {
      expect(FEATURE_PKG_DIRS).not.toContain(kernel);
    }
  });

  it("each manifest's pkg matches its package.json name", () => {
    for (const dir of FEATURE_PKG_DIRS) {
      const manifest = JSON.parse(
        readFileSync(join(FEATURES, dir, "markbase.json"), "utf8")
      );
      const pkg = JSON.parse(
        readFileSync(join(FEATURES, dir, "package.json"), "utf8")
      );
      expect(manifest.pkg).toBe(pkg.name);
    }
  });
});

/**
 * Files that read a database error for a missing table or column themselves.
 *
 * There is one answer, in @markbase/shared/schema-behind: `schemaGap(error)`
 * says what the database lacks, and `schemaBehindLogLine(error)` is the line the
 * operator reads for it. A local check drifts from it: the one in skill-files matched
 * two codes and one table's name, and would have let a missing column through
 * as an ordinary 500. Looked for in every package and app source, by the codes
 * Postgres and PostgREST give these errors.
 */
const SCHEMA_CODES = /["'](?:42P01|42703|23502|PGRST204|PGRST205)["']/;
const SCHEMA_GAP_HOME = "packages/shared/src/schema-behind.ts";

function filesReadingSchemaCodes(): string[] {
  const roots = [...Object.values(PKG_DIR).map((d) => join(d, "src")), join(REPO, "apps")];
  const found: string[] = [];
  for (const root of roots) {
    for (const f of sourceFiles(root)) {
      const rel = f.slice(REPO.length + 1);
      if (rel === SCHEMA_GAP_HOME || rel.includes("/test/") || rel.includes("/.next/")) continue;
      // Comments may name a code; code may not match on it.
      const code = readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join("\n");
      if (SCHEMA_CODES.test(code)) found.push(rel);
    }
  }
  return [...new Set(found)].sort();
}

describe("one answer to a database behind the build", () => {
  it("only @markbase/shared/schema-behind reads the codes for a missing table or column", () => {
    expect(filesReadingSchemaCodes()).toEqual([]);
  });

  it("and it is still there to read them", () => {
    expect(SCHEMA_CODES.test(readFileSync(join(REPO, SCHEMA_GAP_HOME), "utf8"))).toBe(true);
  });
});

/**
 * Handlers and routes that answer a 5xx with an error's own text, as
 * "packages/…/file.ts".
 *
 * There is one answer to an error a handler did not plan for, in
 * @markbase/shared/failure: `answerFailure` gives the caller the shared
 * sentence and a code, and the log the detail. A `{ error: message }` with a
 * 5xx status hands the caller a Postgres column, a Gmail account's id or a
 * stack frame instead, as the connector did on 2026-11-30. Looked for in every
 * package and app source: an `error:` whose value is not a string literal,
 * answered with a 5xx, the `cond ? 404 : 500` form included. A 4xx in the
 * handler's own words is the handler's to choose and is not looked for.
 */
const ERROR_TEXT_5XX = /\{\s*error:\s*(?![\s"'`])[^}]*\}\s*,\s*(?:\{\s*status:\s*)?(?:5\d\d\b|[^;{}]*?\?\s*\d{3}\s*:\s*5\d\d)/;
const FAILURE_HOME = "packages/shared/src/failure.ts";

function filesAnsweringWithErrorText(): string[] {
  const roots = [...Object.values(PKG_DIR).map((d) => join(d, "src")), join(REPO, "apps")];
  const found: string[] = [];
  for (const root of roots) {
    for (const f of sourceFiles(root)) {
      const rel = f.slice(REPO.length + 1);
      if (rel === FAILURE_HOME || rel.includes("/test/") || rel.includes("/.next/")) continue;
      const code = readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join("\n");
      if (ERROR_TEXT_5XX.test(code)) found.push(rel);
    }
  }
  return [...new Set(found)].sort();
}

describe("one answer to a failure", () => {
  it("no handler or route answers a 5xx with an error's own words", () => {
    expect(filesAnsweringWithErrorText()).toEqual([]);
  });

  it("and the pattern still catches what it is for", () => {
    expect(ERROR_TEXT_5XX.test('json({ error: message }, 500)')).toBe(true);
    expect(ERROR_TEXT_5XX.test('Response.json({ error: msg }, { status: 502 })')).toBe(true);
    expect(ERROR_TEXT_5XX.test('json({ error: message }, /not found/i.test(message) ? 404 : 500)')).toBe(true);
    expect(ERROR_TEXT_5XX.test('Response.json({ error: conflict ? "taken" : message }, { status: conflict ? 409 : 500 })')).toBe(true);
    expect(ERROR_TEXT_5XX.test('json({ error: "Could not save." }, 500)')).toBe(false);
    expect(ERROR_TEXT_5XX.test('json({ error: auth.error }, auth.status)')).toBe(false);
    expect(ERROR_TEXT_5XX.test('json({ error: message }, 422)')).toBe(false);
  });
});

/**
 * Helpers with one home (AGENTS.md's table): a copy in another package drifts,
 * and the bug it causes shows up somewhere else.
 *
 * Checked in every package that can import the home (it depends on
 * @markbase/shared, or is shared), and in the apps. A package that cannot
 * import shared keeps its own, which is the price of its independence, not a
 * copy.
 */
const ONE_DEFINITION: { what: string; home: string; copy: RegExp }[] = [
  {
    // ProseMirror's own toJSON hands out attrs with no prototype, which React
    // refuses to pass from a server page: every guest link answered 500.
    what: "the empty document as plain JSON",
    home: "packages/shared/src/docs/markdown.ts",
    copy: /\bemptyDoc\(\)\.toJSON\(\)/,
  },
  {
    what: "sending a file into a vault",
    home: "packages/shared/src/docs/asset-upload.ts",
    copy: /["'`/]api\/v1\/assets(\/uploads[^"'`]*)?["'`],\s*(\{|postJson)/,
  },
  {
    what: "the JSON record guard",
    home: "packages/shared/src/json.ts",
    copy: /\bfunction\s+(isRecord|isObject|isJsonObject|isPlainObject|asRecord)\s*\(|\bconst\s+(isRecord|isObject)\s*=\s*\(/,
  },
  {
    what: "the constant-time secret compare",
    home: "packages/platform/server/src/secrets.ts",
    copy: /\btimingSafeEqual\b/,
  },
  {
    what: "splitting a text into lines",
    home: "packages/shared/src/docs/markdown.ts",
    copy: /\bfunction\s+linesOf\s*\(/,
  },
  {
    what: "the tools a vault takes webhooks from",
    home: "packages/shared/src/docs/doc-events.ts",
    copy: /\bconst\s+WEBHOOK_SOURCES\s*=|\bfunction\s+isWebhookSource\s*\(/,
  },
  {
    what: "the copy button",
    home: "packages/platform/ui/src/copy-button.tsx",
    copy: /\bfunction\s+CopyButton\s*\(/,
  },
  {
    what: "the one call to the clipboard",
    home: "packages/platform/ui/src/clipboard.ts",
    copy: /\bclipboard\.writeText\s*\(/,
  },
  {
    what: "the one reader of the feature flags table",
    home: "packages/platform/server/src/flags.ts",
    copy: /["'`]feature_flags["'`]/,
  },
  {
    what: "the one request for the caller's flags",
    home: "packages/platform/ui/src/flags.ts",
    copy: /["'`]\/api\/v1\/me\/flags["'`]/,
  },
  {
    what: "the one reader and writer of the partner sign-ups table",
    home: "packages/platform/server/src/partners.ts",
    copy: /["'`]partner_signups["'`]/,
  },
  {
    what: "the one request for the account's partner",
    home: "packages/platform/ui/src/partner.ts",
    copy: /["'`]\/api\/v1\/me\/partner["'`]/,
  },
  {
    what: "the one request for the account's connected agents",
    home: "packages/platform/ui/src/agents.ts",
    copy: /["'`]\/api\/v1\/me\/agents["'`]/,
  },
  {
    // Every surface that shows a document's images asks this route, through
    // `docAssetsPath` / `docAssetHref` / `linkDocImages`. Each surface used to
    // build its own way to the files, and each was wrong for somebody.
    what: "the one route to a document's images",
    home: "packages/shared/src/docs/media.ts",
    copy: /\/api\/v1\/assets\?doc=/,
  },
  {
    // Whether a target plays as a video, decided by its extension. The editor,
    // a published page and the daemon (which files it syncs) all ask
    // `isVideoTarget`, so a format one of them plays is one all of them carry.
    what: "the one list of video formats",
    home: "packages/shared/src/docs/media.ts",
    copy: /\b(?:mp4|webm|mov)\s*\|\s*(?:mp4|webm|mov)\b/,
  },
  {
    // How a document's video is drawn: `videoPlayerAttrs`, read by the editor's
    // player and a published page's, so neither drifts from the other.
    what: "the one definition of a document's video player",
    home: "packages/shared/src/docs/media.ts",
    copy: /["'`]doc-video["'`]|\bplaysinline\b/,
  },
  {
    // A signed URL is what a reader's access becomes; minting one anywhere else
    // is deciding that access somewhere else.
    what: "the one signer of a vault file's URL",
    home: "packages/features/docs/src/server/assets.ts",
    copy: /\.createSignedUrl\s*\(/,
  },
  {
    what: "which documents are the dream's and what it may write",
    home: "packages/features/docs/src/server/dream-files.ts",
    copy: /["'](?:is_dream|dream_page_id)["']|\.is_dream\b/,
  },
  {
    what: "which folder the dream does not read",
    home: "packages/shared/src/docs/knowledge.ts",
    copy: /["'`](?:Knowledge|Private)(?:\/[^"'`]*)?["'`]|\bdream_excluded\b/,
  },
  {
    what: "the one caller of Markdream",
    home: "packages/features/docs/src/server/markdream.ts",
    copy: /\bMARKDREAM_(?:URL|API_KEY)\b/,
  },
  {
    what: "what became of each place two documents disagree",
    home: "packages/features/docs/src/server/conflicts.ts",
    copy: /["'`]dream_findings["'`]/,
  },
  {
    what: "a vault's dream, and what it has read",
    home: "packages/features/docs/src/server/dream.ts",
    copy: /from\(\s*["'](?:dreams|dream_texts)["']|["']finish_dream["']/,
  },
  {
    what: "who has dreams",
    home: "packages/features/docs/src/server/dream-runs.ts",
    copy: /(?:includes|useFlag)\(\s*["']dreams["']/,
  },
  {
    what: "the runs a vault's dream has had",
    home: "packages/features/docs/src/server/dream-runs.ts",
    copy: /["'`]dream_runs["'`]/,
  },
  {
    what: "what an account has used of Markbase's own agent",
    home: "packages/features/docs/src/server/hosted-agent.ts",
    copy: /["'`](?:hosted_requests|hosted_chats|hosted_standing|take_hosted_request)["'`]/,
  },
  {
    what: "what changed in a vault since its last dream",
    home: "packages/features/docs/src/server/dream-changes.ts",
    copy: /["'`](?:dream_changes|take_dream_changes|done_dream_changes)["'`]/,
  },
  {
    what: "a search of a vault that ranks",
    home: "packages/features/docs/src/server/search-vault.ts",
    copy: /["'`]search_vault["'`]/,
  },
  {
    what: "sending an email",
    home: "packages/platform/server/src/mail.ts",
    copy: /api\.sendgrid\.com|SENDGRID_API_KEY|\bMAIL_FROM\b/,
  },
  {
    what: "whether an address is a temporary one",
    home: "packages/platform/server/src/signup-domains.ts",
    copy: /["'`]refuse_disposable_signup["'`]/,
  },
];

function dependsOnShared(dir: string): boolean {
  if (dir === SHARED) return true;
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  return "@markbase/shared" in (pkg.dependencies ?? {});
}

function copiesOf(rule: { home: string; copy: RegExp }): string[] {
  const roots = [...Object.values(PKG_DIR).filter(dependsOnShared).map((d) => join(d, "src")), join(REPO, "apps")];
  const found: string[] = [];
  for (const root of roots) {
    for (const f of sourceFiles(root)) {
      const rel = f.slice(REPO.length + 1);
      if (rel === rule.home || rel.includes("/test/") || rel.includes("/.next/") || rel.includes("/node_modules/")) continue;
      const code = readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join("\n");
      if (rule.copy.test(code)) found.push(rel);
    }
  }
  return [...new Set(found)].sort();
}

describe("feature flags", () => {
  // A sidebar entry names its flag as a string, because a manifest is JSON.
  // A name the code does not know would hide the entry from everyone, forever.
  it("every flag a manifest names is one @markbase/shared/flags knows", () => {
    const named = FEATURE_PKG_DIRS.flatMap((dir) => {
      const m = JSON.parse(readFileSync(join(FEATURES, dir, "markbase.json"), "utf8")) as { sidebar?: { flag?: string }[] };
      return (m.sidebar ?? []).flatMap((e) => (e.flag === undefined ? [] : [e.flag]));
    });
    expect(named.filter((n) => !isFlagName(n))).toEqual([]);
  });
});

describe("one definition for every shared helper", () => {
  for (const rule of ONE_DEFINITION) {
    it(`only ${rule.home} defines ${rule.what}`, () => {
      expect(copiesOf(rule)).toEqual([]);
    });
  }
});

/**
 * The brand's lime is the theme's --primary (packages/platform/ui/src/theme.css):
 * `bg-primary`, `text-primary-foreground` on it, or `Button variant="accent"`.
 * A hex copy in component code drifts from the token, and in dark mode its
 * text was the light foreground on a light lime.
 *
 * What is not a Tailwind class in a component may still write it: the
 * Electron app's own pages and icon (apps/app), the published-page template
 * and our emails (their HTML has no theme), the script that draws the social image, and a
 * board's stored default colour (data).
 */
const LIME_ALLOWED = [
  "apps/app/",
  "apps/web/scripts/og-image.ts",
  "apps/web/src/app/boss/image/route.tsx", // Draws pictures, which have no theme.
  "packages/shared/src/docs/apps/page.ts",
  "packages/features/attention/src/server/attention.ts",
  "packages/features/attention/src/ui/attention-view.tsx",
  "packages/platform/server/src/brand-mail.ts",
];

describe("the brand's lime has one definition", () => {
  it("no component code writes #e5ff6e; it uses the theme's --primary", () => {
    const found: string[] = [];
    for (const root of [join(REPO, "packages"), join(REPO, "apps")]) {
      for (const f of sourceFiles(root)) {
        const rel = f.slice(REPO.length + 1);
        if (rel.includes("/test/") || rel.includes("/.next/") || rel.includes("/node_modules/") || rel.includes("/generated/")) continue;
        if (LIME_ALLOWED.some((a) => rel.startsWith(a))) continue;
        if (/#e5ff6e/i.test(readFileSync(f, "utf8"))) found.push(rel);
      }
    }
    expect(found.sort()).toEqual([]);
  });
});

/**
 * The app's greys are the theme's (packages/platform/ui/src/theme.css):
 * `bg-muted`, `bg-sidebar`, `border`, `text-muted-foreground`. A Tailwind grey
 * in one screen keeps its old colour when the theme's changes. The public
 * website's own pages (landing, blog, docs) have their own palette, and
 * download-button.tsx, the black button, is theirs.
 */
const APP_UI = ["packages/", "apps/app/", "apps/web/src/app/dashboard/", "apps/web/src/components/app-sidebar.tsx"];
const GREY_CLASS = /\b(?:bg|text|border|ring|divide|fill|stroke|from|via|to|outline|decoration|shadow)-(?:zinc|gray|slate|neutral|stone)-\d{2,3}\b/;

describe("the app's greys have one definition", () => {
  it("no app screen writes a Tailwind grey; it uses the theme's", () => {
    const found: string[] = [];
    for (const root of [join(REPO, "packages"), join(REPO, "apps")]) {
      for (const f of sourceFiles(root)) {
        const rel = f.slice(REPO.length + 1);
        if (/\/(?:test|\.next|node_modules|generated|dist)\//.test(rel)) continue;
        if (!APP_UI.some((a) => rel.startsWith(a)) || rel === "packages/platform/ui/src/download-button.tsx") continue;
        if (GREY_CLASS.test(readFileSync(f, "utf8"))) found.push(rel);
      }
    }
    expect(found.sort()).toEqual([]);
  });

  it("the Mac app's organize toast, which loads no stylesheet, repeats the theme's", () => {
    const theme = readFileSync(join(REPO, "packages/platform/ui/src/theme.css"), "utf8");
    const toast = readFileSync(join(REPO, "apps/app/src/organize.html"), "utf8");
    const first = (css: string, name: string) => css.match(new RegExp(`\\s--${name}: ([^;]+);`))?.[1];
    expect(first(toast, "text-dim")).toBe(first(theme, "muted-foreground"));
    expect(first(toast, "border")).toBe(first(theme, "border"));
    expect(first(toast, "hover")).toBe(first(theme, "muted"));
  });
});

/**
 * The web and the desktop app draw the same screens, so they load one font
 * file. The desktop named the computer's own font until 2026-12-28, and the
 * same text looked heavier there.
 */
describe("the app's font has one definition", () => {
  const read = (path: string) => readFileSync(join(REPO, path), "utf8");
  const FILE = "packages/platform/ui/src/fonts/dm-sans-latin-wght.woff2";

  it("the web and every desktop window load the file in @markbase/ui", () => {
    expect(existsSync(join(REPO, FILE))).toBe(true);
    expect(read("apps/web/src/app/layout.tsx")).toContain(FILE);
    expect(read("apps/app/src/brand-font.ts")).toContain(FILE);
    for (const css of ["dashboard/dashboard.css", "viewer/viewer.css"]) {
      expect(read(`apps/app/src/renderer/${css}`)).toContain('@import "@markbase/ui/font.css"');
      expect(read(`apps/app/src/renderer/${css}`)).not.toContain("--font-sans:");
    }
    expect(read("apps/app/src/organize.html")).toContain("/* BRAND_FONT_FACE */");
  });
});

/**
 * Files that report to Google Analytics past the shared helpers, as
 * "packages/…/file.ts".
 *
 * There is one way to each: a sign-up or an agent connected goes from the
 * server, through @markbase/server/analytics/ga (Measurement Protocol, tied to
 * the browser's GA visitor); the property id is `GA_MEASUREMENT_ID` in
 * @markbase/shared/analytics/ga. Reported from the page, GA heard about 17 of
 * 27 sign-ups in the fortnight to 2026-12-24. Looked for in every package and
 * app source: the Measurement Protocol address, or the property id spelled out.
 */
const GA_BY_HAND = /google-analytics\.com\/mp\/collect|["'`]G-0BYMHHF3LY["'`]/;
const GA_HOMES = ["packages/platform/server/src/analytics/ga.ts", "packages/shared/src/analytics/ga.ts"];

function filesReportingToGaByHand(): string[] {
  const roots = [...Object.values(PKG_DIR).map((d) => join(d, "src")), join(REPO, "apps")];
  const found: string[] = [];
  for (const root of roots) {
    for (const f of sourceFiles(root)) {
      const rel = f.slice(REPO.length + 1);
      if (GA_HOMES.includes(rel) || rel.includes("/test/") || rel.includes("/.next/")) continue;
      const code = readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join("\n");
      if (GA_BY_HAND.test(code)) found.push(rel);
    }
  }
  return [...new Set(found)].sort();
}

describe("one way to Google Analytics", () => {
  it("only the GA modules post to the Measurement Protocol or spell out the property", () => {
    expect(filesReportingToGaByHand()).toEqual([]);
  });

  it("and they are still there to do it", () => {
    expect(GA_HOMES.map((f) => GA_BY_HAND.test(readFileSync(join(REPO, f), "utf8")))).toEqual([true, true]);
  });
});

/** What agents send each other is read through Marknet: its table in one file, its mark and its tools by their names there. */
const MARKNET_BY_HAND = /["'`]agent_tasks["'`]|\[Marknet\]|mcp__marknet/;
const MARKNET_HOMES = ["packages/features/docs/src/server/marknet.ts", "packages/platform/marknet/src/prompts.ts"];

describe("one way to Marknet's tasks", () => {
  it("only their homes read the table or spell out the mark and the tools", () => {
    const roots = [...Object.values(PKG_DIR).map((d) => join(d, "src")), join(REPO, "packages/platform/marknet/src"), join(REPO, "apps/web/src"), join(REPO, "apps/app/src")];
    const found = roots.flatMap((root) => sourceFiles(root)).filter((f) => MARKNET_BY_HAND.test(readFileSync(f, "utf8")));
    expect([...new Set(found.map((f) => f.slice(REPO.length + 1)))].sort()).toEqual(MARKNET_HOMES);
  });
});

/** A scrollbar styled in a component. How a quiet one looks, and when it may be hidden, is `quiet-scrollbar` in the theme. */
const SCROLLBAR_BY_HAND = /\[scrollbar-(?:color|width):|scrollbar(?:Color|Width)\s*:/;

describe("the quiet scrollbar has one definition", () => {
  it("no component styles a scrollbar; it uses the theme's quiet-scrollbar", () => {
    const roots = [...Object.values(PKG_DIR).map((d) => join(d, "src")), join(REPO, "apps/web/src"), join(REPO, "apps/app/src")];
    const found = roots.flatMap((root) => sourceFiles(root)).filter((f) => SCROLLBAR_BY_HAND.test(readFileSync(f, "utf8")));
    expect(found.map((f) => f.slice(REPO.length + 1)).sort()).toEqual([]);
  });

  it("and the sidebar's list, its search results, the document and the panels beside it wear it", () => {
    expect(readFileSync(join(REPO, "packages/platform/ui/src/theme.css"), "utf8")).toContain("@utility quiet-scrollbar");
    for (const file of ["vault-tree.tsx", "doc-search.tsx", "doc-view.tsx", "doc-editor.tsx", "doc-timeline.tsx", "agent-chat-thread.tsx", "version-preview.tsx"]) {
      const source = readFileSync(join(FEATURES, "docs/src/ui", file), "utf8");
      expect(source, file).toContain("quiet-scrollbar");
      // A pane that fills its column and scrolls is one of these; none may go back to the system's bar.
      expect(source.match(/"(?:relative )?min-h-0[^"]*overflow-y-auto[^"]*"/g) ?? [], file).toEqual([]);
    }
  });
});

/** The editors for Word documents and decks, which are heavy, free, and have paid parts that we have no licence for. */
const FILE_EDITORS = /@(?:docx|pptx)-editor\.dev\//;
const FILE_EDITOR_HOMES = ["packages/features/docs/src/ui/slides-editor.tsx", "packages/features/docs/src/ui/word-editor.tsx"];

describe("the Word and PowerPoint editors", () => {
  it("are imported by their two homes only, and never their paid parts", () => {
    const roots = [...Object.values(PKG_DIR).map((d) => join(d, "src")), join(REPO, "apps/web/src"), join(REPO, "apps/app/src")];
    const found = roots.flatMap((root) => sourceFiles(root)).filter((f) => FILE_EDITORS.test(readFileSync(f, "utf8")));
    expect(found.map((f) => f.slice(REPO.length + 1)).sort()).toEqual(FILE_EDITOR_HOMES);
    for (const f of found) expect(readFileSync(f, "utf8")).not.toMatch(/from "@(?:docx|pptx)-editor\.dev\/pro/);
  });
});
