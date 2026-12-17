// Issues (server/issues.ts, docs/todos.md): the issue tracker, shared with the team.
//   GET    /api/issues[?task=<id|self>]       { issues, groups, labels, people, me }
//   POST   /api/issues                        { title, notes?, status?, priority?, labels?, group?, assignee?, due?, remind? } → the issue
//   POST   /api/issues/restore                { issue } puts a removed one back (Undo)
//   POST   /api/issues/groups                 { name, color?, shared?, key? } → the group
//   POST   /api/issues/groups/:id             { name?, color?, shared?, key? }
//   DELETE /api/issues/groups/:id             its issues stay, without a group
//   POST   /api/issues/labels                 { name, color?, was? } adds, recolours or renames (was) a label, only on the issues the caller sees
//   DELETE /api/issues/labels/:name
//   GET    /api/issues/import/linear          { teams, own } the Linear teams the person's key (or the server's) sees
//   POST   /api/issues/import/linear          { teams?: ["LIN"] } the open Linear issues (again: new ones + status changes)
//   GET    /api/issues/import/github          { repos } the repositories the person's GitHub login reads
//   POST   /api/issues/import/github          { repos: ["owner/name"] } their open issues (again: new ones + status changes)
//   POST   /api/issues/import/csv             { csv, name, preview? } a CSV export (Jira, Asana, Trello, …); preview: what it brings
//   GET    /api/issues/:idOrKey
//   POST   /api/issues/:idOrKey               the fields to change
//   DELETE /api/issues/:idOrKey
import type { Router } from './router.ts';
import { isAdmin } from '../authz.ts';
import { json, jsonCached, readBody, route } from './router.ts';
import { addGroup, addIssue, agentTodoRefusal, findIssue, meOf, listIssues, removeGroup, removeIssue, removeLabel, restoreIssue, setLabel, updateGroup, updateIssue, type Issue } from '../issues.ts';
import { NO_LINEAR_KEY, githubRepos, importCsv, importGithub, importLinear, importStatus, linearKeyFor, linearTeams, previewCsv, recordRun } from '../issueimport.ts';
import { getPerson, isMultiplayer } from '../people.ts';
import { tidyLater } from '../issuetidy.ts';
import { getSettings } from '../settings.ts';

/** A person's agentTodos setting is off ('me': the single person of this install). */
const agentTodosOff = (id: string) => getSettings(id === 'me' ? null : id).agentTodos === 'off';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'issues') return false;
    const person = ctx.person;
    // An agent's call (tools.ts `api`): the activity says "agent".
    const agent = ctx.actor.kind === 'agent' || !!ctx.via;
    const actor = { person, agent };
    try {
      if (parts.length === 2) {
        if (method === 'GET') {
          const task = url.searchParams.get('task');
          const open = url.searchParams.get('open') === 'mine' ? 'mine' : undefined;
          // With an ETag (router.ts jsonCached): the phones read it with every list poll and mostly get a 304.
          return jsonCached(req, res, listIssues(person, { ...(task ? { task } : {}), ...(open ? { open } : {}) }));
        }
        if (method === 'POST') {
          const body = await readBody(req);
          const tidy = body.tidy === true && !agent;
          delete body.tidy;
          const refused = agent ? agentTodoRefusal(meOf(person), undefined, body, agentTodosOff) : null;
          if (refused) return json(res, 403, { error: refused });
          const i = addIssue(actor, body);
          // Quick add: a small model names, files and labels it in the background (issuetidy.ts).
          if (tidy) tidyLater(person, i);
          return json(res, 200, i);
        }
      }
      if (parts[2] === 'restore' && parts.length === 3 && method === 'POST') {
        const body = await readBody(req);
        if (!body.issue || typeof body.issue !== 'object') return json(res, 400, { error: 'Send the issue to put back.' });
        const refused = agent ? agentTodoRefusal(meOf(person), undefined, body.issue as Record<string, unknown>, agentTodosOff) : null;
        if (refused) return json(res, 403, { error: refused });
        return json(res, 200, restoreIssue(person, (body.issue ?? body.id) as { id?: unknown }));
      }
      if (parts[2] === 'groups') {
        if (parts.length === 3 && method === 'POST') return json(res, 200, addGroup(person, await readBody(req)));
        if (parts.length === 4 && method === 'POST') return json(res, 200, updateGroup(person, parts[3], await readBody(req)));
        if (parts.length === 4 && method === 'DELETE') {
          removeGroup(person, parts[3]);
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'Not found' });
      }
      if (parts[2] === 'labels') {
        if (parts.length === 3 && method === 'POST') return json(res, 200, setLabel(person, await readBody(req)));
        if (parts.length === 4 && method === 'DELETE') {
          removeLabel(person, decodeURIComponent(parts[3]));
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'Not found' });
      }
      if (parts[2] === 'import' && parts.length === 3 && method === 'GET') return json(res, 200, importStatus(person));
      if (parts[2] === 'import' && parts.length === 4) {
        // Only the person imports (their keys and logins read it), never an agent.
        if (agent) return json(res, 403, { error: 'The person starts an import (Settings › To-dos › Import to-dos).' });
        if (parts[3] === 'linear') {
          const k = linearKeyFor(person);
          if (!k) return json(res, 400, { error: NO_LINEAR_KEY, needsKey: true });
          // The server's key reads the whole workspace: on a shared server only an admin imports with it.
          if (!k.own && isMultiplayer() && !isAdmin(ctx)) return json(res, 400, { error: NO_LINEAR_KEY, needsKey: true });
          if (method === 'GET') return json(res, 200, { teams: await linearTeams(k.key), own: k.own });
          if (method === 'POST') {
            const body = await readBody(req);
            const teams = Array.isArray(body.teams) ? body.teams.map(String) : undefined;
            return json(res, 200, recordRun(person, 'linear', teams ?? [], await importLinear(person, k.key, teams)));
          }
        }
        if (parts[3] === 'github') {
          const p = person && isMultiplayer() ? getPerson(person) : undefined;
          if (method === 'GET') return json(res, 200, { repos: await githubRepos(p) });
          if (method === 'POST') {
            const body = await readBody(req);
            const repos = Array.isArray(body.repos) ? body.repos.map(String) : [];
            return json(res, 200, recordRun(person, 'github', repos, await importGithub(person, repos)));
          }
        }
        if (parts[3] === 'csv' && method === 'POST') {
          // An export of a few thousand rows: up to 8 MB.
          const body = await readBody(req, 8 * 1024 * 1024);
          const csv = typeof body.csv === 'string' ? body.csv : '';
          const name = typeof body.name === 'string' ? body.name.slice(0, 120) : 'Imported';
          if (!csv.trim()) return json(res, 400, { error: 'The file is empty.' });
          return json(res, 200, body.preview ? previewCsv(csv, name) : recordRun(person, 'csv', [name], importCsv(person, csv, name)));
        }
        return json(res, 404, { error: 'Not found' });
      }
      if (parts.length === 3) {
        if (method === 'GET') {
          const i = findIssue(person, parts[2]);
          return i ? json(res, 200, i) : json(res, 404, { error: 'No such issue.' });
        }
        if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
          const body = method === 'DELETE' ? undefined : await readBody(req);
          const refused = agent ? agentTodoRefusal(meOf(person), findIssue(person, parts[2]), body, agentTodosOff) : null;
          if (refused) return json(res, 403, { error: refused });
          if (body) return json(res, 200, updateIssue(actor, parts[2], body));
          removeIssue(person, parts[2]);
          return json(res, 200, { ok: true });
        }
      }
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
    return json(res, 404, { error: 'Not found' });
  });
}
