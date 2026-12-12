import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { EXIT_FINDINGS } from "../src/cli.js";
import { scanIgnoreDirectives } from "../src/directives.js";
import { loadStylesheet } from "../src/load.js";
import { duplicateDeclarationRule } from "../src/rules/duplicate-declaration.js";
import { resolveCss, resolveStylesheet } from "../src/resolve.js";
import { fixtureWriter, scratchDir } from "./fixture.js";
import { run } from "./run.js";

/**
 * Duplicate-declaration, cross-spelling arm: one palette stated under a
 * colour-scheme media scope AND a named class/attribute scope. The resolver
 * folds both into one table (last in document order wins), so the earlier
 * copy was never audited and the verdict flipped with source order.
 */

const BASE = ":root { --bg: #fff; --card: #f3f3f3; --text: #111; --muted: #666; }";
const media = (scheme: string, body: string, sel = ":root:not([data-theme])") =>
  `@media (prefers-color-scheme: ${scheme}) { ${sel} { ${body} } }`;
const DARK_MEDIA = "--bg: #101010; --card: #101010; --text: #eee; --muted: #aaa;";
const DARK_ATTR = "--bg: #101010; --card: #202020; --text: #eee; --muted: #aaa;";

const cross = (css: string) => duplicateDeclarationRule(resolveCss(css));

describe("cross-spelling drift — criterion 1: order-independent, names both sites", () => {
  const f = `${BASE}\n${media("dark", DARK_MEDIA)}\n[data-theme="dark"] { ${DARK_ATTR} }\n`;
  const h = `${BASE}\n[data-theme="dark"] { ${DARK_ATTR} }\n${media("dark", DARK_MEDIA)}\n`;

  it("media copy then attribute copy reports --card with both values and the read site", () => {
    const findings = cross(f);
    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.rule).toBe("duplicate-declaration");
    expect(finding.tokens).toEqual(["--card"]);
    expect(finding.evidence["theme"]).toBe("dark");
    expect(finding.evidence["declaredIn"]).toEqual([":root:not([data-theme]):2", '[data-theme="dark"]:3']);
    expect(finding.evidence["values"]).toEqual(["#101010", "#202020"]);
    expect(finding.evidence["spellings"]).toEqual(["media", "selector"]);
    expect(finding.evidence["readSite"]).toBe('[data-theme="dark"]:3');
    expect(finding.evidence["readValue"]).toBe("#202020");
    expect(finding.sites).toEqual([
      { name: "--card", line: 2 },
      { name: "--card", line: 3 },
    ]);
    expect(finding.message).toContain('"dark"');
    expect(finding.message).toContain("#101010 at :root:not([data-theme]):2");
    expect(finding.message).toContain("#202020 at [data-theme=\"dark\"]:3");
  });

  it("the swapped order reports the same drift, reading the other copy", () => {
    const findings = cross(h);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.tokens).toEqual(["--card"]);
    expect(findings[0]!.evidence["readValue"]).toBe("#101010");
    expect(findings[0]!.evidence["spellings"]).toEqual(["selector", "media"]);
  });

  it("exit 1 in both orders, and the swapped order keeps its collision as well", () => {
    const dir = scratchDir("cross-spelling-cli");
    const write = fixtureWriter(dir);
    const rf = run(write("f.css", f));
    const rh = run(write("h.css", h));
    expect(rf.code).toBe(EXIT_FINDINGS);
    expect(rf.stdout).toContain("duplicate-declaration (1)");
    expect(rf.stdout).toContain("collision (0)");
    expect(rh.code).toBe(EXIT_FINDINGS);
    expect(rh.stdout).toContain("duplicate-declaration (1)");
    expect(rh.stdout).toContain("collision (1)");
  });

  it("changes no resolved table: the dark theme still reads the document-order winner", () => {
    expect(resolveCss(f).token("--card", "dark")?.resolvedValue).toBe("#202020");
    expect(resolveCss(h).token("--card", "dark")?.resolvedValue).toBe("#101010");
  });
});

describe("cross-spelling drift — criteria 2 and 3: only differing values of shared names", () => {
  it("equal values in different spellings (#101010 vs rgb(16 16 16)) are quiet", () => {
    const css = `${BASE}\n${media("dark", "--bg: #101010; --card: #101010;")}\n[data-theme="dark"] { --bg: rgb(16 16 16); --card: #101010; }\n`;
    expect(cross(css)).toEqual([]);
  });

  it("a name declared in only one spelling is not compared", () => {
    const css = `${BASE}\n${media("dark", "--bg: #101010; --card: #181818; --text: #eee;")}\n[data-theme="dark"] { --bg: #101010; --card: #181818; --text: #eee; --muted: #aaa; }\n`;
    expect(cross(css)).toEqual([]);
  });

  it("only the shared token that differs is named, never the unshared one", () => {
    const css = `${BASE}\n${media("dark", "--bg: #101010; --card: #181818; --text: #eee;")}\n[data-theme="dark"] { --bg: #101010; --card: #282828; --text: #eee; --muted: #aaa; }\n`;
    const findings = cross(css);
    expect(findings.map((x) => x.tokens)).toEqual([["--card"]]);
  });

  it("several differing names are one finding each, in name order", () => {
    const css = `${BASE}\n${media("dark", "--bg: #101010; --card: #181818;")}\n[data-theme="dark"] { --bg: #000000; --card: #282828; }\n`;
    expect(cross(css).map((x) => x.tokens[0])).toEqual(["--bg", "--card"]);
  });
});

describe("cross-spelling drift — criterion 4: same-spelling pairs keep today's behaviour", () => {
  it("two [data-theme=dark] blocks with differing values are not flagged (cascade last-wins)", () => {
    const css = `${BASE}\n[data-theme="dark"] { --card: #101010; }\n[data-theme="dark"] { --card: #202020; }\n`;
    expect(cross(css)).toEqual([]);
  });

  it("two media dark blocks with differing values are not flagged", () => {
    const css = `${BASE}\n${media("dark", "--card: #101010;")}\n${media("dark", "--card: #202020;")}\n`;
    expect(cross(css)).toEqual([]);
  });

  it("a media copy alone is quiet, and a selector copy alone is quiet", () => {
    expect(cross(`${BASE}\n${media("dark", DARK_MEDIA)}\n`)).toEqual([]);
    expect(cross(`${BASE}\n[data-theme="dark"] { ${DARK_ATTR} }\n`)).toEqual([]);
  });

  it("the within-scope arm is unchanged: a same-scope duplicate keeps its own message", () => {
    const findings = cross(`${BASE}\n[data-theme="dark"] { --card: #101010; --card: #202020; }\n`);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.message).toContain("declared twice in one scope");
  });

  it("different themes are never compared: media dark beside [data-theme=light]", () => {
    const css = `${BASE}\n${media("dark", "--card: #101010;")}\n[data-theme="light"] { --card: #fafafa; }\n`;
    expect(cross(css)).toEqual([]);
  });
});

describe("cross-spelling drift — criterion 5: every spelling pair", () => {
  it(".dark class beside media dark", () => {
    const css = `${BASE}\n${media("dark", "--card: #101010;")}\n.dark { --card: #202020; }\n`;
    const findings = cross(css);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence["declaredIn"]).toEqual([":root:not([data-theme]):2", ".dark:3"]);
  });

  it("html { } inside the media block beside [data-theme=dark]", () => {
    const css = `${BASE}\n${media("dark", "--card: #101010;", "html")}\n[data-theme="dark"] { --card: #202020; }\n`;
    const findings = cross(css);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence["values"]).toEqual(["#101010", "#202020"]);
  });

  it(":root inside the media block beside .dark", () => {
    const css = `${BASE}\n${media("dark", "--card: #101010;", ":root")}\n.dark { --card: #202020; }\n`;
    expect(cross(css)).toHaveLength(1);
  });

  it("a media light block beside [data-theme=light]", () => {
    const css = `${BASE}\n${media("light", "--card: #eeeeee;")}\n[data-theme="light"] { --card: #dddddd; }\n`;
    const findings = cross(css);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence["theme"]).toBe("light");
  });

  it("a media light block beside .light", () => {
    const css = `${BASE}\n${media("light", "--card: #eeeeee;")}\n.light { --card: #dddddd; }\n`;
    expect(cross(css)).toHaveLength(1);
  });

  it("a selector-list block spanning both spellings (same lines) is quiet", () => {
    const css = `${BASE}\n@media (prefers-color-scheme: dark) { :root:not([data-theme]), [data-theme="dark"] { --card: #101010; } }\n`;
    expect(cross(css)).toEqual([]);
  });
});

describe("cross-spelling drift — criterion 7: both suppression doors", () => {
  const css = [
    BASE,
    media("dark", DARK_MEDIA),
    '[data-theme="dark"] { ' + DARK_ATTR + " }",
  ].join("\n");

  it("a config entry naming the rule and token silences it", () => {
    const report = audit(resolveCss(css), {
      suppressions: [{ rule: "duplicate-declaration", token: "--card", reason: "intentional" }],
    });
    expect(report.countsByRule["duplicate-declaration"]).toBe(0);
    expect(report.suppressed).toHaveLength(1);
  });

  it("a directive on the line above the later copy silences it", () => {
    const withDirective = [
      BASE,
      media("dark", DARK_MEDIA),
      "/* themeguard-ignore duplicate-declaration -- media palette differs on purpose */",
      '[data-theme="dark"] { ' + DARK_ATTR + " }",
    ].join("\n");
    const sheet = audit(resolveCss(withDirective), {
      suppressions: scanIgnoreDirectives(withDirective, "d.css"),
    });
    // The attribute block is one line, so the directive's line+1 conjunct
    // lands on the block's declaration line.
    expect(sheet.countsByRule["duplicate-declaration"]).toBe(0);
    expect(sheet.suppressed).toHaveLength(1);
  });
});

describe("cross-spelling drift — import closure cites files", () => {
  it("names the imported file for a copy that arrived over @import", () => {
    const write = fixtureWriter(join(scratchDir("cross-spelling-import"), "x"));
    write("dark.css", `${media("dark", "--card: #101010;")}\n`);
    const entry = write("app.css", `@import "./dark.css";\n${BASE}\n[data-theme="dark"] { --card: #202020; }\n`);
    const findings = duplicateDeclarationRule(resolveStylesheet(loadStylesheet(entry)));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence["declaredIn"]).toEqual(["dark.css:1", '[data-theme="dark"]:3']);
    expect(findings[0]!.sites).toEqual([
      { name: "--card", line: 1, origin: expect.stringContaining("dark.css") },
      { name: "--card", line: 3 },
    ]);
  });
});
