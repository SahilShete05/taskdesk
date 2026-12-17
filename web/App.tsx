import { PHONE_QUERY, useMedia } from "./useMedia.ts";
import { BotDetails, BotTopBento, type BentoViewKind } from "./BotDetails.tsx";
import type { AskGoal } from "./BotGoal.tsx";
import { expression } from "./botface.ts";
import { ariaKeys, keyText, isPanelKey, modKey } from "./keys.ts";
import { environmentsAction } from "./envaction.ts";
import { setCustomKeys, type KeyAction } from "./keymap.ts";
import { KeybindingsPage } from "./Keybindings.tsx";
import { keyAway } from "./surface.tsx";
import { StarPrompt, StarTick } from "./StarPrompt.tsx";
import { noteSent } from "./star.ts";
import { KeyHint } from "./KeyHint.tsx";
import { OFF_KEY as KEY_HINTS_OFF } from "./keyhints.ts";
import { cloneElement, Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { runNextNow, runJobNow, toggleAllJobs, toggleJob } from "./jobs.tsx";
import {
  api,
  wsUrl,
  type AccountInfo,
  type ChatEvent,
  type Command,
  type GitInfo,
  type Task,
} from "./api.ts";
import { Chat, EXPLAIN, PICK_SEND, PICK_TOGGLE, type CardRef } from "./Chat.tsx";
import { DROP_QUOTE, QUOTE_MSG, QUOTE_SELECTION } from "./quote.ts";
import { chatOf as storedChat, hasChat, liveEvent, loadedChats, olderOf, partStart, setChat as storeChat, setOlder, updateChat } from "./eventstore.ts";
import { applyDelta, chatLoadError, chatsToTrim, newerVersion, openChatToLoad, prependPage, reloadOnReconnect, trimChat } from "./chatload.ts";
import { CHAT_CAP, CHAT_PAGE, CHAT_TAIL } from "./chattail.ts";
import { reportError } from "./errors.ts";
import { OPEN_FIND } from "./find.ts";
import { terms } from "./search.ts";
import { TO_NEWEST } from "./ChatScroll.tsx";
import { hasPr, prQuery } from "./prs.ts";
import { askArchive, foundInArchive, taskMatches, type ArchiveFound } from "./tasksearch.ts";
import {
  AccountSwitch,
  TaskModel,
  CommandPalette,
  RemindDialog,
  type PaletteCommand,
} from "./dialogs.tsx";
import { AddServerDialog, SERVER_PICK_KEY, serverCommands, serverKeyLabel, useServers } from "./ServerSwitch.tsx";
import { here, hubLabel, isServerMode, setMode } from "./mode.ts";
import { RecordingPill, VOICE_CANCEL, VOICE_RETRY, VOICE_SETTING } from "./Voice.tsx";
import { getCaps, has, setCaps, type Caps, type ServerCaps } from "./caps.ts";
import { canNotify, newInNeedsInput, notifyNew, notifyTeammate } from "./notify.ts";
import { chime, SOUND_OFF_KEY, soundOnAt } from "./sound.ts";
import { SoundPick } from "./SoundPick.tsx";
import { agentCommandAllowed, agentTarget, openOnRaise } from "./stayput.ts";
import { clearShown, ensureWebPush, onWebPushOpen } from "./webpush.ts";
import { PROJECT_SETTINGS, ProjectPage } from "./ProjectPage.tsx";
import { type Draft, notStarted, readWaiting, rescueStart, saveWaiting } from "./newdraft.ts";
import { NEW_TASK_FOCUS, NewSession, newTaskId, openRepeat, type NewTask } from "./NewSession.tsx";
import { cancelableVoice, retryableVoice, type Recording } from "./voice.ts";
import { joinSaid, type Dictated } from "./voicetext.ts";
import { I } from "./icons.tsx";
import { ROW_WORD_TEXT, rowKind, rowMark, rowMarkText, rowWord } from "./rowstatus.ts";
import { BotFace, followBotPointer, startBotRowHover, stopBotPointer, stopBotRowHover, type BotAlert } from "./BotFace.tsx";
import { ago, duration, folderName } from "./md.tsx";
import { agoText } from "./ago.ts";
import { splitIssueKey } from "./issuekey.ts";
import { cronText, nextRunText, Panel, schedTitle } from "./Panel.tsx";
import { Connectors } from "./Connectors.tsx";
import { PlacesDialog } from "./Places.tsx";
import { APP_LINK, LINK_EVENT, PREVIEW_LINK, linkChoice, linksInServerBrowser, localhostIsMac, openExternal, openLinkAs, previewable, safeHref, serverBrowserUrl, forgetLinkChoice } from "./links.ts";
import { LinkChoicePopup } from "./LinkChoice.tsx";
import { ArtifactPane, outsideFramed, DEV_RESTART, ELEMENT_PICK, PREVIEW_FULL, PREVIEW_SHOT } from "./Artifact.tsx";
import { isFilePreview } from "./framehost.ts";
import { routeLink, shareLink } from "./netlinks.ts";
import { Dividers, resetWidths } from "./Dividers.tsx";
import { SLASH_RUN, type SlashRunDetail } from "./SlashMenu.tsx";
import type { BotStats, ChatSummary, Link, MacPage, Place, RemindFrom, SecretsNeeds, Sidebar, SystemStatus, WhatsAppSummary } from "./api.ts";
import { nowLine, setViewOnly } from "./api.ts";
import { remindAtOf, whenText } from "./when.ts";
import { archiveKey, botAway, fixedBotListed, needsYou, needsYouShown, quietAway, viewFor, viewOf, type View } from "./view.ts";
import { LinkPicker, taskLinks } from "./LinkPicker.tsx";
import { TerminalPane } from "./TerminalLazy.tsx";
import type { TermSpec } from "./Terminal.tsx";
import { ChangesView, FilesView, dropFiles, focusChangeFile, openFilesOf, openInFiles, useOpenFiles } from "./SidePane.tsx";
import { LocalBrowserList } from "./LocalBrowserList.tsx";
import { localBrowserKind, localBrowserName, localBrowserTabName, mergeSeen, pageToOpen } from "./localbrowser.ts";
import { OPEN_FILE_EVENT, chatPath, type OpenFileDetail } from "./filetree.ts";
import { baseName } from "./sidepane.ts";
import { RightPanel, useChangeCounts, type LauncherItem, type PanelTab } from "./RightPanel.tsx";
import { CLOSED, activeTab, closeTab, keepOnly, filePath, hidePanel, instKey, instOf, instanceFor, instId, isNarrow, nextInstance, openTab, panelMode, readAll, setOne, showPanel, splitKey, toggleTab, toolOf, visibleTabs, writeAll, type PanelTabs, type TabId, type Tool } from "./paneltabs.ts";
import { providerCan, refreshModels, useModels } from "./Models.tsx";
import { triggerDetail } from "./modeloptions.ts";
import { OPEN_MODEL_EFFORT, OPEN_MODEL_PICKER, optionsOf } from "./ModelPicker.tsx";
import { needsPerson } from "./view.ts";
import { isPriority, priorityFirst, rankFirst, priorityLeft, PRIORITY_CHOICES } from "./priority.ts";
import { isPinned, pinsAfter, pinSections, PINNED_HEAD, REST_HEAD, withPins } from "./pins.ts";
// Whose pins the sidebar shows (web/pins.ts): mine; '' in single-user mode.
const pinWho = () => myId() ?? "";
import { forLists, linkTarget, mainOf, readSidePicks, shownSide, sideChatCounts, sideChatsOf, sideRedirect, stepChat, stepSide } from "./sidechats.ts";
import { giveSideInput, setSideRoot, sideOwns } from "./chatowner.ts";
import { SideTabs } from "./SideTabs.tsx";
import { Peek } from "./Peek.tsx";
import { RESYNC_MS, loadRetryMs, mergeLoaded, mergeSome } from "./tasksync.ts";
import { amAdmin, canDo, filterTasks, isMine, nextWho, isMultiplayer, myBot, myId, onlyText, personName, setMe, teammateNote, type Me, type OwnerAction, type Who } from "./team.ts";
import { HANDOVER_EVENT, OFFER_HEAD, handoverShown, offeredToMe, withOffers } from "./takeover.ts";
import { Avatar } from "./Team.tsx";
import { AccountRow } from "./AccountRow.tsx";
import { getLang, langOf, serverText, setLang, t as tr, useLang, type Lang, uiLocale, whenAt } from "./i18n.ts";
import { setThemePref, themeOf, useThemePref } from "./theme.ts";
import { LOAD_MACHINE, LoadPage } from "./Load.tsx";
import { Logins, SIGNIN_CHANNEL, SIGNIN_POPUP, popupFor } from "./Logins.tsx";
import { CHROME_BRIDGE_EVENT, MAC_EVENT, MacDialog, ComputerPlacement, YourChrome, PendingComputerNotice, SITE_LOGINS_EVENT, closingText, openMacLog, SiteLoginRequests, useApprovalPrompts, MAC_TASKS, USE_MAC, refreshMac, useMac } from "./Mac.tsx";
import { BugReport, type ReportOpen } from "./BugReport.tsx";
import { clientInfo, statusText, takeScreenshot } from "./bugreport.ts";
import type { BugReportRow, PairedMacRow, PwComputer, ServerUpdate, UpdateChannel, VersionInfo } from "./api.ts";
import { promptFor, switchNotice, type SwitchComputer } from "./bindswitch.ts";
import { BIND_SWITCH, BIND_SWITCH_CLOSED, BindSwitchDialog } from "./BindSwitch.tsx";
import { CHANNEL_CHOICES, channelName, failureState, kindLabel, nightlyLine, REPORT_CHOICES, trackWarning, updateLine, type CareReports, type CareStatus } from "./care.ts";
import { behindNotice, UPDATE_COMMAND } from "./behind.ts";
import { autoHideMs, ended, serverBefore, serverFeed, updateView, type ServerBefore, type UpdateFeed } from "./updateprogress.ts";
import { Toast, type ToastState } from "./Toast.tsx";
import { ClipToast } from "./ClipToast.tsx";
import { CLIP_EVENT } from "./clipboard.ts";
import { UpdatePanel } from "./UpdateProgress.tsx";
import { AppsBox, appsToShow } from "./AppsBox.tsx";
import { FEATURES, featureOfSection, featureOn, passwordsEntry, type Feature, type FeatureSettings } from "./features.ts";
import { WhatsAppPage, waStateText } from "./WhatsApp.tsx";
import { MessengerPage } from "./Messenger.tsx";
import { IssuesSkeleton } from "./skeletons.tsx";
import { SetupRail, useSetupChecklist } from "./SetupChecklist.tsx";
import { newSecret, OPEN_PASSWORDS, OPEN_SECRET } from "./secretlink.tsx";
import { GithubSettings } from "./GithubSettings.tsx";
import { vaultAction } from "./PasswordVaults.tsx";
import { LiveAccesses, endLive, useLiveAccesses } from "./LiveAccess.tsx";
import { liveLine, liveName } from "./liveaccess.ts";
import { SETUP_ITEMS_EVENT, progress, setupBoxShown, showSetup } from "./setupItems.ts";
import { connectPrompt, type CatalogEntry } from "./connectorCatalog.ts";
import { NEW_TODO, TODOS_EVENT, YourTodos } from "./Todos.tsx";
import { DONE_WINDOWS, GROUPINGS, ORDER_FIELDS, TODOS_DISPLAY, TODOS_GROUP, TODOS_ORDER, TODOS_WHO, WHO } from "./issues.ts";
import { FolderPick, SideSort } from "./SideSort.tsx";
import { SessionMenu } from "./SessionMenu.tsx";
import { boldRow, isUnread } from "./unread.ts";
import { DEFAULT_SIDEBAR, NO_FOLDER, addFolder, moveToFolder, sectionize, sidebarEntries, sidebarOf, updateProject, withGroupProjects } from "./sidesort.ts";
import { Badge as InboxBadge, INBOX_EVENT, InboxList, InboxNoSession, InboxThreadPane, inboxOpensChannels, useInbox } from "./InboxPage.tsx";
import { SendingToast, UndoSendRow } from "./SendTiming.tsx";
import { DefaultFolderRow } from "./DefaultFolder.tsx";
import { needsCount as inboxNeeds } from "./inbox-rules.ts";
import { INBOX_ACT, inboxCommands, inboxSel, keptInboxSource } from "./inboxcommands.ts";
import { MailCompose } from "./MailCompose.tsx";
import { insertSnippetCommand, requestNewSnippet, saveSnippetCommand, SNIPPET_NEW, SnippetsPage } from "./Snippets.tsx";
import { LaterPage, SCHEDULED_ACT, ScheduledPage, type ScheduledAct } from "./TaskPages.tsx";
import { SidePane } from "./Side.tsx";
import { clampShare, openTodoCount, readSide } from "./side.ts";
import { WORK_EVENT, type WorkEvent, type WorkTab } from "./WorkList.tsx";
import { BotSettings, BotTiles, companiesOf, unitsOf, TEMPLATES, type BotTemplate } from "./Bots.tsx";
import { archivedBots, botsBehind } from "./botlist.ts";
import type { BuildExtra } from "./HireBot.tsx";
import { Badge, Button, CloseX, Count, Dot, Empty, Highlight, IconButton, Notice, SearchEmpty, SearchField, Segmented, Select, SetRowsSkeleton, Shimmer, Skeleton, SidebarRow, StatusMark, Kbd } from "./ui.tsx";
import { ChatSkeleton, SidebarDrawersSkeleton, SidebarTasksSkeleton } from "./skeletons.tsx";
import { CHAT_STEPS, chatStepsMode, chatStepsOf, type ChatSteps } from "./turnfold.ts";
import { Input } from "./components/ui/input.tsx";
import { FolderHead, MAX_FOLDER_DEPTH, NewBotFolderPopover, NewFolderButton } from "./BotFolders.tsx";
import { builderPrompt } from "./botdir.ts";
import { emptyNav, visit as navVisit, step as navStep, canBack as navCanBack, canForward as navCanForward, type NavStack } from "./navstack.ts";
import { parseRoute, routeHash, sameRoute, settingsSection, type Route } from "./route.ts";
import { catalogEntries, hitWhere, searchSettings, settingsRows } from "./settingssearch.ts";
import { PRIVACY_URL, webSettingsSections } from "./settingstree.ts";
import { BrowserNotify, WebPushKinds, WebPushRow, LinkWhere, NameField, ProfilePictureField, Settings, SetAdvanced, SetGroup, SetRow, SetSwitch, SetTitle, SubpageRow, type SettingsId, type SettingsSection } from "./Settings.tsx";
import { closePageForTerm, reopenPageForTerm } from "./termsettings.ts";
import { appendStream, clearStream } from "./streamstore.ts";
import { watchDictationEdits } from "./dictlearn.ts";
import { history as undoHistory, isMuted, quote, record, recordCant, undoLast } from "./undo.ts";
import { readHidden, setHidden, SIDE_HIDDEN_KEY, SIDE_ROW_NAME, SIDE_ROWS, SIDEBAR_GROUP_ROWS, type SideRow } from "./sidehide.ts";
import { canResume, KeptUnsent, patches, TaskActions, useOptimisticEvents, useOptimisticTasks } from "./optimistic.ts";
import { doneInInbox, stepFromLeft, upNext } from "./inbox.ts";

/**
 * The desktop app's Update Now (electron/main.cjs `update:now`). Mac: brings the Mac's Taskdesk copy to the newest
 * trunk (true/false). Windows and the Linux AppImage: the app gets its newest release and restarts into it
 * ('restarting', 'downloading', 'latest', 'error', 'off'; electron/updater.cjs); a Linux .deb/.rpm opens the new
 * version's download ('notice').
 */
// The Mac app's "come to the front" (electron/main.cjs 'window:front'): the window's taskdeskApp; a plain browser has none.
// It answers true when it brought the window forward (false while Taskdesk was already the active app); an app
// build from before that answer gives undefined.
const desktopFront = () => {
  const w = window as Window & { taskdeskApp?: { bringToFront?: () => Promise<boolean> | void } };
  return w.taskdeskApp?.bringToFront;
};
type DesktopUpdater = {
  updateNow?: () => Promise<boolean | string>;
  /** The channel this app updates on, and its switch (electron/preload.cjs). */
  updateChannel?: () => Promise<UpdateChannel | null>;
  setUpdateChannel?: (c: UpdateChannel) => Promise<UpdateChannel | null>;
  updateProgress?: () => Promise<UpdateFeed | null>;
  onUpdateProgress?: (cb: (p: UpdateFeed | null) => void) => () => void;
  /** This app's version as a person reads it, "0.3.3 (build 195)" (electron/appversion.cjs). */
  appVersion?: () => Promise<{ version: string; build: number | null; label: string } | null>;
  /** The app's own update, downloaded in the background and applied at the next start (electron/main.cjs
   *  'update:app-state'): { version } while one waits, else null. */
  appUpdate?: () => Promise<AppUpdate | null>;
  onAppUpdate?: (cb: (u: AppUpdate | null) => void) => () => void;
};
type AppUpdate = { version: string | null };
const desktopUpdater = () => (window as Window & { taskdeskApp?: DesktopUpdater }).taskdeskApp;
const macUpdater = () => desktopUpdater()?.updateNow;
// The desktop app's downloaded update whose banner the person closed (its version): it stays closed until a newer one.
const APP_UPDATE_CLOSED_KEY = "app-update-closed";
// When this browser asked the server for an update (ms), kept across a reload: the panel follows it to the end.
const SRV_ASKED_KEY = "srv-update-asked";
// The server's own state when it was asked (its clock, its running commit), kept with it: the panel compares against
// that, never this device's clock against the server's (serverFeed).
const SRV_BEFORE_KEY = "srv-update-before";
const srvBeforeOf = (): ServerBefore | undefined => {
  try {
    const raw = sessionStorage.getItem(SRV_BEFORE_KEY);
    return raw ? (JSON.parse(raw) as ServerBefore) : undefined;
  } catch {
    return undefined;
  }
};
import { dockOf, withNote } from "./dock.ts";
import { DOCK_KEY } from "./Dock.tsx";
import { appVersionLabel, behindLabel, serverVersionLabel, tailscaleNotice, updateLabel } from "./serverinfo.ts";
import { desktopReporter, deviceId, deviceRows, type SeenDevice } from "./devices.ts";
import { clientOs, computerLabel, computerName } from "./device.ts";
import { isTyping, inOverlay } from "./typing.ts";
import { badgeClass } from "./ui/classes.ts";
import { lazyPage, PageSkeleton } from "./lazypage.tsx";
import { inDemo, LEAVE_DEMO_EVENT, OPEN_TASK_EVENT } from "./demolink.ts";

// Opened on demand (web/lazypage.tsx): not part of the start bundle.
const DesignGallery = lazyPage(() => import("./DesignGallery.tsx").then((m) => m.DesignGallery));
const VoicePage = lazyPage(() => import("./VoiceSettings.tsx").then((m) => m.VoicePage));
const Onboarding = lazyPage(() => import("./Onboarding.tsx").then((m) => m.Onboarding));
const ModelsPage = lazyPage(() => import("./ModelsPage.tsx").then((m) => m.ModelsPage), <PageSkeleton kind="models" />);
const UsagePage = lazyPage(() => import("./Usage.tsx").then((m) => m.UsagePage), <PageSkeleton kind="usage" />);
const PairPhone = lazyPage(() => import("./PairPhone.tsx").then((m) => m.PairPhone));
const EnvironmentsPage = lazyPage(() => import("./Environments.tsx").then((m) => m.EnvironmentsPage));
const PasswordsPage = lazyPage(() => import("./Passwords.tsx").then((m) => m.PasswordsPage));
const SecretsPage = lazyPage(() => import("./Secrets.tsx").then((m) => m.SecretsPage));
const ImportSessions = lazyPage(() => import("./ImportSessions.tsx").then((m) => m.ImportSessions));
const WebhooksPane = lazyPage(() => import("./Webhooks.tsx").then((m) => m.WebhooksPane));
const MemoryPage = lazyPage(() => import("./Memory.tsx").then((m) => m.MemoryPage));
const MacBrowserDialog = lazyPage(() => import("./Browser.tsx").then((m) => m.MacBrowserDialog));
const ServerBrowser = lazyPage(() => import("./Browser.tsx").then((m) => m.ServerBrowser));
const AgentBrowserPage = lazyPage(() => import("./AgentBrowser.tsx").then((m) => m.AgentBrowserPage));
const BrowserSitesPage = lazyPage(() => import("./AgentBrowser.tsx").then((m) => m.BrowserSitesPage));
const HomeIpPage = lazyPage(() => import("./AgentBrowser.tsx").then((m) => m.HomeIpPage));
const SignOutSitesPage = lazyPage(() => import("./AgentBrowser.tsx").then((m) => m.SignOutSitesPage));
const HireBot = lazyPage(() => import("./HireBot.tsx").then((m) => m.HireBot), <PageSkeleton kind="hire" />);
const IssuesPage = lazyPage(() => import("./Issues.tsx").then((m) => m.IssuesPage), <IssuesSkeleton />);
const TodosSettingsPage = lazyPage(() => import("./TodoSettings.tsx").then((m) => m.TodosSettingsPage));
const TodoImportPage = lazyPage(() => import("./TodoSettings.tsx").then((m) => m.TodoImportPage));
const ProviderWizard = lazyPage(() => import("./ProviderWizard.tsx").then((m) => m.ProviderWizard), false);
const PeoplePage = lazyPage(() => import("./People.tsx").then((m) => m.PeoplePage));
const ImportComputer = lazyPage(() => import("./ImportComputer.tsx").then((m) => m.ImportComputer));

/** The service says my settings changed (a `settings` message over the WebSocket): read them again. */
const SETTINGS_EVENT = "taskdesk:settings";
/** Read who I am again (`/api/me`): a name changed, or the server said so. */
const ME_EVENT = "taskdesk:me";

// A view is where a task shows. Status is the service's; a reminder or a workflow waiting for its next run hides a task from Needs you.
const inElectron = navigator.userAgent.includes("Electron");
// Add a server (File › Server › Add Server…, every computer): the desktop app's start page with the address field.
// The saved servers and switching between them: useServers (ServerSwitch.tsx).
type ServerApp = { addServer?: () => Promise<boolean>; openCreateServer?: (preset: { provider?: string; size?: string }) => Promise<boolean> };
const addServerApp = () => (window as Window & { taskdeskApp?: ServerApp }).taskdeskApp?.addServer;
const addServer = () => void addServerApp()?.();

// The first three are the tabs at the top; the ones with an icon are entries in the sidebar.
/** Draft: how long until a time, in one short unit (45m, 5h, 4d, 3w). */
const shortIn = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d}d` : `${Math.round(d / 7)}w`;
};
/** The icon in front of each tab at the top (Active, Working, Archive). */
const TAB_ICON: Partial<Record<View, keyof typeof I>> = { input: "activeDot", working: "play", archived: "archive" };
// The labels stay English (the keys of web/i18n.ts): TAB_NAME is translated where it shows.
const TABS: { id: View; label: string; key: string; icon?: keyof typeof I }[] =
  [ // i18n-ignore
    { id: "input", label: "Needs you", key: "I" }, // i18n-ignore
    { id: "working", label: "Working", key: "W" }, // i18n-ignore
    { id: "archived", label: "Archived", key: "A" }, // i18n-ignore
    { id: "reminders", label: "Later", key: "R", icon: "clock" }, // i18n-ignore
    { id: "workflows", label: "Scheduled", key: "F", icon: "repeat" }, // i18n-ignore
  ];
/** Views with a page of their own on a wide screen (web/TaskPages.tsx), and the pages that list tasks or to-dos. */
const VIEW_PAGE: Partial<Record<View, "later" | "workflows">> = { reminders: "later", workflows: "workflows" };
const LIST_PAGES = new Set<string>(["todos", "later", "workflows", "inbox", "project"]);
/** The head above the first Working task in the one Active tab. */
const WORKING_HEAD = "\u0000working";
const TAB_NAME = Object.fromEntries(TABS.map((t) => [t.id, t.label])) as Record<
  View,
  string
>;
const EMPTY: Record<View, [string, string]> = {
  input: [
    "Nothing needs you.",
    "Your agents have it. New questions show up here.",
  ],
  working: [
    "No agent is at work.",
    "Start a chat and the agent works on it in the background.",
  ],
  workflows: [
    "Nothing scheduled.",
    "Start a chat with Repeat on, or ask a chat to do something again and again (“check this channel every morning”). It waits here between runs.",
  ],
  reminders: [
    "Nothing for later.",
    "Press H on a chat to be reminded at a time. Then it comes back to Needs you.",
  ],
  archived: [
    "Nothing archived yet.",
    "Press E on a chat when you are done with it.",
  ],
};
export /** The Archive list sorts by when a task was archived, not by its last change. */
const archivedTime = (t: Task) => t.archivedAt ?? t.updatedAt;

/** How many tasks from the top of the open list load before they are opened. */
const PREFETCH_TOP = 8;
const nextRun = (t: Task) =>
  t.workflow?.jobs.length
    ? Math.min(...t.workflow.jobs.map((j) => j.nextRunAt))
    : null;
/** A Scheduled row's next run, short: "in 25 min", "14:30" today, "Tue 09:00" this week, else "Dec 22". */
function runAtShort(at: number, now: number) {
  const left = at - now;
  if (left <= 60_000) return tr("now");
  if (left < 3600_000) return tr("in {n} min", { n: Math.floor(left / 60_000) });
  const d = new Date(at);
  const time = d.toLocaleTimeString(uiLocale() ?? [], { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === new Date(now).toDateString()) return time;
  if (left < 6 * 86400_000) return `${d.toLocaleDateString(uiLocale() ?? [], { weekday: "short" })} ${time}`;
  return d.toLocaleDateString(uiLocale() ?? [], { day: "numeric", month: "short" });
}
/** One word for a row's state (the sidebar's status dot, chip or edge bar). */
/** How long a working task's turn has run (like T3 Code's timer): ticks once a second, only on rows that work. */
function RowTimer({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  return <span className="srow-run" title={tr("Working for this long")}>{duration(Math.max(0, now - since))}</span>;
}
/** A sidebar row's status line under the title (the rule is web/rowstatus.ts, shared with the phone apps). */
function rowStatus(t: Task, v: View, run: number | null | undefined): string {
  const word = rowWord(t, v, needsYou(t), !!run);
  if (word === "now") return nowLine(t)?.text ?? tr("Working");
  if (word === "back") return tr("Back {when}", { when: whenAt(t.remindAt!) });
  if (word === "nextRun") return tr("Next run {when}", { when: whenAt(run!) });
  return word ? tr(ROW_WORD_TEXT[word]) : "";
}
/** Whether a media query matches, following changes (window size, a mouse attached). */
/** The right panel's tools: icon and name (RightPanel.tsx; the name goes through tr() where shown). */
const TOOL_LOOK: Record<Tool, { label: string; icon: ReactNode }> = {
  "local-browser": { label: "Local browser", icon: <I.artifact /> }, // i18n-ignore: translated where shown
  browser: { label: "Server browser", icon: <I.globe /> }, // i18n-ignore: translated where shown
  changes: { label: "Changes", icon: <I.branch /> }, // i18n-ignore: translated where shown
  files: { label: "Files", icon: <I.folder /> }, // i18n-ignore: translated where shown
  terminal: { label: "Terminal", icon: <I.terminal /> }, // i18n-ignore: translated where shown
  jobs: { label: "Background jobs", icon: <I.orchestrator /> }, // i18n-ignore: translated where shown
  details: { label: "Details", icon: <I.panel /> }, // i18n-ignore: translated where shown
  chat: { label: "Side chat", icon: <I.message /> }, // i18n-ignore: translated where shown
};

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // storage blocked
    }
  },
};

/** Settings › Messenger apps: each messenger's own mark on a small white tile (web/public/channels, as the Inbox), Email a mail icon. */
function ChatLogo({ id }: { id: "whatsapp" | "telegram" | "slack" | "discord" | "email" }) {
  return (
    <span className="ib-ch logo chat-logo" aria-hidden>
      {id === "email" ? I.mailUnread() : <img src={`/channels/${id}.svg`} alt="" draggable={false} />}
    </span>
  );
}

/** The project of Taskdesk's fixed Bots in the sidebar's Bots view (an id, kept in English like All Bots' group). */
const PERSONAL_PROJECT = "Personal"; // i18n-ignore: an id, shown with tr()

declare global {
  interface Window {
    taskdeskFirstList?: { at: number; me: Promise<unknown>; tasks: Promise<unknown> };
  }
}

export function App() {
  const [serverTasks, setTasks] = useState<Task[]>([]);
  // Every action shows at once; the service gets it in the background (web/optimistic.ts).
  const { tasks: tasksAll, mutate, add: addNow, pending: pendingTasks } = useOptimisticTasks(serverTasks);
  const pendingTasksRef = useRef(pendingTasks);
  pendingTasksRef.current = pendingTasks;
  // The newest mutate for undo steps that run long after the click (undo.ts).
  const mutateRef = useRef(mutate);
  mutateRef.current = mutate;
  // The newest toggle functions: Z on a settings switch flips it back with today's state, not the click's.
  const togglesRef = useRef<Record<string, () => unknown>>({});
  // The WhatsApp chat (the Personal Assistant) opens from Bots only: never in the lists, Needs you or counts.
  // Side chats (web/sidechats.ts) are tabs of their main task: its row stands for them.
  // GET /api/bots: every Bot's stats, Taskdesk's fixed Bots (the assistant, the Inbox manager) with `channel`.
  const [bots, setBots] = useState<BotStats[]>([]);
  // Taskdesk's fixed Bots have a row only while they work or need the person, like every Bot (web/view.ts
  // fixedBotListed), with the name and face Bots shows; their chats are hidden tasks otherwise.
  const tasks = useMemo(() => {
    const fixed = new Map(bots.filter((b) => b.channel).map((b) => [b.id, b]));
    const now = Date.now();
    return forLists(
      tasksAll.flatMap((t) => {
        if (!t.channel || (t.channel === "inbox" && t.listed)) return [t];
        const b = fixed.get(t.id);
        return b && t.status !== "archived" && fixedBotListed(t, now) ? [{ ...t, bot: { ...b.bot, company: "Personal" } }] : []; // i18n-ignore: a project id
      }),
    );
  }, [tasksAll, bots]);
  const countSides = useMemo(() => sideChatCounts(tasksAll), [tasksAll]);
  const allById = useMemo(() => new Map(tasksAll.map((t) => [t.id, t])), [tasksAll]);
  // An Inbox row's mark (InboxList `markOf`): the session's own row mark once the person wrote to it (`listed`), the same
  // as in the task lists (the wave while it works, "?" when it is their turn); none for an untouched or archived session.
  const inboxMark = useCallback(
    (id: string) => {
      const t = allById.get(id);
      if (!t?.listed || t.status === "archived") return null;
      const m = rowMark(t, viewOf(t, Date.now()), needsYou(t));
      return m === "archived" || m === "idle" ? null : m;
    },
    [allById],
  );
  const [loaded, setLoaded] = useState(false);
  // Tab and open task survive a reload (a new UI build reloads the page): the person stays where they were.
  const [tabRaw, setTab] = useState<View>(() => {
    const v = store.get("tab");
    return TABS.some((t) => t.id === v) ? (v as View) : "input";
  });
  const [palette, setPalette] = useState(false);
  const [settingJump, setSettingJump] = useState<{ find: string; at: number } | null>(null);
  const [remind, setRemind] = useState(false);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  // Views depend on the clock (a reminder ends, a run is due): look again every 30 s.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // ?task=<id>: open on that task.
  const openedTaskUrl = useRef(false);
  const openOnSelect = useRef<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => {
    const q = new URLSearchParams(location.search).get("task");
    if (q) {
      openedTaskUrl.current = true;
      if (new URLSearchParams(location.search).get("reply") === "1") openOnSelect.current = q;
      history.replaceState(null, "", location.pathname + location.hash);
      return q;
    }
    return store.get("selected");
  });
  useEffect(() => store.set("tab", tabRaw), [tabRaw]);
  useEffect(() => {
    if (selected) store.set("selected", selected);
  }, [selected]);
  // Every loaded chat lives in web/eventstore.ts, outside React state: App draws again only for the chats it shows (the
  // open task's, an Inbox thread's session (`shownChat`) and the side chat in the side panel (`sidePanelChat`), never for a
  // live event of another task.
  const [shownChat, setShownChat] = useState<string | null>(null);
  const [sidePanelChat, setSidePanelChat] = useState<string | null>(null);
  const watchChats = useMemo(() => [...new Set([selected, shownChat, sidePanelChat])].filter((x): x is string => !!x), [selected, shownChat, sidePanelChat]);
  // What the chat shows: the service's events plus my messages and answers it does not have yet (instant UI).
  // Text of messages still "Not sent" when the page goes: back into the reply box (keepDraft, below).
  const keepRef = useRef<(taskId: string, text: string) => void>(() => {});
  const keepUnsent = useCallback((taskId: string, text: string) => keepRef.current(taskId, text), []);
  const { events, eventsOf, send: sendNow, patch: patchNow, retry: retryUnsent, discard: discardUnsent, loaded: chatLoaded, forget: forgetUnsent } = useOptimisticEvents(watchChats, keepUnsent);
  const chatLoadedRef = useRef(chatLoaded);
  chatLoadedRef.current = chatLoaded;
  const selectedRef = useRef(selected);
  const switchTabRef = useRef<(v: View) => void>(() => {});
  selectedRef.current = selected;
  // Loads of chat events: at most two at a time, the open task jumps the queue.
  const evLoads = useRef({ queue: [] as string[], busy: new Set<string>(), running: 0, tries: new Map<string, number>(), ahead: new Set<string>() });
  // Chats loaded ahead with only their short end (web/chattail.ts CHAT_TAIL): a page loads when the task opens.
  const partialRef = useRef(new Set<string>());
  // When each loaded chat was last shown: the memory cap cuts the ones looked at longest ago first (chatload.ts).
  const shownAtRef = useRef(new Map<string, number>());
  useEffect(() => {
    const now = Date.now();
    for (const id of watchChats) shownAtRef.current.set(id, now);
  }, [watchChats]);
  // Chats whose load failed and that have nothing to show yet: the chat shows the error with Try again instead of
  // endless placeholders (#1322).
  const [evErrors, setEvErrors] = useState<Record<string, string>>({});
  const evErrorsRef = useRef(evErrors);
  evErrorsRef.current = evErrors;
  // Each loaded chat's version (server/store.ts eventsVersion), from its load and its live events: a reconnect asks only
  // for what changed since (syncChat) instead of loading every chat again.
  const versionsRef = useRef(new Map<string, string>());
  const syncChatRef = useRef<(id: string) => void>(() => {});
  const loadEvents = useCallback((id: string, first = false, again = false, ahead = false) => {
    // A newly started task whose POST /api/tasks is still in flight is not on the server yet: no 404 before creation.
    if (pendingTasksRef.current.has(id)) return;
    const q = evLoads.current;
    if (!ahead) q.ahead.delete(id);
    if (q.busy.has(id)) {
      // Already waiting: the open task moves to the front.
      const at = q.queue.indexOf(id);
      if (first && at > 0) q.queue.unshift(...q.queue.splice(at, 1));
      return;
    }
    if (!again && hasChat(id)) return;
    q.busy.add(id);
    if (ahead) q.ahead.add(id);
    if (first) q.queue.unshift(id);
    else q.queue.push(id);
    const pump = () => {
      while (q.running < 2 && q.queue.length) {
        const next = q.queue.shift()!;
        q.running++;
        const before = new Set((storedChat(next) ?? []).map((e) => e.id));
        // Loading ahead takes only the chat's short end; the open task (also when it opened while waiting) a page of
        // its end, and older pages as the person scrolls up (loadOlder). A whole chat of a Bot was 40 MB in one answer.
        const ahead = q.ahead.has(next);
        q.ahead.delete(next);
        const tail = ahead && next !== selectedRef.current;
        api.eventsTail(next, tail ? CHAT_TAIL : CHAT_PAGE, { folded: stepsModeRef.current === "fold" })
          .then(({ events: evs, older, version, from }) => {
            if (tail && older > 0) partialRef.current.add(next);
            else partialRef.current.delete(next);
            setOlder(next, { older, from });
            // Live events that came while this load ran are not in its answer yet: keep them. The chat counts as loaded
            // at once (the store is not React state), so a load asked for meanwhile does not fetch it a second time.
            updateChat(next, (cur) => {
              const have = new Set(evs.map((e) => e.id));
              const extra = (cur ?? []).filter((e) => !have.has(e.id) && !before.has(e.id));
              return extra.length ? [...evs, ...extra] : evs;
            });
            const live = versionsRef.current.get(next);
            if (version) versionsRef.current.set(next, version);
            else versionsRef.current.delete(next);
            // A change that came live while this load ran (a card answered meanwhile) can be missing from its answer:
            // ask for what changed since the answer's version.
            if (version && newerVersion(live, version)) syncChatRef.current(next);
            // The chat as the service has it now: my messages still marked "Sending" settle against it (unsent.ts).
            chatLoadedRef.current(next);
            q.tries.delete(next);
            if (evErrorsRef.current[next]) setEvErrors(({ [next]: _gone, ...rest }) => rest);
          })
          .catch((e: unknown) => {
            // A chat that has nothing to show yet: the error instead of placeholders, and the error log (#1322).
            if (!hasChat(next) && !pendingTasksRef.current.has(next)) {
              const msg = e instanceof Error ? e.message : String(e);
              setEvErrors((m) => (m[next] === msg ? m : { ...m, [next]: msg }));
              reportError("error", new Error(chatLoadError(next, msg)));
            }
            // No load may get lost (the service may still be starting, the connection may come back): try again a
            // few times, also a first load (#1322).
            const n = (q.tries.get(next) ?? 0) + 1;
            if (n > 5) return void q.tries.delete(next);
            q.tries.set(next, n);
            setTimeout(() => loadEvents(next, next === selectedRef.current, true, tail), 1000 * 2 ** n);
          })
          .finally(() => {
            q.running--;
            q.busy.delete(next);
            // Opened while its short end loaded: now a page.
            if (tail && next === selectedRef.current && partialRef.current.has(next)) loadEvents(next, true, true);
            trimRef.current();
            pump();
          });
      }
    };
    pump();
  }, []);
  // What changed in a loaded chat since its version (a reconnect): the delta only, not the whole chat again. A chat
  // without a version (a service from before versions) or one the service no longer knows (it restarted) loads again.
  const syncChat = useCallback((id: string) => {
    const reload = () => loadEvents(id, id === selectedRef.current, true, partialRef.current.has(id));
    const version = versionsRef.current.get(id);
    if (!version) return reload();
    api.eventsSince(id, version)
      .then((d) => {
        if (!("events" in d)) return reload();
        updateChat(id, (list) => (list ? applyDelta(list, d, partStart(id)) : list));
        if (newerVersion(d.version, versionsRef.current.get(id))) versionsRef.current.set(id, d.version!);
        chatLoadedRef.current(id);
      })
      .catch(reload);
  }, [loadEvents]);
  syncChatRef.current = syncChat;
  // The next older page of a chat loaded in part (scrolling up, "Show earlier"); `all`: every page (a jump to a quote
  // or a search that needs the whole chat). One load per chat at a time.
  const olderLoads = useRef(new Map<string, Promise<void>>());
  const loadOlder = useCallback((id: string, all = false): Promise<void> => {
    const running = olderLoads.current.get(id);
    if (running) return all ? running.then(() => loadOlder(id, true)) : running;
    const o = olderOf(id);
    if (!o?.from) return Promise.resolve();
    const from = o.from;
    const atRequest = storedChat(id);
    const p = api.eventsBefore(id, from, CHAT_PAGE, { folded: stepsModeRef.current === "fold" })
      .then((page) => {
        if (olderOf(id)?.from !== from) return;
        const live = versionsRef.current.get(id);
        // A page at or beyond the live revision already includes those changes.
        const keepChanges = !page.version || !live || newerVersion(live, page.version);
        updateChat(id, (list) => (list ? prependPage(list, from, page.events, keepChanges ? atRequest : undefined) : list));
        setOlder(id, { older: page.older, from: page.from });
      })
      .finally(() => olderLoads.current.delete(id));
    olderLoads.current.set(id, p);
    return all ? p.then(() => (olderOf(id) ? loadOlder(id, true) : undefined)) : p;
  }, []);
  // The memory cap (chatload.ts chatsToTrim): loaded chats hold at most CHAT_CAP events together; the ones looked at
  // longest ago are cut back to their end. A shown chat is never cut.
  const trimRef = useRef(() => {});
  trimRef.current = () => {
    const keep = new Set([selectedRef.current, ...watchChats].filter((x): x is string => !!x));
    const chats = loadedChats().map((id) => ({ id, size: storedChat(id)?.length ?? 0, seen: shownAtRef.current.get(id) ?? 0 }));
    for (const id of chatsToTrim(chats, keep, CHAT_CAP, CHAT_TAIL)) {
      const list = storedChat(id);
      const cut = list && trimChat(list, CHAT_TAIL);
      if (!cut) continue;
      storeChat(id, cut.events);
      setOlder(id, { older: (olderOf(id)?.older ?? 0) + list.length - cut.events.length, from: cut.from });
      partialRef.current.add(id);
    }
  };
  // The agents' streamed text lives in web/streamstore.ts: only the open chat's stream bubble draws it.
  const [info, setInfo] = useState<Record<string, GitInfo>>({});
  const [creating, setCreating] = useState(false);
  const [newTaskProject, setNewTaskProject] = useState<string | null>(null);
  useEffect(() => {
    if (!creating) setNewTaskProject(null);
  }, [creating]);
  // A late failure or Undo must not write over the next task's draft.
  const [waiting, setWaiting] = useState(readWaiting);
  const [newVoiceOutbox, setNewVoiceOutbox] = useState<NewTask[]>([]);
  useEffect(() => saveWaiting(waiting), [waiting]);
  // A start whose answer got lost but that did start shows in the list: its draft waits no more (#2973).
  useEffect(() => setWaiting((list) => notStarted(list, (id) => serverTasks.some((t) => t.id === id))), [serverTasks]);
  // Starts not through yet (their project): a reload now puts the text back under New task, not under a task that
  // may never exist (keepDraft, #2976).
  const starting = useRef(new Map<string, string | null>());
  const takeDraft = useCallback((draft: Draft) => {
    setWaiting((list) => list.filter((d) => d !== draft));
  }, []);
  // Report a bug (web/BugReport.tsx): open with its picture, taken before the dialog shows.
  const [report, setReport] = useState<ReportOpen | null>(null);
  // The add-provider wizard (ProviderWizard.tsx), from ⌘K and the model picker's +.
  const [addingProvider, setAddingProvider] = useState(false);
  const openReport = useCallback(async (o: { task?: string | null; offer?: string | null; kind?: "bug" | "idea" } = {}) => {
    const desktopShot = !!(window as Window & { taskdeskApp?: { capture?: unknown } }).taskdeskApp?.capture;
    // The desktop app pictures the whole window, so the dialog waits for it; the web draws the page without the dialog.
    const shot = desktopShot ? await takeScreenshot() : takeScreenshot();
    setReport({ task: o.task ?? null, offer: o.offer ?? null, kind: o.kind, shot });
  }, []);
  const [bugOffers, setBugOffers] = useState<boolean | null>(null);
  const [bugRows, setBugRows] = useState<BugReportRow[] | null>(null);
  // Settings › Maintenance › Bug reports: the sent reports sit on their own view behind "Show all reported bugs".
  const [allBugs, setAllBugs] = useState(false);
  // Settings › Maintenance › Failures: the failures of the last 7 days sit on their own view behind "Show all failures".
  const [allFailures, setAllFailures] = useState(false);
  const [bugGithub, setBugGithub] = useState<{ repo: string; login: string | null } | null>(null);
  const [starOnSignIn, setStarOnSignIn] = useState(true);
  const [linkPicker, setLinkPicker] = useState(false);
  // Settings (⌘,): one screen with every setting. The old dialogs (⇧A, ⇧M, ⇧D, ⇧I) are its sections now:
  // their open flags say which section shows, and closing one closes Settings.
  // The big screens are pages with an address (web/route.ts): #/settings/<id>, #/setup, #/welcome, #/bots,
  // #/bots/new, #/bots/<id>. A reload keeps the page; Back and Esc go back. Opening one pushes it on the history,
  // switching Settings sections replaces it (Back leaves Settings).
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const routeRef = useRef(route);
  routeRef.current = route;
  useEffect(() => {
    // An old link (#settings=iphone, #/settings/iphone) or an unknown one gets its own address.
    const on = () => {
      const r = parseRoute(location.hash);
      if (location.hash && routeHash(r) !== location.hash) history.replaceState(history.state, "", location.pathname + location.search + routeHash(r));
      setRoute(r);
    };
    on();
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  const go = useCallback((r: Route, replace = false) => {
    if (sameRoute(r, routeRef.current)) return;
    const url = location.pathname + location.search + routeHash(r);
    const depth = (history.state as { tdDepth?: number } | null)?.tdDepth ?? 0;
    if (replace) history.replaceState({ tdDepth: depth }, "", url);
    else history.pushState({ tdDepth: depth + 1 }, "", url);
    routeRef.current = r;
    setRoute(r);
  }, []);
  /** Back from a page: the history's step when the app made it, else home (a page opened from its address). */
  const back = useCallback(() => {
    if (((history.state as { tdDepth?: number } | null)?.tdDepth ?? 0) > 0) history.back();
    else go({ page: "home" }, true);
  }, [go]);
  /** Close one page: back, but only while that page is the one on screen. */
  const closePage = useCallback((page: Route["page"]) => {
    if (routeRef.current.page === page) back();
  }, [back]);
  // Back and forward between visited tasks and pages (‹ › top left, ⌘[ ⌘]; web/navstack.ts). Every change of the open
  // task or page is a place; moving through the list sets both without recording a new place.
  const [nav, setNav] = useState<NavStack>(emptyNav);
  const navMoving = useRef(false);
  /** Opening a task (or a board) from a list page (To-dos, Later, Workflows) or from Hire a Bot / Bot settings leaves that page. */
  const leaveListPage = useCallback((replace = false) => {
    if (LIST_PAGES.has(routeRef.current.page) || routeRef.current.page === "hire" || routeRef.current.page === "bot") go({ page: "home" }, replace);
  }, [go]);
  const settings = route.page === "settings" ? (route.section as SettingsId) : null;
  const setSettings = useCallback(
    (id: SettingsId | null) => (id ? go({ page: "settings", section: id }, routeRef.current.page === "settings") : closePage("settings")),
    [go, closePage],
  );
  /** Settings (or the tour) gives way to a task or a terminal: go to the main view. Never `history.back()` there: the
   *  step before Settings may be any page (Hire a Bot, To-dos, …), which would then open instead of the task. Back
   *  from the task still returns to Settings. */
  const leaveForTask = useCallback((replace = false) => {
    const page = routeRef.current.page;
    if (page === "settings" || page === "welcome") go({ page: "home" }, replace);
  }, [go]);
  // Closing one section closes Settings only while that section is open: ⌘K runs `setAccounts(false)` before every
  // command, which would else close (history.back) whatever Settings page is open, ⌘K › Settings included.
  const opener = (id: SettingsId) => (v: boolean) => {
    if (v) setSettings(id);
    else if (routeRef.current.page === "settings" && routeRef.current.section === id) setSettings(null);
  };
  // Settings beside the chat (⇧⌘,, the button in Settings' top bar): in the column right of the chat instead of over
  // the whole window, so the task stays readable while a setting changes. Only for one opening: an agent that opens
  // Settings for the person (open_artifact #/settings/…) or the person's own ⇧⌘, / beside button. Every other way in
  // (⌘,, the profile menu, a link) opens full screen; closing Settings ends it. With no task open or on a phone
  // Settings takes the window as before.
  const [settingsBeside, setSettingsBeside] = useState(false);
  // Ends with the opening: only when Settings goes from open to closed (it is set just before Settings opens).
  const settingsOpen = !!settings;
  const settingsWasOpen = useRef(settingsOpen);
  useEffect(() => {
    if (settingsWasOpen.current && !settingsOpen) setSettingsBeside(false);
    settingsWasOpen.current = settingsOpen;
  }, [settingsOpen]);
  const setSettingsBesideRef = useRef(setSettingsBeside);
  /** Settings full screen, whatever was on screen before (the sidebar's profile menu, ⌘,, the app menu, ⌘K): a
   *  Settings that an agent or ⇧⌘, put beside the chat moves over to full screen, and stays on its page when no other
   *  is asked for. Only the agent's `open_artifact #/settings/…` and ⇧⌘, open it beside the chat. */
  const openSettingsFull = useCallback((id: SettingsId) => {
    setSettingsBeside(false);
    setSettings(id);
  }, [setSettings]);
  /** Whether Settings shows beside the chat now (set where `besideSettings` is known, read by ⌘, and the menu). */
  const besideShown = useRef(false);
  /** ⌘, and the app menu's Settings: open full screen; full screen already, close; beside the chat, go full screen. */
  const toggleSettingsFull = useCallback(() => {
    const r = routeRef.current;
    if (r.page !== "settings") openSettingsFull("behavior");
    else if (besideShown.current) openSettingsFull(r.section as SettingsId);
    else setSettings(null);
  }, [openSettingsFull, setSettings]);
  const setSettingsRef = useRef(setSettings);
  setSettingsRef.current = setSettings;
  const accounts = settings === "accounts";
  const setAccounts = useMemo(() => opener("accounts"), []); // eslint-disable-line react-hooks/exhaustive-deps
  const connectors = settings === "connectors";
  const setConnectors = useMemo(() => opener("connectors"), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The welcome tour: once on the first start, again from ⌘K.
  const tour = route.page === "welcome";
  // To-dos have a page of their own (#/todos, G T); the sidebar keeps one row that opens it.
  const todosPage = route.page === "todos";
  // Later and Scheduled too (#/later G R, #/scheduled G F; web/TaskPages.tsx). The phone keeps them as segments.
  const laterPage = route.page === "later";
  const flowsPage = route.page === "workflows";
  // The design system's gallery (#/design, G D; web/DesignGallery.tsx).
  const designPage = route.page === "design";
  // The Inbox's snippets (#/inbox/snippets, web/Snippets.tsx).
  const snippetsPage = route.page === "snippets";
  // The Inbox (#/inbox, G M; web/InboxPage.tsx): the list in the main column; a conversation opens next to the Inbox
  // agent's session (#/inbox/<thread>): the thread on the left, the agent's chat on the right.
  const inboxPage = route.page === "inbox";
  const inboxThread = route.page === "inbox" ? route.thread ?? null : null;
  const [inbox] = useInbox(true);
  // An Inbox conversation's session in the lists: its channel (the logo next to the row's time).
  const inboxSourceOf = useMemo(() => {
    const m = new Map<string, NonNullable<typeof inbox>["sources"][number]>();
    for (const th of inbox?.threads ?? []) {
      const s = th.task && inbox?.sources.find((x) => x.id === th.source);
      if (s) m.set(th.task!, s);
    }
    return m;
  }, [inbox]);
  const listPage = todosPage || laterPage || flowsPage || inboxPage;
  // New scheduled task (⌘K, the Scheduled page's button; ⇧⌘E on New task turns Repeat on): New task with its Repeat picker open (web/Repeat.tsx).
  const newScheduled = useCallback(() => {
    openRepeat();
    setCreating(true);
  }, []);
  const setTour = useCallback((v: boolean) => (v ? go({ page: "welcome" }) : closePage("welcome")), [go, closePage]);
  // The setup checklist: on the right of the setup chat (SetupRail); the sidebar entry, ⇧S and ⌘K open the session.
  const [setupList] = useSetupChecklist(60_000);
  // The sidebar's one "Set up" item (AppsBox.tsx): hidden for good once the person closes it (their settings), and
  // 14 days after the first start (`setupBoxShown`); ⌘K "Show Set up in the sidebar" brings it back.
  const [appsClosed, setAppsClosed] = useState(true);
  const [onboardedAt, setOnboardedAt] = useState<number | null>(null);
  const [setupForced, setSetupForced] = useState(false);
  // The UI language (web/i18n.ts): English or German, each person's own.
  const [lang] = useLang();
  const themeChoice = useThemePref();
  const changeLanguage = useCallback((next: Lang) => {
    const was = getLang();
    if (was !== next) record(tr("Language {name}", { name: tr(next === "de" ? "German" : "English") }), () => changeLanguageRef.current(was));
    setLang(next);
    api.saveSettings({ language: next }).catch(() => {});
  }, []);
  const changeLanguageRef = useRef(changeLanguage);
  changeLanguageRef.current = changeLanguage;
  useEffect(() => {
    const load = () =>
      api.settings().then(
        (s) => {
          setAppsClosed(s.appsBoxClosed === true);
          setOnboardedAt(s.onboardedAt ?? null);
          // The person's time zone for their scheduled jobs ("Every day 9:00" is 9:00 here, server/cronzone.ts).
          const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (tz && s.timeZone !== tz) api.setTimeZone(tz).catch(() => {});
        },
        () => {},
      );
    load();
    // Again when they change and after every (re)connect (the WebSocket's onopen sends SETTINGS_EVENT).
    window.addEventListener(SETTINGS_EVENT, load);
    return () => window.removeEventListener(SETTINGS_EVENT, load);
  }, []);
  const firstStart = useRef(false);
  // Whether this is the first start is known only once the settings are read. The tour waits for it: a reload on
  // #/welcome (the app's own reload for a new version, ⌘R) would otherwise open the tour from ⌘K, its practice, and
  // that would be kept over the place of the first-start tour (web/tourresume.ts).
  const [startKnown, setStartKnown] = useState(false);
  // Keep awake (⇧W): the Mac does not sleep, lid closed too, while a task is in Working.
  const [keepAwake, setKeepAwake] = useState(true);
  // Below keep awake: also for the server's sessions here, and for computer use (a lease, server/awakelease.ts).
  const [awakeFor, setAwakeFor] = useState({ awakeServer: true, awakeComputerUse: true });
  // Server mode (TASKDESK_MODE=server on Linux): no keep awake, no Electron menu.
  const [server, setServer] = useState(false);
  const [setupLoaded, setSetupLoaded] = useState(false);
  // The server's own name (/api/setup `hub` on a server): the saved servers keep it (ServerSwitch.tsx).
  const [hubName, setHubName] = useState("");
  const servers = useServers(hubName);
  // G S: the quick server picker (the palette with only the saved servers).
  const [serverPick, setServerPick] = useState(false);
  // What is set up here (caps.ts): keys, commands and Settings rows show only with their prerequisite.
  const [srvCaps, setSrvCaps] = useState<ServerCaps>(getCaps());
  // The WhatsApp chat (⇧H, WhatsApp.tsx): only when the server runs it (/api/setup `whatsapp`).
  const [waOn, setWaOn] = useState(false);
  const [wa, setWa] = useState<WhatsAppSummary | null>(null);
  const loadWa = useCallback(() => {
    api
      .whatsapp()
      .then(setWa)
      .catch(() => {});
  }, []);
  // What this server has set up (caps): at start, and again after every (re)connect, so a page that reloaded on a
  // new build while the old service still ran gets the new service's caps (e.g. a feature flag) once it is up.
  useEffect(() => {
    const load = () => api
      .setup()
      .then((s) => {
        setMode(s.mode, s.hub);
        setServer(s.mode === "server");
        setSetupLoaded(true);
        setHubName(s.mode === "server" ? s.hub ?? "" : "");
        setCaps({ incognito: s.mode === "server", ...(s.incognito !== undefined ? { incognito: s.incognito } : {}), ...s.caps });
        setSrvCaps(getCaps());
        setWaOn(!!s.whatsapp);
      })
      .catch(() => {});
    void load();
    window.addEventListener("taskdesk:connected", load);
    return () => window.removeEventListener("taskdesk:connected", load);
  }, []);
  useEffect(() => {
    if (!waOn) return;
    loadWa();
    const t = setInterval(loadWa, 60_000);
    return () => clearInterval(t);
  }, [waOn, loadWa]);
  // The other messengers of the assistant chat (Messenger.tsx, server/channels.ts): which ones this server offers.
  const [chat, setChat] = useState<ChatSummary | null>(null);
  const loadChat = useCallback(() => {
    api
      .chat()
      .then(setChat)
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadChat();
    const t = setInterval(loadChat, 60_000);
    return () => clearInterval(t);
  }, [loadChat]);
  const tg = chat?.channels.find((c) => c.id === "telegram");
  const sl = chat?.channels.find((c) => c.id === "slack");
  const dc = chat?.channels.find((c) => c.id === "discord");
  const em = chat?.channels.find((c) => c.id === "email");
  // The assistant's settings: the messenger it is linked on (WhatsApp first, as before), else the first one here.
  const assistantSection = (): "whatsapp" | "telegram" | "slack" | "discord" | "email" => {
    if (waOn && wa?.linked) return "whatsapp";
    const linked = [tg, sl, dc, em].find((c) => c?.linked);
    if (linked) return linked.id as "telegram" | "slack" | "discord" | "email";
    return waOn ? "whatsapp" : ((tg ?? sl ?? dc ?? em)?.id as "telegram" | "slack" | "discord" | "email" | undefined) ?? "whatsapp";
  };
  // Side products as modules (features.ts, Settings › Optional features): off until in use, or as the person set them.
  const [featureSet, setFeatureSet] = useState<FeatureSettings>({});
  const [featuresLoaded, setFeaturesLoaded] = useState(false);
  // "Steps in the chat" (web/turnfold.ts): the person's own choice (null: by the Developer switch).
  const [chatStepsSet, setChatStepsSet] = useState<ChatSteps | null>(null);
  // A task of the person ran in a git folder (settings `gitSeen`): Developer shows by itself.
  const [gitSeen, setGitSeen] = useState(false);
  const [pwCount, setPwCount] = useState(0);
  useEffect(() => {
    if (!server) return;
    api.passwords().then((p) => setPwCount(p.available ? p.vaults.length + p.connected.length : 0), () => {});
  }, [server]);
  const featureUse = {
    developer: gitSeen,
    inbox: !!inbox && (inbox.threads.length > 0 || inbox.sources.length > 0),
    assistant: !!wa?.linked || [tg, sl, dc, em].some((c) => c?.linked) || tasksAll.some((t) => t.channel === "whatsapp"),
    passwords: pwCount > 0,
    computerUse: true, // on until the person says no (computerUseOn)
  };
  const featOn = (f: Feature) => featureOn(f, featureSet, featureUse);
  const inboxOn = featOn("inbox");
  // Undo of a held send opens its conversation again (SendTiming.tsx).
  const openInboxThread = useCallback((id: string) => go({ page: "inbox", thread: id }), [go]);
  // The Inbox manager's gear (Bots): Inbox › Channels and style, where it is turned on and off.
  const openInboxChannels = useCallback(() => (inboxOpensChannels(), go({ page: "inbox" })), [go]);
  const assistantOn = featOn("assistant");
  const passwordsOn = server && featOn("passwords");
  // Developer (features.ts): folders, branches, the terminal, changes, places and model details. Off for everyday use.
  const devOn = featOn("developer");
  const stepsMode = chatStepsMode(chatStepsSet, featureSet.developer);
  const stepsModeRef = useRef<ChatSteps>(stepsMode);
  stepsModeRef.current = stepsMode;
  const setChatSteps = (m: ChatSteps) => {
    const was = chatStepsSet;
    setChatStepsSet(m);
    stepsModeRef.current = m;
    if (m === "all" && selectedRef.current && (storedChat(selectedRef.current) ?? []).some((e) => e.kind === "fold")) {
      loadEvents(selectedRef.current, true, true);
    }
    api.saveSettings({ chatSteps: m }).catch((e: Error) => (setChatStepsSet(was), flash(e.message)));
  };
  useEffect(() => {
    document.documentElement.dataset.dev = devOn ? "1" : "0";
  }, [devOn]);
  const setFeature = (f: Feature, on: boolean) => {
    record(tr(on ? "Turned on {name}" : "Turned off {name}", { name: getLang() === "en" ? f : tr(FEATURES.find((x) => x.id === f)?.label ?? f) }), () => setFeature(f, !on));
    setFeatureSet((cur) => ({ ...cur, [f]: on }));
    void api.saveSettings({ features: { [f]: on } }).catch(() => {});
  };
  // Passwords is off until a vault exists, but its page is always listed (passwordsEntry, "Off" on a server): Keys is a
  // page inside it on every app, and the first vault is made there with the switch on top of the page.
  const pwEntry = passwordsEntry(server, passwordsOn);
  // The Inbox and the messengers are the same: a module that is off has no page in the lists, so whoever goes there (a
  // link, the setup list, ⌘K, a key, an agent's "Settings › WhatsApp") turns it on: an off module is never a dead end.
  const routeSection = route.page === "settings" ? route.section : null;
  const routeFeature = route.page === "inbox" ? ("inbox" as const) : routeSection ? featureOfSection(routeSection) : null;
  const routeFeatureOn = routeFeature ? featOn(routeFeature) : true;
  useEffect(() => {
    if (!featuresLoaded || !routeFeature || routeFeatureOn) return;
    // Passwords and keys holds Keys too: opening the page to reach a key never turns Passwords on (its switch does).
    // EXPERIMENTAL BETA — NOT READY TO USE: Inbox must never auto-enable on navigation (#/inbox, links, shortcuts);
    // users must explicitly turn it on in Settings › App › Advanced.
    if (routeFeature === "passwords" || routeFeature === "inbox") return;
    setFeature(routeFeature, true);
  }, [server, featuresLoaded, routeFeature, routeFeatureOn]); // eslint-disable-line react-hooks/exhaustive-deps
  // Multiplayer (people.json on a shared server): who I am and the other people. Single-user: nothing changes.
  // Read again at every (re)connect and retried until it answers: a start or reload during a server restart (a deploy)
  // must not leave the app in single-user mode (no Mine / Everyone, no owners) until the next app restart.
  const [me, setMeState] = useState<Me | null>(null);
  const meRef = useRef<Me | null>(null);
  const loadMe = useCallback((first?: Window["taskdeskFirstList"]) => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const run = () => {
      const bootMe = first && tries === 0
        ? first.me.then((m) => (m && typeof m === "object" && !Array.isArray(m) ? (m as Me) : api.me()))
        : api.me();
      bootMe
        .then((m) => {
          if (stopped) return;
          // A shared server does not turn single-user: an answer without a person there is a passing glitch, keep who I am.
          if (meRef.current?.multiplayer && !m.multiplayer) return;
          meRef.current = m;
          setMe(m);
          setMeState(m);
          // Wait for the Mine filter. The first connect stops this load before revalidating, so a
          // late boot response can never undo a live delete or overwrite a newer list.
          if (first) first.tasks.then((list) => {
            if (stopped || !Array.isArray(list)) return;
            setTasks((live) => mergeLoaded(live, list, first.at, false));
            setLoaded(true);
          });
        })
        .catch(() => {
          if (!stopped && tries++ < 20) timer = setTimeout(run, Math.min(30_000, 1000 * 2 ** Math.min(tries, 5)));
        });
    };
    run();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    let stop = loadMe(window.taskdeskFirstList);
    delete window.taskdeskFirstList;
    const again = () => {
      stop();
      stop = loadMe();
    };
    window.addEventListener("taskdesk:connected", again);
    window.addEventListener(ME_EVENT, again);
    return () => {
      stop();
      window.removeEventListener("taskdesk:connected", again);
      window.removeEventListener(ME_EVENT, again);
    };
  }, [loadMe]);
  const mp = !!me?.multiplayer && isMultiplayer();
  // One Active tab (default): Needs you on top, Working below it, then Archive. The person's setting "Working as its own
  // tab" (`workingChip`, the same one the phones use) brings back Needs you and Working as two tabs.
  const workingTab = me?.workingChip === true;
  const tab: View = !workingTab && tabRaw === "working" ? "input" : tabRaw;
  const tabName = (id: View) => (id === "input" && !workingTab ? "Active" : TAB_NAME[id]);
  // Only mine or everyone's tasks; only in multiplayer. Every start opens on mine; a switch lasts until the app reloads.
  const [whoPick, setWho] = useState<Who>("mine");
  // "Only my chats" (⇧O, the person's own setting): no Mine / Everyone switch, always only their tasks.
  const [onlyMine, setOnlyMine] = useState(false);
  const [sameTask, setSameTask] = useState(false);
  const [defaultFolder, setDefaultFolder] = useState<string | null>(null);
  // Scheduled runs (workflows, Bots) decide themselves whether a report needs the person (quietFyi, on by default).
  const [quietFyi, setQuietFyi] = useState(true);
  const [smartOrder, setSmartOrder] = useState(false);
  // Chat names in the app's language (the person's own; off: the language the session is written in).
  const [namesInAppLang, setNamesInAppLang] = useState(false);
  // Compact at (Settings › Tasks and replies): the person's tasks compact at 400k (default) or only near Claude's 1M.
  const [fullContext, setFullContext] = useState(false);
  // "Open the next chat after a decision" (this device, off by default): when a task is put away (Archive, a
  // merge, a reminder) the session in Needs you that waits longest opens at once. A task that goes on (an option, a next
  // step, a reply) stays open.
  const [autoNext, setAutoNext] = useState(() => store.get("autoNext") === "1");
  const [keyHints, setKeyHints] = useState(() => store.get(KEY_HINTS_OFF) !== "0");
  // "Sound when a chat needs you" (this device, off by default; on for devices that had it before, soundOnAt): a short
  // chime when a task newly lands in Needs you.
  const [soundOn, setSoundOn] = useState(() => {
    const s = soundOnAt(store.get);
    if (s.keep) store.set(SOUND_OFF_KEY, s.keep);
    return s.on;
  });
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const autoNextRef = useRef(autoNext);
  autoNextRef.current = autoNext;
  // "Bring Taskdesk to the front" (the person's own setting, on by default): the Mac app comes forward when a task
  // newly lands in Needs you.
  const [bringToFront, setBringToFront] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [clipboardOn, setClipboardOn] = useState(true);
  const [showBots, setShowBots] = useState(true);
  // Sidebar rows hidden on this device (web/sidehide.ts): the eye button on a row's hover, ⌘K "Sidebar: hide …".
  const [sideHidden, setSideHidden] = useState<SideRow[]>(() => readHidden(store.get(SIDE_HIDDEN_KEY)));
  const who: Who = onlyMine ? "mine" : whoPick;
  // ⇧A in multiplayer: the team's Claude accounts; "Other providers" opens the old dialog.
  const providers = settings === "providers";
  const setProviders = useMemo(() => opener("providers"), []); // eslint-disable-line react-hooks/exhaustive-deps
  // ⇧M in multiplayer shows the person's connectors; "Per folder" opens the folder rules.
  const folderRules = settings === "folders";
  const setFolderRules = useMemo(() => opener("folders"), []); // eslint-disable-line react-hooks/exhaustive-deps
  // Logins (multiplayer, ⇧M): my connector logins and keys; brokenLogins (the server's broken list) reloads the shared count (accessNeeds), which the sidebar shows.
  const loginsOpen = settings === "logins";
  // ⌘K "Connector level…": Connectors opens with the first row's level form.
  const [loginsLevel, setLoginsLevel] = useState(false);
  const setLoginsOpen = useMemo(() => opener("logins"), []); // eslint-disable-line react-hooks/exhaustive-deps
  // ⇧D (server mode): my Mac: pair it, what ran there.
  const macOpen = settings === "mac";
  const setMacOpen = useMemo(() => opener("mac"), []); // eslint-disable-line react-hooks/exhaustive-deps
  const macPage = useMac();
  // ⇧I: pair the phone app, iPhone or Android (a QR code of my pairing link), from any browser.
  const pairOpen = settings === "phone";
  const setPairOpen = useMemo(() => opener("phone"), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [brokenLogins, setBrokenLogins] = useState(0);
  // A connector sign-in came back (/?connectorLogin=<name>&ok=1 or &error=…): say how it went, in ⇧M.
  const [connectorNotice, setConnectorNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const name = q.get("connectorLogin");
    if (!name) return;
    const ok = q.get("ok") === "1";
    // The small sign-in window of a Connect came home: tell the page that opened it, then close (it stays only when
    // the browser does not let it close: then it shows the same notice).
    if (popupFor(store.get(SIGNIN_POPUP), name)) {
      store.set(SIGNIN_POPUP, "");
      try {
        const ch = new BroadcastChannel(SIGNIN_CHANNEL);
        ch.postMessage({ name, ok, error: q.get("error") ?? "" });
        ch.close();
        window.close();
      } catch {
        // no BroadcastChannel: the notice below
      }
    }
    setConnectorNotice({ ok, text: ok ? tr("{name}: signed in. Your chats use it from their next turn.", { name }) : `${name}: ${q.get("error") || tr("the sign-in did not finish.")}` });
    // Started from Logins: back there; else Connectors.
    if (store.get("loginsReturn") === name) {
      store.set("loginsReturn", "");
      setLoginsOpen(true);
    } else setConnectors(true);
    history.replaceState(null, "", location.pathname + location.hash);
  }, []);
  useEffect(() => {
    if (!mp) return;
    const load = () =>
      api
        .loginsSummary()
        .then((r) => setBrokenLogins(r.broken))
        .catch(() => {});
    load();
    window.addEventListener("taskdesk:connected", load);
    return () => window.removeEventListener("taskdesk:connected", load);
  }, [mp]);
  // The one "needs you" count of Passwords, Secrets and Connectors (server/routes/secrets.ts needsOf: each thing once),
  // read again when keys or logins change.
  const [accessNeeds, setAccessNeeds] = useState<SecretsNeeds>({ secrets: 0, connectors: 0, total: 0 });
  const loadNeeds = useCallback(() => void api.secretsNeeds().then(setAccessNeeds).catch(() => {}), []);
  const loadNeedsRef = useRef(loadNeeds);
  loadNeedsRef.current = loadNeeds;
  useEffect(() => loadNeeds(), [brokenLogins, loadNeeds]);
  // A key's name elsewhere (Connectors, AI providers) opens it on Settings › Passwords and keys › Keys (secretlink.tsx).
  useEffect(() => {
    const on = () => setSettings("secrets");
    window.addEventListener(OPEN_SECRET, on);
    return () => window.removeEventListener(OPEN_SECRET, on);
  }, []);
  // Connectors' “Set up a device” (no device for “Asks you”) opens Settings › Passwords and keys.
  useEffect(() => {
    const on = () => setSettings("passwords");
    window.addEventListener(OPEN_PASSWORDS, on);
    return () => window.removeEventListener(OPEN_PASSWORDS, on);
  }, []);
  // The person's settings, read at start and again whenever the service says they changed (`settings` over the WebSocket).
  const settingsRead = useRef(false);
  const loadSettings = useCallback((first: boolean) => {
    api
      .settings()
      .then((s) => {
        // The first load that works decides the welcome tour, also when the very first one failed (a restart).
        if (first || !settingsRead.current) {
          settingsRead.current = true;
          firstStart.current = !s.onboardedAt;
          if (!s.onboardedAt) setTour(true);
          setStartKnown(true);
        }
        setKeepAwake(s.keepAwake);
        setAwakeFor({ awakeServer: s.awakeServer !== false, awakeComputerUse: s.awakeComputerUse !== false });
        setOnlyMine(!!s.onlyMine);
        setSidebarSort(sidebarOf(s.sidebar));
        setSameTask(!!s.sameTask);
        setDefaultFolder(s.defaultFolder ?? null);
        setQuietFyi(s.quietFyi !== false);
        setSmartOrder(!!s.smartOrder);
        setNamesInAppLang(!!s.namesInAppLanguage);
        setFeatureSet(s.features ?? {});
        setFeaturesLoaded(true);
        setChatStepsSet(chatStepsOf(s.chatSteps));
        setGitSeen(s.gitSeen === true);
        setFullContext(s.fullContext === true);
        setBringToFront(s.bringToFront === true);
        setVoiceOn(s.voice !== false);
        setClipboardOn(s.clipboard !== false);
        setShowBots(s.bots !== false);
        // The UI language is the person's own (server); localStorage only makes the first paint right.
        if (s.language) setLang(langOf(s.language));
      })
      .catch(() => {
        if (first) setStartKnown(true);
      });
  }, []);
  useEffect(() => loadSettings(true), [loadSettings]);
  useEffect(() => {
    const again = () => loadSettings(false);
    window.addEventListener(SETTINGS_EVENT, again);
    return () => window.removeEventListener(SETTINGS_EVENT, again);
  }, [loadSettings]);
  const tourRef = useRef(false);
  const limitSeen = useRef<Set<string> | null>(null);
  const [term, setTerm] = useState<TermSpec | null>(null);
  const reopenAccounts = useRef(false);
  /** The full-screen Settings page a terminal was started from (GitHub's sign-in): it comes back when the terminal
   *  ends, one shot (see `startTermFromSettings`). Beside the chat the page never closes, so nothing is remembered. */
  const reopenSettings = useRef<SettingsId | null>(null);
  const [taskModel, setTaskModel] = useState(false);
  const [placesOpen, setPlacesOpen] = useState(false);
  /** ⇧B: server mode the live view (url = where it opens), Mac mode the Taskdesk Chrome dialog. */
  const [browserOpen, setBrowserOpen] = useState<{ url?: string; seq?: number } | null>(null);
  // Server mode: a link in a message asks where it opens (server browser or this device), like a card's link chip.
  const [linkAsk, setLinkAsk] = useState<{ link: Link; rect: DOMRect } | null>(null);
  /** The task the person opened the browser on (⇧B, a card): it shows there also without a tab of that task. */
  const [browserManual, setBrowserManual] = useState<string | null>(null);
  // Wide screens with a mouse dock the server browser right of the chat (like a browser's side panel);
  // the phone, or "Expand" (⇧V), shows it full screen. Full screen is for this time only: every open starts docked
  // again (a kept choice made ⇧B open full screen long after one Expand).
  const [browserDock, setBrowserDock] = useState(true);
  const dockable = useMedia("(min-width: 900px) and (pointer: fine)");
  // Phone width: one page at a time, like the iPhone app. The list (Tasks or To-dos) with a bottom bar, or the open
  // task's chat with a back chevron. `phoneChat`: the chat (or New task) is the page on screen.
  const phone = useMedia(PHONE_QUERY);
  const [phoneChat, setPhoneChat] = useState(() => openedTaskUrl.current);
  const [selectedPhoneTab, setPhoneTab] = useState<"tasks" | "todos" | "bots">("tasks");
  const phoneTab = selectedPhoneTab === "bots" && !srvCaps.bots ? "tasks" : selectedPhoneTab;
  const [sideMode, setSideModeState] = useState<"chats" | "bots">(() => {
    try {
      return localStorage.getItem("side-mode") === "bots" ? "bots" : "chats";
    } catch {
      return "chats";
    }
  });
  const setSideMode = useCallback((mode: "chats" | "bots") => {
    setSideModeState(mode);
    try {
      localStorage.setItem("side-mode", mode);
    } catch {
      // storage blocked
    }
  }, []);
  const [shutBotProjects, setShutBotProjects] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem("side-bot-projects-shut") ?? "[]") as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const toggleBotProject = useCallback((name: string) => {
    setShutBotProjects((cur) => {
      const next = cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name];
      try {
        localStorage.setItem("side-bot-projects-shut", JSON.stringify(next));
      } catch {
        // storage blocked
      }
      return next;
    });
  }, []);
  const [botOrder, setBotOrder] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem("side-bot-order") ?? "[]") as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  // Subfolders of a Bots project are the Bots' teams (bot.unit, "Platform / Infra"). A new, still empty one lives here until a Bot is in it.
  const [botFolders, setBotFolders] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem("side-bot-folders") ?? "[]") as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [newBotFolderAt, setNewBotFolderAt] = useState<{ x: number; y: number } | null>(null);
  const saveBotFolders = useCallback((paths: string[]) => {
    setBotFolders(paths);
    try {
      localStorage.setItem("side-bot-folders", JSON.stringify(paths));
    } catch {
      // storage blocked
    }
  }, []);
  // Spring-loaded folders: a Bot dragged over a collapsed folder for a moment opens it, so it can go into a subfolder.
  const springOpen = useRef<{ path: string; timer: number } | null>(null);
  const endSpring = () => {
    if (springOpen.current) window.clearTimeout(springOpen.current.timer);
    springOpen.current = null;
  };
  const [botDrop, setBotDrop] = useState<{ kind: "project"; name: string } | { kind: "row"; id: string; pos: "before" | "after" } | null>(null);
  const saveBotOrder = useCallback((ids: string[]) => {
    setBotOrder(ids);
    try {
      localStorage.setItem("side-bot-order", JSON.stringify(ids));
    } catch {
      // storage blocked
    }
  }, []);
  const models = useModels();
  // A short note at the bottom; `undo`: it gets an Undo button (the same as Z) and stays a little longer.
  const [toast, setToast] = useState<ToastState | null>(null);
  // The open task after a decision: its chat stays, its row leaves the tab it no longer belongs to (until another task opens).
  const [leftId, setLeftId] = useState<string | null>(null);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [connected, setConnected] = useState(true);
  // Lost the service: since when, the next try and its number (the banner); null while connected.
  const [reconnect, setReconnect] = useState<{ since: number; nextAt: number | null; attempt: number } | null>(null);
  const retryNowRef = useRef<() => void>(() => {});
  const [sys, setSys] = useState<SystemStatus | null>(null);
  // Other hosts (places over SSH, and the person's paired Mac while it is connected): their CPU, memory and disk
  // under this machine's line. Checked every minute.
  const [hosts, setHosts] = useState<Place[]>([]);
  // How many places besides this machine (SSH machines, the person's Mac); null until known.
  const [otherPlaces, setOtherPlaces] = useState<number | null>(null);
  useEffect(() => {
    if (!connected) return;
    const load = () =>
      api
        .places()
        .then((l) => {
          setHosts(l.filter((p) => !!p.ssh || (!!p.mac && p.status.ok)));
          // Every paired Mac with its own numbers (server mode): asked again with the places.
          void refreshMac();
          setOtherPlaces(l.filter((p) => !!p.ssh || !!p.mac).length);
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [connected]);
  // The details panel: open by default on a wide screen (room for it next to the chat), else closed; the person's
  // own toggle is kept per device (`panelPick`; the older `panel` key was written on every start, so it is not a pick).
  const [taskPanel, setTaskPanel] = useState(() => {
    const pick = store.get("panelPick");
    return pick ? pick === "1" : window.matchMedia("(min-width: 1440px)").matches;
  });
  const panelFirst = useRef(true);
  // To-dos beside the task (web/side.ts): ⇧J, kept on this device across tasks and reloads.
  const [side, setSide] = useState(() => readSide(store.get("side")));
  useEffect(() => store.set("side", side ? "todos" : ""), [side]);
  const [sideShare, setSideShare] = useState(() => clampShare(Number(store.get("sideWidth"))));
  useEffect(() => store.set("sideWidth", String(sideShare)), [sideShare]);
  // My open to-dos (the done cards' ones are issues too): the side's head and the phone's To-dos tab count them, as
  // the sidebar's row does. Loaded with the issue groups below.
  const [myTodoCount, setMyTodoCount] = useState<number | null>(null);
  // The sidebar: ⌘B or the button top left hides it, like Claude's; the choice is kept per device.
  const [sideOff, setSideOff] = useState(() => store.get("sideOff") === "1");
  const toggleSide = useCallback(() => setSideOff((v) => { store.set("sideOff", v ? "0" : "1"); return !v; }), []);
  // Artifact previews next to the chat: one per task, kept when the person switches to another task and back,
  // and kept over a reload. Other tasks' panes stay mounted (hidden), so scroll and page state survive.
  // Closing one keeps its address (`closed`), so V or ⌘K "Local browser" opens it again;
  // only the agent's next open_artifact replaces it.
  // The right panel's tabs per task (RightPanel.tsx, paneltabs.ts): which tools are open and which one shows. Kept over
  // a reload. A task without its own entry (never opened here, or no longer among the kept ones) starts closed
  // (`panelDefault`): a page the person once hid never comes back by itself; only a new page of the agent opens it.
  const [panelTabs, setPanelTabs] = useState<Map<string, PanelTabs>>(() => readAll(store.get("panelTabs")));
  useEffect(() => store.set("panelTabs", writeAll(panelTabs)), [panelTabs]);
  // The launcher ("+" at the end of the tab strip, the + key).
  const [launcher, setLauncher] = useState(false);
  // A task's shell (T): a Terminal tab of its own, kept while other tabs show. The sign-in terminals stay `term`.
  const [shells, setShells] = useState<Record<string, TermSpec>>({});
  // Taskdesk's own Settings an agent opened for the person (`ui` open_artifact "#/settings/<section>", issue #1127),
  // per task: it waits in its task while another task (or none) is open and opens beside the chat when the person
  // comes to it; `closed` once it was shown, so V opens it again. Never a page in the local browser.
  // A newer page in the task's preview takes its place (`setPreviewFor`).
  const [settingsAsks, setSettingsAsks] = useState<Record<string, Link & { closed?: boolean }>>({});
  // `rev`: the page's version (server/previewwatch.ts); a newer one reloads the open pane (ArtifactPane).
  const [previews, setPreviews] = useState<Record<string, Link & { closed?: boolean; rev?: number }>>(() => {
    try {
      return JSON.parse(store.get("previews") ?? "{}") as Record<string, Link & { closed?: boolean; rev?: number }>;
    } catch {
      return {};
    }
  });
  useEffect(() => {
    store.set("previews", JSON.stringify(previews));
  }, [previews]);
  // Tasks whose open preview did not load: closing it forgets it (a chip to a dead page helps nobody).
  const deadPreviews = useRef(new Set<string>());
  // Previews shown at least once since the app started (App's render below mounts only these).
  const shownPreviews = useRef(new Set<string>());
  const previewsRef = useRef(previews);
  // The pages this device opened beside the chat, per task (the newest one's time), and since when it has the rule
  // (pages from before it stay where they are). `pageToOpen` below. The storage keys keep their first names.
  const widgetSeen = useRef<Record<string, number>>((() => {
    try {
      return JSON.parse(store.get("widgetSeen") ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  })());
  const [widgetSince] = useState(() => {
    const at = Number(store.get("widgetSince")) || Date.now();
    store.set("widgetSince", String(at));
    return at;
  });
  previewsRef.current = previews;
  /** A task's panel before it has an entry of its own: closed. Its kept preview address stays for V and the chip, but
   *  it does not open the panel (it did, and a page hidden with the panel's × kept coming back). */
  const panelDefault = useCallback((_taskId: string): PanelTabs => CLOSED, []);
  // The tab strip names a Files tab by its file (`tabOf`): redraw when a Files tab opens another one.
  useOpenFiles("");
  const panelAllRef = useRef(panelTabs);
  // The tab of each tool shown last per task (set where the tab on screen is known): the agent's open_artifact and
  // a path in the chat go there while it is open (paneltabs.ts `instanceFor`).
  const lastInst = useRef<Record<string, Partial<Record<Tool, TabId>>>>({});
  /** The tab of `tool` a key, the agent or a link acts on in a task (one tool can be open in several tabs). */
  const instanceOf = useCallback((taskId: string, tool: Tool): TabId => instanceFor(panelAllRef.current.get(taskId) ?? panelDefault(taskId), tool, lastInst.current[taskId]?.[tool]), [panelDefault]);
  const changePanel = useCallback((taskId: string, fn: (s: PanelTabs) => PanelTabs) => {
    const all = panelAllRef.current;
    const was = all.get(taskId) ?? panelDefault(taskId);
    const next = fn(was);
    if (next === was && all.has(taskId)) return;
    // Reserve new tab ids immediately, including when several opens arrive before React renders.
    const updated = setOne(all, taskId, next);
    panelAllRef.current = updated;
    setPanelTabs(updated);
  }, [panelDefault]);
  // The task open now (the right panel's tools act on it). Set further down, where the open task is known.
  const openTaskRef = useRef<string | null>(null);
  // The Local browser tab's list of pages and dev servers (PreviewList.tsx), per Local browser tab (`instKey`: the task's id for
  // its first one, `<task>~n` for the n-th): on while it shows instead of the page.
  const [previewLists, setPreviewLists] = useState<Record<string, boolean>>({});
  // Where a Local browser tab's page went after it opened (a link, the address bar; the desktop app's webview), per Preview
  // tab, so the tab is named by the page it shows now (tabOf).
  const [previewWhere, setPreviewWhere] = useState<Record<string, string>>({});
  const setPreviewList = useCallback((key: string, on: boolean) => setPreviewLists((m) => (!!m[key] === on ? m : { ...m, [key]: on })), []);
  /** A task's preview opens a page or closes. `tab`: which Local browser tab (a task can have several, each with its own
   *  page). Opening without a tab creates a new one, even when the link is already open. */
  const setPreviewFor = useCallback((taskId: string, link: (Link & { rev?: number }) | null, tab?: TabId) => {
    const at = tab ?? (link
      ? nextInstance(panelAllRef.current.get(taskId) ?? panelDefault(taskId), "local-browser")
      : instanceOf(taskId, "local-browser"));
    const key = instKey(taskId, at);
    if (link) setPreviewList(key, false);
    if (link) setSettingsAsks((m) => (m[taskId] ? (({ [taskId]: _, ...rest }) => rest)(m) : m));
    const dead = !link && deadPreviews.current.has(key);
    deadPreviews.current.delete(key);
    const here = taskId === openTaskRef.current;
    changePanel(taskId, (s) => (link ? openTab(s, at) : here ? keepOnly(closeTab(s, at), toolThereRef.current) : closeTab(s, at)));
    setPreviews((p) => {
      const n = { ...p };
      if (link) n[key] = { label: link.label, url: link.url, ...(link.rev ? { rev: link.rev } : {}) };
      // Only the task's first Local browser tab keeps a closed page for V; another tab's page goes with its tab.
      else if (dead || instOf(at) > 1) delete n[key];
      else if (n[key]) n[key] = { ...n[key], closed: true };
      return n;
    });
    // The To-dos beside the task share the column: the one opened last shows.
    if (link && taskId === openTaskRef.current) setSide(false);
  }, [changePanel, setPreviewList, instanceOf, panelDefault]);
  const [query, setQuery] = useState("");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gPressed = useRef(0);
  // The reply box shows only after ↵ (or R) and closes on esc; a send keeps it open for the next message, like a chat app,
  // except a reply that takes the task out of Needs you (`decided`): then it closes, so → (Next task) and the other keys
  // work at once without esc. While it is open no single-key shortcut runs.
  const [composing, setComposing] = useState(false);
  // The person clicked outside the open reply box: keys are shortcuts again (X stops, E archives), not text for the box.
  const leftComposer = useRef(false);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      leftComposer.current = !(e.target instanceof Element && e.target.closest(".composer"));
    };
    const onFocus = (e: FocusEvent) => {
      if (e.target === composerRef.current) leftComposer.current = false;
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("focusin", onFocus);
    };
  }, []);
  const openComposer = useCallback(() => {
    leftComposer.current = false;
    setComposing(true);
    setTimeout(() => composerRef.current?.focus(), 0);
  }, []);
  const closeComposer = useCallback(() => setComposing(false), []);
  // A new card opened while the box was empty (#1140): the box lets go like after a decision, so ↵ opens it and 1–9 pick.
  const letGoComposer = useCallback(() => {
    leftComposer.current = true;
    setComposing(false);
  }, []);
  // ⌘⇧M / ⌘⇧E while the reply box is folded: open it, then its model picker (ModelPicker.tsx handles them once open).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (composing || !selected || !(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || (e.code !== "KeyM" && e.code !== "KeyE")) return;
      e.preventDefault();
      openComposer();
      const ev = e.code === "KeyE" ? OPEN_MODEL_EFFORT : OPEN_MODEL_PICKER;
      setTimeout(() => window.dispatchEvent(new Event(ev)), 50);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [composing, selected, openComposer]);
  // A task just started from New task or a newly opened side chat opens with the reply box open and focused.
  useEffect(() => {
    if (selected && openOnSelect.current === selected) {
      openOnSelect.current = null;
      openComposer();
    } else setComposing(false);
  }, [selected, openComposer]);
  // Dictation (hold fn, Mac app): the live text streams into the box at the cursor (else the reply box) and stays
  // editable; at the end the cleaned-up text replaces it. If the person edits the live text, that edit wins.
  useEffect(() => {
    type Field = HTMLTextAreaElement | HTMLInputElement;
    type Live = { el: Field | null; start: number; sep: string; text: string; pending: { phase: string; text: string } | null; off: boolean };
    // The newest dictation, and each one by its recording id: a dictation that still finishes (clean-up) while the next
    // one already records puts its text at its own place, never into the newer one's (that left both texts behind).
    // Events without an id (an older desktop app) go to the newest.
    let live: Live | null = null;
    const byId = new Map<string, Live>();
    const isField = (a: Element | null): a is Field =>
      a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && /^(text|search|url|email)$/.test(a.type));
    const mark = (el: Field | null, cls: string | null) => {
      el?.classList.remove("dictating", "polishing");
      if (el && cls) el.classList.add(cls);
      // The reply box paints its recording pill from this. A class on the textarea alone is not enough:
      // the composer re-renders on each live word and would drop it, and :has() restyles the box on every key.
      window.dispatchEvent(new CustomEvent("taskdesk:hold-mark", { detail: { el, cls } }));
    };
    // Replace the live text with `next`; keeps the person's cursor when the person types somewhere else in the box.
    const put = (l: Live, next: string) => {
      const el = l.el;
      if (!el || l.off || !el.isConnected) return;
      let at = l.start;
      if (el.value.slice(at, at + l.text.length) !== l.text) {
        at = l.text ? el.value.indexOf(l.text) : Math.min(at, el.value.length);
        if (at < 0) return void (l.off = true); // the person changed the live text: stop touching it
      }
      const focused = document.activeElement === el;
      const s0 = el.selectionStart ?? at + l.text.length;
      const s1 = el.selectionEnd ?? s0;
      const end = at + l.text.length;
      const atEnd = !focused || (s0 >= at && s1 <= end) || (s0 === end && s1 === end);
      el.focus();
      el.setSelectionRange(at, end);
      if (next) document.execCommand("insertText", false, next);
      else if (end > at) document.execCommand("delete");
      const shift = next.length - l.text.length;
      l.start = at;
      l.text = next;
      if (atEnd) el.setSelectionRange(at + next.length, at + next.length);
      else el.setSelectionRange(s0 > at ? s0 + shift : s0, s1 > at ? s1 + shift : s1);
      if (el instanceof HTMLTextAreaElement) el.scrollTop = el.scrollHeight;
    };
    const attach = (l: Live, el: Field) => {
      const start = el.selectionStart ?? el.value.length;
      const before = el.value.slice(0, start);
      Object.assign(l, { el, start, sep: before && !/\s$/.test(before) ? " " : "" });
      mark(el, "dictating");
      if (l.pending) apply(l, l.pending.phase, l.pending.text);
    };
    // What happened, for the Mac app: it logs this and copies the text when no box took it.
    const report = (state: string) => ((window as unknown as { __dictation?: string }).__dictation = state);
    let stopLearn: (() => void) | null = null;
    const done = (l: Live) => {
      if (live === l) live = null;
      for (const [k, v] of byId) if (v === l) byId.delete(k);
    };
    const apply = (l: Live | null, phase: string, text: string) => {
      if (!l) {
        // No live box (it started elsewhere): insert the result like typing.
        if (phase !== "final") return;
        const a = document.activeElement;
        if (isField(a)) {
          const before = a.value.slice(0, a.selectionStart ?? a.value.length);
          document.execCommand("insertText", false, (before && !/\s$/.test(before) ? " " : "") + text);
          report("inserted");
        } else report("no-box");
        return;
      }
      if (phase === "final" && (!l.el || l.off || !l.el.isConnected)) {
        mark(l.el, null);
        done(l);
        return void report(l.off ? "edited" : "no-box");
      }
      if (!l.el) return void (l.pending = { phase, text });
      l.pending = null;
      if (phase === "text") put(l, l.sep + text);
      else if (phase === "polish") {
        put(l, l.sep + text);
        mark(l.el, "polishing");
      } else if (phase === "final" || phase === "cancel") {
        put(l, phase === "final" ? l.sep + text : "");
        mark(l.el, null);
        if (phase === "final" && !l.off && l.el && text.trim()) {
          stopLearn?.();
          stopLearn = watchDictationEdits(l.el, l.start + l.sep.length, text, (words) => void api.speechLearn(words).catch(() => {}));
        }
        done(l);
        report(phase === "final" ? (l.off ? "edited" : "inserted") : "cancel");
      }
    };
    const onLive = (e: Event) => {
      const { phase, text, id } = (e as CustomEvent<{ phase: string; text: string; id?: string }>).detail;
      if (phase !== "start") return apply(id ? (byId.get(id) ?? null) : live, phase, text);
      const l: Live = { el: null, start: 0, sep: "", text: "", pending: null, off: false };
      live = l;
      if (id) byId.set(id, l);
      // Hold to talk and hands-free type only into the reply box. Another field (New task, Settings, search) is left alone.
      const composer = composerRef.current;
      const a = document.activeElement;
      if (document.querySelector(".new-inner") || (isField(a) && a !== composer)) return void (done(l), report("not-chat"));
      if (composer) return void (a !== composer && composer.focus(), attach(l, composer), report("composer"));
      if (!selected) return void (done(l), report("no-task"));
      openComposer();
      report("opening");
      // The reply box mounts on the next render; wait for it a little.
      let tries = 0;
      const wait = () => {
        if (live !== l) return;
        if (composerRef.current) return void (attach(l, composerRef.current), report("composer"));
        if (++tries < 20) setTimeout(wait, 25);
        else report("no-composer");
      };
      setTimeout(wait, 0);
    };
    window.addEventListener("taskdesk:dictation-live", onLive);
    return () => {
      stopLearn?.();
      window.removeEventListener("taskdesk:dictation-live", onLive);
    };
  }, [selected, openComposer]);
  const composingRef = useRef(false);
  composingRef.current = composing;

  const flashRef = useRef<(t: string, o?: { undo?: boolean; next?: string; open?: string }) => void>(() => {});
  const flash = useCallback((text: string, opts?: { undo?: boolean; next?: string; open?: string }) => {
    const note = { text: keyText(text), undo: opts?.undo, next: opts?.next, open: opts?.open };
    setToast(note);
    setTimeout(() => setToast((t) => (t === note ? null : t)), opts?.undo || opts?.next || opts?.open ? 8000 : 2600);
  }, []);
  // The toast's "Open it" (an agent pointed to another task, `ui` select_task): that task, in its own list.
  const toastOpen = useCallback(() => {
    const id = toastRef.current?.open;
    setToast(null);
    const t = id ? tasksRef.current.find((x) => x.id === id) : undefined;
    if (!t) return;
    setTab(viewFor(t, isMultiplayer() ? myId() : null, Date.now()));
    setSelected(t.id);
  }, []);
  // The toast's "Next chat" (→): on to the session in Needs you that waits longest.
  const toastNext = useCallback(() => {
    const id = toastRef.current?.next;
    if (!id) return;
    setToast(null);
    if (!tasksRef.current.some((t) => t.id === id)) return;
    setTab("input");
    setSelected(id);
  }, []);
  flashRef.current = flash;
  // Server mode: how this server updates itself (server/serverupdate.ts: a root timer every 5 minutes; an admin can
  // ask for an update now, switch the channel or pause automatic updates). Read again every minute.
  const [srvUpdate, setSrvUpdate] = useState<ServerUpdate | null>(null);
  const srvUpdateRef = useRef<ServerUpdate | null>(null);
  srvUpdateRef.current = srvUpdate;
  // Whether the server's update state was read at least once: before that (or when it can't be read) the Updates row
  // claims nothing, instead of "Up to date".
  const [srvUpdateRead, setSrvUpdateRead] = useState<"loading" | "ok" | "failed">("loading");
  const loadSrvUpdate = useCallback(() => {
    if (!server) return;
    api
      .serverUpdate()
      .then((s) => (setSrvUpdate(s), setSrvUpdateRead("ok")))
      .catch(() => (setSrvUpdate(null), setSrvUpdateRead("failed")));
  }, [server]);
  useEffect(() => {
    if (!server) return;
    loadSrvUpdate();
    const t = setInterval(loadSrvUpdate, 60_000);
    return () => clearInterval(t);
  }, [server, loadSrvUpdate]);
  // Passwords: the one-time switch of a computer to the bound key (web/bindswitch.ts, BindSwitch.tsx). On that
  // computer a dialog asks once per start of the app (Later: again next start); the sidebar keeps a notice until it is
  // done. Read at the start, every 2 minutes and after the dialog closes.
  const [pwSwitch, setPwSwitch] = useState<{ viewer: boolean; computers: PwComputer[] } | null>(null);
  const loadPwSwitch = useCallback(() => {
    if (!server) return;
    api
      .passwordSwitch()
      .then((r) => setPwSwitch(r.available === false ? null : { viewer: !!r.viewer, computers: r.computers ?? [] }))
      .catch(() => {});
  }, [server]);
  useEffect(() => {
    if (!server) return;
    loadPwSwitch();
    const t = setInterval(loadPwSwitch, 120_000);
    return () => clearInterval(t);
  }, [server, loadPwSwitch]);
  const [switchLater, setSwitchLater] = useState<string[]>([]);
  const [switchOpen, setSwitchOpen] = useState<{ mac: string | null; host: string; label?: string; flow: boolean } | null>(null);
  const switchOpenRef = useRef(false);
  switchOpenRef.current = !!switchOpen;
  const switchPrompt = pwSwitch && !tour ? promptFor({ computers: pwSwitch.computers, viewerKnown: pwSwitch.viewer, desktopMac: inElectron && clientOs() === "mac", later: switchLater }) : null;
  const switchNote = pwSwitch ? switchNotice(pwSwitch.computers, pwSwitch.viewer) : null;
  useEffect(() => {
    if (switchPrompt && !switchOpen) setSwitchOpen({ mac: switchPrompt.mac, host: switchPrompt.host, label: switchPrompt.label, flow: false });
  }, [switchPrompt?.mac, switchPrompt?.host]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Opens the switch (the sidebar notice, ⌘K): straight to the steps. */
  const openSwitch = useCallback((c: SwitchComputer) => setSwitchOpen({ mac: c.mac, host: c.host, label: c.label, flow: true }), []);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ mac: string | null; host: string; label?: string }>).detail;
      if (d) setSwitchOpen({ mac: d.mac, host: d.host, label: d.label, flow: true });
    };
    window.addEventListener(BIND_SWITCH, on);
    return () => window.removeEventListener(BIND_SWITCH, on);
  }, []);
  const closeSwitch = useCallback(() => {
    // Closed for this start in any case (Later, Close, Done): the prompt asks again next start, the notice stays.
    setSwitchLater((l) => (switchOpen ? [...new Set([...l, switchOpen.mac ?? switchOpen.host])] : l));
    setSwitchOpen(null);
    loadPwSwitch();
    window.dispatchEvent(new Event(BIND_SWITCH_CLOSED));
  }, [switchOpen, loadPwSwitch]);
  /** An admin's change of the server's updates; the timer picks it up within seconds, so look again soon. */
  // One track, SERVER = DESKTOP = MOBILE: the desktop app on a server follows the server's channel. Its own channel is
  // read here; a change of the server's channel changes the app's with it, and the two are never left apart.
  const [desktopChannel, setDesktopChannel] = useState<UpdateChannel | null>(null);
  const readDesktopChannel = useCallback(() => {
    desktopUpdater()?.updateChannel?.().then((c) => setDesktopChannel(c ?? null)).catch(() => {});
  }, []);
  useEffect(() => {
    if (server) readDesktopChannel();
  }, [server, readDesktopChannel]);
  const matchDesktop = useCallback(
    (c: UpdateChannel, say = true) => {
      desktopUpdater()
        ?.setUpdateChannel?.(c)
        .then((now) => {
          setDesktopChannel(now ?? null);
          if (say && now === c) flash(tr("The desktop app follows the server: {channel}", { channel: tr(channelName(c)) }));
        })
        .catch(() => {});
    },
    [flash],
  );
  const askSrvUpdate = useCallback(
    (r: { now?: true; channel?: UpdateChannel; auto?: boolean }, done: string) => {
      // Only both at once: the desktop app moves with the server.
      if (r.channel) matchDesktop(r.channel, false);
      api
        .setServerUpdate(r)
        .then((s) => {
          setSrvUpdate(s);
          flash(done);
          for (const ms of [5_000, 30_000, 120_000]) setTimeout(loadSrvUpdate, ms);
        })
        .catch((e) => flash((e as Error).message));
    },
    [flash, loadSrvUpdate, matchDesktop],
  );
  // A desktop app that is on another channel than its server (a fresh install, a server switched elsewhere) takes the
  // server's channel by itself, once per difference.
  const followed = useRef("");
  useEffect(() => {
    const sc = srvUpdate?.channel;
    if (!server || !sc || !desktopChannel || sc === desktopChannel || followed.current === `${sc}>${desktopChannel}`) return;
    followed.current = `${sc}>${desktopChannel}`;
    matchDesktop(sc);
  }, [server, srvUpdate?.channel, desktopChannel, matchDesktop]);
  // Everyone of a server with the update timer can update it now; channel and automatic updates stay an admin's.
  const srvUpdater = server && !!srvUpdate?.installed;
  // How far the code this service runs is behind the newest Taskdesk (server/serverversion.ts). On a server it comes
  // with srvUpdate; on a Mac from /api/version every 30 minutes.
  const [localVersion, setLocalVersion] = useState<(VersionInfo & { channel?: UpdateChannel }) | null>(null);
  // The desktop app's own version (Settings › Maintenance › Version), the same name as the server's: "0.3.3 (build 195)".
  const [desktopVersion, setDesktopVersion] = useState<{ version: string; build: number | null } | null>(null);
  useEffect(() => {
    desktopUpdater()?.appVersion?.().then((v) => setDesktopVersion(v ?? null)).catch(() => {});
  }, []);
  // The desktop app tells the server its own version and channel, for the Versions list of every device (server/devices.ts).
  // Re-checks on window focus, updater events, and when opening Settings › Maintenance › Versions so an edit to the channel
  // file outside the UI shows up without restarting (#1347).
  const reportDesktopRef = useRef<((force?: boolean) => Promise<boolean>) | null>(null);
  if (!reportDesktopRef.current) {
    reportDesktopRef.current = desktopReporter({
      version: () => desktopUpdater()?.appVersion?.() ?? Promise.resolve(null),
      channel: () => desktopUpdater()?.updateChannel?.() ?? Promise.resolve(null),
      send: (d) => api.deviceSeen(d),
      id: () => deviceId(),
      name: () => {
        const os = clientOs();
        return tr("Desktop app on {computer}", { computer: tr(computerName(os === "mac" || os === "windows" || os === "linux" ? os : null)) });
      },
    });
  }
  useEffect(() => {
    if (!desktopVersion) return;
    void reportDesktopRef.current?.();
  }, [desktopVersion, desktopChannel]);
  useEffect(() => {
    if (!desktopVersion) return;
    const onFocus = () => void reportDesktopRef.current?.();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [desktopVersion]);
  useEffect(() => {
    if (server) return;
    const load = () => api.version().then(setLocalVersion).catch(() => {});
    load();
    const t = setInterval(load, 30 * 60_000);
    return () => clearInterval(t);
  }, [server]);
  // Update Now's progress (web/updateprogress.ts, the panel top right): from the click until the new version runs.
  // The desktop app (Mac, Windows, the Linux AppImage) reports every step of this computer's update; a server's update is read from
  // /api/server-update every 2 s while it runs.
  const [updFeed, setUpdFeed] = useState<UpdateFeed | null>(null);
  const [updStarted, setUpdStarted] = useState(0);
  const [updHidden, setUpdHidden] = useState(false);
  const updFeedRef = useRef<UpdateFeed | null>(null);
  updFeedRef.current = updFeed;
  const updBusy = !!updFeed && !ended(updFeed);
  const showFeed = useCallback((f: UpdateFeed | null, fresh = false) => {
    setUpdFeed(f);
    if (fresh) {
      setUpdStarted(Date.now());
      setUpdHidden(false);
    }
  }, []);
  useEffect(() => {
    const d = desktopUpdater();
    if (!d?.onUpdateProgress) return;
    // After a reload (the service restarted under it): the step it is in now.
    void d.updateProgress?.().then((p) => {
      if (!p || (ended(p) && Date.now() - (p.at || 0) > 20_000)) return;
      setUpdStarted((t) => t || p.at || Date.now());
      setUpdFeed(p);
    });
    return d.onUpdateProgress((p) => {
      if (!p) return;
      if (!updFeedRef.current || ended(updFeedRef.current)) {
        setUpdStarted(Date.now());
        setUpdHidden(false);
      }
      setUpdFeed(p);
    });
  }, []);
  // The desktop app saves a download straight into Downloads (electron/downloads.cjs, no Save dialog): say where it went.
  useEffect(() => {
    type Done = { state?: string; name?: string; folder?: string };
    const on = (window as Window & { taskdeskApp?: { onDownloadDone?: (cb: (d: Done) => void) => () => void } }).taskdeskApp?.onDownloadDone;
    if (!on) return;
    return on((d) => {
      if (!d?.name) return;
      if (d.state === "completed") flashRef.current(tr("Saved to {folder}: {name}", { folder: d.folder || "Downloads", name: d.name }));
      else if (d.state === "interrupted") flashRef.current(tr("Download failed: {name}", { name: d.name }));
    });
  }, []);
  const [srvAsked, setSrvAsked] = useState<number>(() => {
    const at = Number(sessionStorage.getItem(SRV_ASKED_KEY) || 0);
    if (at && Date.now() - at < 30 * 60_000) return at;
    // An ask older than the panel follows (or none): its saved state goes too, so a later ask never compares against it.
    sessionStorage.removeItem(SRV_ASKED_KEY);
    sessionStorage.removeItem(SRV_BEFORE_KEY);
    return 0;
  });
  useEffect(() => {
    if (!srvAsked) return;
    setUpdStarted((t) => t || srvAsked);
    let stop = false;
    const look = () =>
      api
        .serverUpdate()
        .then((s) => {
          if (stop) return;
          setSrvUpdate(s);
          return serverFeed(s, srvAsked, false, srvBeforeOf());
        })
        // The service restarts during the install: unreachable for a moment.
        .catch(() => (stop ? undefined : serverFeed(null, srvAsked, ["installing", "restarting"].includes(updFeedRef.current?.phase || ""))))
        .then((f) => {
          if (stop || !f) return;
          const over = Date.now() - srvAsked > 30 * 60_000;
          // Given up without an end: close the panel rather than leave a step that never moves (Settings shows the state).
          setUpdFeed(over && !ended(f) ? null : f);
          if (ended(f) || over) {
            sessionStorage.removeItem(SRV_ASKED_KEY);
            sessionStorage.removeItem(SRV_BEFORE_KEY);
            setSrvAsked(0);
          }
        });
    look();
    const t = setInterval(look, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [srvAsked]);
  // "Up to date" and "Updated" close 2 s after the end (autoHideMs); a failure stays until closed. A new feed (a new
  // update starting) or an unmount clears the timer.
  useEffect(() => {
    const ms = autoHideMs(updFeed);
    if (ms === null) return;
    const t = setTimeout(() => setUpdFeed(null), ms);
    return () => clearTimeout(t);
  }, [updFeed]);
  // ⇧U / ⌘K "Update Taskdesk now": a waiting new version loads at once; else the Mac or Windows app fetches the newest
  // Taskdesk for this computer; on a server an admin asks the server's updater to run now. The panel shows each step;
  // a second ⇧U while it runs only shows the panel again (a new run would cut the one that runs).
  // The server's own updater, run now (an admin). Settings › Server updates and the "older version" notice ask for it
  // directly: in a desktop app ⇧U updates the app, and those buttons must update the server, not the app.
  const startServerUpdate = useCallback(() => {
    const at = Date.now();
    sessionStorage.setItem(SRV_ASKED_KEY, String(at));
    // An earlier ask's server state must not stand in for this one's (a reload before the answer would read it).
    sessionStorage.removeItem(SRV_BEFORE_KEY);
    showFeed({ where: "server", phase: "starting", at }, true);
    api
      .setServerUpdate({ now: true })
      .then((s) => {
        setSrvUpdate(s);
        // No times or commit in the answer (an older server): nothing is kept, and the panel uses the ask's time as before.
        const before = serverBefore(s);
        if (before) sessionStorage.setItem(SRV_BEFORE_KEY, JSON.stringify(before));
        setSrvAsked(at);
      })
      .catch((e) => {
        sessionStorage.removeItem(SRV_ASKED_KEY);
        sessionStorage.removeItem(SRV_BEFORE_KEY);
        showFeed({ where: "server", phase: "failed", message: (e as Error).message });
      });
  }, [showFeed]);
  const updateNow = useCallback(() => {
    if (updateReadyRef.current) return location.reload();
    if (updFeedRef.current && !ended(updFeedRef.current)) return setUpdHidden(false);
    const run = macUpdater();
    const su = srvUpdateRef.current;
    if (!run && su?.installed) return startServerUpdate();
    if (!run) return flash(tr("Taskdesk is up to date here"));
    // The desktop app reports its steps itself; an older app without them only answers once.
    const reports = !!desktopUpdater()?.onUpdateProgress;
    setUpdStarted(Date.now());
    setUpdHidden(false);
    void run().then((ok) => {
      if (ok === "off") return flash(navigator.userAgent.includes("Linux") ? tr("This copy does not update itself: use the AppImage, or the .deb or .rpm") : tr("This copy does not update itself: install Taskdesk with TaskdeskSetup.exe"));
      // A Linux .deb/.rpm: the package manager installs it; the app opened the download.
      if (ok === "notice") return flash(tr("A new Taskdesk app is out: its download opened in your browser"));
      if (ok === false) {
        if (!reports) flash(tr("Could not start the update"));
        return;
      }
      if (reports) return;
      if (ok === true) return flash(tr("Updating Taskdesk on this computer… the new version loads in a moment"));
      if (ok === "downloading") return flash(tr("Downloading the new Taskdesk app… it restarts when it is ready"));
      if (ok === "restarting") return flash(tr("Restarting into the new Taskdesk app…"));
      if (ok === "latest") return flash(tr("The Taskdesk app is up to date"));
      flash(tr("Could not start the update"));
    });
  }, [flash, startServerUpdate]);
  // Update now of the server itself (Settings › Server updates, the "older version" notice). Without a server updater
  // (the Mac's own service) it is ⇧U's update of this computer.
  const updateServerNow = useCallback(() => {
    if (!srvUpdateRef.current?.installed || updateReadyRef.current) return updateNow();
    if (updFeedRef.current && !ended(updFeedRef.current)) return setUpdHidden(false);
    startServerUpdate();
  }, [updateNow, startServerUpdate]);
  // The sidebar's notice when this service runs a clearly older Taskdesk (web/behind.ts).
  const behind = behindNotice({
    version: server ? srvUpdate?.version : localVersion,
    server,
    admin: !!srvUpdate?.admin,
    installed: !!srvUpdate?.installed,
    updating: !!srvUpdate?.pending || srvUpdate?.state === "updating" || srvUpdate?.state === "waiting",
  });
  // Components without the flash prop (copy, rewind, fork in the chat) send their short notes this way.
  useEffect(() => {
    const on = (e: Event) => flashRef.current(String((e as CustomEvent).detail ?? ""));
    window.addEventListener("taskdesk:flash", on);
    return () => window.removeEventListener("taskdesk:flash", on);
  }, []);
  /** For action handlers only. During render use canDo directly, since flash updates state. */
  const denied = useCallback(
    (t: Task | null | undefined, action: OwnerAction) => {
      if (!t || canDo(t, action)) return false;
      flash(onlyText(t, action));
      return true;
    },
    [flash],
  );
  // "Let an agent fix it": starts (or opens, until it is archived) the task that frees up disk, memory or CPU.
  const [fixing, setFixing] = useState(false);
  const fixSystem = useCallback(() => {
    setFixing(true);
    api
      .fixSystem()
      .then((t) => {
        setCreating(false);
        setTasks((l) => (l.some((x) => x.id === t.id) ? l : [t, ...l]));
        setTab(viewFor(t, isMultiplayer() ? myId() : null, Date.now()));
        setSelected(t.id);
      })
      .catch((e) => flash((e as Error).message))
      .finally(() => setFixing(false));
  }, [flash]);
  // New task: it shows, opens and has its message at once; the service makes it in the background (instant UI).
  const startTask = useCallback(
    ({ task: t, text, create, voice, project, projectId, folder, files }: NewTask) => {
      setCreating(false);
      if (!hasChat(t.id)) storeChat(t.id, []);
      setTab("working");
      openOnSelect.current = t.id;
      setSelected(t.id);
      noteSent();
      starting.current.set(t.id, project ?? null);
      // `id`: the start may have gone through (its answer got lost): Start again sends the same id (#2973).
      // With its uploaded files (#2970): the text's "[image #n]" keeps its file.
      const bringBack = async (error?: string, pickedFolder?: string, id?: string) => {
        const back = text ? await (files ?? Promise.resolve([])).catch(() => []) : [];
        if (text) setWaiting((list) => [...list, { text, project: project ?? null, folder: pickedFolder, ...(back.length ? { files: back } : {}), error, ...(id ? { id } : {}) }]);
        else if (error) flash(error); // Voice only: there are no words to recover.
        setCreating(true);
      };
      // Z: the agent stops, the task goes, and its text comes back into New task (Tim, 07.12.2026).
      let made: Promise<unknown> = Promise.resolve();
      record(tr("Started the new chat {title}", { title: quote(t.title || text) }), async () => {
        await made.catch(() => {});
        if (!tasksRef.current.some((x) => x.id === t.id)) throw new Error(tr("The chat is gone already."));
        await api.action(t.id, "stop").catch(() => {});
        await api.action(t.id, "delete");
        setTasks((l) => l.filter((x) => x.id !== t.id));
        setSelected((s) => (s === t.id ? null : s));
        if (text.trim()) await bringBack();
      });
      made = sendNow(t.id, text, "continue", undefined, () => addNow(t, create), voice);
      made.then(
        () => starting.current.delete(t.id),
        async (e: Error) => {
          starting.current.delete(t.id);
          // Failed: the task goes, the draft comes back in the composer with the error (no "Not sent" bubble left behind).
          if (e instanceof KeptUnsent) {
            forgetUnsent(t.id);
            if (voice) {
              setNewVoiceOutbox((l) => [...l, { task: t, text, create, voice, project, projectId, folder, files }]);
              setCreating(true);
              return;
            }
            return bringBack(e.message, folder, t.id);
          }
          // Refused, but a start of the same id went through before (Start again after a lost answer, with other
          // text or files): that task is the one, never a second.
          const there = await api.task(t.id).catch(() => null);
          if (there?.id === t.id) {
            setTasks((l) => (l.some((x) => x.id === t.id) ? l : [there, ...l]));
            return;
          }
          return bringBack(e.message, folder);
        },
      );
      return made;
    },
    [sendNow, addNow, forgetUnsent, flash],
  );
  // Fork: the new task (chat up to the message, the message in its reply box) shows and opens at once.
  const forkTask = useCallback(
    (from: Task, evId: string) => {
      const evs = eventsOf(from.id) ?? [];
      const at = evs.findIndex((e) => e.id === evId);
      const ev = evs[at];
      if (!ev || ev.kind !== "user") return;
      const id = newTaskId();
      const now = Date.now();
      const t: Task = {
        ...from,
        id,
        title: `${from.title} (fork)`.slice(0, 90),
        status: "input",
        pending: "reply",
        busy: false,
        sessionId: null,
        createdAt: now,
        updatedAt: now,
        queue: [],
        workflow: null,
        subagents: undefined,
        remindAt: null,
        archivedAt: undefined,
      };
      try {
        localStorage.setItem(`draft:${id}`, ev.text);
      } catch {
        // storage blocked
      }
      storeChat(id, evs.slice(0, at).filter((e) => !("local" in e && e.local)));
      setSelected(id);
      flash(tr("Forked into a new chat"), { undo: true });
      record(tr("Forked {title}", { title: quote(from.title) }), async () => {
        await api.action(id, "delete");
        setTasks((l) => l.filter((x) => x.id !== id));
        setSelected((s) => (s === id ? from.id : s));
      });
      addNow(t, async () => {
        await api.fork(from.id, evId, id);
        // The service's copy of the chat (its own event ids, the "Forked from" line).
        loadEvents(id, true, true);
        return t;
      }).catch((e: Error) => {
        setSelected(from.id);
        flash(e.message);
      });
    },
    [events, flash, addNow, loadEvents],
  );
  // Export as Markdown (M, the ⋯ menu, ⌘K): the server renders the chat (GET /api/tasks/:id/export.md), as for the phone apps.
  const exportMarkdown = useCallback(
    async (t: Task) => {
      flash(tr("Exporting as Markdown…"));
      try {
        await api.exportMarkdown(t.id);
        flash(tr("Exported as Markdown."));
      } catch (e) {
        flash(tr("Could not export: {error}", { error: (e as Error).message }));
      }
    },
    [flash],
  );
  const toggleAwake = useCallback(() => {
    const on = !keepAwake;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Keep awake") }), () => togglesRef.current.toggleAwake());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setKeepAwake(on);
    api
      .saveSettings({ keepAwake: on })
      .then(() => api.awake())
      .then((a) => {
        if (!on) return say(tr("Keep awake off: the computer sleeps as usual."));
        if (!a.ready) return say(tr("Keep awake on, but this computer does not let Taskdesk stop sleep yet. SETUP.md, “Keep awake”, has the one-time step."));
        say(a.working ? tr(a.working === 1 ? "Keep awake on: the computer stays awake while {n} chat work, lid closed too." : "Keep awake on: the computer stays awake while {n} chats work, lid closed too.", { n: a.working }) : tr("Keep awake on: the computer stays awake while a chat works, lid closed too."));
      })
      .catch((e) => {
        setKeepAwake(!on);
        flash((e as Error).message);
      });
  }, [keepAwake, flash]);

  const toggleOnlyMine = useCallback(() => {
    const on = !onlyMine;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Only my chats") }), () => togglesRef.current.toggleOnlyMine());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setOnlyMine(on);
    if (!on) setWho("mine");
    api
      .saveSettings({ onlyMine: on })
      .then(() => say(on ? tr("Only your chats: the Everyone tab is hidden (⇧O shows it again).") : tr("The Everyone tab is back (O switches).")))
      .catch((e) => {
        setOnlyMine(!on);
        flash((e as Error).message);
      });
  }, [onlyMine, flash]);

  const toggleAutoNext = useCallback(() => {
    const on = !autoNextRef.current;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Open the next chat after a decision") }), () => togglesRef.current.toggleAutoNext());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setAutoNext(on);
    store.set("autoNext", on ? "1" : "0");
    say(on ? tr("After Archive or a reminder the next chat that needs you opens.") : tr("After Archive or a reminder the chat stays open; → opens the next one."));
  }, [flash]);

  const toggleSound = useCallback(() => {
    const on = !soundRef.current;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Sound when a chat needs you") }), () => togglesRef.current.toggleSound());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setSoundOn(on);
    store.set(SOUND_OFF_KEY, on ? "0" : "1");
    if (on) chime();
    say(on ? tr("A sound plays when a chat needs you.") : tr("No sound when a chat needs you."));
  }, [flash]);

  const toggleKeyHints = useCallback(() => {
    const on = store.get(KEY_HINTS_OFF) === "0";
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Shortcut hints") }), () => togglesRef.current.toggleKeyHints());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setKeyHints(on);
    store.set(KEY_HINTS_OFF, on ? "1" : "0");
    say(on ? tr("Shortcut hints on: a click on a main action may show its key, now and then.") : tr("No more shortcut hints."));
  }, [flash]);

  // Taken to GitHub (docs/bug-reports.md): the new task that opens the issue and the fix opens at once.
  const openGithubTask = useCallback((id: string) => {
    setReport(null);
    leaveForTask();
    setTab("working");
    setSelected(id);
    flash(tr("Taken to GitHub: this chat opens the issue and, when it can, the fix"));
  }, [flash]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bug report offers (server/bugreport.ts): each person's own, on by default.
  // Sending reports to the Taskdesk team at all (TASKDESK_REPORT_URL=off on this install: reports stay there).
  const [bugSending, setBugSending] = useState(true);
  const loadBugReports = useCallback(() => {
    api
      .bugReports()
      .then((r) => {
        setBugOffers(r.offers);
        setBugSending(r.sending);
        setBugRows(r.reports);
        setBugGithub({ repo: r.repo ?? "taskdeskdev/taskdesk", login: r.github ?? null });
      })
      .catch(() => setBugRows([]));
  }, []);
  const toggleBugOffers = useCallback(async () => {
    const on = bugOffers === false;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Bug report offers") }), () => togglesRef.current.toggleBugOffers());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setBugOffers(on);
    try {
      await api.setBugOffers(on);
      say(on ? tr("Taskdesk offers a bug report when it hits an error.") : tr("No more bug report offers. Report a bug (⇧Q) still works."));
    } catch (e) {
      setBugOffers(!on);
      flash((e as Error).message);
    }
  }, [bugOffers, flash]);
  // Settings › Maintenance › Versions (web/devices.ts): which version runs where, per device, read each time the page opens.
  // Refresh this desktop app's channel from disk first so a channel edited outside the UI shows up right away (#1347).
  const [devices, setDevices] = useState<SeenDevice[] | null>(null);
  useEffect(() => {
    if (settings !== "care") return;
    let live = true;
    void (reportDesktopRef.current?.(true) ?? Promise.resolve(false)).finally(() =>
      api
        .devices()
        .then((r) => live && setDevices(r.devices))
        .catch(() => live && setDevices([])),
    );
    return () => {
      live = false;
    };
  }, [settings]);
  useEffect(() => {
    if (settings === "care" || settings === "reports" || bugOffers === null) loadBugReports();
    setAllBugs(false);
    setAllFailures(false);
  }, [settings, loadBugReports]); // eslint-disable-line react-hooks/exhaustive-deps
  // Update settings › Your computers: the person picks a paired computer's channel; Versions shows it at once.
  const pickComputerChannel = useCallback(
    (m: PairedMacRow, c: UpdateChannel) =>
      api
        .setComputerChannel(c, m.id)
        .then(() => {
          void refreshMac();
          api.devices().then((r) => setDevices(r.devices)).catch(() => {});
          flash(tr("{computer} follows {channel} from its next update (never back to an older version)", { computer: computerLabel(m), channel: tr(channelName(c)) }));
        })
        .catch((e) => flash((e as Error).message)),
    [flash],
  );
  // Update now on a paired computer (Settings › Maintenance › Your computers): the answer says it started, there was
  // nothing to do, or the system's package manager updates it; the steps come with the computer's status (MAC_EVENT).
  const [computerUpdating, setComputerUpdating] = useState<string | null>(null);
  const updateComputer = useCallback(
    (m: PairedMacRow) => {
      const name = computerLabel(m);
      setComputerUpdating(m.id);
      api
        .updateComputer(m.id)
        .then((r) => {
          void refreshMac();
          if (r.state === "latest") flash(tr("Taskdesk on {computer} is up to date", { computer: name }));
          else if (r.state === "package") flash(tr("Taskdesk on {computer} is updated by its system's package manager (sudo apt upgrade or sudo dnf upgrade)", { computer: name }));
          else flash(tr("Updating Taskdesk on {computer}…", { computer: name }));
        })
        .catch((e) => flash((e as Error).message))
        .finally(() => setComputerUpdating(null));
    },
    [flash],
  );
  // Settings › Maintenance (docs/care.md): one status call, loaded while the section is open (every 30 s).
  const [care, setCare] = useState<CareStatus | null>(null);
  useEffect(() => {
    if (settings !== "care") return;
    let live = true;
    const load = () => api.care().then((c) => live && setCare(c)).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [settings]);
  const changeCare = useCallback(
    (body: { repair?: boolean; reports?: CareReports; nightly?: boolean }, done: string) => {
      setCare((c) => (c ? { ...c, settings: { ...c.settings, ...(body.repair !== undefined ? { repair: body.repair } : {}), ...(body.reports ? { reports: body.reports } : {}) }, nightly: body.nightly !== undefined ? { ...c.nightly, on: body.nightly } : c.nightly } : c));
      api
        .setCare(body)
        .then((c) => {
          setCare(c);
          flash(done);
        })
        .catch((e) => {
          flash((e as Error).message);
          api.care().then(setCare).catch(() => {});
        });
    },
    [flash],
  );
  const openCareTask = useCallback((id: string) => {
    leaveForTask();
    const t = tasksRef.current.find((x) => x.id === id);
    if (t) setTab(viewFor(t, isMultiplayer() ? myId() : null));
    setSelected(id);
  }, [leaveForTask]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleNamesInAppLang = useCallback(() => {
    const on = !namesInAppLang;
    setNamesInAppLang(on);
    api
      .saveSettings({ namesInAppLanguage: on })
      .then(() => flash(on ? tr("New chats are named in the app's language.") : tr("New chats are named in the language they are written in.")))
      .catch((e) => {
        setNamesInAppLang(!on);
        flash((e as Error).message);
      });
  }, [namesInAppLang, flash]);
  const toggleSameTask = useCallback(() => {
    const on = !sameTask;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Follow-ups in the same chat") }), () => togglesRef.current.toggleSameTask());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setSameTask(on);
    api
      .saveSettings({ sameTask: on })
      .then(() => say(on ? tr("Follow-ups stay in the same chat: agents offer no new-chat buttons and no splits.") : tr("Agents may offer follow-ups as new chats again.")))
      .catch((e) => {
        setSameTask(!on);
        flash((e as Error).message);
      });
  }, [sameTask, flash]);
  const toggleQuietFyi = useCallback(() => {
    const on = !quietFyi;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Scheduled runs decide what needs you") }), () => togglesRef.current.toggleQuietFyi());
    const say: typeof flash = isMuted() ? () => {} : flash;
    setQuietFyi(on);
    api
      .saveSettings({ quietFyi: on })
      .then(() => say(on ? tr("Scheduled runs and Bots keep low-impact reports out of Needs you.") : tr("Every scheduled run with a report shows under Needs you.")))
      .catch((e) => {
        setQuietFyi(!on);
        flash((e as Error).message);
      });
  }, [quietFyi, flash]);

  // Show working chats separately (`workingChip`, each person's own, on every device): off by default, Working below Needs you.
  const toggleWorkingTab = useCallback(() => {
    const on = !workingTab;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Show working chats separately") }), () => togglesRef.current.toggleWorkingTab());
    const say: typeof flash = isMuted() ? () => {} : flash;
    setMeState((m) => (m ? { ...m, workingChip: on } : m));
    api
      .setWorkingChip(on)
      .then(() => say(on ? tr("Working chats show separately again.") : tr("Working chats are back below Needs you.")))
      .catch((e) => {
        setMeState((m) => (m ? { ...m, workingChip: !on } : m));
        flash((e as Error).message);
      });
  }, [workingTab, flash]);

  const pickFullContext = useCallback(
    (on: boolean) => {
      if (on === fullContext) return;
      setFullContext(on);
      api
        .saveSettings({ fullContext: on })
        .then(() => flash(on ? tr("Chats compact only near 1M from their next message: more context, uses more of the limits.") : tr("Chats compact at 400k again from their next message.")))
        .catch((e) => {
          setFullContext(!on);
          flash((e as Error).message);
        });
    },
    [fullContext, flash],
  );

  const toggleBringToFront = useCallback(() => {
    const on = !bringToFront;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Bring Taskdesk to the front") }), () => togglesRef.current.toggleBringToFront());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setBringToFront(on);
    api
      .saveSettings({ bringToFront: on })
      .then(() => say(on ? tr("The desktop app comes to the front when a chat needs you.") : tr("The desktop app stays in the background when a chat needs you.")))
      .catch((e) => {
        setBringToFront(!on);
        flash((e as Error).message);
      });
  }, [bringToFront, flash]);

  // Voice input (the mic, hold fn in the Mac app, the iPhone's mic): each person's own. Off for someone who
  // dictates with another tool; the caps and the mic ask again at once, the Mac app within a few seconds.
  const toggleVoice = useCallback(() => {
    const on = !voiceOn;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Voice input") }), () => togglesRef.current.toggleVoice());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setVoiceOn(on);
    api
      .saveSettings({ voice: on })
      .then(() => {
        window.dispatchEvent(new Event(VOICE_SETTING));
        window.dispatchEvent(new Event("taskdesk:connected"));
        say(on ? tr("Voice input is on: the mic and hold fn.") : tr("Voice input is off on all your devices. Turn it back on in Settings › Voice."));
      })
      .catch((e) => {
        setVoiceOn(!on);
        flash((e as Error).message);
      });
  }, [voiceOn, flash]);

  // "Agents may use the clipboard" (clipboard_set, server/clipboard.ts): each person's own, on all their devices.
  const toggleClipboard = useCallback(() => {
    const on = !clipboardOn;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Agents may use the clipboard") }), () => togglesRef.current.toggleClipboard());
    const say: typeof flash = isMuted() ? () => {} : flash;
    setClipboardOn(on);
    api
      .setClipboard(on)
      .then(() => say(on ? tr("Agents may put text into your clipboard.") : tr("Agents no longer put text into your clipboard.")))
      .catch((e) => {
        setClipboardOn(!on);
        flash((e as Error).message);
      });
  }, [clipboardOn, flash]);

  // "Show Bots": each person's own; the caps are read again so the Bots UI comes or goes at once.
  const toggleShowBots = useCallback(() => {
    const on = !showBots;
    record(tr(on ? "{name} on" : "{name} off", { name: tr("Show Bots") }), () => togglesRef.current.toggleShowBots());
    // Taken back by Z: the toast says "Undone: …", not this switch's own note.
    const say: typeof flash = isMuted() ? () => {} : flash;
    setShowBots(on);
    api
      .saveSettings({ bots: on })
      .then(() => {
        window.dispatchEvent(new Event("taskdesk:connected"));
        say(on ? tr("Bots are on.") : tr("Bots are off for you. Your Bots keep waking up; turn them back on in Settings › Chats."));
      })
      .catch((e) => {
        setShowBots(!on);
        flash((e as Error).message);
      });
  }, [showBots, flash]);

  const hideSideRow = useCallback((row: SideRow, hide = true) => {
    const name = tr(SIDE_ROW_NAME[row]);
    setSideHidden((was) => {
      const next = setHidden(was, row, hide);
      store.set(SIDE_HIDDEN_KEY, JSON.stringify(next));
      return next;
    });
    record(tr(hide ? "Hid {name} in the sidebar" : "Showed {name} in the sidebar", { name }), () => hideSideRowRef.current(row, !hide));
    if (!isMuted()) flash(hide ? tr("{name} hidden from the sidebar. ⌘K › Sidebar: show {name} brings it back.", { name }) : tr("{name} is back in the sidebar.", { name }), { undo: true });
  }, [flash]);
  const hideSideRowRef = useRef(hideSideRow);
  hideSideRowRef.current = hideSideRow;
  const sideShown = (row: SideRow) => !sideHidden.includes(row);

  togglesRef.current = { toggleAwake, toggleOnlyMine, toggleAutoNext, toggleKeyHints, toggleSound, toggleBugOffers, toggleSameTask, toggleQuietFyi, toggleBringToFront, toggleVoice, toggleClipboard, toggleShowBots, toggleWorkingTab };
  const startNow = useCallback(
    (t: Task) =>
      api
        .startNow(t.id)
        .then(() => flash(tr("Started on this server.")))
        .catch((e) => flash((e as Error).message)),
    [flash],
  );
  const stopTask = useCallback(
    (t: Task) => mutate(t.id, patches.stop(), () => api.action(t.id, "stop")).catch((e) => flash((e as Error).message)),
    [mutate, flash],
  );
  // X on a task that stopped (by the person or after an error it could not get past): the agent goes on where it was.
  const resumeTask = useCallback(
    (t: Task) => mutate(t.id, patches.resume(), () => api.action(t.id, "resume")).catch((e) => flash((e as Error).message)),
    [mutate, flash],
  );
  // ⇧K: the task's context window, 400k (default) or the model's 1M; applies from the next turn. Claude's own models only
  // (the 1M window is theirs), not a property of the engine.
  const toggleContext = useCallback(
    (t: Task) => {
      if (t.incognito || (t.provider ?? "claude") !== "claude" || denied(t, "model")) return Promise.resolve();
      const full = !(t.contextWindow ? t.contextWindow >= 1_000_000 : fullContext);
      return api
        .setContext(t.id, full ? "full" : "default")
        .then(() => flash(full ? tr(t.busy ? "Context window 1M from the next message: compacts only near 1M, uses more of the limits." : "Context window 1M: compacts only near 1M, uses more of the limits.") : tr("Context window back to 400k.")))
        .catch((e) => flash((e as Error).message));
    },
    [flash, denied, fullContext],
  );
  // ⇧X: priority on or off (web/priority.ts): pinned at the top, its questions pop up over other tasks (Peek.tsx), its
  // pushes get through Focus. ⌘K has the timed choices.
  const setPriority = useCallback(
    (t: Task, on: boolean, minutes = 0) => {
      if (denied(t, "remind")) return Promise.resolve();
      return api
        .setPriority(t.id, on, minutes)
        .then(() => flash(on ? (minutes ? tr("Priority for {time}: pinned at the top, its questions pop up over other chats.", { time: priorityLeft({ priority: { at: 0, until: minutes * 60_000 } }, 0) ?? "" }) : tr("Priority: pinned at the top, its questions pop up over other chats.")) : tr("Priority off.")))
        .catch((e) => flash((e as Error).message));
    },
    [flash, denied],
  );
  // I: pin or unpin the task (web/pins.ts): a Pinned group on top of the lists, like Claude desktop's pinned sessions.
  const setPinned = useCallback(
    (t: Task, on: boolean) => {
      // Instant: the row moves at once; the call follows, and a failure puts the old pins back.
      const who = pinWho();
      const before = { pins: t.pins, pinned: t.pinned };
      setTasks((l) => l.map((x) => (x.id === t.id ? { ...x, pins: pinsAfter(x, who, on, Date.now()), pinned: null } : x)));
      flash(on ? tr("Pinned: on top of the list. I to unpin.") : tr("Unpinned."));
      return api
        .setPinned(t.id, on)
        .catch((e) => {
          setTasks((l) => l.map((x) => (x.id === t.id ? { ...x, ...before } : x)));
          flash((e as Error).message);
        });
    },
    [flash, denied],
  );
  // ⇧C: compact the session now (Claude Code's /compact): the agent summarizes the conversation and goes on from it.
  const compactTask = useCallback(
    (t: Task) => {
      if (t.incognito || !providerCan(t.provider, "compact") || denied(t, "model")) return Promise.resolve();
      if (t.busy) return Promise.resolve(flash(tr("The agent is working: compact it when it is done.")));
      return api
        .compact(t.id)
        .then(() => flash(tr("Compacting the chat…")))
        .catch((e) => flash((e as Error).message));
    },
    [flash, denied],
  );
  const renameTask = useCallback(
    (t: Task, title: string) => {
      if (denied(t, "rename")) return Promise.resolve();
      const old = t.title;
      const oldBotName = t.bot?.name;
      const patch = (nextTitle: string, nextBotName?: string) => ({
        ...patches.rename(nextTitle),
        ...(t.bot && nextBotName !== undefined ? { bot: { ...t.bot, name: nextBotName } } : {}),
      });
      const run = (nextTitle: string, nextBotName?: string) =>
        Promise.all([
          api.rename(t.id, nextTitle),
          ...(t.bot && nextBotName !== undefined ? [api.setBot(t.id, { name: nextBotName })] : []),
        ]);
      if ((oldBotName ?? old) !== title)
        record(tr("Renamed {old} to {title}", { old: quote(oldBotName ?? old), title: quote(title) }), () =>
          mutateRef.current(t.id, patch(old, oldBotName), () => run(old, oldBotName)),
        );
      return mutate(t.id, patch(title, t.bot ? title : undefined), () => run(title, t.bot ? title : undefined)).catch((e) => flash((e as Error).message));
    },
    [mutate, flash, denied],
  );
  const taskActions = useMemo(() => ({ stop: stopTask, resume: resumeTask, rename: renameTask }), [stopTask, resumeTask, renameTask]);

  useEffect(() => {
    if (panelFirst.current) panelFirst.current = false;
    else store.set("panelPick", taskPanel ? "1" : "0");
  }, [taskPanel]);
  // A Bot's work list (WorkList.tsx): open the panel, then its tab (after the panel has drawn).
  const openWork = (tab: WorkTab, add = false) => {
    uiPanelRef.current(true);
    setTimeout(() => window.dispatchEvent(new CustomEvent<WorkEvent>(WORK_EVENT, { detail: { tab, add } })), 30);
  };

  const loadAccount = useCallback(() => {
    api
      .account()
      .then(setAccount)
      .catch(() => {});
  }, []);
  useEffect(loadAccount, [loadAccount, connected]);
  // The footer's account changes on the server by itself (a limit, a switch, an account added by someone): ask again
  // every minute and when the window comes back, so it never keeps saying "no free account".
  useEffect(() => {
    const t = setInterval(loadAccount, 60_000);
    const on = () => document.visibilityState === "visible" && loadAccount();
    document.addEventListener("visibilitychange", on);
    return () => (clearInterval(t), document.removeEventListener("visibilitychange", on));
  }, [loadAccount]);
  // Back from Settings (an account added, removed or moved first): the footer at once.
  useEffect(() => {
    if (settings === null) loadAccount();
  }, [settings, loadAccount]);

  // A task hit the usage limit: ask for the account right away (once per hit).
  const limited = tasks.filter(
    (t) => t.pending === "limit" && t.status === "input",
  );
  useEffect(() => {
    if (!loaded || !setupLoaded) return;
    const ids = new Set(limited.map((t) => t.id));
    const seen = limitSeen.current;
    limitSeen.current = ids;
    if (![...ids].some((id) => !seen?.has(id))) return;
    // Server mode switches the account by itself at a limit: a short notice, never a window that opens on its own.
    // No model connected at all (#1361): no usage limit to wait for, the same words as the chat's banner.
    if (server && limited.every((t) => t.limitNoModel)) flash(tr("No AI model is connected yet · ⇧A connect a model"));
    else if (server) flash(ids.size === 1 ? tr("A chat waits for a usage limit; Taskdesk moves it to an account with room · ⇧A accounts") : tr("{n} chats wait for a usage limit; Taskdesk moves them to an account with room · ⇧A accounts", { n: ids.size }));
    // Never over the welcome tour: it would replace the tour's page; the footer and Needs you still show the limit.
    else if (!tourRef.current && !firstStart.current) setAccounts(true);
  }, [loaded, setupLoaded, server, limited.map((t) => t.id).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new UI build: never reload under the person's hands. It loads when the window is in the background, after
  // 15 seconds without input (a banner top right counts down; any input starts it again), or at once with ⇧U or a
  // click on the banner. Never while the person types. Drafts stay in local storage.
  const UPDATE_IDLE_MS = 15_000;
  const [updateReady, setUpdateReady] = useState(false);
  const updateReadyRef = useRef(false);
  updateReadyRef.current = updateReady;
  // ⇧P Places: a person who cannot add places sees it only when there is another place to pick.
  // Places are a Developer thing (features.ts); off, tasks run where Taskdesk puts them.
  const placesShown = devOn && (amAdmin() || otherPlaces !== 0);
  const caps: Caps = { ...srvCaps, multiplayer: mp, server, electron: inElectron, updater: updateReady || !!macUpdater() || srvUpdater };
  const [updateIn, setUpdateIn] = useState(UPDATE_IDLE_MS / 1000);
  // The desktop app downloaded its own new version in the background (Windows, the Mac app, the Linux AppImage): it is
  // applied when the app restarts. A quiet banner says so until the person restarts (⇧U) or closes it for this version
  // (#1180); Settings › Updates and system › Version keeps showing it.
  const [appUpdate, setAppUpdate] = useState<AppUpdate | null>(null);
  const [appUpdateClosed, setAppUpdateClosed] = useState<string | null>(() => sessionStorage.getItem(APP_UPDATE_CLOSED_KEY));
  // The banner of the release before Tailscale goes (TAS-298, serverinfo.ts tailscaleNotice): closed for this session.
  // Remove with the Tailscale code.
  const [tsNoticeClosed, setTsNoticeClosed] = useState(() => sessionStorage.getItem("td-ts-notice-closed") === "1");
  useEffect(() => {
    const d = desktopUpdater();
    if (!d?.onAppUpdate) return;
    void d.appUpdate?.().then((u) => setAppUpdate(u ?? null)).catch(() => {});
    return d.onAppUpdate((u) => {
      setAppUpdate(u ?? null);
      void reportDesktopRef.current?.();
    });
  }, []);
  const closeAppUpdate = useCallback(() => {
    const v = appUpdate?.version ?? "";
    sessionStorage.setItem(APP_UPDATE_CLOSED_KEY, v);
    setAppUpdateClosed(v);
  }, [appUpdate]);
  const lastInput = useRef(Date.now());
  useEffect(() => {
    let first: string | null = null;
    let ready = false;
    let tick: ReturnType<typeof setInterval> | null = null;
    const quiet = () => !isTyping() && !composingRef.current;
    const tryReload = () => {
      if (!ready || !quiet()) return;
      if (document.hidden || !document.hasFocus() || Date.now() - lastInput.current > UPDATE_IDLE_MS) location.reload();
    };
    const check = () =>
      api
        .build()
        .then(({ build }) => {
          if (first === null) first = build;
          else if (build !== first && !ready) {
            ready = true;
            setUpdateReady(true);
            // From now on every second: the countdown in the banner, and the reload when it reaches 0.
            tick = setInterval(() => {
              setUpdateIn(Math.max(0, Math.ceil((UPDATE_IDLE_MS - (Date.now() - lastInput.current)) / 1000)));
              tryReload();
            }, 1000);
          }
          tryReload();
        })
        .catch(() => {});
    const touch = () => (lastInput.current = Date.now());
    const away = () => setTimeout(tryReload, 500);
    check();
    const t = setInterval(check, 15_000);
    for (const ev of ["keydown", "pointerdown", "pointermove", "wheel"]) window.addEventListener(ev, touch, { passive: true });
    document.addEventListener("visibilitychange", away);
    window.addEventListener("blur", away);
    return () => {
      clearInterval(t);
      if (tick) clearInterval(tick);
      for (const ev of ["keydown", "pointerdown", "pointermove", "wheel"]) window.removeEventListener(ev, touch);
      document.removeEventListener("visibilitychange", away);
      window.removeEventListener("blur", away);
    };
  }, []);

  // A teammate's reply or answer on my task (multiplayer): a toast, or a system notification while in the background.
  const tasksRef = useRef<Task[]>([]);
  tasksRef.current = serverTasks;
  // Live updates from the service.
  useEffect(() => {
    let ws: WebSocket;
    let closed = false;
    // Reconnect with backoff (1 s, 2 s, 4 s … 15 s), at once when the network comes back, the window shows again
    // or the person clicks Retry. A socket that went silent (the service sends `hb` every 20 s) is dead even when
    // the browser still calls it open (sleep, Wi-Fi switch, VPN down): drop it and connect again.
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let lastMsg = Date.now();
    let heartbeats = false;
    let since: number | null = null;
    const lost = () => {
      // View only until the service is back (api.ts setViewOnly): nothing is changed or sent meanwhile.
      setViewOnly(true);
      document.body.classList.add("view-only");
      setConnected(false);
      if (closed) return;
      since ??= Date.now();
      const wait = Math.round(Math.min(15_000, 1000 * 2 ** attempt) * (0.8 + 0.4 * Math.random()));
      attempt += 1;
      setReconnect({ since, nextAt: Date.now() + wait, attempt });
      if (retry) clearTimeout(retry);
      retry = setTimeout(connect, wait);
    };
    const drop = () => {
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {}
      lost();
    };
    const now = () => {
      if (closed || ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) return;
      attempt = 0;
      connect();
    };
    retryNowRef.current = () => {
      if (ws.readyState === WebSocket.CONNECTING) {
        ws.onclose = null;
        ws.close();
      }
      setReconnect((r) => (r ? { ...r, nextAt: null } : r));
      now();
    };
    // The whole task list again (web/tasksync.ts): after every (re)connect, every minute and when the window shows
    // again. A load that fails tries again until it works; only then does a message lost on the way stop mattering.
    let loadTry = 0;
    let loadRetry: ReturnType<typeof setTimeout> | null = null;
    let loading = false;
    const loadTasks = () => {
      if (closed || loading) return;
      if (loadRetry) clearTimeout(loadRetry);
      loadRetry = null;
      loading = true;
      const askedAt = Date.now();
      api
        .tasks()
        .then((t) => {
          loadTry = 0;
          setTasks((live) => mergeLoaded(live, t, askedAt, false));
          setLoaded(true);
        })
        .catch(() => {
          if (closed || ws.readyState !== WebSocket.OPEN) return; // the next connect loads again
          loadRetry = setTimeout(loadTasks, loadRetryMs(loadTry++));
        })
        .finally(() => {
          loading = false;
        });
    };
    const connect = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      ws = new WebSocket(wsUrl("/ws?batch=1"));
      ws.onopen = () => {
        // Reached the service once: the desktop app stops waiting to show its start page (electron/connect.cjs afterLoad).
        document.documentElement.dataset.live = "1";
        attempt = 0;
        since = null;
        lastMsg = Date.now();
        setReconnect(null);
        setViewOnly(false);
        document.body.classList.remove("view-only");
        // Changes made while the connection was down (a restart) sent no live message: read the Inbox again.
        window.dispatchEvent(new Event(INBOX_EVENT));
        // The same for everything read once at start (settings, feature switches, keys): a start or reload while the
        // service restarted (a deploy) left them at their defaults until the app restarted.
        window.dispatchEvent(new Event(SETTINGS_EVENT));
        setConnected(true);
        window.dispatchEvent(new Event("taskdesk:connected"));
        api.system().then(setSys).catch(() => {});
        loadTasks();
        // Events may have come while offline: load the chats again, but keep showing the old ones meanwhile.
        // Also the open chat and chats whose load failed, which have no events yet (#1322). The open chat only while the
        // task list has it: the first connect comes before the list, whose arrival then loads it (chatload.ts).
        const open = openChatToLoad(selectedRef.current, (id) => tasksRef.current.some((t) => t.id === id), pendingTasksRef.current);
        // A loaded chat asks only for what changed since its version (syncChat).
        for (const id of reloadOnReconnect(loadedChats(), open, Object.keys(evErrorsRef.current), pendingTasksRef.current)) {
          if (hasChat(id) && !evErrorsRef.current[id]) syncChatRef.current(id);
          else loadEvents(id, id === selectedRef.current, true, partialRef.current.has(id));
        }
      };
      ws.onclose = lost;
      ws.onmessage = (e) => {
        lastMsg = Date.now();
        // `?batch=1` (server/index.ts): the messages of a few dozen ms come as one array, handled in order in one go.
        const data = JSON.parse(e.data);
        for (const msg of Array.isArray(data) ? data : [data]) onMessage(msg);
      };
      // A live message as the service sends it (JSON.parse gave `any` here before, too).
      const onMessage = (msg: any) => {
        if (msg.type === "hb") {
          heartbeats = true;
          return;
        }
        if (msg.type === "task") {
          setTasks((list) => {
            const i = list.findIndex((t) => t.id === msg.task.id);
            if (i === -1) return [msg.task, ...list];
            const next = list.slice();
            // A live message leaves the slash commands out while they did not change (server/index.ts liveTask).
            next[i] = "commands" in msg.task ? msg.task : { ...msg.task, commands: list[i].commands };
            return next;
          });
        } else if (msg.type === "task-deleted") {
          setTasks((list) => list.filter((t) => t.id !== msg.id));
        } else if (msg.type === "event") {
          const owner = tasksRef.current.find((t) => t.id === msg.taskId);
          const note = teammateNote(msg.event, owner, owner?.pending === "ask");
          if (note) {
            if (!notifyTeammate(note, msg.taskId)) flashRef.current(note);
          }
          // Into the loaded chat (rewound or cancelled: out of it, and out of the number keys). Only what shows that chat
          // draws again (web/eventstore.ts).
          liveEvent(msg.taskId, msg.event);
          // The chat's version moves with its live events (server/store.ts eventsVersion), for the next reconnect's delta.
          if (typeof msg.rev === "string" && hasChat(msg.taskId) && newerVersion(msg.rev, versionsRef.current.get(msg.taskId))) versionsRef.current.set(msg.taskId, msg.rev);
        } else if (msg.type === "secrets") {
          // My secrets changed (server/routes/secrets.ts): the shared needs-you count.
          loadNeedsRef.current();
        } else if (msg.type === "logins") {
          // My logins changed (server/logins.ts): the sidebar warning, and a notice when something newly broke.
          setBrokenLogins(Number(msg.broken) || 0);
          if (msg.notice) flashRef.current(serverText(`Login needs you: ${msg.notice} · ⇧M`));
        } else if (msg.type === "inbox") {
          // The Inbox changed (server/inbox.ts): the page and the sidebar's count read it again.
          window.dispatchEvent(new Event(INBOX_EVENT));
        } else if (msg.type === "clipboard") {
          // An agent's clipboard_set (server/clipboard.ts): ClipToast writes it (desktop app) or offers Copy (browser).
          window.dispatchEvent(new CustomEvent(CLIP_EVENT, { detail: msg }));
        } else if (msg.type === "settings") {
          // My settings changed (server/settings.ts): read them again, so a change made elsewhere applies at once.
          window.dispatchEvent(new Event(SETTINGS_EVENT));
        } else if (msg.type === "todos") {
          // My to-do list changed (server/todos.ts).
          window.dispatchEvent(new Event(TODOS_EVENT));
        } else if (msg.type === "todo-due") {
          // A to-do reminder is due (server/todos.ts); the phones get a push.
          flashRef.current(`${serverText(msg.title)}: ${msg.body}`);
          window.dispatchEvent(new Event(TODOS_EVENT));
        } else if (msg.type === "me") {
          // A name changed (the welcome tour, Settings › Updates and system, the move from the computer): the corner follows at once.
          window.dispatchEvent(new Event(ME_EVENT));
        } else if (msg.type === "setup-items") {
          // The setup checklist changed: a mark, a skip, or the setup agent ticked an item (routes/setup.ts).
          window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
        } else if (msg.type === "import-computer-open") {
          // The setup agent opens the import list for the person (routes/computerimport.ts, POST /api/import-computer/open).
          setSettings("import");
        } else if (msg.type === "site-logins") {
          // A website-login request opened or was decided, or the Mac's logins key changed (routes/sitelogins.ts).
          window.dispatchEvent(new Event(SITE_LOGINS_EVENT));
        } else if (msg.type === "mac") {
          // My Mac connected, left, asks to be paired, or the allow list changed (server/macchannel.ts).
          window.dispatchEvent(new Event(MAC_EVENT));
        } else if (msg.type === "create-server") {
          // The setup agent opens "Create my server" (routes/setup.ts): only the desktop app has that page.
          const open = (window as Window & { taskdeskApp?: ServerApp }).taskdeskApp?.openCreateServer;
          if (open) void open(msg.preset ?? {}).catch(() => {});
          else if (inElectron) flashRef.current(tr("Create my server needs a newer desktop app: update it (⇧U)"));
        } else if (msg.type === "chromebridge") {
          // My Chrome extension connected, disconnected, or tab claims changed (server/chromebridge.ts).
          window.dispatchEvent(new Event(CHROME_BRIDGE_EVENT));
        } else if (msg.type === "system") {
          setSys(msg.system);
        } else if (msg.type === "delta") {
          appendStream(msg.taskId, msg.text);
        } else if (msg.type === "delta-clear") {
          clearStream(msg.taskId);
        } else if (msg.type === "ui") {
          // The agent drives the window like the person (server tool "ui"), but only the agent of the open task:
          // another task's agent never takes the person to its task (that felt like a jump to a random task).
          // `from`: the task whose agent asked (server/tools.ts `ui`).
          const from = String(msg.from ?? "");
          // A widget page (server/tools.ts `widget`) opens through the task's page list in the local browser instead (`pageToOpen`): beside
          // the chat as soon as the task's new list arrives, or when the person comes to the task, never with a note
          // (widgets come often and unasked, unlike the agent's open_artifact).
          if (msg.widget) return;
          const isOpenLocalBrowser = msg.action === "open_local_browser" || msg.action === "open_artifact";
          const isCloseLocalBrowser = msg.action === "close_local_browser" || msg.action === "close_artifact";
          if (from && from !== selectedRef.current) {
            if (isOpenLocalBrowser && msg.taskId && settingsSection(String(msg.url ?? ""))) {
              // Taskdesk's own Settings waits in its task and opens beside the chat when the person comes to it.
              const id = String(msg.taskId);
              setSettingsAsks((m) => ({ ...m, [id]: { label: msg.label ?? "", url: String(msg.url) } }));
            } else if (isOpenLocalBrowser && msg.taskId && msg.url) {
              const safe = safeHref(msg.url);
              if (safe) setPreviewFor(msg.taskId, { label: msg.label ?? "", url: safe, rev: typeof msg.rev === "number" ? msg.rev : undefined }, instanceOf(msg.taskId, "local-browser"));
            } else if (isCloseLocalBrowser && msg.taskId) setPreviewFor(msg.taskId, null);
            if (["select_task", "open_local_browser", "open_artifact", "open_browser"].includes(msg.action)) {
              const title = tasksRef.current.find((t) => t.id === from)?.title;
              flashRef.current(title ? tr("“{title}” wants to show you something: open it to see it", { title }) : tr("Another chat wants to show you something: open it to see it"));
            }
            return;
          }
          if (msg.action === "command" && msg.id) {
            // Only view commands (web/stayput.ts AGENT_COMMANDS); settings, approvals and commands that leave the open
            // task stay the person's own: the window would run them with the person's rights.
            if (agentCommandAllowed(String(msg.id), selectedRef.current))
              window.dispatchEvent(new CustomEvent("taskdesk:cmd", { detail: String(msg.id) }));
          }
          else if (msg.action === "select_task" && msg.taskId) {
            // Pointing to another task never takes the person away from this one: the asking task would leave the
            // screen while its agent still works (it sits under Working) and look gone. A note with Open it instead.
            const target = String(msg.taskId);
            const other = tasksRef.current.find((t) => t.id === target);
            if (!other || agentTarget(target, selectedRef.current)) setSelected(target);
            else flashRef.current(tr("This chat points you to “{title}”", { title: other.title }), { open: target });
          }
          else if (isOpenLocalBrowser && typeof msg.url === "string" && msg.url.startsWith("#/settings")) {
            // Taskdesk's own Settings (`#/settings/<section>`): beside the chat, so the person reads the task while
            // they change it. Only for the open task (checked above). Kept as shown, so the chip and V open it again.
            const section = settingsSection(msg.url);
            if (section) {
              setSettingsBesideRef.current(true);
              setSettingsRef.current(section as SettingsId);
              if (msg.taskId) {
                const id = String(msg.taskId);
                setSettingsAsks((m) => ({ ...m, [id]: { label: msg.label ?? "", url: String(msg.url), closed: true } }));
              }
            }
          }
          else if (isOpenLocalBrowser && msg.taskId && msg.url) {
            // The local browser's tab opens or gets the focus (other tabs, the docked browser too, stay open behind it).
            // A page for another task waits there: the open task stays open (web/stayput.ts).
            const safe = safeHref(msg.url);
            if (!safe) return;
            setPreviewFor(msg.taskId, { label: msg.label ?? "", url: safe, rev: typeof msg.rev === "number" ? msg.rev : undefined }, instanceOf(msg.taskId, "local-browser"));
            const show = agentTarget(String(msg.taskId), selectedRef.current);
            if (show) {
              setSelected(show);
            } else flashRef.current(tr("A page waits in the local browser of “{title}”", { title: tasksRef.current.find((t) => t.id === msg.taskId)?.title ?? tr("another chat") }), { open: String(msg.taskId) });
          } else if (isCloseLocalBrowser && msg.taskId) setPreviewFor(msg.taskId, null);
          else if (msg.action === "open_browser") {
            // The agent shows the server browser for its task (docked on a wide screen), on its address; never by
            // taking the person to another task.
            const show = msg.taskId ? agentTarget(String(msg.taskId), selectedRef.current) : selectedRef.current;
            if (msg.taskId && !show) {
              flashRef.current(tr("“{title}” wants to show you the browser", { title: tasksRef.current.find((t) => t.id === msg.taskId)?.title ?? tr("Another chat") }), { open: String(msg.taskId) });
              return;
            }
            if (show) setSelected(show);
            setBrowserOpen({ url: typeof msg.url === "string" && msg.url ? msg.url : undefined });
          } else if (msg.action === "close_browser") setBrowserOpen(null);
          else if (msg.action === "set_view" && msg.view) switchTabRef.current(msg.view);
          else if (msg.action === "panel") uiPanelRef.current(msg.show !== false);
        }
      };
    };
    connect();
    const watchdog = setInterval(() => {
      if (heartbeats && ws.readyState === WebSocket.OPEN && Date.now() - lastMsg > 50_000) drop();
    }, 5000);
    const resync = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN && document.visibilityState === "visible") loadTasks();
    }, RESYNC_MS);
    const online = () => now();
    const offline = () => ws.readyState === WebSocket.OPEN && heartbeats && Date.now() - lastMsg > 25_000 && drop();
    // Back in front (the desktop app after hours in the background, a laptop that woke up): connect, or load again.
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      if (ws.readyState === WebSocket.OPEN) loadTasks();
      else now();
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visible);
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (loadRetry) clearTimeout(loadRetry);
      clearInterval(watchdog);
      clearInterval(resync);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visible);
      ws.onclose = null;
      ws.close();
    };
  }, []);

  // What the service found in the archive for the search box's text (below).
  const [archiveFound, setArchiveFound] = useState<ArchiveFound>({ q: "", ids: new Set() });
  const byTab = useMemo(() => {
    const searching = terms(query).length > 0;
    const pr = prQuery(query.trim().toLowerCase()); // "#123", "repo#123", a PR link (web/prs.ts)
    const match = (t: Task) =>
      !searching ||
      foundInArchive(t, query, archiveFound) ||
      taskMatches(t, query) ||
      (!!pr && hasPr(t.prs, pr));
    // Newest in its list on top; a task keeps its place while it stays in a list (viewAt, server store.ts).
    const sort = (a: Task, b: Task) => (b.viewAt ?? b.updatedAt) - (a.viewAt ?? a.updatedAt);
    const out: Record<View, Task[]> = {
      input: [],
      working: [],
      workflows: [],
      reminders: [],
      archived: [],
    };
    for (const t of filterTasks(tasks, who)) {
      if (!match(t)) continue;
      const v = viewFor(t, mp ? myId() : null, now);
      // A Bot lives in the Bots section; between its wake-ups it leaves Workflows. Whenever it needs the person (a card,
      // a result, a problem) it shows in Needs you like every task (web/Bots.tsx).
      // A Bot handed over to me stays listed: it waits on top until I take it over (web/takeover.ts).
      if (!searching && botAway(t, v, !!getCaps().bots) && !offeredToMe(t, myId())) continue;
      // The nightly care task has no row in Needs you or Working while it has nothing for the person (Scheduled keeps it).
      if (!searching && quietAway(t, v)) continue;
      out[v].push(t);
    }
    for (const v of Object.keys(out) as View[]) out[v].sort(sort);
    out.archived.sort((a, b) => archivedTime(b) - archivedTime(a));
    out.reminders.sort((a, b) => (a.remindAt ?? 0) - (b.remindAt ?? 0));
    out.workflows.sort((a, b) => (nextRun(a) ?? 0) - (nextRun(b) ?? 0));
    // Priority tasks (web/priority.ts) are pinned at the top of every list.
    out.input = rankFirst(out.input); // smart order (server/rank.ts), quiet
    for (const v of Object.keys(out) as View[]) out[v] = priorityFirst(out[v], now);
    return out;
  }, [tasks, query, archiveFound, now, who, mp]); // eslint-disable-line react-hooks/exhaustive-deps
  // An open Inbox conversation shows its own session's chat on the right (its research, reasoning and your questions).
  const [inboxHidden, setInboxHidden] = useState<string[]>(() => {
    try {
      const v = JSON.parse(store.get("inbox-hidden") ?? "[]");
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  const hideInbox = (id: string) =>
    setInboxHidden((h) => {
      const n = [...h.filter((x) => x !== id), id].slice(-500);
      store.set("inbox-hidden", JSON.stringify(n));
      return n;
    });
  const inboxSessionId = inboxThread ? inbox?.threads.find((t) => t.id === inboxThread)?.task : undefined;
  const inboxSession = inboxSessionId ? allById.get(inboxSessionId) ?? null : null;
  // An open conversation never borrows the last selected task: without a session of its own it shows InboxNoSession.
  const taskOpen = inboxThread ? inboxSession : (selected ? allById.get(selected) ?? null : null);
  // On a wide screen a side chat never takes the main chat's place (sidechats.ts sideRedirect): a side chat opened
  // there (an old link, a notification, J/K, the palette) shows its main task, with the side chat in the side panel's
  // Side chat tab (the effect further down moves the selection). On a phone it stays a chat of its own with tabs on top.
  const sideMove = !phone && !inboxThread ? sideRedirect(taskOpen, tasksAll) : null;
  const task = sideMove ? sideMove.main : taskOpen;
  // On wide screens the Bot Bento sidebar is always open by default; on narrow/phone screens it stays closed until tapped.
  const wideDetails = useMedia("(min-width: 981px)");
  const botId = task?.bot && !task.channel ? task.id : null;
  const [botPanel, setBotPanel] = useState<{ id: string; open: boolean } | null>(null);
  const [botInitialView, setBotInitialView] = useState<{ view: BentoViewKind; param?: string; nonce: number } | null>(null);
  useEffect(() => setBotPanel(null), [botId]);
  const panel = botId ? (botPanel?.id === botId ? botPanel.open : wideDetails) : taskPanel;
  const setPanel = useCallback((show: boolean) => {
    if (botId) setBotPanel({ id: botId, open: show });
    else setTaskPanel(show);
  }, [botId]);
  // The open task's handlers act on it unless they get another one (the side chat in the side panel).
  const selTask = task;
  // An Inbox thread's session shows beside the thread: its chat is one of the chats App draws for (watchChats).
  const shownId = task?.id ?? null;
  useEffect(() => setShownChat(shownId !== selected ? shownId : null), [shownId, selected]);
  // Side chats (web/sidechats.ts): the open chat's main task has the sidebar row; its tabs are the main chat and these.
  // A session started from an Inbox message is always shown with its message: the thread on the left, the session on
  // the right, however it was opened (the Inbox, a list row, J/K, Next, a push).
  // "Hide Inbox" turns such a session into a normal one in the task list (this device); opened from the Inbox it still shows the message.
  const taskThread = inboxThread ?? (task?.channel === "inbox" && !inboxHidden.includes(task.id) ? inbox?.threads.find((t) => t.task === task.id)?.id ?? null : null);
  const mainTask = task ? mainOf(task, tasksAll) : null;
  const sideTabs = useMemo(() => (mainTask && !mainTask.channel ? sideChatsOf(mainTask, tasksAll) : []), [mainTask, tasksAll]);
  // The side panel's Side chat tab (wide screens): which side chat it shows, per main task (kept on this device).
  const [sidePicks, setSidePicks] = useState<Record<string, string>>(() => readSidePicks(store.get("sidePicks")));
  useEffect(() => store.set("sidePicks", JSON.stringify(sidePicks)), [sidePicks]);
  const pickSide = useCallback((mainId: string, sideId: string) => setSidePicks((m) => (m[mainId] === sideId ? m : { ...m, [mainId]: sideId })), []);
  const sideChat = !phone && mainTask && mainTask.id === task?.id ? shownSide(sideTabs, sidePicks[mainTask.id]) : null;
  const sideChatRef = useRef(sideChat);
  sideChatRef.current = sideChat;
  // The side chat's own reply box (not the main chat's `composerRef`/`composing`).
  const sideComposerRef = useRef<HTMLTextAreaElement>(null);
  const [sideComposing, setSideComposing] = useState(false);
  const sideComposingRef = useRef(sideComposing);
  sideComposingRef.current = sideComposing;
  const openSideComposer = useCallback(() => {
    giveSideInput();
    setSideComposing(true);
    setTimeout(() => sideComposerRef.current?.focus(), 0);
  }, []);
  const closeSideComposer = useCallback(() => setSideComposing(false), []);
  // The embedded chat's root (chatowner.ts: the app's chat keys go to it while the person works in it).
  const sideRootRef = useCallback((el: HTMLDivElement | null) => setSideRoot(el), []);
  const sideMoveId = sideMove?.side.id;
  useEffect(() => {
    if (!sideMove) return;
    pickSide(sideMove.main.id, sideMove.side.id);
    changePanel(sideMove.main.id, (s) => openTab(s, "chat"));
    setSide(false);
    setSelected(sideMove.main.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sideMoveId]);
  // The side chat in the side panel in full (its slash commands), like the open task (below).
  const sideChatId = sideChat?.id ?? null;
  useEffect(() => setSidePanelChat(sideChatId), [sideChatId]);
  const sideFull = useRef(new Set<string>());
  useEffect(() => {
    if (!sideChatId || sideFull.current.has(sideChatId) || pendingTasks.has(sideChatId)) return;
    sideFull.current.add(sideChatId);
    api
      .task(sideChatId)
      .then((t) => setTasks((live) => mergeSome(live, [t])))
      .catch(() => {});
  }, [sideChatId, pendingTasks]);
  const rowSel = mainTask?.id ?? selected;
  // The archive comes in pages (server/tasklist.ts): the first when the Archive list opens, the next ones as the person
  // scrolls to its end (`ArchiveMore`), and a search there asks the server, which knows the whole archive.
  // `archiveNext`: undefined until the first page, then the cursor of the next one (null at the end).
  const [archiveNext, setArchiveNext] = useState<string | null | undefined>(undefined);
  // Refresh the tile independently of paging. Only a change to the archive membership needs another count.
  const archiveMembership = useMemo(() => tasks
    .filter((t) => t.status === "archived")
    .map((t) => [t.id, t.owner, viewFor(t, mp ? myId() : null), !!t.bot].join(":"))
    .sort().join(","), [tasks, mp]);
  const [archiveCounts, setArchiveCounts] = useState<Awaited<ReturnType<typeof api.archiveCounts>> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    setArchiveCounts(null);
    api.archiveCounts().then((c) => live && setArchiveCounts(c), () => live && setArchiveCounts({}));
    return () => { live = false; };
  }, [loaded, archiveMembership]);
  const readingArchive = archiveCounts === null;
  const onlyMyArchive = mp && who === "mine";
  const archiveTotal = (onlyMyArchive ? archiveCounts?.mine : archiveCounts?.total) ?? null;
  const archivedChats = (onlyMyArchive ? archiveCounts?.myChats : archiveCounts?.chats) ?? null;
  const archiveBusy = useRef(false);
  const loadArchive = useCallback((before: string | null) => {
    if (archiveBusy.current) return;
    archiveBusy.current = true;
    api
      .archive(before)
      .then((page) => {
        setTasks((live) => mergeSome(live, page.tasks));
        setArchiveNext(page.next);
      })
      .catch(() => {})
      .finally(() => {
        archiveBusy.current = false;
      });
  }, []);
  // Folded sections at the bottom of the sidebar (draft): closed by default, kept per device.
  // Draft: a Scheduled row's delete waits for a second click (no dialog).
  const [delArmed, setDelArmed] = useState<string | null>(null);
  const [drawers, setDrawers] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("side-drawers") ?? "[]") as string[];
      return Array.isArray(saved) ? saved.slice(0, 1) : [];
    } catch {
      return [];
    }
  });
  const toggleDrawer = (id: string) =>
    setDrawers((d) => {
      const next = d.includes(id) ? [] : [id];
      localStorage.setItem("side-drawers", JSON.stringify(next));
      return next;
    });
  // Show the bottom drawer intersection shadow only when the list above actually overflows/clips below the fold.
  const sideListRef = useRef<HTMLDivElement>(null);
  const [listCutBottom, setListCutBottom] = useState(false);
  const checkListCut = useCallback(() => {
    const el = sideListRef.current;
    if (!el) return setListCutBottom(false);
    setListCutBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 2);
  }, []);
  useEffect(() => {
    const el = sideListRef.current;
    if (!el) return;
    checkListCut();
    const ro = new ResizeObserver(checkListCut);
    ro.observe(el);
    return () => ro.disconnect();
  }, [checkListCut, loaded, tasks.length, query, drawers, sideMode, phone, phoneTab, tab, shutBotProjects]);
  useEffect(() => {
    if (loaded && (tab === "archived" || !phone) && archiveNext === undefined) loadArchive(null);
  }, [loaded, tab, phone, archiveNext, loadArchive]);
  useEffect(() => {
    const q = query.trim();
    if (!loaded || (tab !== "archived" && phone) || !q) return;
    // Also with the whole archive paged in: the pages hold prompts and briefs cut.
    return askArchive(
      () => api.archive(null, q),
      (page) => {
        setTasks((live) => mergeSome(live, page.tasks));
        setArchiveFound({ q, ids: new Set(page.tasks.map((t) => t.id)) });
      },
    );
  }, [loaded, tab, phone, query]);
  // The open task in full (the list leaves out its session details: slash commands, connectors, subagents), and a
  // task the list does not have (a link to an archived one) loaded on its own. Once per task and page load.
  // Wait while a newly started task is still being created on the server (no 404 before POST /api/tasks finishes).
  const fullLoaded = useRef(new Set<string>());
  useEffect(() => {
    if (!loaded || !selected || inboxThread || fullLoaded.current.has(selected) || pendingTasks.has(selected)) return;
    const have = tasksAll.find((t) => t.id === selected);
    if (have && "commands" in have) return;
    fullLoaded.current.add(selected);
    api
      .task(selected)
      .then((t) => setTasks((live) => mergeSome(live, [t])))
      .catch(() => {});
  }, [loaded, selected, inboxThread, tasksAll, pendingTasks]);
  // A task opens on the chat that was open in it last (like Conductor's tabs).
  const lastChat = useRef<Record<string, string>>({});
  if (task && mainTask) lastChat.current[mainTask.id] = task.id;
  const chatOf = useCallback(
    (id: string) => {
      const c = lastChat.current[id];
      return c && tasksAll.some((t) => t.id === c && t.sideOf === id && t.status !== "archived") ? c : id;
    },
    [tasksAll],
  );
  // Bots (web/Bots.tsx): their stats from GET /api/bots, Hire (⇧N) and a Bot's settings (⇧G).
  const botsBoard = false;
  const setBotsBoard = useCallback((_v: boolean) => {
    if (routeRef.current.page === "bots") go({ page: "home" }, true);
  }, [go]);
  useEffect(() => {
    if (route.page === "bots") {
      setSideMode("bots");
      if (phone) {
        setPhoneTab("bots");
        setPhoneChat(false);
      }
      go({ page: "home" }, true);
    }
  }, [route.page, phone, go]);
  const hire = route.page === "hire" ? { start: TEMPLATES.find((t) => t.id === route.template) } : null;
  const setHire = useCallback((h: { start?: BotTemplate } | null) => (h ? go({ page: "hire", ...(h.start ? { template: h.start.id } : {}) }) : closePage("hire")), [go, closePage]);
  const botEdit = route.page === "bot" ? route.id : null;
  const setBotEdit = useCallback((id: string | null) => (id ? go({ page: "bot", id }) : closePage("bot")), [go, closePage]);
  const botsShown = srvCaps.bots;
  // Read again when a Bot's state, face or name changes (not on every update of a working turn), a few seconds later; the WhatsApp
  // chat counts too (a person with only the Personal Assistant).
  const botKey = !botsShown ? "" : tasksAll.filter((t) => t.bot || t.channel).map((t) => `${t.id}:${t.status}:${t.pending ?? ""}:${t.asking ? 1 : 0}:${t.busy ? 1 : 0}:${t.bot?.metric?.at ?? 0}:${t.bot?.face ?? ""}:${t.bot?.name ?? ""}`).join(",");
  // A Bot unarchived, archived or hired is read at once: until then All Bots would miss it (#1365).
  const [botsRead, setBotsRead] = useState<string | null>(null);
  const statsOf = (id: string) => bots.find((b) => b.id === id) ?? (!botKey || botsRead === botKey ? null : undefined);
  const botsLag = useRef(false);
  botsLag.current = botsBehind(tasksAll, bots, mp ? myBot : undefined);
  useEffect(() => {
    if (!botKey) return setBots([]);
    let live = true;
    const load = () => api.bots().then(
      (b) => { if (live) { setBots(b); setBotsRead(botKey); } },
      () => { if (live) setBotsRead(botKey); },
    );
    const soon = window.setTimeout(load, botsLag.current ? 0 : 1500);
    const iv = window.setInterval(load, 60_000);
    return () => {
      live = false;
      window.clearTimeout(soon);
      window.clearInterval(iv);
    };
  }, [botKey]);
  useEffect(() => {
    if (creating) setBotsBoard(false);
    if (creating) leaveListPage(true);
  }, [creating, selected]);
  const myBots = mp ? bots.filter((b) => b.channel || myBot(tasks.find((t) => t.id === b.id) ?? b)) : bots;
  const isEndedBot = (t: Task) => !!t.bot && t.status === "archived" && !t.workflow?.jobs.length;
  const botPool = mp && who === "mine" ? myBots : bots;
  const activeBotTasks = useMemo(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const fromStats = botPool.map((b) => byId.get(b.id)).filter((x): x is Task => !!x && !x.channel);
    const seen = new Set(fromStats.map((t) => t.id));
    // A Bot the live list does not have yet (just hired or unarchived); an archived one there is an ended Bot (archivedBots).
    const extra = filterTasks(tasks, who).filter((t) => !!t.bot && !t.channel && t.status !== "archived" && !seen.has(t.id));
    return [...fromStats, ...extra];
  }, [botPool, tasks, who]);
  // Taskdesk's fixed Bots (the Personal Assistant, the Inbox manager): their chats are not in the lists (`tasks`), so the
  // Bots view takes them from all tasks, with the name and face All Bots shows; they lead the Personal project.
  const fixedBotTasks = useMemo(() => {
    return bots
      .filter((b) => b.channel)
      .sort((a, b) => (a.channel === "whatsapp" ? -1 : 0) - (b.channel === "whatsapp" ? -1 : 0))
      .flatMap((b) => {
        const t = allById.get(b.id);
        return t && t.status !== "archived" ? [{ ...t, bot: { ...b.bot, company: PERSONAL_PROJECT, unit: "" } }] : [];
      });
  }, [bots, allById]);
  // Ended Bots: the same rule and the same people as All Bots' "Ended Bots" (web/botlist.ts), so both list the same.
  const archivedBotTasks = useMemo(
    () => archivedBots(tasks, botPool, mp && who === "mine" ? myBot : undefined),
    [tasks, botPool, mp, who],
  );
  const botsNeedCount = activeBotTasks.filter((t) => needsYou(t)).length;
  // Bots off for the person (Settings › Chats › Show Bots, or the server's flag): the lists are chats only.
  const botsMode = botsShown && (phone ? phoneTab === "bots" : sideMode === "bots");
  // The logo: the New task view (also closes any page).
  const goHome = () => {
    go({ page: "home" });
    setCreating(true);
  };
  const showBoard = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setSideMode("bots");
    if (phone) {
      setPhoneTab("bots");
      setPhoneChat(false);
    }
  };
  const [groupNames, setGroupNames] = useState<string[]>([]);
  useEffect(() => {
    if (!hire && !botEdit) return;
    api.issues().then((d) => setGroupNames(d.groups.map((g) => g.name)), () => {});
  }, [hire, botEdit]);
  /** ⇧J: the to-dos beside the task (again: hide). From a list page it goes back to the task with the to-dos beside it. */
  const showSide = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (LIST_PAGES.has(routeRef.current.page)) {
      leaveListPage();
      setSide(true);
      return;
    }
    setSide((cur) => !cur);
  }, [leaveListPage]);
  const showInbox = () => {
    if (!inboxOn) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    setCreating(false);
    setBotsBoard(false);
    if (routeRef.current.page !== "inbox" || routeRef.current.thread) go({ page: "inbox" });
  };
  const showTodos = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setCreating(false);
    if (routeRef.current.page !== "todos") go({ page: "todos" });
  };
  const openBot = (id: string, made?: Task) => {
    setCreating(false);
    setBotsBoard(false);
    leaveListPage();
    const t = tasks.find((x) => x.id === id) ?? made;
    if (t) setTab(viewFor(t, isMultiplayer() ? myId() : null, Date.now()));
    setSelected(id);
    setPhoneChat(true);
  };
  // The recording pill's name (Voice.tsx RecordingPill): back to the box the recording is for.
  const openRecordingBox = (box: string) => {
    if (box === "new") return setCreating(true);
    if (box === "hire") return setHire({});
    const t = tasks.find((x) => x.id === box);
    if (!t) return;
    setCreating(false);
    leaveListPage();
    setTab(viewFor(t, isMultiplayer() ? myId() : null, Date.now()));
    setSelected(t.id);
    setPhoneChat(true);
  };
  // Open the saved Bot as soon as creation returns. Its first turn proposes the setup in the chat.
  // Its files are listed under the first message; a voice message's transcript comes at its end (like a new task's).
  const buildBot = async (want: string, start: BotTemplate | undefined, extra: BuildExtra) => {
    const id = newTaskId();
    const voice = extra.rec ? (await api.voice(extra.rec.wav)).id : undefined;
    const jobText = want.trim() || (start ? tr(start.job) : "");
    const botName = extra.chosen.name?.trim() || (start ? tr(start.name) : "New Bot");
    const prompt = await extra.compose(jobText || tr("Set up as my Bot."));
    const t = await api.create({
      id,
      prompt,
      cwd: extra.cwd || "~",
      model: "auto",
      provider: "auto",
      ...(voice ? { voice } : {}),
      bot: {
        name: botName,
        ...(extra.chosen.face ? { face: extra.chosen.face } : {}),
        job: jobText || tr("Help me with recurring work."),
        level: extra.chosen.level ?? 3,
        ...(extra.chosen.budget !== undefined ? { budget: extra.chosen.budget } : {}),
        ...(extra.chosen.team ? { team: extra.chosen.team } : {}),
        ...(extra.chosen.manager ? { manager: extra.chosen.manager } : {}),
        ...(extra.chosen.notify ? { notify: extra.chosen.notify } : {}),
        ...(extra.chosen.company ? { company: extra.chosen.company } : {}),
        ...(extra.chosen.unit ? { unit: extra.chosen.unit } : {}),
      },
    });
    // Z: the new Bot's task stops and goes (like a new task's, startTask).
    record(tr("Hired a Bot"), async () => {
      await api.action(t.id, "stop").catch(() => {});
      await api.action(t.id, "delete");
    });
    setCreating(false);
    go({ page: "home" }, true);
    setSideMode("bots");
    // The new task is not in the list yet: put it in now, so its tab opens and the selection does not move on to
    // another task before the next list comes (#1185).
    setTasks((l) => (l.some((x) => x.id === t.id) ? l : [t, ...l]));
    openBot(t.id, t);
  };
  // The setup task shows the setup checklist in the details panel's column (SetupRail), whether or not details are on.
  const setupTaskOpen = !!task && !!setupList?.setupTask && task.id === setupList.setupTask;
  const appRows = appsToShow(setupList, !!(window as Window & { taskdeskApp?: unknown }).taskdeskApp);
  const setupShown = setupBoxShown({ open: showSetup(setupList) ? progress(setupList?.items ?? []).open : 0, apps: appRows.length, closed: appsClosed, onboardedAt, forced: setupForced });
  // The sidebar entry opens the setup chat itself (its checklist is on the right there); without one (or archived)
  // it starts it again. ⇧S and ⌘K do the same.
  const openSetupTask = () => {
    const show = (id: string) => {
      setCreating(false);
      setBotsBoard(false);
      leaveListPage();
      const p = tasks.find((x) => x.id === id);
      if (p) setTab(viewFor(p, isMultiplayer() ? myId() : null, Date.now()));
      else setTab("working");
      setSelected(id);
      setPhoneChat(true);
    };
    const have = setupList?.setupTask ? tasks.find((x) => x.id === setupList.setupTask) : undefined;
    if (have && have.status !== "archived") return show(have.id);
    api
      .setupAgent()
      .then((t) => {
        window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
        show(t.id);
      })
      .catch((e: Error) => {
        // The entry counted an item the server no longer finds open (a check that answered since): load the list
        // again, so the entry goes away, instead of an error.
        window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
        flash(/Nothing open/.test(e.message) ? tr("Setup is complete: nothing open on the checklist.") : tr("Could not start the setup chat: {error}", { error: e.message }));
      });
  };
  // The apps box's Install (and ⌘K): a setup chat for the Mac app alone; its agent installs and opens the app.
  const installMacApp = () => {
    api
      .setupAgent(["desktop"])
      .then((t) => {
        window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
        setTab(viewFor(t, isMultiplayer() ? myId() : null, Date.now()));
        setSelected(t.id);
        setPhoneChat(true);
      })
      .catch((e: Error) => flash(tr("Could not start the setup chat: {error}", { error: e.message })));
  };
  useEffect(() => {
    if (navMoving.current) {
      navMoving.current = false;
      return;
    }
    setNav((n) => navVisit(n, { task: selected, page: routeHash(route) }));
  }, [selected, route]);
  const navGo = useCallback(
    (dir: -1 | 1) => {
      const r = navStep(nav, dir, (p) => !p.task || tasks.some((t) => t.id === p.task));
      if (!r) return;
      setNav(r.stack);
      const here = { task: selected, page: routeHash(route) };
      if (here.task === r.place.task && here.page === r.place.page) return;
      navMoving.current = true;
      if (r.place.task !== selected) setSelected(r.place.task);
      if (r.place.page !== here.page) go(parseRoute(r.place.page));
    },
    [nav, tasks, selected, route, go],
  );
  tourRef.current = tour;
  useEffect(() => {
    setLeftId((id) => (id && id !== selected ? null : id));
  }, [selected]);
  // The open task stays open when its status changes (a reply, an agent finishing): it keeps its row in this tab
  // until the person moves on with J/K or a click. Only a deleted task gives up the selection.
  const lastIndex = useRef(0);
  // Where a task the person just decided on stood in the list (web/inbox.ts stepFromLeft): J/K go on from there.
  const leftAt = useRef(-1);
  // The Workflows page (wide screen): every task with a workflow, also while it runs or needs the person (no Bots).
  const flowTasks = useMemo(
    () => [...byTab.workflows, ...byTab.input, ...byTab.working, ...filterTasks(tasks, who).filter((t) => t.quiet && t.status !== "archived")].filter((t, i, all) => !!t.workflow?.jobs.length && !t.bot && all.indexOf(t) === i),
    [byTab, tasks, who], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // The sidebar groups its rows by the person's groups (Personal and the companies): a Bot by its company, any other
  // task by the group of its issue; a task without either ("" here) gets its own "No group" section at the end.
  const [issueGroups, setIssueGroups] = useState<{ names: string[]; byTask: Record<string, string> }>({ names: [], byTask: {} });
  useEffect(() => {
    const load = () =>
      api.issues().then(
        (d) => {
          const name = new Map(d.groups.map((g) => [g.id, g.name]));
          const byTask: Record<string, string> = {};
          for (const i of d.issues) if (i.agentTask && i.group && name.get(i.group)) byTask[i.agentTask] = name.get(i.group)!;
          setIssueGroups({ names: d.groups.map((g) => g.name), byTask });
          setMyTodoCount(openTodoCount(d.issues, d.me));
        },
        () => {},
      );
    load();
    const timer = setInterval(load, 60_000);
    window.addEventListener(TODOS_EVENT, load);
    return () => {
      clearInterval(timer);
      window.removeEventListener(TODOS_EVENT, load);
    };
  }, []);
  const groupOfTask = useCallback(
    (t: Task) => {
      // Projects and groups are one: a Bot's company, else the group of the task's issue.
      return t.bot?.company?.trim() || issueGroups.byTask[t.id] || "";
    },
    [issueGroups],
  );
  // Draft: on a wide screen the main list is always Active; Later, Scheduled, Bots and Archive are folded sections
  // at the bottom of the sidebar (`SideDrawers`).
  const listTab: View = phone ? tab : tab === "working" && workingTab ? "working" : "input";
  const list = useMemo(() => {
    // Pinned tasks (web/pins.ts, I) head every list but Archive, whatever list they are in.
    const tab = listTab;
    const rows = tab === "input" && !workingTab ? [...byTab.input, ...byTab.working] : byTab[tab];
    const every = [...byTab.input, ...byTab.working, ...byTab.workflows, ...byTab.reminders];
    // A handover offered to me waits on top of every list, above the pins (web/takeover.ts).
    const base = withOffers(withPins(rows, every, tab === "archived", pinWho()), every, tab === "archived", myId());
    // A search shows only its matches: the open task does not keep a row there.
    // A task the person just decided on (now in Working, Archive or Later) stays open in the chat, without a row here.
    // The WhatsApp chat opens from Bots only: it never gets a row.
    const row = mainTask && (tasks.find((t) => t.id === mainTask.id) ?? mainTask);
    if (!row || row.channel || query.trim() || base.some((t) => t.id === row.id) || row.id === leftId) return base;
    // Draft: a task that lives in a folded section (Later, Scheduled, Bots, Archive) keeps its row there only.
    if (!phone && (row.bot || ["reminders", "workflows", "archived"].includes(viewOf(row, Date.now())))) return base;
    const at = Math.min(lastIndex.current, base.length);
    return [...base.slice(0, at), row, ...base.slice(at)];
  }, [byTab, listTab, phone, workingTab, mainTask, tasks, query, leftId]);
  // How the sidebar sorts (the filter next to the views, web/SideSort.tsx): one list by default; the person's own setting.
  const [sidebarSort, setSidebarSort] = useState<Sidebar>(DEFAULT_SIDEBAR);
  const sidebarRef = useRef(sidebarSort);
  sidebarRef.current = sidebarSort;
  const newProjectTask = (project?: string) => {
    setNewTaskProject(project ?? null);
    setCreating(true);
  };
  const saveSidebarRef = useRef<(s: Sidebar) => void>(() => {});
  const saveSidebar = useCallback(
    (s: Sidebar) => {
      const was = sidebarRef.current;
      record(tr("Changed how the sidebar sorts"), () => saveSidebarRef.current(was));
      sidebarRef.current = s;
      setSidebarSort(s);
      api.saveSettings({ sidebar: s }).catch(() => flash(tr("Could not save how the sidebar sorts.")));
    },
    [flash],
  );
  // The sidebar's projects with the groups in them (web/sidesort.ts withGroupProjects).
  const projSide = useMemo(() => withGroupProjects(sidebarSort, issueGroups.names, tasks, groupOfTask), [sidebarSort, issueGroups.names, tasks, groupOfTask]);
  // Moves a chat into a project (null: no project); a group's project is saved as a project of its own first.
  const moveChat = (id: string, name: string | null) => {
    let side = sidebarRef.current;
    if (name && !side.projects.some((p) => p.name === name)) side = addFolder(side, name);
    saveSidebar(moveToFolder(side, id, name));
  };
  saveSidebarRef.current = saveSidebar;
  const [folderPick, setFolderPick] = useState<{ x: number; y: number; taskId: string } | null>(null);
  // Right-click menu of a session row (web/RowMenu.tsx).
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; taskId: string } | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  // Pinned tasks (web/pins.ts) head the list in a group of their own; the rest is sorted as the setting says.
  const sections = useMemo(() => {
    // Draft: a search on a wide screen looks in every section and shows one list with a heading per section.
    if (!phone && query.trim()) {
      const seen = new Set<string>();
      const take = (rows: Task[]) => rows.filter((t) => !seen.has(t.id) && (seen.add(t.id), true));
      const bots = take([...byTab.input, ...byTab.working, ...byTab.workflows, ...byTab.reminders].filter((t) => !!t.bot));
      const groups: [string, Task[]][] = [
        [tr("Needs you"), take(byTab.input)],
        ["Working", take(byTab.working)],
        [tr("Later"), take(byTab.reminders)],
        [tr("Scheduled"), take(byTab.workflows)],
        [tr("Bots"), bots],
        [tr("Archived"), take(byTab.archived)],
      ];
      return groups.flatMap(([head, rows]) => rows.map((t, i) => ({ t, head: i === 0 ? (head === "Working" ? WORKING_HEAD : head) : null })));
    }
    const tab = listTab;
    const offers = tab === "archived" ? [] : list.filter((t) => offeredToMe(t, myId()));
    const out = pinSections(offers.length ? list.filter((t) => !offeredToMe(t, myId())) : list, tab === "archived", pinWho(), (rest) => sectionize(rest, projSide, groupOfTask, issueGroups.names));
    if (offers.length) {
      if (out.length && out[0].head === null) out[0] = { ...out[0], head: REST_HEAD };
      out.unshift(...offers.map((t, i) => ({ t, head: i === 0 ? OFFER_HEAD : null })));
    }
    // One Active tab, one plain list: a "Working" head above the first task an agent works on, when Needs you has
    // tasks above it.
    if (tab !== "input" || workingTab || sidebarSort.sort !== "list") return out;
    const at = out.findIndex(({ t }) => !isPinned(t, pinWho()) && !offeredToMe(t, myId()) && viewOf(t, now) === "working");
    if (at > 0 && out.slice(0, at).some(({ t }) => !isPinned(t, pinWho()) && !offeredToMe(t, myId())) && (out[at].head === null || out[at].head === REST_HEAD)) out[at] = { ...out[at], head: WORKING_HEAD };
    return out;
  }, [list, listTab, workingTab, now, sidebarSort, projSide, groupOfTask, issueGroups, phone, query, byTab]);
  const folderSort = projSide.sort === "folders" && projSide.projects.length > 0;
  // The Bots view sorts on its own (this device): its projects (default) or one list of all Bots.
  const [botSort, setBotSortState] = useState<"folders" | "list">(() => (localStorage.getItem("bot-sort") === "list" ? "list" : "folders"));
  const setBotSort = (v: Sidebar["sort"]) => {
    const next = v === "list" ? "list" : "folders";
    setBotSortState(next);
    try {
      localStorage.setItem("bot-sort", next);
    } catch {
      // storage blocked: this window only
    }
  };
  // Folded projects in the sidebar: this device's own, kept across reloads (`folded-projects` in local storage).
  const [collapsedProjects, setCollapsedProjectsState] = useState<ReadonlySet<string>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem("folded-projects") ?? "[]") as unknown;
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  });
  const setCollapsedProjects = useCallback((f: (cur: ReadonlySet<string>) => ReadonlySet<string>) => setCollapsedProjectsState((cur) => {
    const next = f(cur);
    try {
      localStorage.setItem("folded-projects", JSON.stringify([...next]));
    } catch {
      // storage blocked: folded for this window only
    }
    return next;
  }), []);
  const searchingProjects = Boolean(query.trim());
  const sidebarRows = useMemo(() => sidebarEntries(
    sections,
    folderSort ? projSide.projects : [],
    searchingProjects ? new Set() : collapsedProjects,
    false,
  ), [sections, folderSort, projSide.projects, collapsedProjects, searchingProjects]);
  const visibleRows = useMemo(() => folderSort
    ? sidebarRows.flatMap((row) => "task" in row ? [row.task] : [])
    : list, [folderSort, sidebarRows, list]);
  // Right-hand columns of the rows line up even when some project groups are collapsed.
  const anyTimerRow = visibleRows.some((t) => !!(t.busy && t.turnStartedAt && !t.placeWait));

  useEffect(() => {
    if (!loaded) return; // keep the saved selection until the tasks are there
    const i = visibleRows.findIndex((t) => t.id === rowSel);
    if (i !== -1) {
      lastIndex.current = i;
      return;
    }
    if (selected && tasksAll.some((t) => t.id === selected)) return;
    const next = visibleRows[Math.min(lastIndex.current, visibleRows.length - 1)];
    setSelected(next?.id ?? null);
  }, [visibleRows, selected, rowSel, tasksAll, loaded]);

  // Keep the selected row in view: after a reload (it may be far down the list) and when j/k or the arrow keys
  // move the selection past the visible part of the list.
  useEffect(() => {
    if (loaded)
      document
        .querySelector(".side-list .srow.sel")
        ?.scrollIntoView({ block: "nearest" });
  }, [loaded, selected, tab]);

  // Needs the person: Needs you plus the workflows with a badge.
  const needing = useMemo(
    () => [...byTab.input, ...byTab.workflows.filter((r) => needsYouShown(r))],
    [byTab],
  );
  useEffect(() => {
    document.title = needing.length ? `(${needing.length}) Taskdesk` : "Taskdesk";
  }, [needing.length]);

  // In a browser (server mode, or the web UI on the Mac): a system notification when a task newly needs the person
  // and the tab is in the background. The Mac app does not use it.
  const [notifyOn, setNotifyOn] = useState(() => canNotify() === "on");
  // This browser's Web Push subscription (Settings › Notifications shows its kinds only while there is one).
  const [pushEndpoint, setPushEndpoint] = useState<string | null>(null);
  // The task that needs the person, opened from outside (the window came to the front for it, or a click on its
  // notification): Needs you, its chat, off any page.
  const openNeedsYou = useRef((_id: string) => {});
  openNeedsYou.current = (id: string) => {
    if (!tasksRef.current.some((t) => t.id === id)) return;
    if (routeRef.current.page !== "home") go({ page: "home" });
    setTab("input");
    setSelected(id);
  };
  useEffect(() => {
    if (!loaded || inElectron) return;
    if (notifyNew(needing, (id) => openNeedsYou.current(id)).length && soundRef.current) chime();
  }, [byTab.input, loaded]);
  // Web Push (web/webpush.ts): with notifications allowed, this browser subscribes, so a task reaches the person also
  // with no tab open. A click on one while a tab is open comes here; an opened task's notification goes away.
  useEffect(() => {
    if (notifyOn && !inElectron) void ensureWebPush().catch(() => {});
  }, [notifyOn]);
  useEffect(
    () =>
      onWebPushOpen((taskId, url, reply) => {
        window.focus();
        if (taskId) {
          if (reply) {
            if (selected === taskId) openComposer();
            else openOnSelect.current = taskId;
          }
          if (tasksRef.current.some((t) => t.id === taskId)) openNeedsYou.current(taskId);
          else setSelected(taskId);
        } else if (url?.includes("#")) location.hash = url.slice(url.indexOf("#"));
      }),
    [selected, openComposer],
  );
  useEffect(() => {
    if (selected && !inElectron) void clearShown(selected).catch(() => {});
  }, [selected]);
  // In the Mac app: the window comes to the front when a task newly needs the person (a question, Done, an error),
  // unless the person turned it off under Settings › Tasks and replies, and opens that very task. Nothing happens while
  // Taskdesk is already in front: the person goes on where they are and sees it in Needs you.
  const bringRef = useRef(bringToFront);
  bringRef.current = bringToFront;
  useEffect(() => {
    if (!loaded || !inElectron) return;
    const fresh = newInNeedsInput(needing);
    if (fresh.length && soundRef.current) chime();
    const front = desktopFront();
    if (!fresh.length || !bringRef.current || !front) return;
    const away = !document.hasFocus();
    void Promise.resolve(front()).then((raised) => {
      if (!(raised === true || (raised === undefined && away))) return;
      // A task the person has open stays open (web/stayput.ts): the new one shows in Needs you, with Open it.
      const id = fresh[0].id;
      if (openOnRaise(id, selectedRef.current, (x) => tasksRef.current.some((t) => t.id === x && !t.archivedAt))) openNeedsYou.current(id);
      else flashRef.current(tr("“{title}” needs you", { title: fresh[0].title }), { open: id });
    }, () => {});
  }, [needing, loaded]);

  // Chats load before they are opened (like a mail client): the open task first, then every task in Needs you,
  // then the neighbours of the open task and the top of the current list. Opening one of them is then instant, also
  // when the service runs on a server. Live events keep the loaded chats current over the WebSocket.
  useEffect(() => {
    if (!loaded) return;
    const want: string[] = [];
    // The open task only while the list has it: the one saved at the last start can be gone by now (chatload.ts).
    // Load the open chat as soon as the list arrives without waiting for the live socket; ws.onopen syncs any delta.
    const open = openChatToLoad(selected, (id) => tasksAll.some((t) => t.id === id), pendingTasks);
    if (open) want.push(open);
    // The open Inbox thread's own session (its chat shows beside the thread).
    if (task && task.id !== selected) want.unshift(task.id);
    // The side chat in the side panel's Side chat tab: in full, like the open task.
    if (sideChatId) want.unshift(sideChatId);
    if (connected) {
      for (const t of filterTasks(tasks, who)) if (viewFor(t, mp ? myId() : null, now) === "input") want.push(t.id);
      const i = list.findIndex((t) => t.id === selected);
      if (i >= 0) for (const d of [1, -1, 2, -2]) if (list[i + d]) want.push(list[i + d].id);
      for (const t of list.slice(0, PREFETCH_TOP)) want.push(t.id);
    }
    for (const id of want) {
      if (pendingTasks.has(id)) continue;
      const open = id === selected || id === task?.id || id === sideChatId;
      if (!hasChat(id)) loadEvents(id, open, false, !open);
      // Loaded ahead with only its end: opening it loads the whole chat (the end shows at once meanwhile).
      else if (open && partialRef.current.has(id)) loadEvents(id, true, true);
    }
  }, [connected, loaded, selected, task?.id, sideChatId, tasks, list, who, pendingTasks]); // eslint-disable-line react-hooks/exhaustive-deps

  // Git info of the open task: on open, and each time its agent starts or stops.
  const busy = task?.busy;
  const selectedPending = !!selected && pendingTasks.has(selected);
  useEffect(() => {
    if (!selected || selectedPending) return;
    api
      .info(selected)
      .then((i) => setInfo((all) => ({ ...all, [selected]: i })))
      .catch(() => {});
  }, [selected, busy, selectedPending]);

  // In Needs you, J/K go only to tasks that still need the person (an open task from another tab keeps a row there,
  // J/K skip it).
  const move = useCallback(
    (delta: number) => {
      if (!visibleRows.length) return;
      // Just answered in Active: the task moved down into Working; J/K go on through Needs you from where it was.
      if (tab === "input" && !workingTab && rowSel && rowSel === leftId && leftAt.current >= 0) {
        const t = stepFromLeft(visibleRows, rowSel, leftAt.current, delta, (x) => viewFor(x, isMultiplayer() ? myId() : null, now) === "input");
        if (t) setSelected(chatOf(t.id));
        return;
      }
      const i = visibleRows.findIndex((t) => t.id === rowSel);
      const from = i === -1 ? lastIndex.current - (delta > 0 ? 1 : 0) : i;
      // Wrap around: j on the last task goes to the first, k on the first to the last.
      const n = visibleRows.length;
      const at = (j: number) => visibleRows[((j % n) + n) % n];
      if (tab === "input") {
        for (let s = 1; s <= n; s++) {
          const t = at(from + delta * s);
          const v = viewOf(t, now);
          if (v === "input" || (v === "working" && !workingTab)) return setSelected(chatOf(t.id));
        }
        return;
      }
      setSelected(chatOf(at(from + delta).id));
    },
    [visibleRows, rowSel, tab, workingTab, now, chatOf, leftId],
  );
  const switchTab = useCallback(
    (to: View) => {
      // Without a Working tab, G W and ⌘2 go to Active (Working is its lower part).
      const id: View = to === "working" && !workingTab ? "input" : to;
      // On a wide screen Later and Workflows are pages (web/TaskPages.tsx); the sidebar's list stays where it is.
      const page = phone ? undefined : VIEW_PAGE[id];
      if (page) {
        (document.activeElement as HTMLElement | null)?.blur?.();
        setCreating(false);
        go({ page }, LIST_PAGES.has(routeRef.current.page));
        return;
      }
      setTab(id);
      lastIndex.current = 0;
      setSelected(byTab[id][0]?.id ?? null);
    },
    [byTab, phone, go, workingTab],
  );
  switchTabRef.current = switchTab;
  // A task opened from Later or Workflows (or a view set elsewhere) leaves the wide screen's sidebar list on the view
  // it showed before: those two views live on their pages there.
  const mainTab = useRef<View>("input");
  useEffect(() => {
    if (phone) return;
    if (VIEW_PAGE[tab]) setTab(mainTab.current);
    else mainTab.current = tab;
  }, [tab, phone]);

  const runCommand = useCallback(
    async (cmd: Command, card?: CardRef, target?: Task) => {
      const task = target ?? selTask;
      if (!task || denied(task, "command")) return;
      try {
        // A Mac command (server mode): the click approves it; it runs on the Mac now or when the Mac is back.
        if (cmd.where === "mac") {
          const r = await api.command(task.id, cmd, card && { askId: card.askId, index: card.index });
          flash(r.mac === "queued" ? tr("Approved: it runs when your computer is back") : tr("Running on your computer…"));
          return;
        }
        // The terminal opens at once ("Starting…"); it connects when the service has started the command.
        const label = cmd.label || cmd.command;
        const token = `starting-${Date.now()}-${Math.random()}`;
        setTerm({ id: "", label, autoClose: true, token });
        const { terminalId } = await api.command(task.id, cmd, card);
        // Closed (or another terminal opened) meanwhile: leave it so.
        setTerm((t) => (t?.token === token ? (terminalId ? { id: terminalId, label, autoClose: true } : null) : t));
      } catch (e) {
        setTerm((t) => (t?.token?.startsWith("starting-") ? null : t));
        flash((e as Error).message);
      }
    },
    [task, flash, denied],
  );
  /** The page a terminal was started from comes back when it ends (or never started). One shot, and never over a
   *  Settings the person opened meanwhile (their page wins, like `reopenAccounts`). */
  const endTermFromSettings = useCallback(() => {
    const back = reopenSettings.current;
    reopenSettings.current = null;
    const onSettings = routeRef.current.page === "settings";
    if (reopenPageForTerm(back, onSettings)) setSettings(back);
  }, [setSettings]);
  /** A terminal opens at once ("Starting…") and connects when the service has started it; a failure closes it with a note. */
  const startTerm = useCallback(
    async (label: string, call: () => Promise<{ terminalId: string }>, autoClose?: boolean) => {
      const token = `starting-${Date.now()}-${Math.random()}`;
      setTerm({ id: "", label, token, autoClose });
      try {
        const { terminalId } = await call();
        setTerm((t) => (t?.token === token ? { id: terminalId, label, autoClose } : t));
      } catch (e) {
        setTerm((t) => (t?.token === token ? null : t));
        // The page the terminal was started from comes back first: a failed sign-in must not leave the person on a
        // closed page with only a toast.
        endTermFromSettings();
        flash((e as Error).message);
      }
    },
    [flash, endTermFromSettings],
  );
  /** A sign-in terminal started from a full-screen Settings page: the page would cover the sheet that prints the
   *  one-time code (and keep Tab inside itself), so it closes at once and comes back when the terminal ends, like the
   *  account dialog (`reopenAccounts`). Beside the chat the sheet shows in the chat column: the page
   *  stays (`closePageForTerm`). `besideSettings` is read when the sign-in is clicked (declared further down). */
  const startTermFromSettings = (label: string, call: () => Promise<{ terminalId: string }>) => {
    reopenSettings.current = closePageForTerm(settings, besideSettings);
    if (reopenSettings.current) setSettings(null);
    void startTerm(label, call, true);
  };
  // T: the task's shell in a Terminal tab of the right panel. Open already: its tab gets the focus. It starts at once
  // ("Starting…") and connects when the service has started it; a failure closes the tab with a note.
  const shellsRef = useRef(shells);
  shellsRef.current = shells;
  // A deleted (or archived) task's shell ends with it.
  useEffect(() => {
    if (!allById.size) return; // not loaded (yet, or again)
    const gone = Object.keys(shellsRef.current).filter((key) => !allById.has(splitKey(key).taskId));
    if (gone.length) setShells((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !gone.includes(id))));
  }, [allById]);
  // Shells are kept per Terminal tab (`instKey`): a task can have several, each its own shell.
  const closeShell = useCallback((taskId: string, tab: TabId = "terminal") => {
    const key = instKey(taskId, tab);
    setShells((all) => {
      const next = { ...all };
      delete next[key];
      return next;
    });
    const here = taskId === openTaskRef.current;
    changePanel(taskId, (s) => (here ? keepOnly(closeTab(s, tab), toolThereRef.current) : closeTab(s, tab)));
  }, [changePanel]);
  /** T: the task's shell (the Terminal tab on screen or shown last; open already, it gets the focus). `tab`: a given
   *  Terminal tab, e.g. a new one from "+". */
  const openShell = useCallback((tab?: TabId) => {
    if (!task || denied(task, "terminal")) return;
    // An incognito task has no folder on the server.
    if (task.incognito) return flash(tr("An incognito chat has no terminal: it runs in its own box."));
    const id = task.id;
    const at = tab ?? instanceOf(id, "terminal");
    const key = instKey(id, at);
    setSide(false);
    changePanel(id, (s) => openTab(s, at));
    if (shellsRef.current[key]) return;
    const label = tr("Terminal · {folder}", { folder: folderName(task.cwd) });
    const token = `starting-${Date.now()}-${Math.random()}`;
    setShells((all) => ({ ...all, [key]: { id: "", label, token } }));
    api.terminal(id).then(
      ({ terminalId }) => setShells((all) => (all[key]?.token === token ? { ...all, [key]: { id: terminalId, label } } : all)),
      (e: Error) => {
        if (shellsRef.current[key]?.token === token) closeShell(id, at);
        flash(e.message);
      },
    );
  }, [task, denied, changePanel, closeShell, flash, instanceOf]);
  // Undo (Z): one history for the whole app (undo.ts). An archive / reminder change keeps the task's state from before
  // it; Z puts that back and opens the task where it then is.
  // `what` is one key with {title} (the task's quoted title goes in), e.g. "Archived {title}".
  const remember = useCallback((t: Task, what: string, vars: Record<string, string> = {}, reminder = false) => {
    const before = { id: t.id, title: t.title, status: t.status, pending: t.pending, remindAt: t.remindAt ?? null, busy: !!t.busy };
    // Working between turns (no turn running): the archive's stop ends that, so Undo brings it back stopped, with
    // Resume, as the service does (routes/tasks.ts restore, #2616).
    if (before.status === "working" && !before.busy) Object.assign(before, { status: "input", pending: "stopped" });
    // A reminder may rename the task for Later (server runner.ts); taking the reminder back takes that name back too.
    record(tr(what, { ...vars, title: quote(t.title) }), async () => {
      if (!tasksRef.current.some((x) => x.id === before.id)) throw new Error(tr("The chat is gone."));
      const p = mutateRef.current(before.id, { status: before.status, pending: before.pending, remindAt: before.remindAt }, () =>
        api.restore(before.id, { status: before.status, pending: before.pending, remindAt: before.remindAt, resume: before.busy }),
      );
      const now = tasksRef.current.find((x) => x.id === before.id);
      if (reminder && now && now.title !== before.title) void api.rename(before.id, before.title).catch(() => {});
      const back = { ...before, remindAt: before.remindAt ?? undefined } as unknown as Task;
      setTab(before.busy ? "working" : viewOf(back, Date.now()));
      setSelected(before.id);
      await p;
    });
  }, []);
  const undo = useCallback(async () => {
    const r = await undoLast();
    // More steps left: the toast keeps its Undo button (and stays longer), so the next step is one more Z or click.
    flash(r.text, { undo: undoHistory.size() > 0 });
  }, [flash]);
  // Text from the reply box that was not sent (the call failed, offline): back into that task's box, in front of
  // what the person typed since. The box's text is never lost (Tim, 28.11.).
  const keepDraft = useCallback((taskId: string, text?: string) => {
    const t = text?.trim();
    if (!t) return;
    if (starting.current.has(taskId)) {
      // A start still on its way (the page goes): under New task, with its id. Written now, the page may not draw again.
      const project = starting.current.get(taskId) ?? null;
      const d: Draft = { text: t, project, id: taskId };
      saveWaiting(rescueStart(readWaiting(), d));
      setWaiting((list) => rescueStart(list, d));
      return;
    }
    try {
      const k = `draft:${taskId}`;
      const now = localStorage.getItem(k)?.trim();
      if (!now?.includes(t)) localStorage.setItem(k, now ? `${t}\n\n${now}` : t);
    } catch {
      // storage blocked
    }
    window.dispatchEvent(new CustomEvent("taskdesk:draft", { detail: { taskId, text: t } }));
  }, []);
  keepRef.current = keepDraft;
  // Z on a message: a message the agent has not read yet (queued) is taken back and goes into the reply box again;
  // one it read cannot be (undo.ts).
  const patchNowRef = useRef(patchNow);
  patchNowRef.current = patchNow;
  const recordSent = useCallback(
    (taskId: string, text: string, what: string) =>
      record(what, async () => {
        const ev = [...(storedChat(taskId) ?? [])].reverse().find((e) => e.kind === "user" && (e as { queued?: boolean }).queued && e.text.trim() === text.trim());
        if (!ev) throw new Error(tr("The agent already read it."));
        await patchNowRef.current(taskId, ev.id, { hidden: "cancelled" }, () => api.cancelQueued(taskId, ev.id));
        keepDraft(taskId, text);
      }),
    [keepDraft],
  );
  const whoRef = useRef(who);
  whoRef.current = who;
  // After a decision (an option, a next step, a proposal, Archive, a reminder) the task stays open. A toast says what
  // happened, with Undo (Z) where it can be taken back and "Next chat" (→) for the session in Needs you that waits longest.
  // Only a task that is put away (`away`: Archive, a merge, a reminder) moves on to that task at once, with autoNext on.
  const listRef = useRef(visibleRows);
  listRef.current = visibleRows;
  const inboxRef = useRef(inbox);
  inboxRef.current = inbox;
  const decided = useCallback((from: Task, what: string, undoable: boolean, away = false, keepBox = false) => {
    // The side chat in the side panel: only its own reply box lets go; the main chat and the lists stay as they are.
    if (from.id === sideChatRef.current?.id && from.id !== openTaskRef.current) {
      if (!keepBox) setSideComposing(false);
      if (away) flashRef.current(what, { undo: undoable });
      return;
    }
    // The task is decided: the reply box lets go, so the keys are shortcuts again (→ Next task, Z Undo) without esc.
    // Not after a typed reply (`keepBox`): the cursor stays in the box for the next message, like a chat app.
    if (!keepBox) {
      leftComposer.current = true;
      setComposing(false);
    }
    setLeftId(from.id);
    leftAt.current = listRef.current.findIndex((t) => t.id === from.id);
    const now = Date.now();
    // A conversation's session whose conversation is done in the Inbox is skipped unless a card of it waits (#1597).
    const done = doneInInbox(inboxRef.current?.threads, now);
    const next = upNext(filterTasks(tasksRef.current, whoRef.current).filter((t) => viewFor(t, isMultiplayer() ? myId() : null, now) === "input" && (t.asking || !done.has(t.id))), from.id);
    if (next && away && autoNextRef.current) {
      // Straight on to the next task; Undo (Z) brings the decided one back.
      setTab("input");
      setSelected(next.id);
      flashRef.current(what, { undo: undoable });
      return;
    }
    flashRef.current(next ? what : tr("{what} · Nothing else needs you", { what }), { undo: undoable, next: next?.id });
  }, []);
  const archive = useCallback(async () => {
    if (!task || denied(task, task.status === "archived" ? "unarchive" : "archive")) return;
    const un = task.status === "archived";
    // Archive never asks about a workflow: its runs go on. "End workflow" (⌘K, panel) stops them.
    remember(task, un ? "Unarchived {title}" : task.workflow?.jobs.length ? "Put back in Scheduled {title}" : "Archived {title}");
    // A side chat goes away as a tab: its main chat opens (Z brings the tab back).
    if (!un && task.sideOf && mainTask && mainTask.id !== task.id) {
      setSelected(mainTask.id);
      flash(tr("Side chat archived"), { undo: true });
      await mutate(task.id, patches.archive(), () => api.action(task.id, "archive")).catch((e) => flash((e as Error).message));
      return;
    }
    if (!un) {
      // The task stays open; Undo and Next task in the toast.
      decided(task, task.bot && !task.channel ? tr("Back in Bots") : task.workflow?.jobs.length ? tr("Back in Scheduled") : tr("Archived"), true, true);
      await mutate(task.id, patches.archive(), () => api.action(task.id, "archive")).catch((e) => flash((e as Error).message));
      return;
    }
    // Unarchive: go on to its neighbour in Archive.
    const i = visibleRows.findIndex((t) => t.id === task.id);
    const next = visibleRows[i + 1] ?? visibleRows[i - 1];
    setSelected(next?.id ?? null);
    flash(tr("Moved back to Needs you"), { undo: true });
    await mutate(task.id, patches.unarchive(), () => api.action(task.id, "unarchive")).catch((e) => flash((e as Error).message));
  }, [task, mainTask, visibleRows, flash, remember, mutate, denied, decided]);
  // Unread (web/unread.ts): opening a task with news marks it read for this person; the row menu can mark it unread again.
  const markSeen = useCallback((id: string, unread = false) => {
    const who = pinWho();
    setTasks((l) => l.map((x) => (x.id === id ? { ...x, seen: { ...(x.seen ?? {}), [who]: unread ? -1 : Date.now() } } : x)));
    void api.setSeen(id, unread).catch(() => {});
  }, []);
  // Which task is open, for whoever watches from the page (the welcome tour's coach in the demo, web/PracticeCoach.tsx).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(OPEN_TASK_EVENT, { detail: task?.id ?? null }));
  }, [task?.id]);
  // The open task's news is seen as soon as it shows (unless the person just marked it unread).
  const keepUnreadRef = useRef<string | null>(null);
  const openUnread = !!task && isUnread(task, pinWho());
  const openId = task?.id ?? null;
  const openPending = !!openId && pendingTasks.has(openId);
  useEffect(() => {
    if (keepUnreadRef.current && keepUnreadRef.current !== openId) keepUnreadRef.current = null;
    if (!openId || !openUnread || keepUnreadRef.current === openId || openPending) return;
    const mark = () => !document.hidden && markSeen(openId);
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [openId, openUnread, openPending, markSeen]);
  const archiveRow = useCallback(
    (t: Task) => {
      if (denied(t, t.status === "archived" ? "unarchive" : "archive")) return;
      const un = t.status === "archived";
      remember(t, un ? "Unarchived {title}" : "Archived {title}");
      // Unarchiving the open chat (its hover button or the row menu): go on to its neighbour in Archive, as E does.
      // Else the open chat keeps its row there until the person leaves Archive.
      if (un && t.id === rowSel) {
        const i = list.findIndex((x) => x.id === t.id);
        const next = list[i + 1] ?? list[i - 1];
        setSelected(next?.id ?? null);
      }
      flash(un ? tr("Moved back to Needs you") : t.bot && !t.channel && t.workflow?.jobs.length ? tr("Back in Bots") : tr("Archived"), { undo: true });
      void mutate(t.id, un ? patches.unarchive() : patches.archive(), () => api.action(t.id, un ? "unarchive" : "archive")).catch((e) => flash((e as Error).message));
    },
    [denied, remember, flash, mutate, rowSel, list],
  );
  const endBotRow = useCallback(
    (t: Task) => {
      if (isEndedBot(t)) {
        archiveRow(t);
        return;
      }
      if (denied(t, "schedule")) return;
      const jobs = t.workflow?.jobs ?? [];
      if (jobs.length) {
        setTasks((live) => live.map((x) => (x.id === t.id ? { ...x, workflow: null } : x)));
        void Promise.all(jobs.map((j) => api.unscheduleJob(t.id, j.id).catch(() => {})));
      }
      archiveRow(t);
    },
    [archiveRow, denied],
  );
  // A Bot's folder is its own project and team (bot.company, bot.unit): the sidebar and the Bots page read the same.
  const botProjectOf = (t: Task) => t.bot?.company?.trim() || NO_FOLDER;
  const botUnitOf = (t: Task) => (t.bot?.unit ?? "").split("/").map((x) => x.trim()).filter(Boolean).join(" / ");
  // A folder path: the project, then its subfolders ("Taskdesk / Growth / SEO").
  const botPathOf = (t: Task) => {
    const proj = botProjectOf(t);
    const unit = proj === NO_FOLDER ? "" : botUnitOf(t);
    return unit ? `${proj} / ${unit}` : proj;
  };
  const moveBotToProject = useCallback(
    async (botId: string, path: string) => {
      const [project = "", ...sub] = path.split(" / ");
      try {
        const { bot } = await api.setBot(botId, { company: project, unit: sub.join(" / ") });
        setTasks((live) => live.map((t) => (t.id === botId ? { ...t, bot } : t)));
        setBots((live) => live.map((b) => (b.id === botId ? { ...b, bot: { ...b.bot, company: bot.company, unit: bot.unit } } : b)));
        return true;
      } catch (e) {
        flash((e as Error).message);
        return false;
      }
    },
    [flash],
  );
  // Folder actions, the same from the sidebar and the Bots page: a new (still empty) subfolder is kept on this device;
  // Rename gives every Bot in the folder (and its subfolders) the new path; Delete moves them one folder up.
  const inFolder = (path: string, p: string) => p === path || p.startsWith(`${path} / `);
  const addBotFolder = (parent: string, name: string) => {
    const cleanName = name.replace(/\//g, " ").trim();
    if (!cleanName) return;
    const path = parent ? `${parent} / ${cleanName}` : cleanName;
    if (!botFolders.includes(path)) saveBotFolders([...botFolders, path]);
    if (parent && shutBotProjects.includes(parent)) toggleBotProject(parent);
  };
  const renameBotFolder = (path: string, name: string) => {
    const to = [...path.split(" / ").slice(0, -1), name].join(" / ");
    for (const t of activeBotTasks) {
      const p = botPathOf(t);
      if (inFolder(path, p)) void moveBotToProject(t.id, to + p.slice(path.length));
    }
    saveBotFolders(botFolders.map((f) => (inFolder(path, f) ? to + f.slice(path.length) : f)));
    flash(tr("Renamed {old} to {title}", { old: quote(path.split(" / ").pop() ?? path), title: quote(name) }));
  };
  const deleteBotFolder = (path: string) => {
    const parent = path.split(" / ").slice(0, -1).join(" / ");
    for (const t of activeBotTasks) if (inFolder(path, botPathOf(t))) void moveBotToProject(t.id, parent);
    saveBotFolders(botFolders.filter((f) => !inFolder(path, f)));
    flash(parent ? tr("Deleted the folder; its Bots are in {folder} now", { folder: parent.split(" / ").join(" › ") }) : tr("Deleted the project; its Bots have no project now"));
  };
  const reorderBot = async (dragId: string, targetId: string, pos: "before" | "after", targetProject: string) => {
    if (dragId === targetId) return;
    const dragTask = activeBotTasks.find((t) => t.id === dragId);
    if (!dragTask) return;
    if (botPathOf(dragTask) !== targetProject && !(await moveBotToProject(dragId, targetProject === NO_FOLDER ? "" : targetProject))) return;
    const ids = [...new Set([...botOrder, ...activeBotTasks.map((t) => t.id)])].filter((id) => id !== dragId);
    const target = ids.indexOf(targetId);
    if (target < 0) return;
    ids.splice(target + (pos === "after" ? 1 : 0), 0, dragId);
    saveBotOrder(ids);
  };
  const deleteRow = useCallback(
    async (t: Task) => {
      if (denied(t, "delete")) return;
      try {
        // The row goes at once (the agent stops first, which can take a moment); a refusal brings it back.
        await mutate(t.id, patches.delete(), async () => {
          await api.action(t.id, "stop").catch(() => {});
          await api.action(t.id, "delete");
        });
        setTasks((l) => l.filter((x) => x.id !== t.id));
        setSelected((s) => (s === t.id ? null : s));
        flash(tr("Deleted"));
      } catch (e) {
        flash((e as Error).message);
      }
    },
    [denied, flash, mutate],
  );
  // N: a new side chat in the open task (web/sidechats.ts). It opens empty, with the reply box ready.
  const newSideChat = useCallback(async () => {
    if (!mainTask || mainTask.channel || mainTask.incognito || mainTask.status === "archived") return;
    // Starting its session takes a moment: say so at once (the new tab replaces the note).
    flash(tr("Opening a side chat…"));
    try {
      const r = await api.openSideChat(mainTask.id);
      record(tr("Opened a side chat"), () => api.action(r.task.id, "archive"));
      setTasks((l) => (l.some((x) => x.id === r.task.id) ? l : [r.task, ...l]));
      if (!hasChat(r.task.id)) storeChat(r.task.id, []);
      if (phone) {
        // A phone has no side panel: the side chat opens in the chat's place, with the tabs on top (SideTabs.tsx).
        openOnSelect.current = r.task.id;
        setSelected(r.task.id);
        setPhoneChat(true);
        return;
      }
      // A wide screen: the side panel's Side chat tab shows it, with its reply box ready; the main chat stays.
      pickSide(mainTask.id, r.task.id);
      setSide(false);
      changePanel(mainTask.id, (s) => openTab(s, "chat"));
      openSideComposer();
    } catch (e) {
      flash((e as Error).message);
    }
  }, [mainTask, flash, phone, pickSide, changePanel, openSideComposer]);
  const stepSideChat = useCallback(
    (delta: number) => {
      if (!task || !sideTabs.length) return;
      if (phone || !mainTask) return setSelected(stepChat(task, tasksAll, delta).id);
      // Inside the side panel's Side chat tab: the next side chat there (the main chat stays beside it).
      const next = stepSide(sideTabs, sideChatRef.current?.id ?? null, delta);
      if (!next) return;
      pickSide(mainTask.id, next.id);
      setSide(false);
      changePanel(mainTask.id, (s) => openTab(s, "chat"));
    },
    [task, mainTask, sideTabs, tasksAll, phone, pickSide, changePanel],
  );
  // × on a side chat's tab in the side panel, E or the chat's own Archive there: archived (Z brings it back); the tab
  // shows the next one, and closes with the last.
  const archiveSideChat = useCallback(
    (t: Task) => {
      if (denied(t, "archive")) return;
      remember(t, "Archived {title}");
      flash(tr("Side chat archived"), { undo: true });
      void mutate(t.id, patches.archive(), () => api.action(t.id, "archive")).catch((e) => flash((e as Error).message));
    },
    [denied, remember, flash, mutate],
  );
  const setReminder = useCallback(
    async (until: number | null, from?: RemindFrom, target?: Task) => {
      const task = target ?? selTask;
      if (!task) return;
      setRemind(false);
      if (denied(task, "remind")) return;
      remember(task, until === null ? "Removed the reminder of {title}" : "Reminder {when} for {title}", { when: until === null ? "" : whenAt(until) }, until !== null);
      if (until === null) {
        flash(tr("Reminder removed"), { undo: true });
        await mutate(task.id, patches.unremind(), () => api.action(task.id, "unremind")).catch((e) => flash((e as Error).message));
        return;
      }
      if (tab !== "reminders") {
        decided(task, tr("Back {when}", { when: whenAt(until) }), true, true);
        await mutate(task.id, patches.remind(task, until), () => api.remind(task.id, until, from)).catch((e) => flash((e as Error).message));
        return;
      }
      // In Later the task stays in the list, so it stays open there with its new time.
      flash(tr("Reminder set · back {when}", { when: whenAt(until) }), { undo: true });
      await mutate(task.id, patches.remind(task, until), () => api.remind(task.id, until, from)).catch((e) => flash((e as Error).message));
    },
    [task, tab, flash, remember, mutate, denied, decided],
  );
  // A next-step button of the done card: go on here, or start a new task for it (this task stays open).
  const pickNext = useCallback(
    async (index: number, note?: string, target?: Task) => {
      const task = target ?? selTask;
      if (!task) return;
      const done = [...(events[task.id] ?? [])]
        .reverse()
        .find((ev) => ev.kind === "done");
      const step =
        done?.kind === "done" && done.chosen === undefined
          ? done.nextSteps?.[index]
          : undefined;
      if (!step) return;
      if (step.kind === "remind") {
        // The agent's suggested reminder: the task hides until then, the card stays for when it comes back.
        const until = step.at ? remindAtOf(step.at) : null;
        if (until === null) flash(tr("This reminder time has passed. Pick another one in Remind me."));
        else void setReminder(until, { step: index }, task);
        return;
      }
      decided(task, step.kind === "new" ? tr("New chat started") : tr("Sent"), false);
      // A step for this task shows as my message at once (the service sends its reply or label, routes/tasks.ts).
      const call = (key?: string) => api.next(task.id, index, note, key);
      await mutate(task.id, step.kind === "new" ? {} : patches.reply("continue"), () =>
        step.kind === "new" ? call() : sendNow(task.id, withNote(step.reply?.trim() || step.label, note), "continue", undefined, call),
      ).catch((e) => {
        if (e instanceof KeptUnsent) return;
        keepDraft(task.id, note);
        flash((e as Error).message);
      });
    },
    [task, events, flash, mutate, sendNow, setReminder, decided],
  );
  // Several next steps of the done card at once (ticked boxes): "here" ones as one message, each "new" one its own task.
  const pickNextMany = useCallback(
    async (indices: number[], note?: string, target?: Task) => {
      const task = target ?? selTask;
      if (!task) return;
      const done = [...(events[task.id] ?? [])].reverse().find((ev) => ev.kind === "done");
      if (done?.kind !== "done" || done.chosen !== undefined) return;
      const steps = indices.map((i) => done.nextSteps?.[i]).filter((x) => !!x);
      if (!steps.length) return;
      const allNew = steps.every((x) => x.kind === "new");
      const nNew = steps.filter((x) => x.kind === "new").length;
      decided(task, allNew ? tr("{n} new chats started", { n: nNew }) : tr("Sent"), false);
      await mutate(task.id, allNew ? {} : patches.reply("continue"), () => api.nextMany(task.id, indices, note)).catch((e) => {
        keepDraft(task.id, note);
        flash((e as Error).message);
      });
    },
    [task, events, flash, mutate, decided],
  );
  const reply = useCallback(
    async (text: string, mode: "wait" | "continue", askId?: string, full?: () => Promise<string>, target?: Task) => {
      const task = target ?? selTask;
      if (!task || !text.trim()) return;
      // A merge or split card's button: Taskdesk acts on it (server/streams.ts), the agent does not start.
      const card = askId ? events[task.id]?.find((e) => e.id === askId) : undefined;
      if (card?.kind === "ask" && card.proposal?.kind === "bug" && askId && card.options.some((o) => (o.reply ?? o.label) === text)) {
        // A bug report offer (docs/bug-reports.md): "See it first" opens the report dialog, the rest Taskdesk does.
        if (text === "bug-look") return void openReport({ task: task.id, offer: card.proposal.report ?? null });
        await mutate(task.id, {}, () => api.replyBugCard(task.id, text, askId, clientInfo(window, !!(window as Window & { taskdeskApp?: unknown }).taskdeskApp)))
          .then((r) => {
            if (text === "bug-github" && r?.newTaskId) return openGithubTask(r.newTaskId);
            const st = r && typeof r.report === "object" ? r.report.status : null;
            decided(task, text === "bug-send" ? (st ? statusText(st) : tr("Sent")) : text === "bug-never" ? tr("No more bug report offers (⌘K turns them on again)") : tr("Not reported"), false);
          })
          .catch((e) => flash((e as Error).message));
        return;
      }
      if (card?.kind === "ask" && card.proposal && card.options.some((o) => (o.reply ?? o.label) === text)) {
        const merge = card.proposal.kind === "merge" && text === "merge";
        recordCant(merge ? tr("Merged {title}", { title: quote(task.title) }) : tr("Answered “{question}”", { question: card.question.slice(0, 40) }), merge ? tr("The state went to the other chat; unarchive this one with Archive's Undo there.") : tr("Taskdesk already acted on it."));
        await mutate(task.id, merge ? patches.archive() : {}, () => api.reply(task.id, text, mode, askId))
          .then(() => ((t: string) => decided(task, t.replace(/\.$/, ""), false, merge))(merge ? tr("Merged. This chat is archived.") : text === "split" ? tr("Split off into a new chat.") : text === "move" ? tr("It goes on on your computer.") : text === "move-always" ? tr("It goes on on your computer. From now on your computer runs without asking (⇧D).") : text === "mac-run" ? tr("Runs on your computer.") : text === "mac-always" ? tr("Runs on your computer. From now on without asking (⇧D to switch off).") : text === "mac-no" ? tr("Not run. The agent goes on without it.") : text === "stay" ? tr("It stays here.") : text === "takeover-yes" ? tr("Taken over. The Bot is yours now.") : text === "takeover-no" ? tr("Said no. It stays with its owner.") : tr("Got it. Taskdesk won’t ask again.")))
          .catch((e) => flash((e as Error).message));
        return;
      }
      // The message and the answered card show now; the service gets them in the background.
      // Files still uploading: the typed text shows now, the reply with the file list goes when they are up.
      recordSent(task.id, text, card?.kind === "ask" ? `Answered “${card.question.slice(0, 40)}”` : "Sent a message");
      const p = mutate(task.id, patches.reply(mode), () =>
        sendNow(task.id, text, mode, askId, async (key) => api.reply(task.id, full ? await full() : text, mode, askId, undefined, key)),
      );
      noteSent();
      if (mode === "continue" && task.status === "input") decided(task, tr("Sent"), false, false, true);
      await p.catch((e) => {
        // Still in the chat as "Not sent" with Retry: no copy in the reply box.
        if (e instanceof KeptUnsent) return;
        keepDraft(task.id, text);
        flash(tr("Not sent: {error}", { error: (e as Error).message }));
      });
    },
    [task, events, flash, mutate, sendNow, decided, openReport, openGithubTask],
  );
  // A preview's "Ask the agent to start it" sends its message at once (no stop in the reply box).
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as { taskId: string; text: string };
      if (d?.taskId === task?.id && d.text) void reply(d.text, "continue");
    };
    window.addEventListener("taskdesk:send", on);
    return () => window.removeEventListener("taskdesk:send", on);
  }, [task?.id, reply]);
  // Send while dictated text is still being written down (voicetext.ts): the message shows at once ("Transcribing…").
  // With Taskdesk transcribing, the service gets the recording's id and waits for the text itself (leaving the task or
  // closing the app loses nothing); with Apple Speech on this Mac the app waits for the text and sends it then.
  const replyDictated = useCallback(
    (take: Dictated, text: string, mode: "wait" | "continue", askId?: string, full?: () => Promise<string>, target?: Task) => {
      const task = target ?? selTask;
      if (!task) return;
      const id = task.id;
      const p = mutate(id, patches.reply(mode), () =>
        sendNow(
          id,
          text,
          mode,
          askId,
          async (key) => {
            const typed = full ? await full() : text;
            const rec = await take.rec;
            if (rec) return api.replyVoice(id, typed, mode, askId, rec, true, key);
            const all = joinSaid(typed, await take.text());
            if (!all) throw new Error(tr("Nothing heard"));
            return api.reply(id, all, mode, askId, undefined, key);
          },
          { id: "local", seconds: take.seconds, state: "pending", asText: true },
        ),
      );
      noteSent();
      if (mode === "continue" && task.status === "input") decided(task, tr("Sent"), false, false, true);
      void p.catch((e) => {
        if (e instanceof KeptUnsent) return;
        if (text) keepDraft(id, text);
        flash(tr("Not sent: {error}", { error: (e as Error).message }));
      });
    },
    [task, flash, mutate, sendNow, decided],
  );
  // An option picked in the dock (with the reply box's text as a note). The task stays open.
  const pick = useCallback(
    (reply: string, askId: string, note: string, target?: Task) => {
      const task = target ?? selTask;
      if (!task) return;
      const text = withNote(reply, note);
      decided(task, tr("Sent"), false);
      recordSent(task.id, text, `Picked “${reply.slice(0, 40)}”`);
      void mutate(task.id, patches.reply("continue"), () =>
        sendNow(task.id, text, "continue", askId, (key) => api.reply(task.id, reply, "continue", askId, note, key)),
      ).catch((e) => {
        if (e instanceof KeptUnsent) return;
        keepDraft(task.id, note);
        flash(tr("Not sent: {error}", { error: (e as Error).message }));
      });
    },
    [task, mutate, sendNow, decided, flash],
  );


  // One list of commands: ⌘K shows them, the Mac menu and the keys below run them by id.
  // "View" on an artifact card.
  useEffect(() => {
    const on = (e: Event) => {
      const link = (e as CustomEvent<Link>).detail;
      if (task) setPreviewFor(task.id, link);
    };
    window.addEventListener("taskdesk:artifact", on);
    return () => window.removeEventListener("taskdesk:artifact", on);
  }, [task, setPreviewFor]);
  // Docked mode (wide screen with a mouse): the browser is a tab of the right panel on every task and on New task,
  // also where the task has no tab of its own (then it shows the active tab). Full screen (phone, Expand) handles the keys itself.
  const browserDockMode = !!browserOpen && server && browserDock && dockable;
  // A task that waits on the person in the server browser (an open question card with a sign-in page) opens it by
  // itself when the person comes to the task, or when such a card arrives while they look at it. Closing it keeps it
  // closed until they come back to the task or the next card.
  const askBrowser = server && task && isMine(task) ? openBrowserAskEvent(task, events) : null;
  const askBrowserKey = askBrowser ? `${task?.id}:${askBrowser.id}` : null;
  useEffect(() => {
    if (!askBrowser) return;
    setBrowserOpen((b) => b ?? { url: askBrowser.url });
    if (task) changePanel(task.id, (s) => openTab(s, "browser"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, askBrowserKey]);
  // An explicit open (⇧B, a card, ⌘K) is for the task open now; there the browser's tab opens or gets the focus.
  useEffect(() => {
    if (browserOpen) setBrowserManual(task?.id ?? null);
    else setBrowserDock(true);
    if (browserOpen && task && !creating) changePanel(task.id, (s) => openTab(s, "browser"));
    if (browserOpen && server && browserDock && dockable) setSide(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserOpen, browserDock]);
  // Settings beside the chat takes the right column while it is open (the panel's tabs wait behind it).
  const besideSettings = !!settings && settingsBeside && !!task && !creating && !phone;
  besideShown.current = besideSettings;
  // The right panel (RightPanel.tsx): the open task's tabs, only the tools that are there now. Details needs the
  // room of a wide window (it was hidden below 980 px before); the setup chat has its checklist instead.
  const toolThere = (id: TabId): boolean => {
    if (!task) return id === "browser" && browserDockMode;
    const tool = toolOf(id);
    if (tool === "local-browser") {
      const key = instKey(task.id, id);
      return (!!previews[key] && !previews[key].closed) || !!previewLists[key];
    }
    if (tool === "browser") return id === "browser" && browserDockMode; // one browser: never a second tab
    if (tool === "terminal") return !!shells[instKey(task.id, id)];
    if (tool === "details") return false; // Details is its own column (the header's Details button), never a tab
    if (tool === "jobs") return false; // Background jobs left the side panel (their subagents show in Details)
    if (tool === "chat") return id === "chat" && !!sideChat; // the side chats: one tab, gone with the last of them
    return !task.incognito; // changes, files and opened files
  };
  const toolThereRef = useRef(toolThere);
  toolThereRef.current = toolThere;
  const panelState = task && !creating ? panelTabs.get(task.id) ?? panelDefault(task.id) : CLOSED;
  const panelVisible = visibleTabs(panelState, toolThere, browserDockMode ? ["browser"] : []);
  // The To-dos beside the task (⇧J) share the column: the one opened last shows (opening a tab hides the To-dos).
  const todosShown = !!side && !phone && !creating && !setupTaskOpen && !taskThread;
  const panelOpen = (!!task || creating) && !taskThread && !besideSettings && !todosShown ? panelMode(panelState, panelVisible) : null;
  const panelActive = panelOpen === "tabs" ? activeTab(panelState, panelVisible) : null;
  const showPreview = !!panelActive && toolOf(panelActive) === "local-browser";
  // Remember the tool tab on screen (`instanceOf`: the agent's next page or a chat path goes to it).
  if (task && !creating && panelActive) (lastInst.current[task.id] ??= {})[toolOf(panelActive)] = panelActive;
  // The open task's local browser: the Local browser tab on screen, else the one shown last, else the first.
  const previewTab: TabId = showPreview && panelActive ? panelActive : instanceFor(panelState, "local-browser", task ? lastInst.current[task.id]?.["local-browser"] : null);
  const previewKey = task ? instKey(task.id, previewTab) : "";
  const kept = task ? previews[previewKey] : undefined;
  const preview = kept && !kept.closed ? kept : undefined;
  // An agent's Settings page for this task (issue #1127): opens beside the chat once the person is in the task, then
  // waits as closed for V.
  const settingsAsk = task && !creating ? settingsAsks[task.id] : undefined;
  useEffect(() => {
    const section = task && settingsAsk && !settingsAsk.closed ? settingsSection(settingsAsk.url) : null;
    if (!task || !section) return;
    setSettingsBeside(true);
    setSettings(section as SettingsId);
    setSettingsAsks((m) => (m[task.id] ? { ...m, [task.id]: { ...m[task.id], closed: true } } : m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, settingsAsk, creating]);
  const browserDocked = browserDockMode && panelActive === "browser";
  // Details is a column of its own, shown while the tabbed side panel is closed (either one, never both): opening the
  // side panel hides it, closing the side panel brings it back while Details is on (`panel`, ⌘\\).
  const detailsShown = !!task && !creating && panel && panelOpen === null && wideDetails && !setupTaskOpen && !phone && !taskThread;
  // Details and background jobs need little room: the details panel's own width (and divider), where there is room.
  const panelNarrow = isNarrow(panelActive) && wideDetails;
  const panelActiveRef = useRef(panelActive);
  panelActiveRef.current = panelActive;
  // The side chat on screen in the side panel is read like the open task.
  const sideChatSeen = !!sideChat && panelActive === "chat" && isUnread(sideChat, pinWho()) && !pendingTasks.has(sideChat.id);
  useEffect(() => {
    if (!sideChatSeen || !sideChatId) return;
    const mark = () => !document.hidden && markSeen(sideChatId);
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [sideChatSeen, sideChatId, markSeen]);
  // Changes in the launcher with its +N −M: read while the launcher shows.
  const changeCounts = useChangeCounts(task && !creating && devOn && !task.incognito ? task.id : null, launcher || panelOpen === "empty");
  openTaskRef.current = task && !creating ? task.id : null;
  // The agent's newest page (a widget, a file, a web page) opens beside the chat when the person is in its task and
  // this device has not shown that version yet: also when it came while another task was open, before a reload or on
  // another device (web/localbrowser.ts `pageToOpen`, the phone apps' unseen page). A page the agent opens again or whose
  // file it writes again comes first with a newer `at` and `rev` (server/previewwatch.ts): an open pane of it loads the
  // new version (ArtifactPane), a closed one opens again. Nothing else opens or reloads a page by itself.
  const newPage = task && !creating && !task.incognito ? pageToOpen(task.localBrowserPages, widgetSeen.current[task.id], widgetSince) : null;
  useEffect(() => {
    if (!task || !newPage) return;
    // Merged with what other windows of this app wrote meanwhile: a whole-object write of this window's copy would
    // drop their entries, and their pages would open again after the next reload.
    widgetSeen.current = mergeSeen(widgetSeen.current, store.get("widgetSeen"), task.id, newPage.at);
    store.set("widgetSeen", JSON.stringify(widgetSeen.current));
    const safe = safeHref(newPage.url);
    if (!safe) return;
    const tab = instanceOf(task.id, "local-browser");
    const open = previewsRef.current[instKey(task.id, tab)];
    // Already showing this version (the agent's own message opened it a moment ago).
    if (open && !open.closed && open.url === safe && panelActiveRef.current === tab && (open.rev ?? 0) >= (newPage.rev ?? 0)) return;
    setPreviewFor(task.id, { label: newPage.label, url: safe, rev: newPage.rev }, tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, newPage?.url, newPage?.at]);
  // Settings beside the chat shares the right column with the panel: the one opened last shows, so opening a tab (a
  // key, a button, the agent) closes Settings. New task closes it too (it would take the whole window over New task).
  const besideOn = useRef(false);
  besideOn.current = settingsBeside && route.page === "settings";
  // What the column held at the last render: only a change counts (not the first render, and not a switch to another
  // task that has its panel open).
  const ownPanel = task ? panelTabs.get(task.id) : undefined;
  const rightWas = useRef({ task: task?.id, creating, browserOpen, ownPanel, panel });
  useEffect(() => {
    const was = rightWas.current;
    rightWas.current = { task: task?.id, creating, browserOpen, ownPanel, panel };
    if (!besideOn.current) return;
    const sameTask = was.task === task?.id;
    const opened = (creating && !was.creating) || (!!browserOpen && browserOpen !== was.browserOpen) || (sameTask && ((!!ownPanel?.open && ownPanel !== was.ownPanel) || (panel && !was.panel)));
    if (opened) setSettings(null);
  }, [task?.id, creating, browserOpen, ownPanel, panel, setSettings]);
  // ⇧⌘,: Settings beside the chat, or back to full screen; closed, it opens beside the chat.
  const toggleSettingsBeside = useCallback(() => {
    if (routeRef.current.page !== "settings") {
      setSettingsBeside(true);
      setSettings("behavior");
    } else setSettingsBeside(!settingsBeside);
  }, [settingsBeside, setSettingsBeside, setSettings]);
  /** Open a tool's tab on the open task, or give it the focus (the launcher, ⌘K, a button). */
  const openTool = useCallback((id: TabId) => {
    const t = openTaskRef.current;
    if (!t) return;
    setSide(false);
    changePanel(t, (s) => openTab(s, id));
  }, [changePanel]);
  // The side panel over the whole window, its tabs included (the expand button in the tab row, ⇧V; Esc ends it).
  const [panelFull, setPanelFull] = useState(false);
  const panelTabsRef = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || inOverlay(e)) return;
      if (e.key === "V" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && panelTabsRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setPanelFull((f) => !f);
      } else if (e.key === "Escape" && panelFull && !document.querySelector("dialog[open], .modal, .palette")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setPanelFull(false);
      }
    };
    const onToggle = () => panelTabsRef.current && setPanelFull((f) => !f);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener(PREVIEW_FULL, onToggle);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener(PREVIEW_FULL, onToggle);
    };
  }, [panelFull]);
  // A file path in the chat (inline code, md.tsx): opens in the open task's Files tab when it names a file of its folder.
  useEffect(() => {
    const on = (e: Event) => {
      const t = openTaskRef.current;
      const tk = t ? tasksRef.current.find((x) => x.id === t) : undefined;
      if (!tk || tk.incognito || (tk.place && tk.place !== "mac")) return;
      const { text, copied } = (e as CustomEvent<OpenFileDetail>).detail;
      const hit = chatPath(text, tk.cwd);
      if (!hit) return;
      e.preventDefault();
      // Only a file the folder really has opens: `task.id` or `example.com` look like file names too, and copy.
      api.files(tk.id, hit.path).then(
        (f) => {
          if (f.kind !== "file") return copied();
          const tab = instanceOf(tk.id, "files");
          openInFiles(instKey(tk.id, tab), hit.path, hit.line);
          openTool(tab);
        },
        () => copied(),
      );
    };
    window.addEventListener(OPEN_FILE_EVENT, on);
    return () => window.removeEventListener(OPEN_FILE_EVENT, on);
  }, [openTool, instanceOf]);
  /** A tool's key: closes its tab when it shows, else opens it or gives it the focus (of a tool open in several tabs:
   *  the one on screen, else the one shown last, else the first). */
  const toggleTool = useCallback((tool: Tool) => {
    const t = openTaskRef.current;
    if (!t) return;
    const shown = panelActiveRef.current;
    const id = instanceOf(t, tool);
    if (shown !== id) setSide(false);
    changePanel(t, (s) => toggleTab(s, id, shown));
  }, [changePanel, instanceOf]);
  /** "+" (the launcher): a new tab of the tool, also when one is open already; each tab keeps its own state. */
  const openNewTool = useCallback((tool: Tool) => {
    const t = openTaskRef.current;
    if (!t) return null;
    const id = nextInstance(panelAllRef.current.get(t) ?? panelDefault(t), tool);
    const key = instKey(t, id);
    // A number used before starts empty (its state went with its tab; this clears anything left over).
    if (instOf(id) > 1) {
      if (tool === "files") dropFiles(key);
      if (tool === "local-browser") setPreviews((p) => (p[key] ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== key)) : p));
    }
    // A new Local browser tab shows the task's pages and dev servers, to pick one.
    if (tool === "local-browser") setPreviewList(key, true);
    if (tool === "terminal") {
      openShell(id);
      return id;
    }
    setSide(false);
    changePanel(t, (s) => openTab(s, id));
    return id;
  }, [changePanel, panelDefault, setPreviewList, openShell]);
  // D / F: the Changes or Files tab (opens it, or closes it when it shows).
  const toggleSidePane = useCallback((kind: "changes" | "files") => {
    if (!task || task.incognito) return;
    if (denied(task, "terminal")) return;
    toggleTool(kind);
  }, [task, denied, toggleTool]);
  // ⌘\\ (and the header's button): the Details tab. While the To-dos show beside the task it hides them and shows
  // Details. The choice is also the default for tasks without a panel of their own (`panel`, kept per device).
  const togglePanel = useCallback(() => {
    const t = openTaskRef.current;
    // The side panel open: Details takes the column again (the side panel closes).
    if (t && panelOpenRef.current) {
      changePanel(t, hidePanel);
      setLauncher(false);
      setPanel(true);
      return;
    }
    if (t) setSide(false);
    setPanel(!panel || besideSettings || side);
  }, [changePanel, panel, besideSettings, side, setPanel]);
  // The agent's `ui` panel action: the open task's Details tab on or off.
  const uiPanelRef = useRef((show: boolean) => void show);
  uiPanelRef.current = (show: boolean) => {
    setPanel(show);
    const t = openTaskRef.current;
    if (!t) return;
    if (show) {
      setSide(false);
      changePanel(t, hidePanel);
    }
  };
  const showPreviewRef = useRef(showPreview);
  showPreviewRef.current = showPreview;
  // V: the Local browser tab. Shows the page again when it is open behind another tab; a closed page opens again.
  const togglePreview = useCallback(() => {
    if (!task) return;
    if (showPreview) return setPreviewFor(task.id, null, previewTab);
    // The agent's Settings page (issue #1127) opens again beside the chat.
    const section = settingsAsk ? settingsSection(settingsAsk.url) : null;
    if (section) {
      setSettingsBeside(true);
      return setSettings(section as SettingsId);
    }
    if (preview) return openTool(previewTab);
    // No page open: the list of the task's pages and dev servers, to open or start one.
    setPreviewList(previewKey, true);
    openTool(previewTab);
  }, [showPreview, preview, task, setPreviewFor, openTool, setPreviewList, previewTab, previewKey, settingsAsk, setSettings]);
  /** A tab's ×, or − for the tab on screen. The preview keeps its page for V, the terminal's session ends, and the
   *  browser closes on every task (it is one browser), as ⇧B does. */
  const closeToolTab = useCallback((id: TabId) => {
    const t = openTaskRef.current;
    if (id === "browser") {
      setBrowserOpen(null);
      if (t) changePanel(t, (s) => keepOnly(closeTab(s, "browser"), (x: TabId) => x !== "browser" && toolThereRef.current(x)));
      return;
    }
    if (!t) return;
    const tool = toolOf(id);
    if (tool === "local-browser") {
      setPreviewList(instKey(t, id), false);
      setPreviewFor(t, null, id);
    } else if (tool === "terminal") closeShell(t, id);
    else {
      if (tool === "details") setPanel(false);
      // Another Files tab's open files go with it (the first one keeps them for the next time, as before).
      if (tool === "files" && instOf(id) > 1) dropFiles(instKey(t, id));
      changePanel(t, (s) => keepOnly(closeTab(s, id), toolThereRef.current));
    }
  }, [changePanel, setPreviewFor, closeShell, setPreviewList, setPanel]);
  const closeActiveTab = useCallback(() => {
    if (panelActiveRef.current) closeToolTab(panelActiveRef.current);
  }, [closeToolTab]);
  const panelOpenRef = useRef(panelOpen);
  panelOpenRef.current = panelOpen;
  /** The panel's × at the right: the column goes, its tabs come back with the next open (+, a tool's key). */
  const hideTaskPanel = useCallback(() => {
    const t = openTaskRef.current;
    if (t) {
      // A panel with no tab of the task's own that shows only the docked browser (it shows on every task): hiding the
      // task's panel alone changed nothing on screen, so the × closes (parks) the browser too.
      const own = (panelAllRef.current.get(t) ?? panelDefault(t)).tabs.filter((id) => toolThereRef.current(id));
      if (!own.length) setBrowserOpen(null);
      changePanel(t, hidePanel);
    }
    setLauncher(false);
  }, [changePanel, panelDefault]);
  /** + (and ⌘K): the launcher. A closed panel opens first, with its tabs or, without any, the launcher in its middle. */
  const openLauncher = useCallback(() => {
    const t = openTaskRef.current;
    if (!t) return;
    if (panelOpenRef.current === "tabs") return setLauncher((v) => !v);
    setSide(false);
    changePanel(t, (s) => showPanel(keepOnly(s, toolThereRef.current)));
    // After the panel has drawn: focus the first tool of the launcher in its middle, else open the "+" menu.
    setTimeout(() => {
      const first = document.querySelector<HTMLButtonElement>(".rp-empty .rp-launch");
      if (first) first.focus();
      else setLauncher(true);
    }, 30);
  }, [changePanel]);
  /** ⇧⌘\\ (and the header's side panel button): the tabbed side panel on or off. Open, it takes Details' place;
   *  closed, Details comes back while it is on. */
  const toggleSidePanel = useCallback(() => {
    const t = openTaskRef.current;
    if (!t) return;
    if (panelOpenRef.current) return hideTaskPanel();
    setSide(false);
    changePanel(t, (s) => showPanel(keepOnly(s, toolThereRef.current)));
  }, [hideTaskPanel, changePanel]);

  // Live accesses (approved, still running): one ⌘K "End now" each (LiveAccess.tsx).
  const liveNow = useLiveAccesses();
  const prompts = useApprovalPrompts(server);
  const commands = useMemo(() => {
    // The open task's window: its own (⇧K), else the person's Compact at.
    const taskFull = task?.contextWindow ? task.contextWindow >= 1_000_000 : fullContext;
    const c: (PaletteCommand & { run: () => void; when?: boolean })[] = [
      {
        id: "new",
        label: tr("New chat"),
        group: "Chats",
        keys: "C",
        run: () => setCreating(true),
      },
      {
        id: "new-scheduled",
        label: tr("New scheduled chat"),
        group: "Chats",
        hint: tr("A chat that runs again every day, weekday, week or month"),
        run: newScheduled,
      },
      ...(flowsPage
        ? ([
            ["run", "Scheduled: run now", "R"],
            ["pause", "Scheduled: pause or resume", "P"],
            ["edit", "Scheduled: edit schedule", "S"],
            ["delete", "Scheduled: delete schedule", "⌫"],
          ] as [ScheduledAct, string, string][]).map(([a, label, keys]) => ({
            id: `scheduled-${a}`,
            label,
            group: "Scheduled",
            keys,
            hint: tr("The selected row"),
            run: () => window.dispatchEvent(new CustomEvent(SCHEDULED_ACT, { detail: a })),
          }))
        : []),
      // Projects (web/projects.ts): open one, start a task in one, fold or unfold them all in the sidebar.
      ...sidebarSort.projects.flatMap((p) => [
        { id: `project-open-${p.id}`, label: tr("Open project {project}", { project: p.name }), group: "Projects", run: () => go({ page: "project", id: p.id }) },
        { id: `project-new-${p.id}`, label: tr("New chat in {project}", { project: p.name }), group: "Projects", keys: route.page === "project" && route.id === p.id ? "C" : undefined, run: () => newProjectTask(p.name) },
      ]),
      ...(route.page === "project"
        ? [{ id: "project-settings", label: tr("Project settings"), group: "Projects", keys: "S", run: () => window.dispatchEvent(new Event(PROJECT_SETTINGS)) }]
        : []),
      ...(sidebarSort.sort === "folders" && sidebarSort.projects.length
        ? [
            { id: "projects-fold", label: tr("Fold all projects in the sidebar"), group: "Projects", run: () => setCollapsedProjects(() => new Set(sidebarSort.projects.map((p) => p.id))) },
            { id: "projects-unfold", label: tr("Unfold all projects in the sidebar"), group: "Projects", run: () => setCollapsedProjects(() => new Set()) },
          ]
        : []),
      {
        id: "todos",
        label: tr("To-dos (board and list)"),
        group: "Chats",
        keys: "G T",
        run: () => showTodos(),
      },
      // The To-dos page's filter (web/issues.ts `WHO`; F on the page steps through them): saved for the page, sent to
      // it when it shows already.
      ...WHO.map((w) => ({
        id: `todos-${w.id}`,
        label: tr(w.id === "mine" ? "To-dos: only mine" : "To-dos: everyone's"),
        group: "Chats",
        run: () => {
          store.set("issues:who", w.id);
          window.dispatchEvent(new CustomEvent(TODOS_WHO, { detail: w.id }));
          showTodos();
        },
      })),
      // The To-dos page's Display (web/issues.ts; D on the page opens it): ordering by one field (more keys in the
      // popover) and the grouping of the layout on screen, saved and sent to the page.
      {
        id: "todos-display",
        label: tr("To-dos: display options (layout, grouping, ordering)"),
        group: "Chats",
        keys: "D",
        hint: tr("On the To-dos page"),
        run: () => {
          showTodos();
          setTimeout(() => window.dispatchEvent(new Event(TODOS_DISPLAY)), 0);
        },
      },
      ...ORDER_FIELDS.map((o) => ({
        id: `todos-order-${o.id}`,
        label: tr("To-dos: order by {name}", { name: tr(o.name).toLowerCase() }),
        group: "Chats",
        run: () => {
          store.set("issues:orderBy", o.id);
          store.set("issues:orderDir", "asc");
          window.dispatchEvent(new CustomEvent(TODOS_ORDER, { detail: o.id }));
          showTodos();
        },
      })),
      ...GROUPINGS.map((g) => ({
        id: `todos-group-${g.id}`,
        label: g.id === "none" ? tr("To-dos: no grouping") : tr("To-dos: group by {name}", { name: tr(g.name).toLowerCase() }),
        group: "Chats",
        run: () => {
          // The layout on screen takes it (the board has no "no grouping": the list shows then).
          if (store.get("issues:view") === "board" && g.id !== "none") store.set("issues:boardBy", g.id);
          else (store.set("issues:listBy", g.id), store.set("issues:view", "list"));
          window.dispatchEvent(new CustomEvent(TODOS_GROUP, { detail: g.id }));
          showTodos();
        },
      })),
      ...DONE_WINDOWS.map((w) => ({
        id: `todos-done-${w.id}`,
        label: tr("To-dos: show done ones: {name}", { name: tr(w.hint) }),
        group: "Chats",
        // The person's own setting (`doneWindow`); the To-dos page reads it again when the service says it changed.
        run: () => {
          api.saveSettings({ doneWindow: w.id }).catch((e: Error) => flash(e.message));
          showTodos();
        },
      })),
      {
        id: "inbox",
        label: tr("Inbox: mail and chats"),
        group: "Chats",
        keys: "G M",
        when: inboxOn,
        run: () => showInbox(),
      },
      {
        id: "snippets",
        label: tr("Manage snippets"),
        group: "Chats",
        when: inboxOn && !inboxPage,
        run: () => runSnippet("manage"),
      },
      {
        id: "snippet-new",
        label: tr("New snippet"),
        group: "Chats",
        when: inboxOn && !inboxPage,
        run: () => runSnippet("new"),
      },
      {
        id: "new-todo",
        label: tr("New to-do"),
        group: "Chats",
        keys: "⇧T",
        run: () => window.dispatchEvent(new Event(NEW_TODO)),
      },
      {
        id: "side-todos",
        label: side ? tr("Hide the to-dos beside the chat") : tr("Show the to-dos beside the chat"),
        group: "View",
        keys: "⇧J",
        run: () => showSide(),
        when: !phone,
      },
      {
        id: "search",
        label: tr("Search chats"),
        group: "Chats",
        keys: "/",
        run: () => setTimeout(() => searchRef.current?.focus(), 0),
      },
      {
        id: "reply",
        label: tr("Write a reply"),
        group: "This chat",
        keys: "↵",
        when: !!task,
        run: openComposer,
      },
      {
        id: "quote",
        label: tr("Reply to a message"),
        group: "This chat",
        keys: "A",
        hint: tr("Quotes the agent's last message; ⌥↑ ⌥↓ pick another"),
        when: !!task,
        run: () => window.dispatchEvent(new Event(QUOTE_MSG)),
      },
      {
        id: "voice",
        label: tr("Record a voice message"),
        group: "This chat",
        when: !!task && has("voice", caps),
        run: () => window.dispatchEvent(new Event("taskdesk:voice")),
      },
      {
        id: "voice-retry",
        label: tr("Transcribe the voice message again"),
        group: "This chat",
        keys: "⌃⌥T",
        hint: tr("Its transcription failed: the recording is transcribed once more and the agent gets the text"),
        when: !!task && !!retryableVoice(events[task.id] ?? []),
        run: () => window.dispatchEvent(new Event(VOICE_RETRY)),
      },
      {
        id: "voice-cancel",
        label: tr("Cancel the transcription"),
        group: "This chat",
        keys: "⌃⌥X",
        hint: tr("The voice message stops transcribing; the agent gets the audio and the chat goes on"),
        when: !!task && !!cancelableVoice(events[task.id] ?? []),
        run: () => window.dispatchEvent(new Event(VOICE_CANCEL)),
      },
      {
        id: "remind",
        label: task?.remindAt ? tr("Change the reminder…") : tr("Remind me…"),
        group: "This chat",
        keys: "H",
        when: !!task && task.status !== "archived",
        run: () => !denied(task, "remind") && setRemind(true),
      },
      {
        id: "unremind",
        label: tr("Remove the reminder"),
        group: "This chat",
        when: !!task?.remindAt,
        run: () => void setReminder(null),
      },
      {
        id: "undo",
        label: tr("Undo"),
        group: "This chat",
        keys: "Z",
        when: true,
        run: () => void undo(),
      },
      {
        id: "archive",
        label: task?.status === "archived" ? tr("Unarchive") : task ? tr(archiveKey(task)) : tr("Archive##verb"),
        group: "This chat",
        keys: "E",
        when: !!task,
        run: () => void archive(),
      },
      {
        id: "stop",
        label: tr("Stop the agent"),
        group: "This chat",
        keys: "X",
        when: !!task?.busy,
        run: () => task && void stopTask(task),
      },
      {
        id: "resume",
        label: tr("Resume the agent"),
        group: "This chat",
        keys: "X",
        hint: tr("It goes on where it stopped"),
        when: !!task && canResume(task),
        run: () => task && void resumeTask(task),
      },
      {
        id: "start-now",
        label: tr("Start now on this server"),
        group: "This chat",
        keys: "S",
        hint: tr("It waits for room on the server or your computer"),
        when: !!task?.placeWait,
        run: () => task && void startNow(task),
      },
      {
        id: "steps",
        label: tr("Show or hide the steps"),
        group: "This chat",
        keys: "⌃ T",
        hint: tr("The agent's step list above the reply box"),
        when: !!task?.busy,
        run: () => window.dispatchEvent(new Event("taskdesk:steps")),
      },
      {
        id: "rewind",
        label: tr("Rewind…"),
        group: "This chat",
        keys: "⇧ R",
        hint: tr("Code, conversation or both"),
        when: !!task,
        run: () => window.dispatchEvent(new Event("taskdesk:rewind")),
      },
      {
        id: "context",
        label: taskFull ? tr("Context window: 400k for this chat") : tr("Context window: 1M for this chat"),
        group: "This chat",
        keys: "⇧ K",
        hint: taskFull ? tr("Compacts at 400k, uses less of the limits") : tr("Compacts only near 1M: more context, uses more of the limits"),
        when: devOn && !!task && !task.incognito && (task.provider ?? "claude") === "claude",
        run: () => task && void toggleContext(task),
      },
      {
        id: "side-chat",
        label: tr("New side chat"),
        group: "This chat",
        keys: "N",
        hint: tr("Another chat beside this one, as a tab: the sidebar keeps one row"),
        when: !!mainTask && !mainTask.channel && !mainTask.incognito && mainTask.status !== "archived",
        run: () => void newSideChat(),
      },
      {
        id: "side-next",
        label: tr("Next side chat"),
        group: "This chat",
        keys: "⇧ →",
        hint: tr("The tabs of this chat, wrapping around"),
        when: sideTabs.length > 0,
        run: () => stepSideChat(1),
      },
      {
        id: "side-prev",
        label: tr("Previous side chat"),
        group: "This chat",
        keys: "⇧ ←",
        when: sideTabs.length > 0,
        run: () => stepSideChat(-1),
      },
      {
        id: "pin",
        label: task && isPinned(task, pinWho()) ? tr("Unpin the chat") : tr("Pin the chat"),
        group: "This chat",
        keys: "I",
        hint: tr("Pinned chats stay on top of the list"),
        when: !!task && task.status !== "archived" && !task.channel,
        run: () => task && void setPinned(task, !isPinned(task, pinWho())),
      },
      ...(task && isPriority(task)
        ? [
            {
              id: "priority-off",
              label: tr("Priority off"),
              group: "This chat",
              keys: "⇧ X",
              hint: priorityLeft(task) ? tr("{time} left", { time: priorityLeft(task) ?? "" }) : tr("Until you turn it off"),
              when: true,
              run: () => void setPriority(task, false),
            },
          ]
        : PRIORITY_CHOICES.map((c, i) => ({
            id: `priority-${c.minutes}`,
            label: tr("Priority: {choice}", { choice: lang === "de" ? tr(c.label) : c.label.toLowerCase() }),
            group: "This chat",
            keys: i === 0 ? "⇧ X" : undefined,
            hint: tr("Pinned at the top, its questions pop up over other chats"),
            when: !!task,
            run: () => task && void setPriority(task, true, c.minutes),
          }))),
      {
        id: "compact",
        label: tr("Compact the chat"),
        group: "This chat",
        keys: "⇧ C",
        hint: task?.busy ? tr("The agent is working: compact it when it is done") : tr("The agent summarizes the conversation and goes on from the summary"),
        when: !!task && !task.incognito && providerCan(task.provider, "compact"),
        run: () => task && void compactTask(task),
      },
      {
        id: "run-now",
        label: tr("Run the scheduled chat now"),
        group: "This chat",
        keys: "⇧ F",
        hint: task?.busy ? tr("The agent is working: run it when this turn has ended") : tr("The next scheduled run starts at once, without its gate; the schedule stays"),
        when: !!task?.workflow?.jobs.length && isMine(task),
        run: () => task && runNextNow(task),
      },
      {
        id: "pause-runs",
        label: task?.workflow?.jobs.every((j) => j.paused) ? tr("Resume the scheduled runs") : tr("Pause the scheduled runs"),
        group: "This chat",
        keys: "⇧ Z",
        hint: task?.workflow?.jobs.every((j) => j.paused) ? tr("They run on their schedule again") : tr("No runs until you resume them; the schedule stays"),
        when: !!task?.workflow?.jobs.length && isMine(task),
        run: () => task && toggleAllJobs(task),
      },
      ...(task && isMine(task) && (task.workflow?.jobs.length ?? 0) > 1
        ? task.workflow!.jobs.flatMap((j) => [
            { id: `run-job-${j.id}`, label: tr("Run now: {cron}", { cron: j.cron }), group: "This chat", hint: j.prompt.slice(0, 80), run: () => runJobNow(task, j) },
            { id: `pause-job-${j.id}`, label: tr(j.paused ? "Resume: {cron}" : "Pause: {cron}", { cron: j.cron }), group: "This chat", hint: j.prompt.slice(0, 80), run: () => toggleJob(task, j) },
          ])
        : []),
      {
        id: "unschedule",
        label: tr("End this schedule"),
        group: "This chat",
        hint: tr("No more runs"),
        when: !!task?.workflow?.jobs.length,
        run: () =>
          task &&
          !denied(task, "schedule") &&
          void mutate(task.id, patches.unschedule(), () => api.action(task.id, "unschedule")).then(
            () => flash(tr("Schedule ended.")),
            (e) => flash((e as Error).message),
          ),
      },
      {
        id: "links",
        label: tr("Open a link…"),
        group: "This chat",
        keys: "L",
        when: !!task,
        run: () => setLinkPicker(true),
      },
      {
        id: "forget-link-choice",
        label: tr("Ask again where links open"),
        group: "This chat",
        when: server,
        run: () => {
          forgetLinkChoice();
          flash(tr("Links ask again where to open."));
        },
      },
      {
        id: "artifact",
        label: tr("Local browser"),
        group: "This chat",
        keys: "V",
        when: !!task,
        run: () => togglePreview(),
      },
      {
        id: "changes",
        label: tr("Changes: the folder's uncommitted diff"),
        group: "This chat",
        keys: "D",
        when: devOn && !!task && !task.incognito,
        run: () => toggleSidePane("changes"),
      },
      {
        id: "files",
        label: tr("Files of the chat folder"),
        group: "This chat",
        keys: "F",
        when: !!task && !task.incognito,
        run: () => toggleSidePane("files"),
      },
      {
        id: "preview-full",
        label: tr("Side panel: full screen"),
        group: "This chat",
        keys: "⇧ V",
        hint: tr("Esc goes back next to the chat"),
        when: !!panelOpen,
        run: () => window.dispatchEvent(new Event(PREVIEW_FULL)),
      },
      {
        id: "reset-widths",
        label: tr("Reset column widths"),
        group: "Taskdesk",
        hint: tr("Sidebar, details panel and local browser back to their default width"),
        run: () => {
          resetWidths();
          flash(tr("Column widths reset."));
        },
      },
      {
        id: "pick",
        label: tr("Pick an element in the local browser"),
        group: "This chat",
        keys: "P",
        when: !!task && showPreview && (inElectron || !!(preview && (isFilePreview(preview.url) || routeLink(preview.url, { mesh: false, hosts: [location.hostname] }).kind === "share"))),
        run: () => window.dispatchEvent(new Event(ELEMENT_PICK)),
      },
      {
        id: "preview-shot",
        label: tr("Screenshot of the local browser"),
        group: "This chat",
        keys: "⇧⌘S",
        when: !!task && showPreview && (inElectron || !!(window as Window & { taskdeskApp?: { capture?: unknown } }).taskdeskApp?.capture),
        run: () => window.dispatchEvent(new Event(PREVIEW_SHOT)),
      },
      {
        id: "dev-restart",
        label: tr("Restart the local browser's dev server"),
        group: "This chat",
        keys: "⌥⇧R",
        hint: tr("The project dev server this page belongs to"),
        when: !!task && showPreview && !task.incognito,
        run: () => window.dispatchEvent(new Event(DEV_RESTART)),
      },
      {
        id: "terminal",
        label: "Terminal",
        group: "This chat",
        keys: "T",
        when: devOn && !!task && !task.incognito,
        run: () => void openShell(),
      },
      {
        id: "model",
        label: tr("Model…"),
        group: "This chat",
        keys: "⌘ ⇧ M",
        when: !!task,
        hint: task ? models.taskLabel(task) : undefined,
        // The picker lives in the reply box: open it first, then the picker once it is there.
        run: () => { if (denied(task, "model")) return; openComposer(); setTimeout(() => window.dispatchEvent(new Event(OPEN_MODEL_PICKER)), 50); },
      },
      {
        id: "effort",
        label: tr("Reasoning…"),
        group: "This chat",
        keys: "⌘ ⇧ E",
        hint: task ? tr(triggerDetail(optionsOf(models.models, models.providers, { provider: task.provider || "claude", model: task.model }), task.traits) || "Default") : undefined,
        when: !!task && optionsOf(models.models, models.providers, { provider: task.provider || "claude", model: task.model }).length > 0,
        // The picker lives in the reply box: open it first, then the picker once it is there.
        run: () => { if (denied(task, "model")) return; openComposer(); setTimeout(() => window.dispatchEvent(new Event(OPEN_MODEL_EFFORT)), 50); },
      },
      {
        id: "place",
        label: task ? tr("Run on…") : tr("Places…"),
        group: task ? "This chat" : "Taskdesk",
        keys: "⇧ P",
        hint: tr("{place} or another machine", { place: tr(here()) }),
        // An incognito task stays in its box.
        when: !task?.incognito && placesShown,
        run: () => (task ? !(!isMine(task) && denied(task, "place")) && setPlacesOpen(true) : setSettings("places")),
      },
      {
        id: "handover",
        label: task?.ownerOffer ? tr("Cancel handover offer") : tr("Hand over to…"),
        group: "This chat",
        keys: "⇧ L",
        hint: tr("Another person takes the chat over once they accept"),
        when: !!task && isMultiplayer() && handoverShown(task, myId()),
        run: () => window.dispatchEvent(new Event(HANDOVER_EVENT)),
      },
      {
        id: "rename",
        label: tr("Rename"),
        group: "This chat",
        when: !!task,
        run: () =>
          !denied(task, "rename") &&
          document.querySelector<HTMLButtonElement>(".title-btn")?.click(),
      },
      {
        id: "export-markdown",
        label: tr("Export as Markdown"),
        group: "This chat",
        keys: "M",
        hint: tr("Title, folder, messages, cards and done summaries"),
        when: !!task,
        run: () => task && void exportMarkdown(task),
      },
      {
        id: "browser",
        label: server ? tr("Server browser") : tr("Taskdesk Chrome…"),
        group: "Taskdesk",
        keys: "⇧ B",
        when: has("browser", caps),
        hint: server ? tr("Watch and use the server's Chrome") : tr("Send a login to the server"),
        run: () => setBrowserOpen({ url: task && isMine(task) ? openBrowserAsk(task, events) : undefined }),
      },
      ...(server && dockable
        ? [
            {
              id: "browser-dock",
              label: browserDock ? tr("Server browser: full screen") : tr("Server browser: docked"),
              group: "Taskdesk",
              keys: "⇧ V",
              hint: tr("While it is open"),
              run: () => {
                setBrowserDock(!browserDock);
                setBrowserOpen((b) => b ?? { url: task && isMine(task) ? openBrowserAsk(task, events) : undefined });
              },
            },
          ]
        : []),
      ...(phone
        ? []
        : [
            { id: "sidebar", label: sideOff ? tr("Show sidebar") : tr("Hide sidebar"), group: "View", keys: "⌘ B", run: toggleSide },
            { id: "nav-back", label: tr("Back"), group: "View", keys: "⌘ [", run: () => navGo(-1) },
            { id: "nav-forward", label: tr("Forward"), group: "View", keys: "⌘ ]", run: () => navGo(1) },
          ]),
      {
        id: "panel",
        label: detailsShown ? tr("Hide details") : tr("Show details"),
        group: "View",
        keys: "⌘ \\",
        run: togglePanel,
      },
      {
        id: "side-panel",
        label: panelOpen ? tr("Hide the side panel") : tr("Show the side panel"),
        group: "View",
        keys: "⇧ ⌘ \\",
        hint: tr("Local browser, changes, files, terminal and more in tabs; Details shows while it is closed"),
        when: !!task && !creating,
        run: toggleSidePanel,
      },
      {
        id: "panel-launcher",
        label: tr("Open a tool in the side panel…"),
        group: "View",
        keys: "+",
        hint: tr("Local browser, server browser, changes, files, terminal"),
        when: !!task && !creating,
        run: openLauncher,
      },
      {
        id: "panel-close-tab",
        label: tr("Close the side panel's tab"),
        group: "View",
        keys: "−",
        when: !!panelActive,
        run: closeActiveTab,
      },
      {
        id: "panel-hide",
        label: tr("Close the side panel"),
        group: "View",
        hint: tr("Its tabs come back with the next tool you open"),
        when: !!panelOpen && !!task && !creating,
        run: hideTaskPanel,
      },
      ...TABS.filter((t) => t.id !== "working" || workingTab).map((t) => ({
        id: `tab-${t.id}`,
        label: tr("Go to {tab}", { tab: tr(tabName(t.id)) }),
        group: "View",
        keys: `⌘ ${TABS.indexOf(t) + 1}`,
        run: () => switchTab(t.id),
      })),
      {
        id: "next",
        label: tr("Next chat"),
        group: "View",
        keys: "J",
        run: () => move(1),
      },
      {
        id: "prev",
        label: tr("Previous chat"),
        group: "View",
        keys: "K",
        run: () => move(-1),
      },
      ...(server
        ? [
            {
              id: "passwords",
              label: tr("Passwords: your vaults, import, logins for agents…"),
              group: "Taskdesk",
              keys: "G P",
              run: () => setSettings("passwords"),
            },
            {
              id: "vault-new",
              label: tr("New vault"),
              group: "Taskdesk",
              hint: tr("A vault of your own on this server (Settings › Passwords and keys, N there)"),
              run: () => (setSettings("passwords"), vaultAction("new")),
            },
            {
              id: "vault-import",
              label: tr("Import passwords"),
              group: "Taskdesk",
              hint: tr("An export file of another password manager (Settings › Passwords and keys, I there)"),
              run: () => (setSettings("passwords"), vaultAction("import")),
            },
            ...(switchNote
              ? [
                  {
                    id: "vault-switch",
                    label: tr("Security switch for {host}", { host: computerLabel(switchNote.computer) }),
                    group: "Taskdesk",
                    hint: tr("The one-time switch of its passwords' key to the Secure Enclave, bound to Taskdesk's signed helper: Touch ID there, then pair your phone again"),
                    run: () => openSwitch(switchNote.computer),
                  },
                ]
              : []),
            {
              id: "vault-computer",
              label: tr("Set up this computer for passwords"),
              group: "Taskdesk",
              hint: tr("Its own key for your vaults, approves with Touch ID; linked with your phone, both show the same vaults (Settings › Passwords and keys, C there)"),
              run: () => (setSettings("passwords"), vaultAction("computer")),
            },
          ]
        : []),
      {
        id: "secrets",
        label: tr("Keys (secrets): API keys and tokens for agents, connectors and models…"),
        group: "Taskdesk",
        keys: "G K",
        run: () => setSettings("secrets"),
      },
      {
        id: "secret-new",
        label: tr("New key"),
        group: "Taskdesk",
        hint: tr("An API key or token your agents use (Settings › Passwords and keys › Keys, N there)"),
        run: () => newSecret(),
      },
      {
        id: "memory",
        label: tr("Memory: what agents remember about you…"),
        group: "Taskdesk",
        hint: undefined,
        run: () => setSettings("memory"),
      },
      {
        id: "voice-settings",
        label: tr("Voice: how your speech becomes text…"),
        group: "Taskdesk",
        hint: undefined,
        run: () => setSettings("voice"),
      },
      {
        id: "usage",
        label: tr("AI cost: what the AI work costs…"),
        group: "Taskdesk",
        keys: "⇧ Y",
        hint: undefined,
        run: () => setSettings("usage"),
      },
      {
        id: "care",
        label: tr("Care: updates, repairs and reports…"),
        group: "Taskdesk",
        hint: tr("How Taskdesk keeps itself healthy: updates, failures repaired at once, the nightly care, reports to the Taskdesk project"),
        run: () => setSettings("care"),
      },
      {
        id: "account",
        label: tr("AI providers…"),
        group: "Taskdesk",
        keys: "⇧ A",
        hint: models.use ? models.label(models.use) : account?.code?.email,
        run: () => setAccounts(true),
      },
      {
        id: "connectors",
        label: tr("Connectors…"),
        group: "Taskdesk",
        keys: "⇧ M",
        hint: accessNeeds.connectors ? tr("{n} need you", { n: accessNeeds.connectors }) : mp ? undefined : tr("Per folder"),
        run: () => setConnectors(true),
      },
      {
        id: "connector-github",
        label: tr("GitHub: sign-in and repositories…"),
        group: "Taskdesk",
        hint: tr("The GitHub row of Connectors: its GitHub App and the repositories agents may use"),
        run: () => setSettings("connector-github"),
      },
      {
        id: "github-sign-out",
        label: tr("GitHub: Sign out…"),
        group: "Taskdesk",
        hint: tr("Opens Settings › GitHub with Sign out ready: two clicks sign out"),
        // Never signs out by itself: it only opens the page and puts the focus on the button (once the login is known).
        run: () => {
          setSettings("connector-github");
          let tries = 0;
          const focus = () => {
            const b = document.querySelector<HTMLButtonElement>('[data-testid="gh-sign-out"]');
            if (b) b.focus();
            else if (++tries < 30) setTimeout(focus, 100);
          };
          setTimeout(focus, 0);
        },
      },
      ...(mp
        ? [
            {
              id: "connector-level",
              label: tr("Connector level…"),
              group: "Taskdesk",
              keys: "⇧ M, L",
              hint: tr("Fills at once, Asks you or Never for agents"),
              run: () => {
                setLoginsLevel(true);
                setSettings("logins");
              },
            },
          ]
        : []),
      ...(server
        ? [
            {
              id: "mac",
              label: tr("Your computer…"),
              group: "Taskdesk",
              keys: "⇧ D",
              hint: tr("Connect it, what ran"),
              run: () => setMacOpen(true),
            },
            {
              id: "import-computer",
              label: tr("Import from your computer"),
              group: "Taskdesk",
              keys: "⇧ D, I",
              hint: tr("Connectors, keys, memory and rules"),
              run: () => setSettings("import"),
            },
            {
              id: "mac-log",
              label: tr("What ran on my computer"),
              group: "Taskdesk",
              keys: "⇧ D, W",
              hint: tr("Commands and actions of your agents"),
              run: () => (openMacLog(), setMacOpen(true)),
            },
            {
              id: "closing-computer",
              label: tr("I'm closing my computer"),
              group: "Taskdesk",
              keys: "⇧ D, C",
              hint: tr("Its chats push their work and go on here"),
              run: () => {
                api
                  .macClosing()
                  .then((r) => flash(closingText(r, "computer")))
                  .catch((e) => flash((e as Error).message));
              },
            },
            {
              id: "mac-auto",
              label: macPage?.side === "server" && macPage.auto.on ? tr("Ask before running on my computer") : tr("Run on my computer without asking"),
              group: "Taskdesk",
              keys: "⇧ D, A",
              hint: macPage?.side === "server" && macPage.auto.on ? tr("Now: runs without asking") : tr("Now: asks on a card"),
              run: () => {
                const on = !(macPage?.side === "server" && macPage.auto.on);
                api
                  .macAuto(on)
                  .then(() => refreshMac())
                  .then(() => flash(on ? tr("Your computer runs your agents' commands without asking now (⇧D to change).") : tr("Commands for your computer ask on a card again.")))
                  .catch((e) => flash((e as Error).message));
              },
            },
            ...(macPage?.side === "server" && macPage.guard?.setOnMac
              ? [
                  {
                    id: "mac-guard",
                    label: macPage.guard.on ? tr("Turn the Computer guard off…") : tr("Turn the Computer guard on…"),
                    group: "Taskdesk",
                    hint: tr("Unlock on the computer"),
                    run: () => {
                      const on = !(macPage.side === "server" && macPage.guard?.on);
                      flash(tr("Confirm on your computer (fingerprint, face or password)…"));
                      api
                        .macGuard(on)
                        .then(() => refreshMac())
                        .then(() => flash(on ? tr("Computer guard is on.") : tr("Computer guard is off.")))
                        .catch((e) => flash((e as Error).message));
                    },
                  },
                  ...(macPage.guard.paired
                    ? [
                        {
                          id: "mac-guard-forget",
                          label: tr("Forget the paired phone…"),
                          group: "Taskdesk",
                          hint: tr("Unlock on the computer"),
                          run: () => {
                            flash(tr("Confirm on your computer (fingerprint, face or password)…"));
                            api
                              .macGuardForget()
                              .then(() => refreshMac())
                              .then(() => flash(tr("Your computer forgot the phone.")))
                              .catch((e) => flash((e as Error).message));
                          },
                        },
                      ]
                    : []),
                ]
              : []),
          ]
        : []),
      ...(mp
        ? [
            ...(onlyMine
              ? []
              : [
                  {
                    id: "who",
                    label: who === "all" ? tr("Show only my chats") : tr("Show everyone's chats"),
                    group: "View",
                    keys: "O",
                    run: () => setWho((w) => nextWho(w)),
                  },
                ]),
            {
              id: "only-mine",
              label: onlyMine ? tr("Only my chats: turn off") : tr("Only my chats: turn on"),
              group: "View",
              keys: "⇧ O",
              hint: tr("Hides Mine / Everyone"),
              run: toggleOnlyMine,
            },
          ]
        : []),
      {
        id: "add-provider",
        label: tr("Add a provider…"),
        hint: tr("Claude, Google Antigravity, OpenAI Codex, OpenRouter, Ollama, LM Studio, Kiro, Cursor, Gemini CLI and other coding agents"),
        group: "Taskdesk",
        // The wizard at once; in Settings › AI providers (⇧A) A opens the same.
        keys: "⇧ A, A",
        run: () => setAddingProvider(true),
      },
      {
        id: "update",
        label: updateReady ? tr("Load the new version") : appUpdate ? tr("Restart to update") : tr("Update Taskdesk"),
        group: "Taskdesk",
        when: updateReady || !!macUpdater() || srvUpdater,
        keys: "⇧ U",
        hint: updateReady ? tr("Ready to load") : appUpdate ? tr("The desktop app's new version is downloaded") : undefined,
        run: updateNow,
      },
      // The saved servers (ServerSwitch.tsx): switch to each other one (⌥⌘1 – ⌥⌘9), add one; G S lists only these.
      ...serverCommands(servers, tr),
      {
        id: "server-pick",
        label: tr("Switch server…"),
        hint: tr("Your saved servers"),
        group: "Servers",
        keys: SERVER_PICK_KEY,
        when: servers.list.length > 1,
        run: () => setServerPick(true),
      },
      ...(["economy", "balanced", "quality"] as const).map((m) => ({
        id: `route-${m}`,
        label: tr("Automatic leans to {mode}", { mode: tr(`${m[0].toUpperCase()}${m.slice(1)}`) }),
        group: "Taskdesk",
        hint: m === "economy" ? tr("More chats on the fast model") : m === "quality" ? tr("Every chat on the strong model") : tr("The fast model only when sure"),
        run: () =>
          api
            .saveSettings({ routeMode: m })
            .then(() => flash(tr("Automatic: {mode}.", { mode: tr(`${m[0].toUpperCase()}${m.slice(1)}`) })))
            .catch((e) => flash((e as Error).message)),
      })),
      ...(["order", "room"] as const).map((by) => ({
        id: `fallback-${by}`,
        label: by === "order" ? tr("Next provider: your order") : tr("Next provider: most room left"),
        group: "Taskdesk",
        hint: by === "order" ? tr("Automatic and limits go to your subscriptions in your order (O in ⇧A)") : tr("Automatic and limits go to the subscription with the most usage left (O in ⇧A)"),
        run: () =>
          api
            .saveSettings({ fallback: { by } })
            .then(() => flash(by === "order" ? tr("Next provider: your order.") : tr("Next provider: most room left.")))
            .catch((e) => flash((e as Error).message)),
      })),
      {
        id: "auto-next",
        label: autoNext ? tr("Open the next chat after a decision: off") : tr("Open the next chat after a decision: on"),
        group: "Taskdesk",
        hint: tr("Straight on to the next chat that needs you"),
        run: toggleAutoNext,
      },
      {
        id: "needs-you-sound",
        label: soundOn ? tr("Sound when a chat needs you: off") : tr("Sound when a chat needs you: on"),
        group: "Taskdesk",
        hint: tr("A sound when a chat lands in Needs you; pick it in Settings › Profile"),
        run: toggleSound,
      },
      {
        id: "key-hints",
        label: keyHints ? tr("Shortcut hints: off") : tr("Shortcut hints: on"),
        group: "Taskdesk",
        hint: tr("After a click on a main action, now and then its key"),
        run: toggleKeyHints,
      },
      ...(server && macPage?.side === "server" && (macPage.macs?.length || macPage.paired)
        ? USE_MAC.map(([m, label, hint]) => ({
            id: `use-mac-${m}`,
            label: tr("Use my computer for chats: {choice}", { choice: tr(label) }),
            group: "Taskdesk",
            keys: "⇧ D, U",
            hint: tr(hint),
            run: () =>
              api
                .saveSettings({ useMac: m })
                .then(() => flash(tr("Use my computer for chats: {choice}.", { choice: tr(label) })))
                .catch((e) => flash((e as Error).message)),
          }))
        : []),
      ...(server && macPage?.side === "server" && (macPage.macs?.length || macPage.paired)
        ? [
            ...([
              ["more", 1, "Chats on my computer at once: more", "Its CPU and memory are checked too"],
              ["fewer", -1, "Chats on my computer at once: fewer", "At least 1"],
            ] as const).map(([id, by, label, hint]) => ({
              id: `mac-tasks-${id}`,
              label: tr(label),
              group: "Taskdesk",
              keys: by > 0 ? "⇧ D, +" : "⇧ D, −",
              hint: tr(hint),
              run: () =>
                api
                  .settings()
                  .then((v) => {
                    const n = v.macTasks === null ? MAC_TASKS.default : Math.min(MAC_TASKS.max, Math.max(MAC_TASKS.min, (v.macTasks ?? MAC_TASKS.default) + by));
                    return api.saveSettings({ macTasks: n }).then(() => flash(tr("Chats on my computer at once: {n}.", { n })));
                  })
                  .catch((e) => flash((e as Error).message)),
            })),
            {
              id: "mac-no-task-limit",
              label: tr("Chats on my computer at once: no limit"),
              group: "Taskdesk",
              keys: "⇧ D, 0",
              hint: tr("No limit on the number of chats; its CPU and memory are still checked"),
              run: () =>
                api
                  .saveSettings({ macTasks: null })
                  .then(() => flash(tr("Chats on my computer at once: no limit.")))
                  .catch((e) => flash((e as Error).message)),
            },
          ]
        : []),
      {
        id: "smart-order",
        label: smartOrder ? tr("Smart order of Needs you: off") : tr("Smart order of Needs you: on"),
        group: "Taskdesk",
        hint: tr("Quietly puts the most important chats at the top"),
        run: () => {
          const on = !smartOrder;
          record(tr(on ? "{name} on" : "{name} off", { name: tr("Sort by urgency") }), () => (setSmartOrder(!on), api.saveSettings({ smartOrder: !on })));
          setSmartOrder(on);
          api.saveSettings({ smartOrder: on }).then(() => flash(on ? tr("Smart order on.") : tr("Smart order off."))).catch((e) => { setSmartOrder(!on); flash((e as Error).message); });
        },
      },
      {
        id: "names-app-language",
        label: namesInAppLang ? tr("Chat names in the app's language: off") : tr("Chat names in the app's language: on"),
        group: "Taskdesk",
        hint: tr("Off: the language the chat is written in"),
        run: toggleNamesInAppLang,
      },
      {
        id: "working-tab",
        label: workingTab ? tr("Show working chats separately: off") : tr("Show working chats separately: on"),
        group: "View",
        hint: tr("Off: working chats below Needs you"),
        run: toggleWorkingTab,
      },
      {
        id: "same-task",
        label: sameTask ? tr("Follow-ups in the same chat: off") : tr("Follow-ups in the same chat: on"),
        group: "Taskdesk",
        hint: tr("No splits, no new-chat buttons"),
        run: toggleSameTask,
      },
      {
        id: "quiet-fyi",
        label: quietFyi ? tr("Scheduled runs decide what needs you: off") : tr("Scheduled runs decide what needs you: on"),
        group: "Taskdesk",
        hint: tr("Low-impact reports of scheduled chats and Bots stay out of Needs you"),
        run: toggleQuietFyi,
      },
      // One command per sidebar row: hide it, or show it again (web/sidehide.ts). Not `side-…`: that is the side
      // pane's (side-todos, side-chat), and a second command with the same id shows twice in ⌘K and runs the other one.
      ...SIDE_ROWS.map((row) => {
        const hidden = sideHidden.includes(row);
        const name = tr(SIDE_ROW_NAME[row]);
        return {
          id: `sidebar-${row}`,
          label: hidden ? tr("Sidebar: show {name}", { name }) : tr("Sidebar: hide {name}", { name }),
          group: "Taskdesk",
          hint: hidden ? tr("Brings the row back into the sidebar") : tr("Its page still opens with its keys"),
          run: () => hideSideRow(row, !hidden),
        };
      }),
      {
        id: "show-bots",
        label: showBots ? tr("Bots: off") : tr("Bots: on"),
        group: "Taskdesk",
        hint: tr("Show or hide Bots for you"),
        run: toggleShowBots,
      },
      {
        id: "voice-input",
        label: voiceOn ? tr("Voice input: off") : tr("Voice input: on"),
        group: "Taskdesk",
        hint: tr("The mic, hold fn and the phone's mic, for you"),
        run: toggleVoice,
      },
      {
        id: "clipboard",
        label: clipboardOn ? tr("Agents may use the clipboard: off") : tr("Agents may use the clipboard: on"),
        group: "Taskdesk",
        hint: tr("Agents put text into your clipboard on the device you use, for you"),
        run: toggleClipboard,
      },
      {
        id: "bring-front",
        label: bringToFront ? tr("Bring to front when needed: off") : tr("Bring to front when needed: on"),
        group: "Taskdesk",
        hint: undefined,
        when: inElectron,
        run: toggleBringToFront,
      },
      {
        id: "awake",
        label: keepAwake ? tr("Keep awake: off") : tr("Keep awake: on"),
        group: "Taskdesk",
        when: !server,
        keys: "⇧ W",
        hint: tr("No sleep while a chat works"),
        run: toggleAwake,
      },
      {
        id: "fix-system",
        label: server ? tr("Free up this server") : tr("Free up this computer"),
        group: "Taskdesk",
        hint: tr("An agent finds the cause"),
        when: !!sys && (sys.low || !!sys.saveError || sys.memLow || sys.cpuHigh) && amAdmin(),
        run: fixSystem,
      },
      {
        id: "notify",
        label: tr("Browser notifications: on"),
        group: "Taskdesk",
        hint: tr("When a chat needs you"),
        when: !inElectron && !notifyOn && canNotify() === "ask",
        run: () =>
          void Notification.requestPermission().then((p) => {
            setNotifyOn(p === "granted");
            flash(p === "granted" ? tr("Notifications on: you hear from Taskdesk when a chat needs you.") : tr("Notifications are blocked in this browser's site settings."));
          }),
      },
      {
        id: "get-apps",
        label: tr("Show Set up in the sidebar"),
        group: "Taskdesk",
        keys: undefined,
        when: !setupShown && (showSetup(setupList) || appRows.length > 0),
        hint: tr("Shows the Set up item in the sidebar again: open setup steps, the desktop app and the phone app"),
        run: () => {
          const was = appsClosed;
          record(tr("Showed Set up in the sidebar"), () => (setAppsClosed(was), setSetupForced(false), api.saveSettings({ appsBoxClosed: was })));
          setAppsClosed(false);
          setSetupForced(true);
          void api.saveSettings({ appsBoxClosed: false }).catch(() => {});
        },
      },
      {
        id: "install-mac-app",
        label: tr("Install the desktop app"),
        group: "Taskdesk",
        keys: undefined,
        when: !(window as Window & { taskdeskApp?: unknown }).taskdeskApp && appsToShow(setupList, false).includes("desktop"),
        hint: tr("An agent installs and opens it"),
        run: installMacApp,
      },
      {
        // Extra usage and free limit resets have no API: they are on claude.ai's usage page (default browser).
        id: "claude-more-usage",
        label: tr("Get more Claude usage…"),
        group: "AI",
        keys: undefined,
        // Only with a working Claude account: Taskdesk points no one to one provider's site.
        when: models.providers.some((p) => p.id === "claude" && p.ready),
        hint: tr("claude.ai › Settings › Usage: extra usage and limit resets"),
        run: () => void window.open("https://claude.ai/settings/usage", "_blank", "noreferrer"),
      },
      {
        id: "star-taskdesk",
        label: tr("Star Taskdesk on GitHub"),
        group: "Taskdesk",
        run: () => void window.open("https://github.com/taskdeskdev/taskdesk", "_blank", "noreferrer"),
      },
      {
        id: "report-bug",
        label: task ? tr("Report a bug in this chat…") : tr("Report a bug…"),
        group: "Taskdesk",
        keys: "⇧ Q",
        when: true,
        hint: tr("To the Taskdesk team, with a screenshot and the error; masked"),
        run: () => void openReport({ task: task?.id ?? null }),
      },
      {
        id: "share-idea",
        label: tr("Share an idea with the Taskdesk team…"),
        group: "Taskdesk",
        keys: undefined,
        when: true,
        hint: undefined,
        run: () => void openReport({ kind: "idea" }),
      },
      {
        id: "bug-offers",
        label: bugOffers === false ? tr("Turn bug report offers on") : tr("Turn bug report offers off"),
        group: "Taskdesk",
        keys: undefined,
        when: true,
        hint: tr("Taskdesk asks to report an error to the Taskdesk team when it hits one"),
        run: () => void toggleBugOffers(),
      },
      {
        id: "pair-iphone",
        label: tr("Connect phone…"),
        group: "Taskdesk",
        keys: "⇧ I",
        when: has("iphone", caps),
        hint: undefined,
        run: () => setPairOpen(true),
      },
      {
        id: "add-person",
        label: tr("Add a person to this server…"),
        group: "Taskdesk",
        keys: undefined,
        when: mp && !!me?.admin,
        hint: tr("Settings › Team: a new person gets their own chats, keys and connectors"),
        run: () => setSettings("people"),
      },
      // Settings › Environments' Add menu and its map full size (web/Environments.tsx takes the action once it is open).
      {
        id: "env-phone",
        label: tr("Environments: Add phone"),
        group: "Taskdesk",
        keys: undefined,
        when: !!caps.mesh || has("iphone", caps),
        hint: tr("Pair the phone app with a code (P on Settings › Environments)"),
        run: () => (setSettings("places"), environmentsAction("phone")),
      },
      {
        id: "env-computer",
        label: tr("Environments: Add computer"),
        group: "Taskdesk",
        keys: undefined,
        when: !!caps.mesh,
        hint: tr("An invite code for the desktop app on another computer (C on Settings › Environments)"),
        run: () => (setSettings("places"), environmentsAction("computer")),
      },
      {
        id: "env-server",
        label: tr("Environments: Add server"),
        group: "Taskdesk",
        keys: undefined,
        when: servers.available,
        hint: tr("Join a Taskdesk server (S on Settings › Environments)"),
        run: () => (setSettings("places"), environmentsAction("server")),
      },
      {
        id: "env-ssh",
        label: tr("Environments: Add SSH environment"),
        group: "Taskdesk",
        keys: undefined,
        when: placesShown && amAdmin(),
        hint: tr("A machine you reach with SSH (A on Settings › Environments)"),
        run: () => (setSettings("places"), environmentsAction("ssh")),
      },
      {
        id: "env-map",
        label: tr("Environments: Show the map full size"),
        group: "Taskdesk",
        keys: undefined,
        hint: tr("Your devices and the Taskdesk network as a map (F on Settings › Environments)"),
        run: () => (setSettings("places"), environmentsAction("expand")),
      },
      {
        id: "whatsapp",
        label: wa?.linked ? tr("WhatsApp…") : tr("Add WhatsApp…"),
        group: "Taskdesk",
        keys: "⇧ H",
        hint: wa?.linked ? waStateText(wa).text : tr("Talk to your agent from WhatsApp"),
        when: waOn,
        run: () => setSettings("whatsapp"),
      },
      {
        id: "telegram",
        label: tg?.linked ? tr("Telegram…") : tr("Add Telegram…"),
        group: "Taskdesk",
        keys: undefined,
        hint: tg?.linked ? tr("Your agent's Telegram bot") : tr("Talk to your agent from Telegram"),
        when: !!tg,
        run: () => setSettings("telegram"),
      },
      {
        id: "slack",
        label: sl?.linked ? tr("Slack…") : tr("Add Slack…"),
        group: "Taskdesk",
        keys: undefined,
        hint: sl?.linked ? tr("Your agent's Slack app") : tr("Talk to your agent from Slack"),
        when: !!sl,
        run: () => setSettings("slack"),
      },
      {
        id: "discord",
        label: dc?.linked ? tr("Discord…") : tr("Add Discord…"),
        group: "Taskdesk",
        keys: undefined,
        hint: dc?.linked ? tr("Your agent's Discord bot") : tr("Talk to your agent from Discord"),
        when: !!dc,
        run: () => setSettings("discord"),
      },
      {
        id: "email",
        label: em?.linked ? tr("Email…") : tr("Add Email…"),
        group: "Taskdesk",
        keys: undefined,
        hint: em?.linked ? tr("Your agent's mailbox") : tr("Talk to your agent by email"),
        when: !!em,
        run: () => setSettings("email"),
      },
      {
        id: "to-newest",
        label: tr("Go to the newest message"),
        group: "This chat",
        keys: "⌘ ↓",
        hint: tr("Messages that came in while you read above"),
        when: !!task,
        run: () => window.dispatchEvent(new Event(TO_NEWEST)),
      },
      {
        id: "find",
        label: tr("Find in this chat"),
        group: "This chat",
        keys: "⌘ F",
        hint: tr("↵ older · ⇧↵ newer"),
        when: !!task,
        run: () => window.dispatchEvent(new Event(OPEN_FIND)),
      },
      {
        id: "quote-selection",
        label: tr("Reply quoting the selected text"),
        group: "This chat",
        keys: "⌘ L",
        hint: tr("Select text in the chat first"),
        when: !!task,
        run: () => window.dispatchEvent(new Event(QUOTE_SELECTION)),
      },
      {
        id: "pick-send",
        label: tr("Send ticked options"),
        group: "This chat",
        keys: "⇧ ↵",
        hint: tr("Tick with ⇧1–⇧9"),
        when: !!task,
        run: () => window.dispatchEvent(new Event(PICK_SEND)),
      },
      {
        id: "settings",
        label: tr("Settings"),
        group: "Taskdesk",
        keys: "⌘ ,",
        hint: undefined,
        run: () => openSettingsFull("behavior"),
      },
      {
        id: "settings-beside",
        label: besideSettings ? tr("Settings full screen") : tr("Settings beside the chat"),
        group: "Taskdesk",
        keys: "⇧ ⌘ ,",
        hint: tr("Read the chat while you change a setting"),
        when: !!task && !phone,
        run: toggleSettingsBeside,
      },
      {
        id: "language",
        // i18n-ignore: each language names itself
        label: lang === "de" ? "Switch to English" : "Auf Deutsch umstellen",

        group: "Taskdesk",
        run: () => changeLanguage(lang === "de" ? "en" : "de"),
      },
      {
        id: "help",
        label: tr("Keyboard shortcuts"),
        group: "Taskdesk",
        keys: "?",
        run: () => setSettings("keybindings"),
      },
      {
        id: "setup",
        label: tr("Setup chat"),
        group: "Taskdesk",
        keys: "⇧ S",
        hint: undefined,
        run: () => openSetupTask(),
      },
      {
        id: "bots",
        label: tr("Bots"),
        group: "Taskdesk",
        keys: "G B",
        when: botsShown,
        run: () => showBoard(),
      },
      {
        id: "hire-bot",
        label: tr("Hire a Bot"),
        group: "Taskdesk",
        keys: "⇧ N",
        when: botsShown,
        run: () => setHire({}),
      },
      {
        id: "bot-settings",
        label: tr("Bot settings"),
        group: "This chat",
        keys: "⇧ G",
        when: botsShown && !!task?.bot,
        run: () => task && setBotEdit(task.id),
      },
      {
        id: "work-add",
        label: tr("Bot work: add work"),
        group: "This chat",
        keys: "⇧ E",
        when: !!task?.bot && !task.channel,
        run: () => openWork("backlog", true),
      },
      ...(["doing", "backlog", "jobs", "done"] as const).map((tab) => ({
        id: `work-${tab}`,
        label: tr("Bot work: {tab}", { tab: tr({ doing: "Now", backlog: "Backlog", jobs: "Schedule", done: "Done" }[tab]) }),
        group: "This chat",
        when: !!task?.bot && !task.channel,
        run: () => openWork(tab),
      })),
      {
        id: "make-bot",
        label: tr("Make this chat a Bot"),
        group: "This chat",
        when: botsShown && !!task && !task.bot && !task.incognito,
        run: () =>
          task &&
          void api.setBot(task.id, { name: task.title.slice(0, 40), job: task.title }).then(
            () => {
              record(tr("Made {title} a Bot", { title: quote(task.title) }), () => api.endBot(task.id));
              setBotEdit(task.id);
            },
            (e: Error) => flash(e.message),
          ),
      },
      {
        id: "load",
        label: server ? tr("Load: is this server big enough?") : tr("Load: is this computer big enough?"),
        group: "Taskdesk",
        keys: "G L",
        run: () => setSettings("load"),
      },
      // Server mode: Settings › Load for the person's paired computer or this server (M on the page; Load.tsx).
      ...(server
        ? [
            {
              id: "load-machine",
              label: tr("Load: this server or your computer"),
              group: "Taskdesk",
              keys: "M",
              hint: tr("With a paired computer"),
              run: () => {
                setSettings("load");
                setTimeout(() => window.dispatchEvent(new CustomEvent(LOAD_MACHINE)), 30);
              },
            },
          ]
        : []),
      {
        id: "design",
        label: tr("Design system: tokens and parts"),
        group: "Taskdesk",
        keys: "G D",
        run: () => go({ page: "design" }),
      },
      {
        id: "import-sessions",
        label: tr("Bring in chats"),
        group: "Taskdesk",
        hint: undefined,
        run: () => setSettings("behavior"),
      },
      {
        id: "tour",
        label: tr("Welcome tour"),
        group: "Taskdesk",
        hint: undefined,
        run: () => setTour(true),
      },
      // The demo (web/demo.html): the app with sample tasks, answered in the page. Its own page leaves it (⇧⌘L). In a
      // browser it opens in a new tab, so someone can try Taskdesk next to the real tasks; the desktop app has it on its
      // start page and the welcome tour's first screen (its own copy of the page, electron/main.cjs openDemo).
      ...(inDemo()
        ? [{ id: "leave-demo", label: tr("Leave the demo"), group: "Taskdesk", hint: "⇧⌘L", run: () => window.dispatchEvent(new Event(LEAVE_DEMO_EVENT)) }]
        : inElectron
          ? []
          : [{ id: "try-demo", label: tr("Try the demo"), group: "Taskdesk", hint: undefined, run: () => void window.open("/demo.html", "_blank", "noopener") }]),
      // End now for each live access (protected accounts, website logins, the computer): ending only takes rights away.
      ...prompts.visible.map((r, i) => ({
        id: `approval-later-${r.id}`,
        label: tr("Review approval later") + " · " + r.taskTitle,
        group: "Taskdesk",
        hint: r.reason,
        keys: i === 0 ? "⌥L" : undefined,
        run: () => prompts.putOff(r.id),
      })),
      ...liveNow.map((a) => ({
        id: `live-end-${a.id}`,
        label: tr("End now: {what}", { what: liveName(a, tr) }),
        group: "Taskdesk",
        hint: liveLine(a, tr, (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })),
        run: () => void endLive(a).then(() => flash(tr("Ended."))).catch((e) => flash((e as Error).message)),
      })),
      // "Steps in the chat" (Settings › App): one command per mode, the one in effect marked.
      ...CHAT_STEPS.map((c) => ({
        id: `chat-steps-${c.id}`,
        label: tr("Steps in the chat: {mode}", { mode: tr(c.label) }),
        group: "Taskdesk",
        hint: c.id === stepsMode ? tr("On") : undefined,
        run: () => setChatSteps(c.id),
      })),
    ];
    // Groups stay English above (they order the list); the palette shows them in the person's language.
    return c.filter((x) => x.when !== false).map((x) => ({ ...x, group: tr(x.group) }));
  }, [
    switchNote?.computer.mac,
    switchNote?.computer.host,
    openSwitch,
    liveNow,
    prompts,
    sidebarSort.projects,
    sidebarSort.sort,
    route,
    setCollapsedProjects,
    servers,
    detailsShown,
    toggleSidePanel,
    openLauncher,
    openTool,
    panelActive,
    panelOpen,
    closeActiveTab,
    hideTaskPanel,
    besideSettings,
    toggleSettingsBeside,
    devOn,
    fullContext,
    sideOff,
    toggleSide,
    navGo,
    togglePreview,
    side,
    showSide,
    browserDock,
    setBrowserDock,
    dockable,
    task,
    panel,
    account,
    archive,
    exportMarkdown,
    undo,
    openShell,
    openComposer,
    switchTab,
    move,
    setReminder,
    flash,
    tab,
    models.use,
    keepAwake,
    toggleAwake,
    updateReady,
    appUpdate,
    toggleOnlyMine,
    onlyMine,
    toggleSameTask,
    toggleQuietFyi,
    quietFyi,
    toggleWorkingTab,
    workingTab,
    sameTask,
    namesInAppLang,
    toggleNamesInAppLang,
    toggleAutoNext,
    autoNext,
    toggleSound,
    soundOn,
    toggleBringToFront,
    toggleVoice,
    voiceOn,
    bringToFront,
    toggleShowBots,
    showBots,
    sideHidden,
    hideSideRow,
    server,
    sys,
    fixSystem,
    events,
    denied,
    mp,
    who,
    macPage,
    brokenLogins,
    accessNeeds,
    waOn, wa, tg,
    notifyOn,
    stopTask,
    resumeTask,
    phone,
    lang,
    changeLanguage,
    stepsMode,
  ]);
  const runCmd = useCallback(
    (id: string) => {
      const c = commands.find((x) => x.id === id);
      if (!c) return;
      setCreating(false);
      setAccounts(false);
      setLinkPicker(false);
      setRemind(false);
      c.run();
    },
    [commands],
  );
  // An ask card's "Open the server browser" button.
  useEffect(() => {
    const on = (e: Event) => setBrowserOpen({ url: (e as CustomEvent<string>).detail || undefined });
    window.addEventListener("taskdesk:browser", on);
    return () => window.removeEventListener("taskdesk:browser", on);
  }, []);
  // Server mode: a link of a task that runs on the server opens where the person chose (links.ts `linkChoice`: the
  // server browser, this device or, in the desktop app, the preview); without a remembered choice a click asks in the
  // same popup as a card's link chip, and ⌥-click always asks. ⌘, Ctrl, ⇧ or the middle button open it on this
  // device. The number keys and the link picker come as LINK_EVENT.
  const linksToServer = linksInServerBrowser(server, task, !!task && isMine(task));
  const linksToServerRef = useRef(linksToServer);
  linksToServerRef.current = linksToServer;
  // Mac app: a tailnet or claude.ai page, or localhost when the task runs on the Mac, opens in the local browser next to the
  // chat (links.ts `previewable`), before the server browser or Chrome. Taskdesk's own pages never do, except a task's
  // files (/preview/…, server/preview.ts), which open in the local browser in every client.
  const previewHere = (label: string, href: string | null | undefined) => {
    if (!task || !href) return false;
    let u: URL;
    try {
      u = new URL(href, location.origin);
    } catch {
      return false;
    }
    // A share link of the server (taskdesk://netshare/<id>, /s/<id>/, <id>.share.localhost): the preview in every
    // client, kept in its deep-link form; the pane opens it at this client's own address (web/netlinks.ts).
    const shared = routeLink(href, { mesh: false, hosts: [location.hostname] });
    if (shared.kind === "share") {
      setBrowserOpen(null);
      setPreviewFor(task.id, { label, url: `${shareLink(shared.id)}${shared.path === "/" ? "" : shared.path}` });
      return true;
    }
    if (u.origin === location.origin && isFilePreview(u.pathname)) {
      setBrowserOpen(null);
      setPreviewFor(task.id, { label, url: u.pathname + u.search + u.hash });
      return true;
    }
    if (!inElectron) return false;
    if (u.origin === location.origin || !previewable(u.href, localhostIsMac(server, task))) return false;
    setBrowserOpen(null);
    setPreviewFor(task.id, { label, url: u.href });
    return true;
  };
  const previewHereRef = useRef(previewHere);
  previewHereRef.current = previewHere;
  // "Local browser (integrated)" (links.ts `openLinkAs` 'app'): the link opens in the local browser next to the open task's chat. The desktop
  // app's webview shows any site; a browser's iframe shows only sites that allow framing. Without an open task it is
  // not taken and the link opens in a new tab. Server mode in a browser: a site that refuses frames goes straight to
  // the server browser in the panel (server/framecheck.ts), so no empty preview is left behind.
  const appLinkHere = (url: string) => {
    if (!task) return false;
    if (server && outsideFramed(url)) {
      const id = task.id;
      void api
        .frameCheck(url)
        .then((r) => r.ok, () => false)
        .then((ok) => {
          if (!ok) return setBrowserOpen({ url, seq: Date.now() });
          setBrowserOpen(null);
          setPreviewFor(id, { label: "", url });
        });
      return true;
    }
    setBrowserOpen(null);
    setPreviewFor(task.id, { label: "", url });
    return true;
  };
  const appLinkRef = useRef(appLinkHere);
  appLinkRef.current = appLinkHere;
  useEffect(() => {
    const inServer = (href: string | null | undefined) => (linksToServerRef.current ? serverBrowserUrl(href, location.origin) : null);
    const show = (url: string) => setBrowserOpen({ url, seq: Date.now() });
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.hasAttribute("download") || a.hasAttribute("data-here") || a.closest(".browser-pane, .browser-dock")) return;
      const label = a.textContent?.trim() ?? "";
      if (!e.altKey && previewHereRef.current(label, a.getAttribute("href"))) return e.preventDefault();
      const url = inServer(a.getAttribute("href"));
      if (!url) return;
      e.preventDefault();
      const how = e.altKey ? null : linkChoice();
      if (how === "server") show(url);
      else if (how) openLinkAs(url, how);
      else setLinkAsk({ link: { label: label || url, url }, rect: a.getBoundingClientRect() });
    };
    const onLink = (e: Event) => {
      const url = (e as CustomEvent<string>).detail;
      if (previewHereRef.current("", url)) return;
      const target = inServer(url);
      if (target) show(target);
      else openExternal(url);
    };
    // A card's link chip or the link picker (links.ts `previewLink`): taken when it opens in the local browser.
    const onPreview = (e: Event) => {
      const l = (e as CustomEvent<Link>).detail;
      if (previewHereRef.current(l.label, l.url)) e.preventDefault();
    };
    const onApp = (e: Event) => {
      if (appLinkRef.current((e as CustomEvent<string>).detail)) e.preventDefault();
    };
    document.addEventListener("click", onClick);
    window.addEventListener(LINK_EVENT, onLink);
    window.addEventListener(PREVIEW_LINK, onPreview);
    window.addEventListener(APP_LINK, onApp);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener(LINK_EVENT, onLink);
      window.removeEventListener(PREVIEW_LINK, onPreview);
      window.removeEventListener(APP_LINK, onApp);
    };
  }, []);
  // The Mac app's menu sends its commands here.
  useEffect(() => {
    const on = (e: Event) => {
      if (tourRef.current) return;
      const id = (e as CustomEvent<string>).detail;
      if (id === "palette") setPalette((p) => !p);
      // ⌘, is the menu's accelerator now, so the page never sees the key: open or close, as the key does.
      else if (id === "settings") (setPalette(false), toggleSettingsFull());
      else {
        setPalette(false);
        runCmd(id);
      }
    };
    window.addEventListener("taskdesk:cmd", on);
    return () => window.removeEventListener("taskdesk:cmd", on);
  }, [runCmd]);

  // ⇧U loads a waiting new version. Capture phase: the docked browser's picture and an open (unfocused) reply box take
  // letters for themselves, but this key must work wherever the banner shows, except in a real text field.
  useEffect(() => {
    if (!updateReady && !macUpdater() && !srvUpdater) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "U" || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || isTyping()) return;
      e.preventDefault();
      e.stopPropagation();
      updateNow();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [updateReady, updateNow, srvUpdater]);

  // Keybindings (web/keymap.ts): the person's own keys, read again when their settings change (also by an agent).
  useEffect(() => {
    const load = () => api.settings().then((s) => setCustomKeys(s.keybindings ?? {}), () => {});
    load();
    window.addEventListener(SETTINGS_EVENT, load);
    return () => window.removeEventListener(SETTINGS_EVENT, load);
  }, []);
  // Settings › Keybindings lists only the keys that work here (keymap.data.ts `feature`, `when`).
  const keyShown = useCallback(
    (a: KeyAction) => {
      if (a.feature && !has(a.feature, caps)) return false;
      switch (a.when) {
        case "server":
          return server;
        case "not-server":
          return !server;
        case "multiplayer":
          return mp;
        case "bots":
          return botsShown;
        case "whatsapp":
          return waOn;
        case "inbox":
          return inboxOn;
        case "electron-server":
          return inElectron && server;
        case "server-mode":
          return isServerMode();
        case "incognito":
          return has("incognito", caps);
        case "demo":
          return inDemo();
        default:
          return true;
      }
    },
    [caps, server, mp, botsShown, waOn, inboxOn],
  );
  // Where the keys are: the page, the open Settings section, New task, an open task. The keymap's `where` selectors
  // read these (keymap.data.ts), so a page's own key changes only there.
  useEffect(() => {
    const b = document.body.dataset;
    b.page = route.page;
    if (settings) b.settings = settings;
    else delete b.settings;
    if (creating) b.creating = "";
    else delete b.creating;
    if (task) b.task = "";
    else delete b.task;
  }, [route.page, settings, creating, task]);
  // Keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tourRef.current) return;
      // The security switch (BindSwitch.tsx) is over everything and handles its own keys (↵, Esc).
      if (switchOpenRef.current) return;
      // An open dropdown, menu or popover (a Radix part in a portal) owns its keys, Esc included (typing.ts).
      if (inOverlay(e)) return;
      if (e.key === "`" && e.ctrlKey && devOn) {
        e.preventDefault();
        if (term) setTerm(null);
        else if (panelActiveRef.current && toolOf(panelActiveRef.current) === "terminal" && openTaskRef.current) closeShell(openTaskRef.current, panelActiveRef.current);
        else void openShell();
        return;
      }
      if (modKey(e) && e.shiftKey && e.code === "Backslash") {
        e.preventDefault();
        toggleSidePanel();
        return;
      }
      if (isPanelKey(e)) {
        e.preventDefault();
        togglePanel();
        return;
      }
      // ⌘B hides or shows the sidebar; ⌘[ and ⌘] go back and forward between visited tasks and pages.
      if (modKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b" && !phone) {
        e.preventDefault();
        toggleSide();
        return;
      }
      if (modKey(e) && !e.shiftKey && !e.altKey && (e.key === "[" || e.key === "]") && !isTyping()) {
        e.preventDefault();
        navGo(e.key === "[" ? -1 : 1);
        return;
      }
      if (modKey(e) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      // ⌘F (Ctrl+F): find in the open task's chat. Without an open task the key does nothing of ours.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && selectedRef.current) {
        e.preventDefault();
        window.dispatchEvent(new Event(OPEN_FIND));
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        ["1", "2", "3", "4", "5"].includes(e.key)
      ) {
        e.preventDefault();
        switchTab(TABS[Number(e.key) - 1].id);
        return;
      }
      // ⇧⌘,: Settings beside the chat or full screen (e.code: ⇧, gives "<" on many layouts).
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "Comma") {
        e.preventDefault();
        toggleSettingsBeside();
        return;
      }
      // ⇧⌘S: a screenshot of the local browser (the server browser takes its own while the focus is in it).
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "KeyS" && showPreviewRef.current && !(e.target as HTMLElement | null)?.closest?.(".browser-dock, .browser-page")) {
        e.preventDefault();
        window.dispatchEvent(new Event(PREVIEW_SHOT));
        return;
      }
      // ⌘, (the Mac's own key for settings): Settings opens full screen, or closes when it is open full screen.
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        toggleSettingsFull();
        return;
      }
      if (modKey(e) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setCreating(true);
        return;
      }
      if (e.key === "Escape") {
        if (browserOpen && !browserDockMode) return; // the full-screen browser handles its own Escape
        if (creating) setCreating(false);
        else if (settings && !keyAway()) {
          // A dialog over Settings (add a provider, a key) closes first; the embedded dialogs handle their own Esc.
          if (!document.querySelector(".scrim")) setSettings(null);
        }
        else if (providers && !keyAway()) setProviders(false);
        else if (accounts && !keyAway()) setAccounts(false);
        else if (connectors && !keyAway()) setConnectors(false);
        else if ((loginsOpen || macOpen || pairOpen) && !keyAway()) return; // Logins, MacDialog and PairPhone handle their own Escape
        else if (placesOpen) setPlacesOpen(false);
        else if (LIST_PAGES.has(routeRef.current.page) && !document.querySelector(".scrim")) closePage(routeRef.current.page);
        else if (taskModel) setTaskModel(false);
        // The side chat in the side panel has the input (chatowner.ts): Esc acts on its own reply box.
        else if (sideOwns() && sideComposingRef.current && !window.dispatchEvent(new Event(DROP_QUOTE, { cancelable: true })))
          return;
        else if (sideOwns() && sideComposingRef.current)
          setSideComposing(false);
        else if (composing && !sideOwns() && !document.activeElement?.closest(".term") && !window.dispatchEvent(new Event(DROP_QUOTE, { cancelable: true })))
          return; // the reply box's quote went; the box stays open (quote.ts)
        else if (composing && !sideOwns() && !document.activeElement?.closest(".term"))
          setComposing(false);
        else if (isTyping() && !document.activeElement?.closest(".term"))
          (document.activeElement as HTMLElement).blur();
        // An inbox conversation opened as a task (task list, Next task): Esc goes back to the Inbox, like its Inbox button
        // says. InboxThreadPane leaves Esc to this chain then, so the reply box, a quote and dialogs close first.
        else if (taskThread && !inboxThread && !document.querySelector(".scrim")) go({ page: "inbox" }, true);
        return;
      }
      // Z undoes in Settings too (a switch, a pick there), as long as no dialog is open over it.
      if (e.key.toLowerCase() === "z" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && settings && !e.defaultPrevented && !isTyping() && !document.querySelector(".scrim")) {
        e.preventDefault();
        void undo();
        return;
      }
      // A key a component already handled (Enter that sent a reply) is never also a shortcut.
      if (
        e.defaultPrevented ||
        isTyping() ||
        linkPicker ||
        // Beside the chat, Settings (and its sections) take the keys only while the person works in it.
        (settings && !keyAway()) ||
        placesOpen ||
        hire ||
        botEdit ||
        snippetsPage ||
        taskModel ||
        (browserOpen && !browserDockMode) ||
        palette ||
        serverPick ||
        remind ||
        report ||
        e.metaKey ||
        e.ctrlKey ||
        (e.altKey && !(/^Digit[1-9]$/.test(e.code) && !e.shiftKey))
      )
        return;
      // The reply box is open but lost focus without a click elsewhere (a re-render): letters are text, never shortcuts. Put them into the box.
      // After a click outside the box they are shortcuts again.
      // The side chat in the side panel has the input: the task keys act on it (`kt`), never on the main chat behind it.
      const sideKeys = sideOwns() && !!sideChatRef.current;
      const kt = sideKeys ? sideChatRef.current : task;
      if (composing && !leftComposer.current && !sideKeys) {
        if (e.key.length === 1 || e.key === 'Enter') composerRef.current?.focus();
        return;
      }
      const k = e.key.toLowerCase();
      // ⇧ letters by the Shift key, not by the case of e.key: with Caps Lock on, a plain r reads "R" and must not rewind.
      const sk = /^[a-z]$/i.test(e.key) ? (e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase()) : e.key;
      if (Date.now() - gPressed.current < 900) {
        gPressed.current = 0;
        if (k === "b" && botsShown) {
          e.preventDefault();
          showBoard();
          return;
        }
        if (k === "t") {
          e.preventDefault();
          showTodos();
          return;
        }
        if (k === "d") {
          e.preventDefault();
          go({ page: "design" });
          return;
        }
        if (k === "l") {
          e.preventDefault();
          setSettings("load");
          return;
        }
        if (k === "p" && server) {
          e.preventDefault();
          setSettings("passwords");
          return;
        }
        if (k === "k") {
          e.preventDefault();
          setSettings("secrets");
          return;
        }
        if (k === "m" && inboxOn) {
          e.preventDefault();
          showInbox();
          return;
        }
        // G S: switch server (the saved servers, ServerSwitch.tsx).
        if (k === "s" && servers.list.length > 1) {
          e.preventDefault();
          setServerPick(true);
          return;
        }
        const t = TABS.find((x) => x.key.toLowerCase() === k);
        if (t) {
          e.preventDefault();
          switchTab(t.id);
        }
        return;
      }
      const act = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      // Resolve B here after the G sequences so the stack's Overview does not swallow G B.
      const stackOverview = sk === "b" ? document.querySelector<HTMLButtonElement>(".stack-overview-toggle") : null;
      // ⇧1–9 ticks an option or next step of the newest card, ⇧↵ sends the ticked ones together (Chat.tsx usePicks).
      // By key position (e.code). Where ⇧7 types "/" (German and other layouts), "/" opens the search first: option 7 is a click there.
      // ⌥1–9 asks the agent to explain an option or next step of the newest card, without picking it (Chat.tsx ExplainBtn).
      if (e.altKey) {
        if (task) act(() => window.dispatchEvent(new CustomEvent(EXPLAIN, { detail: Number(e.code.slice(5)) - 1 })));
        return;
      }
      if (e.key === "/") act(() => searchRef.current?.focus());
      else if (e.shiftKey && /^Digit[1-9]$/.test(e.code) && task) act(() => window.dispatchEvent(new CustomEvent(PICK_TOGGLE, { detail: Number(e.code.slice(5)) - 1 })));
      else if (e.shiftKey && e.key === "Enter" && task) act(() => window.dispatchEvent(new Event(PICK_SEND)));
      else if (sk === "T") act(() => window.dispatchEvent(new Event(NEW_TODO)));
      else if (sk === "J" && !phone) act(() => showSide());
      else if (sk === "A") act(() => setAccounts(true));
      else if (sk === "Y") act(() => setSettings("usage"));
      else if (sk === "M") act(() => setConnectors(true));
      else if (sk === "D" && server) act(() => setMacOpen(true));
      else if (sk === "I" && has("iphone", caps)) act(() => setPairOpen(true));
      else if (sk === "Q") act(() => void openReport({ task: task?.id ?? null }));
      else if (sk === "H" && waOn) act(() => setSettings("whatsapp"));
      else if (sk === "S") act(() => openSetupTask());
      else if (sk === "N" && botsShown) act(() => setHire({}));
      else if (sk === "G" && botsShown && task?.bot && !botsBoard) act(() => setBotEdit(task.id));
      else if (sk === "E" && task?.bot && !task.channel) act(() => openWork("backlog", true));
      else if (sk === "W" && !server) act(toggleAwake);
      else if (sk === "P" && placesShown) act(() => (task?.incognito ? flash(tr("An incognito chat stays in its box on this server.")) : task ? !(!isMine(task) && denied(task, "place")) && setPlacesOpen(true) : setSettings("places")));
      else if (sk === "R" && task) act(() => window.dispatchEvent(new Event("taskdesk:rewind")));
      else if (sk === "K" && kt) act(() => void toggleContext(kt));
      else if (sk === "X" && kt) act(() => void setPriority(kt, !isPriority(kt)));
      else if (sk === "L" && task && mp) act(() => (handoverShown(task, myId()) ? window.dispatchEvent(new Event(HANDOVER_EVENT)) : flash(task.bot ? tr("Hand a Bot over in its Bot settings (⇧G).") : tr("Only the owner can hand this chat over."))));
      else if (sk === "C" && kt) act(() => void compactTask(kt));
      else if (sk === "F" && task?.workflow?.jobs.length && isMine(task)) act(() => runNextNow(task));
      else if (sk === "Z" && task?.workflow?.jobs.length && isMine(task)) act(() => toggleAllJobs(task));
      // ⇧B closes the browser when it shows, gives its tab the focus when it is open behind another tab, else opens it.
      else if (sk === "B" && browserOpen && browserDockMode && !browserDocked && task && !creating) act(() => openTool("browser"));
      else if (sk === "B" && browserOpen) act(() => setBrowserOpen(null));
      else if (sk === "B" && has("browser", caps)) act(() => setBrowserOpen({ url: task && isMine(task) ? openBrowserAsk(task, events) : undefined }));
      // Any other ⇧+letter has no action: it must not fall through to the plain letter (⇧E archiving, ⇧X stopping).
      else if (/^[A-Z]$/.test(sk) && sk !== "O") return;
      else if (k === "g") gPressed.current = Date.now();
      else if (k === "c") act(() => {
        const r = routeRef.current;
        newProjectTask(r.page === "project" ? sidebarRef.current.projects.find((p) => p.id === r.id)?.name : undefined);
      });
      else if (k === "j" || e.key === "ArrowDown") act(() => move(1));
      else if (k === "k" || e.key === "ArrowUp") act(() => move(-1));
      // New task open: Enter or R goes into its text field (like the reply box of a task), never into the task behind it.
      else if ((k === "r" || e.key === "Enter") && creating) act(() => window.dispatchEvent(new Event(NEW_TASK_FOCUS)));
      // Not on a list page (To-dos, Later, Workflows): the chat and its reply box are not on screen there.
      else if ((k === "r" || e.key === "Enter") && sideKeys) act(openSideComposer);
      else if ((k === "r" || e.key === "Enter") && task && !LIST_PAGES.has(routeRef.current.page)) act(openComposer);
      else if (k === "e" && sideKeys && kt) act(() => archiveSideChat(kt));
      else if (k === "e") act(() => void archive());
      else if (stackOverview?.getClientRects().length) act(() => stackOverview.click());
      else if (k === "a" && task) act(() => window.dispatchEvent(new Event(QUOTE_MSG)));
      else if (k === "z") act(() => void undo());
      else if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && sideTabs.length) act(() => stepSideChat(e.key === "ArrowLeft" ? -1 : 1));
      else if (k === "n" && mainTask && !creating) act(() => void newSideChat());
      else if (e.key === "ArrowRight" && toastRef.current?.next && !document.querySelector(".stack-card")?.getClientRects().length) act(toastNext);
      else if (k === "h" && task && task.status !== "archived" && !sideKeys)
        act(() => !denied(task, "remind") && setRemind(true));
      else if (sk === "O" && mp) act(toggleOnlyMine);
      else if (k === "o" && mp && !onlyMine) act(() => setWho((w) => nextWho(w)));
      else if (k === "i" && task && task.status !== "archived" && !task.channel && !sideKeys) act(() => void setPinned(task, !isPinned(task, pinWho())));
      else if (k === "x" && kt?.busy)
        act(() => void stopTask(kt));
      else if (k === "x" && kt && canResume(kt))
        act(() => void resumeTask(kt));
      else if (k === "s" && kt?.placeWait) act(() => void startNow(kt));
      else if (k === "t" && devOn) act(() => void openShell());
      else if (k === "l" && task && !creating) act(() => setLinkPicker(true));
      else if (k === "v" && task && !creating) act(togglePreview);
      else if (k === "d" && devOn && task && !creating && !pageView) act(() => toggleSidePane("changes"));
      else if (k === "f" && task && !creating && !pageView) act(() => toggleSidePane("files"));
      else if (k === "m" && kt && !creating && !LIST_PAGES.has(routeRef.current.page)) act(() => void exportMarkdown(kt));
      else if (k === "p" && task && !creating) act(() => (showPreviewRef.current ? window.dispatchEvent(new Event(ELEMENT_PICK)) : flash(tr("Open a page in the local browser first (V), then pick an element in it."))));
      // The right panel: + the launcher (every tool and its key), − closes the tab on screen.
      else if (e.key === "+" && task && !creating) act(openLauncher);
      else if (e.key === "-" && panelActiveRef.current) act(closeActiveTab);
      else if (e.key === "?") act(() => setSettings("keybindings"));
      else if (/^[1-9]$/.test(e.key) && task) act(() => window.dispatchEvent(new CustomEvent(DOCK_KEY, { detail: Number(e.key) }))); // the open card (Dock.tsx)
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    servers,
    serverPick,
    openLauncher,
    toggleSidePanel,
    closeActiveTab,
    closeShell,
    devOn,
    toggleSide,
    navGo,
    taskThread,
    inboxThread,
    go,
    phone,
    togglePreview,
    showSide,
    phone,
    toggleSidePane,
    toggleAwake,
    updateReady,
    srvCaps,
    placesShown,
    toggleOnlyMine,
    onlyMine,
    server,
    creating,
    linkPicker,
    accounts,
    connectors,
    placesOpen,
    browserOpen,
    browserDocked,
    browserDockMode,
    palette,
    remind,
    term,
    task,
    events,
    query,
    composing,
    openComposer,
    move,
    switchTab,
    archive,
    undo,
    exportMarkdown,
    openShell,
    reply,
    runCommand,
    pickNext,
    setReminder,
    denied,
    mp,
    settings,
    besideSettings,
    toggleSettingsBeside,
    providers,
    folderRules,
    macOpen,
    loginsOpen,
    pairOpen,
    waOn,
    taskModel,
    stopTask,
    resumeTask,
    report,
    hire,
    botEdit,
    botsShown,
    botsBoard,
    openSideComposer,
    archiveSideChat,
  ]);

  const accountSwitch = (
        <AccountSwitch
          server={server}
          waiting={limited.length}
          loginExpired={limited.filter((t) => t.limitLogin).length}
          noModel={limited.filter((t) => t.limitNoModel).length}
          onClose={() => setSettings(null)}
          onTerminal={(id, label) => {
            // Key or sign-in in the terminal; when it ends, the dialog comes back with the new status.
            reopenAccounts.current = true;
            leaveForTask();
            setTerm({ id, label, autoClose: true });
          }}
          onStartTerminal={(label, call) => {
            // The dialog closes at once; the terminal shows "Starting…" until the service has it.
            reopenAccounts.current = true;
            leaveForTask();
            void startTerm(label, call, true);
          }}
          onSwitched={(m) => {
            flash(m);
            void refreshModels();
            loadAccount();
            setTimeout(loadAccount, 4000);
          }}
        />
  );
  // A task that connects one service for the person (a key, an own OAuth app, an account, a failed sign-in, or every
  // Connect on a computer on its own); it opens at once.
  const connectByAgent = (e: CatalogEntry, failed?: string) => {
    return api
      .create({ prompt: connectPrompt(e, { shared: mp, failed }), cwd: "~", model: "" })
      .then((t) => {
        leaveForTask();
        setTasks((l) => (l.some((x) => x.id === t.id) ? l : [t, ...l]));
        setTab("working");
        setSelected(t.id);
      })
      .catch((err) => flash((err as Error).message));
  };
  // GitHub's sign-in (device code in an app terminal): the GitHub row of Connectors, its detail page and the tour.
  // Started from a full-screen Settings page, that page closes for the sheet with the code and returns when it ends.
  const githubSignIn = () => startTermFromSettings(tr("GitHub: sign in"), () => api.githubLogin(starOnSignIn));
  const folderConnectors = (
        <Connectors
          server={server && !mp}
          onGithub={mp ? undefined : () => setSettings("connector-github")}
          onGithubSignIn={githubSignIn}
          onConnect={mp ? undefined : (e) => connectByAgent(e)}
          onTerminal={(id, label) => {
            // The page closes for the terminal's sheet (it would cover it), like `startTermFromSettings` does;
            // this one is a terminal that already exists, so there is nothing to bring back.
            setSettings(null);
            setTerm({ id, label, autoClose: true });
          }}
          onClose={() => setSettings(null)}
          onSaved={(m) => {
            flash(m);
          }}
        />
  );
  // Settings (⌘,): the sections in the order of the iPhone's Settings, plus what only the Mac app or the web has.
  const macState = macPage?.side === "server" ? (macPage.paired ? (macPage.online ? "Connected" : "Offline") : "Not set up") : undefined;
  // Settings (⌘,), grouped by topic: the app itself, the AI, what agents may reach, and your devices. Pages that belong
  // to another one (a messenger in Personal assistant, Per folder in Connectors) are its children: not in the list, but their
  // keys, links and search hits still open them. Old section ids land where their rows went (MOVED).
  const chatApps = !assistantOn ? [] : [
    ...(waOn ? [{ id: "whatsapp" as const, label: "WhatsApp", keys: "⇧H", state: wa ? waStateText(wa).text : undefined, warn: !!wa?.linked && wa.state !== "connected" && wa.state !== "connecting" }] : []),
    ...(tg ? [{ id: "telegram" as const, label: "Telegram", state: tg.linked ? "Linked" : undefined }] : []),
    ...(sl ? [{ id: "slack" as const, label: "Slack", state: sl.linked ? "Linked" : undefined }] : []),
    ...(dc ? [{ id: "discord" as const, label: "Discord", state: dc.linked ? "Linked" : undefined }] : []),
    ...(em ? [{ id: "email" as const, label: "Email", state: em.linked ? "Linked" : undefined }] : []),
  ];
  const chatsLinked = chatApps.filter((c) => c.state === "Linked").length;
  const chatsWarn = chatApps.some((c) => c.warn);
  // Grouped like the system settings of a computer or phone: your own profile on top (the name card), then you, the
  // AI, what agents may reach, your devices, and Taskdesk itself (the same for everyone of a server) last.
  // The groups, the order and the labels are the shared spec's (web/settings.cases.json, web/settingstree.ts); here
  // only what the web adds at run time: a state, a key, a section this install does not show (false).
  const networkShown = server || inElectron || servers.list.length > 1 || !!caps.mesh || has("iphone", caps);
  const settingsSections: SettingsSection[] = webSettingsSections(
    tr,
    {
      accounts: { keys: "⇧A" },
      memory: {},
      // Listed also while the assistant is off: its switch sits on top of the page (a module goes with its domain).
      chats: chatApps.length ? { state: chatsWarn ? "Needs you" : chatsLinked ? tr("{n} linked", { n: chatsLinked }) : undefined, warn: chatsWarn } : assistantOn ? {} : { state: tr("Off") },
      connectors: mp ? { id: "logins", keys: "⇧M", state: accessNeeds.connectors ? tr("{n} need you", { n: accessNeeds.connectors }) : undefined, warn: accessNeeds.connectors > 0 } : { keys: "⇧M" },
      // Website logins and the keys programs use are one section on every app: Keys is a page inside Passwords and
      // keys (the spec's `parent`), opened from the row under its switch. A key that needs you shows on the section's row.
      passwords: { keys: "G P", ...pwEntry, ...(accessNeeds.secrets ? { state: tr("{n} need you", { n: accessNeeds.secrets }), warn: true } : {}) },
      secrets: { keys: "G K" },
      // The browser agents use: on a server its live view, network exits and sites signed out after each task; on a computer the Taskdesk Chrome profile.
      browser: has("browser", caps) ? { keys: server ? undefined : "⇧B" } : false,
      // The computer itself: on a server the paired computers and what agents may do there; on a computer's own
      // install its power (keep awake) and computer use.
      mac: server ? { keys: "⇧D", state: macPage?.side === "server" && macPage.pending ? "Wants to connect" : macState, warn: macPage?.side === "server" && !!macPage.pending } : {},
      // Where agents run, and how your devices reach Taskdesk: this device's servers, the Taskdesk network, the phone app.
      places: placesShown ? { keys: "⇧P" } : networkShown ? {} : false,
      usage: { keys: "⇧Y" },
      people: mp && me?.admin ? {} : false,
    },
    {
      chats: chatApps,
      // Per folder is a page inside Connectors with several people; GitHub is a connector row, its detail (the sign-in,
      // the GitHub App, repositories) a page inside Connectors.
      connectors: mp ? [{ id: "folders" as const, label: tr("Per folder") }] : [],
      mac: server ? [{ id: "import" as const, label: tr("Import from your computer"), keys: "⇧D, I" }] : [],
      // Whether the machine is big enough: a page inside Environments (where agents run), not a cost.
      ...(placesShown ? {} : { usage: [{ id: "load" as const, label: tr("Load"), keys: "G L" }] }),
      places: [...(placesShown ? [{ id: "load" as const, label: tr("Load"), keys: "G L" }] : []), ...(has("iphone", caps) ? [{ id: "phone" as const, label: tr("Phone app"), keys: "⇧I" }] : [])],
      // The sites that go out through another exit and the sites signed out after each task: lists that grow, so each
      // a page of its own inside Agent browser.
      browser: server && has("browser", caps)
        ? [{ id: "home-ip" as const, label: tr("Home IP") }, { id: "browser-sites" as const, label: tr("Network exit per site") }, { id: "browser-signout" as const, label: tr("Sign out after each chat") }]
        : [],
    },
  );
  // Several people have one connector page (as on the phone): ⇧M opens it. Sections merged into another
  // one open that one.
  // Old ids: Updates and system and Optional features were split by domain (#/settings/general opens the list).
  const MOVED: Partial<Record<SettingsId, SettingsId>> = { reports: "care", general: "behavior", features: "app", network: "places", ...(mp ? { connectors: "logins" as const } : {}) };
  const settingsWant = settings ? (MOVED[settings] ?? settings) : settings;
  const settingsId = settingsWant && settingsSections.some((s) => s.id === settingsWant) ? settingsWant : "behavior";
  const closeSettings = () => setSettings(null);
  // A provider's sign-in from the Models page: the terminal takes the window, and when it ends the page comes back.
  const modelsSignIn = (label: string, call: () => Promise<{ terminalId: string }>) => {
    reopenAccounts.current = true;
    leaveForTask();
    void startTerm(label, call, true);
  };
  // Pages inside a section open from a row under its title (never tabs over the title): Load in Environments, Keys
  // in Passwords and keys, the phone app in Environments. Each page has a back link to its section (`parent`).
  const loadRow = <SubpageRow label={tr("Load")} status={server ? tr("Is this server big enough for its agents?") : tr("Is this computer big enough for its agents?")} keys="G L" onOpen={() => setSettings("load")} />;
  const keysRow = <SubpageRow label={tr("Keys##api keys")} status={accessNeeds.secrets ? tr("{n} need you", { n: accessNeeds.secrets }) : tr("Keys for programs and connectors")} warn={accessNeeds.secrets > 0} keys="G K" onOpen={() => setSettings("secrets")} />;
  // A module's switch (web/features.ts) sits on top of its own domain: Inbox in App › Advanced, Developer tools in App,
  // Personal assistant in Messenger apps, Passwords in Passwords and keys, Computer use in Your computer.
  const featureSwitch = (id: Feature) => {
    const f = FEATURES.find((x) => x.id === id)!;
    if (f.id === "passwords" && !server) return null;
    return (
      <SetSwitch
        label={tr(f.label)}
        tip={`${tr(f.about)}. ${typeof featureSet[f.id] === "boolean" ? tr("Set by you") : featureUse[f.id] ? (f.id === "developer" ? tr("On by itself: a chat ran in a git folder") : f.id === "computerUse" ? tr("On until you turn it off") : tr("On by itself: in use")) : f.id === "developer" ? tr("Off until a chat runs in a git folder") : f.id === "inbox" ? tr("Off by default — turn on only to test") : tr("Off until you use it")}`}
        on={featOn(f.id)}
        onChange={(on) => setFeature(f.id, on)}
      />
    );
  };
  // Maintenance: one Updates row for every kind of install, its settings in a fold.
  const updatesGroup = (
            <SetGroup>
              {(() => {
                const v = server ? srvUpdate?.version : localVersion;
                const running = serverVersionLabel(v?.version, v?.commit);
                const app = desktopVersion ? appVersionLabel(desktopVersion.version, desktopVersion.build) : null;
                const versions = [running && (server ? tr("Server {version}", { version: running }) : tr("Taskdesk {version}", { version: running })), app && tr("Desktop app {version}", { version: app })].filter(Boolean).join(" · ");
                const srv = server && srvUpdate ? updateLabel(srvUpdate) : null;
                const line = care ? updateLine(care.update) : null;
                // A server whose update state isn't read yet (or can't be read) is not "Up to date": that is unknown.
                const unread = server && !srvUpdate && !line?.warn ? srvUpdateRead : null;
                const badge = updateReady ? { tone: "now" as const, text: tr("New version ready") } : updBusy ? { tone: "now" as const, text: tr("Updating…") } : appUpdate ? { tone: "now" as const, text: tr("Update ready") } : srv ? srv : line?.warn ? { tone: "warn" as const, text: line.text.split(/[;:]/)[0] } : unread ? null : { tone: "ok" as const, text: tr("Up to date") };
                const canUpdate = updateReady || appUpdate || updBusy || macUpdater() || !!(server && srvUpdate?.installed);
                const waiting = srvUpdate?.state === "waiting";
                // Says in words that nobody has to update by hand (a new person saw "Update now" and thought they had
                // to): only where an updater really runs by itself (the server's root timer with automatic updates on,
                // the Mac's launchd job), with the last time a new version went live when the server knows it.
                const selfUpdates = server ? !!srvUpdate?.installed && srvUpdate.auto !== false && srvUpdate.state !== "failed" : !!macUpdater();
                const lastUpdate = server && srvUpdate?.updatedAt ? agoText(srvUpdate.updatedAt, Date.now()) : null;
                const autoLine = selfUpdates ? (lastUpdate ? tr("Updates itself · last update {t}", { t: lastUpdate }) : tr("Updates itself")) : undefined;
                return (
                  <SetRow label={tr("Updates")} status={line?.warn && badge?.text === line.text.split(/[;:]/)[0] ? line.text.slice((badge?.text.length ?? 0) + 1).trim().replace(/^./, (c) => c.toUpperCase()) || undefined : line?.warn ? line.text : autoLine} tip={[versions, server ? tr("This server updates itself every 5 minutes on its channel") : macUpdater() ? tr("This computer looks for a new version of its channel every 5 minutes") : tr("Taskdesk loads a new version by itself")].filter(Boolean).join("\n")}>
                    {running && <code className="set-upd-ver">{running}</code>}
                    {badge ? <Badge tone={badge.tone}>{badge.text}</Badge> : unread === "loading" ? <Shimmer>{tr("Checking…")}</Shimmer> : <Badge tone="neutral" tip={tr("The server's update state can't be read right now.")}>{tr("Unknown")}</Badge>}
                    {canUpdate && (
                      <Button size="sm" variant={updateReady || waiting || (appUpdate && !updBusy) ? "primary" : "outline"} onClick={server && srvUpdate?.installed && !updateReady && !appUpdate ? updateServerNow : updateNow} tip={updBusy ? tr("Show the update's progress · ⇧U") : appUpdate && !updateReady ? tr("Restart the desktop app into the new version · ⇧U") : selfUpdates ? tr("Not needed: it updates itself. Update now skips the wait · ⇧U") : tr("Update now · ⇧U")}>
                        {updateReady ? tr("Load it now") : updBusy ? tr("Show progress") : appUpdate ? tr("Restart to update") : tr("Update now")}
                      </Button>
                    )}
                  </SetRow>
                );
              })()}
            </SetGroup>
  );
  const updateSettings = (
            <SetAdvanced groups title={tr("Update settings")}>
            {server && srvUpdate && <ServerUpdates s={srvUpdate} onAsk={askSrvUpdate} onNow={updateServerNow} busy={updBusy} desktop={desktopChannel} onMatch={matchDesktop} />}
            {!server && localVersion?.channel && (
              <SetGroup title={tr("This computer")}>
                <ChannelPicker
                  value={localVersion.channel}
                  onPick={(c) =>
                    api
                      .setUpdateChannel(c)
                      .then((v) => {
                        setLocalVersion(v);
                        void reportDesktopRef.current?.();
                        flash(tr("Channel: {channel}. This computer follows it from its next update, within 5 minutes (never back to an older version)", { channel: tr(channelName(c)) }));
                      })
                      .catch((e) => flash((e as Error).message))
                  }
                />
              </SetGroup>
            )}
            {server && macPage?.side === "server" && !!macPage.macs?.length && (
              // Each paired computer's own install (a Mac's service, the desktop app on Windows and Linux) follows its own
              // channel; the person picks it here, the computer writes it itself (POST /api/mac/update-channel).
              <SetGroup title={tr("Your computers")} tip={tr("The update channel of Taskdesk on each of your computers; the computer switches it itself")}>
                {macPage.macs.map((m) => (
                  <ComputerChannelRow key={m.id} m={m} onPick={(c) => pickComputerChannel(m, c)} onUpdate={() => updateComputer(m)} busy={computerUpdating === m.id} />
                ))}
              </SetGroup>
            )}
            {!!devices?.length && (
              // Which Taskdesk version runs where, and on which channel: one track for server, desktop app and phone
              // (docs/RELEASING.md, "One track"). Phones show the channels their build can be on.
              <SetGroup title={tr("Versions")} tip={tr("The Taskdesk version and update channel of each of your devices that talked to this server in the last 30 days")}>
                {deviceRows(devices).map((r) => (
                  <SetRow key={r.key} label={r.title} status={r.what}>
                    <code>{r.version}</code>
                    {r.channel && (
                      <Badge tone={r.mismatch ? "warn" : r.tone} tip={r.mismatch ? tr("Not on the server's channel: keep server, desktop app and phone on one channel (Settings › Maintenance)") : undefined}>
                        {r.channel}
                      </Badge>
                    )}
                  </SetRow>
                ))}
              </SetGroup>
            )}
            </SetAdvanced>
  );
  // Your computer › This computer: its power.
  const thisComputer = !server && (
            <SetGroup title={tr("This computer")}>
              {<SetSwitch label={tr("Keep the computer awake while chats work")} keys="⇧W" tip={tr("No sleep, lid closed too, while a chat works")} status={caps.awakeReady ? undefined : tr("This computer does not allow it yet: SETUP.md, “Keep awake”, has the one-time step")} on={keepAwake} onChange={toggleAwake} />}
              {!server && keepAwake && (
                <>
                  <SetSwitch
                    label={tr("Also while the server runs chats here")}
                    on={awakeFor.awakeServer}
                    onChange={(on) => {
                      record(tr(on ? "{name} on" : "{name} off", { name: tr("Keep awake for the server") }), () => (setAwakeFor((a) => ({ ...a, awakeServer: !on })), api.saveSettings({ awakeServer: !on })));
                      setAwakeFor((a) => ({ ...a, awakeServer: on }));
                      api.saveSettings({ awakeServer: on }).catch((e) => flash((e as Error).message));
                    }}
                  />
                  <SetSwitch
                    label={tr("Also while an agent uses this computer")}
                    on={awakeFor.awakeComputerUse}
                    onChange={(on) => {
                      record(tr(on ? "{name} on" : "{name} off", { name: tr("Keep awake for computer use") }), () => (setAwakeFor((a) => ({ ...a, awakeComputerUse: !on })), api.saveSettings({ awakeComputerUse: !on })));
                      setAwakeFor((a) => ({ ...a, awakeComputerUse: on }));
                      api.saveSettings({ awakeComputerUse: on }).catch((e) => flash((e as Error).message));
                    }}
                  />
                </>
              )}
            </SetGroup>
  );
  const settingsPane = (() => {
    switch (settingsId) {
      case "profile":
        // Who you are: name, picture and sign-in. How Taskdesk gets your attention is Notifications.
        return (
          <>
            <SetTitle title={tr("Profile settings")} />
            <SetGroup>
              {(mp || amAdmin()) && <NameField onSaved={flash} />}
              {mp && <ProfilePictureField onSaved={flash} />}
              {mp && me && (
                <SetRow label={tr("Signed in as")}>
                  <Avatar person={me.person} size={16} /> {me.name}
                  {me.admin ? ` · ${tr("admin")}` : ""}
                </SetRow>
              )}
            </SetGroup>
          </>
        );
      case "notifications":
        // How Taskdesk gets your attention on this device: the browser's notifications, the window, a sound.
        return (
          <>
            <SetTitle title={tr("Notifications")} />
            <SetGroup>
              {!inElectron && <BrowserNotify onChange={setNotifyOn} />}
              {!inElectron && notifyOn && <WebPushRow onEndpoint={setPushEndpoint} />}
              {inElectron && <SetSwitch label={tr("Bring Taskdesk to the front when a chat needs you")} on={bringToFront} onChange={toggleBringToFront} />}
              <SetSwitch label={tr("Sound when a chat needs you")} on={soundOn} onChange={toggleSound} />
              {soundOn && <SoundPick flash={flash} />}
            </SetGroup>
            {/* The kinds of notifications, like the phones' page: only while this browser has a Web Push subscription. */}
            {!inElectron && notifyOn && pushEndpoint && <WebPushKinds endpoint={pushEndpoint} />}
          </>
        );
      case "behavior":
        // Sessions: what the list shows, what counts as Needs you, how new tasks start, bringing sessions in.
        return (
          <>
            <SetTitle title={tr("Chats")} />
            <SetGroup title={tr("Chat list")}>
              <SetSwitch label={tr("Show working chats separately")} tip={tr("On: Chats lists only what needs you, working chats get a list of their own (⌘2; on a narrow screen a second segment). Off (default): working chats below Needs you. Your own setting, on all your devices")} on={workingTab} onChange={toggleWorkingTab} />
              <SetSwitch label={tr("Show Bots")} tip={tr("Bots: chats with a schedule that wake up on their own; off hides them for you, your Bots keep waking up")} on={showBots} onChange={toggleShowBots} />
              {mp && <SetSwitch label={tr("Only my chats")} keys="⇧O" tip={tr("Hides the Mine / Everyone switch; your own setting")} on={onlyMine} onChange={toggleOnlyMine} />}
            </SetGroup>
            <SetGroup title={tr("In the chat")}>
              <SetRow label={tr("Steps in the chat")} tip={tr("How much of the agent's work the chat shows: a finished turn as one line, every step, or only messages and cards")}>
                <Select ariaLabel={tr("Steps in the chat")} value={stepsMode} onChange={(v) => setChatSteps(v as ChatSteps)} options={CHAT_STEPS.map((c) => ({ value: c.id, label: tr(c.label) }))} />
              </SetRow>
            </SetGroup>
            <SetGroup title={tr("Needs you")}>
              <SetSwitch label={tr("Sort by urgency")} tip={tr("Quietly puts the most important chats in Needs you at the top")} on={smartOrder} onChange={(on: boolean) => { record(tr(on ? "{name} on" : "{name} off", { name: tr("Sort by urgency") }), () => (setSmartOrder(!on), api.saveSettings({ smartOrder: !on }))); setSmartOrder(on); void api.saveSettings({ smartOrder: on }); }} />
              <SetSwitch label={tr("Open the next chat after a decision")} tip={tr("After Archive, a merge or a reminder the chat in Needs you that waits longest opens at once; a chat that goes on stays open; this device")} on={autoNext} onChange={toggleAutoNext} />
              <SetSwitch label={tr("Scheduled runs decide what needs you")} tip={tr("On (default): a scheduled run or a Bot's wake-up with only a low-impact report (an FYI, routine work) goes back to Scheduled or Bots; the report stays in its chat")} on={quietFyi} onChange={toggleQuietFyi} />
            </SetGroup>
            <SetGroup title={tr("New chats")}>
              <DefaultFolderRow value={defaultFolder} onSaved={setDefaultFolder} flash={flash} />
              <SetSwitch label={tr("Follow-ups in the same chat")} tip={tr("Agents keep follow-ups in the current chat and skip split proposals")} on={sameTask} onChange={toggleSameTask} />
              <SetSwitch label={tr("Chat names in the app's language")} tip={tr("New chats get their name and summary in the app's language; off: in the language the chat is written in")} on={namesInAppLang} onChange={toggleNamesInAppLang} />
            </SetGroup>
            <SetGroup title={tr("Bring in chats")} note={tr("Your Claude Code, Codex and Antigravity sessions from outside Taskdesk, on {here} and your paired computer. Taskdesk keeps each conversation with its session.", { here: tr(here()) })}>
              <ImportSessions />
            </SetGroup>
          </>
        );
      case "app":
        // The app itself: its language, which parts show, where your link clicks open, help.
        return (
          <>
            <SetTitle title={tr("App")} />
            <SetGroup>
              <SetRow label={tr("Language")}>
                <Segmented as="span" label={tr("Language")} value={lang} options={[{ value: "en", label: "English" }, { value: "de", label: "Deutsch" }]} onChange={(v) => changeLanguage(v as Lang)} /> {/* i18n-ignore: each language names itself */}
              </SetRow>
              <SetRow label={tr("Appearance")} tip={tr("Light, dark, or the look of your system; this device")}>
                <Segmented as="span" label={tr("Appearance")} value={themeChoice} options={[{ value: "system", label: tr("System") }, { value: "light", label: tr("Light") }, { value: "dark", label: tr("Dark") }]} onChange={(v) => setThemePref(themeOf(v))} />
              </SetRow>
              {featureSwitch("developer")}
              <SetSwitch label={tr("Agents may use the clipboard")} tip={tr("An agent puts text you will paste (a command, a draft, an address) into the clipboard of the device you use: at once in the desktop app and the phone app, with a Copy button (⌥⇧C) in a browser; never passwords or codes; all your devices")} on={clipboardOn} onChange={toggleClipboard} />
            </SetGroup>
            <SetGroup title={tr("Sidebar")} note={tr("These switches control which rows can appear in the sidebar on this device.")}>
              {SIDEBAR_GROUP_ROWS.map((row) => (
                <SetSwitch key={row} label={SIDE_ROW_NAME[row]} on={sideShown(row)} onChange={(on) => hideSideRow(row, !on)} />
              ))}
            </SetGroup>
            {server && (
            <SetGroup title={tr("Links")}>
                <SetRow label={tr("Open links in")} tip={tr("Where a link on a card or in a message opens; ⌥-click asks again")}>
                  <LinkWhere />
                </SetRow>
            </SetGroup>
            )}
            <SetGroup title={tr("Help")}>
              <SetRow label={tr("Welcome tour")}>
                <Button size="sm" onClick={() => setTour(true)}>
                  {tr("Start##verb")}
                </Button>
              </SetRow>
              <SetRow label={tr("Privacy policy")}>
                <Button size="sm" onClick={() => window.open(PRIVACY_URL, "_blank", "noreferrer")} tip={tr("Opens taskdesk.dev in your browser")}>
                  {tr("Open")}
                </Button>
              </SetRow>
            </SetGroup>
            {/* EXPERIMENTAL BETA — NOT READY TO USE: Inbox stays folded at the bottom of App. New users opt in here only. */}
            <SetAdvanced>
              <Notice tone="warn" className="set-inbox-beta">
                <strong>{tr("Experimental beta — not ready to use.")}</strong>{" "}
                {tr("Inbox is still in early development and not ready for everyday use. Turn it on only if you want to test an unfinished feature.")}
              </Notice>
              {featureSwitch("inbox")}
              {inboxOn && <UndoSendRow />}
            </SetAdvanced>
          </>
        );
      case "keybindings":
        // Every shortcut and the person's own keys (Keybindings.tsx, keymap.ts); `?` opens it.
        return (
          <KeybindingsPage
            flash={flash}
            shown={keyShown}
            hints={<SetSwitch label={tr("Shortcut hints")} tip={tr("After a click on a main action (Archive, Later, the mic, …) its key shows for a moment; rarely, and no more once you use the key; this device")} on={keyHints} onChange={toggleKeyHints} />}
          />
        );
      case "people":
        return <PeoplePage flash={flash} />;
      case "voice":
        return <VoicePage flash={(t) => flash(t)} server={server} top={<SetSwitch label={tr("Voice input")} tip={tr("The mic, hold fn in the desktop app (dictation), the phone's mic; off when you dictate with another tool; all your devices")} on={voiceOn} onChange={toggleVoice} />} />;
      case "care": {
        // Settings › Maintenance (docs/care.md): one place for how Taskdesk keeps itself healthy.
        if (allFailures && care)
          return (
            <>
              <SetTitle title={tr("Failures, last 7 days")}>
                <Button size="sm" onClick={() => setAllFailures(false)} tip={tr("Back to Care")}>
                  {tr("Back")}
                </Button>
              </SetTitle>
              <SetGroup title={care.summary.total ? tr("{open} open, {fixed} fixed", { open: care.summary.open, fixed: care.summary.fixed }) : undefined} tip={tr("Failed scheduled runs, gates that failed or were too slow, schedules Taskdesk paused, stuck Bots and errors")}>
                {care.failures.length === 0 && <SetRow label={tr("None")} />}
                {care.failures.map((f) => {
                  const st = failureState(f);
                  return (
                    <SetRow key={f.id} label={`${kindLabel(f.kind)} · ${f.title}${f.count > 1 ? ` · ${f.count}×` : ""}`} tip={`${new Date(f.last).toLocaleString(uiLocale())}${f.cron ? ` · ${f.cron}` : ""}\n${f.text}${f.note ? `\n${tr("Found: {note}", { note: f.note })}` : ""}`}>
                      {f.report?.url ? (
                        <a className={badgeClass(st.tone === "muted" ? "neutral" : st.tone)} href={f.report.url} target="_blank" rel="noreferrer">
                          {st.text}
                        </a>
                      ) : (
                        <Badge tone={st.tone === "muted" ? "neutral" : st.tone}>{st.text}</Badge>
                      )}
                      <Button variant="ghost" size="sm" onClick={() => openCareTask(f.task)}>
                        {tr("Open")}
                      </Button>
                    </SetRow>
                  );
                })}
              </SetGroup>
            </>
          );
        if (allBugs)
          return (
            <>
              <SetTitle title={tr("Reported bugs")}>
                <Button size="sm" onClick={() => setAllBugs(false)} tip={tr("Back to Care")}>
                  {tr("Back")}
                </Button>
              </SetTitle>
              <SetGroup>
                {bugRows === null && <SetRowsSkeleton rows={3} label={tr("Loading…")} meta={false} trailing="value" />}
                {bugRows?.length === 0 && <SetRow label={tr("None yet")} />}
                {bugRows?.map((r) => (
                  <SetRow key={r.id} label={`${r.kind === "idea" ? tr("Idea") : "Bug"} · ${new Date(r.at).toLocaleString(uiLocale())}`} tip={r.text || r.summary || undefined}>
                    {r.status === "github" && r.githubTask ? (
                      <Button variant="ghost" size="sm" onClick={() => openGithubTask(r.githubTask!)}>
                        {statusText(r.status)}
                      </Button>
                    ) : (
                      <span className={r.status === "refused" ? "warn" : "muted"}>{statusText(r.status)}</span>
                    )}
                  </SetRow>
                ))}
              </SetGroup>
            </>
          );
        return (
          <>
            <SetTitle title={tr("Maintenance")} />
            {updatesGroup}
            {updateSettings}
            {care === null && (
              <SetGroup title={tr("Automatic repairs")}>
                <SetRowsSkeleton rows={3} label={tr("Loading…")} trailing="switch" />
              </SetGroup>
            )}
            {care && (
              <>
                <SetGroup title={tr("Automatic repairs")} tip={tr("Taskdesk finds what fails, repairs it and reports problems in Taskdesk itself; all your devices")}>
                  <SetSwitch label={tr("Nightly check-up")} tip={tr("Every night at 03:30: updates, the day's failures, upstream reports and the retro (one card in the morning)")} on={care.nightly.on} disabled={!care.nightly.available} onChange={(on) => changeCare({ nightly: on }, on ? tr("Nightly check-up is on.") : tr("Nightly check-up is off."))} />
                  <SetRow label={tr("Last check-up")} tip={care.nightly.summary ? nightlyLine(care.nightly) : undefined}>
                    <span className="muted nightly-line">{care.nightly.summary ? nightlyLine(care.nightly).split(": ")[0] : nightlyLine(care.nightly)}</span>
                    {care.nightly.taskId && (
                      <Button variant="ghost" size="sm" onClick={() => openCareTask(care.nightly.taskId!)}>
                        {tr("Open")}
                      </Button>
                    )}
                  </SetRow>
                </SetGroup>
              </>
            )}
            <SetGroup title={tr("Bug reports")}>
              <SetRow label={tr("Report a bug or share an idea")} tip={tr("Review a public GitHub issue or send the report privately to the Taskdesk team. Keys, emails, names and addresses are masked.")}>
                <Button size="sm" onClick={() => void openReport({})} kbd="⇧Q">
                  {tr("Report a bug")}</Button>
              </SetRow>
              {!bugSending && <SetRow label={tr("Sending reports")} status={tr("Off on your Taskdesk: reports stay there")} />}
              {!!bugRows?.length && (
                <SetRow label={tr("Show all reported bugs")}>
                  <Button size="sm" onClick={() => setAllBugs(true)}>
                    {bugRows.length} ›
                  </Button>
                </SetRow>
              )}
            </SetGroup>
            {care && (
              <SetGroup title={tr("Failures, last 7 days")} tip={tr("Failed scheduled runs, gates that failed or were too slow, schedules Taskdesk paused, stuck Bots and errors")}>
                <SetRow label={tr("Show all failures")}>
                  <Button size="sm" onClick={() => setAllFailures(true)}>
                    {care.summary.total ? tr("{open} open, {fixed} fixed", { open: care.summary.open, fixed: care.summary.fixed }) : tr("None")} ›
                  </Button>
                </SetRow>
              </SetGroup>
            )}
            <SetAdvanced>
              {care && (
                <>
                  <SetSwitch label={tr("Repair failures at once")} tip={tr("When a scheduled run fails, an agent repairs it in that chat right away (once a day per schedule, no card); it asks you only when only you can fix it")} on={care.settings.repair} onChange={(on) => changeCare({ repair: on }, on ? tr("Failures get repaired at once.") : tr("No repairs at once; the nightly care run still looks at them."))} />
                  <SetRow label={tr("Send problems to the Taskdesk team")} tip={tr(care.github ? (care.sending ? "Problems whose cause is in Taskdesk itself go to {repo} on GitHub as {login}, else privately to the Taskdesk team. Masked: keys, emails, phone numbers, IPs, home folders, names and hosts. Your own scripts are never reported." : "Problems whose cause is in Taskdesk itself go to {repo} on GitHub as {login}. Masked: keys, emails, phone numbers, IPs, home folders, names and hosts. Your own scripts are never reported.") : care.sending ? "Problems whose cause is in Taskdesk itself go to {repo} on GitHub, else privately to the Taskdesk team. Masked: keys, emails, phone numbers, IPs, home folders, names and hosts. Your own scripts are never reported." : "Problems whose cause is in Taskdesk itself go to {repo} on GitHub. Masked: keys, emails, phone numbers, IPs, home folders, names and hosts. Your own scripts are never reported.", { repo: care.repo, login: care.github ?? "" })}>
                    <Segmented
                      as="span"
                      label={tr("Send problems to the Taskdesk team")}
                      value={care.settings.reports}
                      options={REPORT_CHOICES.map((c) => ({ value: c.id, label: tr(c.label), tip: tr(c.tip) }))}
                      onChange={(id) => changeCare({ reports: id }, id === "off" ? tr("No reports leave by themselves.") : id === "issue" ? tr("Problems in Taskdesk go upstream as issues.") : tr("Problems in Taskdesk go upstream as issues with a fix."))}
                    />
                  </SetRow>
                </>
              )}
                  <SetSwitch label={tr("Offer a report when Taskdesk hits an error")} tip={tr("A card in the chat asks you; nothing is sent without your click; all your devices")} on={bugOffers !== false} onChange={() => void toggleBugOffers()} />
            </SetAdvanced>
          </>
        );
      }
      case "todos":
        return <TodosSettingsPage flash={(t, o) => flash(t, o)} onImport={() => setSettings("todo-import")} inSidebar={sideShown("todos")} onSidebar={(on) => hideSideRow("todos", !on)} />;
      case "todo-import":
        return <TodoImportPage flash={(t, o) => flash(t, o)} />;
      case "memory":
        return <MemoryPage flash={(t) => flash(t)} />;
      case "load":
        return (
<LoadPage server={server} />
        );
      case "usage":
        return (
          <>
          <UsagePage
            onLimits={() => setSettings("accounts")}
            onOpenTask={(id) => {
              const t = tasksRef.current.find((x) => x.id === id);
              if (!t) return;
              leaveForTask();
              setTab(viewFor(t, isMultiplayer() ? myId() : null));
              setSelected(id);
            }}
          />
          </>
        );
      case "accounts":
        return (
          <>
            {mp ? (
              <ModelsPage
                onClose={closeSettings}
                onSaved={(m) => {
                  flash(m);
                  loadAccount();
                }}
                onSignIn={modelsSignIn}
              />
            ) : (
              accountSwitch
            )}
            {/* The model's context size: how long a chat gets before it is compacted. */}
            {devOn && (
              <SetAdvanced>
                <SetRow label={tr("Compact long chats at")} tip={tr("When a chat's conversation gets compacted: 400k is cheaper and faster per request, 1M keeps more context and uses more of the limits; for all your chats, ⇧K changes one chat")}>
                  <Segmented as="span" label={tr("Compact long chats at")} value={fullContext ? "1M" : "400k"} options={[{ value: "400k", label: "400k" }, { value: "1M", label: "1M" }]} onChange={(v) => pickFullContext(v === "1M")} />
                </SetRow>
              </SetAdvanced>
            )}
          </>
        );
      case "providers":
        // Shared server: the providers are on the Models page now (⇧A); old links land there.
        return mp ? (
          <ModelsPage
            onClose={closeSettings}
            onSaved={(m) => {
              flash(m);
              loadAccount();
            }}
            onSignIn={modelsSignIn}
          />
        ) : (
          cloneElement(accountSwitch, { providersOnly: true })
        );
      case "places":
        // Every machine you have (web/Environments.tsx): the Add menu (phone, computer, server, SSH environment), the
        // map of the Taskdesk network with the strip of the picked device, the list of the same devices, where new
        // tasks run, and Advanced (shared links, SSH). Load stays on G L and ⌘K; the address is in This device's strip.
        return (
          <EnvironmentsPage
            flash={flash}
            servers={servers}
            mesh={!!caps.mesh}
            places={placesShown}
            serverMode={server}
            hubName={hubLabel()}
            onPairPhone={has("iphone", caps) ? () => setSettings("phone") : undefined}
            placement={placesShown && server ? <ComputerPlacement /> : undefined}
          />
        );
      case "logins":
      case "connectors":
        if (settings === "connectors" && !mp) return folderConnectors;
        return (
          <Logins
            notice={connectorNotice}
            onAgent={(e, failed) => connectByAgent(e, failed)}
            openLevel={loginsLevel}
            onGithub={() => setSettings("connector-github")}
            onGithubSignIn={githubSignIn}
            onFolders={() => {
              setConnectorNotice(null);
              setSettings("folders");
            }}
            onClose={() => {
              closeSettings();
              setLoginsLevel(false);
              setConnectorNotice(null);
              api.loginsSummary().then((r) => setBrokenLogins(r.broken)).catch(() => {});
            }}
          />
        );
      case "folders":
        return folderConnectors;
      case "connector-github":
        return <GithubSettings flash={flash} onSignIn={githubSignIn} />;
      case "passwords":
        return (
          <>
            <PasswordsPage flash={flash} top={<>{featureSwitch("passwords")}{keysRow}</>} />
            <LiveAccesses kind="login" />
          </>
        );
      case "secrets":
        return (
          <>
            <SecretsPage flash={flash} onSection={(id) => setSettings(id)} />
          </>
        );
      case "mac":
        // On a server: the paired computers and what agents may do there. On a computer's own install: this computer.
        return server ? (
          <MacDialog onClose={closeSettings} onImport={() => setSettings("import")} top={featureSwitch("computerUse")} thisComputer={thisComputer} />
        ) : (
          <>
            <SetTitle title={tr("Your computer")} />
            <SetGroup>{featureSwitch("computerUse")}</SetGroup>
            {thisComputer}
          </>
        );
      case "import":
        return (
          <>
            <SetTitle title={tr("Import from your computer")} sub={tr("Connectors and their keys, memory, your rules and git from your paired computer. Logins are not copied: sign in here once.")} />
            <ImportComputer
              serverHost={location.hostname}
              onOpen={(what) => {
                if (what === "accounts") setAccounts(true);
                else if (what === "github") startTermFromSettings(tr("GitHub: sign in"), () => api.githubLogin(starOnSignIn));
                else setSettings(what === "passwords" ? "passwords" : "mac");
              }}
            />
          </>
        );
      case "phone":
        return (
          <>
            <PairPhone onClose={closeSettings} serverHost={!server && macPage?.side === "mac" ? macPage.agent.server : null} />
          </>
        );
      case "chats":
        return (
          <>
            <SetTitle title={tr("Messenger apps")} sub={tr("Its own accounts on your messengers. It answers where you wrote last.")} />
            <SetGroup>
              {featureSwitch("assistant")}
              {chatApps.map((c) => (
                <SetRow key={c.id} label={<span className="row-person"><ChatLogo id={c.id} /> {c.label}</span>}>
                  {c.state && c.state !== "Not linked" && <Badge tone={c.warn ? "warn" : c.state === "Linked" ? "ok" : "now"}>{tr(c.state)}</Badge>}
                  <Button size="sm" onClick={() => setSettings(c.id)} tip={c.keys ? tr("Open · {keys}", { keys: c.keys }) : undefined}>
                    {tr(c.state === "Linked" || c.warn ? "Open" : "Set up")} ›
                  </Button>
                </SetRow>
              ))}
            </SetGroup>
          </>
        );
      case "whatsapp":
        return <WhatsAppPage onChanged={loadWa} flash={flash} inboxOn={inboxOn} />;
      case "telegram":
        return <MessengerPage id="telegram" onChanged={loadChat} flash={flash} inboxOn={inboxOn} />;
      case "slack":
        return <MessengerPage id="slack" onChanged={loadChat} flash={flash} inboxOn={inboxOn} />;
      case "discord":
        return <MessengerPage id="discord" onChanged={loadChat} flash={flash} inboxOn={inboxOn} />;
      case "email":
        return <MessengerPage id="email" onChanged={loadChat} flash={flash} inboxOn={inboxOn} />;
      case "webhooks":
        return <WebhooksPane onFlash={flash} />;
      case "browser":
        return server ? (
          <>
            <AgentBrowserPage onOpenLive={() => (closeSettings(), setBrowserOpen({}))} onSites={() => setSettings("browser-sites")} onSignOut={() => setSettings("browser-signout")} onHomeIp={() => setSettings("home-ip")} />
            <YourChrome />
          </>
        ) : (
          <MacBrowserDialog onClose={closeSettings} onDone={flash} />
        );
      case "browser-sites":
        return <BrowserSitesPage flash={flash} />;
      case "home-ip":
        return <HomeIpPage flash={flash} />;
      case "browser-signout":
        return <SignOutSitesPage flash={flash} />;
    }
  })();
  // A page with an address (#/bots/new, #/bots/<id>) takes the main column's place (web/Page.tsx).
  const botEditTask = botEdit ? tasks.find((t) => t.id === botEdit && t.bot) : undefined;
  // A Bot's company is an issue group (one list for both): the suggestions are both.
  const companyChoices = [...new Set([...companiesOf(myBots), ...groupNames])].sort((a, b) => a.localeCompare(b));
  // The to-dos (web/Todos.tsx): the sidebar's row and the page share these.
  const todoProps = {
    tasks: tasks.filter((t) => (t.openTodos?.length || t.doneTodos?.length) && (!mp || isMine(t))),
    all: tasks,
    onOpen: (t: Task) => {
      const full = tasks.find((x) => x.id === t.id);
      if (!full) return flash(tr("That chat is gone."));
      setCreating(false);
      leaveListPage();
      setTab(viewFor(full, isMultiplayer() ? myId() : null, Date.now()));
      setSelected(full.id);
      setPhoneChat(true);
    },
    onTick: (t: Task, i: number, done = true) => {
      const card = [...(eventsOf(t.id) ?? [])].reverse().find((e) => e.kind === "done");
      const todos = card?.kind === "done" ? card.todos?.map((x, j) => (j === i ? { ...x, done } : x)) : undefined;
      const call = () => api.todo(t.id, i, done);
      return card && todos ? patchNow(t.id, card.id, { todos }, call) : call();
    },
    onError: (m: string) => flash(m),
  };
  // Later and Workflows (web/TaskPages.tsx): a row opens its task, the sidebar's list stays on its view.
  const taskPageProps = {
    now,
    where: (t: Task) => (t.bot ? t.bot.name : t.incognito ? "Incognito" : folderName(t.cwd)),
    owner: (t: Task) => (mp && !isMine(t) ? personName(t.owner) : null),
    onOpen: (t: Task) => {
      setCreating(false);
      leaveListPage();
      setSelected(t.id);
      setPhoneChat(true);
    },
  };
  // To-dos beside the task (web/side.ts, web/Side.tsx): the whole To-dos page right of the chat. Its count: my open
  // to-dos (the done cards' ones are issues too).
  const sideCount = myTodoCount;
  /** A link to a task in a chat (a parent, "Side chat opened"). A side chat is no row of the lists: its main task's row
   *  stands for it, and it opens as that task's side chat (in the side panel on a wide screen, `sideMove`). */
  const openLinkedTask = (id: string) => {
    const hit = linkTarget(id, tasksAll, tasks);
    if (!hit) return false;
    if (!filterTasks([hit.row], who).length) {
      if (onlyMine) return false;
      setWho("all");
    }
    setTab(viewFor(hit.row, isMultiplayer() ? myId() : null, Date.now()));
    setSelected(hit.open.id);
    setPhoneChat(true);
    return true;
  };
  const askGoal: AskGoal = (text, baselineId) => reply(
    baselineId
      ? tr("Measure the baseline for the existing goal {goal} (ID {id}). Use its saved measurement definition and source. If available, fill the same draft with the baseline action. Leave tracking off.", { goal: text, id: baselineId })
      : tr("Propose a measurable Bot goal and check its baseline. Wait for my approval before tracking or optimizing. Goal: {goal}", { goal: text }),
    "continue", undefined, undefined, task ?? undefined,
  );
  const chatEl = task ? (
    <Chat
      stepsMode={stepsMode}
      key={task.id}
      task={task}
      onBotDetails={botId ? togglePanel : undefined}
      botDetailsExpanded={!!botId && (wideDetails ? detailsShown : panel)}
      setupSession={setupTaskOpen}
      events={events[task.id]}
      loadError={evErrors[task.id]}
      onRetryLoad={() => loadEvents(task.id, true, true)}
      onOlder={(all) => loadOlder(task.id, all)}
      info={info[task.id] ?? null}
      panelOpen={detailsShown}
      composerRef={composerRef}
      composing={composing || phone}
      onOpenComposer={openComposer}
      onCloseComposer={closeComposer}
      onLetGoComposer={letGoComposer}
      onReply={reply}
      onDictated={replyDictated}
      onCommand={runCommand}
      onFork={(evId) => forkTask(task, evId)}
      onCancelQueued={(evId) => patchNow(task.id, evId, { hidden: "cancelled" }, () => api.cancelQueued(task.id, evId)).then(() => true, (e: Error) => (flash(e.message), false))}
      onRetryUnsent={(evId) => void retryUnsent(task.id, evId).catch((e: Error) => !(e instanceof KeptUnsent) && flash(tr("Not sent: {error}", { error: e.message })))}
      onDiscardUnsent={(evId) => discardUnsent(task.id, evId)}
      onArchive={() => void archive()}
      onUndo={() => void undo()}
      onCloseStack={(stackId) => patchNow(task.id, stackId, { closed: tr("Closed by you") }, () => api.stackClose(task.id, stackId))}
      onBack={phone ? () => setPhoneChat(false) : undefined}
      onNext={(i, note) => void pickNext(i, note)}
      onPick={pick}
      onRemind={(until, from) => void setReminder(until, from)}
      onRemindCustom={() => !denied(task, "remind") && setRemind(true)}
      onNextMany={(idx, note) => void pickNextMany(idx, note)}
      onExplain={(cardId, index, text) => {
        void api.explain(task.id, cardId, index, text).catch((e: Error) => flash(tr("Not sent: {error}", { error: e.message })));
      }}
      onTodo={(i, done) => {
        // The tick shows at once on the last done card (the one the service changes); the call runs behind.
        const card = [...(events[task.id] ?? [])].reverse().find((e) => e.kind === "done");
        const todos = card?.kind === "done" ? card.todos?.map((t, j) => (j === i ? { ...t, done } : t)) : undefined;
        const call = () => api.todo(task.id, i, done);
        void (card && todos ? patchNow(task.id, card.id, { todos }, call) : call()).catch((e: Error) => flash(e.message));
      }
      }
      onShell={() => openShell()}
      onOpenChanges={!task.incognito && canDo(task, "terminal") ? () => openTool(instanceOf(task.id, "changes")) : undefined}
      shellInPanel={devOn}
      onExport={() => void exportMarkdown(task)}
      onTogglePanel={togglePanel}
      sidePanelOpen={!!panelOpen}
      onToggleSidePanel={toggleSidePanel}
      onServerBrowser={server ? () => setBrowserOpen({ url: task && isMine(task) ? openBrowserAsk(task, events) : undefined }) : undefined}
      onSwitchAccount={() => setAccounts(true)}
      onMoveTask={placesShown && !task.incognito && canDo(task, "place") ? () => setPlacesOpen(true) : undefined}
      top={() => {
        const b = task.bot || task.channel ? bots.find((x) => x.id === task.id) : undefined;
        const activeSched = !task.bot && !task.channel ? (task.workflow?.jobs ?? []).filter((j) => !j.paused) : [];
        const firstJob = activeSched[0];
        const firstJobName = firstJob ? firstJob.title || schedTitle(firstJob.prompt) : "";
        const stopBtn = firstJob ? (
          <Button
            size="sm"
            variant="outline"
            className="sched-strip-stop"
            disabled={!isMine(task)}
            tip={tr("Stop all scheduled runs on this chat")}
            onClick={() =>
              !denied(task, "schedule") &&
              void mutate(task.id, patches.unschedule(), () => api.action(task.id, "unschedule")).then(
                () => flash(tr("Schedule ended.")),
                (e) => flash((e as Error).message),
              )
            }
          >
            {tr("Stop schedule")}
          </Button>
        ) : null;
        const schedStrip = firstJob ? (
          <div className="sched-strip" role="status">
            <div className="sched-pill">
              <span className="sched-dot" aria-hidden />
              <span className="sched-strip-text">
                {activeSched.length === 1 ? cronText(firstJob.cron, true) : tr("{n} schedules", { n: activeSched.length })}
                <span className="sched-pill-note"> · {tr("keeps running even if archived")}</span>
              </span>
              {stopBtn}
            </div>
          </div>
        ) : null;
        // A phone has no side panel: the side chats are tabs above the chat there (a wide screen: the Side chat tab).
        const tabs = phone && mainTask && sideTabs.length > 0 && (
          <SideTabs
            main={mainTask}
            sides={sideTabs}
            current={task.id}
            onOpen={(id) => setSelected(id)}
            onNew={mainTask.status !== "archived" ? () => void newSideChat() : undefined}
            onClose={(t) => (t.id === task.id ? void archive() : void mutate(t.id, patches.archive(), () => api.action(t.id, "archive")).catch((e) => flash((e as Error).message)))}
          />
        );
        const botTop = botId && !wideDetails && !detailsHere ? (
          <BotTopBento
            task={task}
            stats={statsOf(task.id)}
            onExpand={(view, param) => {
              setBotInitialView(view ? { view, param, nonce: Date.now() } : null);
              setPanel(true);
            }}
          />
        ) : null;
        return botTop || b || schedStrip || tabs ? (
          <>
            {botTop}
            {b && (
              <div className="bot-tiles-wrap">
                <BotTiles b={b} now={now} onSettings={() => (b.channel === "inbox" ? openInboxChannels() : b.channel ? setSettings(assistantSection()) : setBotEdit(task.id))} />
              </div>
            )}
            {schedStrip}
            {tabs}
          </>
        ) : undefined;
      }}
      parent={(() => {
        const by = task.createdBy;
        const id = by && by.kind !== "person" ? by.taskId : null;
        const p = id ? linkTarget(id, tasksAll, tasks)?.open : undefined;
        return p ? { id: p.id, title: p.title } : undefined;
      })()}
      onOpenTask={openLinkedTask}
    />
  ) : null;
  // The side panel's Side chat tab (wide screens): one tab per side chat on top, the chat picked there below it. It is a
  // whole chat (messages, cards, its own reply box, voice) for the side task; the app's chat keys reach it while the
  // person works in it (chatowner.ts). Mounted only while the tab shows.
  const sideChatEl = sideChat && mainTask ? (
    <Chat
      stepsMode={stepsMode}
      key={sideChat.id}
      embedded
      task={sideChat}
      events={events[sideChat.id]}
      loadError={evErrors[sideChat.id]}
      onRetryLoad={() => loadEvents(sideChat.id, true, true)}
      onOlder={(all) => loadOlder(sideChat.id, all)}
      info={info[sideChat.id] ?? info[mainTask.id] ?? null}
      panelOpen={false}
      composerRef={sideComposerRef}
      composing={sideComposing}
      onOpenComposer={openSideComposer}
      onCloseComposer={closeSideComposer}
      onLetGoComposer={closeSideComposer}
      onReply={(text, mode, askId, full) => reply(text, mode, askId, full, sideChat)}
      onDictated={(take, text, mode, askId, full) => replyDictated(take, text, mode, askId, full, sideChat)}
      onCommand={(c, card) => void runCommand(c, card, sideChat)}
      onFork={(evId) => forkTask(sideChat, evId)}
      onCancelQueued={(evId) => patchNow(sideChat.id, evId, { hidden: "cancelled" }, () => api.cancelQueued(sideChat.id, evId)).then(() => true, (e: Error) => (flash(e.message), false))}
      onRetryUnsent={(evId) => void retryUnsent(sideChat.id, evId).catch((e: Error) => !(e instanceof KeptUnsent) && flash(tr("Not sent: {error}", { error: e.message })))}
      onDiscardUnsent={(evId) => discardUnsent(sideChat.id, evId)}
      onArchive={() => archiveSideChat(sideChat)}
      onUndo={() => void undo()}
      onCloseStack={(stackId) => patchNow(sideChat.id, stackId, { closed: tr("Closed by you") }, () => api.stackClose(sideChat.id, stackId))}
      onNext={(i, note) => void pickNext(i, note, sideChat)}
      onPick={(r, askId, note) => pick(r, askId, note, sideChat)}
      onRemind={(until, from) => void setReminder(until, from, sideChat)}
      onRemindCustom={() => flash(tr("Pick a time in the main chat (H) or on the card's remind options."))}
      onOpenChanges={!mainTask.incognito && canDo(mainTask, "terminal") ? () => openTool(instanceOf(mainTask.id, "changes")) : undefined}
      onNextMany={(idx, note) => void pickNextMany(idx, note, sideChat)}
      onExplain={(cardId, index, text) => {
        void api.explain(sideChat.id, cardId, index, text).catch((e: Error) => flash(tr("Not sent: {error}", { error: e.message })));
      }}
      onTodo={(i, done) => {
        const card = [...(events[sideChat.id] ?? [])].reverse().find((e) => e.kind === "done");
        const todos = card?.kind === "done" ? card.todos?.map((t, j) => (j === i ? { ...t, done } : t)) : undefined;
        const call = () => api.todo(sideChat.id, i, done);
        void (card && todos ? patchNow(sideChat.id, card.id, { todos }, call) : call()).catch((e: Error) => flash(e.message));
      }}
      onShell={() => openShell()}
      onExport={() => void exportMarkdown(sideChat)}
      onTogglePanel={togglePanel}
      onSwitchAccount={() => setAccounts(true)}
      onMoveTask={placesShown && !sideChat.incognito && canDo(sideChat, "place") ? () => setPlacesOpen(true) : undefined}
      onOpenTask={openLinkedTask}
    />
  ) : null;
  const sideChatPane = mainTask && sideChat ? (
    <div className="side-chat-pane" ref={sideRootRef}>
      <SideTabs
        sides={sideTabs}
        current={sideChat.id}
        onOpen={(id) => {
          pickSide(mainTask.id, id);
          giveSideInput();
        }}
        onNew={mainTask.status !== "archived" ? () => void newSideChat() : undefined}
        onClose={archiveSideChat}
      />
      {sideChatEl}
    </div>
  ) : null;
  const projectId = route.page === "project" ? route.id : null;
  const activeProject = sidebarSort.projects.find((p) => p.id === projectId);
  const pageView = projectId ? (
    <ProjectPage
      key={projectId}
      project={activeProject}
      membership={sidebarSort.taskProjects}
      liveTasks={serverTasks}
      onBack={() => closePage("project")}
      onSave={(cwd, instructions, appearance) => saveSidebar(updateProject(sidebarRef.current, projectId, cwd, instructions, appearance))}
      onNew={() => {
        if (!activeProject) return;
        newProjectTask(activeProject.name);
      }}
      onOpen={(t) => {
        setTasks((live) => mergeSome(live, [t]));
        leaveListPage();
        setTab(viewFor(t, isMultiplayer() ? myId() : null, Date.now()));
        setSelected(t.id);
        setPhoneChat(true);
      }}
    />
  ) : botEditTask ? (
    <BotSettings key={botEditTask.id} task={botEditTask} onClose={() => setBotEdit(null)} flash={flash} />
  ) : inboxPage && !inboxOn ? (
    featuresLoaded ? (
      <Empty page icon={<I.tray />} title={tr("Inbox is turned off")}>
        <p>{tr("Inbox is an experimental beta feature and is not ready to use. Turn it on in Settings › App › Advanced only if you want to test it.")}</p>
        <Button onClick={() => { setSettings("app"); setSettingJump({ find: "Inbox", at: Date.now() }); }}>{tr("Open Settings")}</Button>
      </Empty>
    ) : null
  ) : inboxPage && !inboxThread ? (
    <InboxList
      data={inbox}
      now={now}
      onOpen={(id) => go({ page: "inbox", thread: id })}
      flash={flash}
      markOf={inboxMark}
    />
  ) : todosPage && !(phone && phoneTab === "todos") ? (
    <IssuesPage tasks={tasks} multi={mp} onOpenTask={todoProps.onOpen} flash={flash} onBack={() => closePage("todos")} onBeside={() => showSide()} />
  ) : laterPage ? (
    <LaterPage {...taskPageProps} tasks={byTab.reminders} onBack={() => closePage("later")} onBackNow={(t) => {
      remember(t, "Brought back {title}");
      mutate(t.id, patches.unremind(), () => api.action(t.id, "unremind")).then(() => flash(tr("Back in Needs you: {title}", { title: t.title })), (e) => flash((e as Error).message));
    }} />
  ) : flowsPage ? (
    <ScheduledPage {...taskPageProps} tasks={flowTasks} flash={flash} onNew={newScheduled} onBack={() => closePage("workflows")} />
  ) : snippetsPage && !inboxOn ? (
    featuresLoaded ? (
      <Empty page icon={<I.tray />} title={tr("Inbox is turned off")}>
        <p>{tr("Inbox is an experimental beta feature and is not ready to use. Turn it on in Settings › App › Advanced only if you want to test it.")}</p>
        <Button onClick={() => { setSettings("app"); setSettingJump({ find: "Inbox", at: Date.now() }); }}>{tr("Open Settings")}</Button>
      </Empty>
    ) : null
  ) : snippetsPage ? (
    <SnippetsPage onBack={() => closePage("snippets")} flash={flash} />
  ) : designPage ? (
    <DesignGallery onBack={() => closePage("design")} />
  ) : null;
  const stackOwnsArrows = !!(toast?.next && task && !creating && !pageView && !(botsBoard && botsShown) && (!phone || phoneChat) &&
    dockOf(events[task.id] ?? [], task.status !== "archived", myId()).stack);
  const sideHere = todosShown && !pageView;
  const sideSplit = sideHere;
  // The right panel: not beside a page (Later, Scheduled, a Bot's settings, …), which takes the chat's place.
  // On a phone only with the chat on screen (not over the task list).
  const panelHere = pageView || (phone && !phoneChat && !creating) ? null : panelOpen;
  panelTabsRef.current = panelHere === "tabs";
  const panelFullHere = panelFull && panelHere === "tabs";
  // The setup chat's checklist takes the right column while the panel shows nothing.
  const railHere = !panelHere && !besideSettings && setupTaskOpen && !creating && !pageView;
  // Details beside the chat: only while the side panel shows nothing (either one of the two).
  const detailsHere = detailsShown && !panelHere && !besideSettings && !todosShown && !pageView;
  const columns = panelHere ? (panelNarrow ? "with-panel" : `with-preview${browserDocked ? " with-browser" : ""}`) : besideSettings ? "with-preview" : detailsHere || railHere ? "with-panel" : "";
  const tabOf = (id: TabId): PanelTab => {
    const path = filePath(id);
    if (path !== null) return { id, label: baseName(path), icon: <I.code />, title: path };
    const tool = toolOf(id);
    const look = TOOL_LOOK[tool];
    const n = instOf(id);
    const key = task ? instKey(task.id, id) : "";
    // Its own name: the page a Local browser tab shows, the file a Files tab shows.
    // A Local browser tab is named by the page it shows, short like a browser tab ("Google", "report"; previewTabName), with a
    // globe for a web page; its list of pages keeps the tool's name.
    const shown = tool === "local-browser" && previews[key] && !previews[key].closed && !previewLists[key] ? previews[key] : null;
    const moved = shown && previewWhere[key] && previewWhere[key].split("#")[0] !== shown.url.split("#")[0] ? previewWhere[key] : "";
    const page = shown ? localBrowserTabName(moved ? { url: moved, label: "" } : shown) : "";
    const file = tool === "files" && key ? openFilesOf(key).active : null;
    // A Files tab open in several tabs: each is named by its file, else numbered ("Files 2"); one alone keeps the tool's name.
    const several = panelVisible.filter((x) => !x.startsWith("file:") && toolOf(x) === tool).length > 1;
    const numbered = n > 1 ? tr("{tool} {n}", { tool: tr(look.label), n: String(n) }) : tr(look.label);
    const label = page || (several ? (file ? baseName(file) : numbered) : tr(look.label));
    const icon = shown ? (localBrowserKind(shown.url) === "file" ? <I.artifact /> : <I.globe />) : look.icon;
    return { id, label, icon, title: shown ? `${localBrowserName(shown)} · ${shown.url}` : file || (n > 1 ? label : undefined) };
  };
  const counts = changeCounts && changeCounts.files ? (
    <>
      <span className="diff-add">+{changeCounts.adds}</span> <span className="diff-del">−{changeCounts.dels}</span>
    </>
  ) : null;
  const launcherItems: LauncherItem[] = !task || creating
    ? []
    : ([
        { id: "local-browser", keys: "V", run: () => openNewTool("local-browser") },
        ...(server && has("browser", caps) ? [{ id: "browser" as const, keys: "⇧B", run: () => (browserDockMode ? openTool("browser") : setBrowserOpen({ url: isMine(task) ? openBrowserAsk(task, events) : undefined })) }] : []),
        ...(devOn && !task.incognito ? [{ id: "changes" as const, keys: "D", extra: counts, run: () => !denied(task, "terminal") && openNewTool("changes") }] : []),
        ...(!task.incognito ? [{ id: "files" as const, keys: "F", run: () => !denied(task, "terminal") && openNewTool("files") }] : []),
        ...(devOn && !task.incognito ? [{ id: "terminal" as const, keys: "T", run: () => void openNewTool("terminal") }] : []),
        // Side chats (N): the tab when the task has some, else a new one.
        ...(!phone && !task.channel && !task.incognito && task.status !== "archived" ? [{ id: "chat" as const, keys: "N", run: () => (sideTabs.length ? openTool("chat") : void newSideChat()) }] : []),
      ] as Omit<LauncherItem, "label" | "icon">[]).map((it) => ({ ...it, label: tr(TOOL_LOOK[it.id].label), icon: TOOL_LOOK[it.id].icon }));
  const searchCtx = { server, mp, electron: inElectron };
  // ⌘K finds settings rows too (web/settingssearch.ts): typed only, below the commands.
  const settingRows = settingsRows(settingsSections, searchCtx, catalogEntries(mp));
  const settingCommands = (q: string): PaletteCommand[] =>
    searchSettings(q, settingRows, 8).map((h) => ({ id: `setting:${h.key}`, label: h.isSection ? `${h.label} settings` : h.label, group: "Settings", hint: h.isSection ? "" : hitWhere(h) }));
  // ⌘K finds a task by its pull request: a PR number, "repo#123" or the PR's link (web/prs.ts, Task.prs).
  const prTaskCommands = (q: string): PaletteCommand[] => {
    const pr = prQuery(q);
    if (!pr) return [];
    return filterTasks(tasks, who)
      .filter((t) => hasPr(t.prs, pr))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8)
      .map((t) => ({ id: `pr-task:${t.id}`, label: t.title, group: "Chats", hint: (t.prs ?? []).filter((p) => hasPr([p], pr)).join(", ") }));
  };
  const paletteExtra = (q: string): PaletteCommand[] => [...prTaskCommands(q), ...settingCommands(q)];
  // ⌘K in the Inbox (inboxcommands.ts): the commands for the selected conversation come first, each with its key.
  const paletteCommands = (): PaletteCommand[] =>
    inboxOn && inboxPage ? [...inboxCommands(inboxSel()).map((c) => ({ id: `inbox:${c.act}`, label: c.label, group: tr("Inbox"), keys: c.keys, hint: c.hint })), ...commands] : commands;
  // ⌘K's snippet commands (Snippets.tsx): insert and save go to the compose typed in last, new and manage open the page.
  const runSnippet = (what: string) => {
    if (what === "insert") return void (insertSnippetCommand() || flash(tr("Open a reply (R) or a new mail (C) first.")));
    if (what === "save") return void (saveSnippetCommand() || flash(tr("Open a reply (R) or a new mail (C) first.")));
    if (what === "new") (requestNewSnippet(), window.dispatchEvent(new Event(SNIPPET_NEW)));
    go({ page: "snippets" });
  };
  const runPalette = (id: string) => {
    if (id.startsWith("inbox:snippet:")) return runSnippet(id.slice("inbox:snippet:".length));
    if (id.startsWith("inbox:")) return void window.dispatchEvent(new CustomEvent(INBOX_ACT, { detail: id.slice("inbox:".length) }));
    if (id.startsWith("pr-task:")) {
      const t = tasksRef.current.find((x) => x.id === id.slice("pr-task:".length));
      if (!t) return;
      setCreating(false);
      setTab(viewFor(t, isMultiplayer() ? myId() : null, Date.now()));
      setSelected(t.id);
      return;
    }
    if (!id.startsWith("setting:")) return runCmd(id);
    const h = settingRows.find((r) => `setting:${r.key}` === id);
    if (!h) return;
    setCreating(false);
    setSettings(h.section);
    setSettingJump(h.isSection ? null : { find: h.find, at: Date.now() });
  };
  const settingsScreen = (
    <Settings
      sections={settingsSections}
      section={settingsId}
      onSection={setSettings}
      onPreload={(id) => {
        if (id === "voice") VoicePage.preload();
        else if (id === "accounts" || id === "providers") ModelsPage.preload();
        else if (id === "memory") MemoryPage.preload();
        else if (id === "usage") UsagePage.preload();
        else if (id === "passwords") PasswordsPage.preload();
        else if (id === "secrets") SecretsPage.preload();
        else if (id === "browser") AgentBrowserPage.preload();
        else if (id === "browser-sites") BrowserSitesPage.preload();
        else if (id === "home-ip") HomeIpPage.preload();
        else if (id === "browser-signout") SignOutSitesPage.preload();
        else if (id === "webhooks") WebhooksPane.preload();
        else if (id === "places" || id === "network") EnvironmentsPage.preload();
        else if (id === "phone") PairPhone.preload();
        else if (id === "import") ImportSessions.preload();
      }}
      onClose={closeSettings}
      ctx={searchCtx}
      jump={settingJump}
      beside={besideSettings}
      onBeside={task && !creating && !phone ? toggleSettingsBeside : undefined}
    >
      {settingsPane}
    </Settings>
  );
  // The To-dos badge of the phone's bottom bar: my open to-dos (my done cards' ones included).
  const todoCount = myTodoCount ?? 0;
  // A slash command of the reply box (Chat.tsx, slash.ts) that is a Taskdesk button: its ⌘K command, the details
  // panel, or a new conversation (/clear).
  const slashCtx = useRef({ commands, task, flash });
  slashCtx.current = { commands, task, flash };
  useEffect(() => {
    const on = (e: Event) => {
      const { slash } = (e as CustomEvent<SlashRunDetail>).detail;
      const { commands: cmds, task: t, flash: say } = slashCtx.current;
      const run = slash.run;
      if (run.kind === "output") {
        if (!t) return;
        return void api.slashOut(t.id, slash.name).catch((err: Error) => say(err.message));
      }
      if (run.kind === "clear") {
        if (!t) return;
        return void api
          .clear(t.id)
          .then((r) => say(r.already ? tr("This chat has no conversation yet.") : tr("Conversation cleared: the next message starts fresh.")))
          .catch((err: Error) => say(err.message));
      }
      if (run.kind !== "command") return;
      const c = cmds.find((x) => x.id === run.id && x.when !== false);
      if (c) c.run();
      else say(`/${slash.name} is not available here.`);
    };
    window.addEventListener(SLASH_RUN, on);
    return () => window.removeEventListener(SLASH_RUN, on);
  }, []);
  // One sidebar row: the main list and the folded sections use the same layout.
  const rowFor = (t: Task, head: string | null, drawer = false, botProject?: string, drawerId?: string) => {
      const v = viewOf(t, now);
      const mark = rowMark(t, v, needsYou(t));
      const markText = tr(rowMarkText(t, mark));
      const run = nextRun(t);
      const theirs = mp && !isMine(t);
      const shown = splitIssueKey(serverText(t.title));
      const face = t.bot?.face?.trim();
      // A Bot's row always carries the Bot's name (its tasks' own titles change with each wake-up).
      const title = t.bot?.name?.trim() || (face && shown.title.startsWith(face) ? shown.title.slice(face.length).trim() : shown.title);
      const isCurrentChat = t.id === rowSel && !creating && !botsBoard && !listPage;
      const botDrag = !drawer && botsMode && !!t.bot && !t.channel && !isEndedBot(t);
      const rowDrop = botDrag && botDrop?.kind === "row" && botDrop.id === t.id ? ` drop-${botDrop.pos}` : "";
      return (
        <Fragment key={t.id}>
        {head === OFFER_HEAD && <div className="side-group side-offer"><I.handover />{tr("Waiting for you to take over")}</div>}
        {head && (head === PINNED_HEAD || head === REST_HEAD || head === WORKING_HEAD) && <div className="side-group">{tr(head === PINNED_HEAD ? "Pinned" : head === WORKING_HEAD ? "Working" : "Chats")}</div>}
        {head && head !== OFFER_HEAD && head !== PINNED_HEAD && head !== REST_HEAD && head !== WORKING_HEAD && (
          <div
            className={`side-group ${dropOn === head ? "drop" : ""}`}
            onDragOver={folderSort ? (e) => (e.preventDefault(), setDropOn(head)) : undefined}
            onDragLeave={folderSort ? () => setDropOn(null) : undefined}
            onDrop={
              folderSort
                ? (e) => {
                    e.preventDefault();
                    setDropOn(null);
                    const id = e.dataTransfer.getData("text/x-taskdesk-task");
                    if (id) moveChat(id, head === NO_FOLDER ? null : head);
                  }
                : undefined
            }
          >
            {head}
          </div>
        )}
        <button
          type="button"
          draggable={botDrag || folderSort || undefined}
          onDragStart={
            botDrag
              ? (e) => {
                  e.dataTransfer.setData("text/x-taskdesk-bot", t.id);
                  e.dataTransfer.effectAllowed = "move";
                }
              : folderSort
                ? (e) => e.dataTransfer.setData("text/x-taskdesk-task", t.id)
                : undefined
          }
          onDragEnd={botDrag ? () => (endSpring(), setBotDrop(null)) : undefined}
          onDragOver={
            botDrag
              ? (e) => {
                  if (!e.dataTransfer.types.includes("text/x-taskdesk-bot")) return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const pos = e.clientY < r.top + r.height / 2 ? "before" : "after";
                  setBotDrop((cur) => (cur?.kind === "row" && cur.id === t.id && cur.pos === pos ? cur : { kind: "row", id: t.id, pos }));
                }
              : undefined
          }
          onDragLeave={botDrag ? () => setBotDrop((cur) => (cur?.kind === "row" && cur.id === t.id ? null : cur)) : undefined}
          onDrop={
            botDrag
              ? (e) => {
                  const id = e.dataTransfer.getData("text/x-taskdesk-bot");
                  if (!id) return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const pos = e.clientY < r.top + r.height / 2 ? "before" : "after";
                  setBotDrop(null);
                  reorderBot(id, t.id, pos, botProject ?? NO_FOLDER);
                }
              : undefined
          }
          onContextMenu={(e) => {
            e.preventDefault();
            setRowMenu({ x: e.clientX, y: e.clientY, taskId: t.id });
          }}
          onPointerEnter={t.bot ? startBotRowHover : undefined}
          onPointerMove={t.bot ? followBotPointer : undefined}
          onPointerLeave={t.bot ? stopBotRowHover : undefined}
          onPointerCancel={t.bot ? stopBotRowHover : undefined}
          className={`srow ${boldRow(t, pinWho(), t.id === rowSel) ? "unread" : ""} ${t.bot ? "bot" : ""} ${isPriority(t, now) ? "prio" : ""} ${offeredToMe(t, myId()) ? "offer" : ""} ${isCurrentChat ? "sel" : ""} ${!drawer && !botsMode && v !== listTab && !(listTab === "input" && v === "working" && !workingTab) && !isPinned(t, pinWho()) ? "moved" : ""}${rowDrop}`}
          aria-current={isCurrentChat ? "true" : undefined}
          data-k={rowKind(t, v, needsYou(t))}
          title={`${theirs ? personName(t.owner) + " · " : ""}${rowStatus(t, v, run) || tr("Done")}`}
          onClick={() => {
            setCreating(false);
            setBotsBoard(false);
            leaveListPage();
            setSelected(chatOf(t.id));
            setPhoneChat(true);
          }}
        >
          {isCurrentChat && <span className="srow-selection" aria-hidden="true" />}
          {t.bot ? (
            <span className="srow-face" aria-hidden="true">
              <BotFace
                state={expression(t)}
                alert={(mark === "question" || mark === "error" || mark === "limit" || mark === "passkey" ? mark : null) as BotAlert}
                face={face || "🤖"}
                size={28}
                rowHover
              />
            </span>
          ) : offeredToMe(t, myId()) ? <span className="srow-offer-mark" aria-hidden="true"><I.handover /></span> : <StatusMark className="row-mark" state={mark} label={markText} title={markText} />}
          <span className="srow-text">
            <span className="srow-title">
              {isPriority(t, now) && (
                <span className="srow-prio" title={priorityLeft(t, now) ? tr("Priority, {time} left · ⇧X to change", { time: priorityLeft(t, now) ?? "" }) : tr("Priority · ⇧X to change")} aria-label={tr("Priority")}>
                  <I.zap />
                </span>
              )}
              <Highlight text={title} query={query} />
              {isPriority(t, now) && priorityLeft(t, now) && <span className="srow-prio-left">{priorityLeft(t, now)}</span>}
            </span>
            {(() => {
              // Every row has a second line: one status word (web/rowstatus.ts), never empty. The coloured dot sits left of both lines.
              const offered = offeredToMe(t, myId());
              const st = offered ? tr("From {name} · take it over?", { name: personName(t.ownerOffer?.from) }) : rowStatus(t, v, run) || tr("Done");
              return (
                <span className={`srow-st ${offered ? "srow-st-offer" : ""}`} title={st}>
                  {theirs && !offered && <span className="srow-owner">{personName(t.owner)} · </span>}
                  <span className="srow-st-text">{st}</span>
                </span>
              );
            })()}
          </span>
          {mp && who === "all" && t.owner && (!botsMode || theirs) && (
            <span className="srow-col srow-own">
              <Avatar person={t.owner} size={18} title={theirs ? personName(t.owner) : tr("You")} />
            </span>
          )}
          {((t.bot && anyTimerRow) || (t.busy && t.turnStartedAt && !t.placeWait)) && <span className="srow-col srow-tm">{t.busy && t.turnStartedAt && !t.placeWait && <RowTimer since={t.turnStartedAt} />}</span>}
          {t.channel === "inbox" && inboxSourceOf.get(t.id) && (
            <span className="srow-col srow-chan">
              <InboxBadge channel={inboxSourceOf.get(t.id)!.channel} connector={inboxSourceOf.get(t.id)!.connector} account={inboxSourceOf.get(t.id)!.account} small />
            </span>
          )}
          {(() => {
            const n = countSides(t);
            return n > 0 ? <span className="srow-sides" title={tr("{n} chats: open one with ⇧← / ⇧→", { n: n + 1 })}>{tr("{n} chats", { n: n + 1 })}</span> : null;
          })()}
          {drawer && v === "reminders" && t.remindAt && (
            // Draft: a Later row shows when it comes back; a click changes the time (the remind picker, H).
            <span
              role="button"
              tabIndex={-1}
              className="srow-when"
              data-tip={`${tr("Back {when}", { when: whenText(t.remindAt, now, tr) })} · ${tr("Click to change")} · H`}
              onClick={(e) => {
                e.stopPropagation();
                if (denied(t, "remind")) return;
                setSelected(t.id);
                setRemind(true);
              }}
            >
              <I.clock />
              {shortIn(t.remindAt - now)}
            </span>
          )}
          {drawer && drawerId === "workflows" && nextRun(t) !== null && Number.isFinite(nextRun(t)) && (
            // A Scheduled row shows when it runs next (the soonest of its jobs).
            <span className="srow-when srow-when-run" data-tip={tr("Next run {when}", { when: nextRunText(nextRun(t)!, now) })}>
              <I.clock />
              {runAtShort(nextRun(t)!, now)}
            </span>
          )}
          {((!t.bot && t.status === "archived") || isEndedBot(t)) && !t.channel && !(drawer && !t.bot && t.workflow?.jobs.length) && (
            // Archived chat or Ended Bot row: Restore / Unarchive + More on hover.
            <span className="srow-acts">
              <span
                role="button"
                tabIndex={-1}
                className="srow-pin"
                aria-label={t.bot ? tr("Restore Bot") : tr("Unarchive")}
                data-tip={t.bot ? tr("Restore Bot") : `${tr("Unarchive")} · E`}
                onClick={(e) => {
                  e.stopPropagation();
                  archiveRow(t);
                }}
              >
                <I.reply />
              </span>
              {t.bot && (
                <span
                  role="button"
                  tabIndex={-1}
                  className="srow-pin srow-more"
                  aria-label={tr("More")}
                  data-tip={tr("More")}
                  onClick={(e) => {
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    setRowMenu({ x: r.left, y: r.bottom + 2, taskId: t.id });
                  }}
                >
                  <I.more />
                </span>
              )}
            </span>
          )}
          {botsMode && t.bot && !isEndedBot(t) && !t.channel && (
            <span className="srow-acts">
              <span
                role="button"
                tabIndex={-1}
                className="srow-pin srow-more"
                aria-label={tr("More")}
                data-tip={tr("More")}
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  setRowMenu({ x: r.left, y: r.bottom + 2, taskId: t.id });
                }}
              >
                <I.more />
              </span>
            </span>
          )}
          {drawer && !t.bot && !!t.workflow?.jobs.length && (() => {
            // Draft: a Scheduled row has the Scheduled page's actions on hover: run now, pause/resume, delete (twice).
            const j = t.workflow!.jobs[0];
            const name = j.about || t.title;
            const fail = (e: unknown) => flash((e as Error).message);
            const armed = delArmed === `${t.id}:${j.id}`;
            return (
              <span className={`srow-acts${armed ? " armed" : ""}`}>
                <span role="button" tabIndex={-1} className="srow-pin" aria-label={tr("Run now")} data-tip={`${tr("Run now")} · R`} onClick={(e) => { e.stopPropagation(); void api.runJob(t.id, j.id).then(() => flash(tr("Started: {name}", { name })), fail); }}>
                  <I.play />
                </span>
                <span role="button" tabIndex={-1} className="srow-pin" aria-label={tr(j.paused ? "Resume" : "Pause")} data-tip={`${tr(j.paused ? "Resume" : "Pause")} · P`} onClick={(e) => { e.stopPropagation(); void (j.paused ? api.resumeJob(t.id, j.id) : api.pauseJob(t.id, j.id)).then(() => flash(tr(j.paused ? "Resumed: {name}" : "Paused: {name}", { name })), fail); }}>
                  {j.paused ? <I.repeat /> : <I.pause />}
                </span>
                <span role="button" tabIndex={-1} className={`srow-pin${armed ? " danger" : ""}`} aria-label={tr("Delete schedule")} data-tip={armed ? tr("Click again to delete the schedule") : `${tr("Delete schedule")} · ⌫`} onClick={(e) => { e.stopPropagation(); if (!armed) { setDelArmed(`${t.id}:${j.id}`); return; } setDelArmed(null); void api.unscheduleJob(t.id, j.id).then(() => flash(tr("Deleted: {name}", { name })), fail); }}>
                  <I.trash />
                </span>
              </span>
            );
          })()}
          {((!t.bot && t.status !== "archived") || (!botsMode && t.bot && !isEndedBot(t))) && !t.channel && !(drawer && !t.bot && t.workflow?.jobs.length) && (
            // On hover in Chats: active chats show Archive (E), Later (H), More (⋯); active Bots in Chats show Back to Bots (E), Later (H), More (⋯).
            <span className="srow-acts">
              <span
                role="button"
                tabIndex={-1}
                className="srow-pin"
                aria-label={t.bot ? tr("Back to Bots") : tr("Archive##verb")}
                data-tip={`${t.bot ? tr("Back to Bots") : tr("Archive##verb")} · E`}
                onClick={(e) => {
                  e.stopPropagation();
                  archiveRow(t);
                }}
              >
                <I.archive />
              </span>
              <span
                role="button"
                tabIndex={-1}
                className="srow-pin"
                aria-label={tr("Remind me later…")}
                data-tip={`${tr("Remind me later…")} · H`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (denied(t, "remind")) return;
                  setSelected(t.id);
                  setRemind(true);
                }}
              >
                <I.clock />
              </span>
              <span
                role="button"
                tabIndex={-1}
                className="srow-pin srow-more"
                aria-label={tr("More")}
                data-tip={tr("More")}
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  setRowMenu({ x: r.left, y: r.bottom + 2, taskId: t.id });
                }}
              >
                <I.more />
              </span>
            </span>
          )}
        </button>
        </Fragment>
      );
  };
  return (
    <TaskActions.Provider value={taskActions}>
    <div
      className={`${sideOff && !phone ? "side-off " : ""}${phone ? `phone ${phoneChat || creating || pageView || (botsBoard && botsShown) ? "phone-chat" : `phone-list phone-${phoneTab}`} ` : ""}app ${columns}${sideSplit ? " with-split" : ""}`}
      style={sideSplit ? ({ "--chat-col": `${1 - sideShare}fr`, "--side-col": `${sideShare}fr` } as CSSProperties) : undefined}
    >
      <aside className="side">
        <div className="side-top">
          {/* The saved servers are in Settings › Environments › Connection only (and ⌥⌘1 – ⌥⌘9, G S): the sidebar's top is the app's name. */}
          {!phone && (
            <Button
              variant="ghost"
              size="sm"
              className="side-brand"
              tip={tr("New chat")}
              onClick={goHome}
              onKeyDown={(e) => { if (e.key === "Enter") e.stopPropagation(); }}
            >
              <svg className="side-logo" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="14" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeDasharray="60.9 27.0" transform="rotate(-112 24 24)" /><circle cx="11.1" cy="18.5" r="4.5" fill="var(--live)" /></svg>
              <span>Taskdesk</span>
            </Button>
          )}
        </div>
        {phone && phoneTab === "tasks" && (tab === "reminders" || tab === "workflows" || tab === "archived") && (
          // Later, Scheduled or Archived opened from the tiles below the chats: a page with a way back.
          <header className="phone-new-head phone-view-head">
            <Button variant="ghost" size="sm" className="phone-back" onClick={() => switchTab("input")} aria-label={tr("Back to the chats")}>
              <I.back />
              <span>{tr("Chats")}</span>
            </Button>
          </header>
        )}
        {phone && (
          <div className="phone-head">
            <h1>{tr(phoneTab === "todos" ? "To-dos" : phoneTab === "bots" ? "Bots" : tab === "reminders" || tab === "workflows" || tab === "archived" ? tabName(tab) : "Chats")}</h1>
            {(phoneTab === "tasks" || phoneTab === "bots") && (phoneTab === "bots" ? <SideSort sidebar={{ ...sidebarSort, sort: botSort }} onChange={(x) => setBotSort(x.sort)} who={who} onWho={setWho} showWho={mp && !onlyMine} bots /> : <SideSort sidebar={sidebarSort} onChange={saveSidebar} who={who} onWho={setWho} showWho={mp && !onlyMine} />)}
          </div>
        )}
        {phone && phoneTab === "tasks" && workingTab && (tab === "input" || tab === "working") && (
          <Segmented
            tabs
            as="nav"
            className="phone-seg"
            label={tr("Views")}
            value={tab}
            onChange={switchTab}
            options={TABS.filter((t) => t.id === "input" || t.id === "working").map((t) => ({
              value: t.id,
              label: (
                <>
                  {tr(tabName(t.id))}
                  {byTab[t.id].length > 0 && <span className="n">{byTab[t.id].length}</span>}
                </>
              ),
            }))}
          />
        )}
        <div className={`side-actions${phone ? "" : " compact"}`}>
          {!phone && (
            <Button
              variant="primary"
              size="sm"
              className={`side-new${creating ? " sel" : ""}`}
              icon={<I.plus />}
              onClick={() => setCreating(true)}
              tip={`${tr("New chat")} · C`}
              aria-label={tr("New chat")}
              data-hint="new"
              aria-keyshortcuts={ariaKeys("C")}
            />
          )}
          <SearchField
            className="side-search"
            size="sm"
            ref={searchRef}
            value={query}
            onChange={setQuery}
            placeholder={tr(phone && tab === "archived" ? "Search archived chats" : "Search chats")}
            shortcut="/"
          />
          {TABS.map((t, i) => {
            // Later and Workflows show only when they hold a task (or are open); G R / G F reach them always.
            const rows = !phone && t.id === "workflows" ? flowTasks : byTab[t.id];
            if (!phone) return null; // draft: folded sections at the bottom instead
            if (!t.icon || (rows.length === 0 && tab !== t.id && route.page !== VIEW_PAGE[t.id])) return null;
            const row: SideRow = t.id === "workflows" ? "scheduled" : "later";
            if (!phone && !sideShown(row)) return null;
            const Icon = I[t.icon];
            const needs = t.id === "workflows" ? rows.filter((r) => needsYouShown(r)).length : 0;
            return (
              <SidebarRow
                key={t.id}
                icon={<Icon />}
                selected={(phone ? tab === t.id : route.page === VIEW_PAGE[t.id]) && !creating}
                onClick={() => {
                  setCreating(false);
                  switchTab(t.id);
                }}
                tip={`${tr(TAB_NAME[t.id])} · G ${t.key} · ⌘${i + 1}`}
                kbd={`G ${t.key}`}
                trailing={
                  rows.length > 0 && (
                    <>
                      <Count>{rows.length}</Count>
                      {needs > 0 && (
                        <Count tone="strong" tip={tr("Scheduled chats that need you")}>
                          {needs}
                        </Count>
                      )}
                    </>
                  )
                }
              >
                {tr(TAB_NAME[t.id])}
              </SidebarRow>
            );
          })}
          {inboxOn && (
            <SidebarRow
              icon={<I.tray />}
              selected={inboxPage && !creating}
              onClick={showInbox}
              tip={tr("Inbox: mail and chats · G M")}
              kbd="G M"
              trailing={!!inbox && inboxNeeds(inbox.threads, now) > 0 && <Count tone="strong">{inboxNeeds(inbox.threads, now)}</Count>}
            >
              {tr("Inbox")}
            </SidebarRow>
          )}
          {(phone || sideShown("todos")) && <YourTodos
            {...todoProps}
            mode={phone && phoneTab === "todos" ? "list" : "side"}
            onPage={showTodos}
            sel={todosPage && !creating}
            listen={(!todosPage || (phone && phoneTab === "todos")) && !sideSplit}
          />}
        </div>
        {!phone && (
          <div className="seg-row">
            <Segmented
              tabs
              as="nav"
              label={tr("Views")}
              value={botsMode ? "bots" : "chats"}
              onChange={(v) => setSideMode(v)}
              options={[
                {
                  value: "chats" as const,
                  tip: `${tr("Chats")} · G I`,
                  label: (
                    <>
                      <I.message />
                      {tr("Chats")}
                      {loaded && byTab.input.length > 0 && <Count tone="strong">{byTab.input.length}</Count>}
                    </>
                  ),
                },
                ...(botsShown
                  ? [{
                      value: "bots" as const,
                      tip: `${tr("Bots")} · G B`,
                      onPointerEnter: followBotPointer,
                      onPointerMove: followBotPointer,
                      onPointerLeave: stopBotPointer,
                      onPointerCancel: stopBotPointer,
                      label: (
                        <>
                          <BotFace face="g:smile" size={21} mascot rowHover />
                          {tr("Bots")}
                        </>
                      ),
                    }]
                  : []),
              ]}
            />
            {botsMode ? <SideSort sidebar={{ ...sidebarSort, sort: botSort }} onChange={(x) => setBotSort(x.sort)} who={who} onWho={setWho} showWho={mp && !onlyMine} bots /> : <SideSort sidebar={sidebarSort} onChange={saveSidebar} who={who} onWho={setWho} showWho={mp && !onlyMine} />}
          </div>
        )}
        {TABS.find((t) => t.id === tab)?.icon && (
          <div className="list-head">
            <span>{tr(TAB_NAME[tab])}</span>
          </div>
        )}
        {rowMenu && (() => {
          const t = tasks.find((x) => x.id === rowMenu.taskId);
          if (!t) return null;
          return (
            <SessionMenu
              at={rowMenu}
              title={t.bot?.name?.trim() || t.title}
              bot={!!t.bot}
              unread={isUnread(t, pinWho())}
              pinned={isPinned(t, pinWho())}
              archived={t.bot ? isEndedBot(t) : t.status === "archived"}
              can={{ rename: canDo(t, "rename"), archive: t.bot && botsMode && !isEndedBot(t) ? canDo(t, "schedule") : canDo(t, (t.bot ? isEndedBot(t) : t.status === "archived") ? "unarchive" : "archive"), delete: canDo(t, "delete") }}
              onUnread={() => {
                const un = !isUnread(t, pinWho());
                keepUnreadRef.current = un ? t.id : null;
                markSeen(t.id, un);
                record(tr(un ? "Marked as unread {title}" : "Marked as read {title}", { title: quote(t.bot?.name?.trim() || t.title) }), () => markSeen(t.id, !un));
                flash(un ? tr("Marked as unread") : tr("Marked as read"), { undo: true });
              }}
              onPin={!(t.bot ? isEndedBot(t) : t.status === "archived") && !t.channel ? () => void setPinned(t, !isPinned(t, pinWho())) : null}
              onLater={
                t.bot && !isEndedBot(t) && !t.channel
                  ? () => {
                      if (denied(t, "remind")) return;
                      setSelected(t.id);
                      setRemind(true);
                    }
                  : null
              }
              onBotEdit={t.bot && !t.channel ? () => setBotEdit(t.id) : null}
              botProjects={
                t.bot && !t.channel
                  ? {
                      projects: [
                        ...new Set([
                          ...sidebarSort.projects.map((p) => p.name),
                          ...tasks.map((x) => x.bot?.company?.trim()).filter((x): x is string => !!x),
                          ...issueGroups.names,
                          ...tasks.filter((x) => x.bot && !x.channel && botPathOf(x) !== NO_FOLDER).map(botPathOf),
                          ...botFolders,
                        ]),
                      ].sort((a, b) => a.localeCompare(b)),
                      current: botPathOf(t) === NO_FOLDER ? "" : botPathOf(t),
                      onPick: (proj) => moveBotToProject(t.id, proj),
                    }
                  : null
              }
              botPeople={
                t.bot && !t.channel && mp && (me?.people?.length ?? 0) > 1
                  ? {
                      people: me?.people ?? [],
                      owner: t.ownerOffer?.to ?? t.owner,
                      team: t.bot.team ?? [],
                      onOwner: (personId) => {
                        void api
                          .setBot(t.id, { owner: personId })
                          .then(() => flash(tr("{name} is offered to {person}: theirs once they take it over.", { name: t.bot!.name, person: personName(personId) })))
                          .catch((e: Error) => flash(e.message));
                      },
                      onToggleTeam: (personId) => {
                        const cur = t.bot!.team ?? [];
                        const next = cur.includes(personId) ? cur.filter((x) => x !== personId) : [...cur, personId];
                        setTasks((live) => live.map((x) => (x.id === t.id && x.bot ? { ...x, bot: { ...x.bot, team: next } } : x)));
                        void api
                          .setBot(t.id, { team: next })
                          .catch((e: Error) => flash(e.message));
                      },
                    }
                  : null
              }
              onRename={(title) => void renameTask(t, title)}
              archiveLabel={t.bot && !botsMode && !isEndedBot(t) ? tr("Back to Bots") : undefined}
              onArchive={() => (t.bot && botsMode ? endBotRow(t) : archiveRow(t))}
              onDelete={() => void deleteRow(t)}
              onFolder={folderSort ? () => setFolderPick({ x: rowMenu.x, y: rowMenu.y, taskId: t.id }) : null}
              onClose={() => setRowMenu(null)}
            />
          );
        })()}
        {folderPick && (
          <FolderPick
            at={folderPick}
            sidebar={projSide}
            taskId={folderPick.taskId}
            onMove={(f) => moveChat(folderPick.taskId, f)}
            onClose={() => setFolderPick(null)}
          />
        )}
        <div
          className="side-list"
          ref={sideListRef}
          onScroll={checkListCut}
          onContextMenu={(e) => {
            if (botsMode && !query.trim() && botSort !== "list" && e.target === e.currentTarget) {
              e.preventDefault();
              setNewBotFolderAt({ x: e.clientX, y: e.clientY });
            }
          }}
        >
          <NewBotFolderPopover at={newBotFolderAt} onCreate={(name) => addBotFolder("", name)} onClose={() => setNewBotFolderAt(null)} />
          {!loaded ? (
            <SidebarTasksSkeleton rows={6} label={tr("Loading")} />
          ) : botsMode && !query.trim() ? (
            activeBotTasks.length + fixedBotTasks.length === 0 ? (
              <Empty className="side-empty">
                {tr("No active Bots yet.")}
              </Empty>
            ) : (
              (() => {
                const orderRank = new Map(botOrder.map((id, i) => [id, i]));
                const sortedActiveBots = [...activeBotTasks].sort((a, b) => {
                  const ra = orderRank.has(a.id) ? orderRank.get(a.id)! : 1e9;
                  const rb = orderRank.has(b.id) ? orderRank.get(b.id)! : 1e9;
                  return ra - rb;
                });
                const pinnedBots = sortedActiveBots.filter((t) => isPinned(t, pinWho()));
                const restBots = sortedActiveBots.filter((t) => !isPinned(t, pinWho()));
                // One list: every Bot, pinned first, no folders.
                if (botSort === "list") return <>{[...pinnedBots, ...fixedBotTasks, ...restBots].map((t) => rowFor(t, null, false, botPathOf(t)))}</>;
                // One folder tree: projects (bot.company), their subfolders (bot.unit), Bots in each.
                type BotFolder = { path: string; name: string; rows: Task[]; kids: BotFolder[] };
                const nodes = new Map<string, BotFolder>();
                const nodeFor = (path: string): BotFolder => {
                  let n = nodes.get(path);
                  if (n) return n;
                  const parts = path.split(" / ");
                  n = { path, name: parts[parts.length - 1], rows: [], kids: [] };
                  nodes.set(path, n);
                  if (parts.length > 1) nodeFor(parts.slice(0, -1).join(" / ")).kids.push(n);
                  return n;
                };
                for (const t of [...fixedBotTasks, ...restBots]) nodeFor(botPathOf(t)).rows.push(t);
                for (const f of botFolders) nodeFor(f);
                const projOrder = [
                  ...(nodes.has(PERSONAL_PROJECT) && !sidebarSort.projects.some((p) => p.name === PERSONAL_PROJECT) ? [PERSONAL_PROJECT] : []),
                  ...sidebarSort.projects.map((p) => p.name).filter((n) => nodes.has(n)),
                  ...[...nodes.keys()].filter((k) => !k.includes(" / ") && k !== NO_FOLDER && k !== PERSONAL_PROJECT && !sidebarSort.projects.some((p) => p.name === k)).sort((a, b) => a.localeCompare(b)),
                  ...(nodes.has(NO_FOLDER) ? [NO_FOLDER] : []),
                ];
                const countOf = (n: BotFolder): number => n.rows.length + n.kids.reduce((a, k) => a + countOf(k), 0);
                const folderNode = (n: BotFolder, depth: number): ReactNode => {
                  if (n.path === NO_FOLDER) {
                    return <div key={n.path} className="side-bot-group-list">{n.rows.map((t) => rowFor(t, null, false, n.path))}</div>;
                  }
                  const open = !shutBotProjects.includes(n.path);
                  const label = n.path === PERSONAL_PROJECT ? tr("Personal") : n.name;
                  const isProjDrop = botDrop?.kind === "project" && botDrop.name === n.path;
                  const kids = [...n.kids].sort((a, b) => a.name.localeCompare(b.name));
                  return (
                    <div key={n.path} className={`side-bot-group${open ? " open" : ""}${depth ? " sub" : ""}`} style={{ "--depth": depth } as CSSProperties}>
                        <FolderHead
                          path={n.path}
                          className={`side-bot-group-head${isProjDrop ? " drop" : ""}`}
                          canAdd={depth < MAX_FOLDER_DEPTH}
                          onAddStart={() => shutBotProjects.includes(n.path) && toggleBotProject(n.path)}
                          onAdd={(name) => addBotFolder(n.path, name)}
                          onRename={(name) => renameBotFolder(n.path, name)}
                          onDelete={() => deleteBotFolder(n.path)}
                        >
                          {/* design-lint: allow a sidebar folder/drawer head toggle, styled like the sidebar rows (css/sidebar-sections.css) */}
                          <button
                            type="button"
                            className="side-bot-group-toggle"
                            aria-expanded={open}
                            title={n.path.split(" / ").join(" › ")}
                            onDragOver={(e) => {
                              if (!e.dataTransfer.types.includes("text/x-taskdesk-bot")) return;
                              e.preventDefault();
                              setBotDrop((cur) => (cur?.kind === "project" && cur.name === n.path ? cur : { kind: "project", name: n.path }));
                              if (!open && springOpen.current?.path !== n.path) {
                                endSpring();
                                springOpen.current = {
                                  path: n.path,
                                  timer: window.setTimeout(() => {
                                    springOpen.current = null;
                                    toggleBotProject(n.path);
                                    window.setTimeout(checkListCut, 240);
                                  }, 700),
                                };
                              }
                            }}
                            onDragLeave={(e) => {
                              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                              if (springOpen.current?.path === n.path) endSpring();
                              setBotDrop((cur) => (cur?.kind === "project" && cur.name === n.path ? null : cur));
                            }}
                            onDrop={(e) => {
                              endSpring();
                              const id = e.dataTransfer.getData("text/x-taskdesk-bot");
                              if (!id) return;
                              e.preventDefault();
                              setBotDrop(null);
                              moveBotToProject(id, n.path);
                            }}
                            onClick={() => {
                              toggleBotProject(n.path);
                              window.setTimeout(checkListCut, 240);
                            }}
                          >
                            <span className="side-bot-group-icon"><I.folder /></span>
                            <span className="side-bot-group-label">{label}</span>
                            <span className="side-drawer-n thin">{countOf(n)}</span>
                            <span className="side-drawer-chev"><I.chevron /></span>
                          </button>
                        </FolderHead>
                      <div className="side-drawer-body" aria-hidden={!open} inert={!open}>
                        <div className="side-drawer-inner">
                          <div className="side-bot-group-list">
                            {n.rows.map((t) => rowFor(t, null, false, n.path))}
                          </div>
                          {kids.map((k) => folderNode(k, depth + 1))}
                        </div>
                      </div>
                    </div>
                  );
                };
                return (
                  <>
                    {pinnedBots.length > 0 && (
                      <div className="side-bot-group open">
                        <div className="side-group">{tr("Pinned")}</div>
                        <div className="side-bot-group-list">
                          {pinnedBots.map((t) => rowFor(t, null, false, botPathOf(t)))}
                        </div>
                      </div>
                    )}
                    {projOrder.map((p) => folderNode(nodes.get(p)!, 0))}
                  </>
                );
              })()
            )
          ) : sidebarRows.length === 0 ? (
            query.trim() ? (
              <SearchEmpty className="side-empty" query={query} things={tr("chats")} onClear={() => {
                setQuery("");
                searchRef.current?.focus();
              }} />
            ) : <Empty className="side-empty">{tr(EMPTY[listTab][0])}</Empty>
          ) : folderSort && !query.trim() ? (
            // Projects: a folder heading per project (the groups are projects too), folded per device like the Bots'.
            (() => {
              const counts = new Map<string, number>();
              let cur: string | null = null;
              for (const { head } of sections) {
                if (head !== null) cur = head;
                if (cur !== null) counts.set(cur, (counts.get(cur) ?? 0) + 1);
              }
              return sidebarRows.map((row) => {
                if ("task" in row) return rowFor(row.task, null, false);
                if (row.head === OFFER_HEAD) return <div key={`head-${row.head}`} className="side-group side-offer"><I.handover />{tr("Waiting for you to take over")}</div>;
                if (row.head === PINNED_HEAD || row.head === REST_HEAD || row.head === WORKING_HEAD)
                  return <div key={`head-${row.head}`} className="side-group">{tr(row.head === PINNED_HEAD ? "Pinned" : row.head === WORKING_HEAD ? "Working" : "Chats")}</div>;
                const id = row.projectId;
                const open = !id || !collapsedProjects.has(id);
                const head = row.head;
                return (
                  <div key={`proj-${head}`} className={`side-bot-group side-chat-project${open ? " open" : ""}`}>
                    <div className={`side-bot-group-head${dropOn === head ? " drop" : ""}`}>
                      {/* design-lint: allow a sidebar folder/drawer head toggle, styled like the sidebar rows (css/sidebar-sections.css) */}
                      <button
                        type="button"
                        className="side-bot-group-toggle"
                        aria-expanded={id ? open : undefined}
                        onDragOver={(e) => (e.preventDefault(), setDropOn(head))}
                        onDragLeave={() => setDropOn(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDropOn(null);
                          const tid = e.dataTransfer.getData("text/x-taskdesk-task");
                          if (tid) moveChat(tid, head === NO_FOLDER ? null : head);
                        }}
                        onClick={() => {
                          if (!id) return;
                          setCollapsedProjects((c) => {
                            const n = new Set(c);
                            if (n.has(id)) n.delete(id);
                            else n.add(id);
                            return n;
                          });
                          window.setTimeout(checkListCut, 240);
                        }}
                      >
                        <span className="side-bot-group-icon"><I.folder /></span>
                        <span className="side-bot-group-label">{head === NO_FOLDER ? tr(NO_FOLDER) : head}</span>
                        <span className="side-drawer-n thin">{counts.get(head) ?? 0}</span>
                        {id && <span className="side-drawer-chev"><I.chevron /></span>}
                      </button>
                    </div>
                  </div>
                );
              });
            })()
          ) : (
            sections.map(({ t, head }) => rowFor(t, head, !phone && !!query.trim()))
          )}
          {loaded && phone && !botsMode && tab === "archived" && archiveNext && !query.trim() && <ArchiveMore key={archiveNext} onMore={() => loadArchive(archiveNext)} />}
          {loaded && !query.trim() && botsMode && botSort === "folders" && (
            <NewFolderButton size={phone ? "md" : "sm"} onCreate={(name) => addBotFolder("", name)} />
          )}
          {loaded && !query.trim() && !botsMode && projSide.sort === "folders" && (!phone || (phoneTab === "tasks" && (tab === "input" || tab === "working"))) && (
            <NewFolderButton
              size={phone ? "md" : "sm"}
              onCreate={(name) => {
                const next = addFolder(sidebarRef.current, name);
                if (next !== sidebarRef.current) saveSidebar({ ...next, sort: "folders" });
              }}
            />
          )}
        </div>
        {phone && phoneTab === "tasks" && loaded && !query.trim() && (tab === "input" || tab === "working") && (
          // The phone's Chats: Later, Scheduled and Archived as one row of tiles under the list; each opens its list.
          <nav className="phone-tiles" aria-label={tr("More lists")}>
            {([
              ["reminders", "Later", "clock", byTab.reminders.length], // i18n-ignore
              ["workflows", "Scheduled", "calendar", byTab.workflows.length], // i18n-ignore
              ["archived", "Archived", "archive", archiveTotal], // i18n-ignore
            ] as const).map(([id, label, icon, n]) => {
              const Ic = I[icon];
              return (
                // design-lint: allow one third of the tile row, styled as a Settings-card cell (css/phone-tiles.css)
                <button key={id} type="button" className="phone-tile" onClick={() => switchTab(id)}>
                  <Ic />
                  <span className="phone-tile-text">
                    <span className="phone-tile-label">{tr(label)}</span>
                    {n === null && readingArchive ? <Skeleton className="sk-archive-count" /> : n !== null && n > 0 && <span className="phone-tile-n">{n}</span>}
                  </span>
                </button>
              );
            })}
          </nav>
        )}
        {!loaded && (botsMode || !phone) && <SidebarDrawersSkeleton botsMode={botsMode} />}
        {loaded && !query.trim() && (botsMode || !phone) && (() => {
          const nonBotArchived = byTab.archived.filter((t) => !t.bot);
          const groups: { id: string; label: string; rows: Task[]; keys?: string; more?: boolean; /** null: not known yet */ count?: number | null; thin?: boolean }[] = botsMode
            ? [
                { id: "archived-bots", label: "Ended Bots", rows: archivedBotTasks, count: archivedBotTasks.length, thin: true }, // i18n-ignore
              ]
            : [
                { id: "reminders", label: "Later", rows: byTab.reminders, keys: "G R" }, // i18n-ignore
                { id: "workflows", label: "Scheduled", rows: flowTasks, keys: "G F" }, // i18n-ignore
                { id: "archived", label: "Archived", rows: nonBotArchived, keys: "G A", more: true, count: archivedChats, thin: true }, // i18n-ignore
              ];
          return (
            <div className={`side-drawers${listCutBottom ? " cut" : ""}`}>
              {groups.filter((g) => g.rows.length > 0 || (g.id !== "reminders" && g.id !== "workflows")).map((g) => {
                const open = drawers.includes(g.id);
                return (
                  <div key={g.id} className={`side-drawer${open ? " open" : ""}`}>
                    <SidebarRow
                      size="sm"
                      open={open}
                      onClick={() => toggleDrawer(g.id)}
                      tip={g.keys ? `${tr(g.label)} · ${g.keys}` : tr(g.label)}
                      kbd={g.keys}
                      trailing={
                        g.thin ? (
                          g.count === null && readingArchive ? <Skeleton className="sk-archive-count" /> : g.count !== null && <span className="side-drawer-n">{g.count ?? g.rows.length}</span>
                        ) : (
                          g.rows.length > 0 && <span className="side-drawer-n">{g.rows.length}</span>
                        )
                      }
                    >
                      {tr(g.label)}
                    </SidebarRow>
                    <div className="side-drawer-body" aria-hidden={!open} inert={!open}>
                      <div className="side-drawer-inner">
                        <div className="side-drawer-list">
                          {g.rows.length === 0 ? <div className="side-drawer-empty">{tr("Nothing here")}</div> : g.rows.map((t) => rowFor(t, null, true, undefined, g.id))}
                          {open && g.more && archiveNext && !query.trim() && <ArchiveMore key={archiveNext} onMore={() => loadArchive(archiveNext)} />}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}
        {!connected && (
          // The service is not reachable: the same "offline" line as a phone or Mac that is away (HostLine).
          <div className="sys-hosts">
            <button type="button" className="sys-line sys-off" onClick={() => retryNowRef.current()} data-tip={tr("Not reachable · click to reconnect")}>
              <Dot size="sm" className="sys-dot" label="offline" />
              <span className="sys-host">{server ? hubName || "Server" : "Taskdesk"}</span>
              <span className="bad">offline</span>
            </button>
          </div>
        )}
        {connected && sys && sysProblem(sys) && (
          <SystemLine sys={sys} hosts={sidebarHosts(hosts, macPage)} fixing={fixing} onFix={fixSystem} server={server} hub={hubName} fixTask={tasks.find((t) => t.systemFix && t.status !== "archived")} dev={devOn} />
        )}
        {behind && (
          <div className="disk-warn behind-warn" role="status" data-tip={behind.tip}>
            <span className="disk-warn-title">{behind.title}</span>
            <span className="disk-warn-meta">{behind.meta}</span>
            {behind.action === "update" && (
              <Button variant="ghost" size="sm" className="disk-warn-fix" onClick={updateServerNow} data-tip={tr("Update now · ⇧U")}>
                {tr("Update")}
              </Button>
            )}
            {behind.action === "copy" && (
              <Button variant="ghost" size="sm"
                className="disk-warn-fix"
                onClick={() => void navigator.clipboard.writeText(UPDATE_COMMAND).then(() => flash(tr("Copied: run it once as root on the server")))}
                data-tip={tr("Copy “{command}”", { command: UPDATE_COMMAND })}
              >
                {tr("Copy")}
              </Button>
            )}
          </div>
        )}
        {switchNote && (
          <div className="disk-warn behind-warn" role="status" data-tip={tr("The key for your vaults moves into the Mac's Secure Enclave, so no other program there can use it: Touch ID once, then confirm on your phone")}>
            <span className="disk-warn-title">{tr("Make your passwords safer on {host}", { host: computerLabel(switchNote.computer) })}</span>
            <span className="disk-warn-meta">{switchNote.act ? tr("One minute: Touch ID, then confirm on your phone") : tr("Open Taskdesk on {host} to do it", { host: computerLabel(switchNote.computer) })}</span>
            {switchNote.act && (
              <Button variant="ghost" size="sm" className="disk-warn-fix" onClick={() => openSwitch(switchNote.computer)} data-tip={tr("Switch now · ⌘K “Security switch”")}>
                {tr("Start")}
              </Button>
            )}
          </div>
        )}
        {setupShown && !setupTaskOpen && (
          <AppsBox
            head={!showSetup(setupList) ? null : setupList?.agentTask ? tr("The setup agent is working") : tr("Set up Taskdesk: {n} open", { n: progress(setupList?.items ?? []).open })}
            onOpen={openSetupTask}
            rows={appRows}
            onPair={() => setPairOpen(true)}
            onInstall={installMacApp}
            onClose={() => {
              setAppsClosed(true);
              setSetupForced(false);
              record(tr("Hid “Set up Taskdesk”"), () => {
                setAppsClosed(false);
                setSetupForced(true);
                return api.saveSettings({ appsBoxClosed: false });
              });
              void api.saveSettings({ appsBoxClosed: true }).catch(() => {});
            }}
          />
        )}
        {server && <SiteLoginRequests prompts={prompts} />}
        {server && <PendingComputerNotice onOpen={() => setMacOpen(true)} />}
        {(() => {
          // The one count of Passwords, Secrets and Connectors (each thing once); connectors first, they stop agents.
          const conn = accessNeeds.connectors;
          const keys = Math.max(0, accessNeeds.total - accessNeeds.connectors);
          if (!conn && !keys) return null;
          const text = !keys ? (conn === 1 ? tr("A connector needs you") : tr("{n} connectors need you", { n: conn })) : !conn ? (keys === 1 ? tr("A key needs you") : tr("{n} keys need you", { n: keys })) : conn === 1 && keys === 1 ? tr("A key and a connector need you") : tr("{n} keys and connectors need you", { n: conn + keys });
          return (
            <button type="button" className="logins-warn" onClick={() => (conn ? setLoginsOpen(true) : setSettings("secrets"))} data-tip={conn ? tr("Connectors · ⇧M") : tr("Keys · G K")} aria-keyshortcuts={conn ? ariaKeys("⇧M") : undefined}>
              <span className="team-state" />
              {text}
              <Kbd hint>{conn ? "⇧M" : "G K"}</Kbd>
            </button>
          );
        })()}
        {/* In developer mode the machine list (one short line per machine) shows while the
            pointer is on it or it has focus; a red notice shows for everyone when something is near its limit (`sysProblem`).
            While it asks, the GitHub star prompt sits above the account row: part of the sidebar, so it covers no page
            (#1196); with the sidebar hidden it waits here until the sidebar shows again. */}
        <div className="side-bottom">
        {connected && sys && devOn && !sysProblem(sys) && (
          <SystemLine dev quiet sys={sys} hosts={sidebarHosts(hosts, macPage)} fixing={fixing} onFix={fixSystem} server={server} hub={hubName} />
        )}
        <StarPrompt />
        <div className="side-foot">
          <AccountRow
            person={mp && me ? me.person : null}
            name={me?.name || "You"}
            admin={!!(mp && me?.admin)}
            connected={connected}
            lang={lang}
            onLanguage={changeLanguage}
            onSettings={() => openSettingsFull("general")}
            onModels={() => setAccounts(true)}
            onShortcuts={() => openSettingsFull("keybindings")}
            onTour={() => setTour(true)}
            onReport={() => void openReport({ task: task?.id ?? null })}
            onSignOut={servers.desktop ? servers.add : undefined}
          />
        </div>
        </div>
        {phone && (
          <nav className="phone-tabs" aria-label={tr("Environments")}>
            <button type="button" className={phoneTab === "tasks" ? "on" : ""} onClick={() => setPhoneTab("tasks")}>
              <span className="pt-icon">
                <I.message />
                {byTab.input.length > 0 && <Count className="pt-badge">{byTab.input.length}</Count>}
              </span>
              {tr("Chats")}
            </button>
            {botsShown && (
              <button
                type="button"
                className={phoneTab === "bots" ? "on" : ""}
                onClick={() => setPhoneTab("bots")}
                onPointerEnter={followBotPointer}
                onPointerMove={followBotPointer}
                onPointerLeave={stopBotPointer}
                onPointerCancel={stopBotPointer}
              >
                <span className="pt-icon">
                  <BotFace face="g:smile" size={21} mascot rowHover />
                  {loaded && botsNeedCount > 0 && <Count className="pt-badge">{botsNeedCount}</Count>}
                </span>
                {tr("Bots")}
              </button>
            )}
            <button type="button" className="pt-new" onClick={() => setCreating(true)} aria-label={tr("New chat")}>
              <span><I.plus /></span>
            </button>
            <button type="button" className={phoneTab === "todos" ? "on" : ""} onClick={() => setPhoneTab("todos")}>
              <span className="pt-icon">
                <I.check />
                {todoCount > 0 && <Count className="pt-badge">{todoCount}</Count>}
              </span>
              To-dos
            </button>
            <button type="button" onClick={() => setSettings("general")}>
              <span className="pt-icon">
                <I.gear />
                {accessNeeds.total > 0 && <span className="pt-dot" />}
              </span>
              {tr("Settings")}
            </button>
          </nav>
        )}
      </aside>

      <main className="center">
        {pageView ? (
          pageView
        ) : creating ? (
          <>
          {phone && (
            <header className="phone-new-head">
              <Button variant="ghost" size="sm" className="phone-back" onClick={() => setCreating(false)} aria-label={tr("Back to the chats")}>
                <I.back />
                <span>{tr("Chats")}</span>
              </Button>
              <span className="phone-new-title">{tr("New chat")}</span>
            </header>
          )}
          <NewSession
            onCancel={() => setCreating(false)}
            waiting={waiting}
            voiceOutbox={newVoiceOutbox}
            discardVoice={(id) => setNewVoiceOutbox((l) => l.filter((n) => n.task.id !== id))}
            onTake={takeDraft}
            developer={devOn}
            projects={sidebarSort.projects}
            initialProject={newTaskProject}
            initialMode={botsMode ? "bot" : "task"}
            botBuilder={botsShown ? { companies: companyChoices, units: unitsOf(myBots), onBuild: buildBot } : undefined}
            onStart={(n) => {
              if (n.voice) setNewVoiceOutbox((l) => l.filter((item) => item.task.id !== n.task.id));
              const project = n.project;
              void startTask(n).then(() => {
                if (!project || n.projectId) return;
                const current = sidebarRef.current;
                const withIt = addFolder(current, project);
                saveSidebar({ ...moveToFolder(withIt, n.task.id, project), sort: withIt.projects.length > current.projects.length && current.sort === "list" ? "folders" : current.sort });
              }, () => {});
            }}
          />
          </>
        ) : inboxOn && inboxThread && inbox && !task ? (
          <div className={`ib-split ${inbox.threads.some((t) => t.id === inboxThread) ? "" : "solo"}`}>
            <InboxThreadPane id={inboxThread} data={inbox} now={now} flash={flash} onBack={() => go({ page: "inbox" }, true)} onOpen={(id) => go({ page: "inbox", thread: id }, true)} />
            {inbox.threads.some((t) => t.id === inboxThread) && (
              <div className="ib-agent">
                <InboxNoSession id={inboxThread} data={inbox} flash={flash} />
              </div>
            )}
          </div>
        ) : task ? (
          inboxOn && taskThread && inbox ? (
            <div className="ib-split">
              <InboxThreadPane id={taskThread} data={inbox} now={now} flash={flash} inList={!inboxThread} onHide={!inboxThread && task ? () => hideInbox(task.id) : undefined} asking={!!task && task.status !== "archived" && dockOf(events[task.id] ?? [], true).asks.length > 0} onBack={() => go({ page: "inbox" }, true)} onOpen={(id) => go({ page: "inbox", thread: id }, true)} />
              <div className="ib-agent">{chatEl}</div>
            </div>
          ) : (
            chatEl
          )
        ) : (
          <div className="center-empty">
            <div className="drag-strip" />
            {/* Phone: the chat view can be left without a task (archived, deleted, or Back from New task); without this
                bar the page has no way back to the list. */}
            {phone && (
              <header className="phone-new-head phone-empty-head">
                <Button variant="ghost" size="sm" className="phone-back" onClick={() => setPhoneChat(false)} aria-label={tr("Back to the chats")}>
                  <I.back />
                  <span>{tr("Chats")}</span>
                </Button>
              </header>
            )}
            {!loaded ? <ChatSkeleton centered label={tr("Loading…")} /> : <>
            <h2>{tr(EMPTY[listTab][0])}</h2>
            <p className="muted">{tr(EMPTY[tab][1])}</p>
            {(tab === "input" || tab === "working") && (
              <Button
                variant="primary"
                onClick={() => setCreating(true)}
               kbd="C">
                <I.plus /> {tr("New chat")}</Button>
            )}
            </>}
          </div>
        )}
        {term && (
          <TerminalPane
            spec={term}
            onClose={() => {
              setTerm(null);
              if (reopenAccounts.current) {
                reopenAccounts.current = false;
                void refreshModels();
                setAccounts(true);
              }
              // A sign-in started from a full-screen Settings page: the page comes back (manual Close, and the
              // auto-close after a successful exit).
              endTermFromSettings();
            }}
          />
        )}
      </main>

      {besideSettings && settingsScreen}
      {/* The right panel: one tab per open tool (RightPanel.tsx). Always mounted: while it shows nothing it takes no
          column (CSS display: contents), so the previews, the browser (parked, or full screen) and the shells live on. */}
      <RightPanel
        off={!panelHere}
        tabs={panelHere === "tabs" ? panelVisible.map(tabOf) : []}
        active={panelHere ? panelActive : null}
        narrow={panelNarrow}
        items={launcherItems}
        launcher={launcher && !!panelHere}
        setLauncher={setLauncher}
        onPick={openTool}
        onClose={closeToolTab}
        onHide={task && !creating ? hideTaskPanel : undefined}
        full={panelFullHere}
        // Full screen only with a tool on screen: the launcher alone has nothing to enlarge (the button did nothing there,
        // since `panelFullHere` needs a tab, and left `panelFull` on for the next tool).
        onFull={panelHere === "tabs" ? () => setPanelFull((f) => !f) : undefined}
      >
        {/* One page per Local browser tab (`instKey`: a task can have several), each kept mounted while another shows.
            A page loads only once it was shown since the app started: kept previews of other tasks do not all load
            (and play their sound) hidden at start. */}
        {Object.entries(previews).filter(([, link]) => !link.closed).map(([key, link]) => {
          const { taskId: id, n } = splitKey(key);
          const tab = instId("local-browser", n);
          const hidden = !(panelHere && panelActive === tab && task?.id === id && !previewLists[key]);
          if (!hidden) shownPreviews.current.add(key);
          if (!shownPreviews.current.has(key)) return null;
          return (
            <ArtifactPane
              key={key}
              taskId={id}
              hidden={hidden}
              preview={link}
              onList={() => setPreviewList(key, true)}
              onWhere={(url) => setPreviewWhere((m) => (m[key] === url ? m : { ...m, [key]: url }))}
              onClose={() => setPreviewFor(id, null, tab)}
              onFail={(failed) => {
                if (failed) deadPreviews.current.add(key);
                else deadPreviews.current.delete(key);
              }}
            />
          );
        })}
        {panelHere && task && !creating && showPreview && previewLists[previewKey] && (
          <div className="rp-pane" role="tabpanel">
            <LocalBrowserList
              key={previewKey}
              task={task}
              current={preview?.url ?? null}
              onOpen={(l) => setPreviewFor(task.id, l, previewTab)}
              onBack={preview ? () => setPreviewList(previewKey, false) : null}
            />
          </div>
        )}
        {/* Server mode: mounted from the start (connected, hidden: parked), so ⇧B shows it at once; closing parks it,
            and so does another tab on screen. */}
        {server && (
          <ServerBrowser
            parked={!browserOpen || (browserDockMode && !(panelHere && browserDocked))}
            url={browserOpen?.url}
            openSeq={browserOpen?.seq}
            docked={browserDockMode}
            onDock={dockable ? setBrowserDock : undefined}
            onClose={() => setBrowserOpen(null)}
            taskId={creating ? null : task?.id ?? null}
            manual={!!browserOpen && !!task && !creating && browserManual === task.id}
            taskTitle={(id) => tasks.find((t) => t.id === id)?.title}
          />
        )}
        {Object.entries(shells).map(([key, spec]) => {
          const { taskId: id, n } = splitKey(key);
          const tab = instId("terminal", n);
          return <TerminalPane key={key} spec={spec} docked hidden={!(panelHere && panelActive === tab && task?.id === id)} onClose={() => closeShell(id, tab)} />;
        })}
        {panelHere && task && !creating && panelVisible.filter((id) => !["local-browser", "browser", "terminal"].includes(toolOf(id))).map((id) => (
          <div key={`${task.id}:${id}`} className={`rp-pane${toolOf(id) === "chat" ? " rp-chat" : ""}`} hidden={id !== panelActive} role="tabpanel">
            {toolOf(id) === "changes" && <ChangesView taskId={task.id} onOpen={(f) => { const tab = instanceOf(task.id, "files"); openInFiles(instKey(task.id, tab), f); openTool(tab); }} />}
            {toolOf(id) === "files" && <FilesView taskId={task.id} store={instKey(task.id, id)} folder={folderName(task.cwd)} />}
            {toolOf(id) === "chat" && id === panelActive && sideChatPane}
          </div>
        ))}
      </RightPanel>
      {hire && <HireBot key={hire.start?.id ?? "new"} start={hire.start} companies={companyChoices} units={unitsOf(myBots)} onClose={() => setHire(null)} onBuild={buildBot} />}
      {botId && task && (detailsHere || (panel && !wideDetails && !pageView && !creating && (!phone || phoneChat))) && (
        <BotDetails
          key={task.id}
          task={task}
          stats={statsOf(task.id)}
          sheet={!wideDetails}
          initialView={botInitialView}
          onClose={() => {
            setPanel(false);
            setBotInitialView(null);
          }}
          ask={askGoal}
        />
      )}
      {detailsHere && !botId && task && (
        <Panel
          task={task}
          events={events[task.id]}
          fullContext={fullContext}
          info={info[task.id] ?? null}
          onConnectors={() => setConnectors(true)}
          onPreview={(l) => setPreviewFor(task.id, l)}
        />
      )}
      {railHere && <SetupRail
          flash={flash}
          onTerminal={(what, star) => {
            if (what === "github") void startTerm(tr("GitHub: sign in"), () => api.githubLogin(star), true);
          }}
          onOpenSection={(id) => {
            // A section of a module that is off (Passwords, a messenger): opening it turns the module on.
            const f = featureOfSection(id);
            const offered = id === "passwords" ? server : id === "whatsapp" ? waOn : id === "telegram" ? !!tg : id === "slack" ? !!sl : id === "discord" ? !!dc : id === "email" ? !!em : true;
            if (f && f !== "inbox" && offered && !featOn(f)) {
              setFeature(f, true);
              setSettings(id as SettingsId);
              return true;
            }
            if (!settingsSections.some((x) => x.id === id) && !(id === "connectors" && mp)) return false;
            setSettings(id as SettingsId);
            return true;
          }}
        />}

      {sideSplit && (
        <SidePane count={sideCount} onPage={showTodos} onClose={() => setSide(false)} onShare={setSideShare}>
          <IssuesPage side tasks={tasks} multi={mp} onOpenTask={todoProps.onOpen} flash={flash} onBack={() => setSide(false)} />
        </SidePane>
      )}
      {addingProvider && <ProviderWizard onClose={() => (setAddingProvider(false), void refreshModels())} />}
      {report && (
        <BugReport
          open={report}
          onClose={() => setReport(null)}
          onSent={(text) => {
            setReport(null);
            flash(text);
            loadBugReports();
          }}
          onGithub={openGithubTask}
        />
      )}
      {switchOpen && <BindSwitchDialog key={switchOpen.mac ?? switchOpen.host} mac={switchOpen.mac} host={switchOpen.host} label={switchOpen.label} flow={switchOpen.flow} onClose={closeSwitch} flash={flash} />}
      {tour && startKnown && (
        <Onboarding
          firstRun={firstStart.current}
          onFinish={(then, task) => {
            // Into a task: the main view (Back could land on any page); a plain finish goes back where the tour began.
            if (then === "task" || then === "agent") leaveForTask(true);
            else setTour(false);
            firstStart.current = false;
            if (then === "task") return setCreating(true);
            if (then !== "agent") return;
            // An outside agent finished the tour and the server already started the setup task: open that one.
            if (task) {
              window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
              setTab("working");
              setSelected(task);
              return;
            }
            // The tour ends in the setup task: the agent sets up the rest, its checklist on the right (an open one is
            // reused, e.g. after the tour again from ⌘K).
            openSetupTask();
          }}
        />
      )}
      {settings && !besideSettings && settingsScreen}
      {browserOpen && !server && (
        <MacBrowserDialog
          onClose={() => setBrowserOpen(null)}
          onDone={(m) => {
            setBrowserOpen(null);
            flash(m);
          }}
        />
      )}
      {placesOpen && (
        <PlacesDialog
          task={task}
          onClose={() => setPlacesOpen(false)}
          onDone={(m) => {
            setPlacesOpen(false);
            flash(m);
          }}
        />
      )}
      {taskModel && task && (
        <TaskModel
          task={task}
          onClose={() => setTaskModel(false)}
          onDone={(m) => {
            setTaskModel(false);
            flash(m);
          }}
        />
      )}
      {inboxOn && inboxPage && inbox && <MailCompose sources={inbox.sources} filtered={keptInboxSource()} flash={flash} onSent={() => window.dispatchEvent(new Event(INBOX_EVENT))} />}
      {inboxOn && <SendingToast onOpen={openInboxThread} />}
      {palette && (
        <CommandPalette
          commands={paletteCommands()}
          extra={paletteExtra}
          onRun={runPalette}
          onClose={() => setPalette(false)}
        />
      )}
      {serverPick && (
        // G S: the palette with only the saved servers (ServerSwitch.tsx serverCommands).
        <CommandPalette
          commands={serverCommands(servers, tr).map((c) => ({ ...c, group: tr(c.group) }))}
          placeholder={tr("Switch to a server")}
          onRun={(id) => serverCommands(servers, tr).find((c) => c.id === id)?.run()}
          onClose={() => setServerPick(false)}
        />
      )}
      {servers.adding && <AddServerDialog servers={servers} />}
      {servers.confirmUi}
      {remind && task && (
        <RemindDialog
          title={task.title}
          current={task.remindAt ?? null}
          onPick={(at) => void setReminder(at)}
          onClear={() => void setReminder(null)}
          onClose={() => setRemind(false)}
        />
      )}
      {linkAsk && <LinkChoicePopup link={linkAsk.link} rect={linkAsk.rect} onClose={() => setLinkAsk(null)} />}
      {linkPicker && task && (
        <LinkPicker
          links={taskLinks(events[task.id] ?? [])}
          onClose={() => setLinkPicker(false)}
        />
      )}
      {reconnect && <ReconnectBanner key={reconnect.since} state={reconnect} onRetry={() => retryNowRef.current()} />}
      <KeyHint below={!!toast} />
      <RecordingPill onOpen={openRecordingBox} />
      <Peek
        tasks={filterTasks(tasks, who)}
        selected={selected}
        now={now}
        flash={flash}
        onOpen={(id) => {
          setCreating(false);
          setBotsBoard(false);
          leaveListPage();
          setTab("input");
          setSelected(id);
          setPhoneChat(true);
        }}
      />
      <ClipToast flash={flash} />
      {toast && <Toast
        toast={toast}
        nextShortcut={!stackOwnsArrows}
        onUndo={() => { setToast(null); void undo(); }}
        onOpen={toastOpen}
        onNext={toastNext}
      />}
      {updFeed && !updHidden && !(updateReady && updFeed.phase !== "failed") && (
        <UpdatePanel
          feed={updFeed}
          startedAt={updStarted || Date.now()}
          onClose={() => (ended(updFeed) ? setUpdFeed(null) : setUpdHidden(true))}
          onRetry={() => {
            setUpdFeed(null);
            setTimeout(updateNow, 0);
          }}
        />
      )}
      {updateReady && (
        <Button variant="primary" size="sm" className="update-banner" role="status" onClick={() => location.reload()} data-tip={tr("Load the new version now · ⇧U")} aria-keyshortcuts={ariaKeys("⇧U")}>
          <Dot tone="info" />
          <span className="update-text">
            <strong>{tr("New version ready")}</strong>
            <span>{updateIn > 0 ? tr("Updates in {n} s when you pause", { n: updateIn }) : tr("Updates when you stop typing")}</span>
          </span>
          <span className="update-now">
            {tr("Update now")}
            <span className="update-keys" aria-hidden="true">
              <Kbd hint>⇧</Kbd>
              <Kbd hint>U</Kbd>
            </span>
          </span>
        </Button>
      )}
      {appUpdate && !updateReady && !(updFeed && !updHidden) && appUpdateClosed !== (appUpdate.version ?? "") && (
        <div className="update-banner app-update" role="status">
          <Dot tone="info" />
          <span className="update-text">
            <strong>{tr("Update ready")}</strong>
            <span>{appUpdate.version ? tr("Taskdesk {version} is applied when the app restarts", { version: appUpdate.version }) : tr("It is applied when the app restarts")}</span>
          </span>
          <Button variant="primary" size="sm" className="update-now" onClick={updateNow} data-tip={tr("Restart the desktop app into the new version · ⇧U")} aria-keyshortcuts={ariaKeys("⇧U")}>
            {tr("Restart now")}
            <span className="update-keys" aria-hidden="true">
              <Kbd hint>⇧</Kbd>
              <Kbd hint>U</Kbd>
            </span>
          </Button>
          <CloseX label={tr("Not now")} tip={tr("Not now · it is applied at the next start")} onClick={closeAppUpdate} />
        </div>
      )}
      {me?.tailscale && !tsNoticeClosed && !updateReady && !appUpdate && (
        <div className="update-banner app-update" role="status">
          <Dot tone="warn" />
          <span className="update-text">
            <strong>{tr("Tailscale support ends")}</strong>
            <span>{tailscaleNotice(true)}</span>
          </span>
          <CloseX
            label={tr("Not now")}
            tip={tr("Not now · it shows again at the next start")}
            onClick={() => {
              sessionStorage.setItem("td-ts-notice-closed", "1");
              setTsNoticeClosed(true);
            }}
          />
        </div>
      )}
      {/* Last in the DOM on purpose: Electron applies drag regions in DOM order, not by z-index, so the
         sidebar's and the heads' drag strips (later in the page) would swallow these buttons' clicks. */}
      {!phone && (
        <div className="frame-nav">
          <IconButton label={sideOff ? tr("Show sidebar") : tr("Hide sidebar")} tip={sideOff ? tr("Show sidebar · ⌘B") : tr("Hide sidebar · ⌘B")} onClick={toggleSide}>
            <I.sidebar />
          </IconButton>
          <IconButton label={tr("Back")} tip={tr("Back · ⌘[")} disabled={!navCanBack(nav)} onClick={() => navGo(-1)}>
            <I.back />
          </IconButton>
          <IconButton label={tr("Forward")} tip={tr("Forward · ⌘]")} disabled={!navCanForward(nav)} onClick={() => navGo(1)}>
            <I.forward />
          </IconButton>
        </div>
      )}
      {/* Last in the window: the dividers' no-drag strips must come after the headers' window-drag areas, or the
          desktop app (Windows above all) gives their top part to moving the window instead of the drag (#1822). */}
      <Dividers />
    </div>
    </TaskActions.Provider>
  );
}

/** The sign-in page of the selected task's newest open browser question (server mode), if any. */
function openBrowserAsk(task: Task | null | undefined, events: Record<string, ChatEvent[]>): string | undefined {
  return openBrowserAskEvent(task, events)?.url;
}

/** The newest open question card of the task that needs the server browser: its id and sign-in page. */
function openBrowserAskEvent(task: Task | null | undefined, events: Record<string, ChatEvent[]>): { id: string; url: string } | null {
  if (!task) return null;
  const ask = [...(events[task.id] ?? [])].reverse().find((ev) => ev.kind === "ask" && !ev.answered && !ev.closed && !ev.hidden);
  return ask?.kind === "ask" && ask.browser ? { id: ask.id, url: ask.browser } : null;
}

/** Bytes as GB (TB from 1000 GB): one decimal below 10, so the number never has more than three digits. */
function gb(bytes: number) {
  const v = bytes / 1024 ** 3;
  const [n, unit] = Math.round(v) >= 1000 ? [v / 1024, "TB"] : [v, "GB"];
  return `${n < 9.95 ? n.toFixed(1) : Math.round(n)} ${unit}`;
}

/** A number of the machine list in a fixed, right-aligned slot ("100%", "562G" at most), so CPU, RAM and free
 *  start at the same place on every line, whatever the numbers are (styles: .sys-n). */
/** The short form for the machine list, where every line must fit the sidebar: "632G". */
function gbShort(bytes: number) {
  return gb(bytes).replace(" GB", "G").replace(" TB", "T");
}

/** The hosts under this machine's line: the SSH places, and every paired Mac (server mode) from GET /api/mac,
 *  online or not, each with its own numbers. Without that list (Mac mode, older server) the places' Mac as before. */
/** Where a task runs, for its row: the place's name, else "your computer" for the paired one (while it is offline). */
function placeLabel(places: Place[], id: string): string {
  return places.find((p) => p.id === id)?.name ?? (id === "my-mac" ? "your computer" : id);
}

function sidebarHosts(places: Place[], mac: MacPage | null): Place[] {
  const macs = mac?.side === "server" ? mac.macs : undefined;
  if (!macs?.length) return places;
  const rows: Place[] = macs.map((m) => {
    const i = m.online ? m.info ?? null : null;
    return {
      id: `mac:${m.id}`,
      name: computerLabel(m),
      mac: true,
      default: m.primary,
      tasks: 0,
      status: { ok: m.online, ...(m.online ? {} : { error: "not connected" }), memTotalMb: i?.memTotalMb, memAvailableMb: i?.memAvailableMb, cpus: i?.cpus, cpuPct: i?.cpuPct, diskFree: i?.diskFree, diskTotal: i?.diskTotal, checkedAt: i?.statsAt ?? 0 },
    };
  });
  return [...places.filter((p) => !p.mac), ...rows];
}

/** One other host (a place over SSH, a paired Mac) in a small line above the sidebar footer. A dot says whether it
 *  is reachable now; red "offline" when it is not. */
function HostLine({ host }: { host: Place }) {
  const s = host.status;
  const mb = 1024 ** 2;
  // Without the free memory (an older computer's stats) its use is not known: no "RAM 100%".
  const memPct = s.memTotalMb && s.memAvailableMb != null ? Math.round((100 * (s.memTotalMb - s.memAvailableMb)) / s.memTotalMb) : null;
  const unreachable = !s.memTotalMb;
  const tip = unreachable
    ? s.error ? tr("{name}: not reachable ({error})", { name: host.name, error: s.error }) : tr("{name}: not reachable", { name: host.name })
    : [
        host.name,
        s.cpuPct != null ? (s.cpus ? tr("CPU {pct}% of {n} cores", { pct: s.cpuPct, n: s.cpus }) : `CPU ${s.cpuPct}%`) : "",
        s.memAvailableMb != null ? tr("Memory {used} of {total} used", { used: gb((s.memTotalMb! - s.memAvailableMb) * mb), total: gb(s.memTotalMb! * mb) }) : "",
        s.diskFree != null && s.diskTotal ? tr("Disk {free} free of {total}", { free: gb(s.diskFree), total: gb(s.diskTotal) }) : "",
        // 0: a computer (older version) that doesn't say when its numbers came: no time is made up for them.
        s.checkedAt ? tr("checked {time}", { time: new Date(s.checkedAt).toLocaleTimeString(uiLocale() ?? [], { hour: "2-digit", minute: "2-digit" }) }) : "",
      ]
        .filter(Boolean)
        .join(" · ");
  const problem = unreachable
    ? tr("offline")
    : [
        s.cpuPct != null && s.cpuPct >= 90 ? `CPU ${s.cpuPct}%` : "",
        memPct != null && memPct >= 80 ? `RAM ${memPct}%` : "",
        s.diskFree != null && s.diskTotal && s.diskFree < Math.min(20 * 1024 ** 3, s.diskTotal * 0.05) ? `${gbShort(s.diskFree)} ${tr("free")}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
  return (
    <div className={`sys-line ${unreachable ? "off" : ""}`} data-tip={tip}>
      <Dot size="sm" className="sys-dot" tone={unreachable ? "muted" : "ok"} label={unreachable ? "offline" : "online"} />
      <span className="sys-host">{host.name}</span>
      <span className={`sys-state ${unreachable ? "" : "bad"}`}>{problem}</span>
    </div>
  );
}

/** This Mac's CPU, memory and disk in one small line above the sidebar footer. When one is near its limit,
 *  a red notice says which, with a button that starts an agent to free it up (⌘K → "Let an agent free up this Mac"). */
/** Settings › Updates and system on a server: how this server updates itself, and an admin's switches for it. */
/** A time within the next minutes, as 14:32. */
const clockAt = (ms: number) => new Date(ms).toLocaleTimeString(uiLocale() ?? [], { hour: "2-digit", minute: "2-digit" });

/** The update channel: Stable, Beta or Edge, the chosen one explained under the label, each in its tooltip. */
function ChannelPicker({ value, onPick }: { value?: UpdateChannel; onPick: (c: UpdateChannel) => void }) {
  const cur = CHANNEL_CHOICES.find((c) => c.id === (value ?? "stable")) ?? CHANNEL_CHOICES[0];
  return (
    <SetRow label={tr("Channel")} sub={tr(cur.tip)}>
      <Segmented as="span" label={tr("Channel")} value={cur.id} options={CHANNEL_CHOICES.map((c) => ({ value: c.id, label: c.label, tip: tr(c.tip) }))} onChange={(id) => id !== cur.id && onPick(id)} />
    </SetRow>
  );
}

/** One paired computer in Update settings › Your computers: its channel to pick, or why it cannot be picked now. */
function ComputerChannelRow({ m, onPick, onUpdate, busy }: { m: PairedMacRow; onPick: (c: UpdateChannel) => void; onUpdate: () => void; busy: boolean }) {
  const name = computerLabel(m);
  if (!m.online) return <SetRow label={name} status={tr("Offline: open Taskdesk there to switch its channel")} />;
  if (!m.info?.caps?.includes("update-channel")) return <SetRow label={name} status={tr("Taskdesk there is too old to switch its channel from here: update it there first")} />;
  const cur = CHANNEL_CHOICES.find((c) => c.id === (m.info?.channel ?? "stable")) ?? CHANNEL_CHOICES[0];
  // Update now on that computer (server/computerupdate.ts): its own install updates, its steps come back here.
  const feed = m.info?.update ?? null;
  const step = feed ? updateView(feed) : null;
  const running = !!feed && !ended(feed);
  const upToDate = m.info?.available === false;
  return (
    <SetRow label={name} sub={step ? [step.line, step.detail].filter(Boolean).join(" · ") : tr(cur.tip)}>
      <Segmented as="span" label={tr("Channel of {computer}", { computer: name })} value={cur.id} options={CHANNEL_CHOICES.map((c) => ({ value: c.id, label: tr(c.label), tip: tr(c.tip) }))} onChange={(id) => id !== cur.id && onPick(id)} />
      {m.info?.caps?.includes("update-now") && (
        <Button size="sm" variant="outline" disabled={busy || running || upToDate} onClick={onUpdate} tip={upToDate ? tr("Taskdesk there is up to date") : tr("Update Taskdesk on {computer} now, to the newest version of its channel", { computer: name })}>
          {running ? tr("Updating…") : upToDate ? tr("Up to date") : tr("Update now")}
        </Button>
      )}
    </SetRow>
  );
}

function ServerUpdates({ s, onAsk, onNow, busy, desktop, onMatch }: { s: ServerUpdate; onAsk: (r: { now?: true; channel?: UpdateChannel; auto?: boolean }, done: string) => void; onNow: () => void; busy: boolean; desktop?: UpdateChannel | null; onMatch?: (c: UpdateChannel) => void }) {
  if (!s.installed) {
    return (
      <SetGroup title={tr("Server updates")}>
        <SetRow label={tr("Not set up yet")} tip={tr("Once as root sets up the update timer; after that every update goes through Taskdesk")}>
          <code>{UPDATE_COMMAND}</code>
        </SetRow>
      </SetGroup>
    );
  }
  // The words of the phone apps' Server page (web/serverinfo.ts, the same cases on all three).
  const state = updateLabel(s)!;
  return (
    <SetGroup title={tr("Server updates")}>
      <SetRow label={tr("This server")} tip={s.message}>
        <Badge tone={state.tone}>{state.text}</Badge>
        {s.running && <code>{s.running.slice(0, 7)}</code>}
        {s.checkedAt && <span className="muted">{tr("checked {t} ago", { t: ago(s.checkedAt) })}</span>}
      </SetRow>
      {s.state === "waiting" && (
        <SetRow label={tr("Why it waits")} tip={tr("The new version restarts the service. While chats work, restarts are bundled: at most one every 15 minutes. The chats resume after the restart")}>
          {s.working ? tr(s.working === 1 ? "{n} chat working: it updates when they are done" : "{n} chats working: it updates when they are done", { n: s.working }) : tr("It updates when no chat works")}
          {s.waitUntil ? tr(", by {time} at the latest", { time: clockAt(s.waitUntil) }) : ""}
        </SetRow>
      )}
      {s.state === "failed" && s.message && <SetRow label="Why">{s.message}</SetRow>}
      <SetRow
        label={tr("Update now")}
        tip={s.state === "waiting" ? tr("Updates at once instead of waiting: working chats stop for a moment and resume after the restart") : tr("Optional: the server updates itself. This looks for a new version at once; working chats resume after a restart")}
      >
        <Button size="sm" variant={s.state === "waiting" ? "primary" : "outline"} onClick={onNow} tip={busy ? tr("Show the update's progress · ⇧U") : tr("Update now · ⇧U")} kbd="⇧U">
          {busy ? tr("Show progress") : s.state === "waiting" ? tr("Update now, chats resume") : tr("Update now")}
        </Button>
      </SetRow>
      {s.version?.behind && s.version.behind.commits > 0 && (
        <SetRow label={tr("Newest")} tip={tr("Compared with the newest Taskdesk on GitHub for this channel")}>
          <Badge tone={s.version.behind.stale ? "warn" : "ok"}>
            {behindLabel(s.version.behind)}
          </Badge>
          <code>{s.version.behind.latest}</code>
        </SetRow>
      )}
      {s.admin ? (
        <>
          <SetSwitch
            label={tr("Update automatically")}
            tip={tr("Checks every 5 minutes and installs a new version by itself. While chats work, a restart waits: at most one every 15 minutes")}
            on={s.auto !== false}
            onChange={(on) => onAsk({ auto: on }, on ? tr("Automatic updates on") : tr("Automatic updates paused (Update now still works)"))}
          />
          <ChannelPicker value={s.channel} onPick={(c) => onAsk({ channel: c }, tr(desktop === undefined ? "Channel: {channel}. The server follows it from the next check (never back to an older version)" : "Channel: {channel}. The server and the desktop app follow it from the next check (never back to an older version)", { channel: tr(channelName(c)) }))} />
        </>
      ) : (
        <SetRow label={tr("Updates")} tip={s.admins?.length ? tr("{names} can change the channel and automatic updates", { names: s.admins.join(", ") }) : tr("An admin of this server can change this")}>
          {s.auto === false ? tr("Paused") : tr("Automatic")} · {tr(channelName(s.channel))}

          {s.admins?.length ? <span className="muted">{tr("· set by {names}", { names: s.admins.join(", ") })}</span> : null}
        </SetRow>
      )}
      {desktop && trackWarning(s.channel, desktop) && (
        <SetRow label={tr("Desktop app follows server channel")} tip={tr("Server, desktop app and phone app belong on the same channel. Switching the channel here moves the server and this desktop app together; the phone app is switched in its store")}>
          <Badge tone="warn">{trackWarning(s.channel, desktop)}</Badge>
          {s.channel && onMatch && (
            <Button size="sm" onClick={() => onMatch(s.channel!)}>
              {tr("Match the server ({channel})", { channel: tr(channelName(s.channel)) })}
            </Button>
          )}
        </SetRow>
      )}
    </SetGroup>
  );
}

/** Something on this machine is near its limit: then the system line shows by itself, with its warning. */
const sysProblem = (sys: SystemStatus) => sys.low || !!sys.saveError || sys.memLow || sys.cpuHigh;

/** `dev`: the machine list (this machine and the others, one short line each) shows only in developer mode; the red
 *  notice when something is near its limit shows for everyone. */
function SystemLine({ sys, hosts, fixing, onFix, server = false, hub = "", fixTask, quiet = false, dev = false }: { sys: SystemStatus; hosts: Place[]; fixing: boolean; onFix: () => void; server?: boolean; hub?: string; fixTask?: Task; quiet?: boolean; dev?: boolean }) {
  const diskBad = sys.low || !!sys.saveError;
  const problems = [
    sys.saveError ? tr("Disk full: cannot save") : sys.low ? tr("Disk almost full") : "",
    sys.memLow ? tr("Memory almost full") : "",
    sys.cpuHigh ? tr("CPU busy for a minute") : "",
  ].filter(Boolean);
  const memPct = sys.memTotal ? Math.round((100 * sys.memUsed) / sys.memTotal) : 0;
  return (
    <>
      {problems.length > 0 && (
        <div
          className="disk-warn"
          role="alert"
          data-tip={
            sys.saveError
              ? tr("Taskdesk cannot save ({error}). It keeps everything in memory and tries again every 10 s. Free up space now.", { error: sys.saveError })
              : tr("Agents get slow or fail when the disk, memory or CPU is full. An agent can find the cause and free it up.")
          }
        >
          <span className="disk-warn-title">{problems.join(" · ")}</span>
          <span className="disk-warn-meta">
            {[
              diskBad ? tr("{free} free of {total}", { free: gb(sys.free), total: gb(sys.total) }) : "",
              sys.memLow ? tr("{used} of {total} used", { used: gb(sys.memUsed), total: gb(sys.memTotal) }) : "",
              sys.cpuHigh ? tr("CPU {n}% over the last minute", { n: sys.cpuAvg }) : "",
              fixTask ? (fixTask.status === "working" ? tr("An agent is on it") : tr("An agent waits for you")) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {fixTask ? (
            <Button variant="ghost" size="sm" className="disk-warn-fix" onClick={onFix} disabled={fixing} data-tip={tr("Open the chat “{title}”", { title: fixTask.title })}>
              {tr("Open")}
            </Button>
          ) : (
            <Button busy={fixing} variant="ghost" size="sm" className="disk-warn-fix" onClick={onFix} disabled={fixing} data-tip={tr("Let an agent find the cause and fix it")}>
              {fixing ? tr("Starting…") : tr("Fix it")}
            </Button>
          )}
        </div>
      )}
      {dev && (
        <div className={`sys-hosts ${quiet ? "quiet" : ""}`}>
          <div
            className="sys-line"
            data-tip={tr("{host} · CPU {cpu}% now, {avg}% over the last minute · Memory {used} of {total} used · Disk {free} free of {disk}", { host: server ? tr("This server") : tr("This computer"), cpu: sys.cpu, avg: sys.cpuAvg, used: gb(sys.memUsed), total: gb(sys.memTotal), free: gb(sys.free), disk: gb(sys.total) })}
          >
            <Dot size="sm" className="sys-dot" tone="ok" label="online" />
            <span className="sys-host">{server ? hub || tr("Server") : tr("This computer")}</span>
            <span className="sys-state bad">{[sys.cpuHigh ? `CPU ${sys.cpuAvg}%` : "", sys.memLow ? `RAM ${memPct}%` : "", diskBad ? `${gbShort(sys.free)} ${tr("free")}` : ""].filter(Boolean).join(" · ")}</span>
          </div>
          {hosts.map((h) => (
            <HostLine key={h.id} host={h} />
          ))}
        </div>
      )}
    </>
  );
}

/** What the desktop app's network check found (electron/netcheck.cjs): offline, or only the server. */
type NetReport = { verdict: string; title: string; hint: string; at: number; checks: { id: string; label: string; state: "ok" | "fail" | "skip" }[] };

/** Lost the service for more than 3 s: a thin bar along the bottom of the window (like Superhuman's), saying whether
 *  this computer is offline or only the server is gone. The desktop app checks for real (network, DNS, internet,
 *  ping, server; electron/netcheck.cjs) every 10 s while it shows; a browser only has navigator.onLine. Reconnect
 *  (R while it shows is the reply key, so the button has no key of its own; Enter on it works). × hides it until the
 *  next outage; the sidebar still shows the server as offline (click it to reconnect). */
function ReconnectBanner({ state, onRetry }: { state: { since: number; nextAt: number | null; attempt: number }; onRetry: () => void }) {
  const [now, setNow] = useState(Date.now());
  const [hidden, setHidden] = useState(false);
  const [net, setNet] = useState<NetReport | null>(null);
  const [browserOffline, setBrowserOffline] = useState(typeof navigator !== "undefined" && navigator.onLine === false);
  const [serverAnswer, setServerAnswer] = useState<number | "none" | null>(null);
  const shown = !hidden && now - state.since >= 3000;
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const update = () => setBrowserOffline(navigator.onLine === false);
    addEventListener("online", update);
    addEventListener("offline", update);
    return () => (removeEventListener("online", update), removeEventListener("offline", update));
  }, []);
  useEffect(() => {
    const check = (window as Window & { taskdeskApp?: { netCheck?: () => Promise<NetReport | null> } }).taskdeskApp?.netCheck;
    if (!shown || !check) return;
    let stop = false;
    const run = () => void check().then((r) => !stop && r && setNet(r)).catch(() => {});
    run();
    const t = setInterval(run, 10_000);
    addEventListener("online", run);
    addEventListener("offline", run);
    return () => {
      stop = true;
      clearInterval(t);
      removeEventListener("online", run);
      removeEventListener("offline", run);
    };
  }, [shown]);
  // A browser cannot run DNS or ping, but it can ask the server itself: an HTTP status says the server answered
  // (restarting, 5xx), no answer at all says the connection to it fails.
  useEffect(() => {
    const desktop = (window as Window & { taskdeskApp?: { netCheck?: unknown } }).taskdeskApp?.netCheck;
    if (!shown || desktop) return;
    let stop = false;
    const run = () =>
      void fetch("/api/version", { cache: "no-store", signal: AbortSignal.timeout(4000) })
        .then((r) => !stop && setServerAnswer(r.status))
        .catch(() => !stop && setServerAnswer("none"));
    run();
    const t = setInterval(run, 10_000);
    return () => ((stop = true), clearInterval(t));
  }, [shown]);
  useEffect(() => {
    document.body.classList.toggle("has-netbar", shown);
    return () => document.body.classList.remove("has-netbar");
  }, [shown]);
  if (!shown) return null;
  const browserNet: NetReport | null = net
    ? null
    : browserOffline
      ? { verdict: "offline", title: tr("You are offline"), hint: tr("This device has no network."), at: now, checks: [] }
      : typeof serverAnswer === "number" && serverAnswer >= 500
        ? { verdict: "server", title: tr("The server has a problem (HTTP {status})", { status: serverAnswer }), hint: tr("It answered with an error; it is probably restarting after an update."), at: now, checks: [] }
        : typeof serverAnswer === "number"
          ? { verdict: "ok", title: tr("Live connection lost"), hint: tr("The server answers; the live connection comes back by itself."), at: now, checks: [] }
          : serverAnswer === "none"
            ? { verdict: "server", title: tr("No connection to the server"), hint: tr("Your internet or the way to the server (the Taskdesk network or a VPN) is down. The desktop app tells which."), at: now, checks: [] }
            : null;
  // Always the exact cause: the desktop app's check names it (no internet, DNS, Tailscale off, refused, HTTP …);
  // a browser has only its online flag and the server's own answer (browserNet).
  const shownNet = net ?? browserNet;
  const verdict = shownNet ? shownNet.verdict : "server";
  const offline = !["server", "ok"].includes(verdict);
  const title = shownNet ? shownNet.title : "Can’t reach the Taskdesk server";
  const hint = shownNet ? shownNet.hint : "";
  const left = state.nextAt ? Math.max(0, Math.ceil((state.nextAt - now) / 1000)) : 0;
  return (
    <div className={`netbar ${offline ? "off" : ""}`} role="status" aria-live="polite" data-verdict={verdict}>
      <span className="netbar-dot" aria-hidden="true" />
      <strong>{title}</strong>
      {hint && <span className="netbar-hint">{hint}</span>}
      {net && net.checks.length > 0 && (
        <span className="netbar-checks" aria-label={tr("Network checks")}>
          {net.checks.map((c) => (
            <span key={c.id} className={c.state} data-tip={`${c.label}: ${c.state === "ok" ? "works" : c.state === "fail" ? "fails" : tr("not checked")}`}>
              {c.label}
            </span>
          ))}
        </span>
      )}
      <span className="netbar-sub">
        {tr("View only")} · {left > 0 ? tr("trying again in {n} s", { n: left }) : tr("connecting…")}

      </span>
      <Button variant="ghost" size="sm" className="netbar-btn" onClick={onRetry} data-tip={tr("Try to connect now")}>
        {tr("Reconnect")}
      </Button>
      {/* The desktop app, after a couple of failed tries: another server is one click away (File › Server › Add Server…). */}
      {state.attempt > 1 && addServerApp() && (
        <Button variant="ghost" size="sm" className="netbar-btn" onClick={addServer} data-tip={tr("Connect to another server with its invite link or address")}>
          {tr("Change server")}
        </Button>
      )}
      <CloseX className="netbar-x" onClick={() => setHidden(true)} label={tr("Hide")} tip={tr("Hide until the next time the connection drops")} />
    </div>
  );
}


/** The end of the Archive list while more pages wait: loads the next one when it scrolls into view (and on a click). */
function ArchiveMore({ onMore }: { onMore: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && more.current(), { rootMargin: "400px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return (
    <button ref={ref} type="button" className="side-more" onClick={() => more.current()}>
      <span className="td-shimmer-text">{tr("Loading more…")}</span>
    </button>
  );
}
