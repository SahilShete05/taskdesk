// The person's to-do list (server/todos.ts): the issues they do themselves, and the groups. The to-dos of done cards
// are issues too; their card ticks them as well (`POST /api/tasks/:id/todo`, which also takes due, remind, group, text).
//   GET    /api/todos[?cards=1]       { todos, groups }; with cards=1 also the done cards' to-dos (older phone apps
//                                    read those from the tasks' `openTodos`, so they are left out by default)
//   POST   /api/todos                 { text, notes?, group?, due?, remind?, taskId? } → the to-do
//   POST   /api/todos/:id             the fields to change (also done: true|false) → the to-do
//   DELETE /api/todos/:id
//   POST   /api/todos/groups          { name } → the group (an existing one of that name, if there is one)
//   POST   /api/todos/groups/:id      { name?, color? }
//   DELETE /api/todos/groups/:id      its to-dos stay, without a group
import type { Router } from './router.ts';
import { json, jsonCached, readBody, route } from './router.ts';
import { getSettings } from '../settings.ts';
import { addGroup, addTodo, listTodos, removeGroup, removeTodo, updateGroup, updateTodo } from '../todos.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'todos') return false;
    const person = ctx.person;
    // The person turned off agent edits of their to-dos (settings.ts `agentTodos`): an agent may still read them.
    if (method !== 'GET' && (ctx.actor.kind === 'agent' || !!ctx.via) && getSettings(person).agentTodos === 'off') return json(res, 403, { error: 'This person turned off agent edits of their to-dos (Settings › To-dos › AI agents).' });
    try {
      if (parts.length === 2) {
        // With an ETag (router.ts jsonCached): the phones read it with every list poll and mostly get a 304.
        if (method === 'GET') return jsonCached(req, res, listTodos(person, { cards: url.searchParams.get('cards') === '1' }));
        if (method === 'POST') return json(res, 200, addTodo(person, await readBody(req)));
      }
      if (parts[2] === 'groups') {
        if (parts.length === 3 && method === 'POST') return json(res, 200, addGroup(person, (await readBody(req)).name));
        if (parts.length === 4 && method === 'POST') return json(res, 200, updateGroup(person, parts[3], await readBody(req)));
        if (parts.length === 4 && method === 'DELETE') {
          removeGroup(person, parts[3]);
          return json(res, 200, { ok: true });
        }
      } else if (parts.length === 3) {
        if (method === 'POST' || method === 'PATCH') return json(res, 200, updateTodo(person, parts[2], await readBody(req)));
        if (method === 'DELETE') {
          removeTodo(person, parts[2]);
          return json(res, 200, { ok: true });
        }
      }
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
    return json(res, 404, { error: 'Not found' });
  });
}
