// "Share to…" on the phones (the iPhone's share extension, Android's share target): what another app shares goes into
// a new task or into any session the person may write into. The picker is the app's own task list (its views Active,
// Later, Archive, Flows, the Bots under Active, Mine or Everyone on a shared server) with New task on top; this is its
// search: it keeps the sessions whose title or folder has every word of the query, any case, in the list's own order.
// The phone apps port it (iPhone `ShareTargets` in ios/Taskdesk/SharePicker.swift, Android `ShareTargets.kt`) and all
// three run web/sharetargets.cases.json: change them together.

import { matches } from "./search.ts";

export type ShareTask = {
  id: string;
  title: string;
  cwd?: string;
};

const folderOf = (cwd?: string) => (cwd ?? "").split("/").filter(Boolean).pop() ?? "";

export function shareTargets(tasks: ShareTask[], query = ""): string[] {
  return tasks.filter((t) => matches([t.title, folderOf(t.cwd)], query)).map((t) => t.id);
}
