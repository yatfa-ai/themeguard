import { describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { resolveCss } from "../src/resolve.js";
import { summariseCollisions, summariseFindings } from "./audit-summary.js";

/**
 * A theme witness (class / attribute) on the SAME compound as a zero-specificity
 * grouping around the document element — `:root:is(.dark)`,
 * `:root:where([data-theme="dark"])`, `:where(:root)[data-theme=dark]` — opens
 * the theme scope only, exactly as `:root.dark` does. It must not also be filed
 * as a base scope, which would overwrite the light palette last-wins.
 */

const GROUPED = [
  ":root:is(.dark)",
  ":root:where(.dark)",
  ':root:is([data-theme="dark"])',
  ':root:where([data-theme="dark"])',
  ":root:is(.dark, [data-theme=dark])",
  ":where(:root)[data-theme=dark]",
  ":is(:root, html)[data-theme=dark]",
];

// Light base with a real collision (bg == card), distinct dark palette.
const lightCollision = (sel: string) => `
  :root { --bg: #fff; --card: #fff; --fg: #111; --muted: #666 }
  ${sel} { --bg: #111; --card: #1c1c1c; --fg: #eee; --muted: #999 }
  .card { background: var(--card); color: var(--fg) }
`;
// Distinct light base, dark palette with bg == card.
const darkCollision = (sel: string) => `
  :root { --bg: #fff; --card: #f4f4f4; --fg: #111; --muted: #666 }
  ${sel} { --bg: #111; --card: #111; --fg: #eee; --muted: #999 }
  .card { background: var(--card); color: var(--fg) }
`;

describe("grouping-wrapped dark scopes read as the dark theme only", () => {
  const twinLight = summariseCollisions(lightCollision(":root.dark"));
  const twinDark = summariseCollisions(darkCollision(":root.dark"));

  it("the :root.dark twin reports one collision on theme root", () => {
    expect(twinLight.collisions).toEqual(["root: --bg == --card"]);
  });

  for (const sel of GROUPED) {
    it(`${sel}: the light palette's collision is reported like :root.dark`, () => {
      expect(summariseCollisions(lightCollision(sel))).toEqual(twinLight);
    });

    it(`${sel}: the dark palette's own collision is reported like :root.dark`, () => {
      const r = summariseCollisions(darkCollision(sel));
      expect(r).toEqual(twinDark);
      const msgs = audit(resolveCss(darkCollision(sel))).findings.filter((f) => f.rule === "collision");
      expect(msgs).toHaveLength(1);
      expect(msgs[0]!.theme).toBe("dark");
      expect(msgs[0]!.message).toContain(`theme "root" declares them apart`);
    });

    it(`${sel}: root keeps the light value and dark the dark value`, () => {
      const res = resolveCss(`:root{--bg:#fff} ${sel}{--bg:#111}`);
      expect(res.themes).toEqual(["root", "dark"]);
      const bg = (theme: string) => res.tokens.find((t) => t.name === "--bg" && t.theme === theme)?.resolvedValue;
      expect(bg("root")).toMatch(/#fff|rgb\(255, ?255, ?255\)/i);
      expect(bg("dark")).toMatch(/#111|rgb\(17, ?17, ?17\)/i);
    });

    it(`${sel}: the same result inside @layer`, () => {
      const layered = summariseFindings(`@layer theme { ${lightCollision(sel)} }`);
      expect(layered).toEqual(summariseFindings(lightCollision(sel)));
      expect(summariseCollisions(`@layer theme { ${lightCollision(sel)} }`).collisions).toEqual(["root: --bg == --card"]);
    });
  }
});

describe("readings that must not change", () => {
  it(":is(:root, [data-theme=dark]) stays both base and dark", () => {
    const res = resolveCss(`:is(:root, [data-theme="dark"]) { --bg: #111; --card: #1c1c1c }`);
    expect(res.themes).toEqual(["root", "dark"]);
  });

  it("html:is(.dark) is unchanged", () => {
    const res = resolveCss(`:root{--bg:#fff} html:is(.dark){--bg:#111}`);
    expect(res.themes).toEqual(["root", "dark"]);
  });

  it("a grouping with no theme witness classifies as at HEAD (still the base)", () => {
    const grouped = resolveCss(`:root{--bg:#fff} :root:is(.sidebar-open){--bg:#111}`);
    expect(grouped.themes).toEqual(["root"]);
    const bg = grouped.tokens.find((t) => t.name === "--bg" && t.theme === "root");
    expect(bg?.resolvedValue).toMatch(/#111|rgb\(17, ?17, ?17\)/i);
  });

  it(":where(:root) with no witness stays the base", () => {
    const res = resolveCss(`:where(:root){--bg:#fff}`);
    expect(res.themes).toEqual(["root"]);
  });
});
