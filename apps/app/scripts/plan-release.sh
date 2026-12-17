#!/usr/bin/env bash
#
# Decide whether the desktop app has anything new to ship, and if so under
# which version and with which notes. Read-only: it looks at git history and
# (through gh) at pull request titles, and changes nothing. The daily release
# workflow (.github/workflows/release-desktop.yml) runs it; it is just
# as useful by hand, to see what the next run would do:
#
#   ./scripts/plan-release.sh                  # compare HEAD with the last release
#   ./scripts/plan-release.sh --head origin/main
#   ./scripts/plan-release.sh --since v2.1.0   # pretend v2.1.0 was the last one
#   ./scripts/plan-release.sh --force          # a version even with nothing new
#
# "The last release" is the highest v<major>.<minor>.<patch> tag. A release
# publishes its tag only when it goes public (publish-dmg.sh creates the
# GitHub release as a draft and the tag with it, at the end), so a run that
# failed part-way leaves no tag: the next plan comes out the same and
# publish-dmg.sh finishes that draft instead of starting another version.
#
# The next version is the patch after the last tag, unless apps/app/package.json
# already names something higher: a minor or major bump merged in a PR is
# released as written, and patches count up from it after that.
#
# "Anything new" means a difference, between the last tag and HEAD, in the
# files that end up in the app (DESKTOP_PATHS below). It is a tree comparison,
# not a walk of the history, so a change that was made and then reverted ships
# nothing.
#
# Prints key=value lines (release, tag, version, last_tag, reason, notes_file),
# and writes the same to $GITHUB_OUTPUT (with the notes themselves as `notes`)
# and a summary to $GITHUB_STEP_SUMMARY when those are set.

set -euo pipefail

RELEASES_REPO="Markbase-Team/Markbase"

# What the packaged app is built from. tsup inlines @markbase/shared, local,
# docs and agent into the main process (tsup.config.ts noExternal); vite
# bundles the renderer from @markbase/ui and @markbase/docs/ui; the registry
# reads every feature's markbase.json at build time to make the sidebar
# (vite.config.mts); terms is a dependency of the app; and the lockfile and
# root package.json decide which third-party code goes in. @markbase/server
# and the other features never reach the app. apps/markbase/src is the
# CLI the app ships in its resources (tsup.cli.config.ts), so a CLI change is
# an app change too; its package.json version is the npm release's, not the
# app's, and is left out.
#
# Docs and tests are left out. Not every .md file: the docs package inlines
# its SKILL.md-style text into the app, so only READMEs are skipped.
DESKTOP_PATHS=(
  apps/app
  apps/markbase/src
  packages/shared
  packages/platform/local
  packages/platform/ui
  packages/platform/agent
  packages/platform/registry
  packages/features/docs
  packages/features/terms
  ":(glob)packages/features/*/markbase.json"
  package.json
  package-lock.json
  ":(exclude,glob)**/README.md"
  ":(exclude,glob)**/test/**"
  ":(exclude,glob)**/*.test.ts"
  ":(exclude,glob)**/*.test.tsx"
  ":(exclude)apps/app/scripts/sync-smoke.mjs"
)

head_ref="HEAD"
since=""
force=false
notes_out=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --head) head_ref="$2"; shift 2 ;;
    --since) since="$2"; shift 2 ;;
    --force) force=true; shift ;;
    --notes-out) notes_out="$2"; shift 2 ;;
    *) echo "error: unknown option $1" >&2; exit 1 ;;
  esac
done

cd "$(git rev-parse --show-toplevel)"
head_sha="$(git rev-parse --verify "$head_ref^{commit}")"

semver_re='^[0-9]+\.[0-9]+\.[0-9]+$'
# 0 when $1 > $2, both x.y.z.
version_gt() {
  local -a a b
  local i
  IFS=. read -r -a a <<< "$1"
  IFS=. read -r -a b <<< "$2"
  for i in 0 1 2; do
    (( 10#${a[i]} > 10#${b[i]} )) && return 0
    (( 10#${a[i]} < 10#${b[i]} )) && return 1
  done
  return 1
}

if [[ -n "$since" ]]; then
  last_tag="$since"
else
  last_tag="$(git tag -l 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1 || true)"
fi
if [[ -z "$last_tag" ]]; then
  echo "error: no v<major>.<minor>.<patch> tag to compare with (fetch tags: git fetch --tags)" >&2
  exit 1
fi
last_version="${last_tag#v}"

pkg_version="$(git show "$head_sha:apps/app/package.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))')"
[[ "$pkg_version" =~ $semver_re ]] || { echo "error: apps/app/package.json version '$pkg_version' is not x.y.z" >&2; exit 1; }

if version_gt "$pkg_version" "$last_version"; then
  version="$pkg_version"
else
  IFS=. read -r major minor patch <<< "$last_version"
  version="$major.$minor.$((10#$patch + 1))"
fi
tag="v$version"

release=false
if ! git diff --quiet "$last_tag" "$head_sha" -- "${DESKTOP_PATHS[@]}"; then
  release=true
  reason="the app's files changed since $last_tag"
elif [[ "$force" == true ]]; then
  release=true
  reason="forced; nothing in the app changed since $last_tag"
else
  reason="nothing in the app changed since $last_tag"
fi

# The notes: one line per change that landed on main since the last tag and
# touched the app, newest first. A merge's first-parent diff is the whole PR,
# so walking main's first parents gives one entry per PR; its title and link
# come from GitHub, falling back to the commit when gh cannot say.
if [[ -z "$notes_out" ]]; then
  notes_out="${RUNNER_TEMP:-$(mktemp -d)}/desktop-release-notes.md"
fi
entries=()
while IFS= read -r sha; do
  [[ -n "$sha" ]] || continue
  subject="$(git log -1 --format=%s "$sha")"
  pr=""
  if [[ "$subject" =~ ^Merge\ pull\ request\ \#([0-9]+) ]]; then
    pr="${BASH_REMATCH[1]}"
  elif [[ "$subject" =~ \(\#([0-9]+)\)$ ]]; then
    pr="${BASH_REMATCH[1]}"
  fi
  line=""
  if [[ -n "$pr" ]]; then
    line="$(gh api "repos/$RELEASES_REPO/pulls/$pr" --jq '"- \(.title) ([#\(.number)](\(.html_url)))"' 2>/dev/null || true)"
    if [[ -z "$line" ]]; then
      # A merge commit's body is the PR title.
      title="$(git log -1 --format=%b "$sha" | sed '/^$/d' | head -n 1)"
      line="- ${title:-$subject} ([#$pr](https://github.com/$RELEASES_REPO/pull/$pr))"
    fi
  else
    line="- $subject ([${sha:0:7}](https://github.com/$RELEASES_REPO/commit/$sha))"
  fi
  entries+=("$line")
done < <(git log --first-parent --format=%H "$last_tag..$head_sha" -- "${DESKTOP_PATHS[@]}")

{
  echo "macOS, Apple silicon. Signed and notarised by Apple."
  echo
  if [[ ${#entries[@]} -gt 0 ]]; then
    echo "**Changes since ${last_tag}**"
    echo
    printf '%s\n' "${entries[@]}"
  else
    echo "No changes to the app since ${last_tag}; a rebuild of the same code."
  fi
  echo
  echo "What changed, in words: https://markbase.so/releases"
} > "$notes_out"

out() { echo "$1=$2"; [[ -z "${GITHUB_OUTPUT:-}" ]] || echo "$1=$2" >> "$GITHUB_OUTPUT"; }
out release "$release"
out tag "$tag"
out version "$version"
out last_tag "$last_tag"
out head "$head_sha"
out reason "$reason"
out notes_file "$notes_out"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  delim="NOTES_$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
  { echo "notes<<$delim"; cat "$notes_out"; echo "$delim"; } >> "$GITHUB_OUTPUT"
fi
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    if [[ "$release" == true ]]; then
      echo "### Releasing Markbase $tag"
      echo
      echo "Because $reason (package.json says $pkg_version)."
      echo
      cat "$notes_out"
    else
      echo "### No desktop release today"
      echo
      echo "Nothing to do: $reason (${head_sha:0:7})."
    fi
  } >> "$GITHUB_STEP_SUMMARY"
fi
