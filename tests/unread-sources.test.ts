import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_OK } from "../src/cli.js";
import { PREPROCESSOR_FILE_EXTENSIONS } from "../src/styleblocks.js";
import { run } from "./run.js";

const CLEAN = ":root { --a: #fff; }\n.x { color: var(--a); }\n";
const PCSS = ":root{--bg:#fff;--muted:#fff}\n[data-theme=dark]{--bg:#111}\n";
const NOTE = (n: number): string =>
  `themeguard: ${n} stylesheet source ${n === 1 ? "file" : "files"} not read ` +
  "(directory discovery reads *.css and .vue/.svelte/.astro only; name a file to audit it)";

let root: string;
let counter = 0;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "themeguard-unread-"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const dir = join(root, `t${counter++}`, "src");
  mkdirSync(dir, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

describe("undiscovered stylesheet source disclosure", () => {
  it("names .pcss and .scss beside a .css, leaving stdout and exit code untouched", () => {
    const dir = tree({ "ok.css": CLEAN, "tokens.pcss": PCSS, "tokens.scss": "$a: 1;\n" });
    const r = run(dir);
    expect(r.code).toBe(EXIT_OK);
    const cleanDir = tree({ "ok.css": CLEAN });
    const plain = run(cleanDir);
    expect(r.stdout.replaceAll(dir, "D")).toBe(plain.stdout.replaceAll(cleanDir, "D"));
    expect(r.err).toEqual([NOTE(2), `  ${join(dir, "tokens.scss")}`, `  ${join(dir, "tokens.pcss")}`]);
  });

  it("prints nothing for a directory without such files (stderr and --json)", () => {
    const dir = tree({ "ok.css": CLEAN });
    expect(run(dir).err).toEqual([]);
    const json = run("--json", dir);
    expect(json.err).toEqual([]);
    expect(json.out.join("\n")).not.toMatch(/unreadSources/);
  });

  it("does not list a file under an exclude, and does not count it as excluded", () => {
    const dir = tree({
      "ok.css": CLEAN,
      "tokens/tokens.pcss": PCSS,
      "themeguard.config.json": JSON.stringify({ exclude: ["tokens"] }),
    });
    const r = run(dir);
    expect(r.stderr).not.toMatch(/not read/);
    expect(r.stderr).not.toMatch(/tokens\.pcss/);
    expect(run("--json", dir).out.join("\n")).not.toMatch(/unreadSources/);
  });

  it("drops a file an audited entry imports, keeps an un-imported sibling", () => {
    const dir = tree({
      "entry.css": '@import "./tokens.scss";\n' + CLEAN,
      "tokens.scss": ":root { --b: #eee; }\n",
      "other.scss": "$a: 1;\n",
    });
    const r = run(dir);
    expect(r.stderr).toContain(NOTE(1));
    expect(r.stderr).toContain(join(dir, "other.scss"));
    expect(r.stderr).not.toContain(join(dir, "tokens.scss"));
  });

  it("drops a file imported by a NAMED entry inside the directory, keeps the others", () => {
    const dir = tree({
      "ok.css": CLEAN,
      "named.css": '@import "./tokens.scss";\n' + CLEAN,
      "tokens.scss": ":root { --b: #eee; }\n",
      "other.scss": "$a: 1;\n",
    });
    const r = run(dir, join(dir, "named.css"));
    expect(r.stderr).toContain(NOTE(1));
    expect(r.stderr).toContain(join(dir, "other.scss"));
    expect(r.stderr).not.toContain(join(dir, "tokens.scss"));
    const json = run("--json", dir, join(dir, "named.css"));
    const record = json.out.map((l) => JSON.parse(l)).find((o) => "unreadSources" in o);
    expect(record.unreadSources).toEqual([{ path: join(dir, "other.scss") }]);
  });

  it("drops a file imported by a NAMED entry outside the directory", () => {
    const dir = tree({
      "ok.css": CLEAN,
      "tokens.scss": ":root { --b: #eee; }\n",
      "other.scss": "$a: 1;\n",
    });
    const outside = join(dirname(dir), "named.css");
    writeFileSync(outside, '@import "./src/tokens.scss";\n' + CLEAN);
    const r = run(dir, outside);
    expect(r.stderr).toContain(NOTE(1));
    expect(r.stderr).toContain(join(dir, "other.scss"));
    expect(r.stderr).not.toContain(join(dir, "tokens.scss"));
  });

  it("audits a named .pcss and does not list it", () => {
    const dir = tree({ "ok.css": CLEAN, "tokens.pcss": PCSS });
    const r = run(dir, join(dir, "tokens.pcss"));
    expect(r.stderr).not.toContain("tokens.pcss");
  });

  it("caps the stderr list at 20 but not the --json record", () => {
    const files: Record<string, string> = { "ok.css": CLEAN };
    for (let i = 0; i < 21; i++) files[`t${String(i).padStart(2, "0")}.scss`] = "$a: 1;\n";
    const dir = tree(files);
    const r = run(dir);
    expect(r.err).toHaveLength(1 + 20 + 1);
    expect(r.err.at(-1)).toBe("  and 1 more");
    const record = JSON.parse(run("--json", dir).out.at(-1) as string) as { unreadSources: { path: string }[] };
    expect(record.unreadSources).toHaveLength(21);
  });

  it("derives the extension set from PREPROCESSOR_FILE_EXTENSIONS", () => {
    const files: Record<string, string> = { "ok.css": CLEAN };
    for (const ext of PREPROCESSOR_FILE_EXTENSIONS) files[`x${ext}`] = "";
    const dir = tree(files);
    const record = JSON.parse(run("--json", dir).out.at(-1) as string) as { unreadSources: { path: string }[] };
    expect(record.unreadSources).toHaveLength(PREPROCESSOR_FILE_EXTENSIONS.length);
    for (const ext of PREPROCESSOR_FILE_EXTENSIONS) {
      expect(record.unreadSources.some((u) => u.path.endsWith(`x${ext}`))).toBe(true);
    }
  });

  it("lists preprocessor kinds before .pcss/.postcss, and emits no annotation under --github", () => {
    const dir = tree({ "ok.css": CLEAN, "a.pcss": PCSS, "b.postcss": PCSS, "z.less": "" });
    const record = JSON.parse(run("--json", dir).out.at(-1) as string) as { unreadSources: { path: string }[] };
    expect(record.unreadSources.map((u) => u.path.slice(dir.length + 1))).toEqual(["z.less", "a.pcss", "b.postcss"]);
    const gh = run("--github", dir);
    expect(gh.stdout).not.toMatch(/::warning/);
    expect(gh.stdout).not.toMatch(/tokens|a\.pcss/);
    expect(gh.stderr).toContain(NOTE(3));
  });
});
