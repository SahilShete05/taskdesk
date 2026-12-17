// Places: where an agent runs. This computer, another machine over SSH (same account, connectors and logins), or Auto (⇧P).
// A Taskdesk server is not a place: a computer joins it with its invite link (electron/connect.cjs, docs/deploy.md).
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ariaKeys } from "./keys.ts";
import { record } from './undo.ts';
import { api, type MeshDevice, type Place, type Task } from './api.ts';
import { deviceGroups } from './devicegroups.ts';
import { I } from './icons.tsx';
import { amAdmin } from './team.ts';
import { here, hubLabel, isServerMode, theHub } from './mode.ts';
import { CloseButton, Surface } from './surface.tsx';
import { RowMenu, type Item } from './RowMenu.tsx';
import { Notice, Button, Kbd, SkeletonRows } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import { inOverlay } from "./typing.ts";
import { serverText, t, uiLocale, useT } from './i18n.ts';

const gb = (mb?: number) => (mb == null ? '?' : (mb / 1024).toFixed(1));

export const AUTO = 'auto';

/** "Same account and connectors as this Mac · 11.2 of 15.6 GB free · 4 CPUs" */
export function placeSub(p: Place): string {
  if (p.id === AUTO)
    return isServerMode() ? t('Taskdesk picks per chat: this server when it has room, else another place') : t('Taskdesk picks per chat: this computer when it needs your screen, browser or local files, else another place');
  const s = p.status;
  if (!s.ok) return s.error ?? t('Not reachable');
  const parts = [p.id === 'mac' ? t('Runs here') : p.mac ? t('Your computer: its files, apps, Chrome and agent setup') : t('Same account and connectors as {where}', { where: t(here()) }), t('{free} of {total} GB free', { free: gb(s.memAvailableMb), total: gb(s.memTotalMb) })];
  if (s.cpus) parts.push(t('{n} CPUs', { n: s.cpus }));
  return parts.join(' · ');
}

export function usePlaces(open = true) {
  const [places, setPlaces] = useState<Place[] | null>(null);
  const load = (fresh = false) =>
    api
      .places(fresh)
      .then(setPlaces)
      .catch(() => setPlaces((p) => p ?? []));
  useEffect(() => {
    if (open) void load(true);
  }, [open]);
  return { places, reload: load, setPlaces };
}

export const placeName = (places: Place[] | null, id?: string | null) => places?.find((p) => p.id === (id || 'mac'))?.name ?? (id && id !== 'mac' ? id : t(hubLabel()));

/** Small list under the composer's place pill (new task). */
export function PlacePicker({ places, current, onPick, onClose }: { places: Place[]; current: string; onPick: (id: string) => void; onClose: () => void }) {
  const tr = useT();
  const [active, setActive] = useState(Math.max(0, places.findIndex((p) => p.id === current)));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      className="pick right place-pick"
      role="group"
      aria-label={tr("Where the agent runs")}
      tabIndex={-1}
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') setActive((a) => Math.min(places.length - 1, a + 1));
        else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
        else if (e.key === 'Enter' && places[active]) onPick(places[active].id);
        else if (/^[1-9]$/.test(e.key) && places[Number(e.key) - 1]) onPick(places[Number(e.key) - 1].id);
        else if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        } else return;
        e.preventDefault();
      }}
    >
      <div className="pick-section">{tr("Runs on")}</div>
      <div className="pick-list">
        {places.map((p, i) => (
          <button type="button" key={p.id} className={`pick-row place-row ${i === active ? 'on' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => onPick(p.id)} aria-keyshortcuts={ariaKeys(i + 1)}>
            {p.id === AUTO ? <span className="svc auto" /> : <span className={`svc ${p.status.ok ? '' : 'bad'}`} />}
            <span className="place-text">
              <span className="pick-name">{serverText(p.name)}</span>
              <span className="pick-path">{placeSub(p)}</span>
            </span>
            {p.id === current ? (
              <span className="pick-check">
                <I.check />
              </span>
            ) : (
              <Kbd hint>{i + 1}</Kbd>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * ⇧P: where this task runs (with a task), or the places and the default for new tasks (without one).
 * Also adds and removes places.
 */
export function PlacesDialog({ task, onClose, onDone, title, startAdding = false }: { task?: Task | null; onClose: () => void; onDone: (message: string) => void; /** the heading on Settings › Environments */ title?: ReactNode; /** open with the form to add one */ startAdding?: boolean }) {
  const tr = useT();
  const { places: all, reload: load, setPlaces } = usePlaces();
  // Refresh (R) checks every place again, which takes a moment: the button shimmers until the list is back.
  const [checking, setChecking] = useState(false);
  const reload = (fresh = false) => {
    if (!fresh) return load();
    setChecking(true);
    return load(true).finally(() => setChecking(false));
  };
  // A task runs on one place; Auto is for new tasks only.
  const places = task && all ? all.filter((p) => p.id !== AUTO) : all;
  // Settings (no task): the server, then My devices: the Taskdesk network's devices and the computers and SSH machines that run
  // tasks, each machine once (devicegroups.ts). ⇧P for a task lists the places only.
  const grouped = !task;
  const [meshDevices, setMeshDevices] = useState<MeshDevice[]>([]);
  useEffect(() => {
    if (!grouped) return;
    const load = () => api.mesh().then((r) => setMeshDevices(r.devices), () => {});
    void load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [grouped]);
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState(startAdding);
  const [name, setName] = useState('');
  const [ssh, setSsh] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uid = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const current = task ? task.place || 'mac' : places?.find((p) => p.default)?.id ?? 'mac';
  type Entry = { key: string; place: Place | null; device: MeshDevice | null; name: string; group: 'server' | 'devices' | 'places' };
  const entries: Entry[] = (() => {
    if (!places) return [];
    if (!grouped) return places.map((p) => ({ key: p.id, place: p, device: null, name: p.name, group: 'places' as const }));
    const g = deviceGroups(places, meshDevices);
    return [
      ...g.server.map((p): Entry => ({ key: p.id, place: p, device: null, name: p.name, group: 'server' })),
      ...g.rows.map((r): Entry => ({ key: r.key, place: places.find((p) => p.id === r.place) ?? null, device: meshDevices.find((d) => d.id === r.device) ?? null, name: r.name, group: 'devices' })),
    ];
  })();
  const list = entries.map((e) => e.place).filter((p): p is Place => !!p);
  // Multiplayer: places are the server's settings, the admin's (single-user: always).
  const admin = amAdmin();

  useEffect(() => {
    if (places) setActive(Math.max(0, list.findIndex((p) => p.id === current)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places === null]);
  useEffect(() => {
    if (!adding) boxRef.current?.focus();
  }, [adding, places === null]);

  // Instant: the dialog closes and says so at once; the call runs in the background, a failure is flashed.
  const pick = (p: Place) => {
    if (!task && !admin) return setError(tr('Only an admin can change where new chats run.'));
    const fail = (e: Error) => onDone(tr('Could not change the place: {error}', { error: e.message }));
    if (task) {
      onDone(p.id === current ? tr('Already on {name}.', { name: p.name }) : tr('This chat runs on {name} from the next message.', { name: p.name }));
      if (p.id !== current) api.setPlace(task.id, p.id).catch(fail);
    } else {
      onDone(tr('New chats run on {name}.', { name: p.name }));
      if (p.id !== current) record(tr('New chats run on {name}', { name: p.name }), () => api.defaultPlace(current));
      api.defaultPlace(p.id).catch(fail);
    }
  };
  // Instant: the list shows the change at once; a failure takes it back (reload) and shows the error.
  const makeDefault = (p: Place) => {
    setError(null);
    const was = places?.find((x) => x.default)?.id ?? 'mac';
    if (was !== p.id) record(tr('New chats run on {name}', { name: p.name }), () => api.defaultPlace(was).then(() => reload()));
    setPlaces((l) => l?.map((x) => ({ ...x, default: x.id === p.id })) ?? l);
    api
      .defaultPlace(p.id)
      .catch((e) => (setError((e as Error).message), reload()));
  };
  const remove = (p: Place) => {
    setError(null);
    setPlaces((l) => l?.filter((x) => x.id !== p.id) ?? l);
    api
      .removePlace(p.id)
      .catch((e) => (setError((e as Error).message), reload()));
  };
  const removeDevice = (d: MeshDevice) => {
    setError(null);
    setMeshDevices((l) => l.filter((x) => x.id !== d.id));
    api
      .meshRemove(d.id)
      .then(() => onDone(tr('{name} removed', { name: d.name })))
      .catch((e) => (setError((e as Error).message), api.mesh().then((r) => setMeshDevices(r.devices), () => {})));
  };
  const add = async () => {
    if (!name.trim() || !ssh.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const p = await api.addPlace({ name: name.trim(), ssh: ssh.trim() });
      await reload();
      setAdding(false);
      setName('');
      setSsh('');
      if (!p.status.ok) setError(`${p.name}: ${p.status.error}`);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
      <Surface onClose={onClose}
        className="acct-dialog places-dialog"
        ref={boxRef}
        tabIndex={-1}
        onKeyDown={(e) => {
          // Keys inside an open menu of a row (a portal, but React passes its keys up here) are the menu's own.
          if (inOverlay(e.nativeEvent)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (adding) setAdding(false);
            else onClose();
            return;
          }
          if (adding) {
            if (e.key === 'Enter') {
              e.preventDefault();
              void add();
            }
            return;
          }
          const p = list[active];
          if (e.key === 'ArrowDown') setActive((a) => Math.min(list.length - 1, a + 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
          else if (e.key === 'Enter' && p) void pick(p);
          else if (/^[1-9]$/.test(e.key) && list[Number(e.key) - 1]) void pick(list[Number(e.key) - 1]);
          else if (e.key.toLowerCase() === 'a' && admin) setAdding(true);
          else if (e.key.toLowerCase() === 'd' && p && !p.mac && task && admin) void makeDefault(p);
          else if (e.key.toLowerCase() === 'r') void reload(true);
          else return;
          e.preventDefault();
        }}
      >
        <div className="mpage-head">
          <h2>{task ? tr('Where this chat runs') : (title ?? tr('Where agents run'))}</h2>
          <span className="mrow-fill" />
          <Button variant="ghost" size="sm" busy={checking} onClick={() => void reload(true)} tip={tr("Check the places again · R")}>
            <I.refresh /> {tr("Refresh")}
          </Button>
          {admin && !adding && (
            <Button variant="primary" size="sm" onClick={() => setAdding(true)} tip={tr("A machine you reach with SSH (key login), with an AI CLI installed and signed in · A")}>
              <I.plus /> {task ? tr("Add") : tr("Add environment")}
            </Button>
          )}
        </div>
        {(grouped ? (['server', 'devices'] as const) : (['places'] as const)).map((group) => {
          const rows = entries.filter((e) => e.group === group);
          if (places !== null && group === 'devices' && rows.length === 0 && !admin) return null;
          return (
            <div key={group} className="mgroup places-list" data-tip={task ? undefined : group === 'server' ? tr("The server's own network has one server; new chats run here unless you pick another place") : tr("Where new chats run")}>
              {group === 'server' && <div className="mgroup-head">{isServerMode() ? (hubLabel() === "This server" ? tr("Server") : hubLabel()) : tr("This computer")}</div>}
              {group === 'devices' && <div className="mgroup-head">{tr("My devices")}</div>}
              {task && (
                <div className="mgroup-head" data-tip={tr("A move starts a new chat there with a handover of the chat; only pushed work is there")}>
                  {tr("A move starts a new chat with a handover of the chat")}
                </div>
              )}
              {places === null && group !== 'devices' && <SkeletonRows variant="settings" rows={2} label={tr("Checking the places…")} leading="dot" trailing="badge" />}
              {rows.map((e) => {
                const p = e.place;
                const d = e.device;
                const i = p ? list.indexOf(p) : -1;
                const items: Item[] = [
                  ...(p && task && !p.default && !p.mac && admin ? [{ label: tr('Default for new chats'), keys: 'D', run: () => void makeDefault(p) }] : []),
                  ...(p?.ssh && p.tasks === 0 && admin ? [{ label: tr('Remove'), danger: true, confirm: true, run: () => void remove(p) }] : []),
                  ...(d ? [{ label: tr('Remove from the network'), danger: true, confirm: true, run: () => void removeDevice(d) }] : []),
                ];
                const sub = p?.ssh ? `ssh ${p.ssh}` : p?.mac ? tr('Your computer') : '';
                const ok = p ? p.status.ok : !!d?.online;
                const seen = d && !d.online && d.lastSeen ? tr('Seen {date}', { date: new Date(d.lastSeen).toLocaleDateString(uiLocale()) }) : '';
                return (
                  <div
                    key={e.key}
                    role="button"
                    tabIndex={-1}
                    className={`mrow place-item ${i >= 0 && i === active ? 'on' : ''}`}
                    onMouseEnter={() => i >= 0 && setActive(i)}
                    onClick={() => p && void pick(p)}
                    data-tip={p ? `${placeSub(p)}${sub ? ` · ${sub}` : ''}${i >= 0 ? ` · ${i + 1}` : ''}` : (d?.ip ?? undefined)}
                  >
                    <div className="mrow-main">
                      {p?.id === AUTO ? <span className="svc auto" /> : <span className={`svc ${ok ? '' : 'bad'}`} />}
                      {/* The name; under it only what is wrong (not reachable, red) or since when a device is away. */}
                      <span className="icol-who">
                        <span className="mrow-name">{serverText(e.name)}</span>
                        {p && !p.status.ok ? (
                          <span className="icol-sub bad" data-tip={p.status.error}>
                            {tr('Not reachable')}
                          </span>
                        ) : !p && d && !d.online ? (
                          <span className="icol-sub">{seen || tr('Offline')}</span>
                        ) : null}
                      </span>
                      {/* Fixed columns: this chat runs here, new chats start here, runs agents (icons); free memory and
                          running chats (small numbers). The tooltip says each. */}
                      <span className="icol-cells">
                        {task && (
                          <span className={`icol ${p && p.id === current ? 'now' : ''}`} {...(p && p.id === current ? { 'data-tip': tr('This chat runs here'), role: 'img', 'aria-label': tr('This chat') } : {})}>
                            {p && p.id === current && <I.check />}
                          </span>
                        )}
                        {(() => {
                          const starts = !!p && (task ? p.default : p.id === current);
                          return (
                            <span className={`icol ${starts ? 'now' : ''}`} {...(starts ? { 'data-tip': tr('New chats start here'), role: 'img', 'aria-label': tr('New chats') } : {})}>
                              {starts && <I.plus />}
                            </span>
                          );
                        })()}
                        {grouped && (
                          <span className="icol" {...(p && group === 'devices' && p.status.ok ? { 'data-tip': tr('Runs agents'), role: 'img', 'aria-label': tr('Runs agents') } : {})}>
                            {p && group === 'devices' && p.status.ok && <I.play />}
                          </span>
                        )}
                        {p?.id === AUTO ? (
                          <span className="icol-num" data-tip={tr('Picks per chat')}>
                            <I.sparkle />
                          </span>
                        ) : p && p.status.ok && typeof p.status.memAvailableMb === 'number' ? (
                          <span className="icol-num" data-tip={tr('{n} GB free', { n: gb(p.status.memAvailableMb) })}>
                            <I.memory />
                            {tr('{n} GB', { n: Math.round(p.status.memAvailableMb / 1024) })}
                          </span>
                        ) : (
                          <span className="icol-num" />
                        )}
                        {p && p.id !== AUTO && p.status.ok ? (
                          <span className="icol-num" data-tip={p.tasks === 1 ? tr('1 chat') : tr('{n} chats', { n: p.tasks })}>
                            <I.message />
                            {p.tasks}
                          </span>
                        ) : (
                          <span className="icol-num" />
                        )}
                      </span>
                      <span className="icol" onClick={(ev) => ev.stopPropagation()}>
                        <RowMenu label={e.name} items={items} />
                      </span>
                    </div>
                  </div>
                );
              })}
              {group === 'devices' && places !== null && rows.length === 0 && <div className="mrow set-row muted">{tr("No device yet. Add your computer or your phone.")}</div>}
              {adding && group === (grouped ? 'devices' : 'places') && (
            <div className="mrow">
              <div className="mrow-form models-edit place-add">
                <Label htmlFor={`${uid}-name`}>
                  {tr("Name")}
                  <Input id={`${uid}-name`} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Agent host")} spellCheck={false} />
                </Label>
                {!isServerMode() && (
                  <p className="muted">{tr("A place is one more machine for agents. A Taskdesk server is not added here: connect to it with the invite link its setup gave you (File › Server › Add Server…).")}</p>
                )}
                <Label htmlFor={`${uid}-ssh`}>
                  {tr("SSH host (alias from ~/.ssh/config or user@host)")}
                  <Input id={`${uid}-ssh`} value={ssh} onChange={(e) => setSsh(e.target.value)} placeholder="my-server" spellCheck={false} />
                </Label>
                <div className="mrow-actions">
                  <Button variant="ghost" size="sm" onClick={() => setAdding(false)} kbd="esc">
                    {tr("Cancel")}
                  </Button>
                  <Button variant="primary" size="sm" busy={busy} disabled={!busy && (!name.trim() || !ssh.trim())} onClick={() => void add()} kbd="↵">
                    {busy ? tr('Checking…') : tr('Add and check')}
                  </Button>
                </div>
              </div>
            </div>
              )}
            </div>
          );
        })}
        {error && <Notice tone="danger" inline>{error}</Notice>}
        <div className="dialog-bar">
          <span className="composer-hint">
            <span className="hint-item"><Kbd>1</Kbd>–<Kbd>9</Kbd> {task ? tr('move') : tr('pick')}</span>
            {task && admin && <span className="hint-item"><Kbd>D</Kbd> {tr('default')}</span>}
            {admin && <span className="hint-item"><Kbd>A</Kbd> {tr('add')}</span>}
            <span className="hint-item"><Kbd>R</Kbd> {tr('check again')}</span>
          </span>
          <CloseButton onClose={onClose} />
        </div>
    </Surface>
  );
}
