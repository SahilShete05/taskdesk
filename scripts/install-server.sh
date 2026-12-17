#!/usr/bin/env bash
# Sets up Taskdesk on a fresh Ubuntu 24.04 server (TASKDESK_MODE=server). Run as root from a checkout of this repo:
#
#   sudo ./scripts/install-server.sh
#
# Safe to run again at any time. Updates come by themselves afterwards: it sets up a timer that runs
# scripts/update-server.sh --auto every 5 minutes, and admins update from the app (⇧U); TASKDESK_AUTO_UPDATE=0 keeps
# it off. It installs the tools (git, ffmpeg, Node 22, pnpm, Claude Code, gh, Docker CE, Playwright's system
# libraries, Google Chrome for the server browser, Tailscale), creates the user `taskdesk` and /srv/taskdesk, copies
# this checkout to /srv/taskdesk/app, builds it and installs the systemd unit deploy/taskdesk.service. It never signs in anywhere: `tailscale up`, the Claude token, `gh auth login` and
# `tailscale serve` are printed at the end as steps for you.
#
# Skip parts with SKIP_DOCKER=1, SKIP_TAILSCALE=1 or SKIP_SYSTEMD=1 (for example in a container without systemd).
#
# TASKDESK_MULTIPLAYER=1 sets up several people (each person's agents run as their own td-* user through sudo and the
# root wrapper taskdesk-as): it installs the wrapper (deploy/taskdesk-as → /usr/local/libexec/taskdesk-as), its
# sudoers rule (deploy/sudoers-taskdesk-as) and the Keychain look-alike (deploy/security-shim → /usr/local/bin/security),
# and the systemd drop-in: sudo needs NoNewPrivileges=no, the service needs the td-* homes writable. Without the
# variable an existing drop-in is refreshed (new td-* users), with TASKDESK_MULTIPLAYER=0 it is removed. Single-user
# installs keep NoNewPrivileges=yes. People are added with scripts/add-person.sh.
#
# The service also listens on two unix sockets in /run/taskdesk (written into /etc/taskdesk/env once, unless set):
# TASKDESK_SOCKET=/run/taskdesk/http.sock for `tailscale serve` (the only way in for several people, and it keeps
# other local users from acting as the owner) and TASKDESK_ADMIN_SOCKET=/run/taskdesk/admin.sock for the server's own
# scripts (doctor-server.sh). TASKDESK_SOCKETS=0 leaves the env file alone.
#
# Optional server pieces (off by default; each is its own script in scripts/server/, which you can also run alone, with
# --dry-run to see what it would change):
#   WITH_HARDEN=1       scripts/server/harden.sh: automatic updates, journald cap, sysctl, swap, SSH keys only, ufw
#                       (closing public SSH is a separate step: harden.sh --lockdown, after Tailscale works)
#   WITH_LIMITS=1       scripts/server/limits.sh: memory ceilings for Taskdesk, the agents, Docker and each person
#   WITH_AUTO_REBOOT=1  scripts/server/auto-reboot.sh: reboots for updates in a quiet window, never while agents work
#   WITH_BACKUP=1       scripts/server/backup.sh: daily restic backup to a bucket (configured in /etc/taskdesk/backup.env)
#   WITH_DICTATION=1    whisper.cpp built from a pinned release and its model (checked by SHA-256). Off by default:
#                       too slow without a fast GPU; speech to text runs on the person's device or with a cloud key.
# Always on (CPU_PRIORITY=0 skips it): scripts/server/cpu.sh, CPU and disk weights so the app stays quick while agents
# build and test.
# Browser exits (VPN or proxy for the server browser only) are added one by one: scripts/server/browser-exit.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
USER_NAME=taskdesk
HOME_DIR=/home/$USER_NAME
BASE=/srv/taskdesk
APP=$BASE/app
DATA=$BASE/data
ETC=/etc/taskdesk
ENV_FILE=$ETC/env
UNIT=/etc/systemd/system/taskdesk.service
DROPIN=/etc/systemd/system/taskdesk.service.d/multiplayer.conf
PEOPLE_ALLOW=$ETC/people.allow
PORT="${TASKDESK_PORT:-5270}"
NODE_MAJOR=22
export DEBIAN_FRONTEND=noninteractive
# Ubuntu's needrestart would list services after every apt run; the unit is restarted below anyway.
export NEEDRESTART_SUSPEND=1

ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
info() { printf '  · %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; exit 1; }
step() { printf '\n%s\n' "$1"; }
as_user() { sudo -u "$USER_NAME" -H env PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin" ELECTRON_SKIP_BINARY_DOWNLOAD=1 "$@"; }
have() { command -v "$1" >/dev/null 2>&1; }
systemd_up() { [ "${SKIP_SYSTEMD:-0}" != 1 ] && [ -d /run/systemd/system ]; }
# user_dir MODE PATH...: a folder the service user owns, made as root without following a link. The service user can
# put a link where such a folder (or a folder above it) should be; `install -d -o` would then chown the link's target
# (e.g. /etc) to them. So: work from inside the parent (cd -P, the parent must be no link either), leave a link in the
# folder's place alone (with a warning), chmod only a real folder, and chown with -h (never through a link). Parents go first in the list.
user_dir() {
  local mode="$1" p parent name
  shift
  for p in "$@"; do
    parent="$(dirname -- "$p")"
    name="$(basename -- "$p")"
    (
      cd -P -- "$parent" 2>/dev/null || { warn "$parent is missing: $p not made"; exit 0; }
      [ "$(pwd -P)" = "$parent" ] || { warn "$parent is a link (or has one in it): $p not made"; exit 0; }
      if [ -L "$name" ]; then
        warn "$p is a link: not touched (make it a plain folder, then run this again)"
        exit 0
      fi
      [ -d "$name" ] || mkdir -m "$mode" -- "$name"
      if [ ! -d "$name" ] || [ -L "$name" ]; then
        warn "$p is not a folder: left as it is"
        exit 0
      fi
      chmod "$mode" -- "$name"
      chown -h "$USER_NAME:$USER_NAME" -- "$name"
    )
  done
}
# apt waits for the lock instead of failing (unattended-upgrades often holds it right after boot or at night).
# DPkg::Lock::Timeout covers dpkg's lock; `apt-get update` ignores it for the lists lock, so a lock error is retried.
# APT_LOCK_WAIT: seconds to wait in total (default 900).
APT_LOCK_WAIT="${APT_LOCK_WAIT:-900}"
# Busy = one of apt's lock files is held (lslocks, util-linux). Process names would mislead: Ubuntu's
# unattended-upgrade-shutdown runs all the time under the same short name as unattended-upgrade.
apt_busy() { lslocks -n -o PATH 2>/dev/null | grep -qxE '/var/lib/dpkg/lock(-frontend)?|/var/lib/apt/lists/lock|/var/cache/apt/archives/lock'; }
wait_apt() {
  local waited=0
  while apt_busy && [ "$waited" -lt "$APT_LOCK_WAIT" ]; do
    [ "$waited" = 0 ] && warn "apt is busy (another apt or unattended-upgrades): waiting up to ${APT_LOCK_WAIT}s"
    sleep 5
    waited=$((waited + 5))
  done
}
apt_get() {
  local err rc waited=0
  err="$(mktemp)"
  while :; do
    wait_apt
    rc=0
    apt-get -o DPkg::Lock::Timeout="$APT_LOCK_WAIT" "$@" 2>"$err" || rc=$?
    if [ "$rc" != 0 ] && grep -qiE 'could not get lock|unable to (acquire|lock)' "$err" && [ "$waited" -lt "$APT_LOCK_WAIT" ]; then
      [ "$waited" = 0 ] && warn "apt lock is held: waiting up to ${APT_LOCK_WAIT}s"
      sleep 5
      waited=$((waited + 5))
      continue
    fi
    cat "$err" >&2
    rm -f "$err"
    return "$rc"
  done
}
# apt-get update that retries a package mirror in the middle of a sync and then goes on with the lists from before
# (scripts/server/apt-update.sh): one mirror out of sync must not stop every server update.
apt_update() { wait_apt; "$ROOT/scripts/server/apt-update.sh" -o DPkg::Lock::Timeout="$APT_LOCK_WAIT"; }

step "Checking this server"
[ "$(id -u)" = 0 ] || fail "Run it as root: sudo $0"
# One install at a time: two at once (two deploys from different checkouts or tasks) copy into and build the same
# /srv/taskdesk/app. The second one waits, then installs its own checkout.
exec 9>/run/lock/taskdesk-install.lock
if ! flock -n 9; then
  warn "another Taskdesk install runs: waiting for it"
  flock 9
fi
[ "$(uname)" = Linux ] || fail "This script is for Linux. On a Mac use ./scripts/install.sh."

# Only merged code goes live: the server is shared, and a deploy from a branch replaces what everyone else runs (the
# next deploy from another branch takes it away again). Allowed: a clean checkout whose commit is on the trunk
# (origin's default branch, as last fetched) and not older than the live one. Test a branch on a second instance:
#   env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_DATA=/tmp/td-test TASKDESK_PORT=5271 node server/index.ts
# DEPLOY_BRANCH=1 deploys anyway (for example a hotfix that cannot wait for its merge).
DEPLOYED_FILE="$ETC/deployed-commit"
DEPLOY_HEAD=""
if [ "$ROOT" != "$APP" ] && git -c safe.directory="$ROOT" -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  g() { git -c safe.directory="$ROOT" -c safe.directory="$ROOT/.git" -C "$ROOT" "$@"; }
  DEPLOY_HEAD="$(g rev-parse HEAD)"
  if [ "${DEPLOY_BRANCH:-0}" != 1 ]; then
    # shellcheck source=scripts/update-channel.sh
    . "$ROOT/scripts/update-channel.sh"
    TRUNK="$(g symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || true)"
    [ -n "$TRUNK" ] || TRUNK=master
    why=""
    if [ -n "$(g status --porcelain --untracked-files=no 2>/dev/null)" ]; then
      why="the checkout $ROOT has uncommitted changes"
    elif [ "${TASKDESK_DEPLOY_TRUNK:-0}" != 1 ] \
      && ! g merge-base --is-ancestor HEAD "refs/remotes/origin/$TRUNK" 2>/dev/null \
      && ! td_on_release_branch g HEAD; then
      why="$(g rev-parse --short HEAD) in $ROOT is not on origin/$TRUNK or origin/release/X.Y (an unmerged branch, or fetch first)"
    elif [ -f "$DEPLOYED_FILE" ]; then
      live="$(cat "$DEPLOYED_FILE")"
      if g cat-file -e "$live^{commit}" 2>/dev/null && ! td_update_is_forward g "$live" HEAD; then
        why="$(g rev-parse --short HEAD) is older than the live $(g rev-parse --short "$live") (pull first)"
      fi
    fi
    if [ -n "$why" ]; then
      printf '  \033[31m✗\033[0m Not deployed: %s.\n' "$why"
      cat <<HOW
    Only merged code goes live on this shared server. Merge the PR, then deploy the trunk:
      sudo /opt/taskdesk-deploy/scripts/update-server.sh
    Test a branch on a second instance instead (port 5271, own data, does not touch the live service):
      env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_DATA=/tmp/td-test TASKDESK_PORT=5271 node server/index.ts
    DEPLOY_BRANCH=1 deploys anyway (it replaces what everyone runs).
HOW
      exit 3
    fi
  else
    warn "DEPLOY_BRANCH=1: deploying $(g rev-parse --short HEAD) from $ROOT, also if it is not merged"
  fi
fi
. /etc/os-release
if [ "${ID:-}" = ubuntu ] && [ "${VERSION_ID:-}" = 24.04 ]; then ok "Ubuntu $VERSION_ID"; else warn "Made for Ubuntu 24.04; this is ${PRETTY_NAME:-unknown}. Going on."; fi
ARCH="$(dpkg --print-architecture)"

if [ "${WITH_HARDEN:-0}" = 1 ]; then
  step "Hardening (WITH_HARDEN=1)"
  rc=0
  "$ROOT/scripts/server/harden.sh" 2>&1 | sed 's/^/  /' || rc=${PIPESTATUS[0]}
  [ "$rc" = 0 ] || fail "scripts/server/harden.sh failed (see above)"
fi

# Background jobs: downloads that need nothing from each other run side by side with the main steps (the Chrome
# package, the 1Password, Bitwarden and Antigravity CLIs, Claude Code, Playwright's Chromium, Go, speech to text). Each
# job writes its own log; the step that needs the job's result waits for it (bg_wait) and prints that log as one
# block, so the install log keeps its order. A failed job fails or warns in its step exactly as the same work did when
# it ran in line: no error is lost. Jobs still running when the install stops (an error) are stopped with it.
JOBS="$(mktemp -d /tmp/taskdesk-install.XXXXXX)"
declare -A JOB_PID=()
bg_start() {  # bg_start NAME CMD...: CMD (a command or function) in the background, with set -e, output into its own log
  local name="$1"
  shift
  ( set -euo pipefail; "$@" ) >"$JOBS/$name.log" 2>&1 </dev/null &
  JOB_PID[$name]=$!
}
bg_wait() {  # bg_wait NAME: waits for the job, prints its log, returns its exit code (0 for a job that never started)
  local name="$1" rc=0
  [ -n "${JOB_PID[$name]:-}" ] || return 0
  wait "${JOB_PID[$name]}" || rc=$?
  unset "JOB_PID[$name]"
  cat "$JOBS/$name.log"
  return "$rc"
}
kill_tree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do kill_tree "$c"; done; kill "$1" 2>/dev/null || true; }
bg_stop() { local p; for p in "${JOB_PID[@]}"; do kill_tree "$p"; done; rm -rf "$JOBS"; }
trap bg_stop EXIT

step "System packages"
# Every apt repository that is missing goes in first (NodeSource, GitHub CLI, Docker, Tailscale), then one
# `apt-get update` and one `apt-get install` for everything: each repository used to bring its own update and install.
# --no-install-recommends leaves out desktop extras (video drivers, GTK themes, man pages); the recommends the tools
# here use are named: xauth, xfonts-base and libgl1-mesa-dri for Xvfb, openssh-client and less for git, pigz and
# xz-utils for Docker.
if ! have curl || [ ! -s /etc/ssl/certs/ca-certificates.crt ]; then
  apt_update
  apt_get install -y -qq --no-install-recommends ca-certificates curl >/dev/null
fi
install -d -m 0755 /etc/apt/keyrings
apt_key() {  # apt_key URL FILE: a repository's signing key, swapped in at once
  if curl -fsSL --retry 3 -o "$2.new" "$1" && chmod 0644 "$2.new" && mv -f "$2.new" "$2"; then return 0; fi
  rm -f "$2.new"
  return 1
}
PKGS=(ca-certificates curl gnupg git jq rsync sudo acl unzip build-essential python3 ffmpeg procps qrencode xvfb xauth xfonts-base
  libgl1-mesa-dri xdotool openssh-client less fonts-liberation fonts-noto-color-emoji fonts-noto-core)
# cmake: scripts/server/dictation.sh builds whisper.cpp with it (speech to text, below).
[ "${WITH_DICTATION:-0}" != 1 ] || PKGS+=(cmake)
have keepassxc-cli || PKGS+=(keepassxc)
node_ok() { have node && node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)'; }
if ! node_ok; then
  apt_key https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key /etc/apt/keyrings/nodesource.asc || fail "NodeSource's signing key did not download."
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.asc] https://deb.nodesource.com/node_$NODE_MAJOR.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
  PKGS+=(nodejs)
fi
if ! have gh; then
  apt_key https://cli.github.com/packages/githubcli-archive-keyring.gpg /etc/apt/keyrings/githubcli-archive-keyring.gpg || fail "The GitHub CLI's signing key did not download."
  echo "deb [arch=$ARCH signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" >/etc/apt/sources.list.d/github-cli.list
  PKGS+=(gh)
fi
DOCKER_NEW=0
if [ "${SKIP_DOCKER:-0}" != 1 ] && ! have docker; then
  apt_key https://download.docker.com/linux/ubuntu/gpg /etc/apt/keyrings/docker.asc || fail "Docker's signing key did not download."
  echo "deb [arch=$ARCH signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME:-noble} stable" >/etc/apt/sources.list.d/docker.list
  PKGS+=(docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin pigz xz-utils)
  DOCKER_NEW=1
fi
# Tailscale's own repository, the way its install script sets it up on Ubuntu and Debian; anything else (or a release
# Tailscale has no repository for yet) runs that script in the Tailscale step below.
TS_NEW=0
if [ "${SKIP_TAILSCALE:-0}" != 1 ] && ! have tailscale; then
  TS_NEW=script
  case "${ID:-}" in ubuntu | debian)
    if [ -n "${VERSION_CODENAME:-}" ] \
      && apt_key "https://pkgs.tailscale.com/stable/$ID/$VERSION_CODENAME.noarmor.gpg" /usr/share/keyrings/tailscale-archive-keyring.gpg; then
      echo "deb [signed-by=/usr/share/keyrings/tailscale-archive-keyring.gpg] https://pkgs.tailscale.com/stable/$ID $VERSION_CODENAME main" >/etc/apt/sources.list.d/tailscale.list
      PKGS+=(tailscale)
      TS_NEW=apt
    fi ;;
  esac
fi
if [ "$(dpkg-query -W -f='${Status}\n' "${PKGS[@]}" 2>/dev/null | grep -c '^install ok installed$' || true)" -lt "${#PKGS[@]}" ]; then
  apt_update
  apt_get install -y -qq --no-install-recommends "${PKGS[@]}" >/dev/null
fi
ok "git, curl, jq, rsync, acl, build tools, ffmpeg, qrencode, keepassxc-cli, fonts"
# The folders the units and tmpfiles below go to (a container without systemd has none of them).
install -d -m 0755 /etc/systemd/system /etc/tmpfiles.d

# Downloads that need only curl and unzip: in the background from here on (waited for in their steps below).
cli_job() { "$ROOT/scripts/$1" | sed 's/^/  /'; }
bg_start op cli_job install-op.sh
bg_start bw cli_job install-bw.sh
bg_start agy cli_job install-agy.sh
# Google Chrome stable on amd64 (its .deb adds Google's apt repo, so updates come with apt); installed in the server
# browser step. Google builds no Linux arm64 Chrome: there Taskdesk uses Playwright's Chromium.
CHROME_DEB=""
if [ "$ARCH" = amd64 ] && ! have google-chrome-stable; then
  CHROME_DEB="$JOBS/google-chrome-stable_current_amd64.deb"
  bg_start chrome curl -fsSL --retry 3 -o "$CHROME_DEB" https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
fi

step "Node $NODE_MAJOR and pnpm"
node_ok || fail "Node $(node -v 2>/dev/null) is too old: Taskdesk needs 22.18 or newer."
[ "$(command -v node)" = /usr/bin/node ] || warn "node is $(command -v node); deploy/taskdesk.service starts /usr/bin/node."
ok "Node $(node -v)"
PNPM_VERSION="$(jq -r '.packageManager // "pnpm@10"' "$ROOT/package.json" | sed 's/^pnpm@//; s/+.*//')"
if ! have pnpm || [ "$(pnpm -v 2>/dev/null)" != "$PNPM_VERSION" ]; then npm install -g --silent "pnpm@$PNPM_VERSION" >/dev/null; fi
ok "pnpm $(pnpm -v)"

step "GitHub CLI"
ok "$(gh --version | head -1)"

step "Docker CE"
if [ "${SKIP_DOCKER:-0}" = 1 ]; then
  warn "skipped (SKIP_DOCKER=1)"
else
  if [ "$DOCKER_NEW" = 1 ] && systemd_up; then systemctl enable --now docker >/dev/null 2>&1 || true; fi
  ok "$(docker --version)"
fi
getent group docker >/dev/null || groupadd docker

step "Tailscale"
if [ "${SKIP_TAILSCALE:-0}" = 1 ]; then
  warn "skipped (SKIP_TAILSCALE=1)"
elif [ "$TS_NEW" = script ]; then
  TS_LOG="$(mktemp)"
  wait_apt
  curl -fsSL https://tailscale.com/install.sh | sh >"$TS_LOG" 2>&1 || { cat "$TS_LOG"; fail "Tailscale did not install."; }
  rm -f "$TS_LOG"
  ok "Tailscale installed (not signed in: see the steps at the end)"
elif [ "$TS_NEW" = apt ]; then
  if systemd_up; then systemctl enable --now tailscaled >/dev/null 2>&1 || true; fi
  ok "Tailscale installed (not signed in: see the steps at the end)"
else
  ok "Tailscale $(tailscale version 2>/dev/null | head -1)"
fi

step "needrestart"
# Ubuntu's needrestart (auto mode, or unattended-upgrades) would restart these units after a library update, at any
# time of day: that stops every working task and agent. Taskdesk restarts itself with its deploys; a library update
# takes effect at the next deploy or reboot.
if [ -d /etc/needrestart ]; then
  install -d -m 0755 /etc/needrestart/conf.d
  cat >/etc/needrestart/conf.d/50-taskdesk.conf <<'NR'
# Written by Taskdesk's install-server.sh: never restart Taskdesk, its gateways or its agents (td-*) automatically.
$nrconf{override_rc}{qr(^taskdesk)} = 0;
$nrconf{override_rc}{qr(^td-)} = 0;
NR
  ok "needrestart leaves taskdesk, taskdesk-gateway@* and td-* alone"
else
  ok "no needrestart here"
fi

step "User $USER_NAME and folders"
id "$USER_NAME" >/dev/null 2>&1 || useradd --create-home --home-dir "$HOME_DIR" --shell /bin/bash "$USER_NAME"
usermod -aG docker "$USER_NAME"
user_dir 0750 "$BASE" "$DATA" "$BASE/work" "$BASE/repos" "$APP"
# run/: the Mac's shared Taskdesk Chrome arrives here as a Unix socket (SSH reverse tunnel), only for taskdesk.
user_dir 0700 "$BASE/run"
user_dir 0700 "$HOME_DIR/.claude" "$HOME_DIR/.claude/skills" "$HOME_DIR/Source"
install -d -o root -g root -m 0700 "$ETC"
if [ ! -f "$ENV_FILE" ]; then
  cat >"$ENV_FILE" <<'ENV'
# Taskdesk server secrets. root:root 0600; systemd reads it for taskdesk.service. Restart the service after a change:
#   sudo systemctl restart taskdesk
# Claude accounts: one long-lived token per account from `claude setup-token` (run it as the taskdesk user, signed in
# to that account in the browser). LABEL: letters, digits, _. New tasks use the first (or the one picked in ⇧A); at a
# usage limit Taskdesk moves new tasks to the next account (TASKDESK_ACCOUNT_AUTOSWITCH=off turns that off).
# TASKDESK_ACCOUNT_WORK_TOKEN=
# TASKDESK_ACCOUNT_WORK_EMAIL=you@example.com
# TASKDESK_ACCOUNT_WORK_PLAN=Team
# TASKDESK_ACCOUNT_PERSONAL_TOKEN=
# TASKDESK_ACCOUNTS=WORK,PERSONAL   (optional order, commas or spaces, any case; else alphabetical)
# With only one account, CLAUDE_CODE_OAUTH_TOKEN= works too.
# The name `tailscale serve` forwards, for example taskdesk.example-tailnet.ts.net (comma list):
TASKDESK_PUBLIC_HOSTS=
# The server browser (⇧B): Chrome with saved sign-ins for agents and the live view. On by default.
# TASKDESK_BROWSER=off                  (no server browser)
# TASKDESK_BROWSER_PROFILES=default      (more profiles, comma list: agents get browser_<name>)
# Where the server browser appears to be (an exit from scripts/server/browser-exit.sh; SETUP.md "Server browser"):
# TASKDESK_BROWSER_PROXY=socks5://127.0.0.1:25344
# TASKDESK_BROWSER_EXITS=careful=http://127.0.0.1:25346
# TASKDESK_BROWSER_TZ=Europe/Berlin
# TASKDESK_BROWSER_LANG=de-DE
# Speech to text works without a key (whisper.cpp on this server). Faster and better with OpenAI's speech to text:
# TASKDESK_SECRET_OPENAI_KEY=
# Protected connectors (sign-in only on the iPhone; SETUP.md "Protected connectors"):
# TASKDESK_VAULT_GOOGLE_CLIENT_ID=
# TASKDESK_VAULT_MICROSOFT_CLIENT_ID=
# Push notifications for the iPhone app: sudo ./scripts/push-key.sh writes TASKDESK_SECRET_APNS_KEY and its ids.
# Provider and Linear keys, by the key name Taskdesk shows (⇧A):
# TASKDESK_SECRET_OPENROUTER_API_KEY=
# TASKDESK_SECRET_LINEAR_API_KEY=
ENV
fi
chown root:root "$ENV_FILE"
chmod 0600 "$ENV_FILE"
ok "$USER_NAME, $BASE/{app,data,work,repos}, $ENV_FILE (0600)"

# Claude Code downloads in the background while the app builds; the Claude Code step below waits for it.
claude_job() {
  if [ ! -x "$HOME_DIR/.local/bin/claude" ]; then
    as_user bash -c 'curl -fsSL https://claude.ai/install.sh | bash' >/dev/null
  fi
  [ -x "$HOME_DIR/.local/bin/claude" ] || { echo "Claude Code did not install to $HOME_DIR/.local/bin/claude." >&2; return 1; }
  # The version every task runs (deploy/claude-code-version, bumped with the SDK by the weekly Claude Code check): the
  # SDK and the binary move together, and nothing younger than 3 days goes in (CLAUDE.md, supply chain).
  local want have_v
  want="$(tr -d '[:space:]' < "$ROOT/deploy/claude-code-version" 2>/dev/null || true)"
  have_v="$(as_user "$HOME_DIR/.local/bin/claude" --version 2>/dev/null | awk '{print $1}')"
  if [ -n "$want" ] && [ "$want" != "$have_v" ]; then
    as_user "$HOME_DIR/.local/bin/claude" install "$want" >/dev/null 2>&1 || warn "Claude Code $want did not install; tasks stay on $have_v."
  fi
  return 0
}
bg_start claude claude_job

step "Taskdesk app in $APP"
if [ "$ROOT" != "$APP" ]; then
  rsync -a --delete --exclude node_modules --exclude dist --exclude dist.next --exclude dist.old \
    --exclude 'skills/ui-walkthrough/node_modules' "$ROOT/" "$APP/"
  chown -R "$USER_NAME:$USER_NAME" "$APP"
fi
# The ui-walkthrough skill's packages first (small), so Playwright's Chromium (about 170 MB) downloads in the background
# while the app installs and builds; its step below waits for it.
SKILL="$HOME_DIR/.claude/skills/ui-walkthrough"
if [ -e "$SKILL" ] && [ "$(readlink "$SKILL" 2>/dev/null)" != "$APP/skills/ui-walkthrough" ]; then
  ok "ui-walkthrough: the copy in $SKILL stays"
else
  ln -sfn "$APP/skills/ui-walkthrough" "$SKILL"
  chown -h "$USER_NAME:$USER_NAME" "$SKILL"
  if [ ! -f "$APP/skills/ui-walkthrough/node_modules/.package-lock.json" ] || [ "$APP/skills/ui-walkthrough/package.json" -nt "$APP/skills/ui-walkthrough/node_modules/.package-lock.json" ]; then
    (cd "$APP/skills/ui-walkthrough" && as_user npm install --silent --no-audit --no-fund)
  fi
fi
PW_STAMP="$HOME_DIR/.cache/ms-playwright/.taskdesk-ui-walkthrough.sha256"
PW_WANT="$(sha256sum "$APP/skills/ui-walkthrough/package-lock.json" "$APP/skills/ui-walkthrough/package.json" 2>/dev/null | sha256sum | cut -d' ' -f1 || true)"
PW_READY=0
if [ -n "$PW_WANT" ] && [ "$(cat "$PW_STAMP" 2>/dev/null || true)" = "$PW_WANT" ] && compgen -G "$HOME_DIR/.cache/ms-playwright/chromium-*" >/dev/null; then
  PW_READY=1
fi
chromium_job() { [ "$PW_READY" = 1 ] && return 0; cd "$APP/skills/ui-walkthrough" && as_user npx --yes playwright install chromium >/dev/null; }
bg_start chromium chromium_job
# The exact Go of mesh/go.mod for the native helpers (Service step), downloaded now: native_install finds it there.
GO_CACHE=/var/cache/taskdesk-go
go_job() (ROOT="$APP" TASKDESK_GO_CACHE="$GO_CACHE" XDG_CACHE_HOME="$GO_CACHE"; . "$APP/scripts/mesh-go.sh"; mesh_go_bin)
bg_start go go_job
# Build next to the live dist/ and swap it in at once: the running service never serves a half-written build.
(cd "$APP" && as_user pnpm install --frozen-lockfile --silent && as_user pnpm exec vite build --outDir ../dist.next --emptyOutDir >/dev/null)
rm -rf "$APP/dist.old"
if [ -d "$APP/dist" ]; then mv "$APP/dist" "$APP/dist.old"; fi
mv "$APP/dist.next" "$APP/dist"
rm -rf "$APP/dist.old"
ok "installed and built"
# Speech to text (whisper.cpp built from a pinned release and its models, each checked by SHA-256:
# scripts/server/dictation.sh, also what "Install local dictation" in the app runs as root, through
# deploy/taskdesk-dictation.{path,service} below) builds and downloads in the background from here on; started after
# the app's build, so the two compilers never share the memory of a small server. Its step below waits for it.
# Not by default: on a machine without a fast GPU the model is far too slow (the CPU stays full, voice messages break
# off). People use speech to text on their own device (Apple Speech on a Mac or iPhone), a cloud key, or a local model
# that fits this machine from Settings › Voice. WITH_DICTATION=1 builds whisper.cpp as before.
dictation_job() { TASKDESK_USER="$USER_NAME" TASKDESK_HOME="$HOME_DIR" "$ROOT/scripts/server/dictation.sh" build; }
[ "${WITH_DICTATION:-0}" != 1 ] || bg_start dictation dictation_job
# The Codex CLI of that lockfile, shared root-owned, so every person runs Codex as themselves (OpenAI Codex engine).
"$APP/scripts/install-codex.sh" "$APP" | sed 's/^/  /' || warn "Codex CLI not installed: the OpenAI Codex provider stays off on this server"
# Claude Code of the same lockfile, shared root-owned the same way: a new person runs it as themselves, with nothing
# installed in their home (add-person.sh installs no engine; people added before keep their own ~/.local/bin/claude).
"$APP/scripts/install-claude.sh" "$APP" | sed 's/^/  /' || warn "Claude Code not installed for everyone: new people get no Claude engine until it is"

step "Kit (connectors, gateway, keys, accounts) in /opt/taskdesk/kit"
# One copy for every person's user: root-owned and readable, updated with every deploy. Each person's own files stay
# in their ~/.config/taskdesk; scripts/person-gateway.sh sets up each user in $ETC/kit.people (one td-* per line)
# on every run.
KIT_DIR=/opt/taskdesk/kit
install -d -o root -g root -m 0755 /opt/taskdesk "$KIT_DIR"
# Count only content changes (a file sent, a new link or folder, a deletion): owner, group, mode and time differences
# are not new kit code. Counting them restarted every gateway on every deploy, and running sessions lost their
# connectors ("failed").
kit_changes="$(rsync -rlpt --checksum --delete --chown=root:root --chmod=u+rwX,go+rX,go-w --itemize-changes \
  --exclude test --exclude '.DS_Store' "$APP/kit/" "$KIT_DIR/" | grep -cE '^(>|c|\*deleting)' || true)"
chown -R root:root "$KIT_DIR"
chmod -R u+rwX,go+rX,go-w "$KIT_DIR"
ln -sfn "$KIT_DIR/bin/taskdesk" /usr/local/bin/taskdesk
install -m 0644 "$APP/deploy/taskdesk-gateway@.service" /etc/systemd/system/taskdesk-gateway@.service
# Heavy-job slots (server/heavy.ts, kit/bin/heavy-slot): one folder every person's user can lock in, made again at
# every boot. Sticky, and root makes the slot files (people only open them to read, for flock), so no user can plant a
# file or symlink another person's shell would write to. 32 slots at most (heavySlots).
{
  echo 'd /run/lock/taskdesk-heavy 1777 root root -'
  for i in $(seq 1 32); do echo "f /run/lock/taskdesk-heavy/slot.$i 0444 root root -"; done
} >/etc/tmpfiles.d/taskdesk-heavy.conf
find /run/lock/taskdesk-heavy -maxdepth 1 -name 'slot.*' ! -user root -delete 2>/dev/null || true
systemd-tmpfiles --create /etc/tmpfiles.d/taskdesk-heavy.conf 2>/dev/null || {
  install -d -m 1777 /run/lock/taskdesk-heavy
  for i in $(seq 1 32); do install -m 0444 /dev/null "/run/lock/taskdesk-heavy/slot.$i"; done
}
chmod 1777 /run/lock/taskdesk-heavy
ok "kit in $KIT_DIR ($kit_changes changed), taskdesk on the PATH"
if systemd_up; then
  systemctl daemon-reload
  # Each person: old settings moved, `taskdesk` linked, gateway on. Before the restart below, so it starts on the
  # moved files.
  if [ -f "$ETC/kit.people" ]; then
    while IFS= read -r u; do
      [[ $u =~ ^td-[a-z0-9-]+$ ]] || continue
      "$APP/scripts/person-gateway.sh" "$u" || warn "Taskdesk for $u: see above"
    done <"$ETC/kit.people"
  fi
  # Single person: the agents run as $USER_NAME and use its own gateway (its ~/.config/taskdesk/gateway.json). It runs
  # as taskdesk-gateway@$USER_NAME too, so it comes back after a restart or a reboot like every person's gateway.
  # Never on a server with several people: there the service user must not run connector code (it reads every
  # person's data), and its gateway.json would hold the first person's port.
  if [ -f "$HOME_DIR/.config/taskdesk/gateway.json" ] && [ ! -f "$DROPIN" ] && [ "${TASKDESK_MULTIPLAYER:-}" != 1 ] \
    && [ ! -f "$DATA/people.json" ]; then
    "$APP/scripts/person-gateway.sh" "$USER_NAME" || warn "Taskdesk for $USER_NAME: see above"
  fi
  # New kit code: the running gateways load it with a restart (a few seconds without connectors).
  if [ "$kit_changes" != 0 ]; then
    for gu in $(systemctl list-units --plain --no-legend --state=active 'taskdesk-gateway@*' | awk '{print $1}'); do
      systemctl restart "$gu" && ok "$gu restarted (new kit)"
    done
  fi
fi

step "Headless Chromium (ui-walkthrough skill) and its system libraries"
# Playwright runs its own `apt-get update`, so a package mirror in the middle of a sync fails it too: try again, and
# keep the system libraries of an earlier install when it still fails. Once installed for the current lockfile, skip apt.
deps_ok=0
if [ "$PW_READY" = 1 ]; then
  deps_ok=1
else
  for try in 1 2 3 4; do
    wait_apt
    if (cd "$APP/skills/ui-walkthrough" && npx --yes playwright install-deps chromium >/dev/null); then deps_ok=1; break; fi
    [ "$try" -lt 4 ] && { warn "Playwright's system libraries: apt failed (a package mirror out of sync?), try $((try + 1)) of 4 in 30s"; sleep 30; }
  done
fi
if [ "$deps_ok" != 1 ]; then
  compgen -G "$HOME_DIR/.cache/ms-playwright/chromium-*" >/dev/null || fail "Playwright's system libraries could not be installed (see above)"
  warn "Playwright's system libraries not updated this time: the ones from the last install stay"
fi
bg_wait chromium || fail "Playwright's Chromium did not download (see above)"
if [ "$deps_ok" = 1 ] && [ -n "$PW_WANT" ] && compgen -G "$HOME_DIR/.cache/ms-playwright/chromium-*" >/dev/null; then
  printf '%s\n' "$PW_WANT" >"$PW_STAMP" && chown "$USER_NAME:$USER_NAME" "$PW_STAMP" 2>/dev/null || true
fi
ok "Playwright Chromium and its system libraries"

step "Server browser (Chrome for the agents and the live view)"
# The fonts came with the system packages; Google Chrome's .deb downloaded in the background since then.
if [ "$ARCH" = amd64 ]; then
  if [ -n "$CHROME_DEB" ]; then
    bg_wait chrome || fail "Google Chrome did not download (see above)"
    apt_get install -y -qq "$CHROME_DEB" >/dev/null
    rm -f "$CHROME_DEB"
  fi
  ok "$(google-chrome-stable --version)"
else
  ok "no Google Chrome for $ARCH: the server browser uses Playwright's Chromium"
fi
# No browser sign-in: a Google sign-in on a web page (an agent's or the live view's) must not open Chrome's "Sign in to
# Chrome?" or "managed profile" dialogs. They are native windows over the whole browser window, so every real click
# (realinput.ts) lands on them and no tab can be used until someone closes them. Web sign-ins still work.
for POLICY_DIR in /etc/opt/chrome/policies/managed /etc/chromium/policies/managed; do
  mkdir -p "$POLICY_DIR"
  printf '{ "BrowserSignin": 0 }\n' > "$POLICY_DIR/taskdesk.json"
done
ok "browser sign-in off (no sign-in dialogs over the server browser)"
# Ubuntu 24.04 lets only programs with an AppArmor profile use user namespaces, which Chrome's sandbox needs. Without one
# Chrome would have to run with --no-sandbox; this profile keeps the sandbox on (it only grants userns).
if [ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] && [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" = 1 ] && have apparmor_parser; then
  AA=/etc/apparmor.d/taskdesk-chrome
  AA_PATHS=("$HOME_DIR/.cache/ms-playwright/chromium-*/chrome-linux*/chrome")
  # Google's .deb may bring its own profile for /opt/google/chrome/chrome; two profiles for one path would clash.
  if [ -x /opt/google/chrome/chrome ] && ! grep -rlsq --exclude=taskdesk-chrome '/opt/google/chrome/chrome' /etc/apparmor.d; then AA_PATHS+=(/opt/google/chrome/chrome); fi
  {
    echo "# Written by Taskdesk's install-server.sh: Chrome's sandbox needs user namespaces (Ubuntu 24.04 restricts them)."
    echo 'abi <abi/4.0>,'
    echo 'include <tunables/global>'
    i=0
    for p in "${AA_PATHS[@]}"; do
      echo "profile taskdesk-chrome-$i $p flags=(unconfined) {"
      echo '  userns,'
      echo "  include if exists <local/taskdesk-chrome-$i>"
      echo '}'
      i=$((i + 1))
    done
  } >"$AA.new"
  if ! cmp -s "$AA.new" "$AA" 2>/dev/null; then mv "$AA.new" "$AA"; else rm -f "$AA.new"; fi
  apparmor_parser -r "$AA" && ok "AppArmor: Chrome may use its sandbox ($AA)" || warn "AppArmor profile $AA did not load: the server browser falls back to no sandbox only if you set TASKDESK_BROWSER_SANDBOX=0"
fi

step "1Password CLI (website logins)"
bg_wait op || warn "1Password CLI not installed: website logins from 1Password stay off"

step "Bitwarden CLI and keepassxc-cli (website logins from Bitwarden or KeePass)"
bg_wait bw || warn "Bitwarden CLI not installed: website logins from Bitwarden stay off"
if have keepassxc-cli; then ok "keepassxc-cli there"; else warn "keepassxc-cli not installed: website logins from KeePass stay off"; fi

step "Antigravity CLI (Google Antigravity engine)"
bg_wait agy || warn "Antigravity CLI not installed: the Google Antigravity provider stays off"

step "Claude Code CLI"
bg_wait claude || fail "Claude Code did not install (see above)."
ok "Claude Code $(as_user "$HOME_DIR/.local/bin/claude" --version 2>/dev/null | head -1)"

step "Speech to text"
if [ "${WITH_DICTATION:-0}" != 1 ]; then
  info "skipped: speech to text runs on each person's device or with a cloud key (Settings › Voice); WITH_DICTATION=1 builds whisper.cpp here"
else
  bg_wait dictation || true
fi

if [ "${WITH_LIMITS:-0}" = 1 ]; then
  step "Memory limits (WITH_LIMITS=1)"
  rc=0
  "$APP/scripts/server/limits.sh" 2>&1 | sed 's/^/  /' || rc=${PIPESTATUS[0]}
  [ "$rc" = 0 ] || warn "scripts/server/limits.sh failed (see above)"
fi

if [ "${CPU_PRIORITY:-1}" != 0 ]; then
  step "CPU priority"
  rc=0
  "$APP/scripts/server/cpu.sh" 2>&1 | sed 's/^/  /' || rc=${PIPESTATUS[0]}
  [ "$rc" = 0 ] || warn "scripts/server/cpu.sh failed (see above)"
fi

step "Service"
install -m 0644 "$APP/deploy/taskdesk.service" "$UNIT"
# The unix sockets (TASKDESK_SOCKET for tailscale serve, TASKDESK_ADMIN_SOCKET for scripts). Set once; a value already
# in the env file stays. The service makes them in /run/taskdesk (RuntimeDirectory, below).
SOCK_DIR=/run/taskdesk
if [ "${TASKDESK_SOCKETS:-1}" != 0 ]; then
  for kv in "TASKDESK_SOCKET=$SOCK_DIR/http.sock" "TASKDESK_ADMIN_SOCKET=$SOCK_DIR/admin.sock"; do
    if ! grep -q "^${kv%%=*}=" "$ENV_FILE"; then
      echo "$kv" >>"$ENV_FILE"
      ok "$ENV_FILE: $kv"
    fi
  done
fi
# Small Go programs of native/go (the session relay, the connectors' exec helper), built with the exact Go of
# mesh/go.mod (downloaded once, checked against its SHA-256 in scripts/mesh-go.sh) and swapped in by a rename, so a
# running copy is never written over. A failed build only warns: the wrapper and the kit then use their Node versions.
native_install() {
  local name=$1 cache=/var/cache/taskdesk-go tmp
  if [ -z "${NATIVE_GO:-}" ]; then
    # Downloaded in the background since the app step; a failed download is tried once more right here.
    bg_wait go || warn "Go did not download in the background (see above): trying again"
    NATIVE_GO=$( (export ROOT="$APP" TASKDESK_GO_CACHE="$cache" XDG_CACHE_HOME="$cache"; . "$APP/scripts/mesh-go.sh"; mesh_go_bin >&2; echo "$GO") ) || NATIVE_GO=none
  fi
  [ "$NATIVE_GO" != none ] && [ -x "$NATIVE_GO" ] || { warn "no Go for $name: the Node version stays in use"; return 0; }
  tmp=$(mktemp /usr/local/libexec/.$name.XXXXXX) log=$(mktemp)
  if (cd "$APP/native/go" && GOTOOLCHAIN=local GOWORK=off GOFLAGS=-mod=readonly GOCACHE="$cache/build" GOPATH="$cache/gopath" CGO_ENABLED=0 \
      "$NATIVE_GO" build -trimpath -buildvcs=false -ldflags='-s -w' -o "$tmp" "./cmd/$name") >"$log" 2>&1; then
    if cmp -s "$tmp" "/usr/local/libexec/$name"; then rm -f "$tmp"; ok "/usr/local/libexec/$name (Go, unchanged)"
    elif chown root:root "$tmp" && chmod 0755 "$tmp" && mv -f "$tmp" "/usr/local/libexec/$name"; then ok "/usr/local/libexec/$name (Go)"
    else rm -f "$tmp"; warn "could not install $name"; fi
  else
    rm -f "$tmp"; tail -n 5 "$log" >&2
    if [ -x "/usr/local/libexec/$name" ]; then warn "could not build $name: the one built before stays in use"
    else warn "could not build $name: the Node version stays in use"; fi
  fi
  rm -f "$log"
}
install -d -m 0755 /usr/local/libexec
# `taskdesk run` hands each local connector over to it, so no Node process stays in front of the server (kit/lib/connectors.mjs).
native_install taskdesk-exec

SOCKCONF="$(dirname "$DROPIN")/socket.conf"
MP="${TASKDESK_MULTIPLAYER:-}"
if [ "$MP" = 1 ] || { [ -z "$MP" ] && [ -f "$DROPIN" ]; }; then
  # The wrapper, its sudoers rule and the Keychain look-alike (only for several people).
  install -d -m 0755 /usr/local/libexec
  install -m 0755 -o root -g root "$APP/deploy/taskdesk-as" /usr/local/libexec/taskdesk-as
  # The relay that keeps a session alive while the service restarts (a deploy); the wrapper runs it as the person.
  install -m 0755 -o root -g root "$APP/deploy/taskdesk-relay.mjs" /usr/local/libexec/taskdesk-relay.mjs
  # The same relay in Go (the wrapper prefers it: a few MB per session instead of ~110 MB of Node).
  native_install taskdesk-relay
  install -m 0755 -o root -g root "$APP/deploy/security-shim" /usr/local/bin/security
  visudo -cqf "$APP/deploy/sudoers-taskdesk-as" || fail "deploy/sudoers-taskdesk-as does not pass visudo"
  install -m 0440 -o root -g root "$APP/deploy/sudoers-taskdesk-as" /etc/sudoers.d/taskdesk-as
  visudo -cq || { rm -f /etc/sudoers.d/taskdesk-as; fail "sudoers check failed with taskdesk-as: removed it again"; }
  [ -f "$PEOPLE_ALLOW" ] || install -m 0644 -o root -g root /dev/null "$PEOPLE_ALLOW"
  ok "wrapper /usr/local/libexec/taskdesk-as, /etc/sudoers.d/taskdesk-as, /usr/local/bin/security"
  # The td-* users: the wrapper's allow list, else every /home/td-*. ReadWritePaths takes no globs; "-" skips a missing home.
  TD_USERS=()
  if [ -f "$PEOPLE_ALLOW" ]; then
    while IFS= read -r u; do [[ $u =~ ^td-[a-z0-9-]+$ ]] && TD_USERS+=("$u"); done <"$PEOPLE_ALLOW"
  else
    for h in /home/td-*; do [ -d "$h" ] && TD_USERS+=("$(basename "$h")"); done
  fi
  RW=""
  for u in "${TD_USERS[@]}"; do RW="$RW -/home/$u"; done
  # Incognito tasks (server/incognito.ts): the wrapper keeps their boxes here. The service calls the wrapper from its
  # own mount namespace, where /var is read-only (ProtectSystem=strict): without this path no box can be made.
  BOXES=/var/lib/tdx
  install -d -m 0711 -o root -g root "$BOXES"
  RW="$RW $BOXES"
  # Each task's own /tmp and /var/tmp (taskdesk-as --tmp, issue #1141): the wrapper makes them here, the same way.
  TASK_TMP=/var/lib/taskdesk-tmp
  install -d -m 0700 -o root -g root "$TASK_TMP"
  RW="$RW $TASK_TMP"
  # Other sign-ins of Antigravity (the wrapper's --account): one root-owned folder per person, each sign-in the person's own.
  ACCOUNTS=/var/lib/taskdesk-accounts
  install -d -m 0711 -o root -g root "$ACCOUNTS"
  RW="$RW $ACCOUNTS"
  install -d -m 0755 "$(dirname "$DROPIN")"
  cat >"$DROPIN.new" <<CONF
# Written by Taskdesk's install-server.sh (TASKDESK_MULTIPLAYER=1). Agents run as each person's td-* user through
# sudo -n /usr/local/libexec/taskdesk-as, which needs the setuid bit of sudo: NoNewPrivileges must be off.
[Service]
NoNewPrivileges=no
RuntimeDirectory=taskdesk
RuntimeDirectoryMode=0750
${RW:+ReadWritePaths=${RW# }}
CONF
  if ! cmp -s "$DROPIN.new" "$DROPIN" 2>/dev/null; then mv "$DROPIN.new" "$DROPIN"; else rm -f "$DROPIN.new"; fi
  ok "multiplayer drop-in $DROPIN (${#TD_USERS[@]} td-* users)"
  [ ${#TD_USERS[@]} -gt 0 ] || warn "no td-* users yet: run this script again after adding them"
elif [ "$MP" = 0 ] && [ -f "$DROPIN" ]; then
  rm -f "$DROPIN"
  ok "multiplayer drop-in removed"
fi
# Single-user: the sockets' folder alone (the multiplayer drop-in has it already; RuntimeDirectory= twice would clash).
if [ -f "$DROPIN" ]; then
  rm -f "$SOCKCONF"
elif grep -Eq "^TASKDESK_(ADMIN_)?SOCKET=$SOCK_DIR/" "$ENV_FILE"; then
  install -d -m 0755 "$(dirname "$DROPIN")"
  printf '%s\n' "# Written by Taskdesk's install-server.sh: the folder of TASKDESK_SOCKET and TASKDESK_ADMIN_SOCKET." \
    '[Service]' 'RuntimeDirectory=taskdesk' 'RuntimeDirectoryMode=0750' >"$SOCKCONF.new"
  if ! cmp -s "$SOCKCONF.new" "$SOCKCONF" 2>/dev/null; then mv "$SOCKCONF.new" "$SOCKCONF"; else rm -f "$SOCKCONF.new"; fi
fi
if systemd_up; then
  systemctl daemon-reload
  # The server browser's host (server/browserhost.ts): Chrome runs there, so restarting taskdesk below keeps the open
  # tabs and sign-ins. It restarts only when its own code or unit changed (that closes the browsers once).
  install -m 0644 "$APP/deploy/taskdesk-browser.service" /etc/systemd/system/taskdesk-browser.service
  systemctl daemon-reload
  systemctl enable taskdesk-browser >/dev/null 2>&1
  BSTAMP="$ETC/running-browserhost.sha256"
  BHASH="$(cd "$APP" && sha256sum server/browserhost.ts server/browserproxy.ts deploy/taskdesk-browser.service | sha256sum | cut -d' ' -f1)"
  if ! systemctl is-active --quiet taskdesk-browser; then
    systemctl restart taskdesk-browser && echo "$BHASH" >"$BSTAMP" && ok "taskdesk-browser started"
  elif [ "$BHASH" != "$(cat "$BSTAMP" 2>/dev/null)" ]; then
    systemctl restart taskdesk-browser && echo "$BHASH" >"$BSTAMP" && ok "taskdesk-browser restarted (its code changed: the server browser starts fresh)"
  else
    ok "taskdesk-browser keeps running (the server browser's tabs stay open)"
  fi
  for _ in $(seq 1 20); do [ -S "$DATA/browser/host.sock" ] && break; sleep 0.25; done
  # Published pages (scripts/server/pages.sh, server/pagesd.ts): kept up to date once set up; restarted only when
  # its code or unit changed.
  if [ -f "$ETC/pages.conf" ]; then
    PSTAMP="$ETC/running-pages.sha256"
    PHASH="$(cd "$APP" && sha256sum server/pagesd.ts deploy/taskdesk-pages.service | sha256sum | cut -d' ' -f1)"
    prestart=0
    [ "$PHASH" != "$(cat "$PSTAMP" 2>/dev/null)" ] && prestart=1
    if RESTART=$prestart "$APP/scripts/server/pages.sh" >/dev/null; then
      echo "$PHASH" >"$PSTAMP"
      ok "taskdesk-pages up to date"
    else
      warn "scripts/server/pages.sh failed: published pages may be down (run it by hand to see why)"
    fi
  fi
  systemctl enable taskdesk >/dev/null 2>&1
  # Restart only when what the service runs changed: server/, the web/ and kit/ files it imports
  # (scripts/service-files.mjs), native/, its packages, the unit and drop-ins. A change to the web UI only needs the new
  # build above: the open web UI reloads itself and working tasks keep running (like `pnpm watch` on a Mac). The stamp
  # is written after a restart, so an install that failed before it restarts next time. When the list of imported files
  # cannot be made, it restarts. RESTART=1 restarts always, RESTART=0 never.
  STAMP="$ETC/running-server.sha256"
  # shellcheck source=scripts/update-channel.sh
  . "$APP/scripts/update-channel.sh"
  shared_ok=1
  td_service_files "$APP" || shared_ok=0
  SERVER_HASH="$(cd "$APP" && { find server native deploy/taskdesk.service package.json pnpm-lock.yaml ${TD_SERVICE_FILES[@]+"${TD_SERVICE_FILES[@]}"} -type f -print0 2>/dev/null || true; \
    find "$(dirname "$DROPIN")" -name '*.conf' -print0 2>/dev/null || true; } | sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)"
  restart=0
  [ "$SERVER_HASH" != "$(cat "$STAMP" 2>/dev/null)" ] && restart=1
  [ "$shared_ok" = 1 ] || restart=1
  systemctl is-active --quiet taskdesk || restart=1
  case "${RESTART:-}" in 1) restart=1 ;; 0) restart=0 ;; esac
  if [ "$restart" = 1 ]; then
    systemctl restart taskdesk
    echo "$SERVER_HASH" >"$STAMP"
  else
    ok "only the web UI changed: no restart, working tasks keep running (the open web UI reloads on the new build)"
  fi
  # Any HTTP answer means it runs (with several people /api/settings answers 403 without a person's identity).
  answers() { [ "$(curl -s -o /dev/null -w '%{http_code}' -H 'x-taskdesk: 1' "http://127.0.0.1:$PORT/api/settings")" != 000 ]; }
  for _ in $(seq 1 30); do
    answers && break
    sleep 1
  done
  answers && ok "taskdesk.service runs on http://127.0.0.1:$PORT" \
    || warn "taskdesk.service did not answer yet: journalctl -u taskdesk -n 50"
  [ -n "$DEPLOY_HEAD" ] && echo "$DEPLOY_HEAD" >"$DEPLOYED_FILE"
else
  warn "No systemd here: unit installed to $UNIT but not started. Start by hand (as $USER_NAME):"
  echo "      cd $APP && TASKDESK_MODE=server TASKDESK_DATA=$DATA node server/index.ts"
fi

step "Automatic updates"
# A timer runs scripts/update-server.sh --auto every 5 minutes as root, and at once when an admin asks in the app (the
# service leaves $DATA/update/now; the path unit starts the update). So after this one install as root, every later
# update goes through Taskdesk: nobody needs a root shell, and the service itself never gets root.
# It updates a root-owned deploy checkout: this one when root owns it (bootstrap.sh: /opt/taskdesk-deploy), else a
# clone of its origin in /opt/taskdesk-deploy (a person's own clone and its branches are never touched).
# TASKDESK_AUTO_UPDATE=0 turns the timer off (the app's switch only pauses it; Update now still works then).
UPD_UNIT=/etc/systemd/system/taskdesk-update.service
UPD_STATE=/var/lib/taskdesk-update
if ! systemd_up; then
  warn "no systemd: no automatic updates (update by hand: sudo $ROOT/scripts/update-server.sh)"
elif [ "${TASKDESK_AUTO_UPDATE:-1}" = 0 ]; then
  systemctl disable --now taskdesk-update.timer taskdesk-update.path >/dev/null 2>&1 || true
  ok "automatic updates off (TASKDESK_AUTO_UPDATE=0); update by hand: sudo $ROOT/scripts/update-server.sh"
else
  UPD_DIR=""
  if [ "$ROOT" != "$APP" ] && git -c safe.directory="$ROOT" -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
    if [ "$(stat -c %U "$ROOT")" = root ]; then
      UPD_DIR="$ROOT"
    else
      UPD_DIR=/opt/taskdesk-deploy
      ORIGIN_URL="$(git -c safe.directory="$ROOT" -C "$ROOT" remote get-url origin 2>/dev/null || true)"
      dg() { git -c safe.directory="$UPD_DIR" -C "$UPD_DIR" "$@"; }
      if [ ! -d "$UPD_DIR/.git" ] && [ -n "$ORIGIN_URL" ]; then
        GIT_TERMINAL_PROMPT=0 git clone --quiet "$ORIGIN_URL" "$UPD_DIR" 2>/dev/null || { rm -rf "$UPD_DIR"; UPD_DIR=""; }
      fi
      if [ -n "$UPD_DIR" ] && [ -n "$DEPLOY_HEAD" ]; then
        # The deploy clone stands on what was just installed, so the next update starts from there.
        if dg cat-file -e "$DEPLOY_HEAD^{commit}" 2>/dev/null || GIT_TERMINAL_PROMPT=0 dg fetch --quiet origin 2>/dev/null; then
          dg checkout --quiet --detach "$DEPLOY_HEAD" 2>/dev/null || true
        fi
      fi
      [ -n "$UPD_DIR" ] || warn "could not clone $ORIGIN_URL to /opt/taskdesk-deploy without a login (a private fork?): no automatic updates"
    fi
  else
    warn "$ROOT is not a git checkout: no automatic updates (install from a clone, e.g. /opt/taskdesk-deploy)"
  fi
  if [ -n "$UPD_DIR" ]; then
    install -d -m 0755 -o root -g root "$UPD_STATE"
    user_dir 0750 "$DATA/update"
    sed "s#@CHECKOUT@#$UPD_DIR#g" "$APP/deploy/taskdesk-update.service" >"$UPD_UNIT"
    sed "s#@DATA@#$DATA#g" "$APP/deploy/taskdesk-update.path" >/etc/systemd/system/taskdesk-update.path
    install -m 0644 "$APP/deploy/taskdesk-update.timer" /etc/systemd/system/taskdesk-update.timer
    chmod 0644 "$UPD_UNIT" /etc/systemd/system/taskdesk-update.path
    systemctl daemon-reload
    systemctl enable --now taskdesk-update.timer taskdesk-update.path >/dev/null 2>&1 \
      && ok "automatic updates every 5 minutes from $UPD_DIR (channel $(cat "$ETC/update-channel" 2>/dev/null || echo stable)); Update now in the app (⇧U)" \
      || warn "could not start taskdesk-update.timer: systemctl status taskdesk-update.timer"
  fi
fi

step "Adding people from the app"
# Settings › Team (server/addperson.ts) leaves a request in $DATA/people/request.json; the path unit starts
# scripts/server/people-request.sh as root from the root-owned deploy checkout (like the updates above), which runs
# add-person.sh and this script again, and writes /var/lib/taskdesk-people/status.json. Several people only.
if ! systemd_up; then
  info "no systemd: add people by hand with scripts/add-person.sh"
elif [ -n "${UPD_DIR:-}" ] && { [ "${TASKDESK_MULTIPLAYER:-}" = 1 ] || [ -f "$DROPIN" ]; }; then
  install -d -m 0750 -o root -g taskdesk /var/lib/taskdesk-people
  user_dir 0750 "$DATA/people"
  sed -e "s#@CHECKOUT@#$UPD_DIR#g" -e "s#@DATA@#$DATA#g" "$APP/deploy/taskdesk-people.service" >/etc/systemd/system/taskdesk-people.service
  sed "s#@DATA@#$DATA#g" "$APP/deploy/taskdesk-people.path" >/etc/systemd/system/taskdesk-people.path
  chmod 0644 /etc/systemd/system/taskdesk-people.service /etc/systemd/system/taskdesk-people.path
  systemctl daemon-reload
  systemctl enable --now taskdesk-people.path >/dev/null 2>&1 \
    && ok "an admin can add people from the app (Settings › Team)" \
    || warn "could not start taskdesk-people.path: systemctl status taskdesk-people.path"
fi

step "Security hardening from the app"
# The setup item "Server security" (and POST /api/server-security) leaves a plain word in $DATA/security/request; the
# path unit starts scripts/server/secure.sh as root from the root-owned deploy checkout (like the updates above), which
# runs harden.sh, closes public SSH only when a private way in works, and writes /var/lib/taskdesk-security/status.json.
if ! systemd_up; then
  info "no systemd: run sudo $ROOT/scripts/server/secure.sh apply by hand"
elif [ -n "${UPD_DIR:-}" ]; then
  install -d -m 0755 -o root -g root /var/lib/taskdesk-security
  user_dir 0750 "$DATA/security"
  sed -e "s#@CHECKOUT@#$UPD_DIR#g" -e "s#@DATA@#$DATA#g" "$APP/deploy/taskdesk-security.service" >/etc/systemd/system/taskdesk-security.service
  sed "s#@DATA@#$DATA#g" "$APP/deploy/taskdesk-security.path" >/etc/systemd/system/taskdesk-security.path
  chmod 0644 /etc/systemd/system/taskdesk-security.service /etc/systemd/system/taskdesk-security.path
  systemctl daemon-reload
  systemctl enable --now taskdesk-security.path >/dev/null 2>&1 \
    && ok "security hardening can be started from the app (setup item Server security)" \
    || warn "could not start taskdesk-security.path: systemctl status taskdesk-security.path"
  # The app shows the state from the first look on.
  [ -f /var/lib/taskdesk-security/status.json ] || "$UPD_DIR/scripts/server/secure.sh" check >/dev/null 2>&1 || true
else
  info "no root-owned deploy checkout: the app cannot start the hardening; run sudo $ROOT/scripts/server/secure.sh apply by hand"
fi

step "Speech to text from the app"
# "Install local dictation" (Settings › Sessions, POST /api/server-dictation) leaves the word `install` in
# $DATA/dictation/request; the path unit starts scripts/server/dictation.sh as root from the root-owned deploy checkout,
# which builds whisper.cpp, downloads the model, sets TASKDESK_DICTATION=1 and writes /var/lib/taskdesk-dictation/status.json.
if ! systemd_up; then
  info "no systemd: run sudo $ROOT/scripts/server/dictation.sh install by hand"
elif [ -n "${UPD_DIR:-}" ]; then
  install -d -m 0755 -o root -g root /var/lib/taskdesk-dictation
  user_dir 0750 "$DATA/dictation"
  sed -e "s#@CHECKOUT@#$UPD_DIR#g" -e "s#@DATA@#$DATA#g" "$APP/deploy/taskdesk-dictation.service" >/etc/systemd/system/taskdesk-dictation.service
  sed "s#@DATA@#$DATA#g" "$APP/deploy/taskdesk-dictation.path" >/etc/systemd/system/taskdesk-dictation.path
  chmod 0644 /etc/systemd/system/taskdesk-dictation.service /etc/systemd/system/taskdesk-dictation.path
  systemctl daemon-reload
  systemctl enable --now taskdesk-dictation.path >/dev/null 2>&1 \
    && ok "local speech to text can be installed from the app (Settings › Sessions)" \
    || warn "could not start taskdesk-dictation.path: systemctl status taskdesk-dictation.path"
else
  info "no root-owned deploy checkout: the app cannot install speech to text; run sudo $ROOT/scripts/server/dictation.sh install by hand"
fi

if [ "${WITH_AUTO_REBOOT:-0}" = 1 ]; then
  step "Automatic reboots (WITH_AUTO_REBOOT=1)"
  "$APP/scripts/server/auto-reboot.sh" 2>&1 | sed 's/^/  /' || warn "scripts/server/auto-reboot.sh failed (see above)"
fi
if [ "${WITH_BACKUP:-0}" = 1 ]; then
  step "Backups (WITH_BACKUP=1)"
  "$APP/scripts/server/backup.sh" 2>&1 | sed 's/^/  /' || warn "scripts/server/backup.sh failed (see above)"
elif [ -f /usr/local/sbin/taskdesk-backup ]; then
  # Backups set up earlier: the installed taskdesk-backup comes along with every update (fixes to restore, too).
  install -m 0750 -o root -g root "$ROOT/scripts/server/taskdesk-backup" /usr/local/sbin/taskdesk-backup && ok "taskdesk-backup updated"
fi
# An update runs none of the optional scripts again: the commands they copied into /usr/local get this version here.
step "Installed server commands"
"$APP/scripts/server/refresh-commands.sh" 2>&1 | sed 's/^/  /' || warn "scripts/server/refresh-commands.sh failed (see above)"

TS_NAME=""
if have tailscale; then TS_NAME="$( (tailscale status --json 2>/dev/null || true) | jq -r '.Self.DNSName // empty' 2>/dev/null | sed 's/\.$//' || true)"; fi

step "Left for you"
cat <<STEPS
  Steps 1, 3 and 4 (and you as the first person) in one go: sudo $APP/scripts/server/tailnet.sh
  1. Join the tailnet (opens a sign-in link; Tailscale SSH lets you close public SSH later):
       sudo tailscale up --ssh
  2. A Claude token per Claude account (sign in to that account in the browser it opens; the token is shown once):
       sudo -u $USER_NAME -H $HOME_DIR/.local/bin/claude setup-token
     then put each into $ENV_FILE as TASKDESK_ACCOUNT_<LABEL>_TOKEN=... (and _EMAIL=, _PLAN=):
       sudoedit $ENV_FILE
  3. The tailnet name into $ENV_FILE as TASKDESK_PUBLIC_HOSTS=${TS_NAME:-<this machine>.<tailnet>.ts.net}
     and restart: sudo systemctl restart taskdesk
  4. Put the web UI on the tailnet (HTTPS, tailnet only), to the service's unix socket:
       sudo tailscale serve --bg --https=443 unix:$SOCK_DIR/http.sock
     (only with TASKDESK_SOCKETS=0, single-user: http://127.0.0.1:$PORT)
     Open https://${TS_NAME:-<this machine>.<tailnet>.ts.net}/ from a device in the tailnet.
  5. GitHub for the agents (a fine-grained token for the repos they may change):
       sudo -u $USER_NAME -H gh auth login
  6. Check everything:
       sudo $APP/scripts/doctor-server.sh
  7. Optional, the phone app for iPhone or Android (after step 1; or ⇧I in the web UI):
       sudo -u $USER_NAME -H $APP/scripts/mobile-pair.sh
  8. The server browser is on: open Taskdesk, press ⇧B (live view) and sign in where the agents need a login.
     Passkey sites: sign in on the Mac's Taskdesk Chrome and use "Send login to server" there (SETUP.md).
  9. Several people: run this once more with TASKDESK_MULTIPLAYER=1, then for each person
       sudo $APP/scripts/add-person.sh <id> --login <their Tailscale login> [--admin]
 10. Optional (SETUP.md, "Server"): scripts/server/harden.sh (then --lockdown once SSH over Tailscale works),
     limits.sh, auto-reboot.sh, backup.sh, browser-exit.sh.
STEPS
