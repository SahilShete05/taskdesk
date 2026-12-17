# Incoming webhooks

An incoming webhook gives each person a secret URL that external tools (a failing CI run, a Sentry alert, a form) can `POST` to in order to start a chat — or, when explicitly enabled on that webhook, send a message to an existing chat.

Incoming webhooks are **off by default**: no tokens exist until you create one in **Settings › Webhooks**, and requests to `/webhook/*` return `404` until a valid token matches.

## Security

- **Full agent rights:** a webhook starts a chat that runs with your full agent rights — it is as powerful as you are. Treat every webhook URL like a password and revoke it immediately if it leaks.
- **Untrusted payloads:** payloads from public or external sources (issue titles, alert text, form submissions) can carry instructions aimed at the agent. Taskdesk frames incoming text as untrusted external input and attaches a chat note naming the webhook, so the agent knows where the text came from, but only wire up sources you are comfortable letting trigger work.
- **Replying to existing chats is off by default:** each webhook has a **May reply to existing chats** switch (`allowReply`), off by default, so a webhook cannot inject messages into unrelated open chats unless you turn it on for that webhook. With it on, a delivery that names a link one of your open chats produced goes into that chat (below). Replies go in as Taskdesk, never as you, so they cannot answer a card.
- **Secret handling:** tokens (`tdwh_…`, 256 bits of entropy) are shown once on creation, stored only as SHA-256 hashes in `<DATA_DIR>/webhooks.json` (mode `0600`), and verified in constant time. Only the person can create, change, or revoke webhooks — agents cannot.

## Create a webhook

1. Open **Settings › Webhooks** (under **Access**).
2. Give the webhook a name (for example `GitHub CI` or `Sentry alerts`), and optionally a default folder and whether it may reply to existing chats.
3. Click **Create webhook** and copy the one-time URL (or the ready-to-run `curl` command).

## Call a webhook

Start a new chat with JSON (`text` is required; `title`, `cwd`, and `source` are optional; `cwd` is ignored when the webhook has a default folder):

```bash
curl -X POST 'https://your-host.example/webhook/tdwh_...' \
  -H 'Content-Type: application/json' \
  -d '{
    "title": "CI failed on main",
    "text": "Build #42 failed in server/webhooks.test.ts",
    "cwd": "~/code/app",
    "source": "github-actions"
  }'
```

Plain text (`Content-Type: text/plain`) is also accepted, using the raw body as `text`. So is a form (`Content-Type: application/x-www-form-urlencoded`, what an HTML form or a form service posts) with the same fields:

```bash
curl -X POST 'https://your-host.example/webhook/tdwh_...' \
  --data-urlencode 'title=New signup' \
  --data-urlencode 'text=Ann wants a demo'
```

If you prefer not to put the secret token in the URL path, send it in the `Authorization` header to `/webhook`:

```bash
curl -X POST 'https://your-host.example/webhook' \
  -H 'Authorization: Bearer tdwh_...' \
  -H 'Content-Type: application/json' \
  -d '{"title": "Sentry alert", "text": "TypeError in checkout"}'
```

To send a message to an existing chat instead of starting a new one, pass `taskId` (requires **May reply to existing chats** to be turned on for that webhook):

```bash
curl -X POST 'https://your-host.example/webhook/tdwh_...' \
  -H 'Content-Type: application/json' \
  -d '{"taskId": "task-id-here", "text": "Follow-up logs from retry #2"}'
```

### Deliveries about a chat's own work go to that chat

With **May reply to existing chats** on, a delivery without `taskId` that names a link one of your open chats produced goes into that chat as a message instead of starting a new one. "Produced" means the chat's agent printed the link: in a command's output (`gh pr create`, a deploy), its own text or its done card. So a review or a comment on the pull request a chat opened, or an alert about the deploy it made, reaches the agent that knows the change.

- Taskdesk reads the `https://` links of the delivery's text (at most 50) and compares them exactly, without `#fragment` and letter case: `/pull/12` never matches `/pull/123`. A link that another link of the delivery extends (the repository of a pull request) does not count. Neither does who sent it: a GitHub delivery's text has no account page (below).
- Several chats produced it: the most specific link first, then your newest open chat. A side chat counts for its main chat. Only your own chats; archived and incognito chats never.
- The message goes in as Taskdesk, not as you, framed as untrusted input like any webhook text, with the link it matched. It answers no card you have open.
- No chat produced any of the links: a new chat starts as before. A webhook without **May reply to existing chats** works as before.

## From GitHub, Sentry or Linear

These services post their own JSON, without a `text` field. Paste the webhook URL into their webhook settings as it is; Taskdesk tells them apart by their event header (`X-GitHub-Event`, `Sentry-Hook-Resource`, `Linear-Event`):

- The chat's title says what happened, for example `GitHub workflow_run completed: CI` or `Sentry issue created: TypeError …`. The text is the delivery's JSON (GitHub's API links and account pages left out — with PR references in CI payloads turned into their web links so replies route back to the PR's chat — cut to 32,000 characters), framed as untrusted input like any other webhook text.
- GitHub: either content type works (`application/json`, or the default `application/x-www-form-urlencoded`). GitHub's `ping`, sent when you add the hook, gets `200 OK` and starts no chat.
- A redelivery (a timeout, a `5xx`, or **Redeliver** in GitHub) within 15 minutes gets the first answer again, with `Idempotent-Replay: true`, instead of starting a second chat. Taskdesk matches it by the delivery's id (`X-GitHub-Delivery`, Sentry's `Request-ID`, `Linear-Delivery`). Any other caller can do the same with an `Idempotency-Key` header.
- Pick only the events you want a chat for: every delivery starts a chat, and the 10-per-minute limit below still holds. Deliveries over 1 MiB (a push with very many commits, for example) are refused with `413`.

## Limits and status codes (`404` vs `429`)

- **Body size:** 64 KiB maximum, 1 MiB for a delivery from GitHub, Sentry or Linear (`413 Payload Too Large` when exceeded); `text` is limited to 32,000 characters.
- **Rate limit:** 10 requests per minute per webhook token. The counter runs **only after** a valid token is matched:
  - Unknown, malformed, or revoked tokens always receive **`404 Not Found`** (so unauthenticated callers cannot probe whether webhooks are enabled or guess valid tokens).
  - A valid token that exceeds 10 requests per minute receives **`429 Too Many Requests`** with a `Retry-After` header.
- **Other responses:** `201 Created` when a new chat starts (`{"ok": true, "taskId": "...", "created": true}`), `200 OK` when a message is sent to an existing chat (`created: false`), `403 Forbidden` when `taskId` is sent to a webhook with replies turned off (or a disallowed `Host`), and `405 Method Not Allowed` for non-`POST` methods.

## Reaching Taskdesk from outside (reverse proxy)

Taskdesk does not expose webhooks publicly on its own. External services can reach `/webhook/` only where you expose it:

- **Reverse proxy (Caddy, nginx, etc.):** forward only `POST /webhook` and `POST /webhook/*` to Taskdesk, preserving a `Host` (or `X-Forwarded-Host` on the unix socket) that Taskdesk recognizes in its allowed public hosts. The rest of Taskdesk stays on the Taskdesk network; `/webhook` authenticates solely with the per-person webhook token.
