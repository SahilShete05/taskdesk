---
paths:
  - "server/bugreport.ts"
  - "server/routes/reports.ts"
  - "web/BugReport.tsx"
  - "ios/Taskdesk/BugReport.swift"
---

Bug reports (docs/bug-reports.md): `server/bugreport.ts` (the report, its masking and sending; `TASKDESK_REPORT_URL`, `off` keeps reports local), `server/routes/reports.ts` (the calls every client uses), `web/BugReport.tsx` (the dialog: ⇧Q, ⌘K "Report a bug", Help menu, the offer card's "See it first", the error screen). Taskdesk offers a report by itself after an error (`offerReport`); nothing leaves without the person's own click, never an agent's. An offered report goes to GitHub once (`startGithubReport` takes it in the same tick as the check): the card, the agent's draft card and the report dialog's `offer` share that, so two clicks, two devices or a retry start one task. The one exception is the nightly care run's upstream reports (`careReports`, on by default; docs/care.md "Report upstream", the `care` note); docs/bug-reports.md, docs/security-model.md and docs/care.md must say the same about it (`server/care.test.ts` checks). The iPhone app (`ios/Taskdesk/BugReport.swift`) also sends its MetricKit numbers and hang stacks as `clientPerf` with "Errors and logs" (Perf.swift); the server puts them after the client's errors, marked `perf:`, so the report's schema stays the same.

The report task prepares a precise issue or duplicate comment and ends there. Code contributions start separately. Every way to report offers GitHub and Email side by side ("Report it (via GitHub)" / "Report it (via Email)"; the draft card's `report-email`): Email goes through `TASKDESK_REPORT_URL` to support@taskdesk.dev (`SUPPORT_EMAIL`), never through the person's own mail. The preview's `issue` (`issueOf`, `prefilledIssueUrl`) feeds Copy report and the prefilled GitHub issue on every client. Every cut of a report's text, summary, title or the address's body uses `clip` (`web/imagerefs.ts`), never through an emoji: half a surrogate pair made `encodeURIComponent` throw, and the preview failed.

See also (notes that name the same files; read them before you change shared rules): `http-server-routes`, `care`.
