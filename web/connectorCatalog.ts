// The common services, ready to connect with one click (web/ConnectorCatalog.tsx on the Connectors page, and the
// setup agent's list in server/setupitems.ts). `add` is what `taskdesk add` takes: a kit id from `taskdesk search`
// (a tested recipe or the official MCP registry) or the https address of the vendor's own MCP server.
// `how`: login = a browser sign-in (a small window, right on the page), none = nothing to sign in to; key = an API
// key, app = an OAuth app of the person's own (the service does not let apps register), account = a Google/Microsoft
// account: these three need more than one click, so a Taskdesk task does them for the person (`byAgent`).

export type CatalogGroup = "work" | "tasks" | "code" | "cloud" | "sales" | "money" | "data" | "design" | "web" | "auto";
export type CatalogEntry = { id: string; title: string; about: string; add: string; how: "login" | "key" | "app" | "account" | "none"; group: CatalogGroup; popular?: boolean; color: string; logo?: string };

// The titles, `about` and HOW_TEXT stay English here (the server reads them too); the web translates them where it shows them.
export const CATALOG_GROUPS: { id: CatalogGroup; title: string }[] = [
  { id: "work", title: "Mail, chat and files" }, // i18n-ignore
  { id: "tasks", title: "Projects and docs" }, // i18n-ignore
  { id: "code", title: "Code and dev tools" }, // i18n-ignore
  { id: "cloud", title: "Hosting and databases" }, // i18n-ignore
  { id: "sales", title: "Sales, marketing and support" }, // i18n-ignore
  { id: "money", title: "Payments" }, // i18n-ignore
  { id: "data", title: "Analytics and monitoring" }, // i18n-ignore
  { id: "design", title: "Design, sites and media" }, // i18n-ignore
  { id: "web", title: "Search and web" }, // i18n-ignore
  { id: "auto", title: "Automation" }, // i18n-ignore
];

// Only services with an official connector (the vendor's own MCP server, or our tested recipe), so every Connect works.
export const CATALOG: CatalogEntry[] = [
  { id: "google", title: "Google Workspace", about: "Gmail, Calendar, Drive, Docs, Sheets", add: "google", how: "account", group: "work", popular: true, color: "#4285f4" }, // i18n-ignore
  { id: "ms365", title: "Microsoft 365", about: "Outlook mail and calendar, OneDrive, To Do", add: "ms365", how: "account", group: "work", popular: true, color: "#0078d4" }, // i18n-ignore
  { id: "slack", title: "Slack", about: "Read, search and post messages as you", add: "slack", how: "key", group: "work", popular: true, color: "#4a154b" }, // i18n-ignore
  { id: "zoom", title: "Zoom", about: "Meetings and recordings", add: "io.github.zoom/zoom-meetings", how: "app", group: "work", color: "#0b5cff" }, // i18n-ignore
  { id: "calcom", title: "Cal.com", about: "Bookings and event types", add: "calcom", how: "key", group: "work", color: "#292929" }, // i18n-ignore
  { id: "box", title: "Box", about: "Files, folders and metadata", add: "https://mcp.box.com/mcp", how: "app", group: "work", color: "#0061d5" }, // i18n-ignore
  { id: "notion", title: "Notion", about: "Search, read and edit pages and databases", add: "com.notion/mcp", how: "login", group: "tasks", popular: true, color: "#191919" }, // i18n-ignore
  { id: "atlassian", title: "Jira and Confluence", about: "Issues, pages and Loom (Atlassian)", add: "com.atlassian/atlassian-mcp-server", how: "login", group: "tasks", color: "#0052cc" }, // i18n-ignore
  { id: "asana", title: "Asana", about: "Projects, tasks and goals", add: "https://mcp.asana.com/v2/mcp", how: "app", group: "tasks", color: "#f06a6a" }, // i18n-ignore
  { id: "clickup", title: "ClickUp", about: "Tasks, docs and goals", add: "https://mcp.clickup.com/mcp", how: "login", group: "tasks", color: "#7b68ee" }, // i18n-ignore
  { id: "monday", title: "monday.com", about: "Boards, items and updates", add: "com.monday/monday.com", how: "key", group: "tasks", color: "#ff3d57" }, // i18n-ignore
  { id: "todoist", title: "Todoist", about: "Tasks and projects", add: "net.todoist/mcp", how: "login", group: "tasks", color: "#e44332" }, // i18n-ignore
  { id: "airtable", title: "Airtable", about: "Bases, tables and records", add: "com.airtable/mcp", how: "login", group: "tasks", color: "#18bfff" }, // i18n-ignore
  { id: "github", title: "GitHub", about: "Repos, issues, pull requests and Actions", add: "io.github.github/github-mcp-server", how: "key", group: "code", popular: true, color: "#24292f" }, // i18n-ignore
  { id: "linear", title: "Linear", about: "Issues, projects and cycles", add: "linear", how: "key", group: "code", popular: true, color: "#5e6ad2" }, // i18n-ignore
  { id: "gitlab", title: "GitLab", about: "Projects, issues and merge requests", add: "com.gitlab/mcp", how: "login", group: "code", color: "#fc6d26" }, // i18n-ignore
  { id: "sentry", title: "Sentry", about: "Errors, traces and releases", add: "https://mcp.sentry.dev/mcp", how: "login", group: "code", color: "#362d59" }, // i18n-ignore
  { id: "circleci", title: "CircleCI", about: "Pipelines and test results", add: "com.circleci/mcp", how: "key", group: "code", color: "#343434" }, // i18n-ignore
  { id: "postman", title: "Postman", about: "Collections and API tests", add: "com.postman/postman-mcp-server", how: "key", group: "code", color: "#ff6c37" }, // i18n-ignore
  { id: "context7", title: "Context7", about: "Up-to-date docs for libraries", add: "https://mcp.context7.com/mcp", how: "none", group: "code", color: "#059669", logo: "context7.png" }, // i18n-ignore
  { id: "vercel", title: "Vercel", about: "Deployments, logs and domains", add: "com.vercel/vercel-mcp", how: "login", group: "cloud", color: "#000000" }, // i18n-ignore
  { id: "cloudflare", title: "Cloudflare", about: "Workers, DNS and zones", add: "https://mcp.cloudflare.com/mcp", how: "login", group: "cloud", color: "#f38020" }, // i18n-ignore
  { id: "netlify", title: "Netlify", about: "Sites, deploys and forms", add: "https://netlify-mcp.netlify.app/mcp", how: "login", group: "cloud", color: "#00ad9f" }, // i18n-ignore
  { id: "railway", title: "Railway", about: "Services, deploys and logs", add: "com.railway/mcp", how: "login", group: "cloud", color: "#0b0d0e" }, // i18n-ignore
  { id: "supabase", title: "Supabase", about: "Databases, auth and storage", add: "com.supabase/mcp", how: "login", group: "cloud", color: "#3ecf8e" }, // i18n-ignore
  { id: "neon", title: "Neon", about: "Serverless Postgres", add: "https://mcp.neon.tech/mcp", how: "login", group: "cloud", color: "#00e599" }, // i18n-ignore
  { id: "mongodb", title: "MongoDB", about: "Atlas clusters and data", add: "https://mcp.mongodb.com/mcp", how: "app", group: "cloud", color: "#47a248" }, // i18n-ignore
  { id: "prisma", title: "Prisma", about: "Postgres databases and schema", add: "io.prisma/mcp", how: "key", group: "cloud", color: "#2d3748" }, // i18n-ignore
  { id: "upstash", title: "Upstash", about: "Redis, queues and vectors", add: "io.github.upstash/upstash-mcp-server", how: "login", group: "cloud", color: "#00e9a3" }, // i18n-ignore
  { id: "hubspot", title: "HubSpot", about: "Contacts, deals and companies", add: "hubspot", how: "key", group: "sales", popular: true, color: "#ff7a59" }, // i18n-ignore
  { id: "attio", title: "Attio", about: "Records, lists and notes", add: "https://mcp.attio.com/mcp", how: "login", group: "sales", color: "#0e0e10" }, // i18n-ignore
  { id: "intercom", title: "Intercom", about: "Conversations and contacts", add: "https://mcp.intercom.com/mcp", how: "login", group: "sales", color: "#1f8ded" }, // i18n-ignore
  { id: "mailchimp", title: "Mailchimp", about: "Audiences and campaigns", add: "https://mcp.mailchimp.com/mcp", how: "login", group: "sales", color: "#ffe01b" }, // i18n-ignore
  { id: "resend", title: "Resend", about: "Send and track emails", add: "com.resend/mcp", how: "login", group: "sales", color: "#000000" }, // i18n-ignore
  { id: "stripe", title: "Stripe", about: "Customers, payments and invoices", add: "com.stripe/mcp", how: "login", group: "money", color: "#635bff" }, // i18n-ignore
  { id: "paypal", title: "PayPal", about: "Orders, invoices and disputes", add: "https://mcp.paypal.com/mcp", how: "login", group: "money", color: "#003087" }, // i18n-ignore
  { id: "square", title: "Square", about: "Payments, orders and catalog", add: "https://mcp.squareup.com/mcp", how: "login", group: "money", color: "#3e4348" }, // i18n-ignore
  { id: "posthog", title: "PostHog", about: "Analytics, feature flags and experiments", add: "com.posthog/mcp", how: "login", group: "data", color: "#f54e00" }, // i18n-ignore
  { id: "mixpanel", title: "Mixpanel", about: "Events, funnels and reports", add: "https://mcp.mixpanel.com/mcp", how: "login", group: "data", color: "#7856ff" }, // i18n-ignore
  { id: "datadog", title: "Datadog", about: "Metrics, logs and monitors", add: "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp", how: "login", group: "data", color: "#632ca6" }, // i18n-ignore
  { id: "pagerduty", title: "PagerDuty", about: "Incidents and on-call", add: "io.github.PagerDuty/pagerduty-mcp", how: "app", group: "data", color: "#06ac38" }, // i18n-ignore
  { id: "canva", title: "Canva", about: "Create, edit and export designs", add: "com.canva.mcp/mcp", how: "login", group: "design", color: "#00c4cc" }, // i18n-ignore
  { id: "miro", title: "Miro", about: "Boards and sticky notes", add: "https://mcp.miro.com/mcp", how: "login", group: "design", color: "#ffd02f" }, // i18n-ignore
  { id: "webflow", title: "Webflow", about: "Sites, pages and CMS", add: "com.webflow/mcp", how: "login", group: "design", color: "#146ef5" }, // i18n-ignore
  { id: "wix", title: "Wix", about: "Sites, stores and bookings", add: "https://mcp.wix.com/mcp", how: "login", group: "design", color: "#0c6efc" }, // i18n-ignore
  { id: "framer", title: "Framer", about: "Sites and CMS", add: "https://mcp.framer.com/mcp", how: "login", group: "design", color: "#0055ff" }, // i18n-ignore
  { id: "elevenlabs", title: "ElevenLabs", about: "Voices and speech", add: "io.elevenlabs/mcp", how: "app", group: "design", color: "#000000" }, // i18n-ignore
  { id: "exa", title: "Exa", about: "Web search for agents", add: "ai.exa/exa", how: "none", group: "web", color: "#1818eb" }, // i18n-ignore
  { id: "tavily", title: "Tavily", about: "Search and extract pages", add: "https://mcp.tavily.com/mcp", how: "login", group: "web", color: "#2b2d42" }, // i18n-ignore
  { id: "brave", title: "Brave Search", about: "Web, news and images", add: "io.github.brave/brave-search-mcp-server", how: "key", group: "web", color: "#fb542b" }, // i18n-ignore
  { id: "firecrawl", title: "Firecrawl", about: "Crawl and scrape pages", add: "io.github.firecrawl/firecrawl-mcp-server", how: "key", group: "web", color: "#fa5d19" }, // i18n-ignore
  { id: "apify", title: "Apify", about: "Ready-made scrapers", add: "com.apify/apify-mcp-server", how: "key", group: "web", color: "#246dff" }, // i18n-ignore
  { id: "zapier", title: "Zapier", about: "Actions in 8,000+ other apps", add: "com.zapier/mcp", how: "login", group: "auto", color: "#ff4f00" }, // i18n-ignore
  { id: "make", title: "Make", about: "Your scenarios as tools", add: "com.make/mcp-server", how: "login", group: "auto", color: "#6d00cc" }, // i18n-ignore
];

/** The entry's logo under web/public/connectors (SOURCES.md there): `<id>.svg` unless the entry names its own file. */
export const logoOf = (e: CatalogEntry) => `/connectors/${e.logo ?? `${e.id}.svg`}`;

export const HOW_TEXT: Record<CatalogEntry["how"], string> = {
  login: "Sign in in a small window",
  key: "A Taskdesk chat gets the API key for you",
  app: "A Taskdesk chat sets up the sign-in for you",
  account: "A Taskdesk chat signs in the account with you",
  none: "No sign-in needed",
};

/** Connect needs more than one click (a key, an own OAuth app, an account): a Taskdesk task does it for the person. */
export const byAgent = (e: Pick<CatalogEntry, "how">) => e.how === "key" || e.how === "app" || e.how === "account";

// Parts of an address or registry name that say nothing about the service.
const GENERIC = ["mcp", "com", "io", "net", "ai", "app", "dev", "api", "v1", "v2", "server", "github", "www"];

/**
 * Google: the open connector (workspace-mcp) needs a Google OAuth client, and a self-hosted install ships none
 * (kit/docs/connectors.md "Google": Google's terms keep Taskdesk's own clients out of this repository; only Taskdesk
 * Cloud servers have them). So the brief tries every way without a new Google Cloud project first, in this order:
 * which account; a client already here (the key store, or Taskdesk Cloud's); on a person's own computer Claude's own
 * Gmail/Calendar/Drive connectors (a shared server's Claude accounts are setup tokens everyone shares, which carry no
 * one's claude.ai connectors); and only then a card that says why a project is needed and what it takes, the project
 * itself only after a yes.
 */
function googleSteps({ shared, signIn }: { shared: boolean; signIn: (n: string) => string }): string[] {
  const add = `\`taskdesk add google --account <short name> --email <address>\`, then sign it in: ${signIn("<the connector's name>")} Only a step only I can do goes on a card.`;
  const kit = 'the kit is two folders up from `readlink -f "$(command -v taskdesk)"`';
  return [
    "Ask me on a card which Google account to connect (offer the addresses you know from my saved logins), unless only one fits.",
    `Use a Google OAuth client that is already here: \`taskdesk secret list --all\` names GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET (someone of the team made one; never print a value), or this is a Taskdesk Cloud server and \`/etc/taskdesk/oauth/google.json\` has a \`desktop\` client (the kit takes it by itself). Then ${add}`,
    ...(!shared
      ? [
          `No client here: on this computer of mine, offer Claude's own Gmail, Google Calendar and Google Drive connectors on a card, when Claude Code here is signed in with my claude.ai login (\`claude auth status\`; an API key or a long-lived setup token does not count). They need no Google Cloud project: I turn them on at claude.ai › Settings › Connectors and Claude sessions here get them by themselves (\`claude mcp list\` shows them as "claude.ai Gmail" and so on). Say on the card that they reach only Claude sessions, not Codex, Antigravity or other models, and have fewer tools than the open connector (no archive, labels or filters in Gmail). On my pick, wait until I turned them on, then check them.`,
        ]
      : []),
    `Only when none of these fits${shared ? "" : " (or I want the open connector after all)"}: put up one card that says why a Google Cloud project is needed (Google gives no OAuth client without one, and this install has none yet) and what it takes (about 10 minutes in the Google Cloud console under my Google account: a project, the APIs, the consent screen published, a Desktop client; one client serves the whole team), with No as an option. Never start a project on your own. Only on my yes: make it yourself in ${shared ? "the server browser" : "the browser"} (sign in with \`login_fill\` where you can), following the kit's docs/connectors.md, section "Google" (${kit}). Import its JSON with \`taskdesk secret import <file>\` (never print it), delete the file, \`taskdesk apply\`, then ${add}`,
  ];
}

/** Is an entry already connected? A connector named like the entry, or one whose name starts with it (google-work). */
export function connectedAs(e: CatalogEntry, names: string[]): string | null {
  const id = e.id.toLowerCase();
  const last = e.add.replace(/^https?:\/\//, "").split(/[/.]/).filter((w) => w && !GENERIC.includes(w));
  return names.find((n) => {
    const x = n.toLowerCase();
    return x === id || x.startsWith(`${id}-`) || last.includes(x);
  }) ?? null;
}

// Connector names that do not start with the catalog id (the kit calls Microsoft 365 "microsoft").
const NAME_ALIAS: Record<string, string> = { microsoft: "ms365" };

/** The catalog entry of a connected connector, by its name (google-work, hubspot-acme, microsoft-janik), or null. */
export function entryOf(name: string): CatalogEntry | null {
  const x = name.toLowerCase();
  const head = x.split("-")[0];
  const id = NAME_ALIAS[head] ?? head;
  return CATALOG.find((e) => e.id === id) ?? CATALOG.find((e) => connectedAs(e, [x]) === x) ?? null;
}

/** The name a new connector got: the one in `after` that was not in `before`. */
export const newName = (before: string[], after: string[]) => after.find((n) => !before.includes(n)) ?? null;

/**
 * The prompt of the task that connects one service for the person: a key, an OAuth app of their own or an account
 * (`byAgent`), a failed in-place sign-in, or every Connect on a computer on its own. The agent does every step it
 * can itself (the server browser, the person's saved logins), so the person does as little as possible.
 * `shared`: a shared server (Taskdesk's own sign-in and its redirect), else a computer on its own (the kit's).
 */
export function connectPrompt(e: CatalogEntry, { shared = false, failed }: { shared?: boolean; failed?: string } = {}): string {
  const name = e.id;
  // On a shared server Taskdesk's own sign-in (its link comes back to the server); on a computer on its own the kit's,
  // which comes back to localhost.
  const kitSignIn = (n: string, browser: string) =>
    `\`taskdesk gateway login ${n} --start\` gives the link (JSON, \`url\`); open it in ${browser} and sign in; the browser then ends on a http://localhost:53682/callback… page that does not load: pass that whole address to \`taskdesk gateway login --finish '<address>'\`.`;
  const signIn = (n: string) =>
    shared
      ? `\`api\` POST /api/logins/login with {"name": "${n}"} gives the link; open it in the server browser and finish it with \`login_fill\`.`
      : kitSignIn(n, "Chrome");
  const redirectStep = shared
    ? `the address from \`api\` GET /api/logins/redirect?name=${name}`
    : "`http://localhost:53682/callback`";
  const steps =
    e.how === "none"
      ? [`\`taskdesk add ${e.add} --name ${name}\`. Nothing to sign in to.`]
      : e.how === "key"
        ? [
            `\`taskdesk add ${e.add} --name ${name}\`. It names the key it waits for.`,
            `Get that key yourself: open the service's API key page in the server browser, sign in with \`login_fill\` (a "Sign in with Google" button, then \`login_fill\` on Google's page), create a key named "Taskdesk" with the least rights the connector needs.`,
            "Put it straight into the key store, never into a message to me, a file or a log: pipe it into `taskdesk secret set <NAME> --stdin` without printing it. Then `taskdesk apply`.",
            "Only when the service blocks you (no saved login, 2FA on my phone, a paid plan): ask me on a card for exactly that one step, or for the key through a command card with `taskdesk secret set <NAME>` and `secret: true`.",
          ]
        : e.how === "app"
          ? [
              `${e.title} does not let apps register themselves, so the sign-in needs an OAuth app of my own. Create it yourself in ${e.title}'s developer console in the server browser (sign in with \`login_fill\`): name "Taskdesk", redirect URL ${redirectStep}, the scopes the connector needs.`,
              "Store its client secret (if it has one) like a key: pipe it into `taskdesk secret set " + name.toUpperCase().replace(/[^A-Z0-9]+/g, "_") + "_OAUTH_CLIENT_SECRET --stdin` without printing it.",
              `\`taskdesk add ${e.add} --name ${name} --client-id <its client id> --client-secret-key ${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_OAUTH_CLIENT_SECRET\` (leave out the secret part when the app has none).`,
              `Then the sign-in: ${signIn(name)} Only a step only I can do (2FA, a consent only I may give) goes on a card, with the link.`,
              "When the service has no developer console for me, or another official way works without an own app (a personal access token), use that instead.",
            ]
          : e.id === "google"
            ? googleSteps({ shared, signIn })
            : e.how === "account"
            ? [
                `Ask me on a card which ${e.title} account to connect (offer the addresses you know from my saved logins), unless only one fits.`,
                `\`taskdesk add ${e.add} --account <short name> --email <address>\`, then sign it in: ${signIn("<the connector's name>")} Only a step only I can do goes on a card.`,
              ]
            : [
                `\`taskdesk add ${e.add} --name ${name}\`.`,
                `Sign it in: ${signIn(name)} Only a step only I can do (2FA, a consent only I may give) goes on a card, with the link.`,
                // Vercel, Intercom and Square register apps only for a return address on this machine (localhost), not
                // for the server's https one: the kit's own sign-in uses localhost and works from the server browser.
                ...(shared
                  ? [`When the service refuses this server's return address (the registration or sign-in names the redirect URI, "invalid_redirect_uri", "not in allowlist"), sign in the kit's way instead: ${kitSignIn(name, "the server browser")}`]
                  : []),
              ];
  return `Connect ${e.title} as a connector for all my agents, and do every step yourself.
${failed ? `\nConnecting it right on the Connectors page failed: ${failed}\n` : ""}
${steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}
${steps.length + 1}. Check it: \`taskdesk doctor\`, then one real call of a read-only tool of the new connector. Fix what fails.
${steps.length + 2}. Tell me in one line that it works (Settings › Connectors shows it as connected).

Never ask for a password and never write a key into a message to me. Ask me only for what only I can do.`;
}
