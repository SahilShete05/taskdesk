// ⇧B. Server mode: the live view of the server browser (click, type, paste, address bar, tabs, "Fit" for the phone).
// Mac mode: the Taskdesk Chrome profile: send one site's login to the server, share the profile with the server.
import { useCallback, useEffect, useRef, useState } from 'react';
import { I } from './icons.tsx';
import { agoText } from './ago.ts';
import { api, wsUrl, type MacBrowserStatus, type SiteInfo } from './api.ts';
import { attachShot, flashNote, shotFile } from './shot.ts';
import { AreaSelect, type Rect } from './AreaSelect.tsx';
import { PICK_NOTE_EVENT, PICKED_EVENT, type PickedDetail, type PickNoteDetail } from './Artifact.tsx';
import type { Picked as PagePick } from './picker.ts';
import { CloseButton, Surface } from './surface.tsx';
import { tabForUrl } from './tabpick.ts';
import { altGrText } from './keys.ts';
import { isTyping } from './typing.ts';
import { recordCant } from './undo.ts';
import { Count, Button, CloseX, Dot, IconButton, Notice, Skeleton } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { t, uiLocale, useT } from './i18n.ts';
import { Omnibox } from './Omnibox.tsx';
import type { HistEntry } from './omnibox.ts';

/** task: the task this tab belongs to (its agent used it, or the person opened it there); at: when, last. */
type Tab = { id: string; url: string; title: string; task?: string; at?: number; signin?: 'empty' | 'filled' };
type State = { videoFit?: boolean; running: boolean; tabs: Tab[]; active: string | null; url: string; title: string; agent: boolean; agents: number; paused: boolean; manualPause: boolean; viewers: number; agentAction?: { task: string; tool: string; at: number } | null; fileChooser?: { multiple: boolean; accept: string } | null };
const SPECIAL = ['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete', 'Home', 'End', 'PageUp', 'PageDown'];

/** Sends files for the page's file chooser in pieces under the socket's 1 MB limit, then picks them. */
export async function sendFiles(send: (m: object) => void, files: File[]) {
  const ids: string[] = [];
  for (const f of files) {
    const id = Math.random().toString(36).slice(2, 12);
    const buf = new Uint8Array(await f.arrayBuffer());
    for (let at = 0; at < buf.length || at === 0; at += 512 * 1024) {
      let bin = '';
      const part = buf.subarray(at, at + 512 * 1024);
      for (let i = 0; i < part.length; i += 0x8000) bin += String.fromCharCode(...part.subarray(i, i + 0x8000));
      send({ t: 'upload', id, name: f.name, data: btoa(bin) });
      if (!buf.length) break;
    }
    ids.push(id);
  }
  send({ t: 'files', ids });
}

/** Pointer position on the picture → CSS pixels of the remote page. */
export function toPage(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, page: { w: number; h: number }) {
  return { x: Math.round(((clientX - rect.left) * page.w) / rect.width), y: Math.round(((clientY - rect.top) * page.h) / rect.height) };
}

/** Docked: a pane right of the chat (wide screens with a mouse). Else full screen (the phone, or "Expand"). */
export function ServerBrowser({
  url: startUrl,
  openSeq,
  onClose,
  docked = false,
  onDock,
  taskId = null,
  manual = false,
  parked = false,
  taskTitle,
}: {
  url?: string;
  /** Changes with every open of `url`, so the same link clicked again shows its page again. */
  openSeq?: number;
  onClose: () => void;
  docked?: boolean;
  /** Present where docking is possible: switch between the pane and full screen. */
  onDock?: (dock: boolean) => void;
  /** The task open in the app: the browser shows its last tab, and a tab opened here belongs to it. */
  taskId?: string | null;
  /** The person opened the browser on this task (⇧B, a card): show it also when the task has no tab yet. */
  manual?: boolean;
  /** Connected but hidden (preloaded at the app's start, kept after closing): opening it again is instant. */
  parked?: boolean;
  /** A task's title (the agent pointer's label). */
  taskTitle?: (id: string) => string | undefined;
}) {
  const tr = useT();
  const pane = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const parkedRef = useRef(parked);
  parkedRef.current = parked;
  /** A picture of the shown tab arrived (else a spinner: never an empty pane). */
  const [framed, setFramed] = useState(false);
  const framedRef = useRef(false);
  const ackLater = useRef(false);
  const [state, setState] = useState<State | null>(null);
  const [status, setStatus] = useState('Connecting…');
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  // The element picker: pick an element on the page, write what should change, send the notes to the task's agent.
  const [picking, setPicking] = useState(false);
  const pickingRef = useRef(false);
  pickingRef.current = picking;
  const [picked, setPicked] = useState<Picked | null>(null);
  const [notes, setNotes] = useState<PickNote[]>([]);
  // The screenshot button (⇧⌘S): the page in view as a PNG from the server; a note in the corner offers what to do with it.
  const [marking, setMarking] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [flashKey, setFlashKey] = useState(0);
  const pickAt = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  // Take over / hand back: the agents wait while the person has the tab; handing back sends an optional note.
  const [handNote, setHandNote] = useState('');
  // Replay strip: the agents' last steps (tool + a small picture of the page after it).
  const [steps, setSteps] = useState<Step[]>([]);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [stepView, setStepView] = useState<Step | null>(null);
  const stepViewRef = useRef<Step | null>(null);
  // Picker pins: the notes stay as numbered pins on their elements until marked fixed.
  const [pins, setPins] = useState<Pin[]>([]);
  // Downloads chip: files the pages downloaded; save them here or send them to the task's agent.
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [dlOpen, setDlOpen] = useState(false);
  const dlOpenRef = useRef(false);
  dlOpenRef.current = dlOpen;
  const [dlSeen, setDlSeen] = useState<Set<string>>(new Set());
  const [dlSent, setDlSent] = useState<Set<string>>(new Set());
  stepViewRef.current = stepView;
  // Hand back: the server ends the pause and tells the agent the tab was taken from to go on (with the note), the same
  // for the phone apps' button (server/browser.ts, case 'pause').
  const handBack = () => {
    send({ t: 'pause', on: false, note: handNote.trim() });
    setHandNote('');
  };
  /** The last hovered point while picking: page coordinates and where on the stage (for ↵). */
  const hoverAt = useRef<{ page: { x: number; y: number }; stage: { x: number; y: number } } | null>(null);
  const coarse = matchMedia('(pointer: coarse)').matches;
  // Fit by default: the page fills the picture area (the window, the docked pane; on a phone the mobile site).
  const [fit, setFit] = useState(true);
  const ws = useRef<WebSocket | null>(null);
  const img = useRef<HTMLImageElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  /** The tab whose video the server ended (rtc-end: it cannot be captured); another tab starts the video again. */
  const videoEndedOn = useRef<string | null>(null);
  // The live view as video (WebRTC, server/livevideo.ts); the JPEG pictures stay as the fallback until it plays.
  const [videoOn, setVideoOn] = useState(false);
  // The server's Chrome has a real window (videoFit): its video follows Fit's size, so the video stays on with Fit.
  const videoFit = !!state?.videoFit;
  const videoFitRef = useRef(false);
  videoFitRef.current = videoFit;
  const videoOnRef = useRef(false);
  videoOnRef.current = videoOn;
  /** The element the picture is on: the video while it plays, else the image. */
  const surface = () => (videoOnRef.current && video.current ? video.current : img.current);
  const stage = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const MAX_ZOOM = 4;
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const kbd = useRef<HTMLTextAreaElement>(null);
  const addr = useRef<HTMLInputElement>(null);
  const page = useRef({ w: 1280, h: 800 });
  /**
   * The picture always takes the page's shown size (page size × the scale that fits the stage), whatever the frame's
   * resolution: moving frames are smaller than the sharp still, and shown at their own size the page jumped between
   * small and full.
   */
  const shown = useRef({ w: 0, h: 0 });
  const lastPics = useRef(new Map<string, { src: string; w: number; h: number }>());
  // The agent pointer: where an agent clicks and what it types, on the picture (page CSS px → stage px).
  const [agentCur, setAgentCur] = useState<(AgentCursor & { sx: number; sy: number; n: number }) | null>(null);
  const agentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showAgent = (a: AgentCursor) => {
    const st = stage.current;
    const pic = st?.querySelector<HTMLElement>(videoOnRef.current ? '.bp-video' : 'img');
    if (!st || !pic) return;
    const r = pic.getBoundingClientRect();
    const sr = st.getBoundingClientRect();
    setAgentCur((prev) => {
      const sx = typeof a.x === 'number' ? r.left - sr.left + (a.x / page.current.w) * r.width : prev?.sx ?? sr.width / 2;
      const sy = typeof a.y === 'number' ? r.top - sr.top + (a.y / page.current.h) * r.height : prev?.sy ?? sr.height / 2;
      return { ...a, text: a.kind === 'text' ? (prev?.kind === 'text' && prev.text ? (prev.text + (a.text ?? '')).slice(-30) : a.text) : undefined, sx, sy, n: (prev?.n ?? 0) + (a.kind === 'press' ? 1 : 0) };
    });
    if (agentTimer.current) clearTimeout(agentTimer.current);
    agentTimer.current = setTimeout(() => setAgentCur(null), 4000);
  };
  const layoutPic = useCallback(() => {
    const st = stage.current;
    if (!st) return;
    const sw = st.clientWidth;
    const sh = st.clientHeight;
    const { w, h } = page.current;
    if (!sw || !sh || !w || !h) return;
    const k = Math.min(sw / w, sh / h) * zoomRef.current;
    const W = Math.round(w * k);
    const H = Math.round(h * k);
    if (W === shown.current.w && H === shown.current.h) return;
    shown.current = { w: W, h: H };
    for (const el of [img.current, video.current]) {
      if (!el) continue;
      el.style.width = `${W}px`;
      el.style.height = `${H}px`;
    }
  }, []);
  useEffect(() => {
    const st = stage.current;
    if (!st) return;
    const ro = new ResizeObserver(() => layoutPic());
    ro.observe(st);
    return () => ro.disconnect();
  }, [layoutPic]);
  // Parked or shown: the server stops or restarts the pictures and Fit; video only while shown.
  const wasParked = useRef<boolean | null>(null);
  useEffect(() => {
    if (wasParked.current === parked) return;
    const first = wasParked.current === null;
    wasParked.current = parked;
    if (first && !parked) return; // a plain open: nothing to undo
    send({ t: 'park', on: parked });
    const s = ws.current;
    if (parked) {
      setPicking(false);
      setPicked(null);
      if (pc.current) {
        stopVideo();
        if (s?.readyState === WebSocket.OPEN) s.send(JSON.stringify({ t: 'rtc-stop' }));
      }
      return;
    }
    if (ackLater.current && s?.readyState === WebSocket.OPEN) {
      ackLater.current = false;
      s.send('{"t":"ack"}');
    }
    if (fitRef.current) setTimeout(() => sendFit(true), 30);
    if ((!fitRef.current || videoFitRef.current) && !pc.current && s?.readyState === WebSocket.OPEN) startVideo(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parked]);

  /** Switch tabs: its last picture at once (no empty or old picture while the live one connects), then the tab. */
  const showTab = (id: string, claimFor?: string | null) => {
    const pic = lastPics.current.get(id);
    const msg = claimFor ? { t: 'tab', id, task: claimFor, claim: true } : { t: 'tab', id };
    // The video plays: it follows the new tab by itself, and no picture comes that would end a spinner (it stayed for good).
    if (videoOnRef.current) {
      send(msg);
      return;
    }
    if (pic && img.current) {
      img.current.src = pic.src;
      page.current = { w: pic.w, h: pic.h };
      layoutPic();
    } else {
      framedRef.current = false;
      setFramed(false);
    }
    send(msg);
  };
  const fitRef = useRef(fit);
  fitRef.current = fit;

  const send = useCallback((m: object) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m));
  }, []);
  // The address bar's history: the profile's own (Chrome's history on the server), asked over the live view.
  const asks = useRef(new Map<number, (list: HistEntry[]) => void>());
  const closedTabs = useRef<string[]>([]);
  const shownTabs = useRef<{ id: string; url: string }[]>([]);
  const askSeq = useRef(0);
  const historyFor = useCallback(
    (q: string) =>
      new Promise<HistEntry[]>((done) => {
        const id = ++askSeq.current;
        asks.current.set(id, done);
        send({ t: 'suggest', id, q });
        setTimeout(() => asks.current.delete(id) && done([]), 3000);
      }),
    [send],
  );

  // On a phone, Fit is the mobile site (the server browser then presents itself as phone Chrome); off is the desktop site.
  const sendFit = useCallback(
    (on: boolean, reload = false) => {
      const r = stage.current?.getBoundingClientRect();
      if (!r || r.width < 50) return; // hidden (a task without tabs): keep the last size
      send({ t: 'viewport', on, w: Math.round(r.width), h: Math.round(r.height), dpr: window.devicePixelRatio || 1, mobile: on && matchMedia('(pointer: coarse)').matches, reload });
    },
    [send],
  );

  const stopVideo = useCallback(() => {
    pc.current?.close();
    pc.current = null;
    setVideoOn(false);
  }, []);

  /** Asks the server for video; it sends an offer (and ICE candidates) back as {t:'rtc'}. */
  const startVideo = useCallback(
    (s: WebSocket) => {
      if (typeof RTCPeerConnection === 'undefined') return;
      pc.current?.close();
      const p = new RTCPeerConnection();
      pc.current = p;
      p.onicecandidate = (e) => {
        if (e.candidate && s.readyState === WebSocket.OPEN) s.send(JSON.stringify({ t: 'rtc', candidate: e.candidate.toJSON() }));
      };
      p.ontrack = (e) => {
        const v = video.current;
        if (!v) return;
        v.srcObject = e.streams[0] ?? new MediaStream([e.track]);
        void v.play().catch(() => {});
      };
      p.onconnectionstatechange = () => {
        if (p !== pc.current) return;
        if (p.connectionState === 'failed' || p.connectionState === 'closed' || p.connectionState === 'disconnected') {
          setVideoOn(false);
          if (s.readyState === WebSocket.OPEN) s.send(JSON.stringify({ t: 'rtc-playing', on: false }));
        }
      };
      s.send(JSON.stringify({ t: 'rtc-start' }));
    },
    [],
  );

  const onRtc = useCallback(async (s: WebSocket, m: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null }) => {
    const p = pc.current;
    if (!p) return;
    if (m.sdp) {
      await p.setRemoteDescription(m.sdp);
      await p.setLocalDescription(await p.createAnswer());
      if (s.readyState === WebSocket.OPEN) s.send(JSON.stringify({ t: 'rtc', sdp: p.localDescription }));
    } else if (m.candidate) await p.addIceCandidate(m.candidate).catch(() => {});
  }, []);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const connect = async () => {
      try {
        const { path } = await api.browserTicket('default');
        if (closed) return;
        const s = new WebSocket(wsUrl(path));
        ws.current = s;
        s.onopen = () => {
          setStatus('Connected'); // i18n-ignore: translated where it shows
          setError(null);
          if (fitRef.current) setTimeout(() => sendFit(true), 50);
          const r = stage.current?.getBoundingClientRect();
          if (r && r.width > 0) s.send(JSON.stringify({ t: 'size', ack: true, w: Math.round(r.width), h: Math.round(r.height), dpr: window.devicePixelRatio || 1, zoom: zoomRef.current }));
          // Preloaded (parked): the server holds the pictures until the view shows.
          if (parkedRef.current) s.send(JSON.stringify({ t: 'park', on: true }));
          else if (!fitRef.current || videoFitRef.current) startVideo(s);
        };
        s.onclose = () => {
          stopVideo();
          if (closed) return;
          setStatus('Disconnected, connecting again…'); // i18n-ignore: translated where it shows
          retry = setTimeout(() => void connect(), 2000);
        };
        s.onmessage = (e) => {
          const m = JSON.parse(e.data as string);
          if (m.t === 'frame') {
            const src = `data:image/jpeg;base64,${m.data}`;
            if (img.current) img.current.src = src;
            // The last picture of each tab: a tab switch shows it at once while the live picture follows.
            const act = stateRef.current?.active;
            if (act) lastPics.current.set(act, { src, w: m.w, h: m.h });
            // The server sends the next picture only after this ack: no backlog on a slow link. Parked: no ack, so no
            // more pictures until the view shows again.
            if (parkedRef.current) ackLater.current = true;
            else s.send('{"t":"ack"}');
            if (!framedRef.current) {
              framedRef.current = true;
              setFramed(true);
            }
            page.current = { w: m.w, h: m.h };
            layoutPic();
          } else if (m.t === 'meta') {
            // The video shows the tab (meta replaces the pictures while it plays).
            if (videoOnRef.current && !framedRef.current) {
              framedRef.current = true;
              setFramed(true);
            }
            page.current = { w: m.w, h: m.h };
            layoutPic();
          } else if (m.t === 'rtc') {
            void onRtc(s, m);
          } else if (m.t === 'rtc-end') {
            // The shown tab cannot be video (an agent's isolated context): its pictures come instead. Video again
            // once another tab shows.
            stopVideo();
            videoEndedOn.current = stateRef.current?.active ?? '';
            framedRef.current = false;
            setFramed(false);
          } else if (m.t === 'state') {
            const ended = videoEndedOn.current;
            if (ended !== null && ended !== (m as State).active && !pc.current && !parkedRef.current && (!fitRef.current || videoFitRef.current)) {
              videoEndedOn.current = null;
              startVideo(s);
            }
            // Tabs that closed (by anyone): ⌘⇧T opens them again, newest first, like a browser.
            const before = stateRef.current?.tabs ?? [];
            const now = new Set((m as State).tabs.map((x) => x.id));
            for (const gone of before) if (!now.has(gone.id) && /^https?:/.test(gone.url)) closedTabs.current = [gone.url, ...closedTabs.current].slice(0, 25);
            stateRef.current = m as State;
            setState(m as State);
            setAddress(m.url === 'about:blank' ? '' : m.url);
          } else if (m.t === 'error') setError(m.text);
          else if (m.t === 'pins') setPins(m.list as Pin[]);
          else if (m.t === 'suggest') {
            const done = asks.current.get(m.id as number);
            asks.current.delete(m.id as number);
            done?.(Array.isArray(m.list) ? (m.list as HistEntry[]) : []);
          }
          else if (m.t === 'downloads') setDownloads(m.list as Download[]);
          else if (m.t === 'file') saveFile(m.name as string, m.data as string);
          else if (m.t === 'steps') setSteps(m.steps as Step[]);
          else if (m.t === 'step') setSteps((cur) => [...cur, m.step as Step].slice(-60));
          else if (m.t === 'agentCursor') {
            showAgent(m as AgentCursor);
          } else if (m.t === 'cursor') {
            // The remote page's pointer shape (a hand over links, a text cursor in fields), like Chrome.
            if (stage.current && typeof m.c === 'string' && /^[a-z-]+$/.test(m.c)) stage.current.style.setProperty('--bp-cursor', m.c);
          } else if (m.t === 'shot') {
            setShooting(false);
            if (typeof m.data === 'string' && m.data) {
              setFlashKey((k) => k + 1);
              attachShot(taskRef.current, shotFile(m.data), flashNote, tr);
            } else setError(tr('No screenshot: no page is open.'));
          } else if (m.t === 'picked') {
            if (!m.info) setError(tr('Nothing to pick there.'));
            else {
              // Into the reply box at once (with its picture); the note box after it is optional.
              const info = m.info as PickInfo;
              const shot = (m.shot as string | null) ?? null;
              const task = taskRef.current;
              const sent = task ? pagePick(info) : undefined;
              if (task && sent) window.dispatchEvent(new CustomEvent<PickedDetail>(PICKED_EVENT, { detail: { taskId: task, pick: sent, file: shot ? shotFile(shot) : null } }));
              setPicked({ info, shot, at: pickAt.current, sent });
            }
          } else if (m.t === 'notice') {
            setError(m.text);
            setTimeout(() => setError((cur) => (cur === m.text ? null : cur)), 8000);
          }
        };
      } catch (e) {
        setError((e as Error).message);
        if (!closed) retry = setTimeout(() => void connect(), 4000);
      }
    };
    void connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      ws.current?.close();
    };
    // startUrl only matters for the first connection
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Video only without Fit: the tab capture records the real window, not Fit's emulated size, so with Fit
  // the video showed a cropped page. With Fit the pictures (sharp, at the fitted size) take over.
  useEffect(() => {
    const s = ws.current;
    if (!s || s.readyState !== WebSocket.OPEN) return;
    const video = !fit || videoFit;
    if (!video && pc.current) {
      stopVideo();
      s.send(JSON.stringify({ t: 'rtc-stop' }));
    } else if (video && !pc.current && !parkedRef.current) startVideo(s);
  }, [fit, videoFit, startVideo, stopVideo]);

  const tellSize = useCallback(
    (z = zoomRef.current) => {
      const r = stage.current?.getBoundingClientRect();
      if (r && r.width > 0) send({ t: 'size', ack: true, w: Math.round(r.width), h: Math.round(r.height), dpr: window.devicePixelRatio || 1, zoom: z });
    },
    [send],
  );
  const applyZoom = useCallback(
    (next: number) => {
      const z = next <= 1.05 ? 1 : Math.min(MAX_ZOOM, Math.round(next * 100) / 100);
      zoomRef.current = z;
      setZoom(z);
      layoutPic();
      tellSize(z);
      if (z === 1 && viewport.current) {
        viewport.current.scrollLeft = 0;
        viewport.current.scrollTop = 0;
      }
    },
    [layoutPic, tellSize],
  );
  const resetZoom = useCallback(() => applyZoom(1), [applyZoom]);
  useEffect(() => {
    if (zoomRef.current > 1.01) resetZoom();
  }, [state?.active, resetZoom]);

  // Tell the server how big the picture is shown, so it sends frames no larger than that (much less data on a slow link).
  useEffect(() => {
    if (!stage.current) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      if (t) clearTimeout(t);
      t = setTimeout(() => tellSize(), 200);
    });
    ro.observe(stage.current);
    const again = setInterval(() => tellSize(), 10_000); // after a reconnect too
    tellSize();
    return () => {
      if (t) clearTimeout(t);
      clearInterval(again);
      ro.disconnect();
    };
  }, [tellSize]);

  // Docking turns Fit on (the page then fills the pane); the resize observer below follows the size.
  const wasDocked = useRef(docked);
  useEffect(() => {
    if (docked && !wasDocked.current && !fitRef.current) {
      setFit(true);
      sendFit(true);
    }
    wasDocked.current = docked;
  }, [docked, sendFit]);

  // Tabs per task. A task's tabs: newest first.
  const stateRef = useRef<State | null>(null);
  const taskRef = useRef(taskId);
  taskRef.current = taskId;
  const tabsOf = (st: State | null, task: string | null) => (st?.tabs ?? []).filter((t) => !!task && t.task === task).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  /** An address for this task (or none: its tab): the tab that fits (tabForUrl: its own tab on that site, a tab
   *  already there, an empty tab), else a new one. The server picks again with the same rule. */
  const openedFor = useRef<string | null | undefined>(undefined);
  const openUrl = useCallback(
    (url: string | null) => {
      const st = stateRef.current;
      const task = taskRef.current;
      // The task has a tab for this address on its way: the "open on this task" step below must not add a blank one.
      if (url) openedFor.current = task;
      const pick = tabForUrl(st?.tabs ?? [], task, url, st?.active);
      if ('show' in pick) {
        if (pick.show !== st?.active || pick.claim) showTab(pick.show, pick.claim ? task : null);
      } else send({ t: 'newtab', open: true, url: url ?? '', task });
    },
    [send],
  );
  // The address to open (a card's sign-in page, ⇧B on a task): once the tab list is known.
  const pendingUrl = useRef<string | null | undefined>(startUrl ?? (manual ? null : undefined));
  useEffect(() => {
    if (!startUrl) return;
    // Already connected (preloaded): open it now; else once the tab list is known.
    if (stateRef.current) openUrl(startUrl);
    else pendingUrl.current = startUrl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startUrl, openSeq]);
  // Another task opened in the app: its last tab.
  const shownFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!state) return;
    const mine = tabsOf(state, taskId);
    const key = `${taskId}|${manual}`; // ⇧B on a task is a new step too (opens a tab for it)
    const firstTime = shownFor.current !== key;
    if (pendingUrl.current !== undefined) {
      const u = pendingUrl.current;
      pendingUrl.current = undefined;
      shownFor.current = key;
      openUrl(u);
    } else if (firstTime) {
      shownFor.current = key;
      if (mine.length && !mine.some((t) => t.id === state.active)) showTab(mine[0].id);
      else if (!mine.length && manual && taskId && openedFor.current !== taskId) openUrl(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, taskId, manual]);

  // Re-fit when the picture area changes size: the window, the phone rotating or a banner opening.
  useEffect(() => {
    if (!fit || !stage.current) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    // Only a real change of the area lays the page out again (not a pixel of rounding or a scrollbar).
    let last = { w: 0, h: 0 };
    const ro = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e.contentRect;
      if (Math.abs(w - last.w) < 4 && Math.abs(h - last.h) < 4) return;
      last = { w, h };
      if (t) clearTimeout(t);
      t = setTimeout(() => sendFit(true), 150);
    });
    ro.observe(stage.current);
    return () => {
      if (t) clearTimeout(t);
      ro.disconnect();
    };
  }, [fit, sendFit]);

  // Keys typed while the picture has focus go to the remote page; Escape outside the picture closes the view.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (parkedRef.current) return; // hidden (preloaded): the app's keys are the app's
      const t = e.target as HTMLElement | null;
      const inStage = !!t && (t === stage.current || t === kbd.current);
      // Full screen: the app ignores its own shortcuts while the browser is open. Docked: the app keeps its keys,
      // and Escape closes the pane only when the focus is in it.
      if (e.key === 'Escape' && stepViewRef.current) {
        e.preventDefault();
        setStepView(null);
        return;
      }
      if (e.key === 'Escape' && dlOpenRef.current) {
        e.preventDefault();
        setDlOpen(false);
        return;
      }
      if (t?.closest?.('.bp-pickbox, .bp-overlay')) return; // the note box and the banners handle their own keys
      if (!inStage) {
        const typing = isTyping(e);
        if (e.key === 'V' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !typing && onDock && !docked) {
          e.preventDefault();
          onDock(!docked);
          return;
        }
        if (e.key === 'Escape' && t !== addr.current && (!docked || (!!t && !!pane.current?.contains(t)))) {
          e.preventDefault();
          onClose();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && ['a', 'z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        send({ t: 'shortcut', key: e.key.toLowerCase(), shift: e.shiftKey });
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
        // the paste event below sends the text
      } else if (SPECIAL.includes(e.key)) {
        e.preventDefault();
        send({ t: 'key', key: e.key, shift: e.shiftKey, alt: e.altKey });
      } else if (t === stage.current && e.key.length === 1 && !e.metaKey && (!e.ctrlKey || altGrText(e))) {
        e.preventDefault();
        send({ t: 'text', text: e.key });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [send, onClose, docked, onDock]);

  const down = useRef<{ x: number; y: number; cx: number; cy: number; touch: boolean; moved: boolean } | null>(null);
  const pos = (e: { clientX: number; clientY: number }) => toPage(e.clientX, e.clientY, surface()!.getBoundingClientRect(), page.current);
  const onDown = (e: React.PointerEvent) => {
    const el = surface();
    if (!el || e.button === 1) return;
    e.preventDefault();
    if (pickingRef.current) {
      // Picking: this click chooses the element; the page does not get it.
      const r = stage.current!.getBoundingClientRect();
      pickAt.current = { x: e.clientX - r.left, y: e.clientY - r.top };
      send({ t: 'pick', what: 'at', ...pos(e) });
      send({ t: 'pick', what: 'off' });
      setPicking(false);
      return;
    }
    ripple(e.clientX, e.clientY);
    el.setPointerCapture(e.pointerId);
    const p = pos(e);
    down.current = { ...p, cx: e.clientX, cy: e.clientY, touch: e.pointerType !== 'mouse', moved: false };
    if (!down.current.touch) {
      send({ t: 'mouse', type: 'mousePressed', ...p, button: e.button === 2 ? 'right' : 'left', clickCount: e.detail || 1 });
      stage.current?.focus({ preventScroll: true });
    }
  };
  /** Instant feedback: a ring where the click lands, before the server's picture shows the result. */
  const ripple = (cx: number, cy: number) => {
    const st = stage.current;
    if (!st) return;
    const r = st.getBoundingClientRect();
    const d = document.createElement('span');
    d.className = 'bp-ripple';
    d.style.left = `${cx - r.left}px`;
    d.style.top = `${cy - r.top}px`;
    st.appendChild(d);
    setTimeout(() => d.remove(), 550);
  };
  const lastHover = useRef(0);
  const onMove = (e: React.PointerEvent) => {
    if (pickingRef.current) {
      const now = Date.now();
      const p = pos(e);
      const r = stage.current!.getBoundingClientRect();
      hoverAt.current = { page: p, stage: { x: e.clientX - r.left, y: e.clientY - r.top } };
      if (now - lastHover.current > 60) {
        lastHover.current = now;
        send({ t: 'pick', what: 'hover', ...p });
      }
      return;
    }
    const d = down.current;
    if (!d) return send({ t: 'mouse', type: 'mouseMoved', ...pos(e) });
    if (d.touch) {
      // One finger drags = scroll on the phone.
      const dx = d.cx - e.clientX;
      const dy = d.cy - e.clientY;
      if (d.moved || Math.abs(dx) + Math.abs(dy) > 8) {
        d.moved = true;
        if (zoomRef.current > 1.01 && viewport.current) {
          viewport.current.scrollLeft += dx;
          viewport.current.scrollTop += dy;
        } else {
          const r = surface()!.getBoundingClientRect();
          send({ t: 'wheel', x: d.x, y: d.y, dx: (dx * page.current.w) / r.width, dy: (dy * page.current.h) / r.height });
        }
        d.cx = e.clientX;
        d.cy = e.clientY;
      }
    } else send({ t: 'mouse', type: 'mouseMoved', ...pos(e) });
  };
  const onUp = (e: React.PointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!d) return;
    if (d.touch) {
      if (!d.moved) {
        send({ t: 'mouse', type: 'mousePressed', x: d.x, y: d.y });
        send({ t: 'mouse', type: 'mouseReleased', x: d.x, y: d.y });
      }
    } else send({ t: 'mouse', type: 'mouseReleased', ...pos(e), button: e.button === 2 ? 'right' : 'left', clickCount: e.detail || 1 });
  };

  // The screenshot button (⇧⌘S): drag over an area of the page (a click: the whole view); its picture goes into the
  // reply box (attachShot), the server takes it sharp from Chrome.
  const takeShot = () => {
    if (shooting || !state?.active) return;
    if (pickingRef.current) togglePickRef.current(false);
    setMarking((v) => !v);
  };
  const shootArea = (r: Rect) => {
    setMarking(false);
    const a = pos({ clientX: r.x, clientY: r.y });
    const b = pos({ clientX: r.x + r.width, clientY: r.y + r.height });
    setShooting(true);
    send({ t: 'shot', x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y });
    setTimeout(() => setShooting(false), 10_000);
  };
  const takeShotRef = useRef(takeShot);
  takeShotRef.current = takeShot;
  const togglePick = (on = !pickingRef.current) => {
    setPicking(on);
    setPicked(null);
    if (!on) send({ t: 'pick', what: 'off' });
    stage.current?.focus({ preventScroll: true });
  };
  /**
   * The notes as one message to the task's agent; each element's picture as an attached file.
   * Instant: the notes clear at once; uploads and the reply run in the background, a failure brings them back.
   */
  const sendNotes = async (list: PickNote[]) => {
    if (!taskId || !list.length) return;
    setNotes([]);
    setError(null);
    try {
      const files: string[] = [];
      for (const [i, n] of list.entries()) {
        if (!n.shot) continue;
        const bin = Uint8Array.from(atob(n.shot), (c) => c.charCodeAt(0));
        const up = await api.upload(new File([bin], `element-${i + 1}.png`, { type: 'image/png' }));
        files.push(up.path);
      }
      await api.reply(taskId, notesMessage(list, files), 'continue');
      recordCant(t('Sent picked elements to the agent'), t('The agent already has them.'));
    } catch (e) {
      setError((e as Error).message);
      setNotes((cur) => [...list, ...cur]);
    }
  };
  const sendNotesRef = useRef(sendNotes);
  sendNotesRef.current = sendNotes;
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const togglePickRef = useRef(togglePick);
  togglePickRef.current = togglePick;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (parkedRef.current) return;
      const inPane = !!pane.current && pane.current.contains(e.target as Node);
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === '[' || e.key === ']') && (inPane || !docked)) {
        // Like Chrome: ⌘[ back, ⌘] forward, ⌘L the address bar.
        e.preventDefault();
        e.stopPropagation();
        send({ t: e.key === '[' ? 'back' : 'forward' });
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'w' && inPane && stateRef.current?.active) {
        // Like Chrome: ⌘W closes the tab (only with the focus in the browser, never the app window).
        e.preventDefault();
        e.stopPropagation();
        send({ t: 'closetab', id: stateRef.current.active });
      } else if (inPane && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 't') {
        // Like Chrome: ⌘T a new tab, ⌘⇧T the last closed tab again (only with the focus in the browser).
        e.preventDefault();
        e.stopPropagation();
        const task = taskRef.current;
        if (!e.shiftKey) send({ t: 'newtab', task });
        else {
          const url = closedTabs.current.shift();
          if (url) send({ t: 'newtab', url, task });
        }
      } else if (inPane && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        // Like Chrome: ⌘1–⌘8 that tab, ⌘9 the last one.
        const list = shownTabs.current;
        const tab = e.key === '9' ? list[list.length - 1] : list[Number(e.key) - 1];
        if (!tab) return;
        e.preventDefault();
        e.stopPropagation();
        send({ t: 'tab', id: tab.id });
      } else if (inPane && e.ctrlKey && e.key === 'Tab') {
        // Like Chrome: ⌃Tab the next tab, ⌃⇧Tab the one before.
        const list = shownTabs.current;
        if (list.length < 2) return;
        e.preventDefault();
        e.stopPropagation();
        const at = list.findIndex((x) => x.id === stateRef.current?.active);
        send({ t: 'tab', id: list[(at + (e.shiftKey ? -1 : 1) + list.length) % list.length].id });
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'l' && (inPane || !docked)) {
        e.preventDefault();
        e.stopPropagation();
        addr.current?.focus();
        addr.current?.select();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && ['y', 'j'].includes(e.key.toLowerCase()) && (inPane || !docked)) {
        // ⌘⇧Y the agent's steps, ⌘⇧J the downloaded files (Chrome's keys for history and downloads).
        e.preventDefault();
        e.stopPropagation();
        if (e.key.toLowerCase() === 'y') toggleStepsRef.current();
        else toggleFilesRef.current();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === 'KeyS' && (inPane || !docked)) {
        e.preventDefault();
        e.stopPropagation();
        takeShotRef.current();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'c' && (inPane || !docked)) {
        e.preventDefault();
        e.stopPropagation();
        togglePickRef.current();
      } else if (e.key === 'Enter' && pickingRef.current && hoverAt.current) {
        // Keyboard: ↵ picks the outlined element.
        e.preventDefault();
        e.stopPropagation();
        const h = hoverAt.current;
        pickAt.current = h.stage;
        send({ t: 'pick', what: 'at', ...h.page });
        send({ t: 'pick', what: 'off' });
        setPicking(false);
      } else if (e.key === 'Escape' && pickingRef.current) {
        e.preventDefault();
        e.stopPropagation();
        togglePickRef.current(false);
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && inPane && notesRef.current.length && !(e.target as HTMLElement).closest('.bp-pickbox')) {
        e.preventDefault();
        void sendNotesRef.current(notesRef.current);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [docked]);

  // Only the open task's tabs (all tabs when no task is open); the active tab always shows.
  const tabs = (state?.tabs ?? []).filter((t) => !taskId || t.task === taskId || t.id === state?.active);
  shownTabs.current = tabs;
  const myDownloads = downloads.filter((d) => !taskId || !d.task || d.task === taskId).reverse();
  const dlNew = myDownloads.filter((d) => !dlSeen.has(d.id)).length;
  const sendDownload = async (d: Download) => {
    if (!taskId || !d.path) return;
    setDlSent((cur) => new Set(cur).add(d.id));
    await api.reply(taskId, `The server browser downloaded a file: ${d.path} (${d.name}, ${bytes(d.received)}).`, 'continue').then(
      () => void recordCant(t('Sent {name} to the agent', { name: d.name }), t('The agent already has it.')),
      (e: Error) => setError(e.message),
    );
  };
  const pagePins = pins.filter((p) => p.task === taskId && state?.url && p.url.split('#')[0] === state.url.split('#')[0]).sort((a, b) => a.n - b.n);
  const toggleSteps = () => {
    setStepsOpen((o) => !o);
    setStepView(null);
  };
  const toggleFiles = () => {
    setDlOpen((o) => !o);
    setDlSeen(new Set(downloads.map((d) => d.id)));
  };
  const toggleStepsRef = useRef(toggleSteps);
  toggleStepsRef.current = toggleSteps;
  const toggleFilesRef = useRef(toggleFiles);
  toggleFilesRef.current = toggleFiles;
  const mySteps = steps.filter((st) => !taskId || st.task === taskId).slice(-20);
  return (
    <aside
      ref={pane}
      className={docked ? 'preview browser-dock' : 'browser-pane'}
      hidden={parked}
      role={parked ? undefined : docked ? 'complementary' : 'dialog'}
      aria-label={tr('Server browser')}
    >
      <div className="bp-bar">
        <IconButton onClick={() => send({ t: 'back' })} tip={tr('Back · ⌘[')} label={tr('Back')}>
          <I.back />
        </IconButton>
        <IconButton className="hide-narrow bp-fwd" onClick={() => send({ t: 'forward' })} tip={tr('Forward · ⌘]')} label={tr('Forward')}>
          <I.forward />
        </IconButton>
        <IconButton onClick={() => send({ t: 'reload' })} tip={tr('Reload')} label={tr('Reload')}>
          ↻
        </IconButton>
        <Omnibox
          inputRef={addr}
          className="bp-address"
          value={address}
          tabs={tabs}
          history={historyFor}
          searchLabel={(q) => tr('Search DuckDuckGo for “{q}”', { q })}
          onGo={(text, row) => send(row?.tab ? { t: 'tab', id: row.tab } : { t: 'nav', url: text, task: taskId })}
          onForget={(url) => send({ t: 'forget', url })}
          onDone={() => stage.current?.focus({ preventScroll: true })}
        />
        {/* Only on touch screens: a computer has its own keyboard. */}
        {!docked && coarse && (
          <Button size="sm" onClick={() => kbd.current?.focus()} tip={tr('Open the keyboard (phone)')}>
            {tr('Keys')}
          </Button>
        )}
        {/* The tools: on a narrow dock they give way before Full screen and Close (styles.css, #1822). */}
        <div className="bp-tools">
        {myDownloads.length > 0 && (
          <Button
            variant={dlOpen ? 'primary' : 'outline'} size="sm" className="bp-dl-chip"
            onClick={toggleFiles}
            tip={tr('Files the pages downloaded: save them here or send them to the agent · ⌘⇧J')}
          >
            <span aria-hidden="true">↓</span> {myDownloads[0].state === 'progress' ? `${pct(myDownloads[0])}` : tr('Files')}
            {dlNew > 0 && <Count className="bp-count">{dlNew}</Count>}
          </Button>
        )}
        {mySteps.length > 0 && (
          <Button
            variant={stepsOpen ? 'primary' : 'outline'} size="sm"
            onClick={toggleSteps}
            tip={tr("The agent's last steps, with a picture of the page after each · ⌘⇧Y")}
          >
            {tr('Steps')} <Count className="bp-count">{mySteps.length}</Count>
          </Button>
        )}
        <IconButton
          on={picking}
          className={picking ? 'on' : undefined}
          onClick={() => togglePick()}
          tip={picking ? tr('Stop picking · esc') : tr('Pick an element and tell the agent what to change · ⌘⇧C')}
          label={picking ? tr('Stop picking') : tr('Pick an element')}
        >
          <I.pick />
        </IconButton>
        <IconButton
          on={marking}
          className={marking ? 'on' : undefined}
          disabled={shooting || !state?.active}
          onClick={takeShot}
          tip={marking ? tr('Cancel the screenshot · esc') : tr('Screenshot of an area, into the chat · ⇧⌘S')}
          label={tr('Screenshot')}
        >
          <I.camera />
        </IconButton>
        <IconButton
          disabled={zoom <= 1.01}
          onClick={() => applyZoom(zoom / 1.5)}
          tip={tr('Zoom out')}
          label={tr('Zoom out')}
        >
          −
        </IconButton>
        <IconButton
          disabled={zoom >= MAX_ZOOM - 0.01}
          onClick={() => applyZoom(zoom * 1.5)}
          tip={tr('Zoom in')}
          label={tr('Zoom in')}
        >
          +
        </IconButton>
        <Button
          variant={fit ? 'primary' : 'outline'} size="sm" className="bp-opt"
          onClick={() => {
            setFit(!fit);
            sendFit(!fit, true);
          }}
          tip={tr(coarse ? (fit ? 'Request the desktop website' : 'Request the mobile website') : docked ? 'Lay the page out for this pane (agents see the same size while it is on)' : 'Lay the page out for this screen')}
        >
          {tr(coarse ? (fit ? 'Desktop site' : 'Mobile site') : 'Fit')}
        </Button>
        </div>
        {onDock && !docked && (
          <IconButton onClick={() => onDock(!docked)} tip={tr(docked ? 'Full screen · ⇧V' : 'Dock right of the chat · ⇧V')} label={tr(docked ? 'Full screen' : 'Dock')}>
            {docked ? <I.expand /> : <I.dock />}
          </IconButton>
        )}
        {docked ? (
          <IconButton onClick={onClose} tip={tr('Close the browser · ⇧B')} label={tr('Close')}>
            <I.close />
          </IconButton>
        ) : (
          <Button variant="primary" size="sm" onClick={onClose} tip={tr('Close the browser · esc')}>
            {tr('Done')}
          </Button>
        )}
      </div>
      {/* Always there (also with one tab): its row coming and going would change the page's size. */}
      {(
        <div className="bp-tabs">
          {tabs.map((t) => (
            <span key={t.id} className={`bp-tab ${t.id === state?.active ? 'on' : ''} ${t.task && t.task !== taskId ? 'other' : ''}`} title={t.task && t.task !== taskId ? tr('A tab of another chat') : undefined}>
              {t.signin && (
                <IconButton
                  size="sm"
                  className={`bp-lock ${t.signin}`}
                  label={tr(t.signin === 'filled' ? 'Login filled' : 'Sign-in page')}
                  tip={tr(t.signin === 'filled' ? 'Login filled: ready to sign in' : 'Sign-in page, login not filled yet')}
                  onClick={() => {
                    if (t.id !== state?.active) showTab(t.id);
                  }}
                >
                  <LockIcon open={t.signin === 'empty'} />
                </IconButton>
              )}
              {/* The tab's title is the tab itself (a whole-row click target): a plain button, named by its text. */}
              <button type="button" onClick={() => showTab(t.id)} onAuxClick={(e) => e.button === 1 && send({ t: 'closetab', id: t.id })} title={t.title || t.url}>
                {t.title || t.url || tr('New tab')}
              </button>
              <CloseX label={tr('Close tab')} tip={tr('Close tab · ⌘W')} className="bp-x" onClick={() => send({ t: 'closetab', id: t.id })} />
            </span>
          ))}
          <IconButton className="bp-tab" label={tr('New tab')} onClick={() => send({ t: 'newtab', task: taskId })}>
            +
          </IconButton>
        </div>
      )}
      <div
        className={`bp-stage ${picking ? 'picking' : ''}`}
        aria-busy={!framed}
        ref={stage}
        tabIndex={0}
        onPaste={(e) => {
          if ((e.target as HTMLElement).closest('.bp-overlay')) return; // a field in a banner
          const text = e.clipboardData.getData('text');
          if (text) {
            e.preventDefault();
            send({ t: 'text', text });
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {flashKey > 0 && <div key={flashKey} className="shot-flash" onAnimationEnd={() => setFlashKey(0)} />}
        {/* Over the page, never above it: a banner coming and going must not change the page's size (Fit lays it out again). */}
        <div className="bp-overlay top">
          {state?.fileChooser && (
            <div className="bp-banner">
              <span>{tr(state.fileChooser.multiple ? 'The page asks for files.' : 'The page asks for a file.')}</span>
              <Button size="sm" onClick={() => fileInput.current?.click()}>
                {tr('Choose…')}
              </Button>
              {/* A file input stays native (the browser's own file picker); the button above opens it. */}
              <input
                ref={fileInput}
                type="file"
                hidden
                multiple={state.fileChooser.multiple}
                accept={state.fileChooser.accept || undefined}
                onChange={(e) => {
                  const list = [...(e.currentTarget.files ?? [])];
                  e.currentTarget.value = '';
                  void sendFiles(send, list);
                }}
              />
              <Button size="sm" onClick={() => send({ t: 'files', ids: [] })}>
                {tr('Cancel')}
              </Button>
            </div>
          )}
          {(state?.agent || state?.paused) && !state?.manualPause && (
            // A slim line, not a banner: what the agent does now (its last browser tool), and Take over.
            <div className={`bp-activity ${state.paused ? 'paused' : ''}`}>
              <Dot tone={state.paused ? 'muted' : 'ok'} pulse={!state.paused} />
              <span className="bp-activity-text">
                {state.paused
                  ? tr('Agents are paused')
                  : `${tr(state.agentAction && state.agentAction.task !== taskId ? 'Agent of another chat' : 'Agent')}: ${toolLabel(state.agentAction?.tool)}`}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="bp-activity-btn"
                onClick={() => {
                  send({ t: 'pause', on: true, ...(taskId ? { task: taskId } : {}) });
                  stage.current?.focus({ preventScroll: true });
                }}
                tip={tr('Take over: the agents wait, the tab is yours until you hand it back')}
              >
                {tr('Take over')}
              </Button>
            </div>
          )}
        </div>
        <div ref={viewport} className={`bp-viewport${zoom > 1.01 ? ' zoomed' : ''}`}>
          <img
            ref={img}
            alt={tr('Server browser')}
            draggable={false}
            style={videoOn ? { display: 'none' } : undefined}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onWheel={(e) => {
              if (zoomRef.current <= 1.01) send({ t: 'wheel', ...pos(e), dx: e.deltaX, dy: e.deltaY });
            }}
          />
          <video
            ref={video}
            className="bp-video"
            muted
            playsInline
            autoPlay
            style={videoOn ? undefined : { opacity: 0, pointerEvents: 'none' }}
            onPlaying={() => {
              if (videoOnRef.current) return;
              setVideoOn(true);
              framedRef.current = true;
              setFramed(true);
              send({ t: 'rtc-playing', on: true });
            }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onWheel={(e) => {
              if (zoomRef.current <= 1.01) send({ t: 'wheel', ...pos(e), dx: e.deltaX, dy: e.deltaY });
            }}
          />
        </div>
        {zoom > 1.01 && (
          <Button
            size="sm"
            variant="primary"
            className="bp-zoom-reset"
            onClick={resetZoom}
            tip={tr('Show the whole page')}
          >
            {`${zoom.toFixed(1)}×`} {tr('Whole page')}
          </Button>
        )}
        <Textarea
          bare
          ref={kbd}
          className="bp-kbd"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label={tr('Keyboard')}
          onInput={(e) => {
            const v = (e.target as HTMLTextAreaElement).value;
            if (v) send({ t: 'text', text: v });
            (e.target as HTMLTextAreaElement).value = '';
          }}
        />
        {agentCur && (
          <div className="bp-agent" style={{ left: agentCur.sx, top: agentCur.sy }} aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24">
              <path d="M4 2l16 9-7 1.6L9.6 20z" fill="#7c3aed" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
            </svg>
            {agentCur.kind === 'press' && <span key={agentCur.n} className="bp-agent-ring" />}
            <span className="bp-agent-label">
              {(agentCur.task && taskTitle?.(agentCur.task)) || tr('Agent')}
              {agentCur.text ? <em> “{agentCur.text}”</em> : null}
            </span>
          </div>
        )}
        {/* No picture yet: a spinner while it connects; the reason when it cannot (the browser is off). */}
        {!framed &&
          (error ? (
            <div className="bp-off" role="status">
              {error}
            </div>
          ) : (
            <div className="bp-loading td-shimmer" role="status" aria-label={tr('Loading')} />
          ))}
        {picked && (
          <PickBox
            picked={picked}
            stage={stage.current}
            canSend={!!taskId}
            onCancel={() => setPicked(null)}
            onAdd={(note, now) => {
              if (picked.sent && taskId) {
                // Already in the reply box: the comment goes next to it there.
                if (note.trim()) window.dispatchEvent(new CustomEvent<PickNoteDetail>(PICK_NOTE_EVENT, { detail: { taskId, pick: picked.sent, note } }));
                if (note.trim()) send({ t: 'pin', task: taskId, url: picked.info.url, selector: picked.info.selector, rect: picked.info.rect, note });
                setPicked(null);
                stage.current?.focus({ preventScroll: true });
                return;
              }
              const all = [...notes, { ...picked, note }];
              setPicked(null);
              if (taskId) send({ t: 'pin', task: taskId, url: picked.info.url, selector: picked.info.selector, rect: picked.info.rect, note });
              if (now) void sendNotes(all);
              else setNotes(all);
              stage.current?.focus({ preventScroll: true });
            }}
          />
        )}
        {dlOpen && myDownloads.length > 0 && (
          <div className="bp-dl-menu" role="list" aria-label={tr('Downloads')}>
            {myDownloads.map((d) => (
              <div key={d.id} className="bp-dl" role="listitem">
                <span className="bp-dl-name" title={d.url}>
                  <strong>{d.name}</strong>
                  <span>{d.state === 'progress' ? `${tr('Downloading…')} ${pct(d)}` : d.state === 'canceled' ? tr('Canceled') : `${bytes(d.received)} · ${agoText(d.at, Date.now(), { seconds: true })}`}</span>
                </span>
                {d.state === 'done' && (
                  <>
                    <Button size="sm" onClick={() => send({ t: 'getdownload', id: d.id })} tip={tr('Save the file on this device')}>
                      {tr('Save')}
                    </Button>
                    <Button variant="primary" size="sm" disabled={!taskId || dlSent.has(d.id)} onClick={() => void sendDownload(d)} tip={tr(taskId ? 'Tell this chat’s agent where the file is' : 'Open a chat first')}>
                      {tr(dlSent.has(d.id) ? 'Sent' : 'Send to agent')}
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        {stepView && (
          <div className="bp-stepview" onClick={() => setStepView(null)}>
            <figure onClick={(e) => e.stopPropagation()}>
              {stepView.thumb ? <img src={`data:image/jpeg;base64,${stepView.thumb}`} alt="" /> : <div className="bp-step-none">{tr('No picture')}</div>}
              <figcaption>
                <span>
                  <strong>{(taskId !== stepView.task && taskTitle?.(stepView.task)) || tr('Agent')}</strong>: {toolLabel(stepView.tool)} · {agoText(stepView.at, Date.now(), { seconds: true })}
                  <br />
                  <code>{stepView.url}</code>
                </span>
                {(state?.tabs ?? []).some((t) => t.id === stepView.target) && stepView.target !== state?.active && (
                  <Button
                    size="sm"
                    onClick={() => {
                      showTab(stepView.target);
                      setStepView(null);
                    }}
                  >
                    {tr('Show this tab')}
                  </Button>
                )}
                <Button variant="primary" size="sm" onClick={() => setStepView(null)} tip={tr('Back to the live page · esc')}>
                  {tr('Live page')}
                </Button>
              </figcaption>
            </figure>
          </div>
        )}
        <div className="bp-overlay bottom">
          {stepsOpen && mySteps.length > 0 && (
            <div className="bp-steps" role="list" aria-label={tr('Agent steps')}>
              {[...mySteps].reverse().map((st) => (
                <button key={st.id} type="button" role="listitem" className={`bp-step ${stepView?.id === st.id ? 'on' : ''}`} onClick={() => setStepView(stepView?.id === st.id ? null : st)} title={st.url}>
                  {st.thumb ? <img src={`data:image/jpeg;base64,${st.thumb}`} alt="" /> : <span className="bp-step-none" />}
                  <span className="bp-step-label">{toolLabel(st.tool)}</span>
                  <span className="bp-step-time">{agoText(st.at, Date.now(), { seconds: true })}</span>
                </button>
              ))}
            </div>
          )}
          {state?.manualPause && (
            <div className="bp-takeover">
              <Dot tone="info" />
              <strong>{tr('You have the browser.')}</strong>
              <span className="bp-takeover-sub">{tr('Agents wait.')}</span>
              <Input
                value={handNote}
                aria-label={tr('Note for the agent')}
                placeholder={tr('Note for the agent (optional): e.g. I signed in')}
                onChange={(e) => setHandNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handBack();
                  }
                }}
              />
              <Button variant="primary" size="sm" onClick={handBack} tip={tr("The agents go on; your note goes to the agent's chat")}>
                {tr('Hand back')}
              </Button>
            </div>
          )}
          {pagePins.length > 0 && !picking && !picked && (
            <div className="bp-pinbar">
              <span className="bp-pinbar-head">
                {tr(pagePins.length === 1 ? '{n} pin on this page' : '{n} pins on this page', { n: pagePins.length })}
              </span>
              <span className="bp-pinlist">
                {pagePins.map((p) => (
                  <span key={p.id} className="bp-pin" title={p.note || tr('(no note)')}>
                    <Count size="step" className="bp-pin-number">{p.n}</Count>
                    <span className="bp-pin-note">{p.note || tr('(no note)')}</span>
                    <IconButton size="sm" label={tr('Pin {n} is fixed', { n: p.n })} tip={tr('Fixed: remove this pin')} onClick={() => send({ t: 'unpin', id: p.id })}>
                      <I.check />
                    </IconButton>
                  </span>
                ))}
              </span>
              <Button size="sm" onClick={() => send({ t: 'unpin', task: taskId, url: state?.url })} tip={tr('Remove all pins of this page')}>
                {tr('All fixed')}
              </Button>
            </div>
          )}
          {picking && <div className="bp-pickhint">{tr('Click an element (or ↵ for the outlined one) · esc cancels')}</div>}
          {notes.length > 0 && !picked && (
            <div className="bp-notes">
              <span>
                {tr(notes.length === 1 ? '{n} note for the agent' : '{n} notes for the agent', { n: notes.length })}
              </span>
              <Button size="sm" onClick={() => setNotes([])}>
                {tr('Clear')}
              </Button>
              <Button variant="primary" size="sm" onClick={() => void sendNotes(notes)} disabled={!taskId} tip={tr(taskId ? 'Send them to this chat’s agent · ⌘↵' : 'Open a chat first')}>
                {tr('Send to agent')}
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="bp-status">
        {error && framed ? <Notice tone="danger" inline as="span">{error}</Notice> : <span>{error ? tr('Not connected') : state && !state.running ? tr('The server browser is not running.') : state?.title || tr(status)}</span>}
        <span className="hint">{tr(docked ? 'Click into the page to type.' : 'Click into the page first. Sign-ins stay in the server’s profile; never in Taskdesk.')}</span>
      </div>
      {marking && <AreaSelect target={stage.current} onDone={shootArea} onCancel={() => setMarking(false)} />}
    </aside>
  );
}

/** An agent's browser tool as a short phrase for the activity line. */
export function toolLabel(tool: string | undefined): string {
  const name = (tool ?? '').replace(/^mcp__\w+__/, '');
  const words: Record<string, string> = {
    navigate_page: 'opening a page', new_page: 'opening a tab', click: 'clicking', fill: 'typing', fill_form: 'filling a form', type_text: 'typing',
    press_key: 'pressing a key', hover: 'pointing', take_snapshot: 'reading the page', take_screenshot: 'looking at the page', wait_for: 'waiting for the page',
    evaluate_script: 'running a script', select_page: 'switching tabs', close_page: 'closing a tab', upload_file: 'uploading a file', drag: 'dragging',
    list_pages: 'looking at the tabs', handle_dialog: 'answering a dialog', emulate: 'changing the view', resize_page: 'resizing the page',
  };
  return words[name] ? t(words[name]) : name ? name.replace(/_/g, ' ') : t('using this browser');
}

/** The tab's sign-in lock: open while the login is empty, closed once filled. */
function LockIcon({ open }: { open: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7.5" rx="1.6" fill="currentColor" />
      <path d={open ? 'M5.5 7V4.8a2.5 2.5 0 0 1 4.9-.6' : 'M5.5 7V4.8a2.5 2.5 0 0 1 5 0V7'} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}
type Pin = { id: number; task: string; url: string; selector: string; note: string; n: number };
type Download = { id: string; name: string; url: string; task?: string; at: number; state: 'progress' | 'done' | 'canceled'; received: number; total: number; path?: string };
const pct = (d: Download) => (d.total > 0 ? `${Math.round((d.received / d.total) * 100)} %` : bytes(d.received));
function bytes(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
/** A file from the server browser, saved on this device. */
function saveFile(name: string, data: string) {
  const bin = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bin]));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
type Step = { id: number; task: string; tool: string; at: number; url: string; target: string; thumb?: string };
type AgentCursor = { kind: string; x?: number; y?: number; text?: string; task?: string | null };

type PickInfo = { url: string; title: string; name: string; selector: string; text: string; html: string; rect: { x: number; y: number; w: number; h: number }; viewport: { w: number; h: number } };
type Picked = { info: PickInfo; shot: string | null; at: { x: number; y: number }; sent?: PagePick };

/** A server browser pick as the reply box's element (picker.ts's shape), for its "Elements picked" block. */
export function pagePick(info: PickInfo): PagePick {
  const m = /^([a-z0-9-]+)(?:#([^.\s]+))?((?:\.[^.\s]+)*)/i.exec(info.name) ?? [];
  const rect = { x: info.rect.x, y: info.rect.y, width: info.rect.w, height: info.rect.h };
  return {
    url: info.url,
    title: info.title,
    tag: (m[1] ?? 'element').toLowerCase(),
    ...(m[2] ? { id: m[2] } : {}),
    classes: (m[3] ?? '').split('.').filter(Boolean),
    selector: info.selector,
    path: info.selector,
    text: info.text,
    html: info.html,
    rect,
    visible: null,
    viewport: { width: info.viewport.w, height: info.viewport.h },
    dpr: 1,
    styles: {},
  };
}
type PickNote = Picked & { note: string };

/** The message for the agent: per element where it is, what it shows, and what the person wants changed. */
export function notesMessage(list: { info: PickInfo; note: string }[], files: string[]): string {
  const urls = [...new Set(list.map((n) => n.info.url))];
  const head = urls.length === 1 ? `Feedback on ${urls[0]} (picked in the server browser):` : 'Feedback on these pages (picked in the server browser):';
  const items = list.map((n, i) => {
    const r = n.info.rect;
    return [
      `${i + 1}. ${n.note.trim() || '(no note)'}`,
      urls.length > 1 ? `   Page: ${n.info.url}` : '',
      `   Element: \`${n.info.selector}\` (${n.info.name}, ${Math.round(r.w)}×${Math.round(r.h)} at ${Math.round(r.x)},${Math.round(r.y)} in a ${n.info.viewport.w}×${n.info.viewport.h} view)`,
      n.info.text ? `   Text: "${n.info.text.slice(0, 200)}"` : '',
      `   HTML: \`${n.info.html.replace(/\s+/g, ' ').slice(0, 400)}\``,
    ]
      .filter(Boolean)
      .join('\n');
  });
  const body = `${head}\n\n${items.join('\n\n')}`;
  return files.length ? `${body}\n\nAttached files (open them with the Read tool):\n${files.map((f) => `- ${f}`).join('\n')}` : body;
}

/** After a pick: the element and a field for what should change. ↵ adds the note, ⌘↵ sends all notes now. */
function PickBox({ picked, stage, canSend, onCancel, onAdd }: { picked: Picked; stage: HTMLElement | null; canSend: boolean; onCancel: () => void; onAdd: (note: string, now: boolean) => void }) {
  const tr = useT();
  const [note, setNote] = useState('');
  const W = 320;
  const sw = stage?.clientWidth ?? 600;
  const sh = stage?.clientHeight ?? 600;
  const left = Math.max(8, Math.min(picked.at.x - W / 2, sw - W - 8));
  const below = picked.at.y + 16;
  const top = below + 230 < sh ? below : Math.max(8, picked.at.y - 246);
  return (
    <div className="bp-pickbox" style={{ left, top, width: W }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="bp-pickhead">
        {picked.shot && <img src={`data:image/png;base64,${picked.shot}`} alt="" />}
        <div>
          <code>{picked.info.name}</code>
          {picked.info.text && <span>{picked.info.text.slice(0, 80)}</span>}
        </div>
      </div>
      <Textarea
        autoFocus
        rows={3}
        aria-label={tr('What should change here?')}
        value={note}
        placeholder={picked.sent ? tr('In the chat. What should change here? (optional)') : tr('What should change here?')}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            onAdd(note, !picked.sent && (e.metaKey || e.ctrlKey) && canSend);
          }
        }}
      />
      {picked.sent ? (
        <div className="bp-pickrow">
          <Button size="sm" onClick={onCancel} tip={tr('Close; the element stays in the chat · esc')}>
            {tr('Close')}
          </Button>
          <span className="spacer" />
          <Button variant="primary" size="sm" disabled={!note.trim()} onClick={() => onAdd(note, false)} tip={tr('Add the comment · ↵')}>
            {tr('Add the comment')}
          </Button>
        </div>
      ) : (
      <div className="bp-pickrow">
        <Button size="sm" onClick={onCancel}>
          {tr('Cancel')}
        </Button>
        <span className="spacer" />
        <Button size="sm" onClick={() => onAdd(note, false)} tip={tr('Add it; pick more, then send them together · ↵')}>
          {tr('Add')}
        </Button>
        <Button variant="primary" size="sm" disabled={!canSend} onClick={() => onAdd(note, true)} tip={tr(canSend ? 'Send to this chat’s agent now · ⌘↵' : 'Open a chat first')}>
          {tr('Send')}
        </Button>
      </div>
      )}
    </div>
  );
}

/** Mac: the Taskdesk Chrome profile, "Send login to server" and sharing it with the server's agents. */
export function MacBrowserDialog({ onClose, onDone }: { onClose: () => void; onDone: (m: string) => void }) {
  const tr = useT();
  const [st, setSt] = useState<MacBrowserStatus | null>(null);
  const [sites, setSites] = useState<SiteInfo[]>([]);
  const [site, setSite] = useState('');
  const [names, setNames] = useState<{ name: string; domain: string }[] | null>(null);
  const [server, setServer] = useState('');
  const [ssh, setSsh] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const s = await api.macBrowser();
    setSt(s);
    setServer((v) => v || s.server);
    setSsh((v) => v || s.ssh);
    if (s.running) setSites((await api.macBrowserSites()).sites);
  }, []);
  useEffect(() => {
    void load().catch((e) => setError((e as Error).message));
    box.current?.focus();
  }, [load]);
  useEffect(() => {
    setNames(null);
    if (!site) return;
    const t = setTimeout(() => void api.macBrowserPreview(site).then((p) => setNames(p.cookies)).catch(() => setNames(null)), 250);
    return () => clearTimeout(t);
  }, [site]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // Instant: settings and the share switch show at once; the call runs in the background, a failure reloads with the error.
  const quiet = (fn: () => Promise<MacBrowserStatus>) => {
    setError(null);
    fn().then(setSt, (e) => (setError((e as Error).message), void load().catch(() => {})));
  };
  const blocked = sites.find((s) => s.site === site)?.blocked ?? null;
  return (
      <Surface onClose={onClose}
        className="mac-browser"
        ref={box}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <h2>{tr('Agent browser')}</h2>
        <p className="hint">
          {tr('A Chrome profile of its own, never your personal one. Sign in there to sites the server browser cannot sign in to (passkeys, fingerprint), then send that one site’s login to the server.')}
        </p>
        <div className="fields">
          <div className="field">
            <Label htmlFor="mb-server">{tr('Server')}</Label>
            <Input id="mb-server" value={server} placeholder={st?.appServer ? tr('The server the desktop app shows') : 'https://myserver.example.com'} onChange={(e) => setServer(e.target.value)} onBlur={() => server !== st?.server && quiet(() => api.macBrowserSettings({ server }))} />
          </div>
        </div>
        <div className="row">
          <Button size="sm" disabled={busy || !st} onClick={() => void run(async () => (await api.macBrowserOpen(), await load()))}>
            {tr(st?.running ? 'Show the Taskdesk Chrome' : 'Open the Taskdesk Chrome')}
          </Button>
          {st ? <span className="hint">{tr(st.running ? 'Running' : 'Not running')}</span> : <Skeleton className="set-skel-val" />}
        </div>
        {st?.running && (
          <>
            <div className="fields">
              <div className="field">
                <Label htmlFor="mb-site">{tr('Site to send')}</Label>
                <Input id="mb-site" list="td-sites" value={site} placeholder="stripe.com" onChange={(e) => setSite(e.target.value.trim())} />
                <datalist id="td-sites">
                  {sites.map((s) => (
                    <option key={s.site} value={s.site}>{tr('{n} cookies', { n: s.cookies })}</option>
                  ))}
                </datalist>
              </div>
            </div>
            {blocked && <Notice tone="danger" inline>{blocked}</Notice>}
            {names && !blocked && (
              <div className="hint">
                {names.length ? `${tr('{n} cookies', { n: names.length })}: ${names.map((n) => n.name).slice(0, 12).join(', ')}${names.length > 12 ? ', …' : ''}` : tr('No cookies for this site in the Taskdesk Chrome.')} {tr('Values are never shown or logged.')}
              </div>
            )}
            <div className="row">
              <Button
                variant="primary" size="sm"
                disabled={busy || !site || !!blocked || !st.server}
                onClick={() =>
                  void run(async () => {
                    const r = await api.macBrowserSend(site);
                    onDone(tr(r.check?.signedOut ? 'Sent {n} cookies for {site} to the server, but the site still shows a sign-in page there.' : 'Sent {n} cookies for {site} to the server.', { n: r.cookies, site: r.site }));
                  })
                }
              >
                {tr('Send login to server')}{names?.length ? ` (${tr('{n} cookies', { n: names.length })})` : ''}
              </Button>
            </div>
          </>
        )}
        <h2>{tr('Share with the server’s agents')}</h2>
        <p className="hint">{tr('Off by default. While on, agents on the server can use this Taskdesk Chrome on your computer (the computer must stay awake). It ends by itself after 2 hours.')}</p>
        <div className="fields">
          <div className="field">
            <Label htmlFor="mb-ssh">{tr('SSH to the server as')}</Label>
            {/* i18n-ignore */}
            <Input id="mb-ssh" value={ssh} placeholder="taskdesk@myserver" onChange={(e) => setSsh(e.target.value)} onBlur={() => ssh !== st?.ssh && quiet(() => api.macBrowserSettings({ ssh }))} />
          </div>
        </div>
        <div className="row">
          <Button
            variant={st?.share.on ? 'primary' : 'outline'} size="sm"
            disabled={!ssh}
            onClick={() => {
              const on = !st?.share.on;
              setSt((x) => (x ? { ...x, share: { ...x.share, on, error: null } } : x));
              quiet(() => api.macBrowserShare(on));
            }}
          >
            {tr(st?.share.on ? 'Stop sharing' : 'Share with the server')}
          </Button>
          <span className="hint">{st?.share.on && st.share.until ? tr('On until {time}', { time: new Date(st.share.until).toLocaleTimeString(uiLocale() ?? [], { hour: '2-digit', minute: '2-digit' }) }) : st?.share.error ?? tr('Off')}</span>
        </div>
        {error && <Notice tone="danger" inline>{error}</Notice>}
        <div className="dialog-bar">
          <span style={{ flex: 1 }} />
          <CloseButton onClose={onClose} />
        </div>
    </Surface>
  );
}
