import { test } from "node:test";
import assert from "node:assert/strict";
import { commandOf, langOf, shellTokens } from "./shellblock.ts";

test("langOf reads marked's class", () => {
  assert.equal(langOf("language-bash"), "bash");
  assert.equal(langOf("hljs language-Shell"), "shell");
  assert.equal(langOf(""), "");
});

test("commandOf drops prompts and console output", () => {
  assert.equal(commandOf("npm test\n", "bash"), "npm test");
  assert.equal(commandOf("$ ls -la\nfile.txt\n$ pwd\n/home", "console"), "ls -la\npwd");
  assert.equal(commandOf("$ git status", "bash"), "git status");
  assert.equal(commandOf("only output", "console"), "only output");
});

test("commandOf keeps a prompted command's continuation lines and heredoc", () => {
  assert.equal(commandOf("$ docker run --rm \\\n    -p 8080:80 \\\n    nginx\n", "console"), "docker run --rm \\\n    -p 8080:80 \\\n    nginx");
  assert.equal(commandOf("$ curl -s https://example.com \\\n  -H 'a: b'\n{\"ok\":true}", "console"), "curl -s https://example.com \\\n  -H 'a: b'");
  assert.equal(commandOf("$ cat > a.txt <<'EOF'\nhello\n$ not a prompt\nEOF\n$ wc -l a.txt\n1 a.txt", "console"), "cat > a.txt <<'EOF'\nhello\n$ not a prompt\nEOF\nwc -l a.txt");
  // An escaped backslash ends the command; a here-string and a shift start no heredoc.
  assert.equal(commandOf("$ echo a\\\\\nout", "console"), "echo a\\\\");
  assert.equal(commandOf("$ cat <<< hi\nhi\n$ echo $((1<<2))\n4", "console"), "cat <<< hi\necho $((1<<2))");
  // A "#" in quotes or inside a word starts no comment, so the heredoc after it is still the command's.
  assert.equal(commandOf("$ gh issue create --title 'Fix #12' --body-file - <<'EOF'\nThe body\nEOF\nhttps://github.com/o/r/issues/13", "console"), "gh issue create --title 'Fix #12' --body-file - <<'EOF'\nThe body\nEOF");
  assert.equal(commandOf("$ curl -d @- https://example.com/api#v2 <<EOF\n{}\nEOF\nok", "console"), "curl -d @- https://example.com/api#v2 <<EOF\n{}\nEOF");
  // A comment's "<<" or "\\" starts nothing.
  assert.equal(commandOf("$ make # then <<EOF\nbuilt\n$ ls # see \\\nMakefile", "console"), "make # then <<EOF\nls # see \\");
});

test("shellTokens colors program, sudo, flags, strings, operators and comments", () => {
  const k = (l: string) => shellTokens(l).filter((t) => t.k).map((t) => `${t.k}:${t.t}`);
  assert.deepEqual(k("sudo xcode-select -s /Applications/Xcode.app"), ["sudo:sudo", "cmd:xcode-select", "flag:-s"]);
  assert.deepEqual(k('FOO=1 git commit -m "fix it" && npm test # run'), ["var:FOO=1", "cmd:git", "flag:-m", 'str:"fix it"', "op:&&", "cmd:npm", "com:# run"]);
  assert.equal(shellTokens("a  b").map((t) => t.t).join(""), "a  b");
});
