// Dictation in the reply box and the new-task box: the mic records, the text comes into the box to edit (voicetext.ts),
// and Send while recording or transcribing sends the text once it is ready. Older voice messages show as a voice bubble
// ("Transcribing…", then the text). See web/voice.ts, web/voicetext.ts and server/voice.ts.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { api, type VoiceMeta } from "./api.ts";
import { watchDictationEdits } from "./dictlearn.ts";
import { I } from "./icons.tsx";
import { Button, IconButton, Dot } from "./ui/parts.tsx";
import { askSpeechAgain, clock, micErrorHere, Recorder, voiceBubble, type Recording } from "./voice.ts";
import { clearError, dictate, dropWorking, errorOf, insertAt, previewOf, retryFailed, showBox, watch as watchDictation, working } from "./voicetext.ts";
import * as recorder from "./recorder.ts";
import { getLang, translate, useT } from "./i18n.ts";
import { installLive, liveLocale, liveStatus, loadLiveLanguage, localRecognition, LivePreview } from "./livetext.ts";

/** Speech to text for this person: works (`ready`), not set up anywhere yet (`setup`: the mic leads to Settings › Voice),
 *  or voice input turned off (`off`: no mic). Apple Speech in the desktop app on a Mac counts as ready even when the
 *  service has no speech to text. */
type SpeechState = "ready" | "setup" | "off";
let speech: Promise<SpeechState> | null = null;
/** The last answer, so a box that opens again shows the mic at once (no pop-in). */
let speechOk = false;
let speechState: SpeechState = "off";
type DesktopApple = {
  appleSpeech?: () => Promise<{ on: boolean }>;
  appleSpeechLiveStart?: () => Promise<{ id: number } | null>;
  appleSpeechLiveChunk?: (id: number, pcm: ArrayBuffer) => void;
  appleSpeechLiveStop?: (id?: number) => Promise<boolean>;
  onAppleSpeechLive?: (cb: (d: { id: number; text: string }) => void) => () => void;
};
const desktopApple = () => (window as Window & { taskdeskApp?: DesktopApple }).taskdeskApp;
const appleOn = () => {
  const d = desktopApple();
  return d?.appleSpeech ? d.appleSpeech().then((x) => !!x?.on, () => false) : Promise.resolve(false);
};
async function askSpeech(): Promise<SpeechState> {
  const s = await api.speech();
  if (s.off) return "off";
  if (s.installed || (await appleOn())) return "ready";
  return "setup";
}
/** When the service was last asked (askSpeechAgain). */
let speechAt = 0;
/** Sent when the person turns voice input on or off. */
export const VOICE_SETTING = "taskdesk:voice-setting";
/** Whether voice messages can work here: a microphone in this browser and speech to text on the service.
 *  Asked once per page load, and again when it may have changed: the voice switch, a reconnect to the service (an
 *  install restarts it) and the window coming back (focus, visible again; askSpeechAgain), so the mic shows up after
 *  dictation was set up without a reload. */
function useVoiceAvailable(): SpeechState {
  const [state, setState] = useState<SpeechState>(() => (Recorder.supported() ? speechState : "off"));
  useEffect(() => {
    if (!Recorder.supported()) return;
    let live = true;
    const check = () => {
      if (!speech) {
        speechAt = Date.now();
        speech = askSpeech().then(
          (v) => {
            speechState = v;
            speechOk = v === "ready";
            return v;
          },
          () => speechState,
        );
      }
      void speech.then((v) => live && setState(v));
    };
    const again = () => {
      // Several boxes hear the same event: one request for all of them.
      if (Date.now() - speechAt > 1000) speech = null;
      check();
    };
    // The window came back: ask again unless it was asked a moment ago (several boxes share one answer).
    const back = () => {
      if (document.visibilityState === "hidden" || !askSpeechAgain(speechAt, Date.now(), speechOk)) return;
      again();
    };
    check();
    window.addEventListener(VOICE_SETTING, again);
    window.addEventListener("taskdesk:connected", again);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      window.removeEventListener(VOICE_SETTING, again);
      window.removeEventListener("taskdesk:connected", again);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);
  return state;
}

export type Voice = {
  /** The box this view is for (recorder.ts). */
  box: string;
  available: boolean;
  /** Speech to text is not set up yet: the mic leads to Settings › Voice. */
  setup: boolean;
  recording: boolean;
  /** Another box records (one microphone): this box's mic waits. */
  elsewhere: boolean;
  started: number;
  levels: number[];
  /** Live text while recording (grey preview in the box): Apple Speech in the desktop app on a Mac, else the browser's
   *  own recognition when it runs on this computer (web/livetext.ts). */
  live: string;
  error: string | null;
  start: () => Promise<void>;
  /** Stops and gives the recording; null when nothing was said (nothing to send). The person's own action only. */
  stop: () => Promise<Recording | null>;
  /** Deletes the recording: the person's own action only (×, esc). */
  cancel: () => void;
  toggle: () => void;
};

// The app's one recorder (recorder.ts) records with the page's microphone, and with Apple Speech's live text in the
// desktop app on a Mac.
let wired = false;
function wireRecorder() {
  if (wired) return;
  wired = true;
  const d = desktopApple();
  const live = d?.appleSpeechLiveStart && d.appleSpeechLiveChunk && d.appleSpeechLiveStop ? d : null;
  recorder.setup(
    (onLevel, onPcm) => new Recorder(onLevel, onPcm),
    () =>
      live && {
        start: () => live.appleSpeechLiveStart!(),
        chunk: (id, pcm) => live.appleSpeechLiveChunk!(id, pcm),
        stop: (id) => live.appleSpeechLiveStop!(id),
      },
    (track, onText) => {
      const C = localRecognition();
      if (!C) return;
      const lang = liveLocale(loadLiveLanguage(), navigator.language || "en");
      const preview = new LivePreview(C, lang, onText);
      let active = true;
      void liveStatus(lang, C).then((status) => {
        if (!active) return;
        if (status === "downloadable") void installLive(lang, C);
        if (status === "available") preview.start(track);
      }).catch(() => {});
      return () => {
        active = false;
        preview.stop();
      };
    },
  );
  d?.onAppleSpeechLive?.(({ id, text }) => recorder.setLive(id, text));
}

const NO_LEVELS: number[] = [];

/** A box's view on the app's recorder (recorder.ts). `box` names the box (a task's id, "new", …); `onToggleStop`: what
 *  stopping a recording does while the box is shown (puts the text at the cursor, or sends it). The recording never ends
 *  with the box: a card, a closed or remounted box, another task or page leave it running, and a recording stopped while
 *  the box is gone goes to `fallback` (default: the text goes into the box's saved draft, voicetext.ts). */
export function useVoice(box: string, onToggleStop: (r: Recording | null) => void, opts?: { label?: string; fallback?: (r: Recording | null) => void }): Voice {
  wireRecorder();
  const speechNow = useVoiceAvailable();
  const available = speechNow === "ready";
  const rec = useSyncExternalStore(recorder.subscribe, () => {
    const r = recorder.getSnapshot().rec;
    return r?.box === box ? r : null;
  });
  const elsewhere = useSyncExternalStore(recorder.subscribe, () => recorder.busyElsewhere(box));
  const error = useSyncExternalStore(recorder.subscribe, () => recorder.errorOf(box));
  const stopRef = useRef(onToggleStop);
  stopRef.current = onToggleStop;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  useEffect(() => recorder.attach(box, (r) => stopRef.current(r)), [box]);
  const start = useCallback(
    () =>
      recorder.start(box, {
        label: optsRef.current?.label,
        fallback: optsRef.current?.fallback ?? ((r) => r && dictate(box, r)),
        micError: (e) => micErrorHere(e, (s) => translate(getLang(), s)),
      }),
    [box],
  );
  const stop = useCallback(() => recorder.stop(box), [box]);
  const cancel = useCallback(() => recorder.cancel(box), [box]);
  const toggle = useCallback(() => {
    if (recorder.recordingIn(box)) void recorder.finish(box);
    else void start();
  }, [box, start]);
  // No cleanup that stops it: a recording outlives its box (recorder.ts).
  return { box, available, setup: speechNow === "setup", recording: !!rec, elsewhere, started: rec?.started ?? 0, levels: rec?.levels ?? NO_LEVELS, live: rec?.live ?? "", error, start, stop, cancel, toggle };
}

export { isVoiceRetryKey, isVoiceCancelKey } from "./voice.ts";
/** ⌘K "Transcribe the voice message again". */
export const VOICE_RETRY = "taskdesk:voice-retry";
/** ⌘K "Cancel the transcription". */
export const VOICE_CANCEL = "taskdesk:voice-cancel";

/** The mic in the box's bar: starts dictation into the box. `onStart`: what must happen first, e.g. the closed reply box
 *  opens (and takes the focus) so one click on its mic dictates, no click into the field first (#24). */
export function VoiceMic({ voice, onStart }: { voice: Voice; onStart?: () => void }) {
  const tr = useT();
  if (voice.setup && !voice.recording)
    return (
      <IconButton
        size="sm"
        className="voice-mic voice-setup"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => (location.hash = "#/settings/voice")}
        tip={tr("Speech to text is not set up: Apple Speech on your Mac or iPhone, a cloud key (Gemini is free to start) or a model that fits this computer · Settings › Voice")}
        label={tr("Set up speech to text")}
      >
        <I.mic />
      </IconButton>
    );
  // One microphone: while another box records, it stops in that box (or in the recording pill).
  if (!voice.available || voice.recording || voice.elsewhere) return null;
  return (
    <IconButton
      size="sm"
      className="voice-mic"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onStart?.();
        void voice.start();
      }}
      tip={voice.error ?? tr("Dictate: talk, the text comes into the box to edit")}
      label={tr("Dictate")}
    >
      <I.mic />
    </IconButton>
  );
}

/** The mic's problem as a visible line under the box ("No microphone found …", #1180, #1343): every box with a
 *  `VoiceMic` shows it, not only the mic's tooltip. */
export function VoiceError({ voice }: { voice: Voice }) {
  if (!voice.error || voice.recording) return null;
  return <div className="voice-error" role="alert">{voice.error}</div>;
}

/** The pill in the box's bottom row while recording, in place of the send button: × deletes the recording, the time,
 *  the live waveform, and ✓ stops it: the speech is transcribed and cleaned up and comes into the box to edit. */
export function VoiceBar({ voice }: { voice: Voice }) {
  const tr = useT();
  const s = useSeconds(voice.started);
  // While a bar shows the recording, the recording pill does not.
  useEffect(() => recorder.show(voice.box), [voice.box]);
  return (
    <div className="voice-bar voice-pill" role="status" aria-label={tr("Dictating")}>
      <IconButton size="sm" className="voice-bin" onMouseDown={(e) => e.preventDefault()} onClick={voice.cancel} tip={tr("Delete the recording · esc")} label={tr("Delete the recording")}>
        <I.close />
      </IconButton>
      <Dot tone="bad" />
      <span className="voice-clock">{clock(s)}</span>
      <Bars levels={voice.levels} />
      <button type="button" className="send voice-done" onMouseDown={(e) => e.preventDefault()} onClick={voice.toggle} data-tip={tr("Done: the text comes into the box to edit · ↵")} aria-label={tr("Stop and put the text in the box")}>{/* design-lint: allow the composer's round send knob, as in Chat.tsx */}
        <I.check />
      </button>
    </div>
  );
}

/** Seconds since `started`, four times a second. */
function useSeconds(started: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, (now - started) / 1000);
}

/** The recording in progress while no box shows it (its reply box closed, another task, a page, Settings): at the
 *  top over everything, so it is never out of sight. The name opens its box again (`onOpen`), x deletes it, the check
 *  stops it and its text goes into its box. App renders it once. */
export function RecordingPill({ onOpen }: { onOpen: (box: string) => void }) {
  const tr = useT();
  const rec = useSyncExternalStore(recorder.subscribe, () => recorder.getSnapshot().rec);
  const pill = useSyncExternalStore(recorder.subscribe, recorder.needsPill);
  const s = useSeconds(rec?.started ?? 0);
  if (!rec || !pill) return null;
  return (
    <div className="recording-pill voice-pill" role="status" aria-label={tr("Recording")}>
      <IconButton size="sm" className="voice-bin" onMouseDown={(e) => e.preventDefault()} onClick={() => recorder.cancel(rec.box)} tip={tr("Delete the recording")} label={tr("Delete the recording")}>
        <I.close />
      </IconButton>
      <Dot tone="bad" />
      <span className="voice-clock">{clock(s)}</span>
      <Bars levels={rec.levels.slice(-24)} />
      <button type="button" className="recording-where" onClick={() => onOpen(rec.box)} data-tip={tr("Open where it records")}>{/* design-lint: allow a text link inside the pill */}
        {rec.label || tr("Recording")}
      </button>
      <button type="button" className="send voice-done" onMouseDown={(e) => e.preventDefault()} onClick={() => void recorder.finish(rec.box)} data-tip={tr("Done: the text comes into its box to edit")} aria-label={tr("Stop and put the text in the box")}>{/* design-lint: allow the composer's round send knob, as in Chat.tsx */}
        <I.check />
      </button>
    </div>
  );
}

/** The live waveform of a recording (the reply box's recording bar, Settings › Voice › Test). */
export function Bars({ levels }: { levels: number[] }) {
  const shown = levels.slice(-72);
  return (
    <span className="voice-wave" aria-hidden="true">
      {shown.map((l, i) => (
        <i key={levels.length - shown.length + i} style={{ height: `${Math.max(12, Math.min(100, l * 100))}%` }} />
      ))}
    </span>
  );
}

// One voice message plays at a time, like in WhatsApp.
let playing: HTMLAudioElement | null = null;

/** Plays a sent voice message from the service (`/media?voice=<id>`): play/pause, progress over the waveform. */
function usePlayer(id: string) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  useEffect(
    () => () => {
      audio.current?.pause();
      if (playing === audio.current) playing = null;
    },
    [],
  );
  const toggle = () => {
    let a = audio.current;
    if (!a) {
      a = new Audio(`/media?voice=${encodeURIComponent(id)}`);
      a.ontimeupdate = () => setAt(a!.currentTime);
      a.onplay = () => setOn(true);
      a.onpause = () => setOn(false);
      a.onended = () => {
        setOn(false);
        setAt(0);
      };
      audio.current = a;
    }
    if (on) return a.pause();
    if (playing && playing !== a) playing.pause();
    playing = a;
    void a.play().catch(() => setOn(false));
  };
  return { on, at, toggle };
}

/** A still waveform for a sent voice message, from its id; `done` (0…1) of it shows as played. */
function StillWave({ id, seconds, done = 0 }: { id: string; seconds: number; done?: number }) {
  const n = Math.max(14, Math.min(34, Math.round(seconds * 2.2)));
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const bars = Array.from({ length: n }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    const r = (h >>> 16) / 65536;
    const shape = Math.sin((i / (n - 1)) * Math.PI) * 0.5 + 0.5;
    return 0.22 + r * 0.55 * shape + 0.2 * shape;
  });
  return (
    <span className="voice-still" aria-hidden="true">
      {bars.map((b, i) => (
        <i key={i} className={done > 0 && i / bars.length < done ? "vbar played" : "vbar"} style={{ height: `${Math.round(b * 100)}%` }} />
      ))}
    </span>
  );
}

/** The head of a voice message in the chat: mic, waveform, length, and where the text is. `onRetry`: "Transcribe
 *  again" on a message whose transcription failed or heard nothing (the service transcribes the saved recording).
 *  `onCancel`: Cancel while it transcribes (the engine stops, the agent gets the audio, the task goes on; #1238). */
export function VoiceHead({ voice, onRetry, onCancel, dictated = false }: { voice: VoiceMeta; onRetry?: () => Promise<unknown>; onCancel?: () => Promise<unknown>; /** dictated text sent before it was ready: one quiet line, no audio */ dictated?: boolean }) {
  const tr = useT();
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const cancel = () => {
    if (!onCancel || cancelling) return;
    setCancelling(true);
    setCancelError(null);
    onCancel()
      .catch((e) => setCancelError((e as Error).message))
      .finally(() => setCancelling(false));
  };
  const look = voiceBubble(voice);
  const canCancel = !!onCancel && look.action === "cancel";
  const retry = () => {
    if (!onRetry || retrying) return;
    setRetrying(true);
    setRetryError(null);
    onRetry()
      .catch((e) => setRetryError((e as Error).message))
      .finally(() => setRetrying(false));
  };
  const canRetry = !!onRetry && look.action === "retry";
  const state =
    voice.state === "pending" ? (
      <span className="voice-state pending">
        <span className="td-shimmer-text">{tr("Transcribing…")}</span>
      </span>
    ) : voice.state === "empty" ? (
      <span className="voice-state">{tr("Nothing heard")}</span>
    ) : look.note === "cancelled" ? (
      <span className="voice-state bad">{tr("Cancelled · the agent has the audio")}</span>
    ) : look.note === "stopped" ? (
      <span className="voice-state bad">{tr("Stopped · not sent to the agent")}</span>
    ) : voice.state === "failed" ? (
      <span className="voice-state bad" data-tip={voice.error}>
        {tr("Could not transcribe · the agent has the audio")}
      </span>
    ) : (
      <span className="voice-state">{tr("Transcribed")}</span>
    );
  // Shown at once while it still uploads (no id yet): nothing to play then.
  const canPlay = voice.id !== "local" && !dictated;
  const player = usePlayer(voice.id);
  return (
    <div className={`voice-head ${voice.state}${dictated ? " dictated" : ""}`}>
      {canPlay ? (
        <IconButton
          size="sm"
          className={`voice-icon voice-play${player.on ? " on" : ""}`}
          onClick={player.toggle}
          label={player.on ? tr("Pause") : tr("Play the voice message")}
        >
          {player.on ? <I.pause /> : <I.play />}
        </IconButton>
      ) : (
        <span className="voice-icon">
          <I.mic />
        </span>
      )}
      {!dictated && <StillWave id={voice.id} seconds={voice.seconds} done={player.at / Math.max(0.1, voice.seconds)} />}
      {!dictated && <span className="voice-len">{clock(player.on || player.at ? player.at : voice.seconds)}</span>}
      {state}
      {canCancel && (
        <Button
          size="sm"
          variant="ghost"
          className="voice-cancel"
          icon={<I.close />}
          disabled={cancelling}
          onClick={cancel}
          tip={cancelError ?? tr("Stop transcribing; the agent gets the audio and the chat goes on · ⌃⌥X")}
        >
          {tr("Cancel")}
        </Button>
      )}
      {canRetry && (
        <Button
          size="sm"
          variant="ghost"
          className="voice-retry"
          icon={<I.refresh />}
          disabled={retrying}
          onClick={retry}
          tip={retryError ?? tr("Transcribe the recording again; the agent gets the text · ⌃⌥T")}
        >
          {tr("Transcribe again")}
        </Button>
      )}
    </div>
  );
}

/** Live grey preview text in a composer box while recording or transcribing, replaced by the final cleaned text. */
export function VoiceLive({ text, onFocus }: { text: string; onFocus?: () => void }) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  return (
    <div className="voice-live" aria-live="polite" onClick={onFocus}>
      {trimmed}
    </div>
  );
}

/** How many texts of this box are still being written down (voicetext.ts), its live preview, and its last error. */
export function useDictation(box: string): { working: number; preview: string; error: string | null } {
  const [, setTick] = useState(0);
  useEffect(() => watchDictation(() => setTick((n) => n + 1)), []);
  return { working: working(box), preview: previewOf(box), error: errorOf(box) };
}

/** Put dictated words at the cursor in New task or Reply, or append them when the box is unfocused. */
export function useDictationBox(box: string, ref: React.RefObject<HTMLTextAreaElement | null>, setText: React.Dispatch<React.SetStateAction<string>>) {
  useEffect(() => {
    let stopLearn: (() => void) | undefined;
    const off = showBox(box, (said) => {
      const el = ref.current;
      const value = el?.value ?? "";
      const at = el && document.activeElement === el ? el.selectionStart : null;
      const { text, caret } = insertAt(value, at ?? value.length, said);
      // Commit the text and advance the selection before another result reads the same cursor.
      flushSync(() => setText((cur) => (cur === value ? text : insertAt(cur, at ?? cur.length, said).text)));
      if (!el || ref.current !== el || el.value !== text) return;
      if (document.activeElement === el) el.setSelectionRange(caret, caret);
      stopLearn?.();
      stopLearn = watchDictationEdits(el, caret - said.length, said, (words) => void api.speechLearn(words).catch(() => {}));
    });
    return () => {
      stopLearn?.();
      off();
    };
  }, [box, ref, setText]);
  return useDictation(box);
}

/** Hold to talk (fn, desktop app): `taskdesk:hold-mark` from App.tsx names the reply box that is listening. */
export type HoldPhase = "dictating" | "polishing" | null;

export function useHoldMark(ref: React.RefObject<HTMLTextAreaElement | null>): { phase: HoldPhase; levels: number[]; started: number } {
  const [phase, setPhase] = useState<HoldPhase>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [started, setStarted] = useState(0);
  const phaseRef = useRef<HoldPhase>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const { el, cls } = (e as CustomEvent<{ el: EventTarget | null; cls: string | null }>).detail ?? {};
      // A mark for another field clears this box. A clear for another field leaves this box as it is.
      if (el !== ref.current) {
        if (!cls) return;
        phaseRef.current = null;
        setPhase(null);
        setStarted(0);
        setLevels([]);
        return;
      }
      const phaseNext: HoldPhase = cls === "dictating" || cls === "polishing" ? cls : null;
      phaseRef.current = phaseNext;
      setPhase(phaseNext);
      if (phaseNext === "dictating") setStarted((t) => t || Date.now());
      else if (!phaseNext) {
        setStarted(0);
        setLevels([]);
      }
    };
    const onLevel = (e: Event) => {
      if (phaseRef.current !== "dictating") return;
      const n = (e as CustomEvent<number>).detail;
      if (typeof n !== "number") return;
      setLevels((all) => [...all.slice(-71), n]);
    };
    window.addEventListener("taskdesk:hold-mark", on);
    window.addEventListener("taskdesk:hold-level", onLevel);
    return () => {
      window.removeEventListener("taskdesk:hold-mark", on);
      window.removeEventListener("taskdesk:hold-level", onLevel);
    };
  }, [ref]);
  return { phase, levels, started };
}

type DesktopHold = { dictateStop?: () => void; dictateCancel?: () => void };

/** The same pill as the mic button, in the reply box only, while fn is held or hands-free is on: × deletes, the time,
 *  the live waveform, ✓ puts the text in the box. */
export function HoldBar({ started, levels }: { started: number; levels: number[] }) {
  const tr = useT();
  const s = useSeconds(started);
  const app = (window as Window & { taskdeskApp?: DesktopHold }).taskdeskApp;
  return (
    <div className="voice-bar voice-pill" role="status" aria-label={tr("Dictating")}>
      <IconButton size="sm" className="voice-bin" onMouseDown={(e) => e.preventDefault()} onClick={() => app?.dictateCancel?.()} tip={tr("Delete the recording · esc")} label={tr("Delete the recording")}>
        <I.close />
      </IconButton>
      <Dot tone="bad" />
      <span className="voice-clock">{clock(s)}</span>
      <Bars levels={levels} />
      <button type="button" className="send voice-done" onMouseDown={(e) => e.preventDefault()} onClick={() => app?.dictateStop?.()} data-tip={tr("Done: the text comes into the box to edit · ↵")} aria-label={tr("Stop and put the text in the box")}>{/* design-lint: allow the composer's round send knob, as in Chat.tsx */}
        <I.check />
      </button>
    </div>
  );
}

/** The pill in the box's bottom row while its dictated text is being written down: × drops it, "Transcribing…";
 *  the send button next to it sends the text once it is ready. Or why it failed. */
export function DictationState({ box }: { box: string }) {
  const tr = useT();
  const d = useDictation(box);
  if (!d.working && !d.error) return null;
  if (!d.working)
    return (
      <div className="voice-pill voice-error" role="alert" data-tip={d.error ?? undefined}>
        <IconButton size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => clearError(box)} label={tr("Close")}>
          <I.close />
        </IconButton>
        <span className="voice-pill-text">{tr("Not transcribed: {error}", { error: d.error ?? "" })}</span>
        <Button size="sm" variant="ghost" icon={<I.refresh />} onMouseDown={(e) => e.preventDefault()} onClick={() => retryFailed(box)} tip={tr("Try again")}>
          {tr("Try again")}
        </Button>
      </div>
    );
  return (
    <div className="voice-pill dictation-state" role="status" data-tip={tr("↵ sends it when ready")}>
      <IconButton size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => dropWorking(box)} label={tr("Drop the dictated text")}>
        <I.close />
      </IconButton>
      <span className="voice-pill-text td-shimmer-text">{tr("Transcribing…")}</span>
    </div>
  );
}
