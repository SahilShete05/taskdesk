/** Shell command blocks in chat messages (like Claude's): a ```bash (sh, shell, zsh, console) block gets a Run button
 *  next to Copy that runs it in the app's terminal, and light colors (the program, flags, strings, comments). Pure;
 *  tested in shellblock.test.ts. */

export const SHELL_LANGS = new Set(["bash", "sh", "shell", "zsh", "console", "terminal"]);

/** The language of a `<code>` element's class ("language-bash" → "bash"). */
export const langOf = (cls: string | null | undefined) => /(?:^|\s)language-([\w-]+)/.exec(cls ?? "")?.[1]?.toLowerCase() ?? "";

/** A command line without its comment: a `#` that starts a word, outside quotes (`echo '#1' # note` keeps `'#1'`; a
 *  `#` inside a word, as in a link's `/#top` or `${#list[@]}`, starts none). */
const code = (line: string) =>
  shellTokens(line)
    .filter((x) => x.k !== "com")
    .map((x) => x.t)
    .join("");
/** Whether a command line goes on in the next one: it ends in an unescaped `\` (one in a comment ends nothing). */
const continues = (line: string) => (/\\+$/.exec(code(line))?.[0].length ?? 0) % 2 === 1;
/** The end word of a heredoc a command line starts (`cat <<'EOF'`, `<<-END`), if any; not a `<<<` string or `1<<2`. */
const heredocEnd = (line: string) => /(?<!<)<<(?!<)-?\s*(['"]?)([A-Za-z_][\w.-]*)\1/.exec(code(line))?.[2];

/** The command to run from a block's text: `$ ` prompts dropped; when some lines have a prompt, only those count (the
 *  rest is output), together with the lines that belong to a prompted command: those after a line ending in `\` and
 *  a heredoc's body up to its end word. Empty when nothing is left. */
export function commandOf(text: string, lang: string): string {
  const lines = text.replace(/\n$/, "").split("\n");
  void lang;
  if (!lines.some((l) => /^\s*\$ /.test(l))) return lines.join("\n").trim();
  const kept: string[] = [];
  let more = false;
  let until: string | undefined;
  for (const l of lines) {
    if (until !== undefined) {
      kept.push(l);
      if (l.trim() === until) until = undefined;
      continue;
    }
    if (more || /^\s*\$ /.test(l)) {
      const line = more ? l : l.replace(/^\s*\$ /, "");
      kept.push(line);
      more = continues(line);
      until = heredocEnd(line);
    }
  }
  return kept.join("\n").trim();
}

export type ShellTok = { t: string; k?: "cmd" | "sudo" | "flag" | "str" | "var" | "com" | "op" };

/** Splits one line into colored parts: the first word of each command (after sudo/env), flags, quoted strings,
 *  $VARS, comments and the operators | && ; >. */
export function shellTokens(line: string): ShellTok[] {
  const out: ShellTok[] = [];
  const re = /(\s+)|(#.*$)|('(?:[^'\\]|\\.)*'?|"(?:[^"\\]|\\.)*"?)|(\|\||&&|[|;&]|>>?|<)|(\$\{?\w+\}?)|([^\s|;&<>'"]+)/g;
  let start = true;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const [s, ws, com, str, op, v, word] = m;
    if (ws) out.push({ t: s });
    else if (com) out.push({ t: s, k: "com" });
    else if (str) (out.push({ t: s, k: "str" }), (start = false));
    else if (op) (out.push({ t: s, k: "op" }), (start = true));
    else if (v) (out.push({ t: s, k: "var" }), (start = false));
    else if (word) {
      if (start && /^(sudo|env|time|exec|nohup)$/.test(word)) out.push({ t: s, k: "sudo" });
      else if (start && /^\w+=/.test(word)) out.push({ t: s, k: "var" });
      else if (start) (out.push({ t: s, k: "cmd" }), (start = false));
      else out.push({ t: s, k: /^--?[\w-]/.test(word) ? "flag" : undefined });
    }
  }
  return out;
}
