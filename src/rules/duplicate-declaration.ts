/**
 * Rule 7 — DUPLICATE DECLARATION.
 *
 * A custom property declared more than once in ONE scope with differing
 * values. The cascade keeps the last declaration and silently discards the
 * rest, so the file the author reads says one thing and the browser paints
 * another. Until this rule the shape was unjudged — and actively hidden:
 * `resolve.ts`'s `tableFor()` folds with last-wins (`map.set(d.name, …)`),
 * the shadowed declaration leaves no record in `ResolvedStylesheet`, every
 * table-reading rule sees one declaration, and coverage counted the folded
 * table — so the duplicate audited green and printed as ONE base token.
 *
 * ── The data was never lost ────────────────────────────────────────────────
 * The fold's discard is the finding's SUBJECT, not something to change: the
 * shadowed value is gone from the resolved tables BY DESIGN — last
 * declaration wins, exactly as the cascade does. But `parse.ts` keeps every
 * declaration (name + value + line) on `scope.declarations`, and
 * `resolved.stylesheet` exposes the scopes. This rule walks the pre-fold
 * declarations the way `dead-token` walks them — the same scope loop,
 * skipping `kind === "theme-inline"` — and adds the one dimension
 * dead-token does not read: the VALUE. Zero parse or resolve changes.
 *
 * Collision is the mirror, not the same question: one VALUE held by many
 * NAMES (collision), one NAME holding many VALUES in one scope (this rule).
 * The vocabulary is the family's; the populations are disjoint.
 *
 * ── One finding per (scope, name), deduped across selector halves ─────────
 * A selector-list prelude (`:root, [data-theme="dark"] { … }`) is genuinely
 * two scopes over the SAME declarations, so a walk over scope objects meets
 * the duplicate twice. Emissions are deduped by (name, shadow line, winner
 * line): lines are source positions, so the same key arriving from two
 * scope halves is one source block, and exactly one finding is printed for
 * it. The finding's message names the block by its FULL prelude — the half
 * selectors cannot say which block the declarations live in, the whole
 * prelude can.
 *
 * ── What a duplicate is NOT ────────────────────────────────────────────────
 * Not cross-scope (bar the one arm below). `:root { --accent: red }` beside
 * `[data-theme="dark"] { --accent: blue }` is the theme system working —
 * inheritance and override, the tool's whole subject. Only declarations
 * within ONE scope object are judged, so a legitimate override never fires.
 * Not a same-value repeat. `--x: #FFF; --x: #FFF;` is harmless copy-paste
 * the cascade resolves identically; the predicate is DIFFERING values, so a
 * repeat that changes nothing audits green. "Same" means the canonical colour
 * where the text parses as one (`#fff` / `#FFFFFF` / `rgb(255 255 255)`), raw
 * text otherwise (`4px`, `var(--x)`, `calc()`). A bare HSL channel triple
 * (`222 47% 11%`) and the full colour `hsl(222 47% 11%)` are DIFFERENT forms,
 * not spellings of one value: the triple is consumed as `hsl(var(--x))`, and a
 * later full colour would turn every such consumer into `hsl(hsl(…))`. A
 * triple repeated with different spacing is still the same value.
 * Not theme-scoped. Duplicate-ness is a fact about the SOURCE block — the
 * same fact in every theme's view — so the finding carries `theme: null`
 * (dead-token's stylesheet-wide stance).
 * The `@theme inline` alias layer is skipped — but only HALF of dead-token's
 * discipline is copied, deliberately. Dead-token skips the alias SCOPE KIND
 * (the reference layer, never judged) and the alias NAMES (their consumption
 * by generated utility classes is invisible to a source read, so deadness
 * there is unjudgeable). Duplicate-ness has no such blind spot — it is fully
 * judgeable from the source itself — so this rule skips the scope kind and
 * never the names: an alias-shape name declared twice with differing values
 * in a judged scope is a genuine finding.
 *
 * ── The one cross-scope arm: one palette, two spellings ────────────────────
 * The exception to "not cross-scope" is a theme the author stated TWICE in two
 * DIFFERENT conditions — `@media (prefers-color-scheme: dark) { :root … }`
 * (live for OS-dark visitors) and `[data-theme="dark"]` / `.dark` (live when
 * the attribute or class is set). The resolver merges both into ONE `dark`
 * table, last declaration in document order winning, which is right for two
 * blocks of the SAME condition and wrong here: neither copy overrides the
 * other, both are live in different browser states, and the audit reads only
 * the later one — so its verdict flips with source order and the earlier
 * copy's disagreement is invisible. This arm compares the two spellings
 * directly (colour-scheme media scope against named class/attribute scope of
 * the same theme name, `dark` and `light`), reports each token name BOTH
 * declare with differing values (same predicate as above: canonical colour,
 * else raw text), and names both sites plus the one the audit read. Names
 * declared in only one spelling are not compared; two blocks of one spelling
 * keep their cascade reading. It adds a finding and changes no resolved
 * table. Like every finding of this rule it carries `theme: null` (the
 * stance `THEMELESS_RULES` declares); the shared theme name is
 * `evidence.theme` and is in the message.
 *
 * ── Which sites the message names ─────────────────────────────────────────
 * The winner is the LAST declaration — what the cascade keeps. The shadowed
 * site named in the message is the latest declaration whose value differs
 * from the winner's: with the ordinary two-declaration shape that is the
 * first one, and with three or more it keeps the message truthful when the
 * first and last values happen to coincide. Every site is in
 * `evidence.declaredIn` (dead-token's `selector:line` shape), `evidence.
 * values` positionally paired with it, and the named pair in
 * `evidence.shadowedValue` / `evidence.winnerValue` — a verdict checkable
 * rather than taken.
 *
 * A site read from an imported file cites that file (`tokens.css:2`) instead
 * of a bare `selector:line`, in `siteString`'s voice: line numbers restart at
 * 1 in every sheet the closure splices in, so an unqualified number would
 * point into whichever file the reader had open. Entry-file sites render the
 * `selector:line` string they always have.
 *
 * `sites` carries one `{name, line, origin?}` per declaration (shadowed and
 * winner both), in the same order as `evidence.declaredIn`, so audit's
 * site-scoped directive matching binds a
 * `themeguard-ignore duplicate-declaration` directive to the finding's own
 * lines through the published data. The selector the strings carry is not part
 * of a {@link FindingSite}; it remains only in `evidence.declaredIn`, kept for
 * compatibility.
 *
 * Deliberately NOT reported: did-you-mean value hints (7936's fence — the
 * finding stays factual; intent is the reader's to supply); which `var()`s
 * consume the surviving value (the defect is the declaration pair, and
 * unresolved-reference owns use-site listing); anything multi-file (a
 * duplicate across files is a cascade question between sheets, not a
 * question inside one scope, and references do not cross files).
 */

import { parseColor, parseHslTriple, toCss } from "../color.js";
import type { Declaration } from "../parse.js";
import type { ResolvedStylesheet } from "../resolve.js";
import type { Finding } from "./finding.js";
import { siteFromPosition, siteString } from "./finding.js";

/** One declaration site, as the pre-fold scope records it. */
interface Site {
  readonly selector: string;
  readonly line: number;
  readonly value: string;
  /**
   * The imported file this declaration was spliced from, when the scope
   * arrived over an `@import` edge. Line numbers restart at 1 in every
   * imported sheet, so a site that carries one is cited BY FILE
   * (`tokens.css:2`) rather than by a bare `selector:line` pointing into
   * whichever file the reader had open.
   */
  readonly origin?: string;
}

/**
 * The comparison key for "differing values": the canonical colour when the
 * declared text parses as a full colour (`#fff`, `#FFF`, `#ffffff`,
 * `rgb(255 255 255)` are one colour), the canonical triple — tagged so it never
 * equals the colour — when it is a bare HSL channel triple (`222 47% 11%` and
 * `222  47%  11%` are one triple, but not `hsl(222 47% 11%)`), the raw text
 * otherwise. Only the duplicate decision and the shadowed-site choice use it —
 * messages and evidence keep the declared text.
 */
function valueKey(value: string): string {
  const c = parseColor(value);
  if (c !== null) return toCss(c);
  const t = parseHslTriple(value);
  return t === null ? value : `triple:${toCss(t)}`;
}

/** One scope's effective (last) declaration of a name, with its document position. */
interface SpellingSite extends Site {
  readonly index: number;
  readonly spelling: "media" | "selector";
}

/**
 * The cross-spelling arm: per shared theme name (`dark` / `light`), the token
 * names a colour-scheme media scope and a named class/attribute scope both
 * declare with differing values. One finding per (theme, name).
 */
function crossSpellingFindings(resolved: ResolvedStylesheet): Finding[] {
  const scopes = resolved.stylesheet.scopes;
  // theme -> name -> effective declaration of each contributing scope.
  const byTheme = new Map<string, Map<string, SpellingSite[]>>();
  scopes.forEach((scope, index) => {
    let theme: string | null = null;
    let spelling: "media" | "selector";
    if (scope.kind === "root" && scope.colorScheme !== undefined) {
      if (scope.colorScheme !== "dark" && scope.colorScheme !== "light") return;
      theme = scope.colorScheme;
      spelling = "media";
    } else if (scope.kind === "theme" && scope.theme !== null) {
      theme = scope.theme;
      spelling = "selector";
    } else {
      return;
    }
    const names = byTheme.get(theme) ?? new Map<string, SpellingSite[]>();
    byTheme.set(theme, names);
    // A scope's effective value is its LAST declaration; repeats inside the
    // scope are the within-scope arm's business.
    const last = new Map<string, Declaration>();
    for (const d of scope.declarations) last.set(d.name, d);
    for (const [name, d] of last) {
      const list = names.get(name) ?? [];
      list.push({
        selector: scope.selector,
        line: d.line,
        value: d.value,
        ...(scope.origin !== undefined ? { origin: scope.origin } : {}),
        index,
        spelling,
      });
      names.set(name, list);
    }
  });

  const findings: Finding[] = [];
  const emitted = new Set<string>();
  for (const [theme, names] of byTheme) {
    for (const [name, all] of names) {
      const entries = [...all].sort((a, b) => a.index - b.index);
      // The audit reads the document-order winner: the resolver's last-wins.
      const read = entries[entries.length - 1] as SpellingSite;
      // The latest differing cross-spelling pair, anchored as late as possible.
      let pair: [SpellingSite, SpellingSite] | null = null;
      for (let i = entries.length - 1; i >= 0 && pair === null; i--) {
        const later = entries[i] as SpellingSite;
        for (let j = i - 1; j >= 0; j--) {
          const earlier = entries[j] as SpellingSite;
          if (
            earlier.spelling !== later.spelling &&
            valueKey(earlier.value) !== valueKey(later.value)
          ) {
            pair = [earlier, later];
            break;
          }
        }
      }
      if (pair === null) continue;
      const [first, second] = pair;
      // Selector-list halves of one block repeat the same lines: dedupe.
      const key =
        `${theme}\u0000${name}\u0000${first.origin ?? ""}\u0000${first.line}` +
        `\u0000${second.origin ?? ""}\u0000${second.line}`;
      if (emitted.has(key)) continue;
      emitted.add(key);

      const describe = (s: SpellingSite) =>
        `${s.value} at ${siteString(s)}`;
      const readsPair = read === first || read === second;
      findings.push({
        rule: "duplicate-declaration",
        theme: null,
        tokens: [name],
        message:
          `${name} is declared with differing values in two spellings of the "${theme}" ` +
          `palette — ${describe(first)} (${first.spelling === "media" ? "colour-scheme media" : "named selector"}) ` +
          `and ${describe(second)} (${second.spelling === "media" ? "colour-scheme media" : "named selector"}) — ` +
          `both are live in different browser states, but the audit read only ` +
          `${readsPair ? `the later, ${describe(read)}` : describe(read)}; the other copy is never audited.`,
        sites: [first, second].map((s) => siteFromPosition(name, s)),
        evidence: {
          theme,
          declaredIn: [first, second].map(siteString),
          values: [first.value, second.value],
          spellings: [first.spelling, second.spelling],
          readSite: siteString(read),
          readValue: read.value,
        },
      });
    }
  }
  return findings;
}

export function duplicateDeclarationRule(
  resolved: ResolvedStylesheet,
): Finding[] {
  // Dedupe selector-list emissions: the key is the name plus the two source
  // positions the message names, each qualified by the file it was read from.
  // Lines are per-FILE source positions, so two scope halves producing the
  // same key are one block, and two blocks — in one file or across an
  // `@import` edge — cannot produce it.
  const emitted = new Set<string>();
  const findings: Finding[] = [];

  for (const scope of resolved.stylesheet.scopes) {
    if (scope.kind === "theme-inline") continue; // reference layer, not judged

    // Every declaration of a name within this ONE scope, in source order.
    const byName = new Map<string, Site[]>();
    for (const d of scope.declarations) {
      const sites = byName.get(d.name) ?? [];
      sites.push({
        selector: scope.selector,
        line: d.line,
        value: d.value,
        ...(scope.origin !== undefined ? { origin: scope.origin } : {}),
      });
      byName.set(d.name, sites);
    }

    for (const [name, sites] of byName) {
      if (sites.length < 2) continue;
      // The predicate: differing values. A same-value repeat resolves to the
      // identical cascade outcome and is not a finding.
      const values = new Set(sites.map((s) => valueKey(s.value)));
      if (values.size < 2) continue;

      // The winner is the LAST declaration — what the cascade keeps. The
      // shadowed site named in the message is the latest declaration whose
      // value differs from the winner's (guaranteed to exist: the values
      // differ). With two declarations that is the first; with more it keeps
      // the sentence truthful when first and last coincide.
      const winner = sites[sites.length - 1] as Site;
      let shadow = sites[0] as Site;
      for (let i = sites.length - 2; i >= 0; i--) {
        const candidate = sites[i] as Site;
        if (valueKey(candidate.value) !== valueKey(winner.value)) {
          shadow = candidate;
          break;
        }
      }

      const key =
        `${name}\u0000${shadow.origin ?? ""}\u0000${shadow.line}` +
        `\u0000${winner.origin ?? ""}\u0000${winner.line}`;
      if (emitted.has(key)) continue;
      emitted.add(key);

      const times = sites.length === 2 ? "twice" : `${sites.length} times`;
      findings.push({
        rule: "duplicate-declaration",
        theme: null,
        tokens: [name],
        message:
          `${name} is declared ${times} in one scope: ${shadow.value} at ` +
          `${siteString(shadow)}, shadowed by ${winner.value} at ` +
          `${siteString(winner)} — the later declaration silently wins.`,
        sites: sites.map((s) => siteFromPosition(name, s)),
        evidence: {
          declaredIn: sites.map(siteString),
          /** The declared values, positionally paired with `declaredIn`. */
          values: sites.map((s) => s.value),
          declarationCount: sites.length,
          shadowedValue: shadow.value,
          winnerValue: winner.value,
        },
      });
    }
  }

  findings.push(...crossSpellingFindings(resolved));

  // Deterministic reading order: by name, then scope order (stable sort).
  return findings.sort((a, b) =>
    (a.tokens[0] ?? "").localeCompare(b.tokens[0] ?? ""),
  );
}
