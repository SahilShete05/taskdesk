import assert from "node:assert/strict";
import { test } from "node:test";
import { addRecipients, cleanSnippet, fillSnippet, firstNameOf, fullNameOf, insertAt, matchSnippets, nextField, triggerAt, varsFor, varsIn } from "./snippets.ts";

test("firstNameOf / fullNameOf: from how a mail names a person", () => {
  assert.equal(firstNameOf("Jane Doe <jane@example.com>"), "Jane");
  assert.equal(firstNameOf('"Doe, Jane" <jane@example.com>'), "Jane");
  assert.equal(firstNameOf("jane.doe@example.com"), "Jane");
  assert.equal(firstNameOf("info@example.com"), "");
  assert.equal(firstNameOf("noreply@example.com"), "");
  assert.equal(firstNameOf("no-reply@example.com"), "");
  assert.equal(firstNameOf("do-not-reply@example.com"), "");
  assert.equal(firstNameOf("nora.smith@example.com"), "Nora");
  assert.equal(firstNameOf("Bob"), "Bob");
  assert.equal(firstNameOf("Ana Lima"), "Ana");
  assert.equal(fullNameOf("Ana Lima"), "Ana Lima");
  assert.equal(fullNameOf('"Doe, Jane" <jane@example.com>'), "Jane Doe");
  assert.equal(fullNameOf("Ana Lima <ana@example.com>"), "Ana Lima");
});

test("varsFor: the first recipient, the person's name, the date", () => {
  const v = varsFor("Ana Lima <ana@example.com>, bo@example.com", "Sam Lee", new Date(2026, 11, 10), "en-US");
  assert.deepEqual(v, { date: "December 10, 2026", my_name: "Sam Lee", first_name: "Ana", name: "Ana Lima" });
  assert.deepEqual(Object.keys(varsFor("", "", new Date(2026, 0, 1), "en-US")), ["date"]);
});

test("fillSnippet: known variables filled, fields and unknown ones stay, case-insensitive", () => {
  const r = fillSnippet({ body: "Hi {first_name},\n\nWe meet {Day} at {time}. {first_name}, see you!\n{my_name}", subject: "{company} x {my_name}" }, { first_name: "Ana", my_name: "Sam" });
  assert.equal(r.body, "Hi Ana,\n\nWe meet {Day} at {time}. Ana, see you!\nSam");
  assert.equal(r.subject, "{company} x Sam");
  assert.deepEqual(r.fields, ["day", "time"]);
  // A variable without a value is a field like any other.
  assert.deepEqual(fillSnippet({ body: "Hi {first_name}" }, {}).fields, ["first_name"]);
  assert.deepEqual(varsIn("{a} {b} {a} {not a var} {}"), ["a", "b"]);
});

test("nextField: forward with wrap-around, back, none left", () => {
  const t = "A {x} B {y} C {x}";
  assert.deepEqual(nextField(t, 0, ["x", "y"]), [2, 5]);
  assert.deepEqual(nextField(t, 5, ["x", "y"]), [8, 11]);
  assert.deepEqual(nextField(t, 16, ["x", "y"]), [2, 5]);
  assert.deepEqual(nextField(t, 8, ["x", "y"], true), [2, 5]);
  assert.deepEqual(nextField(t, 0, ["x", "y"], true), [14, 17]);
  assert.equal(nextField("done", 0, ["x"]), null);
  assert.equal(nextField(t, 0, []), null);
});

test("triggerAt: ';' at a word's start before the cursor", () => {
  assert.deepEqual(triggerAt(";thx", 4), { start: 0, query: "thx" });
  assert.deepEqual(triggerAt("Hi ;fo", 6), { start: 3, query: "fo" });
  assert.deepEqual(triggerAt("Hi ;", 4), { start: 3, query: "" });
  assert.equal(triggerAt("a;b", 3), null, "inside a word");
  assert.equal(triggerAt("Hi ;fo bar", 10), null, "a space ended it");
  assert.equal(triggerAt("Hi ;fo", 5)?.query, "f");
});

test("matchSnippets: name start, word start, fuzzy letters, then the text", () => {
  const all = [
    { name: "Follow-up", body: "Just checking in" },
    { name: "Intro call", body: "Happy to talk" },
    { name: "Thanks", body: "Thank you for the follow up" },
    { name: "Pricing", body: "Our plans" },
  ];
  assert.deepEqual(matchSnippets(all, "").map((s) => s.name), ["Follow-up", "Intro call", "Pricing", "Thanks"]);
  assert.deepEqual(matchSnippets(all, "fo").map((s) => s.name), ["Follow-up", "Thanks"]);
  assert.deepEqual(matchSnippets(all, "call").map((s) => s.name), ["Intro call"]);
  assert.deepEqual(matchSnippets(all, "fup").map((s) => s.name), ["Follow-up"]);
  assert.deepEqual(matchSnippets(all, "plans").map((s) => s.name), ["Pricing"]);
  assert.deepEqual(matchSnippets(all, "zzz"), []);
});

test("matchSnippets: accents do not count, in the name, the subject and the text", () => {
  const all = [
    { name: "Cotización", body: "Adjunto el precio" },
    { name: "Intro", subject: "Reunión", body: "Hola" },
    { name: "Thanks", body: "À bientôt" },
  ];
  assert.deepEqual(matchSnippets(all, "cotizacion").map((s) => s.name), ["Cotización"]);
  assert.deepEqual(matchSnippets(all, "cotización").map((s) => s.name), ["Cotización"]);
  assert.deepEqual(matchSnippets(all, "reunion").map((s) => s.name), ["Intro"]);
  assert.deepEqual(matchSnippets(all, "bientot").map((s) => s.name), ["Thanks"]);
});

test("addRecipients: each address once, the field's own first", () => {
  assert.equal(addRecipients("", "Ana <ana@example.com>"), "Ana <ana@example.com>");
  assert.equal(addRecipients("ana@example.com, ", "Ana <ana@example.com>, bo@example.com"), "ana@example.com, bo@example.com");
  assert.equal(addRecipients("x@example.com", undefined), "x@example.com");
});

test("insertAt: replaces the typed ';name' and puts the cursor after the text", () => {
  assert.deepEqual(insertAt("Hi ;th!", 3, 6, "Thanks"), { text: "Hi Thanks!", caret: 9 });
});

test("cleanSnippet: a name and some text; too long is refused, never cut; no line breaks in headers", () => {
  assert.deepEqual(cleanSnippet({ name: "  Thanks  ", body: "Thank you\r\n" }, "s1", 5), { snippet: { id: "s1", name: "Thanks", body: "Thank you\n", at: 5 } });
  assert.deepEqual(cleanSnippet({ name: "x", body: "y", subject: "a\nb", to: "a@example.com,\n", cc: "", bcc: " " }, "s2", 1), { snippet: { id: "s2", name: "x", body: "y", subject: "a b", to: "a@example.com", at: 1 } });
  assert.match((cleanSnippet({ body: "x" }, "s") as { error: string }).error, /name/);
  assert.match((cleanSnippet({ name: "x" }, "s") as { error: string }).error, /no text/);
  assert.match((cleanSnippet({ name: "x", body: "y".repeat(20_001) }, "s") as { error: string }).error, /too long/);
  assert.match((cleanSnippet({ name: "x", body: 3 }, "s") as { error: string }).error, /text/);
  assert.match((cleanSnippet({ name: "x", body: "y", to: "a".repeat(2001) }, "s") as { error: string }).error, /too long/);
});

test("firstNameOf / fullNameOf: titles and degrees are not the name", () => {
  for (const [who, first] of [
    ["Dr. Jane Smith <jane@example.com>", "Jane"],
    ["Prof. Dr. Hans Weber <hw@example.com>", "Hans"],
    ["Mr John Doe <j@example.com>", "John"],
    ["Frau Anna Berg <a@example.com>", "Anna"],
    ["Drew Barry <d@example.com>", "Drew"],
    ['"Jane Doe, PhD" <jane@example.com>', "Jane"],
    ['"John Smith, MBA" <js@example.com>', "John"],
    ['"Doe, Jane, PhD" <jane@example.com>', "Jane"],
    ['"Doe, Dr. Jane" <jane@example.com>', "Jane"],
  ]) assert.equal(firstNameOf(who), first, who);
  assert.equal(fullNameOf('"Jane Doe, PhD" <jane@example.com>'), "Jane Doe");
  assert.equal(fullNameOf('"Doe, Jane, PhD" <jane@example.com>'), "Jane Doe");
});

test("firstNameOf: Portuguese, Spanish, French and Italian titles are not the name (#3803)", () => {
  for (const [who, first] of [
    ['"Sr. João Silva" <j@example.com>', "João"],
    ['"Sra. Maria Souza" <m@example.com>', "Maria"],
    ['"Srta. Lucía Pérez" <l@example.com>', "Lucía"],
    ['"Dra. Ana Lima" <a@example.com>', "Ana"],
    ['"Profa. Beatriz Rocha" <b@example.com>', "Beatriz"],
    ['"Prof.ª Carla Dias" <c@example.com>', "Carla"],
    ['"Eng. Paulo Reis" <p@example.com>', "Paulo"],
    ['"Eng.ª Rita Matos" <r@example.com>', "Rita"],
    ['"Doña Carmen Ruiz" <c@example.com>', "Carmen"],
    ['"Mme Claire Dubois" <c@example.com>', "Claire"],
    ['"Mlle Julie Martin" <j@example.com>', "Julie"],
    ['"Dott.ssa Giulia Romano" <g@example.com>', "Giulia"],
    ['"Ing. Marco Bruno" <m@example.com>', "Marco"],
    ['"Sig.ra Laura Bianchi" <l@example.com>', "Laura"],
    ['"Sig. Mario Rossi" <m@example.com>', "Mario"],
    // A title and a surname only: the surname, as "Dr. Smith" already gives "Smith".
    ['"Sig.ra Bianchi" <l@example.com>', "Bianchi"],
    ['"Silva, Sr. João" <j@example.com>', "João"],
    ["SR. JOÃO SILVA <j@example.com>", "JOÃO"],
  ]) assert.equal(firstNameOf(who), first, who);
});

test("firstNameOf: names starting like titles and bare titles (#3803)", () => {
  for (const [who, first] of [
    ["Don Smith <don@example.com>", "Don"],
    ["Don Michael Smith <don@example.com>", "Don"],
    ["Sig Hansen <sig@example.com>", "Sig"],
    // Names that only start like a title.
    ["Sarah Lee <s@example.com>", "Sarah"],
    ["Ingrid Berg <i@example.com>", "Ingrid"],
    ["Engel Torres <e@example.com>", "Engel"],
    ["Donna Reed <d@example.com>", "Donna"],
    ["Marta Silva <m@example.com>", "Marta"],
    // Eng, Ing and Sig are titles only with the dot.
    ["Eng Lee <e@example.com>", "Eng"],
    ["Ing Berg <i@example.com>", "Ing"],
    // A title alone: the first name comes from the address.
    ['"Sra." <maria.souza@example.com>', "Maria"],
    ['"Dra." <info@example.com>', ""],
    ['"Sig.ra" <laura.bianchi@example.com>', "Laura"],
  ]) assert.equal(firstNameOf(who), first, who);
});