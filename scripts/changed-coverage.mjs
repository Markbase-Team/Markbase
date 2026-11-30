#!/usr/bin/env node
// Coverage of the lines a branch changed — the bar every PR has to meet: every
// changed statement run and every changed branch taken (both ways), by tests.
//
//   node scripts/changed-coverage.mjs <base-ref> [--commits <sha>,<sha>...] <coverage-final.json>...
//
// --commits narrows the changed lines to those `git blame` gives to these
// commits (or to no commit yet: uncommitted work). For checking a body of work
// whose base has since taken other people's changes: e.g. the commits of
// several merged PRs, after main moved on.
//
// Run each workspace's tests with coverage first, e.g.
//   (cd apps/app && npx vitest run --coverage --coverage.reporter=json)
// which writes apps/app/coverage/coverage-final.json, then pass every such file.
//
// The changed lines are `git diff <base-ref>` against the working tree (so
// uncommitted work counts). A changed source file that no report measured is
// listed too: code no test even loads is not covered. Test files, type-only
// files and non-code files are skipped. Exits 1 when anything changed is not
// covered.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import libCoverage from "istanbul-lib-coverage";

const args = process.argv.slice(2);
const commitsAt = args.indexOf("--commits");
const onlyCommits =
  commitsAt === -1 ? null : args.splice(commitsAt, 2)[1]?.split(",").map((c) => c.trim()).filter(Boolean) ?? [];
const [base, ...reports] = args;
if (!base || reports.length === 0 || (onlyCommits && onlyCommits.length === 0)) {
  console.error("usage: changed-coverage.mjs <base-ref> [--commits <sha>,...] <coverage-final.json>...");
  process.exit(2);
}

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
// Where this branch left the base, so work merged into the base since is not
// counted as this branch's.
const forkPoint = execFileSync("git", ["merge-base", base, "HEAD"], { cwd: root, encoding: "utf8" }).trim();

/** file (repo-relative) → set of added/changed line numbers in the working tree. */
function changedLines() {
  const diff = execFileSync("git", ["diff", "-U0", "--no-color", forkPoint, "--", "*.ts", "*.tsx", "*.mts"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const out = new Map();
  let file = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? null : line.slice(6);
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunk && file) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      const set = out.get(file) ?? new Set();
      for (let n = start; n < start + count; n++) set.add(n);
      out.set(file, set);
    }
  }
  // New files not added to git yet: every line is new.
  const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "--", "*.ts", "*.tsx", "*.mts"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
  for (const f of untracked) {
    const count = readFileSync(resolve(root, f), "utf8").split("\n").length;
    out.set(f, new Set(Array.from({ length: count }, (_, i) => i + 1)));
  }
  return out;
}

const isSource = (f) =>
  /\.(ts|tsx|mts)$/.test(f) && !/(^|\/)test\//.test(f) && !/\.(test|spec)\.tsx?$/.test(f) && !f.endsWith(".d.ts");

// One file can be in several reports (main.ts is in the unit report, unrun,
// and in the end-to-end one), each instrumented its own way, so they are not
// merged: a file is judged by the report that covers it best, and passes only
// if that one report alone covers every changed line.
const coverage = new Map();
for (const report of reports) {
  const map = libCoverage.createCoverageMap(JSON.parse(readFileSync(report, "utf8")));
  for (const f of map.files()) {
    const list = coverage.get(resolve(f)) ?? [];
    list.push(map.fileCoverageFor(f).toJSON());
    coverage.set(resolve(f), list);
  }
}

/** The working-tree lines of `file` that blame gives to one of `commits`, or to no commit yet. */
function linesFrom(file, commits) {
  const out = new Set();
  let porcelain;
  try {
    porcelain = execFileSync("git", ["blame", "--line-porcelain", "--", file], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    // Not in git yet: all of it is new.
    return null;
  }
  for (const line of porcelain.split("\n")) {
    const m = line.match(/^([0-9a-f]{40}) \d+ (\d+)/);
    if (!m) continue;
    const [, sha, finalLine] = m;
    if (/^0+$/.test(sha) || commits.some((c) => sha.startsWith(c))) out.add(Number(finalLine));
  }
  return out;
}

const changed = changedLines();
if (onlyCommits) {
  for (const [file, lines] of changed) {
    const ours = linesFrom(file, onlyCommits);
    if (ours === null) continue;
    const kept = new Set([...lines].filter((n) => ours.has(n)));
    if (kept.size) changed.set(file, kept);
    else changed.delete(file);
  }
}
let failed = false;
const rows = [];
for (const [file, lines] of changed) {
  if (!isSource(file)) continue;
  // Changed lines that are only comments or blank have nothing to run.
  const text = readFileSync(resolve(root, file), "utf8").split("\n");
  const onlyComments = [...lines].every((n) => {
    const t = (text[n - 1] ?? "").trim();
    return t === "" || t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || t.startsWith("{/*");
  });
  if (onlyComments) continue;
  const covs = coverage.get(resolve(root, file));
  if (!covs) {
    rows.push({ file, statements: "not measured", branches: "", missing: "no test loads this file" });
    failed = true;
    continue;
  }
  const touches = (loc) => {
    for (let n = loc.start.line; n <= loc.end.line; n++) if (lines.has(n)) return true;
    return false;
  };
  const judge = (cov) => {
    let sTotal = 0;
    let sHit = 0;
    const missing = [];
    for (const [id, loc] of Object.entries(cov.statementMap)) {
      if (!lines.has(loc.start.line)) continue;
      sTotal++;
      if (cov.s[id] > 0) sHit++;
      else missing.push(`L${loc.start.line}`);
    }
    let bTotal = 0;
    let bHit = 0;
    for (const [id, br] of Object.entries(cov.branchMap)) {
      br.locations.forEach((loc, i) => {
        const at = loc && loc.start && loc.start.line ? loc : br.loc;
        if (!touches(at)) return;
        bTotal++;
        if (cov.b[id][i] > 0) bHit++;
        else missing.push(`L${at.start.line} branch ${i + 1} (${br.type})`);
      });
    }
    return { sTotal, sHit, bTotal, bHit, missing };
  };
  const { sTotal, sHit, bTotal, bHit, missing } = covs
    .map(judge)
    .sort((x, y) => x.missing.length - y.missing.length || y.sTotal + y.bTotal - (x.sTotal + x.bTotal))[0];
  if (sTotal === 0 && bTotal === 0) continue; // only types, comments or blank lines changed
  if (missing.length) failed = true;
  rows.push({
    file,
    statements: `${sHit}/${sTotal}`,
    branches: `${bHit}/${bTotal}`,
    missing: missing.join(", ") || "none",
  });
}

console.log(`Changed-line coverage against ${base}${onlyCommits ? ` (lines from ${onlyCommits.join(", ")} and uncommitted work)` : ""}\n`);
console.log("| File | Statements | Branches | Not covered |");
console.log("| --- | --- | --- | --- |");
for (const r of rows) console.log(`| ${r.file} | ${r.statements} | ${r.branches} | ${r.missing} |`);
process.exit(failed ? 1 : 0);
