// The Local browser tab's list: the pages this task showed in the local browser (Task.localBrowserPages, newest first: the newest 8, then
// "Show more") and the dev servers of its .taskdesk/launch.json (server/devservers.ts), each with Open, and the
// servers with Start, Restart and Stop. It shows when the Local browser tab opens without a page, and from the list button
// in the page's head. One line per row, so it stays short in a narrow side panel.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type Task } from "./api.ts";
import { logTail, type DevServer, type DevServerList } from "./devservers.ts";
import { I } from "./icons.tsx";
import { ago } from "./md.tsx";
import { useT } from "./i18n.ts";
import { PAGE_STEP, localBrowserDetail, localBrowserKind, localBrowserName, localBrowserThumb } from "./localbrowser.ts";
import { frameSrc, isFilePreview } from "./framehost.ts";
import { Omnibox } from "./Omnibox.tsx";
import { addressOrSearch, matches } from "./omnibox.ts";
import { forgetPreview, previewHistory } from "./Artifact.tsx";
import { Count, Button, Dot, Empty, IconButton, Shimmer, SkeletonRows } from "./ui.tsx";

export type LocalBrowserLink = { url: string; label: string };

export function LocalBrowserList({ task, current, onOpen, onBack }: { task: Task; current: string | null; onOpen: (l: LocalBrowserLink) => void; onBack: (() => void) | null }) {
  const tr = useT();
  const pages = useMemo(() => [...(task.localBrowserPages ?? [])].sort((a, b) => b.at - a.at), [task.localBrowserPages]);
  const [count, setCount] = useState(PAGE_STEP);
  const [dev, setDev] = useState<DevServerList | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [err, setErr] = useState<Record<string, { error: string; log: string }>>({});
  const load = useCallback(() => {
    api.devServers(task.id).then(setDev, () => setDev({ root: null, servers: [], errors: [] }));
  }, [task.id]);
  // While it shows: again every 5 s, so a server the agent starts or stops shows its state.
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 5000);
    return () => clearInterval(t);
  }, [load]);
  const run = async (s: DevServer, kind: "start" | "restart" | "stop") => {
    if (busy[s.name]) return;
    setBusy((b) => ({ ...b, [s.name]: kind }));
    setErr((e) => {
      const n = { ...e };
      delete n[s.name];
      return n;
    });
    try {
      if (kind === "stop") await api.devServerStop(task.id, s.name);
      else {
        const r = kind === "start" ? await api.devServerStart(task.id, s.name) : await api.devServerRestart(task.id, s.name);
        if (!r.ok) setErr((e) => ({ ...e, [s.name]: { error: r.error ?? tr("The server did not start."), log: logTail(r.log) } }));
        else if (r.url) onOpen({ url: r.url, label: s.name });
      }
    } catch (e) {
      setErr((x) => ({ ...x, [s.name]: { error: (e as Error).message, log: "" } }));
    } finally {
      setBusy((b) => {
        const n = { ...b };
        delete n[s.name];
        return n;
      });
      load();
    }
  };
  const servers = dev?.servers.filter((s) => s.configured || s.running) ?? [];
  const hasServers = servers.length > 0 || (dev?.errors.length ?? 0) > 0;
  const shown = pages.slice(0, count);
  const empty = dev !== null && !pages.length && !hasServers;
  const name = (p: { url: string; label: string }) => {
    const n = localBrowserName(p);
    return !p.label.trim() && n.startsWith("Shared page") ? tr("Shared page") + n.slice("Shared page".length) : n;
  };
  const detail = (url: string) => {
    const d = localBrowserDetail(url);
    return d === "Shared page" ? tr("Shared page") : d === "Files of this chat" ? tr("Files of this chat") : d === "Page" ? tr("Page") : d;
  };
  return (
    <div className="pl">
      <div className="sp-bar">
        {onBack && (
          <IconButton size="sm" onClick={onBack} tip={tr("Back to the page")} label={tr("Back to the page")}>
            <I.back />
          </IconButton>
        )}
        {/* The address bar, as on a page: an address opens in the local browser, words search Google. */}
        <Omnibox
          className="preview-address"
          value=""
          placeholder={tr("Search Google or type an address")}
          history={(q) => matches(previewHistory().filter((e) => !isFilePreview(e.url)), q, Date.now())}
          searchLabel={(q) => tr("Search Google for “{q}”", { q })}
          onGo={(text) => {
            const url = addressOrSearch(text);
            if (text.trim()) onOpen({ url, label: "" });
          }}
          onForget={forgetPreview}
        />
        <IconButton size="sm" onClick={load} tip={tr("Reload")} label={tr("Reload")}>
          <I.reload />
        </IconButton>
      </div>
      <div className="pl-body">
        <div className="pl-inner">
          {pages.length > 0 && (
            <section className="pl-sec" aria-label={tr("Pages")}>
              <h3>
                {tr("Pages")}
                <Count>{pages.length}</Count>
              </h3>
              <div className="pl-group">
                {shown.map((p) => {
                  const kind = localBrowserKind(p.url);
                  const thumb = localBrowserThumb(p.url);
                  return (
                    <Button variant="outline" size="sm" key={p.url} className={`pl-row pl-page${p.url === current ? " on" : ""}`} onClick={() => onOpen({ url: p.url, label: localBrowserName(p) })} tip={`${tr("Open in the local browser")}: ${p.url}`}>
                      <span className="pl-ic">{thumb === "image" ? <I.image /> : kind === "file" ? <I.artifact /> : <I.globe />}</span>
                      <span className="pl-name">{name(p)}</span>
                      <span className="pl-sub">{detail(p.url)}</span>
                      {thumb === "image" ? (
                        <span className="pl-thumb"><img src={frameSrc(p.url)} alt="" loading="lazy" /></span>
                      ) : thumb === "page" ? (
                        <span className="pl-thumb"><iframe src={frameSrc(p.url)} title="" tabIndex={-1} aria-hidden sandbox="allow-scripts" loading="lazy" referrerPolicy="no-referrer" /></span>
                      ) : null}
                      <span className="pl-when">{ago(p.at)}</span>
                    </Button>
                  );
                })}
                {pages.length > count && (
                  <Button variant="ghost" size="sm" className="pl-more" onClick={() => setCount((c) => c + PAGE_STEP)}>
                    {tr("Show more")} <Count>{pages.length - count}</Count>
                  </Button>
                )}
              </div>
            </section>
          )}
          {hasServers && (
            <section className="pl-sec" aria-label={tr("Dev servers")}>
              <h3>
                {tr("Dev servers")}
                {servers.length > 0 && <Count>{servers.length}</Count>}
              </h3>
              {servers.length > 0 && (
                <div className="pl-group">
                  {servers.map((s) => (
                    <div key={s.name} className="pl-srv">
                      <Button variant="ghost" size="sm" className="pl-row" disabled={!s.running || !s.url} onClick={() => s.url && onOpen({ url: s.url, label: s.name })} tip={s.running ? tr("Open in the local browser") : tr("Start it first")}>
                        <span className="pl-ic">
                          <Dot size="sm" tone={s.running ? "ok" : "muted"} />
                        </span>
                        <span className="pl-name">{s.name}</span>
                        <span className="pl-sub">{s.running ? (s.port ? `${tr("Running")} :${s.port}` : tr("Running")) : tr("Stopped")}</span>
                      </Button>
                      <span className="pl-acts">
                        {s.running ? (
                          <>
                            <IconButton size="sm" onClick={() => void run(s, "restart")} disabled={!!busy[s.name]} tip={tr("Restart")} label={tr("Restart {name}", { name: s.name })}>
                              <I.reload />
                            </IconButton>
                            <IconButton size="sm" onClick={() => void run(s, "stop")} disabled={!!busy[s.name]} tip={tr("Stop")} label={tr("Stop {name}", { name: s.name })}>
                              <I.stop />
                            </IconButton>
                          </>
                        ) : (
                          <IconButton size="sm" onClick={() => void run(s, "start")} disabled={!s.configured || !!busy[s.name]} tip={tr("Start")} label={tr("Start {name}", { name: s.name })}>
                            <I.play />
                          </IconButton>
                        )}
                      </span>
                      {busy[s.name] && <Shimmer className="pl-busy">{busy[s.name] === "start" ? tr("Starting…") : busy[s.name] === "restart" ? tr("Restarting…") : tr("Stopping…")}</Shimmer>}
                      {err[s.name] && (
                        <div className="pl-err">
                          <p>{err[s.name].error}</p>
                          {err[s.name].log && <pre>{err[s.name].log}</pre>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {dev?.errors.map((e) => <p key={e} className="pl-note err">{e}</p>)}
            </section>
          )}
          {!dev && !pages.length && (
            <div className="pl-sec">
              <SkeletonRows variant="settings" rows={2} label={tr("Loading…")} leading="icon" trailing="button" />
            </div>
          )}
          {empty && (
            <Empty page icon={<I.artifact />} title={tr("Local browser")} className="pl-empty">
              {tr("Pages and dev servers opened in this chat show here. Type an address or search above to open one.")}
            </Empty>
          )}
        </div>
      </div>
    </div>
  );
}
