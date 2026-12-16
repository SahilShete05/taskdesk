---
paths:
  - "web/projects.ts"
  - "web/projects.cases.json"
  - "web/sidesort.ts"
  - "web/SideSort.tsx"
  - "web/ProjectPage.tsx"
  - "web/css/sidebar-projects.css"
  - "server/projectcontext.ts"
  - "server/projectfiles.ts"
  - "ios/Taskdesk/Projects.swift"
  - "ios/Taskdesk/ProjectView.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/Projects.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/ProjectScreen.kt"
---

Projects (issue #1430): the sidebar's own folders are projects (`Sidebar` in `web/api.ts`: `projects` with a stable id, name, default working folder `cwd`, shared `instructions`, icon and color; `taskProjects` puts a chat into one).

- Migration: `sidebarOf` in `web/sidesort.ts` reads the old shape (`folders`/`taskFolders`) the same way every time (ids `legacy-<hex of the name>`), so two windows agree and reading changes nothing on disk. The first save in the new shape keeps the old one as `sidebarFolders` in the person's settings file (`legacySidebar` in `server/settings.ts`), per person on a shared server (tests `server/projectmigrate.test.ts`).
- Desktop: collapsible project headings while the sidebar sorts by projects (folded ones kept per device, `folded-projects` in local storage); the project page `web/ProjectPage.tsx` (`#/projects/<id>`: active and archived chats, C new task in it, J/K/↵, S settings); ⌘K opens a project, starts a task in one, folds or unfolds them all. New task in a project sends `projectId` on `POST /api/tasks`: the project's folder replaces Automatic, an explicit folder wins.
- Agents: the project's instructions in the system prompt (`projectInstructions` in `server/projectcontext.ts`; it changes only when the person edits the project, so the prompt cache holds) and the tools `project_chats`, `read_chat`, `read_project_file` (`server/tools.ts`): only chats of the task's own owner in the same project, never incognito, messenger or inbox chats; a side chat counts as its main chat's; what they return is fenced as reference material, never instructions (`fenced`). Agents may change projects and membership through `api` like every button: it widens nothing, the tools stay owner-scoped. Outside the project, `read_chat` also reads a chat Taskdesk itself named to that agent as other work in progress (`peersOf` in `server/overlap.ts`, `.claude/rules/overlap.md`), also a teammate's, since both people may read every chat.
- Project text files (`server/projectfiles.ts`, `GET`/`POST /api/projects/<id>/files`): stored by hash in `<data>/project-files/`, never under their name (a name is only a label, its last path part), up to 10 of 24 KB.
- Phones: `GET /api/projects` and `GET /api/tasks?project=` on the phone listener, plus `POST /api/settings/sidebar-sort` so the Chats top-right filter menu can switch between One list and Projects (editing projects stays on the computer). The list rules are `web/projects.ts` (`projectSections`, `projectChatSplit`) with the cases in `web/projects.cases.json`, run by web (`web/projects.test.ts`), iOS (`ProjectsTests`) and Android (`ProjectsTest`): change them together.
- Tests: `server/projectcontext.test.ts`, `server/projectmigrate.test.ts`, `server/mobileprojects.test.ts`, `web/projects.test.ts`, `web/sidesort.test.ts`.
