import { describe, expect, it } from "vitest";
import { parseStylesheet } from "../src/parse.js";
import { resolveCss } from "../src/resolve.js";
import { loadStylesheet } from "../src/load.js";
import { unresolvedReferenceRule } from "../src/rules/unresolved-reference.js";
import { run, runSheet, writeSheet } from "./run.js";

/**
 * The structural scan must never lose the thread of a sheet silently. Before
 * these cases, a backslash OUTSIDE a string was not an escape: Tailwind's
 * `.before\:content-\[\'\'\]` class selector — an escaped quote pair — read as
 * an opening quote that swallowed the rest of the sheet, so scope registration
 * froze mid-file (12 scopes in a 468 KB bundle) while the same text kept being
 * scanned for var() uses, and every token declared past the freeze was reported
 * "no scope in this stylesheet declares it". The CSS if() function, whose
 * branches are separated by a `;` inside parentheses, rode the same scan and is
 * pinned beside it; a stray `}` and a sheet that is genuinely unparseable are
 * disclosed instead of audited as if they were whole.
 */

const IF_DECL = "scrollbar-gutter:if(style(--page-has-scroll: 1): var(--gutter,unset); else: unset)";
const selectors = (css: string): string[] => parseStylesheet(css).scopes.map((s) => s.selector);

describe("a backslash outside a string is an escape", () => {
  const TAILWIND = ".before\\:content-\\[\\'\\'\\]:before{--tw-content:\"\";content:var(--tw-content)}";

  it("registers every scope after an escaped-quote class selector", () => {
    const css = `${TAILWIND}.later{--late:#123}:root{--root:#456}`;
    expect(selectors(css)).toEqual([".before\\:content-\\[\\'\\'\\]:before", ".later", ":root"]);
    expect(parseStylesheet(css).unparsed).toBeUndefined();
  });

  it("registers scopes after a SINGLE escaped quote, which no balanced pair could mask", () => {
    const css = `.a\\'b{--a:#111}.later{--late:#123}`;
    expect(selectors(css)).toEqual([".a\\'b", ".later"]);
  });

  it("keeps an escaped brace out of the block structure", () => {
    const css = `.a\\{b{--a:#111}.later{--late:#123}`;
    expect(selectors(css)).toEqual([".a\\{b", ".later"]);
  });

  it("collects the var() use and the declaration from the same region", () => {
    const sheet = parseStylesheet(`${TAILWIND}.use{color:var(--late)}:root{--late:#123}`);
    expect(sheet.references.map((r) => r.name)).toEqual(["--tw-content", "--late"]);
    expect(sheet.scopes.some((s) => s.declarations.some((d) => d.name === "--late"))).toBe(true);
  });

  it("does not report a token declared after the escaped selector as unresolved", () => {
    // The use precedes the escaped selector and the declaration follows it:
    // the freeze kept the use and lost the declaration, the asymmetry that
    // minted the false finding.
    const css = `.use{color:var(--late)}${TAILWIND}:root{--late:#123}`;
    const names = unresolvedReferenceRule(resolveCss(css)).flatMap((f) => f.tokens);
    expect(names).not.toContain("--late");
  });

  it("is not fooled by an escaped slash beside a star", () => {
    const css = `.a\\/*b{--a:#111}.later{--late:#123}`;
    expect(selectors(css)).toEqual([".a\\/*b", ".later"]);
  });

  it("still ends a string at its own quote", () => {
    const css = `.a{content:"x\\"y;{";--a:#111}.later{--late:#123}`;
    expect(selectors(css)).toEqual([".a", ".later"]);
  });
});

describe("a CSS if() value parses end to end", () => {
  it("registers scopes on both sides of an if() declaration", () => {
    const css = `:root{--a:#111;${IF_DECL}}@keyframes k{0%,to{--page-has-scroll:1}}.x{--b:#222}:root.dark{--c:#333}`;
    expect(selectors(css)).toEqual([":root", "0%,to", ".x", ":root.dark"]);
  });

  it("keeps the whole if() as ONE declaration value", () => {
    const sheet = parseStylesheet(`:root{--g:if(style(--p: 1): 1px; else: 2px)}`);
    expect(sheet.scopes[0]?.declarations).toEqual([
      { name: "--g", value: "if(style(--p: 1): 1px; else: 2px)", line: 1 },
    ]);
  });

  it("reads a nested rule that follows an if() declaration under its own subject", () => {
    const css = `.a{${IF_DECL};&:hover{--h:#fff}}.later{--late:#123}`;
    expect(selectors(css)).toEqual([".a:hover", ".later"]);
  });

  it("does not let a `;` inside parentheses at the top level end a statement", () => {
    const css = `@import url(data:text/css;base64,AAAA);.later{--late:#123}`;
    const sheet = parseStylesheet(css);
    expect(sheet.scopes.map((s) => s.selector)).toEqual([".later"]);
  });

  it("collects the use inside an if() and never reports a token declared after it", () => {
    const css = `html{${IF_DECL}}@keyframes k{0%,to{--page-has-scroll:1}}:root{--gutter:stable}`;
    const sheet = resolveCss(css);
    expect(unresolvedReferenceRule(sheet)).toEqual([]);
  });

  it("parses a sheet with many if() values completely, minified onto one line", () => {
    const rules = Array.from({ length: 200 }, (_, n) => `.r${n}{--t${n}:#${String(100 + (n % 800))};${IF_DECL}}`);
    const css = `${rules.join("")}.last{--last:#abc}`;
    const found = selectors(css);
    expect(found).toHaveLength(201);
    expect(found.at(-1)).toBe(".last");
  });
});

describe("a sheet whose structure is lost is said, not audited as whole", () => {
  it("skips a `}` that closes nothing and keeps registering after it", () => {
    const sheet = parseStylesheet(`.a{--a:#111}}.b{--b:#222}:root{--c:#333}`);
    expect(sheet.scopes.map((s) => s.selector)).toEqual([".a", ".b", ":root"]);
    expect(sheet.unparsed).toEqual([{ line: 1, reason: "a `}` closing no open block" }]);
  });

  it("does not let text before a stray `}` become the next block's prelude", () => {
    const sheet = parseStylesheet(`.a{--a:#111}junk;}.b{--b:#222}`);
    expect(sheet.scopes.map((s) => s.selector)).toEqual([".a", ".b"]);
  });

  it("names an unterminated string and the line it opened on", () => {
    const sheet = parseStylesheet(`.a{--a:#111}\n.b{content:"never closed}\n.c{--c:#333}`);
    expect(sheet.unparsed).toEqual([{ line: 2, reason: "an unterminated string" }]);
  });

  it("names a `{` block that never closes", () => {
    const sheet = parseStylesheet(`.a{--a:#111}\n.b{--b:#222`);
    expect(sheet.unparsed).toEqual([{ line: 2, reason: "a `{` block never closed" }]);
  });

  it("carries no `unparsed` key on a sheet that parsed whole", () => {
    const sheet = parseStylesheet(`:root{--a:#111}.b{color:var(--a)}`);
    expect("unparsed" in sheet).toBe(false);
  });

  it("is reported by the loader on the warn channel, with the file and line", () => {
    const path = writeSheet(`.a{--a:#111}\n.b{content:"never closed}\n`);
    const warnings: string[] = [];
    loadStylesheet(path, { warn: (m) => warnings.push(m) });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(":2: an unterminated string");
    expect(warnings[0]).toContain("not parsed past this point");
  });

  it("reaches stderr from the CLI without moving the verdict", () => {
    const css = `:root{--a:#111}.b{color:var(--a)}\n.c{content:"never closed}\n`;
    const result = runSheet(css);
    expect(result.stderr).toMatch(/themeguard: .*file\.css:2: an unterminated string/);
    const clean = runSheet(`:root{--a:#111}.b{color:var(--a)}\n`);
    expect(clean.stderr).toBe("");
    expect(result.code).toBe(clean.code);
  });

  it("stays silent on stderr for a sheet with an escaped-quote selector", () => {
    const css = `.before\\:content-\\[\\'\\'\\]:before{content:var(--tw-content)}:root{--tw-content:""}\n`;
    expect(runSheet(css).stderr).toBe("");
    expect(run(writeSheet(css)).stderr).toBe("");
  });
});
