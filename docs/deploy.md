# Taskdesk on your own server

Your own Taskdesk server works around the clock: agents keep going while your laptop sleeps, and you answer them from
the desktop app or your phone. It runs on any cloud machine with Ubuntu 24.04 and brings its own private network,
the Taskdesk network ([docs/mesh.md](mesh.md)): no Tailscale account and no VPN app to set up (it is a WireGuard network run by Headscale on
the server). Your devices connect to it with a one-time invite link; the web UI and the API are never on the public internet.
The setup takes about 15 minutes, mostly waiting.

You need:

- A cloud account (DigitalOcean, AWS, Google Cloud, Vultr, Akamai (Linode), ... any provider with Ubuntu 24.04).
- The Taskdesk desktop app (Mac, Windows or Linux: the downloads in the [README](../README.md), all on the release
  [desktop](https://github.com/taskdeskdev/taskdesk/releases/tag/desktop)) or the phone app, on the device you open
  Taskdesk on. Connecting to the server from the desktop app also sets that computer up as yours: nothing to install
  or allow on top.
- A model account for the agents: a Claude subscription (recommended), or Codex, OpenRouter, ... The welcome tour
  connects it after the install.

About 15 minutes, most of it waiting.

**The easy way, no SSH:** start in the desktop app. On a fresh computer its welcome tour asks "Do you already
have a Taskdesk server?": **No, set one up for me** shows the providers. At Hetzner, DigitalOcean, Vultr and Akamai
the app creates the server for you with an API key from that provider (**Create it for me**, the same Create my server
as below); at the others it opens their create page with the user data on your clipboard (or copies one prompt for
your coding agent to do it). Either way it shows the install live and connects by itself. Later:
the start page › **Set up a new server** (File › Set Up a New Server… on every computer, or
[taskdesk.dev/setup/](https://taskdesk.dev/setup/)). It gives you the user data for step 1
with a setup token inside, shows the install live and ends with your **invite link** (`taskdesk://join?…`), which the app
connects by itself ([Without SSH](#without-ssh)). That link is all your other devices need too: no `root@` or host name
to type anywhere. The plain user data below works as well; then you fetch the invite link over SSH
(step 2).

## 1. The machine

Pick a size with **4 vCPU and 8 GB RAM** (2 vCPU / 4 GB is the least; a team wants 8 vCPU / 16 GB), **Ubuntu 24.04**,
any region near you, add your SSH key as usual, and paste [deploy/cloud-init.yaml](../deploy/cloud-init.yaml) into the
user data field as it is:

```yaml
#cloud-config
write_files:
  - path: /root/.taskdesk-bootstrap.env
    permissions: '0600'
    content: |
      TASKDESK_NETWORK=mesh
runcmd:
  - [bash, -c, 'set -a; . /root/.taskdesk-bootstrap.env; set +a; curl -fsSL https://taskdesk.dev/install.sh | bash; rm -f /root/.taskdesk-bootstrap.env']
```

| Provider | Where | Size (4 vCPU, 8 GB) | About |
| --- | --- | --- | --- |
| DigitalOcean | [Create Droplet](https://cloud.digitalocean.com/droplets/new?image=ubuntu-24-04-x64&size=s-4vcpu-8gb) → Additional Options → Startup scripts | `s-4vcpu-8gb` (Basic, Regular) | $48 / month |
| AWS EC2 | [Launch instance](https://console.aws.amazon.com/ec2/home#LaunchInstances:) → Advanced details → User data | `t3.large` or bigger | ~$60 / month |
| Google Cloud | [Create instance](https://console.cloud.google.com/compute/instancesAdd) → Advanced → Management → Metadata, key `user-data` | `e2-standard-4` | ~$98 / month |
| Vultr | [Deploy](https://my.vultr.com/deploy/) → Cloud Compute → Additional features → Cloud-init user data | 4 vCPU, 8 GB | $40–48 / month |
| Akamai (Linode) | [Create Linode](https://cloud.linode.com/linodes/create) → Add user data | Linode 8 GB | $48 / month |

Prices change; check the provider. 2 vCPU and 4 GB work too, from about $24 a month. A provider firewall in front of
the machine (AWS security groups, Google Cloud's VPC firewall) must let in 22/tcp, 443/tcp, 3478/udp, 41642/udp and
8444/tcp (where connector sign-ins come back to, from every device: [mesh.md](mesh.md#sign-ins)).

## 2. Your invite link

With a setup token (the easy way above) the link shows on your setup page and the desktop app connects with it: nothing
to do here. With the plain user data: after 10 to 15 minutes, `ssh root@<the machine's IP>`. The login message shows an invite link (`taskdesk://join?…`) and
a QR code. The code is for a computer: paste it into the desktop app's start page (Windows, Linux; on a Mac File ›
Server › Add Server…, or open the link). The phone app needs a phone code: once the computer is in, Settings › Taskdesk
network › Add a phone there (the phone apps answer the computer code with that hint). You are in as the
server's first person and its admin. The welcome tour connects your model account and walks you through the rest:
GitHub for your repos, the server browser for sign-ins, passwords, the phone app. GitHub goes through Taskdesk's GitHub
App by default; for production, register your own app first and set it in Settings › Connectors › GitHub
([github-app.md](github-app.md)).

A code is good for one device for 30 minutes. Every SSH login shows a fresh one until your first device is connected, and
`sudo taskdesk-join` makes one any time. Your next devices: Settings › Environments › Taskdesk network in the app (C a computer, P a
phone). Someone else connects as their own person:
`sudo /srv/taskdesk/app/scripts/add-person.sh <id> --login <id>@taskdesk.invalid`, then `sudo taskdesk-join <id>`
([SETUP.md](../SETUP.md), "Several people"). An admin can also do this in the app: Settings › Team (their name) shows the
invite link at the end; the ⋯ menu of a person's row there changes their role
or removes them from the server (`scripts/remove-person.sh` by hand).

Watching the install: the same SSH, `tail -f /var/log/taskdesk-bootstrap.log`.

## Without SSH

The recommended way: no SSH at all. You watch the install live and connect from a page on your side.

1. Make a setup token: the desktop app's welcome tour (No, set one up for me › a provider with steps: it makes the token by itself and
   copies the user data for the provider you pick, with that provider's steps; the list is `CREATE` in
   [electron/setupclaim.cjs](../electron/setupclaim.cjs)), its start page › **Set up a new server** › Make a setup
   token (also File › Set Up a New Server…), or [taskdesk.dev/setup/](https://taskdesk.dev/setup/) › Make a setup token (a page with no
   analytics and a strict content policy). Both make it on your device and print the user data with the token inside:

   ```yaml
   #cloud-config
   write_files:
     - path: /root/.taskdesk-bootstrap.env
       permissions: '0600'
       content: |
         TASKDESK_NETWORK=mesh
         TASKDESK_CLAIM=tdc1_…
   runcmd:
     - [bash, -c, 'set -a; . /root/.taskdesk-bootstrap.env; set +a; curl -fsSL https://taskdesk.dev/install.sh | bash; rm -f /root/.taskdesk-bootstrap.env']
   ```

   The desktop app adds its own update channel (`TASKDESK_UPDATE_CHANNEL=beta` from a beta app), so the server installs
   and follows the same channel as the app; the website's page leaves it out (stable).

   Where only a shell script fits (any `#!` field): the bash variant:
   `curl -fsSL https://taskdesk.dev/install.sh | TASKDESK_NETWORK=mesh TASKDESK_CLAIM=tdc1_… bash` (under
   `#!/bin/bash`). Without a user data field (Hostinger VPS, Contabo): paste that one line into the provider's browser
   terminal of a fresh Ubuntu 24.04 machine.
2. Create the machine with it (step 1 above). The page shows each step as the server reports it, checks from your
   device that 443/tcp and 3478/udp reach the server, and when they do not, says what to open in your provider's
   firewall (Hostinger, AWS, Lightsail, Google Cloud, Azure, Hetzner, Contabo, OVHcloud, Scaleway, IONOS, UpCloud,
   Vultr, DigitalOcean, Akamai).
3. At the end the invite link appears there. The desktop app asks once, naming the server's address and network name
   ("Connect to h.example.com?"); the website's page (`https://taskdesk.dev/setup/#tdc1_…`, the token only after `#`) shows
   it as text, a QR code and an "Open in the desktop app" link; the code is for a computer (a phone gets its own code
   there afterwards: Settings › Environments › Taskdesk network › Add a phone). Until your first device is connected, the
   server puts a fresh code there before the last one runs out (`taskdesk-claim.timer`, every 2 minutes).

How it works and what it keeps:

- The token is `tdc1_<id>_<key>`, made on your device: the key is 32 random bytes, the id the first 16 bytes of
  SHA-256 of the relay's write secret (derived from the key), both base64url. So the relay checks the very first
  report too, and nobody can take an id before the server reports. The server keeps the token root-only in
  `/etc/taskdesk/claim`, with its creation time in `/etc/taskdesk/claim-created`, and never logs it.
- The server seals its progress with a key derived from the token (HKDF-SHA256, AES-256-GCM;
  [electron/setupclaim.cjs](../electron/setupclaim.cjs) is the format) and puts it on the Taskdesk team's setup relay
  ([setup-relay/](../setup-relay/README.md), `https://setup-relay.taskdesk.dev/api/taskdesk-setup/v1`); your page reads and opens it.
  The relay sees only the token's id and the sealed blob, keeps the newest one only, and deletes it after 48 hours.
  What is in it: the steps, the server's public address and network name, a guess of its provider, the log's last lines
  when a step fails (keys and codes removed), and the invite link.
- Your page trusts what the first report says: the server's address and network name are pinned from it, a later
  report must have a higher number, and an invite link shows only when its control host is that network name. A report
  that names another server ends the watch.
- Once a device of yours is connected, the server expires every unused invite link of that person, deletes the report from the
  relay (which keeps the id as deleted for 30 days and refuses it from then on) and removes the claim; a used token
  never gives another code. Your page stops once you connect, at the end of the 48 hours, or when the report is gone after
  it saw one, and forgets the token. After 48 hours a token runs out unused (then `ssh` in and
  `sudo taskdesk-join`).
- The user data stays readable on the machine (`/var/lib/cloud`, the provider's metadata service). From the install
  on, only root may ask the metadata service (169.254.169.254, `fd00:ec2::254`): an nftables table of its own,
  `deploy/taskdesk-metadata-guard.nft`, loaded at every boot by `taskdesk-metadata-guard.service`. cloud-init and the
  provider's agents run as root and keep working; the people's agents and containers cannot read it. Incognito boxes
  block all of 169.254.0.0/16 anyway. `METADATA_GUARD=0` turns it off.
- `TASKDESK_SETUP_RELAY=https://…` (in the user data's env lines) uses a relay of your own; `off` sends nothing. The
  install keeps it in `/etc/taskdesk/claim.env` for `taskdesk-claim.timer`. The desktop app takes only an https relay
  (plain http only on your own computer, for tests).
- A release channel whose release has no reporter yet: the install stays on the release, sends one last report "this
  release cannot report its setup; join over SSH" (your page says so), and you join with `ssh` and `sudo taskdesk-join`.
- It works on a new server only, not for a machine image.
- No certificate (the usual sign of a closed 443/tcp): the install says so in its log and on the page, and Headscale
  keeps trying; open the ports and it goes on.

## Create it from the desktop app

The desktop app can also create the machine for you, with an API token of your cloud account: start page › **Set up
a new server** (N) › **Create my server** (C).

1. Pick the provider (1–5): Hetzner, DigitalOcean, Vultr, Akamai (Linode), or Hostinger (below).
2. Paste an API token. The page says where to make one and which access it needs:

   | Provider | Where | Access |
   | --- | --- | --- |
   | Hetzner | [Console](https://console.hetzner.com/) › your project › Security › API tokens | Read & Write |
   | DigitalOcean | [API tokens](https://cloud.digitalocean.com/account/api/tokens) | Full, or custom: `droplet:create`, `droplet:read`, `ssh_key:create`, `ssh_key:read`, `tag:create`, `regions:read`, `sizes:read`, `image:read` |
   | Vultr | [Account › API](https://my.vultr.com/settings/#settingsapi) | The API key; allow this computer's IP address under Access Control |
   | Akamai (Linode) | [API tokens](https://cloud.linode.com/profile/tokens) | Linodes: Read/Write |
   | Hostinger | [hPanel › Profile › API](https://hpanel.hostinger.com/profile/api) | The API token |

3. The app reads the provider's regions, sizes and prices, and picks the region nearest to this computer's time zone
   and 4 vCPU / 8 GB (2 vCPU / 4 GB is offered as cheaper and slower). Change both if you like. Your SSH key
   (`~/.ssh/*.pub`, ed25519 first) is added when there is one; untick it to leave it out. Taskdesk never needs it.
4. The button says the provider's exact monthly price: "Create server for €8.49/month". Only a click on it, or ↵ while
   it has the focus (Tab), creates the server. It is named `taskdesk`, runs Ubuntu 24.04 and has the user data with a
   setup token made on this computer (the cloud-config of "Without SSH" above).
5. Then the setup page above takes over: it watches the install, and when the invite link is there it asks once
   ("Connect to <host>?") and connects this computer.
   The app knows the server's IPv4 address from the provider, so a report that names another address is refused from
   the first one on, and the connect dialog names the provider and that address.
   The app remembers the provider and the server's id (never the token) with the server, so the app's menu has
   **Delete This Server at …**: it opens that server in the provider's console, where you delete it (the app deletes
   nothing itself).

The API token stays in the desktop app's own process: it goes only to the provider's API, is kept in memory until
the server exists (or you go back, or close the window), and is never written to disk, logged, or sent to a Taskdesk
server or the setup relay. Errors come in plain words: a refused token, a token that may only read, the account's
server limit, a size sold out in a region, a missing payment method.

The **setup token** (not the API token) is in the server's user data, so the provider and anyone with access to
your cloud account can read it there, as with "Without SSH". It only reads the install's progress and the invite link
from the setup relay, and it stops working once the first device is connected. This computer keeps it in `setup.json` and
`create-pending.json` (mode 600) until then. At Hostinger it is also in the post-install script in your account: the
app deletes that script at the server's first report, at the latest 30 minutes after the setup (the only time the app
keeps the Hostinger token in memory after the create); if it could not, the start notice asks you to delete it in
hPanel.

**One server per Create.** A server costs money, so one Create never makes two. The app runs one Create at a time:
the button turns off at the first click, and while it runs a second click, a reload, another Create my server or the
setup agent's request only shows the running one. Closing the window does not stop it. None of these providers offers
an idempotency key on its create call, so every Create gets a request id instead. The app keeps it on disk
(`create-pending.json` in the app's data folder, mode 600, with the setup token, never the API token) until the server
is handed to the setup page, and the server carries it (a Hetzner label, a DigitalOcean, Vultr or Akamai tag
`taskdesk-req-…`, the name of Hostinger's script; a DigitalOcean token therefore needs `tag:create`, and the app
makes the tag before the droplet and stops when it may not).

- Once the provider gave the server's id, the app never creates again for that request: it checks that server. If the
  provider does not show it (you deleted it, or the token is from another project), Create stays off until you
  choose **Forget it** (F) and confirm it.
- When the provider's answer gets lost (a timeout, a 5xx), the app looks for the server for two minutes, and no new
  create starts for five minutes after the call. After that, a Create that still finds nothing creates once more with
  the same request id and a new setup token. If the provider cannot say, nothing is created.
- An unfinished try at another provider shows at the top of the page, and Create stays off there until you create at
  that provider again or choose **Forget it** and confirm.
- Every server the app created is listed in `created-servers.json` (provider, id, console address; mode 600) until
  this computer connected to it or you say you deleted it. Going back from the setup page, a setup that ended, or a crash
  do not lose it: at start the app says which server waits, and the File menu has one item per server (open its
  console, or "I deleted it").

**Hostinger** sells a VPS as a plan paid for months ahead, so the app buys nothing there: buy the VPS in hPanel, leave
it without an operating system, then pick Hostinger here. The app lists the VPS that wait for their setup and sets
the one you pick up with Ubuntu 24.04 and Taskdesk's script as its post-install script (it runs once after the
install; its output is `/post_install.log` on the VPS). The script holds the setup token, so the app deletes it from
your Hostinger account once the server reported that it started.

**From the setup chat:** the setup agent opens this page for the person with the app call `openCreateServer`
(`POST /api/setup/create-server`, `{ provider?, size? }`, size `small`, `rec` or `team`): the open desktop app shows
the page with that provider's token step and that size picked ahead; the person still pastes the token and clicks
Create. With no desktop app window open the call answers 409, and the agent walks the person through "Without SSH"
instead. The picker also lists **Taskdesk hosting** as "Coming soon" (a server Taskdesk runs for you; not pickable yet).

Not here: Scaleway (creating a server there needs a project id or the access key besides the secret key, and three
more calls); use "Without SSH" with its console.

**Sign in instead of a token** (for the maintainers; the code is ready for it in `OAUTH` of
[electron/cloudcreate.cjs](../electron/cloudcreate.cjs), the page still asks for a token): DigitalOcean takes a public
OAuth client (authorization code with PKCE S256, a loopback redirect `http://127.0.0.1/…` on any port); register it
once (Dynamic Client Registration at `https://cloud.digitalocean.com/v1/oauth/register`, keep the
`registration_access_token`) and ship its client id as `TASKDESK_OAUTH_DIGITALOCEAN_CLIENT_ID`. Akamai (Linode): an
OAuth client made in Cloud Manager (OAuth Apps), public, with the app's callback; Linode documents no PKCE, so a public
client gets the implicit flow (a 2-hour token, no refresh). Hetzner, Vultr and Hostinger have no OAuth for other apps.

## A server you already have

On a fresh Ubuntu 24.04 machine, over SSH:

```bash
curl -fsSL https://taskdesk.dev/install.sh | sudo bash
```

It asks nothing, installs, and prints your invite link with a QR code at the end.

Before you run a script from the internet as root, read it:
[scripts/bootstrap.sh](../scripts/bootstrap.sh) (it clones this repository to `/opt/taskdesk-deploy` and runs
[scripts/install-server.sh](../scripts/install-server.sh) and [scripts/server/mesh-first.sh](../scripts/server/mesh-first.sh)).

## Your own name

The network's public name is `<the IP with dashes>.sslip.io` (a public DNS name for any address, so no domain is
needed; the certificate comes from Let's Encrypt). With a domain of yours, point an A record at the machine and add
`TASKDESK_MESH_HOST=taskdesk.example.com` to the user data's env lines (or to the one-liner:
`… | sudo TASKDESK_MESH_HOST=taskdesk.example.com bash`). Let's Encrypt gives at most 5 certificates per name in 7
days; after many reinstalls on one IP the install takes `<the IP>.nip.io` by itself, or name another one, e.g.
`… | sudo TASKDESK_MESH_HOST=203.0.113.7.nip.io bash`.

## A server set up on Tailscale

A server set up on a tailnet before gets the Taskdesk network with `sudo /opt/taskdesk-deploy/scripts/server/mesh.sh`;
`sudo taskdesk-join <id>` then makes each person's invite link. Devices still on Tailscale see a banner and move to the
Taskdesk network.

## What the install does

1. Clones Taskdesk to `/opt/taskdesk-deploy`, on the newest release (`TASKDESK_UPDATE_CHANNEL=beta` takes betas a few
   days before a release, `TASKDESK_UPDATE_CHANNEL=edge` every merge).
2. Runs [scripts/install-server.sh](../scripts/install-server.sh): Node, Claude Code, Google Chrome for the server
   browser, Docker, the systemd units, each person's agents as their own Linux user; and the base hardening
   (automatic security updates; a firewall that lets in only SSH and the network's ports 443/tcp, 3478/udp,
   41642/udp and the sign-in port 8444/tcp; SSH with keys only when root has an authorized key, which cloud providers put there, root keeping its
   key login; with no key at all SSH stays as it was and the install says so).
3. Runs [scripts/server/mesh-first.sh](../scripts/server/mesh-first.sh): Headscale (the network's coordination server
   and relay, public on 443/tcp and 3478/udp), the server's own sign-in address (8444/tcp, the same certificate; only
   connector sign-ins coming back), the server's own node that serves the web UI to the network only, you
   as the first person (id `admin`; `TASKDESK_OWNER_ID` picks another), the login message and your invite link.

Afterwards:

- **Updates come by themselves.** A timer checks every 5 minutes and installs the newest version of your channel
  (stable: releases, beta: tested builds a few days before a release, edge: every merge). A new version that restarts the service is bundled: while chats work, at most one
  restart every 15 minutes (also for a deploy run by hand; Update now goes at once); working chats resume after the restart. An admin changes it in the app, no root shell:
  Settings › Maintenance › Server updates (Update now, ⇧U; the channel; pause). Agents can do the same through
  `POST /api/server-update`. By hand: `sudo /opt/taskdesk-deploy/scripts/update-server.sh`.
- **Check:** `sudo /srv/taskdesk/app/scripts/doctor-server.sh`.
- **Backups, memory limits, quiet reboots:** [SETUP.md](../SETUP.md), "Optional server scripts".

## Updates: how it fits together

The service runs as the unprivileged user `taskdesk` and never gets root, so it cannot update itself. Root does it:
`install-server.sh` installs `taskdesk-update.timer` (every 5 minutes), `taskdesk-update.path` and
`taskdesk-update.service`, which runs `scripts/update-server.sh --auto` in the root-owned deploy checkout
(`/opt/taskdesk-deploy`; a server installed from a person's own clone gets a clone of its origin there). The app only
leaves a request in `/srv/taskdesk/data/update/` (update now, channel, on/off); the path unit starts the update at once,
and the script writes its result to `/var/lib/taskdesk-update/status.json` (shown in Settings) and the last run's output
to `last.log` next to it. Nothing in the request can choose what gets installed: only merged code of the channel, never
an older commit.

A server set up before this existed has no timer yet: run `sudo /opt/taskdesk-deploy/scripts/update-server.sh` (or the
`update-server.sh` of the checkout you installed from) once. It sets the timer up even when Taskdesk is already up to
date; after that every update goes through Taskdesk. `TASKDESK_AUTO_UPDATE=0` when you run `install-server.sh` leaves
the timer off.

## When something is off

- **No invite link in the login message:** the install is still running or stopped. `tail /var/log/taskdesk-bootstrap.log`;
  running the one-liner again is safe, it goes on where it stopped. `sudo /opt/taskdesk-deploy/scripts/server/mesh-first.sh`
  repeats only the network part.
- **The app says the code does not work:** it was used or is older than 30 minutes: `sudo taskdesk-join` for a new one.
  It cannot reach the server: 443/tcp and 3478/udp must be open (a provider firewall), and `<ip>.sslip.io` must get its
  certificate (`journalctl -u taskdesk-headscale -n 50`).
- **A connector's sign-in ends on a page that does not load** (on `https://<name>:8444/oauth/cb/…`): 8444/tcp is
  blocked by a firewall in front of the server; open it there. `sudo /srv/taskdesk/app/scripts/doctor-server.sh`
  checks the rest (certificate copy, listener, ufw).
- **Install errors:** `/var/log/taskdesk-bootstrap.log`. Running the one-liner again is safe.

Every step by hand, with all options: [SETUP.md](../SETUP.md), "Server".
