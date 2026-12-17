import test from "node:test";
import assert from "node:assert/strict";
import { firstName, formatAddr, linkify, matchLabels, proxyCss, parseAddrs, recipientsLine, replyRecipients, styledHtml, trimText } from "./mailview.ts";

test("parseAddrs keeps quoted commas and bare addresses", () => {
  assert.deepEqual(parseAddrs('"Stecher, Stefanie - LBV" <s@example.com>, jakob@example.com'), [
    { name: "Stecher, Stefanie - LBV", email: "s@example.com" },
    { name: "", email: "jakob@example.com" },
  ]);
});

test("parseAddrs: a semicolon separates, a group gives its members, formatAddr quotes what would split (#3037)", () => {
  assert.deepEqual(parseAddrs('a@example.com; "Doe; Max" <max@example.com>;').map((a) => a.email), ["a@example.com", "max@example.com"]);
  assert.deepEqual(parseAddrs("undisclosed-recipients:;"), []);
  assert.deepEqual(parseAddrs('Team: a@example.com, "Weber: Jo" <jo@example.com>;').map((a) => [a.name, a.email]), [["", "a@example.com"], ["Weber: Jo", "jo@example.com"]]);
  for (const name of ["Doe; Max", "Support: Acme"]) assert.deepEqual(parseAddrs(formatAddr({ name, email: "x@example.com" })), [{ name, email: "x@example.com" }]);
  assert.deepEqual(replyRecipients("Jane <jane@example.com>", "undisclosed-recipients:;", undefined, ["me@example.com"], true), { to: "Jane <jane@example.com>", cc: "" });
});

test("parseAddrs reads a quoted name with escaped quotes (a nickname)", () => {
  assert.deepEqual(parseAddrs(String.raw`"Robert \"Bob\" Smith" <bob@example.com>, Jane <jane@example.com>`), [
    { name: 'Robert "Bob" Smith', email: "bob@example.com" },
    { name: "Jane", email: "jane@example.com" },
  ]);
  assert.deepEqual(parseAddrs('"Jane <jane@example.com>'), [{ name: "Jane", email: "jane@example.com" }]);
});

test("recipientsLine: first names, me last, like Superhuman", () => {
  const to = '"Stecher, Stefanie - LBV-Unternehmensberatungsdienste" <s@example.com>, Reiner Oslislo <r@example.com>';
  assert.equal(recipientsLine(to, "Me Person <me@example.com>", ["me@example.com"], "Me"), "Stefanie, Reiner & Me");
  assert.equal(recipientsLine("jane.doe@example.com", undefined, [], "Me"), "Jane");
  assert.equal(firstName({ name: "", email: "support@example.com" }), "Support");
});

test("trimText folds the tail after the sign-off and drops cid lines", () => {
  const t = "Guten Morgen,\n\nbitte prüfen.\n\nViele Grüße\n\n*Jakob*Founding Engineer, Example GmbH\nStraße 1\n[cid:image007.png@01DD]";
  assert.deepEqual(trimText(t), { body: "Guten Morgen,\n\nbitte prüfen.\n\nViele Grüße", rest: "*Jakob*Founding Engineer, Example GmbH\nStraße 1" });
  assert.deepEqual(trimText("Danke\nGruß Reiner\n\nReiner Example | Example AG\nTel. +49 30 0"), { body: "Danke\nGruß Reiner", rest: "Reiner Example | Example AG\nTel. +49 30 0" });
  assert.equal(trimText("Hi\nThanks for everything here\nok\nx").rest, "");
  assert.deepEqual(trimText("Just a line"), { body: "Just a line", rest: "" });
  // A sign-off as the very last line folds nothing; "-- " starts a signature.
  assert.equal(trimText("Hello there, all good.\nThanks!").rest, "");
  assert.equal(trimText("Hi\nok\n-- \nJane\n+49 1").rest, "-- \nJane\n+49 1");
});

test("trimText keeps a message that goes on after its thanks", () => {
  for (const next of ["Could you send me the signed contract by Friday?", "Kannst du mir den Vertrag bis Freitag schicken?", "One more thing: the meeting moved to\n3pm.\n\nSam", "See attached.", "Can you call me"]) {
    const t = `Hi Max,\n\nThanks!\n\n${next}`;
    assert.deepEqual(trimText(t), { body: t, rest: "" });
  }
  // A name, a title, a company, a phone's footer or a quote still folds, also with a footer in full sentences below it.
  for (const tail of ["Sam", "Jane Doe, Ph.D.", "Acme Inc.", "Dr. Jane Doe, Head of Sales", "Jane Doe | e: jane@example.com | w: example.com | t: +1 555 0100", "Sent from my iPhone", "> could you send it by Friday?", "Jane Doe\nAcme Inc\n\nThis mail is confidential and meant for you only."]) {
    assert.equal(trimText(`Hi Max,\n\nsee below.\n\nThanks,\n${tail}`).rest, tail);
  }
});

test("linkify: Outlook mailto mentions become names, URLs and addresses links", () => {
  const s = linkify("Hallo @Jakob Hölterhoff<mailto:j@example.com> und see https://example.com/x. or a@example.com");
  assert.deepEqual(s.filter((x) => x.href).map((x) => [x.text, x.href]), [
    ["Jakob Hölterhoff", "mailto:j@example.com"],
    ["https://example.com/x", "https://example.com/x"],
    ["a@example.com", "mailto:a@example.com"],
  ]);
  assert.equal(s.map((x) => x.text).join(""), "Hallo @Jakob Hölterhoff und see https://example.com/x. or a@example.com");
  assert.deepEqual(linkify("Click here<https://example.com>").map((x) => x.text), ["Click ", "here"]);
});

test("linkify: brackets that belong to an address stay in it, the ones around it do not", () => {
  const links = (text: string) => linkify(text).filter((x) => x.href).map((x) => x.href);
  const wiki = "https://en.wikipedia.org/wiki/Mercury_(planet)";
  for (const text of [wiki, `See ${wiki}.`, `(see ${wiki})`]) assert.deepEqual(links(text), [wiki], text);
  assert.deepEqual(links("(https://example.com/x)"), ["https://example.com/x"]);
});

test("linkify: an apostrophe inside an address stays in it, one around it does not", () => {
  const links = (text: string) => linkify(text).filter((x) => x.href).map((x) => x.href);
  assert.deepEqual(links("Write to sean.o'brien@example.com please"), ["mailto:sean.o'brien@example.com"]);
  assert.deepEqual(links("D'Angelo: d'angelo@example.com."), ["mailto:d'angelo@example.com"]);
  assert.deepEqual(links("'jane@example.com'"), ["mailto:jane@example.com"]);
  assert.deepEqual(links("it's jane@example.com"), ["mailto:jane@example.com"]);
  assert.equal(linkify("Write to sean.o'brien@example.com please").map((x) => x.text).join(""), "Write to sean.o'brien@example.com please");
});

test("replyRecipients: Reply goes to the sender, Reply all adds the others, never me", () => {
  const r = replyRecipients("Jane <jane@example.com>", "me@example.com, Max <max@example.com>", "team@example.com", ["me@example.com"], true);
  assert.deepEqual(r, { to: "Jane <jane@example.com>", cc: "Max <max@example.com>, team@example.com" });
  assert.equal(replyRecipients("a@example.com", '"Doe, Max" <max@example.com>', undefined, [], true).cc, '"Doe, Max" <max@example.com>');
  assert.deepEqual(replyRecipients("Jane <jane@example.com>", "me@example.com, max@example.com", undefined, ["me@example.com"], false), { to: "Jane <jane@example.com>", cc: "" });
  assert.equal(replyRecipients("Me <me@example.com>", "jane@example.com", undefined, ["me@example.com"], false).to, "jane@example.com");
});

test("replyRecipients: a Reply-To (a mailing list, a notification's reply address) is where the reply goes, as the send does", () => {
  const gh = "GitHub <notifications@github.com>";
  const rt = "acme/app <reply+abc@reply.github.com>";
  assert.deepEqual(replyRecipients(gh, "acme/app <app@noreply.github.com>", "Me <me@example.com>", ["me@example.com"], false, rt), { to: "acme/app <reply+abc@reply.github.com>", cc: "" });
  // Reply all: the others in Cc, the From that the Reply-To stands for is not added.
  assert.deepEqual(replyRecipients("Jane <jane@example.com>", "me@example.com, max@example.com", undefined, ["me@example.com"], true, "list@example.com"), { to: "list@example.com", cc: "max@example.com" });
  // A Reply-To that is only me: my own message, its recipients again (gmailReply does the same).
  assert.equal(replyRecipients("Jane <jane@example.com>", "max@example.com", undefined, ["me@example.com"], false, "me@example.com").to, "max@example.com");
  // No or an empty Reply-To: the From, as before.
  assert.equal(replyRecipients("Jane <jane@example.com>", "me@example.com", undefined, ["me@example.com"], false, "").to, "Jane <jane@example.com>");
});

test("styledHtml tells newsletters from plain mail", () => {
  assert.equal(styledHtml('<table width="600" bgcolor="#fff">'), true);
  assert.equal(styledHtml("<div dir=ltr>Hi<br>there</div>"), false);
});

test("proxyCss: remote url()s through Taskdesk, unknown ones emptied; matchLabels: every word, any order", () => {
  const via = (u: string) => (u === "https://example.com/a.png" ? "/mailimg/s/a" : null);
  assert.equal(proxyCss(`div{background:url('https://example.com/a.png') no-repeat}`, via), `div{background:url("/mailimg/s/a") no-repeat}`);
  assert.equal(proxyCss(`background-image: url( "http://tracker.example/p.gif" )`, via), "background-image: none");
  assert.equal(proxyCss("background:url(data:image/png;base64,AA==)", via), "background:url(data:image/png;base64,AA==)");
  const all = [{ id: "Label_1", name: "Kunden/Offen" }, { id: "Label_2", name: "Rechnungen" }];
  assert.deepEqual(matchLabels(all, "offen kun").map((l) => l.id), ["Label_1"]);
  assert.deepEqual(matchLabels(all, "").length, 2);
  assert.deepEqual(matchLabels([{ id: "a", name: "Contracts" }, { id: "b", name: "Travel" }], "tra").map((l) => l.id), ["b", "a"]);
  const accented = [{ id: "f", name: "Facturación" }, { id: "m", name: "Kunden/Müller" }];
  assert.deepEqual(matchLabels(accented, "facturacion").map((l) => l.id), ["f"], "typed without accents");
  assert.deepEqual(matchLabels(accented, "FACTURACIÓN").map((l) => l.id), ["f"], "typed with accents");
  assert.deepEqual(matchLabels(accented, "muller kun").map((l) => l.id), ["m"]);
});
