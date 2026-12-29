#!/usr/bin/env bash
# backup_pull_gate.sh — the only thing the off-server copy's SSH key may do: read the finished backups with
# rsync, and note when that worked so the application can report it. Used as a forced command:
#
#   restrict,command="/usr/local/lib/mri-backup/backup_pull_gate.sh /var/backups/mri-backup/copies \
#   /var/lib/mri-backup-pull/last-pull" ssh-ed25519 AAAA... name-of-the-fetching-computer
#
# (one line in the pull account's authorized_keys; see docs/runbook.md §3).

set -euo pipefail

copies="${1:?folder to serve}"
marker="${2:?file to touch after a fetch}"

# rrsync reads SSH_ORIGINAL_COMMAND and refuses anything but reading below $copies.
rrsync -ro "$copies"
touch -- "$marker"
