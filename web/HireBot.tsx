// Hire a Bot (⇧N, #/bots/new[/<template>]): Bento Tiles creation board with FLIP zoom-in detail layers.
import {
  BotFace,
  FACE_COLORS,
  followBotPointer,
  makeFace,
  parseFace,
  stopBotPointer,
} from "./BotFace.tsx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useAttachments } from "./Attach.tsx";
import { useVoice, VoiceBar, VoiceError, VoiceMic } from "./Voice.tsx";
import type { Recording } from "./voice.ts";
import { appendSaid, draftKey } from "./voicetext.ts";
import { LEVELS, LEVEL_DESCRIPTIONS, TEMPLATES, money, type BotTemplate } from "./Bots.tsx";
import type { HireChosen } from "./botdir.ts";
import { useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { Button, IconButton, IconRow, Select } from "./ui.tsx";
import { Dialog, DialogContent, DialogOverlay, DialogPortal, DialogTitle } from "./components/ui/dialog.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Label } from "./components/ui/label.tsx";
import { inOverlay } from "./typing.ts";
import { getMe, isMultiplayer, myId, personColor, personName } from "./team.ts";

/** Where the Bot works; a field left out: the Bot picks it. */
export type Details = { company?: string; unit?: string; cwd?: string };
/** What Hire a Bot's words come with: attached files, voice message, chosen settings, and optional folder. */
export type BuildExtra = {
  compose: (text: string) => Promise<string>;
  rec?: Recording;
  chosen: HireChosen & { team?: string[]; manager?: string; notify?: "manager" | "team" };
  cwd?: string;
};
type OnBuild = (want: string, start: BotTemplate | undefined, extra: BuildExtra) => Promise<void>;

type Preset = {
  id: string;
  label: string;
  name: string;
  face: string;
  job: string;
  tpl?: BotTemplate;
};

const PRESET_LIST: Preset[] = [
  {
    id: "chief",
    label: "Chief of Staff", // i18n-ignore: translated at render
    name: "Chief", // i18n-ignore: a name
    face: "g:bell:yellow",
    job: "Prepare my morning brief, keep track of open follow-ups and deadlines, and flag anything urgent.",
  },
  {
    id: "bugs",
    label: "Bug Fixer", // i18n-ignore: translated at render
    name: "Patch", // i18n-ignore: a name
    face: "g:smile:teal:developer",
    job: "Watch Sentry and logs for new production errors, find the root cause, and open a fix PR with a test.",
    tpl: TEMPLATES.find((t) => t.id === "bugs"),
  },
  {
    id: "release",
    label: "CI & Releases", // i18n-ignore: translated at render
    name: "Bolt", // i18n-ignore: a name
    face: "g:smile:blue:builder",
    job: "Keep main green, speed up slow or flaky CI builds, and write release notes when changes ship.",
    tpl: TEMPLATES.find((t) => t.id === "release"),
  },
  {
    id: "cost",
    label: "Cost Cutter", // i18n-ignore: translated at render
    name: "Ledger", // i18n-ignore: a name
    face: "g:smile:yellow:banker",
    job: "Audit cloud, SaaS, and recurring bills every week, find unused spend, and propose savings.",
    tpl: TEMPLATES.find((t) => t.id === "finance"),
  },
  {
    id: "research",
    label: "Researcher", // i18n-ignore: translated at render
    name: "Scout", // i18n-ignore: a name
    face: "g:flask:teal",
    job: "Track competitors, industry news, and product launches, and send concise sourced briefs.",
  },
  {
    id: "growth",
    label: "Growth", // i18n-ignore: translated at render
    name: "Sprout", // i18n-ignore: a name
    face: "g:smile:green:gardener",
    job: "Run small weekly growth experiments, measure sign-ups and conversion, and double down on what works.",
    tpl: TEMPLATES.find((t) => t.id === "growth"),
  },
  {
    id: "inbound",
    label: "Inbox", // i18n-ignore: translated at render
    name: "Relay", // i18n-ignore: a name
    face: "g:inbox:orange",
    job: "Triage incoming support and sales emails, draft clear replies, and escalate urgent threads.",
    tpl: TEMPLATES.find((t) => t.id === "inbound"),
  },
  {
    id: "security",
    label: "Security", // i18n-ignore: translated at render
    name: "Sentinel", // i18n-ignore: a name
    face: "g:owl:orange",
    job: "Keep dependencies up to date, watch security alerts and expiring certs, and flag risky changes.",
    tpl: TEMPLATES.find((t) => t.id === "security"),
  },
  {
    id: "health",
    label: "Health & Habits", // i18n-ignore: translated at render
    name: "Pulse", // i18n-ignore: a name
    face: "g:smile:red:doctor",
    job: "Track my weekly workouts, sleep, and personal routines, and send short check-ins and trends.",
  },
];

const COMPANION_THEMES = ["builder", "doctor", "banker", "developer", "gardener", "rim"] as const;
const SWATCH_IDS = ["blue", "purple", "teal", "green", "orange", "red"] as const;
const BUDGET_PRESETS: (number | undefined)[] = [undefined, 25, 50, 100, 250];
const LEVEL_META = [
  { color: "gray", icon: "search" as const },
  { color: "blue", icon: "pencil" as const },
  { color: "green", icon: "shield" as const },
  { color: "purple", icon: "sparkle" as const },
] as const;

const EASE = "cubic-bezier(.2, 0, 0, 1)";
const FULL_CLIP = "inset(0px 0px 0px 0px round 0px)";

type Rect = { t: number; l: number; r: number; b: number; w: number; h: number };
type DetailKind = "look" | "templates" | "level" | "budget" | "team";
type StackEntry = { id: number; view: DetailKind; originRect?: Rect; originRadius?: number };

function clipOf(r: Rect, rad = 12): string {
  return `inset(${r.t}px ${r.r}px ${r.b}px ${r.l}px round ${rad}px)`;
}

function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function faceAccentCss(face: string): string {
  const parsed = parseFace(face);
  const defaults: Record<string, string> = {
    builder: "blue",
    doctor: "red",
    banker: "yellow",
    developer: "teal",
    gardener: "green",
    rim: "purple",
  };
  const colorId = parsed?.color || (parsed ? defaults[parsed.glyph] : "purple") || "purple";
  return FACE_COLORS.find((c) => c.id === colorId)?.css ?? "var(--tile-purple)";
}

function guessLook(text: string): { name: string; face: string } {
  const s = text.toLowerCase();
  if (/\b(health|doctor|medical|clinic|fitness|workout|sleep|habit|arzt)\b/.test(s)) return { name: "Pulse", face: "g:smile:red:doctor" }; // i18n-ignore: a name
  if (/\b(financ|bank|invoice|budget|spend|revenue|account|cost|bill|cloud)\b/.test(s)) return { name: "Ledger", face: "g:smile:yellow:banker" }; // i18n-ignore: a name
  if (/\b(ci|code|github|pr|bug|test|build|repo|deploy|sentry)\b/.test(s)) return { name: "Patch", face: "g:smile:teal:developer" }; // i18n-ignore: a name
  if (/\b(server|infra|uptime|devops|release)\b/.test(s)) return { name: "Bolt", face: "g:smile:blue:builder" }; // i18n-ignore: a name
  if (/\b(growth|sales|lead|marketing|seo|conversion|garden)\b/.test(s)) return { name: "Sprout", face: "g:smile:green:gardener" }; // i18n-ignore: a name
  if (/\b(mail|email|inbox|support|ticket|reply|triage)\b/.test(s)) return { name: "Relay", face: "g:inbox:orange" }; // i18n-ignore: a name
  if (/\b(research|competitor|news|brief|scout|market|analys)\b/.test(s)) return { name: "Scout", face: "g:flask:teal" }; // i18n-ignore: a name
  if (/\b(security|dependenc|vuln|cert|audit)\b/.test(s)) return { name: "Sentinel", face: "g:owl:orange" }; // i18n-ignore: a name
  if (/\b(design|art|brand|ui|figma)\b/.test(s)) return { name: "Canvas", face: "g:palette:pink" }; // i18n-ignore: a name
  return { name: "", face: "g:smile:purple:rim" };
}

function GoArrow({ className }: { className?: string }) {
  return (
    <span className={`bento-go${className ? ` ${className}` : ""}`} aria-hidden="true">
      <span className="bento-go-c"><I.chevron /></span>
      <span className="bento-go-a"><I.arrowUpRight /></span>
    </span>
  );
}

function LevelGlyph({ level }: { level: number }) {
  const icon = LEVEL_META[level]?.icon ?? "sparkle";
  if (icon === "search") return <I.search />;
  if (icon === "shield") return <I.shield />;
  if (icon === "sparkle") return <I.sparkle />;
  return <I.pencil />;
}

function HireDetailLayer({
  entry,
  closing,
  children,
}: {
  entry: StackEntry;
  closing: boolean;
  children: ReactNode;
}) {
  const layerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el || reducedMotion()) return;
    if (entry.originRect) {
      el.animate([{ clipPath: clipOf(entry.originRect, entry.originRadius ?? 12) }, { clipPath: FULL_CLIP }], {
        duration: 400,
        easing: EASE,
      });
    } else {
      el.animate([{ opacity: 0, transform: "translateX(20px)" }, { opacity: 1, transform: "none" }], {
        duration: 260,
        easing: EASE,
      });
    }
    const kids = Array.from(el.querySelectorAll<HTMLElement>(".bento-dv > *"));
    kids.forEach((k, i) => {
      k.animate(
        [
          { opacity: 0, transform: "translateY(14px) scale(.98)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 340, delay: 70 + i * 38, easing: EASE, fill: "backwards" },
      );
    });
  }, [entry.id]);

  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el || !closing || reducedMotion()) return;
    const kids = Array.from(el.querySelectorAll<HTMLElement>(".bento-dv > *"));
    kids.forEach((k) => {
      k.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(6px)" }], {
        duration: 140,
        easing: EASE,
        fill: "forwards",
      });
    });
    if (entry.originRect) {
      el.animate([{ clipPath: FULL_CLIP }, { clipPath: clipOf(entry.originRect, entry.originRadius ?? 12) }], {
        duration: 300,
        easing: "cubic-bezier(.4, 0, .2, 1)",
        fill: "forwards",
      });
    } else {
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "forwards" });
    }
  }, [closing]);

  return (
    <div ref={layerRef} className="bento-layer bento-detail">
      {children}
    </div>
  );
}

export function HireBot({
  start,
  onClose,
  onBuild,
}: {
  start?: BotTemplate;
  companies: string[];
  units: string[];
  onClose: () => void;
  onBuild: OnBuild;
}) {
  const tr = useT();
  const initialPreset = start ? PRESET_LIST.find((p) => p.tpl?.id === start.id) : undefined;
  const [hopKey, setHopKey] = useState(0);
  const [presetId, setPresetId] = useState<string>(initialPreset?.id ?? "");
  const [tpl, setTpl] = useState<BotTemplate | undefined>(start);
  const [want, setWant] = useState(start ? tr(start.job) : "");
  const [name, setName] = useState(initialPreset?.name ?? (start ? tr(start.name) : ""));
  const [face, setFace] = useState(initialPreset?.face ?? start?.face ?? "g:smile:purple:rim");
  const [faceTouched, setFaceTouched] = useState(!!start);
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(3);
  const [budget, setBudget] = useState<number>();
  const [team, setTeam] = useState<string[]>([]);
  const [manager, setManager] = useState<string>(myId() ?? "");
  const [notify, setNotify] = useState<"manager" | "team">("manager");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const files = useAttachments();

  const viewportRef = useRef<HTMLDivElement>(null);
  const nextIdRef = useRef(1);
  const [detail, setDetail] = useState<StackEntry | null>(null);
  const [closingDetail, setClosingDetail] = useState(false);

  const activePreset = PRESET_LIST.find((p) => p.id === presetId);
  const bumpHop = () => setHopKey((k) => k + 1);

  const openDetail = useCallback((view: DetailKind, originEl?: HTMLElement | null) => {
    let originRect: Rect | undefined;
    let originRadius: number | undefined;
    const vp = viewportRef.current;
    if (originEl && vp) {
      const vr = vp.getBoundingClientRect();
      const or = originEl.getBoundingClientRect();
      originRect = {
        t: Math.max(0, or.top - vr.top),
        l: Math.max(0, or.left - vr.left),
        r: Math.max(0, vr.right - or.right),
        b: Math.max(0, vr.bottom - or.bottom),
        w: or.width,
        h: or.height,
      };
      originRadius = parseFloat(getComputedStyle(originEl).borderRadius) || 12;
    }
    setClosingDetail(false);
    setDetail({ id: nextIdRef.current++, view, originRect, originRadius });
  }, []);

  const closeDetail = useCallback(() => {
    if (!detail || closingDetail) return;
    if (reducedMotion()) {
      setDetail(null);
      return;
    }
    setClosingDetail(true);
    window.setTimeout(() => {
      setDetail(null);
      setClosingDetail(false);
    }, 300);
  }, [detail, closingDetail]);

  const go = async (rec?: Recording) => {
    if (!rec && voice.recording) return void voice.stop().then((r) => r && go(r));
    if (busy || (!want.trim() && !rec)) return;
    setBusy(true);
    setError(null);
    try {
      const suggested = !faceTouched && want.trim() ? guessLook(want) : null;
      const finalName = name.trim() || suggested?.name || "";
      const finalFace = face || suggested?.face || "g:smile:purple:rim";
      const multi = isMultiplayer();
      const chosen: BuildExtra["chosen"] = {
        ...(finalName ? { name: finalName } : {}),
        ...(finalFace ? { face: finalFace } : {}),
        level,
        ...(budget !== undefined ? { budget } : {}),
        ...(team.length ? { team } : {}),
        ...(multi && (team.length > 0 || notify === "team") ? { manager: manager || myId() || undefined, notify } : {}),
      };
      const matchedTpl =
        tpl && (want.includes(tpl.job.slice(0, 40)) || want.includes(tr(tpl.job).slice(0, 40))) ? tpl : undefined;
      await onBuild(want.trim(), matchedTpl, {
        compose: files.settled(),
        chosen,
        ...(rec ? { rec } : {}),
      });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const voice = useVoice("hire", (rec) => rec && void go(rec), { label: tr("Hire a Bot") });
  // A recording stopped from the recording pill while this page was closed: its text waits in the box's saved draft
  // (voicetext.ts), and comes into the job field here.
  useEffect(() => {
    const key = draftKey("hire");
    const saved = localStorage.getItem(key)?.trim();
    if (!saved) return;
    localStorage.removeItem(key);
    setWant((w) => appendSaid(w, saved));
  }, []);

  const pickPreset = (p: Preset, closeAfter = false) => {
    bumpHop();
    if (presetId === p.id && !closeAfter) {
      setPresetId("");
      setTpl(undefined);
      setWant("");
      setName("");
      setFace("g:smile:purple:rim");
      setFaceTouched(false);
      return;
    }
    setPresetId(p.id);
    setTpl(p.tpl);
    setWant(tr(p.job));
    setName(p.name);
    setFace(p.face);
    setFaceTouched(true);
    if (closeAfter) closeDetail();
  };

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape" && inOverlay(e)) return;
      if (e.key === "Escape") {
        if (busy) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (voice.recording) voice.cancel();
        else if (detail) closeDetail();
        else onClose();
        return;
      }
      if (voice.recording && e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        voice.toggle();
        return;
      }
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [detail, closeDetail, voice, onClose, busy]);

  const parsedFace = parseFace(face);
  const currentTheme = (COMPANION_THEMES as readonly string[]).includes(parsedFace?.glyph ?? "")
    ? (parsedFace!.glyph as (typeof COMPANION_THEMES)[number])
    : "rim";
  const currentColor = parsedFace?.color || "purple";
  const accentCss = faceAccentCss(face);

  const multi = isMultiplayer();
  const me = myId() ?? "";
  const others = multi ? (getMe().people ?? []).filter((p) => p.id !== me) : [];
  const routingCrew = [me, ...team].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
  const routingOptions = [
    ...routingCrew.map((id) => ({ value: id, label: id === me ? tr("You") : personName(id) })),
    ...(team.length > 0 ? [{ value: "__team__", label: tr("Everyone on team") }] : []),
  ];
  const routingValue = notify === "team" && team.length > 0 ? "__team__" : manager || me;

  const detailTitle = detail
    ? detail.view === "look"
      ? tr("Avatar & look")
      : detail.view === "templates"
        ? tr("Templates")
        : detail.view === "level"
          ? tr("Permission")
          : detail.view === "budget"
            ? tr("Budget")
            : tr("Team")
    : tr("New Bot");

  const budgetPct = Math.min(100, Math.round(((budget ?? 0) / 500) * 100));
  const quickPresets = PRESET_LIST.slice(0, 5);
  const extraCount = PRESET_LIST.length - quickPresets.length;
  const levelMeta = LEVEL_META[level];
  const canCreate = !busy && (!!want.trim() || voice.recording);

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogPortal>
        <DialogOverlay
          className="hire-backdrop backdrop-blur-md"
          style={{ backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" }}
          onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
        >
          <DialogContent
            className="bento-hire-modal"
            aria-describedby={undefined}
            onPointerEnter={followBotPointer}
            onPointerMove={followBotPointer}
            onPointerLeave={stopBotPointer}
            onPointerCancel={stopBotPointer}
          >
            <div className="bento-hire-shell" {...files.dropProps}>
              {files.overlay}

              {/* Bento top bar */}
              <div className={`bento-head${detail && !closingDetail ? " has-back" : ""}`}>
                <IconButton
                  size="sm"
                  label={tr("Back")}
                  className="bento-back"
                  disabled={busy}
                  onClick={closeDetail}
                >
                  <I.back />
                </IconButton>
                <div className="bento-title">
                  <DialogTitle asChild>
                    <span key={detailTitle}>{detailTitle}</span>
                  </DialogTitle>
                </div>
                <IconButton size="sm" label={tr("Close")} disabled={busy} onClick={onClose}>
                  <I.close />
                </IconButton>
              </div>

              {/* Bento viewport with zoom-in layers */}
              <div className="bento-viewport bento-hire-viewport" ref={viewportRef}>
                {/* Root overview layer */}
                <div className={`bento-layer${detail && !closingDetail ? " bento-under" : ""}`}>
                  <div className="bento-grid">
                    {/* Hero identity tile */}
                    <div className="bento-tile bento-static bento-span2 bento-hire-id">
                      <Button
                        variant="ghost"
                        className="bento-hire-av-btn"
                        aria-label={tr("Customize avatar")}
                        onClick={(e) => openDetail("look", e.currentTarget.closest(".bento-tile") as HTMLElement)}
                      >
                        <span
                          key={hopKey}
                          className="bento-avatar-box bento-hire-av"
                          style={{ "--bento-face": accentCss } as CSSProperties}
                        >
                          <BotFace face={face} size={44} state="Idle" rowHover />
                        </span>
                      </Button>
                      <div className="bento-hire-id-main">
                        <Input
                          id="hire-name"
                          className="bento-hire-name"
                          maxLength={40}
                          placeholder={tr("Bot name")}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canCreate) {
                              e.preventDefault();
                              void go();
                            }
                          }}
                        />
                        {activePreset && <span className="bento-hire-tag">{tr(activePreset.label)}</span>}
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="bento-hire-look-btn"
                        onClick={(e) => openDetail("look", e.currentTarget.closest(".bento-tile") as HTMLElement)}
                      >
                        <span>{tr("Edit Look")}</span>
                        <GoArrow className="bento-go-inline" />
                      </Button>
                    </div>

                    {/* Job tile */}
                    <div className="bento-tile bento-static bento-span2 bento-hire-job-tile">
                      <Textarea
                        id="hire-job"
                        className="bento-hire-job"
                        rows={3}
                        autoFocus
                        placeholder={tr("Describe the job in a sentence…")}
                        value={want}
                        onChange={(e) => {
                          const next = e.target.value;
                          setWant(next);
                          if (activePreset && next !== tr(activePreset.job)) {
                            setPresetId("");
                            setTpl(undefined);
                          }
                          if (!faceTouched && next.trim()) {
                            const g = guessLook(next);
                            if (g.face !== face) {
                              setFace(g.face);
                              bumpHop();
                            }
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canCreate) {
                            e.preventDefault();
                            void go();
                          }
                        }}
                      />
                      {voice.available && (
                        <div className="bento-hire-voice">
                          {voice.recording ? <VoiceBar voice={voice} /> : <VoiceMic voice={voice} />}
                          <VoiceError voice={voice} />
                        </div>
                      )}
                    </div>

                    {/* Quick starters */}
                    <div className="bento-sec">
                      <span>{tr("Templates")}</span>
                    </div>
                    <div className="bento-span2 bento-hire-starters" role="group" aria-label={tr("Templates")}>
                      {quickPresets.map((p) => {
                        const on = presetId === p.id;
                        return (
                          <Button
                            key={p.id}
                            variant="ghost"
                            aria-pressed={on}
                            className={`bento-tile bento-nav bento-starter${on ? " on" : ""}`}
                            onClick={() => pickPreset(p)}
                          >
                            <span
                              className="bento-starter-av"
                              style={{ "--bento-av-accent": faceAccentCss(p.face) } as CSSProperties}
                            >
                              <BotFace face={p.face} size={26} rowHover />
                            </span>
                            <span className="bento-starter-lbl">{tr(p.label)}</span>
                          </Button>
                        );
                      })}
                      <Button
                        variant="ghost"
                        className={`bento-tile bento-nav bento-starter bento-starter-more${
                          activePreset && !quickPresets.some((q) => q.id === activePreset.id) ? " on" : ""
                        }`}
                        onClick={(e) => openDetail("templates", e.currentTarget)}
                      >
                        <span className="bento-starter-plus">+{extraCount}</span>
                        <span className="bento-starter-lbl">{tr("All templates")}</span>
                      </Button>
                    </div>

                    {/* Settings tiles */}
                    <div className="bento-sec">
                      <span>{tr("Setup")}</span>
                    </div>

                    {/* Permission tile */}
                    <Button
                      variant="ghost"
                      className="bento-tile bento-nav"
                      onClick={(e) => openDetail("level", e.currentTarget)}
                    >
                      <div className="bento-tile-top">
                        <span className={`bento-ico ${levelMeta.color}`}>
                          <LevelGlyph level={level} />
                        </span>
                        <span className="bento-t-label">{tr("Permission")}</span>
                      </div>
                      <GoArrow />
                      <div className="bento-meter bento-hire-meter" aria-hidden="true">
                        {[0, 1, 2, 3].map((i) => (
                          <i key={i} className={i <= level ? "on" : undefined} />
                        ))}
                      </div>
                      <div className="bento-hire-stat">{tr(LEVELS[level])}</div>
                    </Button>

                    {/* Budget tile */}
                    <Button
                      variant="ghost"
                      className="bento-tile bento-nav"
                      onClick={(e) => openDetail("budget", e.currentTarget)}
                    >
                      <div className="bento-tile-top">
                        <span className="bento-ico blue">
                          <I.wallet />
                        </span>
                        <span className="bento-t-label">{tr("Budget")}</span>
                      </div>
                      <GoArrow />
                      <div className="bento-hire-budget-val">
                        {budget !== undefined ? `${money(budget)}/mo` : tr("No budget")}
                      </div>
                    </Button>

                    {/* Team tile (multiplayer only) */}
                    {multi && (
                      <Button
                        variant="ghost"
                        className="bento-tile bento-nav bento-span2 bento-row-tile"
                        onClick={(e) => openDetail("team", e.currentTarget)}
                      >
                        <span className="bento-ico purple">
                          <I.people />
                        </span>
                        <span className="bento-li-grow">
                          <span className="bento-li-t">{tr("Team")}</span>
                        </span>
                        <span className="bento-hire-team-pills">
                          <span className="bento-pill">
                            {team.length ? tr("{n} people", { n: team.length + 1 }) : tr("Just you")}
                          </span>
                        </span>
                        <GoArrow className="bento-go-inline" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Zoomed detail layer */}
                {detail && (
                  <HireDetailLayer entry={detail} closing={closingDetail}>
                    {detail.view === "look" && (
                      <div className="bento-dv">
                        <div className="bento-tile bento-static bento-av-hero">
                          <span
                            key={hopKey}
                            className="bento-avatar-box bento-avatar-hero"
                            style={{ "--bento-face": accentCss } as CSSProperties}
                          >
                            <BotFace face={face} size={68} state="Idle" rowHover />
                          </span>
                          <div className="bento-swatches">
                            {SWATCH_IDS.map((cid) => {
                              const c = FACE_COLORS.find((x) => x.id === cid)!;
                              const active = currentColor === cid;
                              return (
                                <Button
                                  key={cid}
                                  variant="ghost"
                                  aria-label={cid}
                                  aria-pressed={active}
                                  className={`bento-sw${active ? " on" : ""}`}
                                  style={{ "--bento-sw": c.css } as CSSProperties}
                                  onClick={() => {
                                    setFace(makeFace(currentTheme, cid));
                                    setFaceTouched(true);
                                    bumpHop();
                                  }}
                                />
                              );
                            })}
                          </div>
                          <div className="bento-themes">
                            {COMPANION_THEMES.map((t) => {
                              const active = currentTheme === t;
                              return (
                                <Button
                                  key={t}
                                  variant="ghost"
                                  aria-label={t}
                                  aria-pressed={active}
                                  className={`bento-th${active ? " on" : ""}`}
                                  onClick={() => {
                                    setFace(makeFace(t, currentColor));
                                    setFaceTouched(true);
                                    bumpHop();
                                  }}
                                >
                                  <BotFace face={makeFace(t, currentColor)} size={30} state="Idle" />
                                </Button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="bento-tile bento-static">
                          <div className="bento-field">
                            <Label htmlFor="hire-look-name">{tr("Name")}</Label>
                            <Input
                              id="hire-look-name"
                              maxLength={40}
                              placeholder={tr("e.g. Patch")}
                              value={name}
                              onChange={(e) => setName(e.target.value)}
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {detail.view === "templates" && (
                      <div className="bento-dv">
                        <div className="bento-hire-tpl-grid">
                          {PRESET_LIST.map((p) => {
                            const on = presetId === p.id;
                            return (
                              <Button
                                key={p.id}
                                variant="ghost"
                                aria-pressed={on}
                                className={`bento-tile bento-nav bento-hire-tpl${on ? " on" : ""}`}
                                onClick={() => pickPreset(p, true)}
                              >
                                <span
                                  className="bento-starter-av"
                                  style={{ "--bento-av-accent": faceAccentCss(p.face) } as CSSProperties}
                                >
                                  <BotFace face={p.face} size={32} rowHover />
                                </span>
                                <span className="bento-hire-tpl-name">{tr(p.label)}</span>
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {detail.view === "level" && (
                      <div className="bento-dv">
                        <div className="bento-levels">
                          {LEVELS.map((label, i) => {
                            const lvl = i as 0 | 1 | 2 | 3;
                            const active = level === lvl;
                            const meta = LEVEL_META[i];
                            return (
                              <Button
                                key={label}
                                variant="ghost"
                                aria-pressed={active}
                                className={`bento-lv${active ? " on" : ""}`}
                                onClick={() => setLevel(lvl)}
                              >
                                <span className={`bento-ico ${meta.color}`}>
                                  <LevelGlyph level={i} />
                                </span>
                                <span className="bento-lv-n">{tr(label)}</span>
                                <span className="bento-lv-check" aria-hidden="true">
                                  <I.check />
                                </span>
                              </Button>
                            );
                          })}
                        </div>
                        <IconRow as="div" wrap className="bento-lv-hint" icon={<I.info />}>{tr(LEVEL_DESCRIPTIONS[level])}</IconRow>
                      </div>
                    )}

                    {detail.view === "budget" && (
                      <div className="bento-dv">
                        <div className="bento-tile bento-static">
                          <div className="bento-tile-h">
                            <span>{tr("Monthly cap")}</span>
                            <span className="bento-tile-h-right bento-hire-budget-big">
                              {budget !== undefined ? `${money(budget)}/mo` : tr("No budget")}
                            </span>
                          </div>
                          <input type="range" className="bento-range" min={0} max={500} step={10} value={budget ?? 0} aria-label={tr("Monthly cap")} style={{ "--bento-p": `${budgetPct}%` } as CSSProperties} onChange={(e) => { const v = Number(e.target.value); setBudget(v > 0 ? v : undefined); }} />
                          <div className="bento-presets">
                            {BUDGET_PRESETS.map((v) => {
                              const on = budget === v;
                              return (
                                <Button
                                  key={v ?? "none"}
                                  size="sm"
                                  variant={on ? "primary" : "outline"}
                                  onClick={() => setBudget(v)}
                                >
                                  {v === undefined ? tr("No budget") : money(v)}
                                </Button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {detail.view === "team" && (
                      <div className="bento-dv">
                        <div className="bento-tile bento-static bento-row-tile">
                          <span
                            className="bento-person-av"
                            style={{ background: personColor(me) }}
                            aria-hidden="true"
                          >
                            {tr("You").slice(0, 1).toUpperCase()}
                          </span>
                          <span className="bento-li-grow">
                            <span className="bento-li-t">{tr("You")}</span>
                          </span>
                          <span className="bento-pill dark">{tr("Owner")}</span>
                        </div>

                        {others.length > 0 ? (
                          <div className="bento-tile bento-static">
                            <div className="bento-tile-h">
                              <span>{tr("Teammates")}</span>
                            </div>
                            <div className="bento-list">
                              {others.map((p) => {
                                const on = team.includes(p.id);
                                return (
                                  <div key={p.id} className="bento-li">
                                    <span
                                      className="bento-person-av"
                                      style={{ background: personColor(p.id) }}
                                      aria-hidden="true"
                                    >
                                      {p.name.slice(0, 1).toUpperCase()}
                                    </span>
                                    <span className="bento-li-grow">
                                      <span className="bento-li-t">{p.name}</span>
                                    </span>
                                    <Button
                                      size="sm"
                                      variant={on ? "primary" : "outline"}
                                      onClick={() =>
                                        setTeam((prev) =>
                                          prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id],
                                        )
                                      }
                                    >
                                      {on ? tr("Added") : tr("Add")}
                                    </Button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <div className="bento-tile bento-static bento-row-tile">
                            <span className="bento-ico gray">
                              <I.people />
                            </span>
                            <span className="bento-li-grow">
                              <span className="bento-li-t">{tr("No teammates yet")}</span>
                            </span>
                          </div>
                        )}

                        {team.length > 0 && (
                          <div className="bento-tile bento-static">
                            <div className="bento-field">
                              <Label htmlFor="hire-routing">{tr("Questions go to")}</Label>
                              <Select
                                ariaLabel={tr("Questions go to")}
                                value={routingValue}
                                options={routingOptions}
                                onChange={(val) => {
                                  if (val === "__team__") {
                                    setNotify("team");
                                  } else {
                                    setNotify("manager");
                                    setManager(val);
                                  }
                                }}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </HireDetailLayer>
                )}
              </div>

              {error && (
                <div className="bento-hire-err" role="alert">
                  {error}
                </div>
              )}

              {/* Footer */}
              <div className="bento-hire-foot">
                {detail && !closingDetail ? (
                  <>
                    <span style={{ flex: 1 }} />
                    <Button variant="primary" onClick={closeDetail}>
                      {tr("Done")}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="ghost" disabled={busy} onClick={onClose} kbd="esc">
                      {tr("Cancel")}
                    </Button>
                    <span style={{ flex: 1 }} />
                    <Button variant="primary" disabled={!canCreate} onClick={() => void go()}>
                      {tr("Create Bot")}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </DialogContent>
        </DialogOverlay>
      </DialogPortal>
    </Dialog>
  );
}
