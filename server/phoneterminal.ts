// The phones use request/response even for the terminal. The phone listener never attaches to the web's terminal
// sockets. A shell block must be exactly the block the person saw, still present on a visible agent message.
import { perEvent } from '../web/evcache.ts';
import { marked } from 'marked';
import { commandOf, SHELL_LANGS } from '../web/shellblock.ts';
import type { ChatEvent } from './store.ts';

export const shellBlocks = perEvent((event: ChatEvent): string[] => {
  if (event.kind !== 'assistant' || !/\x60{3}|~{3}/.test(event.text)) return [];
  const commands = [];
  for (const token of marked.lexer(event.text)) {
    if (token.type !== 'code' || typeof token.lang !== 'string') continue;
    const lang = token.lang.split(/\s/)[0].toLowerCase();
    if (!SHELL_LANGS.has(lang)) continue;
    const command = commandOf(token.text, lang);
    if (command) commands.push(command);
  }
  return commands;
});

export function shellBlock(event: ChatEvent | undefined, block: unknown): string | undefined {
  if (!event || event.hidden || typeof block !== 'string') return;
  return shellBlocks(event).find(command => command === block);
}
