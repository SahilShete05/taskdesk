/** Older Bot titles may already include the face drawn beside the title. */
export function botTitleText(title: string, bot?: { face?: string } | null): string {
  const face = bot?.face?.trim();
  return face && title.startsWith(face + " ") ? title.slice(face.length).trimStart() : title;
}

export type Expression = "Idle" | "Working" | "Asleep" | "Happy";

export function expression(t: {
  busy?: boolean;
  working?: boolean;
  pending?: string | null;
  asking?: boolean;
  needsYou?: boolean;
  nextWake?: number | null;
  workflow?: { jobs: { paused?: number | null }[] } | null;
  status: string;
}): Expression {
  if (t.status === "archived") return "Asleep";
  if (t.busy || t.working || (t.status === "working" && !t.asking && !t.needsYou)) return "Working";
  if (t.asking || t.needsYou) return "Idle";
  if (t.pending === "done") return "Happy";
  return t.nextWake || t.workflow?.jobs.some((j) => !j.paused) ? "Asleep" : "Idle";
}
