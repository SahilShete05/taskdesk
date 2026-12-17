// Every area's German dictionary, merged in web/i18n/de.ts. One file per area keeps parallel work apart.
import { DE_APP } from './app.ts';
import { DE_CHAT } from './chat.ts';
import { DE_TOOLS } from './tools.ts';
import { DE_TODOS } from './todos.ts';
import { DE_ONBOARDING } from './onboarding.ts';
import { DE_LOGINS } from './logins.ts';
import { DE_MESSENGERS } from './messengers.ts';
import { DE_PAGES } from './pages.ts';
import { DE_SETTINGS } from './settings.ts';
import { DE_UNDO } from './undo.ts';
import { DE_SERVER } from './server.ts';
import { DE_LOAD } from './load.ts';
import { DE_SLACK } from './slack.ts';
import { DE_VOICE } from './voice.ts';
import { DE_INBOXSPLIT } from './inboxsplit.ts';
import { DE_SNIPPETS } from './snippets.ts';
import { DE_SENDTIME } from './sendtime.ts';
import { DE_INBOXCAL } from './inboxcal.ts';
import { DE_PEOPLE } from './people.ts';
import { DE_SECRETS } from './secrets.ts';
import { DE_SERVERS } from './servers.ts';
import { DE_KEYBINDINGS } from './keybindings.ts';
import { DE_SEARCH } from './search.ts';
import { DE_BOTS } from './bots.ts';

export const PARTS: Record<string, Record<string, string>> = {
  app: DE_APP,
  chat: DE_CHAT,
  tools: DE_TOOLS,
  todos: DE_TODOS,
  onboarding: DE_ONBOARDING,
  logins: DE_LOGINS,
  messengers: DE_MESSENGERS,
  pages: DE_PAGES,
  settings: DE_SETTINGS,
  undo: DE_UNDO,
  server: DE_SERVER,
  load: DE_LOAD,
  slack: DE_SLACK,
  voice: DE_VOICE,
  inboxsplit: DE_INBOXSPLIT,
  snippets: DE_SNIPPETS,
  sendtime: DE_SENDTIME,
  inboxcal: DE_INBOXCAL,
  people: DE_PEOPLE,
  secrets: DE_SECRETS,
  servers: DE_SERVERS,
  keybindings: DE_KEYBINDINGS,
  search: DE_SEARCH,
  bots: DE_BOTS,
};
