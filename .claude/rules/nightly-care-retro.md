---
paths:
  - "server/retro.ts"
  - "kit/retro/NIGHTLY.md"
  - "kit/retro/extract.mjs"
  - "kit/retro/taxonomy.md"
  - "server/retro.test.ts"
  - "kit/test/retro.test.mjs"
---

`server/retro.ts`: the nightly care (formerly the nightly retro) for every person: one "Nightly care" task per person with a workflow job at 03:30 (servers and computers, not a computer linked to a server; made once, taken over when the person scheduled one by hand, a task named "Nightly retro" is renamed, off for good once its workflow ends (Archive does not stop it), `retro.json`; the task has `quiet: true` (migrated on start): web/view.ts `quietAway` keeps its idle row out of Needs you and Working (web, push, badge, phone list) unless a card, error, limit or stop is open; Scheduled still lists it, without a Needs you badge or a count in the sidebar and outside the Next queue (`needsYouShown`) while it has nothing for the person; Settings › Maintenance pauses and resumes the own job, `setNightly`; `TASKDESK_RETRO=off` for everyone; the kit's runbooks from `retroKit()`). A `retro.json` that does not read is kept aside (`setAside`) and the state starts empty; saves go through a temp file and a rename. Each run follows `kit/retro/NIGHTLY.md` plus the care steps (above): `GET /api/retro/episodes` (the interruptions of the caller's own tasks, `kit/retro/extract.mjs`), labels them (`taxonomy.md`), keeps a ledger in the person's `~/.claude/retro`, opens `retro:` PRs and asks once in the morning. The forgotten-monitor safeguard (`server/straycron.ts`, #1572) leaves out the nightly care job (on the nightly care task, a retro job for its owner); a monitor added to the task still counts. Tests `server/retro.test.ts`, `kit/test/retro.test.mjs`.

See also (notes that name the same files; read them before you change shared rules): `care`, `memory`, `model-routing`.
