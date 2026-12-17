// How the sidebar lists tasks (the filter menu next to Needs you / Working / Archive, web/SideSort.tsx): one list
// (the default), by group (Personal and the companies of the To-dos page) or by the person's own folders.
// Pure, tested in web/sidesort.test.ts.
import type { ProjectAppearance, Sidebar, SidebarProject } from './api.ts';
import { clip } from './imagerefs.ts';

export const DEFAULT_SIDEBAR: Sidebar = { sort: 'list', projects: [], taskProjects: {} };
/** The heading of the tasks in no folder of the person's own. */
export const NO_FOLDER = 'No project';
/** The heading of the tasks in none of the groups. */
export const NO_GROUP = 'No group';

/** Reads saved projects, or upgrades a sidebar with name-based folders and task assignments. */
export function sidebarOf(value: unknown): Sidebar {
  const saved = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  // Groups and Projects are one thing now (projects include the To-dos groups): a saved Groups sort reads as Projects.
  const sort = saved.sort === 'groups' || saved.sort === 'folders' ? 'folders' : 'list';
  const legacy = !Array.isArray(saved.projects);
  const entries = Array.isArray(saved.projects) ? saved.projects
    : Array.isArray(saved.folders) ? saved.folders.map((name) => ({ name })) : [];
  const projects: Sidebar['projects'] = [];
  for (const entry of entries) {
    if (!entry || typeof entry.name !== 'string') continue;
    const name: string = clip(entry.name.trim(), 40);
    if (!name || projects.some((p) => p.name.toLowerCase() === name.toLowerCase())) continue;
    // A stable ID until the upgraded settings are saved, even if two windows read the old file.
    const id = legacy ? `legacy-${Array.from(name, (c) => c.codePointAt(0)!.toString(16)).join('-')}` : entry.id;
    if (typeof id !== 'string' || !/^[\w-]{1,300}$/.test(id) || projects.some((p) => p.id === id)) continue;
    projects.push(cleanProject({ id, name, cwd: entry.cwd, instructions: entry.instructions, icon: entry.icon, color: entry.color }));
    if (projects.length === 50) break;
  }
  const taskProjects: Record<string, string> = {};
  const assignments = legacy ? saved.taskFolders : saved.taskProjects;
  if (assignments && typeof assignments === 'object') {
    for (const [taskId, value] of Object.entries(assignments)) {
      const project = projects.find((p) => (legacy ? p.name : p.id) === value);
      if (project && /^[\w-]{1,64}$/.test(taskId) && taskId !== '__proto__') taskProjects[taskId] = project.id;
    }
  }
  return { sort, projects, taskProjects };
}

function cleanProject({ id, name, cwd, instructions, icon, color }: SidebarProject): SidebarProject {
  const folder = typeof cwd === 'string' && !/[\x00-\x1f\x7f]/.test(cwd) ? cwd.trim().slice(0, 1024) : '';
  const note = typeof instructions === 'string' ? instructions.trim().slice(0, 8000) : '';
  return { id, name, ...(folder ? { cwd: folder } : {}), ...(note ? { instructions: note } : {}),
    ...(icon === 'star' || icon === 'code' ? { icon } : {}),
    ...(color === 'green' || color === 'amber' ? { color } : {}) };
}

export function updateProject(sidebar: Sidebar, id: string, cwd: string, instructions: string, appearance?: ProjectAppearance): Sidebar {
  return { ...sidebar, projects: sidebar.projects.map((p) => p.id === id ? cleanProject({ ...p, cwd, instructions, ...appearance }) : p) };
}

/** The list in its sections: rows in the order of the sections, each section keeps the list's own order. `head` is
 *  set on a section's first row. One list (or only one section) has no headings. */
export function sectionize<T extends { id: string }>(
  list: T[],
  sidebar: Sidebar,
  groupOf: (t: T) => string,
  groupNames: string[],
): { t: T; head: string | null }[] {
  let order: string[];
  let sectionOf: (t: T) => string;
  if (sidebar.sort === 'groups' && groupNames.length > 1) {
    order = groupNames;
    sectionOf = groupOf;
  } else if (sidebar.sort === 'folders' && sidebar.projects.length) {
    order = [...sidebar.projects.map((p) => p.name), NO_FOLDER];
    const names = new Map(sidebar.projects.map((p) => [p.id, p.name]));
    sectionOf = (t) => names.get(sidebar.taskProjects[t.id]) ?? NO_FOLDER;
  } else return list.map((t) => ({ t, head: null }));
  const rank = (t: T) => {
    const i = order.indexOf(sectionOf(t));
    return i < 0 ? order.length : i;
  };
  const sorted = list.map((t, i) => ({ t, i, r: rank(t) })).sort((a, b) => a.r - b.r || a.i - b.i);
  const shown = new Set(sorted.map((x) => x.r));
  if (shown.size < 2 && sidebar.sort === 'groups') return list.map((t) => ({ t, head: null }));
  return sorted.map((x, k) => ({ t: x.t, head: k === 0 || sorted[k - 1].r !== x.r ? (order[x.r] ?? (sidebar.sort === 'groups' ? NO_GROUP : NO_FOLDER)) : null }));
}

/** Puts a task into a folder (null: out of any folder). */
export function moveToFolder(sidebar: Sidebar, taskId: string, folder: string | null): Sidebar {
  const taskProjects = { ...sidebar.taskProjects };
  const project = sidebar.projects.find((p) => p.name === folder);
  if (project) taskProjects[taskId] = project.id;
  else delete taskProjects[taskId];
  return { ...sidebar, taskProjects };
}

/** Adds a folder (trimmed, no duplicate); the list shows folders as soon as there is one. */
export function addFolder(sidebar: Sidebar, name: string): Sidebar {
  const n = clip(name.trim(), 40);
  if (!n || n.toLowerCase() === NO_FOLDER.toLowerCase() || sidebar.projects.length >= 50 || sidebar.projects.some((p) => p.name.toLowerCase() === n.toLowerCase())) return sidebar;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { ...sidebar, projects: [...sidebar.projects, { id, name: n }] };
}

/** Removes a folder; its tasks go back to No folder. */
export function removeFolder(sidebar: Sidebar, name: string): Sidebar {
  const project = sidebar.projects.find((p) => p.name === name);
  if (!project) return sidebar;
  const taskProjects = Object.fromEntries(Object.entries(sidebar.taskProjects).filter(([, id]) => id !== project.id));
  return { ...sidebar, projects: sidebar.projects.filter((p) => p.id !== project.id), taskProjects };
}

/** Keeps headers for collapsed projects and optionally shows empty projects in their saved order. */
export function sidebarEntries<T>(
  rows: { t: T; head: string | null }[],
  projects: Sidebar['projects'],
  collapsed: ReadonlySet<string>,
  showEmpty: boolean,
): ({ head: string; projectId?: string } | { task: T })[] {
  const groups: { head: string | null; tasks: T[] }[] = [];
  for (const { t, head } of rows) {
    if (head !== null || !groups.length) groups.push({ head, tasks: [] });
    groups.at(-1)!.tasks.push(t);
  }
  if (projects.length) {
    const names = new Set(projects.map((p) => p.name));
    const start = groups.findIndex((g) => g.head === NO_FOLDER || (g.head !== null && names.has(g.head)));
    const byName = new Map(groups.map((g) => [g.head, g]));
    const ordered = projects.flatMap(({ name }) => byName.get(name) ?? (showEmpty ? [{ head: name, tasks: [] }] : []));
    const others = groups.filter((g) => g.head === null || !names.has(g.head));
    others.splice(start < 0 ? others.length : start, 0, ...ordered);
    groups.splice(0, groups.length, ...others);
  }
  const entries: ({ head: string; projectId?: string } | { task: T })[] = [];
  for (const group of groups) {
    const project = projects.find((p) => p.name === group.head);
    if (group.head !== null) entries.push({ head: group.head, ...(project ? { projectId: project.id } : {}) });
    if (!project || !collapsed.has(project.id)) entries.push(...group.tasks.map((task) => ({ task })));
  }
  return entries;
}

/** Projects and groups as one: the person's own projects, plus one project per group (Personal and the companies of
 *  the To-dos page, a Bot's company) that has no project of that name yet. A task without a project of its own sits
 *  in the project of its group. The extra projects are not saved; moving a task into one saves it as a project. */
export function withGroupProjects<T extends { id: string }>(sidebar: Sidebar, groupNames: string[], tasks: T[], groupOf: (t: T) => string): Sidebar {
  const projects = [...sidebar.projects];
  const idOf = new Map(projects.map((p) => [p.name.toLowerCase(), p.id]));
  const add = (name: string) => {
    const n = name.trim().slice(0, 40);
    const k = n.toLowerCase();
    if (!n || k === NO_FOLDER.toLowerCase() || idOf.has(k)) return;
    const id = `group-${Array.from(n, (c) => c.codePointAt(0)!.toString(16)).join('-')}`;
    projects.push({ id, name: n });
    idOf.set(k, id);
  };
  for (const g of groupNames) add(g);
  const taskProjects = { ...sidebar.taskProjects };
  for (const t of tasks) {
    if (taskProjects[t.id]) continue;
    const g = groupOf(t).trim();
    if (!g) continue;
    add(g);
    const id = idOf.get(g.slice(0, 40).toLowerCase());
    if (id) taskProjects[t.id] = id;
  }
  return { ...sidebar, sort: sidebar.sort === 'groups' ? 'folders' : sidebar.sort, projects, taskProjects };
}
