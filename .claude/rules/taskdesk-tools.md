---
paths:
  - "server/tools.ts"
  - "server/asks.ts"
---

`server/tools.ts`: the `taskdesk` tools themselves (`ask_user`, `report_done`, `schedule`, `ui`, `run_on_mac`, `read_history`, …). `read_history` (`server/sessionhandover.ts`) lets a session search and paginate through its own full chat history (`events/<chat>.jsonl` + persisted `toolcalls`) safely with bounded output and secret scrubbing. `api_list` + `api` give the agent every button of the app: the calls of `web/api.ts`, run in process as the task's person (`callApi`, all route modules of `index.ts`); a new UI action needs nothing extra as long as it goes through `web/api.ts`. `server/asks.ts`: the state of a question card and its commands (pure, tested).

See also (notes that name the same files; read them before you change shared rules): `questions-plain-answers`, `cards-iphone`.
