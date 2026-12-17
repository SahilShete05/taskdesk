# Messengers

Your Taskdesk agent can be your assistant in a messenger app. There is one assistant chat (the Personal Assistant under Bots); every messenger you link talks to that same chat. You write, send a voice note, a photo or a file, and the agent answers in the messenger you wrote from last.

These are the personal assistant's own channels: it has the bot, the number or the mailbox for itself, and only you and the people you allow write with it there. They are grouped under **Settings › Messenger apps**. Your own accounts (your mail, your Slack), where agents read what other people send you and write drafts, are a different thing: the Inbox (docs/inbox.md), set up in **Inbox › Channels and style**.

| Messenger | How Taskdesk connects | Guide |
| --- | --- | --- |
| WhatsApp | A number of its own, linked as a WhatsApp linked device | [whatsapp.md](whatsapp.md) |
| Telegram | A bot of your own (BotFather), long polling, no public address needed | below |
| Slack | A Slack app of your own in your workspace, Socket Mode, no public address needed | below |
| Discord | A Discord bot of your own, the Gateway WebSocket, no public address needed | below |
| Email | A mailbox of its own with an app password, IMAP and SMTP, no public address needed | below |

## Telegram

### What you need

- A Telegram account (on the phone or the desktop app).
- `ffmpeg` on the machine that runs Taskdesk, for voice notes.

### Set it up

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, give it a name and a username that ends in `bot`. BotFather answers with a token like `123456789:AA…`.
2. In Taskdesk: Settings › Messenger apps › Telegram (⌘K › "Add Telegram"). Paste the token, click **Connect**.
3. Click **Link my Telegram**. Open the link on the device with Telegram and tap **Start** (or send the code `TD-…` to your bot). The page turns to **Linked** by itself. The code works for 30 minutes, once.

Now write to your bot.

### What works

- Text with formatting (bold, italic, code, links), long answers in several messages.
- Questions come with buttons; tap one, or answer with a number or in your own words.
- Done reports list the next steps as buttons.
- Voice notes are written down (the same transcription as everywhere in Taskdesk); photos, files and videos reach the agent as files (up to 20 MB, the bot limit).
- Reply to a message to quote it; the agent sees the quote.
- The agent reacts to your message with an emoji (Telegram's own set) and shows "typing…" while it works.
- Commands: `/new` starts a fresh chat, `/stop` stops the agent, `/help` lists them.
- What you type in the Taskdesk app in the assistant's chat also shows in Telegram ("💻 In Taskdesk: …"), so the chat there stays whole.
- Scheduled runs of the chat (a morning briefing) send their message to Telegram.

### Who may write

Only accounts you linked with a code (or added by their numeric Telegram user ID under **Who may write to the assistant**) reach your agent. Every other chat, group or channel is ignored. Linking, the allowlist and Disconnect are the person's own: an agent cannot change them (`403`).

### Privacy

Messages go through Telegram's servers to your bot and from there to Taskdesk. Bot chats are not end-to-end encrypted. The bot token stays in Taskdesk's data folder (`<data>/channels/telegram/<person>/secret.json`, readable only by the service); the chat log stays where the WhatsApp chat log is. **Disconnect** forgets the token and the allowlist.

### For admins

- `TASKDESK_TELEGRAM=off` turns Telegram off for the whole server.
- One bot can be read by one program only. If you see "Another program reads this bot", stop the other program (a webhook, a second Taskdesk) or make a new bot.

## Slack

### What you need

- A Slack workspace where you may add apps (a free workspace works).
- `ffmpeg` on the machine that runs Taskdesk, for audio clips.

### Set it up

1. In Taskdesk: Settings › Messenger apps › Slack (⌘K › "Add Slack"). Click **Create the Taskdesk app**: Slack opens with Taskdesk's app manifest. Pick your workspace, then **Next** and **Create**.
2. In the app's settings: Basic Information › App-Level Tokens › **Generate Token and Scopes**. Any name, add the scope `connections:write`, **Generate**. Paste the `xapp-…` token into Taskdesk.
3. Install App › **Install to <your workspace>** › **Allow**. Paste the Bot User OAuth Token (`xoxb-…`) into Taskdesk and click **Connect**.
4. Click **Link my Slack**. Open the app's direct message (the link on the page) and send it the code `TD-…`. The page turns to **Linked** by itself. The code works for 30 minutes, once.

Now write to the app in its direct message.

### What works

- Text with formatting (bold, italic, strike, code, links), long answers in several messages.
- Questions come with buttons; tap one, or answer with a number or in your own words. The buttons go once a choice is taken; a button of a question that is closed already answers nothing.
- Done reports list the next steps as buttons.
- Audio clips are written down; photos and files reach the agent as files, and the agent can send pictures and videos back.
- The agent reacts to your message with an emoji.
- Commands: `new` starts a fresh chat, `stop` stops the agent, `help` lists them, as a plain message or as `/taskdesk new|stop|help` (Slack refuses `/new`, so the slash command has the app's name).
- What you type in the Taskdesk app in the assistant's chat also shows in Slack ("💻 In Taskdesk: …").

Slack bots cannot show "typing…", so there is no typing line in Slack.

### Who may write

Only Slack users you linked with a code (or added by their member ID under **Who may write to the assistant**; profile › ⋯ › Copy member ID) reach your agent, and only in the app's direct message. Channels, group messages, other users and other bots are ignored without an answer. Linking, the allowlist and Disconnect are the person's own: an agent cannot change them (`403`).

### Privacy

Messages go through Slack's servers to your app and from there to Taskdesk; your workspace's admins and retention rules apply to the direct message like to any other. Both tokens stay in Taskdesk's data folder (`<data>/channels/slack/<person>/secret.json`, readable only by the service). **Disconnect** forgets the tokens and the allowlist; delete the app in Slack (Basic Information › Delete App) to remove it there too.

### For admins

- `TASKDESK_SLACK=off` turns Slack off for the whole server.

## Discord

### What you need

- A Discord account and a server of your own to add the bot to (Discord lets you write to a bot only when you share a server; make a private one with **+** in Discord, it is free).
- `ffmpeg` on the machine that runs Taskdesk, for voice messages.

### Set it up

1. In Taskdesk: Settings › Messenger apps › Discord (⌘K › "Add Discord"). Open the **Discord developer portal** (the link on the page) and make a **New Application** (any name).
2. Bot › turn off **Public Bot** (so nobody else can add your bot to their server), then **Reset Token** › Copy. Paste the token into Taskdesk and click **Connect**.
3. Click **Link my Discord**. Use the link on the page to add the bot to one of your servers, then open the bot's direct message (Direct Messages, or click the bot in the server's member list) and send it the code `TD-…`. The page turns to **Linked** by itself. The code works for 30 minutes, once.

Now write to the bot in its direct message. Write there, not in a server channel: when you mention the bot in a server, or write in a small server of your own (three members or fewer), the bot opens the direct message itself and says so there (once every 10 minutes at most).

### What works

- Text with formatting (bold, italic, strike, code, links), long answers in several messages.
- Questions come with buttons; tap one, or answer with a number or in your own words. The buttons go once a choice is taken; a button of a question that is closed already answers nothing.
- Done reports list the next steps as buttons.
- Voice messages are written down; photos and files reach the agent as files, and the agent can send pictures and videos back.
- "typing…" while the agent works, and the agent reacts to your message with an emoji.
- Commands: `/new` starts a fresh chat, `/stop` stops the agent, `/help` lists them (slash commands, or the same words as a plain message).
- What you type in the Taskdesk app in the assistant's chat also shows in Discord ("💻 In Taskdesk: …").

### Who may write

Only Discord users you linked with a code (or added by their user ID under **Who may write to the assistant**; turn on Developer Mode in Discord, then profile › Copy User ID) reach your agent, and only in the bot's direct message. Server channels, other users and other bots are ignored (a linked person who writes to the bot in a server only gets the pointer to the direct message). The bot asks Discord for direct messages, its servers and their message events without content (no privileged intent). Linking, the allowlist and Disconnect are the person's own: an agent cannot change them (`403`).

### Privacy

Messages go through Discord's servers to your bot and from there to Taskdesk. The bot token stays in Taskdesk's data folder (`<data>/channels/discord/<person>/secret.json`, readable only by the service). **Disconnect** forgets the token and the allowlist; delete the application in the developer portal to remove it there too.

### For admins

- `TASKDESK_DISCORD=off` turns Discord off for the whole server.

## Email

### What you need

- A mailbox for the agent: best a new address at Gmail, iCloud, Fastmail, Yahoo, GMX or web.de (Taskdesk knows their servers). Another provider works too with its IMAP and SMTP server. Do not use your main mailbox: the agent reads every mail that comes in.
- An app password of that mailbox (Gmail: Google account › Security › App passwords, needs 2-step verification; iCloud: account.apple.com › Sign-In and Security › App-Specific Passwords). Outlook and Hotmail no longer allow app passwords for mail programs, so they do not work.

### Set it up

1. In Taskdesk: Settings › Messenger apps › Email (⌘K › "Add Email"). Type the mailbox address and paste the app password. For another provider also type its IMAP and SMTP server (`host` or `host:port`; servers on the server's own network are refused, and without TLS from the start the server must offer STARTTLS). Click **Connect**: Taskdesk signs in to both servers first and says what is wrong if one refuses.
2. Click **Link my address**. From your own address, write a mail to the agent's mailbox with the code `TD-…` as the subject or the text (the page's link opens it). The page turns to **Linked** by itself. The code works for 30 minutes, once.

Now write to the agent's mailbox, or answer its mails.

### What works

- Your mail goes to the agent; nothing you wrote is cut. Your own words come first; what is below them (a quoted or forwarded mail, a signature, a P.S. after it) follows as one marked block, so the agent knows it is not the message itself. Only a quote of the agent's own mail in the same thread is left out (it wrote it). Commands and link codes read your own words only. The agent answers in the same thread (`In-Reply-To`, `References`), as plain text.
- Questions come as a numbered list: answer with the number, or in your own words. Done reports list the next steps the same way.
- Attachments reach the agent as files (voice messages are written down), and the agent can send pictures and videos back as attachments.
- Commands: a mail that only says `new` starts a fresh chat, `stop` stops the agent, `help` lists them.
- Taskdesk watches the mailbox with IMAP IDLE, so a mail reaches the agent within seconds (a server without IDLE: within 30 s).

### Who may write

Only addresses you linked with a code (or added under **Who may write to the assistant**) reach your agent, and only when the mail provider confirms the sender: an `Authentication-Results` header that the agent's own provider added (its domain, for example `mx.google.com` for Gmail; for another provider the domain of its IMAP server) must say DMARC passed, or DKIM or SPF passed, for the sender's domain. Headers from anyone else and text in their comments do not count, and a mail with more than one sender is ignored. A forged sender is ignored. Auto-replies, mailing lists and bounces are ignored too, and the agent's own mails carry `Auto-Submitted: auto-replied`, so an out-of-office answer does not start a loop. Linking, the allowlist and Disconnect are the person's own: an agent cannot change them (`403`).

### Privacy

Mails go through your mail provider's servers to the agent's mailbox and from there to Taskdesk; Taskdesk leaves them in the mailbox. The app password stays in Taskdesk's data folder (`<data>/channels/email/<person>/secret.json`, readable only by the service). **Disconnect** forgets it and the allowlist; revoke the app password at your provider to end it there too.

### For admins

- `TASKDESK_EMAIL=off` turns Email off for the whole server.

## How it works (for developers)

- `server/channels.ts` is the core: the one chat per person (`<data>/assistant/<person>.json`: its chat, the messenger it answers on, the last message number), cards as numbered text (`cardAsk`, `cardDone`, `outgoingMd`), typed or tapped numbers as picks (`routeReply`), a GitHub card (`/api/bug-reports/offer`, `isDraftCard`) says to answer 1 to send it, commands, link codes (`linkCode`, `claimCode`), the dispatcher that sends the chat's new events to the messenger (`startChannels`).
- Each messenger is an adapter (`Channel`: `send`, `typing`, `react`, `format`, `maxLen`, `buttons`) that calls `inbound()` for every message it lets in. WhatsApp is `server/whatsapp.ts`, Telegram `server/telegram.ts` (plain `fetch` to the Bot API, no library), Slack `server/slack.ts` (the Web API with plain `fetch`, Socket Mode over Node's own WebSocket, the app made from `SLACK_MANIFEST`), Discord `server/discord.ts` (the REST API with plain `fetch`, the Gateway over Node's own WebSocket with resume, slash commands registered for direct messages), Email `server/email.ts` (IMAP with `imapflow`, SMTP with `nodemailer`, mails read with `mailparser`).
- The API: `GET /api/chat` (which messengers, which are linked), `POST /api/chat/send|react|new` for the agent; `GET /api/channels/<id>` and `POST /api/channels/<id>/setup|link|allow|unlink` for the Settings page (`server/routes/channels.ts`, `web/Messenger.tsx`).
- Tests: `server/telegram.test.ts` runs the adapter against a fake Bot API (`TASKDESK_TELEGRAM_API`), `server/slack.test.ts` against a fake Slack with a Socket Mode WebSocket (`TASKDESK_SLACK_API`), `server/discord.test.ts` against a fake Discord REST API and Gateway (`TASKDESK_DISCORD_API`, `TASKDESK_DISCORD_GATEWAY`), `server/channels.test.ts` the core with a fake messenger.
