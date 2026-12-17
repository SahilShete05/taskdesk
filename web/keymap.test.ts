import { test } from "node:test";
import assert from "node:assert/strict";
import { KEYMAP, actionById, clashes, eventInit, keysOf, makeRemap, menuKeys, normKeys, parseSeq, reassignKeys, seqText, setCustomKeys, shownKeys, stepOf, withKeys, type KeyAction } from "./keymap.ts";

test("key texts: one written form, sequences, and what is no key", () => {
  assert.equal(normKeys("⌘⇧K"), "⇧⌘K");
  assert.equal(normKeys("⌃⌥R"), "⌃⌥R");
  assert.equal(normKeys("g t"), "G T");
  assert.equal(normKeys("⇧D C"), "⇧D C");
  assert.equal(normKeys("⌘,"), "⌘,");
  assert.equal(normKeys("⌘\\"), "⌘\\");
  assert.equal(normKeys("⇧?"), "?", "a symbol carries its own ⇧");
  assert.equal(normKeys("↵"), "↵");
  assert.equal(normKeys("esc"), "esc");
  assert.equal(normKeys("1 – 9"), null);
  assert.equal(normKeys("Click an image"), null);
  assert.equal(normKeys("A B C"), null, "at most two steps");
  assert.equal(normKeys(""), null);
});

test("a key press reads as its step, on the Mac and elsewhere", () => {
  const ev = (o: Partial<KeyboardEvent>) => ({ key: "", code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o }) as KeyboardEvent;
  assert.equal(seqText([stepOf(ev({ key: "k", code: "KeyK", metaKey: true }), true)!]), "⌘K");
  assert.equal(seqText([stepOf(ev({ key: "k", code: "KeyK", ctrlKey: true }), false)!]), "⌘K", "Ctrl is the command key outside the Mac");
  assert.equal(seqText([stepOf(ev({ key: "K", code: "KeyK", shiftKey: true }), true)!]), "⇧K");
  assert.equal(seqText([stepOf(ev({ key: "?", code: "Slash", shiftKey: true }), true)!]), "?");
  assert.equal(seqText([stepOf(ev({ key: "#", code: "Digit3", shiftKey: true }), true)!]), "#");
  assert.equal(seqText([stepOf(ev({ key: "ˆ", code: "KeyI", altKey: true }), true)!]), "⌥I", "letters by their key, also with ⌥ on the Mac");
  assert.equal(seqText([stepOf(ev({ key: "z", code: "KeyY", ctrlKey: true }), false)!]), "⌘Z", "the printed letter, not the US position (QWERTZ, AZERTY)");
  assert.equal(seqText([stepOf(ev({ key: "ф", code: "KeyA", ctrlKey: true }), false)!]), "⌘A", "a non-Latin layout goes by the key");
  assert.equal(seqText([stepOf(ev({ key: "Enter", code: "Enter" }), true)!]), "↵");
  assert.equal(stepOf(ev({ key: "Shift", code: "ShiftLeft", shiftKey: true }), true), null);
});

test("the keydown sent for a step reads back as the same step", () => {
  for (const mac of [true, false]) {
    for (const t of ["⌘K", "⇧⌘,", "⌘\\", "⇧⌘\\", "⇧⌘↵", "⇧←", "⇧A", "E", "?", "/", "↵", "⇧↵", "⌃⌥R", "#", "+", "-", "⌥⌘L", "↓", "esc", "⌫"]) {
      const q = parseSeq(t)!;
      const init = eventInit(q[0], mac);
      // Outside the Mac ⌃ is Ctrl, the command key: it reads back as ⌘.
      const want = mac ? seqText(q) : seqText(q).replace("⌃⌥", "⌥⌘");
      assert.equal(seqText([stepOf(init as KeyboardEvent, mac)!]), want, `${t} (${mac ? "Mac" : "other"})`);
    }
  }
  // What the app's own handlers check: e.code for ⇧⌘, and ⇧⌘\, e.key for ? and ⌘K.
  assert.equal(eventInit(parseSeq("⇧⌘,")![0], true).code, "Comma");
  assert.equal(eventInit(parseSeq("?")![0], true).key, "?");
  assert.equal(eventInit(parseSeq("?")![0], true).shiftKey, true);
  assert.equal(eventInit(parseSeq("⌘K")![0], false).ctrlKey, true);
  assert.equal(eventInit(parseSeq("⇧A")![0], true).key, "A");
  assert.equal(eventInit(parseSeq("A")![0], true).key, "a");
});

const LIST: KeyAction[] = [
  { id: "t.palette", group: "Chats", label: "All commands", keys: ["⌘K"] },
  { id: "t.archive", group: "This chat", label: "Archive", keys: ["E"] },
  { id: "t.todos", group: "Chats", label: "To-dos", keys: ["G T"] },
  { id: "t.new", group: "Chats", label: "New chat", keys: ["C", "⌘N"] },
  { id: "inbox.new", group: "Inbox", label: "New mail", keys: ["C"], where: "inbox" },
  { id: "t.picks", group: "Cards", label: "Pick an option", keys: [], fixed: "1 – 9" },
  { id: "reply.send", group: "Reply", label: "Send", keys: ["↵"], inText: true, where: "reply" },
] as KeyAction[];

function harness(opts: { typing?: boolean; where?: string[]; actions?: KeyAction[] } = {}) {
  const sent: string[] = [];
  let now = 1000;
  const remap = makeRemap({
    actions: opts.actions ?? LIST,
    mac: true,
    now: () => now,
    active: (a) => !a.where || (opts.where ?? []).includes(a.where),
    typing: () => !!opts.typing,
    send: (_t, init) => sent.push(seqText([stepOf(init as KeyboardEvent, true)!])),
  });
  const press = (t: string, after = 50) => {
    now += after;
    const init = eventInit(parseSeq(t)![0], true);
    let stopped = false;
    const e = { ...init, target: null, isComposing: false, preventDefault() {}, stopImmediatePropagation() { stopped = true; } } as unknown as KeyboardEvent;
    remap.onKey(e);
    return stopped;
  };
  const advance = (ms: number) => {
    now += ms;
  };
  return { sent, press, advance, remap };
}

test("the person's key sends the action's default key; the default key itself is stopped", () => {
  setCustomKeys({ "t.palette": "⌘J" });
  const h = harness();
  assert.equal(h.press("⌘J"), true);
  assert.deepEqual(h.sent, ["⌘K"]);
  assert.equal(h.press("⌘K"), true, "⌘K belongs to no action now");
  assert.deepEqual(h.sent, ["⌘K"], "nothing sent for the freed key");
  assert.equal(h.press("E"), false, "other keys pass untouched");
});

test("an action with no key: its default is stopped and nothing replaces it", () => {
  setCustomKeys({ "t.archive": "" });
  const h = harness();
  assert.equal(h.press("E"), true);
  assert.deepEqual(h.sent, []);
});

test("sequences: the person's own, and a held first key that turns out to be something else", () => {
  setCustomKeys({ "t.todos": "G X" });
  const h = harness();
  assert.equal(h.press("G"), true, "held until the next key");
  assert.equal(h.press("X"), true);
  assert.deepEqual(h.sent, ["G", "T"], "the default sequence");
  h.sent.length = 0;
  assert.equal(h.press("G", 2000), true);
  assert.equal(h.press("E"), false, "not a sequence of the person's: E goes on");
  assert.deepEqual(h.sent, ["G"], "the held G is sent first, as it was");
  h.sent.length = 0;
  // The old default G T is stopped once G T is no key of anyone's.
  setCustomKeys({ "t.todos": "⇧T" });
  const h2 = harness();
  assert.equal(h2.press("G"), false, "G alone is still the start of other G keys");
  assert.equal(h2.press("T"), true, "…but G T is freed");
  assert.equal(h2.press("⇧T", 2000), true);
  assert.deepEqual(h2.sent, ["G", "T"]);
});

test("a page's own action keeps its key there when the global one moves away", () => {
  setCustomKeys({ "t.new": "N" });
  const inbox = harness({ where: ["inbox"] });
  assert.equal(inbox.press("C"), false, "C is still New mail in the Inbox");
  const home = harness();
  assert.equal(home.press("C"), true, "elsewhere C is freed");
  assert.equal(home.press("N"), true);
  assert.deepEqual(home.sent, ["C"]);
});

test("a global action given a page's key: the page keeps it there", () => {
  setCustomKeys({ "t.archive": "C" });
  const inbox = harness({ where: ["inbox"] });
  assert.equal(inbox.press("C"), false, "New mail in the Inbox");
  assert.deepEqual(inbox.sent, []);
});

test("in a text field only keys with ⌘/⌃/⌥ or actions made for a field change", () => {
  setCustomKeys({ "t.archive": "W", "t.palette": "⌘J", "reply.send": "⌘↵" });
  const h = harness({ typing: true, where: ["reply"] });
  assert.equal(h.press("W"), false, "a letter is text");
  assert.equal(h.press("⌘J"), true);
  assert.equal(h.press("↵"), true, "Send moved to ⌘↵: plain ↵ is a new line again (stopped here, the field adds it)");
  assert.equal(h.press("⌘↵"), true);
  assert.deepEqual(h.sent, ["⌘K", "↵"]);
});

test("recording: every key goes to Settings alone", () => {
  setCustomKeys({ "t.palette": "⌘J" });
  const h = harness();
  const got: string[] = [];
  h.remap.recording((e) => got.push(e.key));
  assert.equal(h.press("⌘J"), true);
  assert.deepEqual(h.sent, [], "no action runs while recording");
  assert.deepEqual(got, ["j"]);
  h.remap.recording(null);
});

test("Use it here gives G to All commands and clears every conflicting sequence", (t) => {
  const palette = actionById("tasks.palette")!;
  const { ask } = reassignKeys(palette, "G", {});
  assert.ok(ask);
  const { next } = reassignKeys(palette, "G", {}, ask.taken);
  assert.ok(next);
  assert.deepEqual(keysOf(actionById("tasks.todos")!, next), []);
  assert.deepEqual(keysOf(actionById("tasks.inbox")!, next), []);
  assert.deepEqual(keysOf(actionById("tasks.needs-you")!, next), ["⌘1"]);
  assert.deepEqual(clashes(palette, "G", next), []);

  t.after(() => setCustomKeys({}));
  setCustomKeys(next);
  const h = harness({ actions: KEYMAP });
  assert.equal(h.press("G"), true);
  assert.deepEqual(h.sent, ["⌘K"]);
});

test("taking G T clears G and the old G T, keeping G M and a page's own G", (t) => {
  const archive = LIST[1];
  const was = { "t.palette": "G", "t.new": "G M", "inbox.new": "G" };
  const taken = clashes(archive, "G T", was, LIST);
  const { next } = reassignKeys(archive, "G T", was, taken, LIST);
  assert.ok(next);
  assert.deepEqual(next, { ...was, "t.archive": "G T", "t.palette": "", "t.todos": "" });

  t.after(() => setCustomKeys({}));
  setCustomKeys(next);
  const h = harness();
  assert.equal(h.press("G"), true);
  assert.deepEqual(h.sent, []);
  assert.equal(h.press("T"), true);
  assert.deepEqual(h.sent, ["E"]);
  h.press("G");
  h.press("M");
  assert.deepEqual(h.sent, ["E", "C"]);
});

test("taking an exact match keeps the next alternative", () => {
  const archive = LIST[1];
  const taken = clashes(archive, "C", {}, LIST);
  const { next } = reassignKeys(archive, "C", {}, taken, LIST);
  assert.deepEqual(next, { "t.archive": "C", "t.new": "⌘N" });
});

test("Use it here keeps both New task defaults when restored before confirmation", () => {
  const palette = actionById("tasks.palette")!;
  const newTask = actionById("tasks.new")!;
  const before = withKeys(newTask, "G X", {});
  const taken = clashes(palette, "G", before);
  assert.ok(taken.includes(newTask));

  const restored = withKeys(newTask, null, before);
  const { next } = reassignKeys(palette, "G", restored, taken);
  assert.ok(next);
  assert.deepEqual(keysOf(newTask, next), newTask.keys);
  assert.deepEqual(clashes(palette, "G", next), []);
});

test("Use it here asks again when a new conflict replaces one in the prompt", () => {
  const palette = actionById("tasks.palette")!;
  const todos = actionById("tasks.todos")!;
  const newTask = actionById("tasks.new")!;
  const before = { "tasks.todos": "", "tasks.new": "G X" };
  const shown = clashes(palette, "G", before);
  assert.ok(shown.includes(newTask) && !shown.includes(todos));

  // Both actions went back to their defaults while the prompt was open.
  const restored = {};
  const pending = reassignKeys(palette, "G", restored, shown);
  assert.ok(pending.ask, "the number of conflicts stayed the same, but To-dos now needs confirmation");
  assert.equal(pending.next, undefined);
  assert.deepEqual(pending.ask.taken, clashes(palette, "G", restored));

  const { next } = reassignKeys(palette, "G", restored, pending.ask.taken);
  assert.ok(next);
  assert.deepEqual(keysOf(todos, next), []);
  assert.deepEqual(keysOf(newTask, next), newTask.keys);
  assert.deepEqual(clashes(palette, "G", next), []);
});

test("clashes, withKeys, shownKeys and the menu's map", () => {
  setCustomKeys({});
  const pal = LIST[0];
  assert.deepEqual(clashes(pal, "E", {}, LIST).map((a) => a.id), ["t.archive"]);
  assert.deepEqual(clashes(pal, "G", {}, LIST).map((a) => a.id), ["t.todos"], "a first step clashes with a sequence");
  assert.deepEqual(clashes(LIST[3], "C", {}, LIST).map((a) => a.id), [], "a page's own may share a key with a global one");
  assert.deepEqual(clashes(LIST[1], "C", {}, LIST).map((a) => a.id), ["t.new"]);
  assert.deepEqual(withKeys(pal, "⌘⇧J", {}), { "t.palette": "⇧⌘J" });
  assert.deepEqual(withKeys(pal, "⌘K", { "t.palette": "⌘J" }), {}, "the default again is no entry");
  assert.deepEqual(withKeys(pal, null, { "t.palette": "⌘J" }), {});
  assert.deepEqual(withKeys(pal, "", {}), { "t.palette": "" });
  assert.equal(typeof shownKeys("⌘K", {}), "string");
  assert.deepEqual(menuKeys({}), {});
});

test("flushing a held sequence prefix still blocks freed defaults", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    // 1. Rebound 2-step default sharing its first key (G T → G X): G T stays blocked on mismatch and after timeout flush.
    setCustomKeys({ "t.todos": "G X" });
    const h = harness();
    assert.equal(h.press("G"), true);
    assert.equal(h.press("T"), true, "freed G T must not leak after flushing held G");
    assert.deepEqual(h.sent, ["G"]);
    h.sent.length = 0;

    assert.equal(h.press("G", 2000), true);
    h.advance(900);
    t.mock.timers.tick(900);
    assert.deepEqual(h.sent, ["G"], "timeout flushes held G");
    assert.equal(h.press("T", 50), true, "freed G T stays blocked right after timeout-flushed G");

    // 2. Freed single-step default used as prefix of a custom sequence (E → E X, or E cleared + G T → E X).
    setCustomKeys({ "t.archive": "E X" });
    const h2 = harness();
    assert.equal(h2.press("E"), true);
    assert.equal(h2.press("J"), false, "non-matching key passes on");
    assert.deepEqual(h2.sent, [], "freed E is not flushed on mismatch");
    assert.equal(h2.press("E", 2000), true);
    h2.advance(900);
    t.mock.timers.tick(900);
    assert.deepEqual(h2.sent, [], "freed E is not flushed on timeout");
    assert.equal(h2.press("E", 2000), true);
    assert.equal(h2.press("X"), true);
    assert.deepEqual(h2.sent, ["E"], "matching E X still runs Archive");

    // 3. When a page action still owns the prefix key, flushing keeps working on that page only.
    setCustomKeys({ "t.new": "N", "t.todos": "C X" });
    const inbox = harness({ where: ["inbox"] });
    assert.equal(inbox.press("C"), true);
    assert.equal(inbox.press("J"), false);
    assert.deepEqual(inbox.sent, ["C"], "Inbox still uses C for New mail");
    const home = harness();
    assert.equal(home.press("C"), true);
    assert.equal(home.press("J"), false);
    assert.deepEqual(home.sent, [], "outside Inbox, freed C is suppressed on flush");

    // 4. Holding the second key of a freed 2-step sequence (G T → ⇧T, E → T X): flushing T within 900ms suppresses it.
    setCustomKeys({ "t.todos": "⇧T", "t.archive": "T X" });
    const h3 = harness();
    assert.equal(h3.press("G"), false);
    assert.equal(h3.press("T"), true, "T held for T X");
    assert.equal(h3.press("J"), false, "mismatch flushes held T, which completes freed G T");
    assert.deepEqual(h3.sent, [], "flushed T is suppressed so freed G T cannot fire");
  } finally {
    setCustomKeys({});
  }
});
