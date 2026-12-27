#!/usr/bin/env bash
# Encrypts what it reads on stdin with the passphrase in BACKUP_PASSPHRASE.
# .github/workflows/migrate.yml pipes the dump it takes before a destructive
# migration through this: the dump is uploaded as a run artifact, which anyone
# can download from a public repository.
#
#   pg_dump ... | scripts/encrypt-backup.sh <file.gpg>
#   scripts/encrypt-backup.sh --check     # only: is the passphrase usable?
#
# To open one: gpg --output tables.sql --decrypt <file.gpg>
set -euo pipefail

# gpg reads a passphrase up to the first line break, so that is what counts.
passphrase="${BACKUP_PASSPHRASE:-}"
passphrase="${passphrase%%$'\n'*}"
if [ "${#passphrase}" -lt 32 ]; then
  echo "::error::BACKUP_PASSPHRASE is missing or shorter than 32 characters, so the backup cannot be encrypted and nothing was migrated. Make one with 'openssl rand -base64 32', keep a copy, set it as a repository secret and re-run this job (SELF-HOSTING.md, 'Migrations before the code')." >&2
  exit 1
fi

out="${1:?usage: encrypt-backup.sh <file.gpg> | --check}"
if [ "$out" = "--check" ]; then
  echo "The backup can be encrypted."
  exit 0
fi

# A home of its own: no keyring or settings of the machine's take part. The
# passphrase goes in on a file descriptor, never on the command line.
GNUPGHOME="$(mktemp -d)"
export GNUPGHOME
trap 'gpgconf --kill all 2>/dev/null || true; rm -rf "$GNUPGHOME"' EXIT
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --symmetric --cipher-algo AES256 --output "$out" 3< <(printf '%s\n' "$passphrase")
