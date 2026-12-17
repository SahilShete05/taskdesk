// Provider logos (monochrome; Claude, Codex, OpenRouter, Ollama and LM Studio from @lobehub/icons, MIT; the ACP agents'
// marks drawn here). They take the text colour; brand tints are in styles.css (.logo-<kind>).
import { useEffect, useRef, type ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  claude: <><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"></path></>,
  codex: <><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"></path></>,
  openrouter: <><path d="M18.654 3.87a5.087 5.087 0 110 10.174L23.7 19.09c.64.641.187 1.737-.72 1.737H8.48a8.479 8.479 0 010-16.958h10.175zM8.479 7.26a5.087 5.087 0 100 10.176 5.087 5.087 0 000-10.175z"></path></>,
  ollama: <><path d="M7.905 1.09c.216.085.411.225.588.41.295.306.544.744.734 1.263.191.522.315 1.1.362 1.68a5.054 5.054 0 012.049-.636l.051-.004c.87-.07 1.73.087 2.48.474.101.053.2.11.297.17.05-.569.172-1.134.36-1.644.19-.52.439-.957.733-1.264a1.67 1.67 0 01.589-.41c.257-.1.53-.118.796-.042.401.114.745.368 1.016.737.248.337.434.769.561 1.287.23.934.27 2.163.115 3.645l.053.04.026.019c.757.576 1.284 1.397 1.563 2.35.435 1.487.216 3.155-.534 4.088l-.018.021.002.003c.417.762.67 1.567.724 2.4l.002.03c.064 1.065-.2 2.137-.814 3.19l-.007.01.01.024c.472 1.157.62 2.322.438 3.486l-.006.039a.651.651 0 01-.747.536.648.648 0 01-.54-.742c.167-1.033.01-2.069-.48-3.123a.643.643 0 01.04-.617l.004-.006c.604-.924.854-1.83.8-2.72-.046-.779-.325-1.544-.8-2.273a.644.644 0 01.18-.886l.009-.006c.243-.159.467-.565.58-1.12a4.229 4.229 0 00-.095-1.974c-.205-.7-.58-1.284-1.105-1.683-.595-.454-1.383-.673-2.38-.61a.653.653 0 01-.632-.371c-.314-.665-.772-1.141-1.343-1.436a3.288 3.288 0 00-1.772-.332c-1.245.099-2.343.801-2.67 1.686a.652.652 0 01-.61.425c-1.067.002-1.893.252-2.497.703-.522.39-.878.935-1.066 1.588a4.07 4.07 0 00-.068 1.886c.112.558.331 1.02.582 1.269l.008.007c.212.207.257.53.109.785-.36.622-.629 1.549-.673 2.44-.05 1.018.186 1.902.719 2.536l.016.019a.643.643 0 01.095.69c-.576 1.236-.753 2.252-.562 3.052a.652.652 0 01-1.269.298c-.243-1.018-.078-2.184.473-3.498l.014-.035-.008-.012a4.339 4.339 0 01-.598-1.309l-.005-.019a5.764 5.764 0 01-.177-1.785c.044-.91.278-1.842.622-2.59l.012-.026-.002-.002c-.293-.418-.51-.953-.63-1.545l-.005-.024a5.352 5.352 0 01.093-2.49c.262-.915.777-1.701 1.536-2.269.06-.045.123-.09.186-.132-.159-1.493-.119-2.73.112-3.67.127-.518.314-.95.562-1.287.27-.368.614-.622 1.015-.737.266-.076.54-.059.797.042zm4.116 9.09c.936 0 1.8.313 2.446.855.63.527 1.005 1.235 1.005 1.94 0 .888-.406 1.58-1.133 2.022-.62.375-1.451.557-2.403.557-1.009 0-1.871-.259-2.493-.734-.617-.47-.963-1.13-.963-1.845 0-.707.398-1.417 1.056-1.946.668-.537 1.55-.849 2.485-.849zm0 .896a3.07 3.07 0 00-1.916.65c-.461.37-.722.835-.722 1.25 0 .428.21.829.61 1.134.455.347 1.124.548 1.943.548.799 0 1.473-.147 1.932-.426.463-.28.7-.686.7-1.257 0-.423-.246-.89-.683-1.256-.484-.405-1.14-.643-1.864-.643zm.662 1.21l.004.004c.12.151.095.37-.056.49l-.292.23v.446a.375.375 0 01-.376.373.375.375 0 01-.376-.373v-.46l-.271-.218a.347.347 0 01-.052-.49.353.353 0 01.494-.051l.215.172.22-.174a.353.353 0 01.49.051zm-5.04-1.919c.478 0 .867.39.867.871a.87.87 0 01-.868.871.87.87 0 01-.867-.87.87.87 0 01.867-.872zm8.706 0c.48 0 .868.39.868.871a.87.87 0 01-.868.871.87.87 0 01-.867-.87.87.87 0 01.867-.872zM7.44 2.3l-.003.002a.659.659 0 00-.285.238l-.005.006c-.138.189-.258.467-.348.832-.17.692-.216 1.631-.124 2.782.43-.128.899-.208 1.404-.237l.01-.001.019-.034c.046-.082.095-.161.148-.239.123-.771.022-1.692-.253-2.444-.134-.364-.297-.65-.453-.813a.628.628 0 00-.107-.09L7.44 2.3zm9.174.04l-.002.001a.628.628 0 00-.107.09c-.156.163-.32.45-.453.814-.29.794-.387 1.776-.23 2.572l.058.097.008.014h.03a5.184 5.184 0 011.466.212c.086-1.124.038-2.043-.128-2.722-.09-.365-.21-.643-.349-.832l-.004-.006a.659.659 0 00-.285-.239h-.004z"></path></>,
  lmstudio: <><path d="M2.84 2a1.273 1.273 0 100 2.547h14.107a1.273 1.273 0 100-2.547H2.84zM7.935 5.33a1.273 1.273 0 000 2.548H22.04a1.274 1.274 0 000-2.547H7.935zM3.624 9.935c0-.704.57-1.274 1.274-1.274h14.106a1.274 1.274 0 010 2.547H4.898c-.703 0-1.274-.57-1.274-1.273zM1.273 12.188a1.273 1.273 0 100 2.547H15.38a1.274 1.274 0 000-2.547H1.273zM3.624 16.792c0-.704.57-1.274 1.274-1.274h14.106a1.273 1.273 0 110 2.547H4.898c-.703 0-1.274-.57-1.274-1.273zM13.029 18.849a1.273 1.273 0 100 2.547h9.698a1.273 1.273 0 100-2.547h-9.698z" fillOpacity=".3"></path><path d="M2.84 2a1.273 1.273 0 100 2.547h10.287a1.274 1.274 0 000-2.547H2.84zM7.935 5.33a1.273 1.273 0 000 2.548H18.22a1.274 1.274 0 000-2.547H7.935zM3.624 9.935c0-.704.57-1.274 1.274-1.274h10.286a1.273 1.273 0 010 2.547H4.898c-.703 0-1.274-.57-1.274-1.273zM1.273 12.188a1.273 1.273 0 100 2.547H11.56a1.274 1.274 0 000-2.547H1.273zM3.624 16.792c0-.704.57-1.274 1.274-1.274h10.286a1.273 1.273 0 110 2.547H4.898c-.703 0-1.274-.57-1.274-1.273zM13.029 18.849a1.273 1.273 0 100 2.547h5.78a1.273 1.273 0 100-2.547h-5.78z"></path></>,
  // Google Antigravity (Gemini): the four-point spark.
  antigravity: <path d="M12 0C12 6.627 6.627 12 0 12c6.627 0 12 5.373 12 12 0-6.627 5.373-12 12-12-6.627 0-12-5.373-12-12z"></path>,
  // ACP agents (kind acp, keyed by the agent: api.ts logoKey). Simple marks drawn here, each a shape of its own so the
  // picker's provider bar tells them apart.
  // Kiro: its ghost, with two eyes.
  kiro: <path d="M12 2a8 8 0 00-8 8v11.2c0 .7.8 1 1.3.6L7.5 20l2.2 1.8c.4.3.9.3 1.3 0L12 21l1 .8c.4.3.9.3 1.3 0l2.2-1.8 2.2 1.8c.5.4 1.3.1 1.3-.6V10a8 8 0 00-8-8zM9 8.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3zm6 0a1.5 1.5 0 100 3 1.5 1.5 0 000-3z"></path>,
  // OpenCode: a square frame with a block inside.
  opencode: <path d="M3 3h18v18H3V3zm3 3v12h12V6H6zm3 3h6v6H9V9z"></path>,
  // Cursor: a cube seen from a corner, one face cut out.
  cursor: <path d="M12 1.5l9.5 5.5v10L12 22.5 2.5 17V7L12 1.5zm0 2.3L4.5 8.1 12 12.4l7.5-4.3L12 3.8zM4.5 9.8v6l6.5 3.8v-6L4.5 9.8z"></path>,
  // Gemini CLI: a shell prompt and a small spark (not the Antigravity spark).
  gemini: <><path d="M3 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /><path d="M11 19h5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /><path d="M18 2c0 2.2-1.8 4-4 4 2.2 0 4 1.8 4 4 0-2.2 1.8-4 4-4-2.2 0-4-1.8-4-4z"></path></>,
  // GitHub Copilot: the goggles face.
  'github-copilot-cli': <path d="M12 3c-2.4 0-4.4.7-5.6 2C4.7 5.2 3 6.6 3 9.2V12l-1 1.3v3.2c0 .5.3.9.7 1.1C5.3 19.1 8.5 21 12 21s6.7-1.9 9.3-3.4c.4-.2.7-.6.7-1.1v-3.2L21 12V9.2c0-2.6-1.7-4-3.4-4.2C16.4 3.7 14.4 3 12 3zM7.5 7c1.7 0 2.8.5 3 2.2.2 1.6-.6 3.3-2.6 3.3S5.2 11.6 5.4 9.6C5.5 7.9 6.3 7 7.5 7zm9 0c1.2 0 2 .9 2.1 2.6.2 2-.5 2.9-2.5 2.9s-2.8-1.7-2.6-3.3c.2-1.7 1.3-2.2 3-2.2zM9.5 15a1 1 0 011 1v1.5a1 1 0 01-2 0V16a1 1 0 011-1zm5 0a1 1 0 011 1v1.5a1 1 0 01-2 0V16a1 1 0 011-1z"></path>,
  // Pi: the letter π.
  'pi-acp': <path d="M3 6.5c0-1.4 1.1-2.5 2.5-2.5H21v3h-3.5v9.5c0 .8.5 1.3 1.2 1.3.4 0 .8-.1 1.3-.3v2.8c-.7.4-1.6.6-2.6.6-2 0-3.1-1.3-3.1-3.6V7h-4v6.3c0 3.3-1.1 5.7-3.3 6.9l-1.6-2.5c1.2-.8 1.7-2.2 1.7-4.4V7H6c-.6 0-1 .4-1 1v.5H3v-2z"></path>,
  // Muse Code: an open loop (infinity).
  'muse-code': <path d="M6.5 7.5C3.9 7.5 2 9.5 2 12s1.9 4.5 4.5 4.5c3.4 0 7.6-9 11-9 2.6 0 4.5 2 4.5 4.5s-1.9 4.5-4.5 4.5c-3.4 0-7.6-9-11-9z" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />,
  // goose: a goose's head and long neck.
  goose: <path d="M14.5 2a3.5 3.5 0 00-3.5 3.5V13c-3.3.3-6 2.6-6 5.5V22h12v-3.5c0-1.7-.8-3.2-2-4.2V7h3.5L21 5.5 18 4c-.6-1.2-2-2-3.5-2zm0 2.2a1 1 0 110 2 1 1 0 010-2z"></path>,
  // Qwen Code: a six-pointed star of three crossing bars.
  'qwen-code': <path d="M12 2l1.8 5.9 6-1.4-4.2 4.5 4.2 4.5-6-1.4L12 20l-1.8-5.9-6 1.4 4.2-4.5-4.2-4.5 6 1.4L12 2zm0 7.2a2.8 2.8 0 100 5.6 2.8 2.8 0 000-5.6z"></path>,
  // Grok Build: a ring cut by a diagonal slash.
  'grok-build': <><path d="M12 4.5a7.5 7.5 0 100 15 7.5 7.5 0 000-15z" fill="none" stroke="currentColor" strokeWidth="2.2" /><path d="M3.5 20.5L20.5 3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></>,
  // Custom endpoint: a plug.
  anthropic: <path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 01-12 0V7zM12 17v5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />,
};

export function Logo({ kind, size = 16 }: { kind: string; size?: number }) {
  const p = PATHS[kind] ?? PATHS.anthropic;
  return (
    <svg className={`logo logo-${kind}`} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true">
      {p}
    </svg>
  );
}

/** The Taskdesk mark (the arc and the green live dot) in the welcome tour's top bar and the desktop app's start page. */
export function TourLogo() {
  return <svg className="tour-logo" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="14" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeDasharray="60.9 27.0" transform="rotate(-112 24 24)" /><circle cx="11.1" cy="18.5" r="4.5" fill="var(--live)" /></svg>;
}

/**
 * The mascot: the ring-head Bot of the website's launch film (taskdeskdev/website, film/bots-data.js, set "a-ring"),
 * without the tool it holds there: a round face, the Taskdesk arc as its ring and the green live dot. The ring takes
 * the text colour (`.mascot-ring`); the eyes blink and the face bobs in CSS (`.mascot` in styles.css).
 */
export function MascotFace({ size = 56, trackWindow = true }: { size?: number; trackWindow?: boolean }) {
  const ref = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    if (!trackWindow || typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const reset = () => {
      const el = ref.current;
      if (!el) return;
      el.style.setProperty('--mascot-x', '0px');
      el.style.setProperty('--mascot-y', '0px');
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = ref.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const dx = e.clientX - (box.left + box.width / 2);
      const dy = e.clientY - (box.top + box.height / 2);
      const dist = Math.hypot(dx, dy);
      if (dist < 1) {
        reset();
        return;
      }
      const reach = Math.min(1, dist / 180);
      el.style.setProperty('--mascot-x', `${((dx / dist) * reach * 9.5).toFixed(2)}px`);
      el.style.setProperty('--mascot-y', `${((dy / dist) * reach * 7.5).toFixed(2)}px`);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', reset);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', reset);
      window.removeEventListener('blur', reset);
    };
  }, [trackWindow]);
  return (
    <svg ref={ref} className="mascot-face" width={size} height={size} viewBox="20 24 140 140" aria-hidden="true">
      <circle cx="90" cy="94" r="58" fill="#a7f3d0" />
      <circle cx="90" cy="94" r="58" fill="none" className="mascot-ring" strokeWidth="13" strokeLinecap="round" strokeDasharray="252.48 111.95" transform="rotate(-112 90 94)" />
      <g className="mascot-gaze">
        <g className="mascot-eyes">
          <rect x="75.6" y="80.25" width="10.8" height="19.5" rx="5.4" fill="#1c1917" />
          <rect x="109.6" y="80.25" width="10.8" height="19.5" rx="5.4" fill="#1c1917" />
        </g>
      </g>
      <g className="mascot-mouth">
        <path d="M86 114q6.5 7 13 0" stroke="#1c1917" fill="none" strokeWidth="4" strokeLinecap="round" />
      </g>
      <circle cx="36.61" cy="71.34" r="12.5" className="mascot-halo" fill="none" stroke="#4ade80" strokeWidth="3" />
      <circle cx="36.61" cy="71.34" r="12.5" fill="#4ade80" />
    </svg>
  );
}
