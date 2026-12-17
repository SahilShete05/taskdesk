#!/usr/bin/env bash
# Updates Taskdesk on a server set up by scripts/install-server.sh: brings this checkout to the newest trunk and runs
# the installer again (it copies the checkout to /srv/taskdesk/app and builds it; the open web UI reloads itself on the
# new build). It restarts the service only when server code changed (working tasks then resume); a web-only change
# keeps every task running. Run as root from the checkout:
#
#   sudo ./scripts/update-server.sh
#
# Where the new commit comes from:
# - UPDATE_FROM=<path or URL>: fetch from there, for example a person's clone (UPDATE_FROM=/home/td-<person>/Source/taskdesk).
#   Nothing is pushed there and its working tree is not touched.
# - Else origin. When the checkout belongs to root (root has no GitHub login) and you ran it with sudo, the fetch uses
#   your own `gh` login for this one command: the token goes to git through the environment, nothing is stored for root.
# UPDATE_REF: what to install (branch, tag or commit; default: the trunk, origin's default branch, else master; from a
# local clone its origin/<trunk>, so fetch there first).
# Without UPDATE_REF the update channel decides (scripts/update-channel.sh): edge = the newest trunk commit, beta = the
# newest tag vX.Y.Z-beta.N or vX.Y.Z on the trunk, stable = the newest release tag vX.Y.Z on the trunk. The channel is in
# /etc/taskdesk/update-channel or TASKDESK_UPDATE_CHANNEL (trunk, its old name, still means edge); a server set up
# before channels existed stays on edge. It never goes back to an older commit.
# A checkout on a branch is fast-forwarded; a detached checkout (a deploy copy) is moved to the new commit.
# FORCE=1 installs again also when nothing changed.
#
# --auto: what the timer runs (deploy/taskdesk-update.{service,timer,path}, set up by install-server.sh): every 5
# minutes, and at once when an admin asks in the app (⇧U, Settings › Maintenance, POST /api/server-update; the service
# leaves a request in /srv/taskdesk/data/update/, server/serverupdate.ts). It is quiet when nothing changed, and applies the
# channel and on/off switch asked for in the app. An update that restarts the service (also one run by hand) is bundled:
# while tasks work, at most one restart every 15 min (TASKDESK_UPDATE_GAP seconds), unless someone asked for it now
# (Update now, RESTART_NOW=1). The result goes
# to /var/lib/taskdesk-update/status.json (what the app shows) and the output of the last run that did something to
# /var/lib/taskdesk-update/last.log.
set -euo pipefail
# The header comment above is the usage text: --help prints it, and anything
# else unknown is refused here, before any git, install or root step runs.
usage() { sed -n '2,/^[^#]/p' "$0" | sed -e '$d' -e 's/^# \?//'; }
case "${1:-}" in
  '' | --auto) ;;
  -h | --help) usage; exit 0 ;;
  *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ "$(id -u)" = 0 ] || { echo "Run it as root: sudo $0" >&2; exit 2; }

# The task that runs this (its unit td-task-<id>; sudo drops the environment): it does not count as working below.
if [ -z "${TASKDESK_TASK:-}" ]; then
  TASKDESK_TASK="$(grep -oE '/td-task-[0-9a-f]+\.service' /proc/self/cgroup 2>/dev/null | head -1 | sed -E 's#^/td-task-##; s#\.service$##' || true)"
  [ -n "$TASKDESK_TASK" ] && export TASKDESK_TASK
fi

# Started from inside Taskdesk (an agent's task unit td-task-*, or the service itself): the service's restart ends that
# cgroup, and with it this update halfway (after the restart, before /etc/taskdesk/deployed-commit is written: the app
# then shows "The install of … did not finish"). So it runs in a systemd unit of its own and this shell only follows
# its output; it finishes also when the caller is ended by the restart. TD_UPDATE_DETACHED=1 skips it.
if [ -z "${TD_UPDATE_DETACHED:-}" ] && [ -d /run/systemd/system ] && command -v systemd-run >/dev/null \
  && grep -qE '/(td-task-[^/]*|taskdesk)\.service' /proc/self/cgroup 2>/dev/null; then
  DUNIT="taskdesk-update-manual-$(date +%s)"
  DLOG="$(mktemp /run/taskdesk-update.XXXXXX)"
  DRC="$DLOG.rc"
  chmod 0644 "$DLOG"
  DENV=(--setenv=TD_UPDATE_DETACHED=1)
  while IFS= read -r -d '' kv; do
    case "${kv%%=*}" in
      TASKDESK_* | WITH_* | UPDATE_* | DEPLOY_* | SKIP_* | FORCE | RESTART | RESTART_NOW | SUDO_USER | GH_UPDATE_TOKEN | TD_USERS) DENV+=("--setenv=$kv") ;;
    esac
  done < <(env -0)
  systemd-run --quiet --collect --unit="$DUNIT" "${DENV[@]}" --setenv=TD_LOG="$DLOG" --setenv=TD_RC="$DRC" \
    /bin/bash -c '"$@" >"$TD_LOG" 2>&1; echo $? >"$TD_RC"' _ "$(realpath "$0")" "$@"
  echo "Runs in its own unit $DUNIT (a restart of Taskdesk cannot end it). Output: $DLOG"
  tail -n +1 -f "$DLOG" &
  TAILPID=$!
  while [ ! -s "$DRC" ] && systemctl is-active --quiet "$DUNIT" 2>/dev/null; do sleep 1; done
  sleep 1
  kill "$TAILPID" 2>/dev/null || true
  wait "$TAILPID" 2>/dev/null || true
  rc="$(cat "$DRC" 2>/dev/null || echo 1)"
  rm -f "$DRC"
  exit "$rc"
fi
OWNER="$(stat -c %U "$ROOT")"
CALLER="${SUDO_USER:-}"
[ "$CALLER" = root ] && CALLER=""
AUTO=0
[ "${1:-}" = --auto ] && AUTO=1
DATA_DIR="${TASKDESK_DATA:-/srv/taskdesk/data}"
REQ="$DATA_DIR/update"
STATE_DIR="${TASKDESK_UPDATE_STATE:-/var/lib/taskdesk-update}"   # (overridable for tests)
CHANNEL_FILE="${TASKDESK_UPDATE_CHANNEL_FILE:-/etc/taskdesk/update-channel}"
DEPLOYED_FILE="${TASKDESK_DEPLOYED_FILE:-/etc/taskdesk/deployed-commit}"
STATUS_FILE="$STATE_DIR/status.json"

# --auto keeps the output of a run that did something as last.log (readable for the service: the app shows it to admins).
if [ "$AUTO" = 1 ] && [ -z "${TD_UPDATE_LOG:-}" ] && [ -d "$STATE_DIR" ]; then
  LOG="$(mktemp "$STATE_DIR/run.XXXXXX")"
  rc=0
  TD_UPDATE_LOG="$LOG" "$0" "$@" >"$LOG" 2>&1 || rc=$?
  cat "$LOG"
  if [ -s "$LOG" ]; then chmod 0644 "$LOG" && mv -f "$LOG" "$STATE_DIR/last.log"; else rm -f "$LOG"; fi
  exit "$rc"
fi

# The state for the app (server/serverupdate.ts reads it). Only once install-server.sh made the folder.
AUTO_ON=1
[ "$(cat "$STATE_DIR/auto" 2>/dev/null || true)" = off ] && AUTO_ON=0
CHANNEL_NOW=""
STATE_SET=0
# While it waits: how many tasks work and when it updates anyway (epoch seconds); the app shows both.
ST_WORKING=null
ST_UNTIL=null
status() {  # status <state> <message> [updated]
  STATE_SET=1
  [ -d "$STATE_DIR" ] || return 0
  local running prev_updated updated tmp
  running="$(cat "$DEPLOYED_FILE" 2>/dev/null || true)"
  prev_updated="$(jq -r '.updatedAt // 0' "$STATUS_FILE" 2>/dev/null || echo 0)"
  updated="$prev_updated"
  [ "${3:-}" = updated ] && updated="$(date +%s)"
  tmp="$(mktemp "$STATE_DIR/status.XXXXXX")"
  jq -n --arg running "$running" --arg channel "$CHANNEL_NOW" --argjson auto "$([ "$AUTO_ON" = 1 ] && echo true || echo false)" \
    --arg state "$1" --arg message "$2" --argjson checked "$(date +%s)" --argjson updated "${updated:-0}" \
    --argjson working "$ST_WORKING" --argjson until "$ST_UNTIL" \
    '{running: $running, channel: $channel, auto: $auto, state: $state, message: $message, checkedAt: $checked, updatedAt: $updated}
     + (if $working != null then {working: $working, waitUntil: $until} else {} end)' >"$tmp"
  chmod 0644 "$tmp"
  mv -f "$tmp" "$STATUS_FILE"
}
on_exit() {
  local rc=$?
  if [ "$rc" != 0 ] && [ "$STATE_SET" = 0 ]; then
    status failed "The update stopped with an error (exit $rc). The output: /var/lib/taskdesk-update/last.log, or journalctl -u taskdesk-update."
  elif [ "$rc" != 0 ] && [ "$(jq -r .state "$STATUS_FILE" 2>/dev/null)" = updating ]; then
    status failed "The install stopped with an error (exit $rc). The output: /var/lib/taskdesk-update/last.log."
  fi
}
trap on_exit EXIT

# Requests from the app: plain words in the service's folder, read as text only (never followed as links), checked
# against the allowed words, then removed.
take() {  # take <name>: prints the word and removes the request
  local f="$REQ/$1" v=""
  # shellcheck disable=SC2018
  if [ -f "$f" ] && [ ! -L "$f" ]; then v="$(timeout 5 head -c 32 "$f" | tr -cd 'a-z')"; fi
  rm -f "$f"
  printf '%s' "$v"
}
NOW=0
if [ "$AUTO" = 1 ] && [ -d "$REQ" ]; then
  [ "$(take now)" = now ] && NOW=1
  # trunk: the old name of edge (a service from before the rename may still ask for it); the file gets the new word.
  case "$(take channel)" in
    stable) printf 'stable\n' >"$CHANNEL_FILE"; echo "Channel set to stable (asked in the app)." ;;
    beta) printf 'beta\n' >"$CHANNEL_FILE"; echo "Channel set to beta (asked in the app)." ;;
    edge | trunk) printf 'edge\n' >"$CHANNEL_FILE"; echo "Channel set to edge (asked in the app)." ;;
  esac
  case "$(take auto)" in
    on) AUTO_ON=1; [ -d "$STATE_DIR" ] && printf 'on\n' >"$STATE_DIR/auto"; echo "Automatic updates on (asked in the app)." ;;
    off) AUTO_ON=0; [ -d "$STATE_DIR" ] && printf 'off\n' >"$STATE_DIR/auto"; echo "Automatic updates off (asked in the app)." ;;
  esac
fi

# One install or update of the deploy checkout at a time (scripts/bootstrap.sh takes the same lock): the timer's run
# skips while another runs, a run by hand waits for it. Children get the lock's fd closed (8>&-).
DEPLOY_LOCK="${TASKDESK_DEPLOY_LOCK:-/run/lock/taskdesk-deploy.lock}"
if { exec 8>"$DEPLOY_LOCK"; } 2>/dev/null && ! flock -n 8; then
  if [ "$AUTO" = 1 ]; then echo "Another Taskdesk install or update runs: skipping this check."; exit 0; fi
  echo "Another Taskdesk install or update runs: waiting for it."
  flock 8
fi

# git as the checkout's owner (root needs safe.directory only for a checkout it does not own).
git_root() { if [ "$OWNER" = root ]; then git -c safe.directory="$ROOT" -C "$ROOT" "$@"; else sudo -u "$OWNER" -H git -C "$ROOT" "$@"; fi; }

# shellcheck source=scripts/update-channel.sh
. "$ROOT/scripts/update-channel.sh"
CHANNEL=""
if [ -z "${UPDATE_REF:-}" ]; then
  EXISTING=0
  { [ -f /etc/taskdesk/deployed-commit ] || [ -d /srv/taskdesk/app ]; } && EXISTING=1
  CHANNEL="$(td_update_channel "$CHANNEL_FILE" "$EXISTING" "$ROOT")" || exit 2
  CHANNEL_NOW="$CHANNEL"
fi
if [ "$AUTO" = 1 ] && [ "$AUTO_ON" = 0 ] && [ "$NOW" = 0 ]; then
  status off "Automatic updates are off. Update now still works."
  exit 0
fi

# The repository moved from github.com/linedesk/taskdesk (before that linedesk/taskdesk-oss) to github.com/taskdeskdev/taskdesk (07.12.2026). GitHub forwards
# the old address; this points the deploy checkout at the new one. Remove after 2027-06-30.
case "$(git_root remote get-url origin 2>/dev/null)" in
  https://github.com/linedesk/taskdesk | https://github.com/linedesk/taskdesk.git | https://github.com/linedesk/taskdesk-oss | https://github.com/linedesk/taskdesk-oss.git) git_root remote set-url origin https://github.com/taskdeskdev/taskdesk.git ;;
  git@github.com:linedesk/taskdesk.git | git@github.com:linedesk/taskdesk-oss.git) git_root remote set-url origin git@github.com:taskdeskdev/taskdesk.git ;;
esac
SRC="${UPDATE_FROM:-origin}"
if [ -n "${UPDATE_FROM:-}" ] && [ -d "$UPDATE_FROM" ]; then SRC="$(cd "$UPDATE_FROM" && pwd)"; fi

REF="${UPDATE_REF:-}"
# The trunk may go live; another ref (a branch) only with DEPLOY_BRANCH=1 (install-server.sh checks it again).
if [ -n "$REF" ] && [ "${DEPLOY_BRANCH:-0}" != 1 ]; then
  TRUNK="$(git_root symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || true)"
  case "$REF" in "${TRUNK:-master}" | "origin/${TRUNK:-master}" | "refs/remotes/origin/${TRUNK:-master}") REF="" ;; *)
    echo "UPDATE_REF=$REF: only merged code goes live on this shared server. Merge it first, or DEPLOY_BRANCH=1 to deploy it anyway." >&2
    exit 3 ;;
  esac
fi
if [ -z "$REF" ]; then
  export TASKDESK_DEPLOY_TRUNK=1
  REF="$(git_root symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || true)"
  [ -n "$REF" ] || REF=master
  # A local clone: its last fetched state of the trunk (its own branch may be old or carry unpushed work).
  if [ -d "$SRC" ] && git -c safe.directory="$SRC" -C "$SRC" rev-parse --quiet --verify "refs/remotes/origin/$REF" >/dev/null; then
    REF="refs/remotes/origin/$REF"
  fi
fi

BEFORE="$(git_root rev-parse --short HEAD)"
BRANCH="$(git_root symbolic-ref --quiet --short HEAD 2>/dev/null || true)"

fetch() {  # fetch <refspec>...
  # A local clone of another user: git refuses its repository unless it is marked safe (read only here).
  local safe=()
  [ -d "$SRC" ] && safe=(-c "safe.directory=$SRC" -c "safe.directory=$SRC/.git")
  if [ "$OWNER" != root ]; then
    sudo -u "$OWNER" -H git "${safe[@]}" -C "$ROOT" fetch --quiet "$SRC" "$@"
    return
  fi
  local token=""
  if [ "$SRC" = origin ] && [ -n "$CALLER" ] && git_root remote get-url origin 2>/dev/null | grep -q '^https://github.com/'; then
    token="$(sudo -u "$CALLER" -H gh auth token 2>/dev/null || true)"
    [ -n "$token" ] && echo "Fetching from GitHub with $CALLER's gh login (not stored)."
  fi
  if [ -n "$token" ]; then
    # Only this helper (the empty one clears any configured helper); it reads the token from the environment.
    GH_UPDATE_TOKEN="$token" GIT_TERMINAL_PROMPT=0 git -c safe.directory="$ROOT" -c credential.helper= \
      -c 'credential.helper=!f() { [ "$1" = get ] && echo username=x-access-token && echo "password=$GH_UPDATE_TOKEN"; }; f' \
      -C "$ROOT" fetch --quiet "$SRC" "$@"
  else
    GIT_TERMINAL_PROMPT=0 git -c safe.directory="$ROOT" "${safe[@]}" -C "$ROOT" fetch --quiet "$SRC" "$@"
  fi
}
if ! fetch "$REF"; then
  echo "Could not fetch $REF from $SRC." >&2
  [ "$SRC" = origin ] && [ "$OWNER" = root ] && echo "Run it with sudo from a user with \`gh auth login\`, or set UPDATE_FROM=<a local clone>." >&2
  exit 1
fi
NEW="$(git_root rev-parse FETCH_HEAD)"
WHAT="$REF"
if [ "$CHANNEL" = stable ] || [ "$CHANNEL" = beta ]; then
  # The release (and beta) tags of the source, plus any hotfix release/X.Y branches (a moved tag cannot take the
  # server back: see td_update_target and install-server.sh).
  if ! fetch '+refs/tags/v*:refs/tags/v*'; then echo "Could not fetch the release tags from $SRC." >&2; exit 1; fi
  fetch '+refs/heads/release/*:refs/remotes/origin/release/*' 2>/dev/null || true
  # The fetched trunk's update-channel.sh picks the release: this checkout's copy may be too old to know newer kinds
  # of release tags (hotfix tags on release/X.Y) (#2955).
  CH_HELPER="$(mktemp)"
  if git_root show "$NEW:scripts/update-channel.sh" >"$CH_HELPER" 2>/dev/null && [ -s "$CH_HELPER" ]; then
    # shellcheck disable=SC1090
    . "$CH_HELPER"
  fi
  rm -f "$CH_HELPER"
  STATUS=0
  TARGET="$(td_update_target git_root "$CHANNEL" "$(git_root rev-parse HEAD)" "$NEW")" || STATUS=$?
  case "$STATUS" in
    0) NEW="${TARGET%% *}"; WHAT="${TARGET#* }" ;;
    4) NO_TAG="Channel $CHANNEL: no release ($([ "$CHANNEL" = beta ] && echo "vX.Y.Z or vX.Y.Z-beta.N" || echo vX.Y.Z) tag) yet."
       status current "$NO_TAG"
       [ "$AUTO" = 1 ] || echo "$NO_TAG Staying on $BEFORE."
       exit 0 ;;
    *) exit 3 ;;
  esac
fi

# A failed install leaves the checkout on the new commit while the old one still runs: --auto installs it again, at
# once when the admin asks, else at most once an hour (a broken release does not install every 5 minutes).
RETRY=0
LIVE="$(cat "$DEPLOYED_FILE" 2>/dev/null || true)"
if [ "$AUTO" = 1 ] && [ -n "$LIVE" ] && [ "$LIVE" != "$(git_root rev-parse HEAD)" ]; then
  FAILED_AT="$(cat "$STATE_DIR/failed-at" 2>/dev/null || echo 0)"
  case "$FAILED_AT" in '' | *[!0-9]*) FAILED_AT=0 ;; esac
  if [ "$NOW" = 1 ] || [ $(( $(date +%s) - FAILED_AT )) -ge 3600 ]; then RETRY=1; fi
fi
if [ "$(git_root rev-parse "$NEW")" = "$(git_root rev-parse HEAD)" ] && [ "$RETRY" = 1 ]; then
  echo "$(date '+%F %T') Installing $BEFORE again (the last install did not finish)"
  status updating "Installing $BEFORE again (the last install did not finish)."
  date +%s >"$STATE_DIR/failed-at"
  "$ROOT/scripts/install-server.sh"
  rm -f "$STATE_DIR/failed-at"
  status updated "Installed $BEFORE." updated
  exit 0
fi
if [ "$(git_root rev-parse "$NEW")" = "$(git_root rev-parse HEAD)" ] && [ "${FORCE:-0}" != 1 ]; then
  if [ "$AUTO" = 0 ] && [ ! -f /etc/systemd/system/taskdesk-update.timer ] && [ -d /run/systemd/system ]; then
    # A server from before automatic updates: install once more, which sets them up (later updates go through the app).
    echo "Up to date ($BEFORE), but automatic updates are not set up yet: installing once to set them up."
    "$ROOT/scripts/install-server.sh"
    status current "Up to date. Automatic updates are set up."
    exit 0
  fi
  if [ "$AUTO" = 1 ] && [ -n "$LIVE" ] && [ "$LIVE" != "$(git_root rev-parse HEAD)" ]; then
    status failed "The install of $BEFORE did not finish: it tries again within the hour, or now with Update now. The output: /var/lib/taskdesk-update/last.log."
    exit 0
  fi
  status current "Up to date."
  [ "$AUTO" = 1 ] || echo "Already up to date ($BEFORE). FORCE=1 installs again anyway."
  exit 0
fi

# An update that restarts the service pauses every working task (drain) and ends the current step of some: restarts are
# bundled. With a working task (not counting the task that runs this), at most one restart every TASKDESK_UPDATE_GAP
# seconds (default 900 = 15 min, since the last one): a newer commit waits and the timer installs it when the gap is
# over (every merge in between goes live with it). Without a working task it goes at once. This holds for the timer
# and for a deploy an agent runs after a merge alike; Update now in the app (NOW) or RESTART_NOW=1 (a hotfix the person
# asked for) skips it. A change without server code (web only) never waits: it restarts nothing.
RESTARTS=0
# Server code includes the web/ and kit/ files the service imports; when that list cannot be made it restarts.
if git_root cat-file -e "$NEW^{commit}" 2>/dev/null \
  && ! td_service_same git_root "$ROOT" HEAD "$NEW" server native deploy/taskdesk.service package.json pnpm-lock.yaml; then
  RESTARTS=1
fi
if [ "$RESTARTS" = 1 ] && [ "$NOW" = 0 ] && [ "${RESTART_NOW:-0}" != 1 ]; then
  GAP="${TASKDESK_UPDATE_GAP:-900}"
  case "$GAP" in '' | *[!0-9]*) GAP=900 ;; esac
  SELF="${TASKDESK_TASK:-}"
  WORKING="$(jq --arg self "$SELF" '[.[] | select(.status == "working" and .id != $self)] | length' "$DATA_DIR/tasks.json" 2>/dev/null || echo 0)"
  LAST="$(cat "$STATE_DIR/restarted-at" 2>/dev/null || echo 0)"
  case "$LAST" in '' | *[!0-9]*) LAST=0 ;; esac
  NEXT=$(( LAST + GAP ))
  if [ "${WORKING:-0}" -gt 0 ] && [ "$(date +%s)" -lt "$NEXT" ]; then
    ST_WORKING="$WORKING"
    ST_UNTIL="$NEXT"
    MSG="A new version ($(git_root rev-parse --short "$NEW")) restarts the service: restarts are bundled, it goes live at $(date -d "@$NEXT" '+%H:%M') at the latest, or sooner when no task works ($WORKING working). Update now installs it at once."
    status waiting "$MSG"
    [ "$AUTO" = 1 ] || echo "$MSG"
    exit 0
  fi
fi
rm -f "$STATE_DIR/waiting"

if [ -n "$BRANCH" ]; then
  git_root merge --ff-only --quiet "$NEW" 2>/dev/null || git_root checkout --quiet --detach "$NEW"
else
  git_root checkout --quiet --detach "$NEW"
fi
AFTER="$(git_root rev-parse --short HEAD)"
echo "$(date '+%F %T') Updating $BEFORE → $AFTER ($WHAT from $SRC${CHANNEL:+, channel $CHANNEL})"
status updating "Installing $AFTER."
[ -d "$STATE_DIR" ] && date +%s >"$STATE_DIR/failed-at"
"$ROOT/scripts/install-server.sh" 8>&-
rm -f "$STATE_DIR/failed-at"
if [ "$RESTARTS" = 1 ] && [ -d "$STATE_DIR" ]; then date +%s >"$STATE_DIR/restarted-at"; fi
status updated "Updated $BEFORE → $AFTER." updated
