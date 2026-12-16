// The phones use the web's catalogue and prompt, including the person's existing company and
// team suggestions. No account data is read here. Only the names already on that phone go in.
import { builderPrompt } from '../web/botdir.ts';
import { TEMPLATES } from '../web/bottemplates.ts';

const field = (x: unknown) => typeof x === 'string' ? x.trim() : '';
const names = (x: unknown) => Array.isArray(x) ? x.map(field).filter(Boolean).slice(0, 100) : [];

export function hireBrief(body: Record<string, unknown>) {
  const id = field(body.id), want = field(body.want);
  if (!/^[0-9a-f]{8}$/.test(id) || !want) return { error: 'A new chat id and a job are required.' };
  const start = TEMPLATES.find(t => t.id === body.template);
  if (body.template && !start) return { error: 'Unknown Bot template.' };
  const chosen = { company: field(body.company), unit: field(body.unit) };
  return { prompt: builderPrompt(id, want, names(body.companies), start, names(body.units), false, chosen) };
}
