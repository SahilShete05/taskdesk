// Small line icons (lucide-style, 16px).
import type { StatusMarkSize, StatusState } from './ui/classes.ts';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useT } from './i18n.ts';

function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const I = {
  // A computer's platform (Settings › Your computer, Passwords and keys › Devices): the Apple mark, Windows' four panes, a screen for Linux.
  apple: () => (
    <Svg>
      <path fill="currentColor" stroke="none" d="M16.4 12.6c0-2.4 2-3.5 2-3.6-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.9-.9-3.1-.8-1.6 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.8-2.3.9-1.3 1.3-2.6 1.3-2.6s-2.4-1-2.4-3.7zM14.2 5.6c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.8 1 .1 2.1-.5 2.7-1.2z" />
    </Svg>
  ),
  windows: () => (
    <Svg>
      <path d="M3 5.5 10.5 4.4v7.1H3zM13.5 4 21 3v8.5h-7.5zM3 12.5h7.5v7.1L3 18.5zM13.5 12.5H21V21l-7.5-1z" />
    </Svg>
  ),
  monitor: () => (
    <Svg>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </Svg>
  ),
  // Keycap glyphs (<Kbd>, web/ui/parts.tsx): the Mac's modifier and named keys, drawn to sit next to a letter.
  keyShift: () => (
    <Svg size={12}>
      <path d="M9 19v-6H5l7-8 7 8h-4v6z" />
    </Svg>
  ),
  keyCmd: () => (
    <Svg size={12}>
      <path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3" />
    </Svg>
  ),
  keyOpt: () => (
    <Svg size={12}>
      <path d="M3 5h5l8 14h5M14 5h7" />
    </Svg>
  ),
  keyCtrl: () => (
    <Svg size={12}>
      <path d="m6 14 6-6 6 6" />
    </Svg>
  ),
  keyReturn: () => (
    <Svg size={12}>
      <path d="M20 5v6a4 4 0 0 1-4 4H5M9 10l-5 5 5 5" />
    </Svg>
  ),
  keyBack: () => (
    <Svg size={12}>
      <path d="M10 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10l-7-7zM12 9l6 6M18 9l-6 6" />
    </Svg>
  ),
  keyUp: () => (
    <Svg size={12}>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </Svg>
  ),
  keyDown: () => (
    <Svg size={12}>
      <path d="M12 5v14M5 12l7 7 7-7" />
    </Svg>
  ),
  keyLeft: () => (
    <Svg size={12}>
      <path d="M19 12H5M12 5l-7 7 7 7" />
    </Svg>
  ),
  keyRight: () => (
    <Svg size={12}>
      <path d="M5 12h14M12 5l7 7-7 7" />
    </Svg>
  ),
  keyTab: () => (
    <Svg size={12}>
      <path d="M4 12h14M13 7l5 5-5 5M20 6v12" />
    </Svg>
  ),
  // The sidebar's filter (web/SideSort.tsx): three lines, shorter each.
  filter: () => (
    <Svg size={15}>
      <path d="M3 6h18M6 12h12M10 18h4" />
    </Svg>
  ),
  // A drag handle (the subscription chips on the Models page): two columns of three dots.
  grip: () => (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="9" cy="6" r="1.8" />
      <circle cx="15" cy="6" r="1.8" />
      <circle cx="9" cy="12" r="1.8" />
      <circle cx="15" cy="12" r="1.8" />
      <circle cx="9" cy="18" r="1.8" />
      <circle cx="15" cy="18" r="1.8" />
    </svg>
  ),
  // The To-dos page's Display options (web/Issues.tsx, like Linear's): its button, the layout's List and Board, the
  // ordering's direction and the Title ordering.
  sliders: () => (
    <Svg size={15}>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </Svg>
  ),
  listView: () => (
    <Svg>
      <path d="M8 6h12M8 12h12M8 18h12" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" />
    </Svg>
  ),
  boardView: () => (
    <Svg>
      <rect x="3" y="4" width="5" height="16" rx="1.5" />
      <rect x="10" y="4" width="5" height="11" rx="1.5" />
      <rect x="17" y="4" width="4" height="7" rx="1.5" />
    </Svg>
  ),
  sortDir: () => (
    <Svg size={14}>
      <path d="M4 6h9M4 12h6M4 18h3" />
      <path d="M17 5v14M14 16l3 3 3-3" />
    </Svg>
  ),
  textT: () => (
    <Svg size={14}>
      <path d="M5 6V5h14v1M12 5v14M9 19h6" />
    </Svg>
  ),
  // The ⋯ of row and header menus: drawn, so it sits in the middle of its button (a text glyph sits on the baseline).
  more: () => (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.9" />
      <circle cx="12" cy="12" r="1.9" />
      <circle cx="19" cy="12" r="1.9" />
    </svg>
  ),
  // Pin a task (web/pins.ts): the row's hover button.
  pin: ({ size = 14 }: { size?: number } = {}) => (
    <Svg size={size}>
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </Svg>
  ),
  // Favourite models (ModelPicker.tsx): a heart, so it never looks like Gemini's spark next to it.
  heart: () => (
    <Svg size={16}>
      <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
    </Svg>
  ),
  // The GitHub star prompt (StarPrompt.tsx).
  star: () => (
    <Svg size={16}>
      <path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />
    </Svg>
  ),
  // An image in a reply's quote (Chat.tsx QuoteBlock).
  image: ({ size = 14 }: { size?: number } = {}) => (
    <Svg size={size}>
      <rect x="3" y="3" width="18" height="18" rx="2.5" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" />
    </Svg>
  ),
  refresh: () => (
    <Svg size={14}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" />
    </Svg>
  ),
  // Approval buttons (Mac.tsx SiteLoginRequests): 14px.
  fingerprint: () => (
    <Svg size={14}>
      <path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4M14 13.12c0 2.38 0 6.38-1 8.88M17.29 21.02c.12-.6.43-2.3.5-3.02M2 12a10 10 0 0 1 18-6M2 16h.01M21.8 16c.2-2 .131-5.354 0-6M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2M8.65 22c.21-.66.45-1.32.57-2M9 6.8a6 6 0 0 1 9 5.2v2" />
    </Svg>
  ),
  phone: () => (
    <Svg size={14}>
      <rect x="6" y="2" width="12" height="20" rx="2.5" />
      <path d="M11 18h2" />
    </Svg>
  ),
  /** Not linked (with the phone): a broken chain. */
  unlink: () => (
    <Svg size={14}>
      <path d="m18.8 13.4 1.7-1.7a5 5 0 0 0-7-7l-1.7 1.7M5.2 10.6l-1.7 1.7a5 5 0 0 0 7 7l1.7-1.7M8 2v3M2 8h3M16 22v-3M22 16h-3" />
    </Svg>
  ),
  file: () => (
    <Svg size={14}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </Svg>
  ),
  // A vault's counts (PasswordVaults.tsx VaultList): cards, passkeys, notes; 13px.
  card: () => (
    <Svg size={13}>
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <path d="M2.5 10h19" />
    </Svg>
  ),
  passkey: () => (
    <Svg size={13}>
      <circle cx="9" cy="7" r="4" />
      <path d="M3 21v-2a4 4 0 0 1 4-4h4" />
      <circle cx="18" cy="14.5" r="2.5" />
      <path d="M18 17v5M18 20h2" />
    </Svg>
  ),
  note: () => (
    <Svg size={13}>
      <path d="M4 4h16v11l-5 5H4z" />
      <path d="M15 20v-5h5M8 9h8M8 13h4" />
    </Svg>
  ),
  // Activity rows (Chat.tsx ActivityRow): 13px.
  split: () => (
    <Svg size={13}>
      <path d="M6 3v6a6 6 0 0 0 6 6h0a6 6 0 0 1 6 6M6 3v18M15 18l3 3 3-3" />
    </Svg>
  ),
  merge: () => (
    <Svg size={13}>
      <path d="M6 3v18M18 3a6 6 0 0 1-6 6h0a6 6 0 0 0-6 6M15 6l3-3 3 3" />
    </Svg>
  ),
  keep: () => (
    <Svg size={13}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h8" />
    </Svg>
  ),
  closeCard: () => (
    <Svg size={13}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9.5 9.5l5 5M14.5 9.5l-5 5" />
    </Svg>
  ),
  account: () => (
    <Svg size={13}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </Svg>
  ),
  cpu: () => (
    <Svg size={13}>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
    </Svg>
  ),
  bug: () => (
    <Svg size={13}>
      <path d="M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V6a3 3 0 0 1 6 0v1.1M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6zM12 20v-9M6.5 9C4.6 8.8 3 7.2 3 5.2M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4" />
    </Svg>
  ),
  bell: () => (
    <Svg size={13}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </Svg>
  ),
  bellOff: () => (
    <Svg size={13}>
      <path d="M6 8a6 6 0 0 1 9.3-5M18 8c0 7 3 9 3 9H9M10.3 21a1.94 1.94 0 0 0 3.4 0M3 3l18 18" />
    </Svg>
  ),
  pencil: () => (
    <Svg size={13}>
      <path d="M17 3l4 4L8 20H4v-4L17 3z" />
    </Svg>
  ),
  message: () => (
    <Svg size={13}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </Svg>
  ),
  unarchive: () => (
    <Svg size={13}>
      <rect x="3" y="4" width="18" height="5" rx="1" />
      <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M12 18v-6M9.5 14.5L12 12l2.5 2.5" />
    </Svg>
  ),
  // Pick an element: a pointer that clicks.
  pick: () => (
    <Svg>
      <path d="M14 4.1 12 6M5.1 8l-2.9-.8M6 12l-1.9 2M7.2 2.2 8 5.1" />
      <path d="M9.04 9.69a.5.5 0 0 1 .65-.65l11 4.5a.5.5 0 0 1-.07.95l-4.35 1.04a1 1 0 0 0-.74.74l-1.04 4.35a.5.5 0 0 1-.95.07z" />
    </Svg>
  ),
  // A screenshot of the page.
  camera: () => (
    <Svg>
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
      <circle cx="12" cy="13" r="3" />
    </Svg>
  ),
  artifact: () => (
    <Svg>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M9 13l-2 2 2 2M15 13l2 2-2 2" />
    </Svg>
  ),
  back: () => (
    <Svg size={15}>
      <path d="M15 18l-6-6 6-6" />
    </Svg>
  ),
  forward: () => (
    <Svg size={15}>
      <path d="M9 18l6-6-6-6" />
    </Svg>
  ),
  home: () => (
    <Svg size={15}>
      <path d="M4 11l8-7 8 7M6 9.5V20h4v-5h4v5h4V9.5" />
    </Svg>
  ),
  // A page whose server stopped (the preview's empty state): a plug, struck through.
  unplugged: () => (
    <Svg>
      <path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0V7zM12 17v5M3 3l18 18" />
    </Svg>
  ),
  // A plain plug (Settings › Connectors): the same shape as `unplugged`, without the strike.
  plug: () => (
    <Svg>
      <path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0V7zM12 17v5" />
    </Svg>
  ),
  // Ask the agent to do it (the preview's empty state).
  // A priority chat (the sidebar, the peek, a card's chip): Lucide's zap, drawn small to sit in a line of text.
  zap: () => (
    <Svg size={12}>
      <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />
    </Svg>
  ),
  sparkle: () => (
    <Svg size={14}>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    </Svg>
  ),
  reload: () => (
    <Svg size={15}>
      <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" />
    </Svg>
  ),
  expand: () => (
    <Svg size={15}>
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </Svg>
  ),
  dock: () => (
    <Svg size={15}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M14 4v16" />
    </Svg>
  ),
  shrink: () => (
    <Svg size={15}>
      <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
    </Svg>
  ),
  minimize: () => (
    <Svg size={15}>
      <path d="M6 12h12" />
    </Svg>
  ),
  close: () => (
    <Svg size={15}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  ),
  clip: () => (
    <Svg>
      <path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.5-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l8-8" />
    </Svg>
  ),
  micOff: () => (
    <Svg>
      <path d="M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.7" />
      <path d="M19 10v2a7 7 0 0 1-.9 3.4M5 10v2a7 7 0 0 0 11.6 5.3M12 19v3M3 3l18 18" />
    </Svg>
  ),
  mic: () => (
    <Svg>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </Svg>
  ),
  trash: () => (
    <Svg>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </Svg>
  ),
  // A mail's Gmail labels (MailLabels.tsx).
  tag: () => (
    <Svg>
      <path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z" />
      <circle cx="7.5" cy="7.5" r="1.2" />
    </Svg>
  ),
  plus: () => (
    <Svg>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  ),
  search: () => (
    <Svg>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Svg>
  ),
  terminal: () => (
    <Svg>
      <path d="m5 7 5 5-5 5M13 17h6" />
    </Svg>
  ),
  /** Ring with a filled dot: the Active tab. */
  activeDot: () => (
    <Svg>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" />
    </Svg>
  ),
  tray: () => (
    <Svg>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </Svg>
  ),
  archive: () => (
    <Svg>
      <rect x="3" y="4" width="18" height="5" rx="1" />
      <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" />
    </Svg>
  ),
  sidebar: () => (
    <Svg>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M8 8v8" />
    </Svg>
  ),
  /** The tabbed side panel: a right column with a tab bar on top. */
  sidePanel: () => (
    <Svg>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16M12 8.5h9" />
    </Svg>
  ),
  panel: () => (
    <Svg>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </Svg>
  ),
  branch: () => (
    <Svg size={14}>
      <circle cx="6" cy="5" r="2" />
      <circle cx="6" cy="19" r="2" />
      <circle cx="18" cy="8" r="2" />
      <path d="M6 7v10M18 10c0 4-6 3-11 7" />
    </Svg>
  ),
  folder: () => (
    <Svg size={14}>
      <path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
    </Svg>
  ),
  folderPlus: () => (
    <Svg size={14}>
      <path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
      <path d="M12 10.5v5M9.5 13h5" />
    </Svg>
  ),
  /** GitHub's mark (simple-icons, CC0), filled in the text colour: the GitHub page's tile in Settings. */
  github: () => (
    <svg width={14} height={14} viewBox="0 0 1024 1024" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M512 0C229.12 0 0 229.12 0 512c0 226.56 146.56 417.92 350.08 485.76 25.6 4.48 35.2-10.88 35.2-24.32 0-12.16-.64-52.48-.64-95.36-128.64 23.68-161.92-31.36-172.16-60.16-5.76-14.72-30.72-60.16-52.48-72.32-17.92-9.6-43.52-33.28-.64-33.92 40.32-.64 69.12 37.12 78.72 52.48 46.08 77.44 119.68 55.68 149.12 42.24 4.48-33.28 17.92-55.68 32.64-68.48-113.92-12.8-232.96-56.96-232.96-252.8 0-55.68 19.84-101.76 52.48-137.6-5.12-12.8-23.04-65.28 5.12-135.68 0 0 42.88-13.44 140.8 52.48 40.96-11.52 84.48-17.28 128-17.28s87.04 5.76 128 17.28c97.92-66.56 140.8-52.48 140.8-52.48 28.16 70.4 10.24 122.88 5.12 135.68 32.64 35.84 52.48 81.28 52.48 137.6 0 196.48-119.68 240-233.6 252.8 18.56 16 34.56 46.72 34.56 94.72 0 68.48-.64 123.52-.64 140.8 0 13.44 9.6 29.44 35.2 24.32C877.44 929.92 1024 737.92 1024 512 1024 229.12 794.88 0 512 0" />
    </svg>
  ),
  chevron: () => (
    <Svg size={14}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  ),
  chevronDown: () => (
    <Svg size={14}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  ),
  check: () => (
    <Svg size={14}>
      <path d="m5 12 5 5 9-10" />
    </Svg>
  ),
  /** A filled circle with a check cut out (done step in the step list). */
  checkCircle: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <path d="m5 8.2 2 2 4-4.4" fill="none" stroke="var(--surface)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  arrowUp: () => (
    <Svg>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </Svg>
  ),
  stop: () => (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="1" y="1" width="10" height="10" rx="2" fill="currentColor" />
    </svg>
  ),
  download: () => (
    <Svg size={15}>
      <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
    </Svg>
  ),
  external: () => (
    <Svg size={13}>
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </Svg>
  ),
  code: () => (
    <Svg size={14}>
      <path d="m8 7-5 5 5 5M16 7l5 5-5 5" />
    </Svg>
  ),
  orchestrator: () => (
    <Svg size={14}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
    </Svg>
  ),
  bot: () => (
    <Svg size={15}>
      <path d="M12 8V4H8" />
      <rect width="16" height="12" x="4" y="8" rx="2" />
      <path d="M2 14h2M20 14h2M15 13v2M9 13v2" />
    </Svg>
  ),
  user: () => (
    <Svg size={14}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </Svg>
  ),
  people: () => (
    <Svg size={14}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14a6.5 6.5 0 0 1 3.5 6" />
    </Svg>
  ),
  server: () => (
    <Svg size={14}>
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </Svg>
  ),
  globe: () => (
    <Svg size={14}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </Svg>
  ),
  copy: () => (
    <Svg size={13}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a1 1 0 0 1 1-1h10" />
    </Svg>
  ),
  rewind: () => (
    <Svg size={13}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </Svg>
  ),
  react: () => (
    <Svg size={14}>
      <path d="M21 11.5A9 9 0 1 1 12.5 3" />
      <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
      <path d="M9 9.5h.01M15 9.5h.01" />
      <path d="M19 2v6M16 5h6" />
    </Svg>
  ),
  speak: () => (
    <Svg size={14}>
      <path d="M11 5 6 9H3v6h3l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" />
    </Svg>
  ),
  reply: () => (
    <Svg size={13}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5V20" />
    </Svg>
  ),
  replyAll: () => (
    <Svg size={15}>
      <path d="M8 14 3 9l5-5" />
      <path d="M12 14 7 9l5-5" />
      <path d="M7 9h8.5a5.5 5.5 0 0 1 5.5 5.5V20" />
    </Svg>
  ),
  mailForward: () => (
    <Svg size={15}>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5V20" />
    </Svg>
  ),
  mailUnread: () => (
    <Svg size={15}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </Svg>
  ),
  fork: () => (
    <Svg size={13}>
      <circle cx="6" cy="5" r="2" />
      <circle cx="18" cy="5" r="2" />
      <circle cx="12" cy="19" r="2" />
      <path d="M6 7v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7M12 12v5" />
    </Svg>
  ),
  // Settings › Environments (web/Environments.tsx): the map's tools, its network area, an SSH environment's tile.
  minus: () => (
    <Svg>
      <path d="M5 12h14" />
    </Svg>
  ),
  fit: () => (
    <Svg size={15}>
      <path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3" />
      <rect x="8" y="8" width="8" height="8" rx="1.5" />
    </Svg>
  ),
  arrowRight: () => (
    <Svg>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Svg>
  ),
  handover: () => (
    <Svg size={15}>
      <path d="M3 12h11M10 7l5 5-5 5" />
      <circle cx="19" cy="12" r="2.5" />
    </Svg>
  ),
  swap: () => (
    <Svg>
      <path d="M4 8h14l-3-3M20 16H6l3 3" />
    </Svg>
  ),
  link: () => (
    <Svg>
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
    </Svg>
  ),
  shield: () => (
    <Svg size={14}>
      <path d="M12 22c4-2 8-5.5 8-11V6c-3 0-6-2-8-4-2 2-5 4-8 4v5c0 5.5 4 9 8 11Z" />
    </Svg>
  ),
  console: () => (
    <Svg>
      <rect x="2.5" y="4" width="19" height="16" rx="2.5" />
      <path d="m7 9 3 3-3 3M13 15h4" />
    </Svg>
  ),
  laptop: () => (
    <Svg size={12}>
      <rect x="4" y="5" width="16" height="11" rx="1.5" />
      <path d="M2 19h20" />
    </Svg>
  ),
  // Free memory of a machine (Places: the memory column).
  memory: () => (
    <Svg>
      <path d="M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v1.1a2 2 0 0 0 0 3.8V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5.1a2 2 0 0 0 0-3.8zM2 15h20M6 19v-2M10 19v-2M14 19v-2M18 19v-2M8 11V9M12 11V9M16 11V9" />
    </Svg>
  ),
  // A connector that needs an app of your own at the service (the catalog's "Own app").
  apps: () => (
    <Svg>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </Svg>
  ),
  // Nothing needed (the catalog's "No sign-in").
  ban: () => (
    <Svg>
      <circle cx="12" cy="12" r="9" />
      <path d="m5.6 5.6 12.8 12.8" />
    </Svg>
  ),
  play: () => (
    <Svg size={13}>
      <path d="M7 5v14l11-7z" />
    </Svg>
  ),
  pause: () => (
    <Svg size={13}>
      <path d="M8 5v14M16 5v14" />
    </Svg>
  ),
  /** Incognito: hat and glasses. */
  incognito: () => (
    <Svg size={14}>
      <path d="M3 11h18M6.5 11l1.6-5.2a1 1 0 0 1 1.3-.7L12 6l2.6-.9a1 1 0 0 1 1.3.7L17.5 11" />
      <circle cx="7.5" cy="16.5" r="2.5" />
      <circle cx="16.5" cy="16.5" r="2.5" />
      <path d="M10 16.5c.6-.7 3.4-.7 4 0" />
    </Svg>
  ),
  eyeOff: () => (
    <Svg size={14}>
      <path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-2.6 3.5M6.6 6.6C3.9 8.4 2.5 12 2.5 12S6 19 12 19a9.8 9.8 0 0 0 5.4-1.6" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" />
    </Svg>
  ),
  lock: () => (
    <Svg size={12}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Svg>
  ),
  key: () => (
    <Svg size={14}>
      <circle cx="7.5" cy="15.5" r="4.5" />
      <path d="M10.7 12.3 20 3M16 7l3 3M14 9l2 2" />
    </Svg>
  ),
  calendar: () => (
    <Svg size={14}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </Svg>
  ),
  clock: () => (
    <Svg size={14}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Svg>
  ),
  repeat: () => (
    <Svg size={14}>
      <path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />
    </Svg>
  ),
  gear: () => (
    <Svg size={15}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  ),
  warn: () => (
    <Svg size={14}>
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
      <path d="M12 9v4M12 17h.01" />
    </Svg>
  ),
  info: () => (
    <Svg size={14}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </Svg>
  ),
  question: () => (
    <Svg size={14}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.3M12 17h.01" />
    </Svg>
  ),
  keyboard: () => (
    <Svg size={15}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M6.5 14h.01M17.5 14h.01M9.5 14h5" />
    </Svg>
  ),
  gauge: () => (
    <Svg size={15}>
      <path d="M4.5 17a8.5 8.5 0 1 1 15 0" />
      <path d="m12 13 3.5-4" />
      <circle cx="12" cy="13.5" r="1" />
    </Svg>
  ),
  signOut: () => (
    <Svg size={15}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </Svg>
  ),
  arrowUpRight: () => (
    <Svg size={14}>
      <path d="M7 17 17 7M8 7h9v9" />
    </Svg>
  ),
  arrowDown: () => (
    <Svg size={14}>
      <path d="M12 5v14M19 12l-7 7-7-7" />
    </Svg>
  ),
  target: () => (
    <Svg size={14}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1" />
    </Svg>
  ),
  wallet: () => (
    <Svg size={15}>
      <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2" />
      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
    </Svg>
  ),
  trendChart: () => (
    <Svg size={15}>
      <path d="M3 3v16a2 2 0 0 0 2 2h16" />
      <path d="m7 15 4-5 3 3 6-7" />
    </Svg>
  ),
  activity: () => (
    <Svg size={15}>
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </Svg>
  ),
  database: () => (
    <Svg size={15}>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0" />
    </Svg>
  ),
  history: () => (
    <Svg size={14}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l4 2" />
    </Svg>
  ),
  pr: () => (
    <Svg size={15}>
      <circle cx="18" cy="18" r="3" />
      <circle cx="6" cy="6" r="3" />
      <path d="M13 6h3a2 2 0 0 1 2 2v7M6 9v12" />
    </Svg>
  ),
};

/** Priority marks for the chat list and the To-dos page. They live with the other icons so the To-dos page can stay off the first load. */
export function priorityMark(kind: "urgent" | "none" | "bars", label: string, filled = 0) {
  if (kind === "urgent") {
    return (
      <svg className="is-prio urgent" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={label}>
        <rect x="1" y="1" width="12" height="12" rx="3" fill="var(--danger)" />
        <path d="M7 3.8v4M7 10v.2" stroke="var(--surface)" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === "none") {
    return (
      <svg className="is-prio" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={label}>
        <path d="M3 7h1.5M6.25 7h1.5M9.5 7H11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className="is-prio" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={label}>
      {[0, 1, 2].map((i) => (
        <rect key={i} x={2 + i * 3.7} y={9 - i * 3} width="2.6" height={3 + i * 3} rx=".8" fill="currentColor" opacity={i < filled ? 1 : 0.25} />
      ))}
    </svg>
  );
}

/** The working wave's period: every row starts on this shared clock, so all rows wave in step. */
export const WAVE_MS = 1600;
let waveUsers = 0;
let waveTimer: ReturnType<typeof setInterval> | undefined;
/** Put every row's wave animation on the document timeline's origin, so all dots of all rows are in the same phase. */
function syncWaves() {
  for (const a of document.getAnimations()) {
    if ((a as CSSAnimation).animationName === 'rmwave' && a.startTime !== 0) a.startTime = 0;
  }
}
/** Keeps a working wave in step with every other one on the page while `on`. */
function useWaveSync(on: boolean) {
  // Every wave starts at the document timeline's origin (startTime 0), so all rows are in the same phase whenever they
  // mount, re-render or scroll into view. (A per-row negative delay drifted: rows mounted late or hidden started late.)
  useLayoutEffect(() => {
    if (!on) return;
    syncWaves();
    // The browser may create a row's animations after this effect, or restart them on a style change: sync once more
    // next frame, and keep all rows aligned on a slow timer (one shared timer, see syncWaves).
    const raf = requestAnimationFrame(syncWaves);
    waveUsers++;
    if (!waveTimer) waveTimer = setInterval(syncWaves, 2000);
    return () => {
      cancelAnimationFrame(raf);
      if (--waveUsers <= 0 && waveTimer) { clearInterval(waveTimer); waveTimer = undefined; }
    };
  }, [on]);
}

/** The symbol of a status mark (StatusMark in web/ui/parts.tsx): one outline set, Lucide's shapes (ISC licence) in a
 *  circle where there is one, at the icons' one line weight. Only the checkbox of a to-do fills; no mark here does. */
export function statusShape(state: StatusState): ReactNode {
  const c = <circle cx="12" cy="12" r="10" />;
  switch (state) {
    case 'question': return <>{c}<path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" /><path d="M12 17h.01" /></>;
    // Working: three dots that wave (CSS .rm-w* in web/css/status-mark.css).
    case 'working': return <><circle className="rm-w1" cx="5" cy="12" r="1.7" fill="currentColor" stroke="none" /><circle className="rm-w2" cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" /><circle className="rm-w3" cx="19" cy="12" r="1.7" fill="currentColor" stroke="none" /></>;
    case 'done': case 'ok': return <>{c}<path d="m8.5 12 2.5 2.5 4.5-5" /></>;
    case 'error': return <>{c}<path d="M12 7.5v5M12 16.5h.01" /></>;
    case 'limit': return <><path d="m12 14 4-4" /><path d="M3.34 19a10 10 0 1 1 17.32 0" /></>;
    case 'passkey': return <><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" /><circle cx="16.5" cy="7.5" r=".5" fill="currentColor" /></>;
    case 'later': return <>{c}<path d="M12 6.5V12l3.5 2" /></>;
    case 'workflow': return <path d="m17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3" />;
    case 'archived': return <><rect x="2.5" y="3.5" width="19" height="5" rx="1" /><path d="M4.5 8.5V19a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5M10 12.5h4" /></>;
    case 'backlog': return <circle cx="12" cy="12" r="10" strokeDasharray="3.2 3.1" />;
    // In progress: half of the ring filled, drawn as a shape (never the text glyph ◐).
    case 'progress': return <>{c}<path d="M12 6.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none" /></>;
    case 'review': return <>{c}<path d="M6.5 12s2-3.5 5.5-3.5 5.5 3.5 5.5 3.5-2 3.5-5.5 3.5S6.5 12 6.5 12z" /><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" /></>;
    case 'canceled': return <>{c}<path d="m15 9-6 6M9 9l6 6" /></>;
    case 'skipped': return <>{c}<path d="M8 12h8" /></>;
    case 'paused': return <>{c}<path d="M10 9v6M14 9v6" /></>;
    default: return c; // idle, todo: the empty ring
  }
}

/** A status mark's drawing at one of its two sizes (16 in dense rows, 20 in big ones). */
export function StatusGlyph({ state, size = 16 }: { state: StatusState; size?: StatusMarkSize }) {
  useWaveSync(state === 'working');
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size >= 20 ? 2.15 : 1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {statusShape(state)}
    </svg>
  );
}
