/**
 * Theme-keyed resolution of CSS custom properties.
 *
 * Takes the scopes {@link parseStylesheet} produced and answers, for every
 * theme, what each custom property actually resolves to — following `var()`
 * indirections, including Tailwind v4's `@theme inline` alias namespace
 * (`--color-app-cta: var(--app-cta)`).
 *
 * Chains are followed through EMBEDDED references too, not only through values
 * that are exactly one `var()` call: `1px solid var(--c)` and
 * `calc(var(--x) + 2px)` are the ordinary shapes real stylesheets are written
 * in, and a chain that closes on one of them is a cycle whichever way the
 * value is spelled. For a compound value v1 mints the CYCLE fact only — a
 * MISSING embedded name stays rule 5's (`unresolved-reference`), judged at use
 * level from the references the parser already collects, because minting
 * `unresolved` for the declaration too would report one defect twice. The
 * edges read from a compound value are PRIMARY-position references — the first
 * argument of each `var()` call — never a name inside a `var()`'s own fallback
 * segment. Reading one would invent an edge the walk does not take on the
 * ordinary shape: `--a: var(--b, var(--a))` mentions `--a` in its own fallback,
 * so a scan that read it would close a loop on iteration zero and report
 * `--a → --a`, losing the real `--a → --b → --a`.
 *
 * That constraint makes the compound scan NARROWER than the whole-value walk on
 * exactly one shape, and the difference is a stated v1 residual rather than a
 * parallel: the whole-value walk DOES descend into a fallback — and does treat
 * the names in it as edges — when the primary is UNDECLARED and the browser
 * would therefore substitute that fallback. So `--a: var(--nope, var(--a))` is
 * `cycle` (chain `--a → --nope → --a`) while `1px solid var(--nope, var(--a))`
 * is not: the compound scan reads `--nope` and stops, because deciding that a
 * fallback segment is the live one requires knowing which primaries are
 * undeclared, which the scan deliberately does not do in v1. Both shapes are
 * pinned in `tests/compound-cycle.test.ts`.
 *
 * ── Whole-value function evaluation, per theme ──────────────────────────────
 * Three compound shapes do more than carry a loop edge — they are EVALUATED, per
 * theme view, into the colour that view paints: `color-mix()` (operands
 * substituted, srgb / srgb-linear / oklab only), `light-dark(A, B)` (ONE arm per
 * view — a dark view paints B, every other view paints A — the arm resolved
 * through the same operand walk) and a whole-value rgb()/hsl()/hwb()/lab()/lch()/
 * oklab()/oklch() call whose arguments are `var()` references (each substituted
 * with its channel text in this view; `calc()` and nested forms stay unread). The substituted text becomes `resolvedValue`
 * while `declaredValue` stays as written; an arm or operand the evaluator
 * cannot read leaves the token as written, unread, exactly as before. A base
 * palette written in `light-dark()` with NO declared dark theme gains the
 * implicit `dark` view ({@link IMPLICIT_DARK_THEME}, listed in
 * {@link ResolvedStylesheet.implicitThemes}), so a collision that exists only
 * in the dark arm is reachable.
 *
 * ── This stage produces DATA, never verdicts ────────────────────────────────
 * Nothing here decides that two tokens holding the same colour is a defect, or
 * that an unresolved reference is an error. It reports what is there. The rules
 * that judge this data live in `rules/`, behind {@link audit} — and the split is
 * load-bearing, not tidiness: `collisionGroups` returns 41 groups for this
 * project's own calibration stylesheet, of which 2 are defects. Which is why
 * the data stage must not pretend to know.
 *
 * ── Four things are represented EXPLICITLY rather than papered over ─────────
 *   1. Theme absence   — a token a theme does not override is `inherited`, and
 *                        the absence is listed per theme in `absences`. It is
 *                        normal, not an error: theme-independent tokens (focus
 *                        geometry, control sizing) deliberately have no
 *                        override.
 *   2. Translucency    — a resolved colour with alpha < 1 is reported as
 *                        `translucent: true` and is NEVER composited against an
 *                        invented backdrop. A semi-transparent token has no
 *                        single value without the surface it is painted on.
 *   3. Unresolved refs — a `var()` pointing at a property no scope declares
 *                        resolves to kind `unresolved`, naming the reference.
 *   4. Cycles          — a `var()` chain that returns to a name already on the
 *                        chain resolves to kind `cycle`, carrying the path.
 *                        It never throws and never loops forever. The closing
 *                        edge counts whether it is the whole value
 *                        (`--a: var(--b)`) or embedded in a compound one
 *                        (`--a: 1px solid var(--b)`), in primary position
 *                        either way. A declaration whose walk stops at a
 *                        compound value that references a loop — the
 *                        dependent-declaration half of the same defect — is
 *                        re-marked `cycle` by a completion pass after the
 *                        walks run, reading finished results only. And a loop
 *                        NO walk closes — every member's walk stops at its own
 *                        compound value before completing the circuit — is
 *                        minted by a names-only cycle pass over the theme's
 *                        primary-position edges, which runs before that
 *                        completion so the loop's dependents resolve too.
 */

import type { ConsumerSource } from "./consumers.js";
import { rgbWrappedNames } from "./rgb-wrapper.js";
import { parseColor, parseTokenColor, parseRgbTriple, isTranslucent, toCss, colorMixParts, lightDarkParts, relativeColorParts, evaluateRelativeColor, type Color } from "./color.js";
import {
  parseStylesheet,
  registeredInitialValues,
  type Scope,
  type Stylesheet,
} from "./parse.js";
import { byPath } from "./elements.js";

/** The base scope. Every theme falls back to it. */
export const ROOT_THEME = "root";

/** The base-fold rank of any `:root`-carrying spelling — the parser's highest ({@link Scope.baseRank}). */
const BASE_RANK_ROOT = 2;

/**
 * The DARK view `light-dark()` speaks to, and the one view the resolver mints
 * itself: a sheet whose base palette writes `light-dark()` but declares no
 * `dark` theme still has a dark view in the browser — the OS-dark user's — so
 * the resolver adds a theme by this name whose every token is inherited from
 * `:root`, with `light-dark()` taking its dark arm. It is marked
 * {@link ResolvedStylesheet.implicitThemes} so no reader mistakes it for a
 * declared block.
 */
export const IMPLICIT_DARK_THEME = "dark";

/**
 * Which arm of a `light-dark(A, B)` a theme view paints.
 *
 * The comparison is on the theme NAME, case-insensitively: `dark` is the name
 * the media query normalises to, the class `.dark` spells, and the attribute
 * `[data-theme=dark]` (any case) carries — all three say the same thing about
 * the palette, so all three take the dark arm. A configured class theme
 * (`theme-dark`) is a name, not a colour scheme, and takes the light arm like
 * every other non-dark view: `root`, `light`, and a custom theme (`winter`)
 * whose own declarations say nothing about `color-scheme` default to light, the
 * CSS default. (A declared `color-scheme: dark` is NOT honoured — the parser
 * does not retain non-custom properties — so the name is the only signal this
 * package has, and the README's Scope section says so.)
 */
export function lightDarkArm(theme: string): "light" | "dark" {
  return /^dark$/i.test(theme) ? "dark" : "light";
}

export type TokenKind =
  /** Resolves to a parseable colour. */
  | "color"
  /** Resolves to a value that is not a colour: a length, a duration, a shadow
   *  list, a font stack, a `color-mix()` the colour evaluator declines. */
  | "non-color"
  /** A `var()` chain reached a property no scope declares in this theme. */
  | "unresolved"
  /** A `var()` chain returned to a name already on the chain. */
  | "cycle";

export type TokenOrigin =
  /** Declared in this theme's own scope. */
  | "declared"
  /** Not declared by this theme; the value comes from `:root`. */
  | "inherited"
  /** Declared in an `@theme inline` block (Tailwind v4's alias namespace). */
  | "theme-inline";

export interface ResolvedToken {
  readonly name: string;
  readonly theme: string;
  readonly origin: TokenOrigin;
  /** The value as written, before `var()` substitution. */
  readonly declaredValue: string;
  /** The value after `var()` substitution, or `null` when unresolved/cyclic. */
  readonly resolvedValue: string | null;
  readonly kind: TokenKind;
  /** Present only when `kind === "color"`. */
  readonly color: Color | null;
  /** True only when `kind === "color"` and the colour carries alpha < 1. */
  readonly translucent: boolean;
  /**
   * The `var()` names traversed to reach the resolved value, starting with this
   * token's own name. A direct value gives a chain of length 1.
   */
  readonly chain: readonly string[];
  /** For `kind === "unresolved"`: the custom property that was not found. */
  readonly missingReference: string | null;
  /** 1-based line of the declaration this token resolves from. */
  readonly line: number;
  /**
   * True when the winning declaration is inside a plain Tailwind v4
   * `@theme { … }` block ({@link Scope.atTheme}); absent otherwise. A
   * provenance fact for labels only (`declared in @theme at …`) — the token's
   * `origin` stays `"declared"` (or `"inherited"` in a theme that inherits it),
   * because the block folds into the base table like any `:root` scope.
   */
  readonly atTheme?: true;
  /**
   * The imported file the winning declaration was spliced from — same
   * spelling as {@link Scope.origin}: the target's path relative to the
   * audit's ENTRY file. Set only when that declaration arrived over an
   * `@import` edge, and absent on an entry-file declaration, which is what
   * keeps every root-only report byte-identical. Rules cite it next to
   * {@link line} (`tokens.css:2`) because line numbers are per-file and a
   * bare one would point the reader into whichever file they had open.
   *
   * Named `importOrigin` because `origin` is taken: {@link origin} is the
   * declared/inherited/theme-inline discriminator, a different axis.
   */
  readonly importOrigin?: string;
}

export interface ThemeAbsence {
  readonly name: string;
  readonly theme: string;
  /** The value inherited from `:root` in this theme's absence. */
  readonly inheritedValue: string;
}

/**
 * One `@property` registration that gives a name a usable initial value
 * ({@link registeredInitialValues}'s validity rule), as a FACT about the
 * sheet — not a token row. A registration is not a declaration and mints no
 * {@link ResolvedToken}, so every rule that iterates token rows (collision,
 * dead-token, duplicate-declaration, family-consistency, scale-collapse,
 * cycle-reference, theme-partial-token, unresolved-reference) is untouched by
 * it; the two fact inventories (`coverage`, `unread-colors`) read this list so
 * a sheet that declares tokens only through `@property` is not inventoried as
 * declaring nothing.
 */
export interface RegisteredToken {
  readonly name: string;
  /** The `initial-value` as written. */
  readonly value: string;
  /** What the initial value classifies as — the walk substitution's own classifier. */
  readonly kind: TokenKind;
  /** 1-based line of the `@property` prelude. */
  readonly line: number;
  /** The imported file the registration was spliced from; absent for the entry file. */
  readonly importOrigin?: string;
}

export interface ValueGroup {
  readonly theme: string;
  /** Canonical colour text shared by every member (`#RRGGBB` or `rgba(...)`). */
  readonly value: string;
  readonly names: readonly string[];
}

export interface ResolvedStylesheet {
  /**
   * `root` first, then every other theme in source order — `[data-theme=…]`
   * scopes named by their attribute value, and `prefers-color-scheme` `:root`
   * scopes named by their feature value (`dark`, `winter`, `light`, …). A
   * theme the resolver minted itself — the implicit `dark` view of a base
   * palette written in `light-dark()` with no declared dark theme — is
   * appended last, after every declared theme.
   */
  readonly themes: readonly string[];
  /**
   * The themes {@link themes} carries that NO scope declares — today exactly
   * the implicit `dark` view ({@link IMPLICIT_DARK_THEME}), minted when the
   * base palette or the alias layer writes a whole-value `light-dark()` and
   * no declared theme is named `dark`. Every token in such a view is
   * inherited from `:root`; `rules/coverage.ts` marks its row `implicit: true`
   * so no reader mistakes it for a declared block. Empty — never absent — for
   * a sheet whose every theme is declared.
   */
  readonly implicitThemes: readonly string[];
  /**
   * The themes in {@link themes} declared ONLY by daisyUI `@plugin
   * "daisyui/theme"` blocks ({@link Scope.daisyTheme}) — never also by a
   * hand-written `[data-theme]` / media block of the same name. daisyUI merges
   * such a block over its own built-in theme of that name, so a token the block
   * does not write is not known to come from this sheet's `:root`: coverage and
   * family-consistency assert no inheritance for these themes. Empty — never
   * absent — for a sheet with no plugin theme.
   */
  readonly pluginThemes: readonly string[];
  /** Every token, for every theme. */
  readonly tokens: readonly ResolvedToken[];
  /** Per theme, the `:root` tokens that theme does not override. */
  readonly absences: readonly ThemeAbsence[];
  readonly stylesheet: Stylesheet;
  /**
   * The `@property` registrations carrying a usable initial value, sorted by
   * name — one per name, the last valid registration winning (see
   * {@link registeredInitialValues}). Empty, never absent, for a sheet with no
   * registrations. These are NOT in {@link tokens}: see {@link RegisteredToken}.
   */
  readonly registeredTokens: readonly RegisteredToken[];
  tokensFor(theme: string): ResolvedToken[];
  token(name: string, theme: string): ResolvedToken | undefined;
  /**
   * Tokens that resolve to the same colour, per theme, grouped by canonical
   * value. Groups of one are omitted. This is DATA, and it is deliberately far
   * wider than the defect set: most groups are a token beside its own
   * `@theme inline` alias, or two names an author keeps equal on purpose.
   * `rules/collision.ts` decides which of these groups matter.
   */
  collisionGroups(theme: string): ValueGroup[];
}

const VAR_ONLY = /^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/;

/** The primary argument of a `var()` call: the name, before any `,fallback`. */
const VAR_PRIMARY = /^\s*(--[\w-]+)/;

/**
 * Every PRIMARY-position custom property a value references.
 *
 * `VAR_ONLY` answers the whole-value question — is this value exactly one
 * `var()` call — and returns nothing at all for `1px solid var(--c)` or
 * `calc(var(--x) + 2px)`, which is how the majority of real token values are
 * written. This reads the same edges out of a compound value: for each `var()`
 * call, the first argument, and nothing else.
 *
 * "Nothing else" is the load-bearing half. Each call's own parentheses are
 * SKIPPED once its primary name is taken, so a reference living inside a
 * `var()`'s FALLBACK segment (`var(--c, var(--a))`) is never collected. Reading
 * one would invent an edge the resolution walk does not take for that value:
 * `--a: var(--b, var(--a))` mentions `--a` in its own fallback, so an
 * unconstrained scan would close a loop on iteration zero and report
 * `--a → --a`, losing `--b` and contradicting the walk that actually runs.
 *
 * This is NARROWER than the whole-value walk, not identical to it. That walk
 * does follow a fallback — and does treat its names as edges — in the one case
 * where the browser would substitute it: when the primary is UNDECLARED
 * (`VAR_ONLY` captures the primary, then sets `value = fallback` if `lookup`
 * misses). Telling that case apart requires knowing which primaries are
 * declared, which this scan deliberately does not do, so
 * `1px solid var(--nope, var(--a))` stays unflagged where the whole-value
 * `var(--nope, var(--a))` is `cycle`. Pinned as a residual in
 * `tests/compound-cycle.test.ts`.
 */
function primaryReferences(value: string): string[] {
  const names: string[] = [];
  for (let i = 0; i < value.length; ) {
    const at = value.indexOf("var(", i);
    if (at === -1) break;
    const open = at + 4;
    const primary = value.slice(open).match(VAR_PRIMARY);
    if (primary) names.push(primary[1]);
    // Walk to this call's own closing paren, so its fallback segment — the
    // only place a nested `var()` can sit — is passed over rather than read.
    let depth = 1;
    let j = open;
    while (j < value.length && depth > 0) {
      const ch = value[j];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      j++;
    }
    i = j > open ? j : open;
  }
  return names;
}

/**
 * The names-only mint (0.1.23) — the MINT half the all-compound loop needed.
 *
 * The walk mints `cycle` only when a back edge lands on a name ALREADY on its
 * own path, and a compound value is never followed — so a loop whose every
 * member stops the walk short never completes a circuit from any seed:
 * `--m1: 1px solid var(--m2); --m2: 1px solid var(--m1)` walks `--m1` to a
 * literal classification and `--m2` to the same, and the loop audits green
 * although per CSS custom-property semantics every property in it is invalid
 * at computed-value time. This pass reads the SAME edges the compound branch
 * reads — each `var()` call's primary position, never a fallback segment — as
 * a graph over the theme's DECLARED names (an edge naming something no scope
 * declares has no node to reach), finds the loops no walk closed, and marks
 * their unmarked members `cycle` with the loop chain: exactly the fact the
 * walk mints when it closes.
 *
 * Each detected loop is a DFS segment closed by a back edge — a simple path
 * of real edges plus the edge that closes it — so every member of a segment
 * IS on a genuine loop: there is no over-marking, and the chain a member
 * carries is that loop spelled from itself, `[member, …around the loop…,
 * member]`, the shape the walk's own mint produces. A walk-minted chain is
 * never rewritten (a member already `cycle` is skipped), which is what keeps
 * every currently-minted loop byte-identical: the whole-value and mixed loops
 * the walks close are detected here too, and passed over.
 *
 * Bounded the way the completion pass it feeds is: each name enters the DFS
 * once (white → grey → black), each edge is read once, so the pass is linear
 * in the theme's names and edges. Deterministic: names are walked in the
 * view's insertion order and a value's references in written order, so the
 * same stylesheet mints the same chains on every run.
 */
function mintNamesOnlyCycles(
  theme: string,
  tokens: ResolvedToken[],
  names: ReadonlySet<string>,
  lookup: (
    name: string,
    theme: string,
  ) => { value: string; line: number; from?: string; origin: TokenOrigin } | null,
): void {
  // The graph: each declared name's PRIMARY-position edges, read from the
  // value the theme's VIEW carries — its own declaration, else `:root`, else
  // the `@theme inline` alias namespace; the same lookup the walks read. No
  // value is substituted anywhere in this pass: the edges are names only.
  const edges = new Map<string, string[]>();
  for (const name of names) {
    const found = lookup(name, theme);
    if (found) edges.set(name, primaryReferences(found.value));
  }

  // This theme's token rows, by name — for the already-minted check and the
  // write. Tokens are replaced, never mutated, like the completion pass does.
  const row = new Map<string, number>();
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.theme === theme) row.set(tokens[i]!.name, i);
  }

  const mark = (segment: readonly string[]) => {
    for (let k = 0; k < segment.length; k++) {
      const name = segment[k]!;
      const i = row.get(name);
      if (i === undefined) continue;
      const t = tokens[i]!;
      if (t.kind === "cycle") continue;
      tokens[i] = {
        ...t,
        resolvedValue: null,
        kind: "cycle",
        color: null,
        translucent: false,
        chain: [...segment.slice(k), ...segment.slice(0, k), name],
      };
    }
  };

  // Iterative DFS. A name is white (absent from `state`), grey (on the path
  // being walked), or black (finished); an edge landing on grey is a back
  // edge, and the path from that name to the current frame is the loop.
  const GREY = 1;
  const BLACK = 2;
  const state = new Map<string, number>();
  const path: string[] = [];
  const pathAt = new Map<string, number>();
  const frames: { name: string; refs: readonly string[]; next: number }[] = [];

  for (const start of names) {
    if (!edges.has(start) || state.has(start)) continue;
    state.set(start, GREY);
    path.push(start);
    pathAt.set(start, path.length - 1);
    frames.push({ name: start, refs: edges.get(start)!, next: 0 });
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      if (frame.next >= frame.refs.length) {
        state.set(frame.name, BLACK);
        path.pop();
        pathAt.delete(frame.name);
        frames.pop();
        continue;
      }
      const ref = frame.refs[frame.next]!;
      frame.next += 1;
      const colour = state.get(ref);
      if (colour === undefined) {
        // A name nothing declares has no node — no edges, no loop through
        // it; the dead end is skipped rather than descended into.
        if (!edges.has(ref)) continue;
        state.set(ref, GREY);
        path.push(ref);
        pathAt.set(ref, path.length - 1);
        frames.push({ name: ref, refs: edges.get(ref)!, next: 0 });
      } else if (colour === GREY) {
        // The loop: the real edges of the path from `ref` down to this
        // frame, closed by this frame's own edge back to `ref`. A self-edge
        // (`ref === frame.name`) arrives here too, as a segment of one.
        mark(path.slice(pathAt.get(ref)!));
      }
      // Black is passed over: everything reachable from a finished name was
      // explored when it finished, so an edge into it opens no new loop.
    }
  }
}

interface TableEntry {
  value: string;
  line: number;
  from?: string;
  atTheme?: true;
}

interface ScopeTable {
  readonly theme: string;
  readonly declarations: Map<string, TableEntry>;
}

function tableFor(scopes: readonly Scope[]): Map<string, TableEntry> {
  const map = new Map<string, TableEntry>();
  for (const scope of scopes) {
    for (const d of scope.declarations) {
      // Last declaration wins, as the cascade does within one origin. The fold
      // is only sound for UNconditional scopes, which is all this function is
      // ever handed: a `prefers-color-scheme` `:root` block does not cascade
      // over the base — both blocks are live, selected by the OS setting — so
      // resolveStylesheet builds each conditioned scope into its own theme and
      // never lets it reach here. Scopes arrive in SPECIFICITY-then-DOCUMENT
      // order — resolveStylesheet sorts the base scopes ascending by their
      // spelling's {@link Scope.baseRank}, a stable sort that keeps the
      // loader's document order within one rank (and is byte-identical to pure
      // document order for the all-`:root` sheets this fold has always
      // served) — so "last" is the browser's winner across spellings and files
      // alike, and the winner's `from` travels with it for the rules'
      // citations.
      map.set(d.name, {
        value: d.value,
        line: d.line,
        from: scope.origin,
        ...(scope.atTheme ? { atTheme: true as const } : {}),
      });
    }
  }
  return map;
}

/** Optional evidence the resolver reads beyond the stylesheet itself. */
export interface ResolveOptions {
  /**
   * The config's `consumers` files, already read. They contribute wrapper
   * evidence for bare `R G B` triples (`rgb(var(--x) / <alpha-value>)`) and
   * nothing else here.
   */
  readonly consumers?: readonly ConsumerSource[];
}

/** Resolve a parsed stylesheet into per-theme token tables. */
export function resolveStylesheet(
  sheet: Stylesheet,
  options: ResolveOptions = {},
): ResolvedStylesheet {
  // Names whose every use is an `rgb()`/`rgba()` wrapper: a bare `R G B` value
  // for one of them is read as `rgb(R G B)` (see rgb-wrapper.ts). Computed from
  // the closure's own references, plus the `consumers` files when given.
  const rgbWrapped = rgbWrappedNames(sheet.references, options.consumers);
  const rootScopes = sheet.scopes.filter((s) => s.kind === "root");
  const inlineScopes = sheet.scopes.filter((s) => s.kind === "theme-inline");
  const themeScopes = sheet.scopes.filter((s) => s.kind === "theme");

  // A `prefers-color-scheme` `:root` block is NOT a cascade over the base:
  // the base block and the conditioned block are both live, selected by the
  // OS setting, and folding the conditioned values in here would overwrite
  // the light palette with the dark one — hiding every light-only defect and
  // feeding dark values to every attribute theme's inheritance. So the
  // conditioned root scopes are lifted OUT of the base table and become
  // themes of their own, named for the feature value (`dark`, `light`). The
  // UNconditional scopes build the base table every theme — the scheme themes
  // included — inherits through, which is the whole point: inheritance reads
  // the real base, never a conditioned overwrite.
  const baseScopes = rootScopes.filter((s) => !s.colorScheme);
  const schemeScopes = rootScopes.filter((s) => s.colorScheme);

  // Within ONE spelling the fold below is document order, and that is still
  // all an all-`:root` sheet needs. ACROSS spellings the cascade is not:
  // `:root` (0,1,0) beats a bare `html` block (0,0,1) from either side, and a
  // `:where(html)` block (0,0,0) loses to both. The parser stamps each root
  // scope with the specificity class its spelling sits in
  // ({@link Scope.baseRank}), so sorting the fold ascending — a stable sort,
  // equal ranks keeping document order — puts the strongest spelling LAST and
  // turns the sweep's "last declaration wins" into the browser's winner
  // across spellings as well. `?? BASE_RANK_ROOT` is defensive only: every
  // root scope the parser emits carries the field.
  const rankedBaseScopes = [...baseScopes].sort(
    (a, b) => (a.baseRank ?? BASE_RANK_ROOT) - (b.baseRank ?? BASE_RANK_ROOT),
  );

  const rootTable = tableFor(rankedBaseScopes);
  const inlineTable = tableFor(inlineScopes);

  const themeNames: string[] = [ROOT_THEME];
  const themeTables = new Map<string, ScopeTable>();
  themeTables.set(ROOT_THEME, { theme: ROOT_THEME, declarations: rootTable });

  // Attribute themes and colour-scheme themes are one population: an author
  // who writes BOTH `[data-theme="dark"]` and a dark media block is stating
  // the dark palette twice, by attribute and by OS setting, so the two land
  // in one `dark` table — last declaration in source order winning, exactly
  // as two `[data-theme="dark"]` blocks already did. The stable sort keeps
  // `themes` "root first, then every theme in source order" across both kinds.
  //
  // "Source order" means DOCUMENT order of the merged sheet, never the bare
  // `line` number. Since the audit's unit became the import closure, scopes
  // arrive from many files and every file's lines restart at 1, so a line
  // sort would silently REORDER the splice: an imported theme block sitting
  // at line 10 would override the importing file's own line-2 restatement of
  // the same theme — the exact inverse of how a browser resolves it, and a
  // defect factory in both directions (a collapse reported where none exists,
  // a real one passed over because the imported file's healthier pair was
  // read instead). `sheet.scopes` IS document order — the loader splices
  // imported scopes at their statements, ahead of the importing file's own —
  // so the sort keys on that array position: for a single file it gives the
  // same order the line sort gave, byte for byte, and across a closure it
  // gives the browser's.
  const documentIndex = new Map(sheet.scopes.map((s, i) => [s, i] as const));
  const overrides = [...themeScopes, ...schemeScopes].sort(
    (a, b) => (documentIndex.get(a) ?? 0) - (documentIndex.get(b) ?? 0),
  );
  for (const scope of overrides) {
    const name =
      scope.kind === "root" ? (scope.colorScheme as string) : (scope.theme as string);
    if (!themeTables.has(name)) {
      themeNames.push(name);
      themeTables.set(name, { theme: name, declarations: new Map() });
    }
    const table = themeTables.get(name) as ScopeTable;
    for (const d of scope.declarations) {
      table.declarations.set(d.name, {
        value: d.value,
        line: d.line,
        from: scope.origin,
      });
    }
  }
  // Lookup for a theme: its own declarations, then :root, then the
  // `@theme inline` alias namespace (which is theme-independent by design —
  // its values are var() references that recolour when the theme switches).
  // `:root` here is the UNconditional base table: a colour-scheme block's
  // values are a theme of their own, never the fallback another theme reads
  // through.
  const lookup = (
    name: string,
    theme: string,
  ): (TableEntry & { origin: TokenOrigin }) | null => {
    const own = themeTables.get(theme)?.declarations.get(name);
    if (own) return { ...own, origin: "declared" };
    if (theme !== ROOT_THEME) {
      const inherited = rootTable.get(name);
      if (inherited) return { ...inherited, origin: "inherited" };
    }
    const alias = inlineTable.get(name);
    if (alias) return { ...alias, origin: "theme-inline" };
    return null;
  };

  // `@property` registrations that carry an initial value. A registered
  // property resolves to that value wherever no scope declares it — in every
  // theme, since a registration is not theme-scoped — so it is the LAST step of
  // the lookup a `var()` walk makes, after the theme's own table, `:root` and
  // the alias layer. It is deliberately not part of `lookup` itself: a
  // registration is not a declaration, so it must not mint a token row of its
  // own (the token loop below reads declared names only), only stop a walk that
  // reaches the name from ending `unresolved`. The initial value is
  // SUBSTITUTED, so rules 1 and 3 see the colour the browser would use.
  const registered = registeredInitialValues(sheet.registrations);

  // The page's own inline style surfaces (the `inline` key's files, and a
  // host entry's own markup credited zero-config): the credited names
  // resolve as declarations whose value is OPAQUE — a state the resolver
  // already reads (an `env()` value classifies `non-color`, joins no collision
  // group and lists in no unread-colours row). The value is deliberately
  // never a colour and never a `var()` text: an element-conditional,
  // runtime-conditional value cannot seed a theme view, so a credited name
  // answers "does this reference resolve?" and nothing else — no token row
  // exists for it (the walk's token loop reads declared names only), no
  // collision group, no theme view. Ordering after the tables and the
  // registrations is the cascade's own: a sheet that declares the name itself
  // or registers it wins over the page's runtime credit.
  const inlineNames = new Set(sheet.inline?.names ?? []);
  const INLINE_OPAQUE_VALUE = "env(themeguard-inline)";

  const lookupOrRegistered = (name: string, theme: string) => {
    const found = lookup(name, theme);
    if (found) return found;
    const reg = registered.get(name);
    if (reg) return { value: reg.value, line: reg.line };
    if (inlineNames.has(name)) return { value: INLINE_OPAQUE_VALUE, line: 0 };
    return null;
  };

  interface Walk {
    resolvedValue: string | null;
    kind: TokenKind;
    chain: string[];
    missingReference: string | null;
  }

  const resolveValue = (startName: string, startValue: string, theme: string): Walk =>
    walkValue([startName], new Set<string>([startName]), startValue, theme);

  // The walk itself. `chain` and `seen` arrive as the path ALREADY taken, so a
  // `color-mix()` operand can be resolved as a continuation of its parent's
  // walk: a `var()` operand that leads back onto any name on that path is a
  // loop and is never evaluated.
  const walkValue = (
    chain: string[],
    seen: Set<string>,
    startValue: string,
    theme: string,
  ): Walk => {
    let value = startValue;

    for (;;) {
      const m = value.match(VAR_ONLY);
      if (!m) {
        // The COMPOUND branch. The whole-value walk above declined, so this
        // value is not exactly one `var()` call — `1px solid var(--c)`,
        // `calc(var(--x) + 2px)`, `color-mix(in srgb, var(--a) 15%, var(--b))`.
        // A chain that closes here is the same defect a whole-value loop is:
        // per CSS custom-property semantics every property in the loop is
        // invalid at computed-value time however the value is spelled. So the
        // embedded PRIMARY-position references are read for a back edge, and
        // one that lands on a name already on the walk mints the identical
        // fact the whole-value branch mints — same kind, same null value, same
        // `[...chain, name]` shape.
        //
        // Only the back edge is minted. A compound value is not FOLLOWED (the
        // walk has no substituted value to continue with — the rest of the
        // value is literal text), and an embedded name nothing declares stays
        // rule 5's at use level rather than becoming a second `unresolved`
        // fact about this declaration. Every whole-value shape — plain loop,
        // self-loop, fallback-missing, fallback-cycle — is handled above and
        // never reaches here, so their facts are unchanged by construction.
        //
        // The not-followed half has one visible consequence, completed one
        // release later: a TAIL declaration whose walk enters a loop THROUGH
        // a compound value (`--tail: var(--a)` where `--a` closes a compound
        // loop) stops at that value and cannot know — mid-walk — that the
        // name it reached is inside a loop at all. The walk mints the loop's
        // own fact either way; the dependent declaration is re-marked
        // `cycle` by the completion pass in `resolveStylesheet`, which reads
        // the walk's finished results once every theme's walk has run.
        for (const name of primaryReferences(value)) {
          if (seen.has(name)) {
            return {
              resolvedValue: null,
              kind: "cycle",
              chain: [...chain, name],
              missingReference: null,
            };
          }
        }
        // A whole-value `light-dark(A, B)` is one of the two compound shapes
        // that EVALUATE (the other is the `color-mix()` below): the theme's
        // view picks ONE arm — dark views the dark arm, every other view the
        // light arm — and that arm is resolved through the same operand walk
        // `color-mix()` uses, so the arm may be a colour, a `var()` or a
        // readable `color-mix()`. The chosen arm becomes the resolved value;
        // `declaredValue` stays the `light-dark()` text as written, exactly as
        // a substituted `color-mix()`'s does.
        //
        // An arm that is not a colour here (unresolved, a loop, a form the
        // colour parser declines) leaves the token as written — unread, and
        // the unread-colours inventory lists it exactly as before. Only the
        // CHOSEN arm is walked: falling back to the other arm would claim the
        // view paints a colour it does not, and the OTHER view's walk answers
        // for that arm.
        const arms = lightDarkParts(value);
        if (arms !== null) {
          const arm = lightDarkArm(theme) === "dark" ? arms.dark : arms.light;
          const r = walkValue([...chain], new Set(seen), arm, theme);
          if (r.kind === "color" && r.resolvedValue !== null) {
            return { resolvedValue: r.resolvedValue, kind: r.kind, chain, missingReference: null };
          }
        }
        // A whole-value `color-mix()` is the other compound shape that
        // EVALUATES: each `var()` operand is replaced by that operand's
        // resolved colour in THIS theme's view, so the mix is computed from
        // what the theme actually paints. An operand that is not a colour here
        // (unresolved, a loop, a length) leaves the token as written — unread,
        // and rules 5/6 report it exactly as before. The substituted text
        // becomes the resolved value; `declaredValue` is untouched.
        const substituted = substituteColorMix(value, (operand) => {
          // A copy per operand: two operands sharing a base are a diamond,
          // not a loop.
          const r = walkValue([...chain], new Set(seen), operand, theme);
          return r.kind === "color" ? r.resolvedValue : null;
        });
        if (substituted !== null && substituted !== value) {
          const kind = classifyValue(substituted);
          if (kind === "color") {
            return { resolvedValue: substituted, kind, chain, missingReference: null };
          }
        }
        // A whole-value relative colour — `oklch(from var(--brand) calc(l - 0.1)
        // c h)`, `rgb(from var(--brand) r g b / 0.4)` — in rgb/hsl/oklab/oklch
        // is the fourth compound shape that EVALUATES: the origin is resolved
        // in THIS theme's view through the same per-operand walk `color-mix()`
        // uses (a copy per walk: a diamond, not a loop), converted into the
        // function's own space, and the channel slots are computed from it. The
        // evaluated absolute literal becomes the resolved value;
        // `declaredValue` stays as written. An origin that is not a colour here
        // (unresolved, a loop, `currentColor`, a system colour, an unreadable
        // `light-dark()`), or a slot the evaluator declines, leaves the token
        // as written — unread, listed as `relative-color` exactly as before.
        const relative = relativeColorParts(value);
        if (relative !== null) {
          const r = walkValue([...chain], new Set(seen), relative.origin, theme);
          // `parseColor`, not `parseTokenColor`: a bare HSL channel triple is
          // not a CSS origin colour.
          const origin = r.kind === "color" && r.resolvedValue !== null ? parseColor(r.resolvedValue) : null;
          const evaluated = origin === null ? null : evaluateRelativeColor(relative, origin);
          if (evaluated !== null && classifyValue(evaluated) === "color") {
            return { resolvedValue: evaluated, kind: "color", chain, missingReference: null };
          }
        }
        // A whole-value rgb()/hsl()/hwb()/lab()/lch()/oklab()/oklch() call whose
        // arguments are `var()` references is the third compound shape that
        // EVALUATES: each argument is resolved in THIS theme's view and its
        // text substituted, so `hsl(var(--h) 60% 50%)` reads as the literal
        // `hsl(120 60% 50%)` the dark view paints. An argument that does not
        // resolve to numeric channel text leaves the token as written.
        const channels = substituteFunctionalColor(value, (operand) => {
          // A copy per operand, as for `color-mix()`: a diamond, not a loop.
          const r = walkValue([...chain], new Set(seen), operand, theme);
          return r.resolvedValue !== null && CHANNEL_TEXT.test(r.resolvedValue.trim())
            ? r.resolvedValue.trim()
            : null;
        });
        if (channels !== null && channels !== value && classifyValue(channels) === "color") {
          return { resolvedValue: channels, kind: "color", chain, missingReference: null };
        }
        return { resolvedValue: value, kind: classifyValue(value), chain, missingReference: null };
      }
      const referenced = m[1];
      const fallback = m[2]?.trim();
      if (seen.has(referenced)) {
        return {
          resolvedValue: null,
          kind: "cycle",
          chain: [...chain, referenced],
          missingReference: null,
        };
      }
      const next = lookupOrRegistered(referenced, theme);
      if (!next) {
        if (fallback !== undefined && fallback !== "") {
          chain.push(referenced);
          seen.add(referenced);
          value = fallback;
          continue;
        }
        return {
          resolvedValue: null,
          kind: "unresolved",
          chain: [...chain, referenced],
          missingReference: referenced,
        };
      }
      chain.push(referenced);
      seen.add(referenced);
      value = next.value;
    }
  };

  const tokens: ResolvedToken[] = [];
  const absences: ThemeAbsence[] = [];

  // Themes only daisyUI plugin blocks declare (see
  // {@link ResolvedStylesheet.pluginThemes}). A same-named hand-written block
  // makes the theme the sheet's own reading again.
  const pluginThemes = themeNames.filter((name) => {
    const declaring = overrides.filter(
      (s) => (s.kind === "root" ? s.colorScheme : s.theme) === name,
    );
    return declaring.length > 0 && declaring.every((s) => s.daisyTheme === true);
  });

  // One theme's token rows. Extracted from the loop below so the implicit
  // `dark` view (minted AFTER the declared themes' walks, when the base palette
  // turns out to speak `light-dark()`) runs the exact same code — its rows are
  // ordinary rows, and nothing downstream can tell them apart except through
  // `implicitThemes`.
  const mintThemeTokens = (theme: string): void => {
    const names = new Set<string>([
      ...rootTable.keys(),
      ...(themeTables.get(theme)?.declarations.keys() ?? []),
      ...inlineTable.keys(),
    ]);
    for (const name of names) {
      const found = lookup(name, theme);
      if (!found) continue;
      const { resolvedValue, kind, chain, missingReference } = resolveValue(
        name,
        found.value,
        theme,
      );
      let color = kind === "color" ? parseTokenColor(resolvedValue as string) : null;
      let tokenKind = kind;
      // A bare R G B triple is a colour only through its wrapper. When every
      // use of THIS name is an rgb()/rgba() wrapper the triple is read as that
      // colour; any other evidence leaves it `non-color`, named by the
      // unread-colors inventory. The walk above is untouched, so a triple is
      // never a colour in `color-mix()` operand position.
      if (kind === "non-color" && resolvedValue !== null && rgbWrapped.has(name)) {
        const triple = parseRgbTriple(resolvedValue);
        if (triple !== null) {
          color = triple;
          tokenKind = "color";
        }
      }
      tokens.push({
        name,
        theme,
        origin: found.origin,
        declaredValue: found.value,
        resolvedValue,
        kind: tokenKind,
        color,
        translucent: color !== null && isTranslucent(color),
        chain,
        missingReference,
        line: found.line,
        ...(found.from !== undefined ? { importOrigin: found.from } : {}),
        ...(found.atTheme ? { atTheme: true as const } : {}),
      });
      if (found.origin === "inherited") {
        absences.push({ name, theme, inheritedValue: found.value });
      }
    }
  }

  for (const theme of themeNames) mintThemeTokens(theme);

  // ── The implicit `dark` view ──────────────────────────────────────────────
  // A base palette written in `light-dark()` has a dark view in the browser
  // whether or not the sheet declares one: the OS-dark user's `color-scheme`
  // paints the dark arm, and a collision that exists only there is invisible
  // to every declared theme. So when the base-level tables (the `:root` table
  // and the `@theme inline` alias layer — a light-dark() inside a NAMED
  // theme's block is invisible to this view, which is root plus the alias
  // layer, and cannot mint it) carry a whole-value `light-dark(A, B)`, and no
  // declared theme is named `dark` in any spelling (media, class, attribute),
  // the resolver adds a `dark` theme of its own: an EMPTY table, so every
  // token in it is inherited from `:root` and each `light-dark()` takes its
  // dark arm.
  //
  // The view is minted from the WRITING, not from evaluability — the browser's
  // dark view exists whether or not every arm resolves, and an arm that does
  // not is reported per view by the unread-colours inventory, the same honesty
  // a declared theme gets. (A whole-value check only: `light-dark()` embedded
  // in a compound value is out of scope and triggers nothing, exactly as it
  // stays unread.)
  //
  // Nothing downstream treats the view specially except through
  // `implicitThemes`: it resolves, judges and inventories like any theme, and
  // `rules/coverage.ts` marks its row `implicit: true` so a reader does not
  // mistake it for a declared block. A sheet that DOES declare a dark theme
  // (`.dark`, `[data-theme=dark]`, the media query — all spellings) keeps
  // byte-identical output, and a sheet with no base-level `light-dark()` never
  // gains a theme at all.
  const implicitThemes: string[] = [];
  if (
    themeNames.every((t) => !/^dark$/i.test(t)) &&
    [...rootTable.values(), ...inlineTable.values()].some((d) => lightDarkParts(d.value) !== null)
  ) {
    themeNames.push(IMPLICIT_DARK_THEME);
    themeTables.set(IMPLICIT_DARK_THEME, {
      theme: IMPLICIT_DARK_THEME,
      declarations: new Map(),
    });
    implicitThemes.push(IMPLICIT_DARK_THEME);
    mintThemeTokens(IMPLICIT_DARK_THEME);
  }

  // ── The dependent-declaration completion ─────────────────────────────────
  // A walk that STOPS at a compound value classifies that value as its
  // literal text — but per CSS custom-property semantics a declaration whose
  // value reaches, through substitution, a name inside a var() loop is
  // INVALID at computed-value time exactly like the loop's own members. The
  // walk cannot know that while it runs (the loop closes on some other
  // token's walk, and a compound value is never followed), so this pass
  // re-marks it after the fact. Additive, and fenced three ways:
  //
  //   1. The consult is over ALREADY-COMPUTED results, per theme: the loop
  //      MEMBERSHIP this theme's own view currently carries, looked up by
  //      name. Never a nested walk, never a compound value chased.
  //   2. Edges stay PRIMARY-position only — `primaryReferences` over the
  //      stopped value, the same scan the compound branch ran — so a name
  //      inside a var()'s fallback segment is still never consulted.
  //   3. Whole-value shapes are untouched by construction: their walks
  //      already closed above the compound branch (kind "cycle",
  //      resolvedValue null) and never enter this pass.
  //
  // ── MEMBERSHIP, not the walker's kind-carrying identity ──────────────────
  // 0.1.21 consulted a SNAPSHOT of the tokens the WALK minted `cycle`, taken
  // once before the pass ran, and the pass's own re-marks never entered it.
  // That made the verdict depend on which member's walk happened to close
  // the loop — a resolver-internal fact invisible in the CSS. In a
  // compound-closed loop (`--divider: 1px solid var(--divider-color);
  // --divider-color: var(--divider)`) only `--divider-color` is walk-minted,
  // so `--tail: 3px solid var(--divider-color)` fired while the
  // byte-identical `--tail: 3px solid var(--divider)` stayed silent and was
  // classified as literal text. The consult now asks the MEMBERSHIP question
  // instead — is the referenced name inside a var() loop in this theme's
  // view? — and asks it of the CURRENT results rather than of a frozen copy.
  //
  // `cycles` is exactly that membership set: a token carries `kind: "cycle"`
  // precisely when its own walk reaches a loop, so the theme's cycle-marked
  // NAMES are the theme's declared loop membership — every declared name on
  // any cycle chain is itself cycle-marked once this pass has run to its
  // fixed point. (A chain can also carry a name NOTHING declares: the
  // fallback-missing step of `--a: var(--nope, var(--a))` puts `--nope` on
  // `--a`'s chain. `--nope` names no declaration, so `var(--nope)` falls back
  // to unset/inherit — rule 5's population, not a loop — and consulting a
  // bare chain name set would re-mark its consumers as cyclic. Reading the
  // membership through the TOKEN table excludes it by construction: an
  // undeclared name has no token to be a member.)
  //
  // ── The fixed point ──────────────────────────────────────────────────────
  // The membership set GROWS as the pass re-marks, so one pass is not the
  // answer: `--c1: calc(var(--loop-a) + 1px)` is re-marked from the walk's
  // own loop, and `--c2: calc(var(--c1) + 1px)` — invalid at computed-value
  // time for the same reason, the guarantee-invalid value propagating — can
  // only be seen once `--c1` is. So the pass repeats until a round re-marks
  // nothing. Each round reads a SNAPSHOT taken at its start, so the outcome
  // never depends on the order tokens sit in; each round that changes
  // anything marks at least one candidate, and a kind never goes back, so
  // the round count is bounded by the theme's candidate count (the loop also
  // carries that bound explicitly rather than trusting the argument).
  //
  // The chain carries the stopping walk's path plus the loop it depends on,
  // spelled the way the walk WOULD have closed had the compound value been
  // substitutable: the referenced member's name, then that member's own walk
  // up to the first name the stopped walk has already visited — closing
  // there — or the member's own closing repeat when the two share nothing.
  // The member's walk is read from its CURRENT chain, so a member the pass
  // itself completed contributes the completed spelling and a dependent two
  // hops out closes on the loop rather than on the hop. That keeps the
  // discipline the whole-value walk follows: the chain's last element is the
  // first revisited name, so loop-set grouping (sorted unique names) makes
  // the dependent walk its own finding beside the loop's — exactly
  // cycle-reference's documented two-findings semantics — while a loop
  // member healed into the same set merely joins the loop's group as a
  // rotation (same set, same finding count; the deterministic representative
  // may rotate, which the landed dedupe doctrine calls equivalent).
  //
  // What the pass no longer waits for: the names-only mint above runs first,
  // per theme, so a loop no walk closes — every member stopping at its own
  // compound value (`--m1: 1px solid var(--m2); --m2: 1px solid var(--m1)`,
  // the residual this pass pinned through 0.1.22) is already in the
  // membership map by the time this pass consults it. The loop's members are
  // minted `cycle` before the candidates are collected below, and a
  // dependent that enters such a loop — through a whole-value edge or a
  // compound stop of its own — resolves on this pass's fixed point with no
  // further change. That closes the minting half the residual named; the
  // completing half below is unchanged.
  for (const theme of themeNames) {
    // ── The names-only mint runs BEFORE this pass collects its candidates ──
    // The view's declared names, built the way the walk loop builds them
    // (base table, then the theme's own, then the alias namespace), so the
    // graph reads the same values the walks read. A loop the mint marks is
    // membership the rounds below consult; a member it marks is never a
    // candidate (its kind is already `cycle`), and a dependent that enters
    // the loop completes on the fixed point with no further change.
    const viewNames = new Set<string>([
      ...rootTable.keys(),
      ...(themeTables.get(theme)?.declarations.keys() ?? []),
      ...inlineTable.keys(),
    ]);
    mintNamesOnlyCycles(theme, tokens, viewNames, lookup);

    // This theme's own token rows, once: the membership view is read from
    // them every round, and the candidates are the subset of them whose walk
    // STOPPED at a value it could not follow (`resolvedValue !== null` — the
    // `classifyValue` fall-through). A re-marked index leaves the candidate
    // list; it stays in the theme's rows, where the next round reads it as
    // membership.
    const rows: number[] = [];
    let candidates: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.theme !== theme) continue;
      rows.push(i);
      if (t.kind !== "cycle" && t.resolvedValue !== null) candidates.push(i);
    }
    const bound = candidates.length;
    for (let round = 0; round < bound && candidates.length > 0; round++) {
      // This round's view of the theme's loop membership, read before any of
      // this round's re-marks land — so the round is order-independent.
      const cycles = new Map<string, ResolvedToken>();
      for (const i of rows) {
        const t = tokens[i]!;
        if (t.kind === "cycle") cycles.set(t.name, t);
      }
      if (cycles.size === 0) break;
      const remaining: number[] = [];
      for (const i of candidates) {
        const t = tokens[i]!;
        const referenced = primaryReferences(t.resolvedValue as string).find((n) =>
          cycles.has(n),
        );
        if (referenced === undefined) {
          remaining.push(i);
          continue;
        }
        const walk = cycles.get(referenced)!.chain;
        // Where the stopped walk closes inside the member's walk: the first
        // name of it the stopped walk has already visited, or — when the two
        // share nothing — the member's own closing repeat. A cycle chain
        // always ends in a repeat, so `cut` is at least 1 either way (the
        // referenced name itself is never on the stopped walk: the compound
        // branch would have closed on it mid-walk).
        const seen = new Set<string>(t.chain);
        let cut = walk.findIndex((name) => seen.has(name));
        if (cut === -1) cut = walk.length - 1;
        tokens[i] = {
          ...t,
          resolvedValue: null,
          kind: "cycle",
          color: null,
          translucent: false,
          chain: [...t.chain, referenced, ...walk.slice(1, cut + 1)],
        };
      }
      if (remaining.length === candidates.length) break;
      candidates = remaining;
    }
  }

  const byTheme = new Map<string, ResolvedToken[]>();
  for (const t of tokens) {
    const list = byTheme.get(t.theme) ?? [];
    list.push(t);
    byTheme.set(t.theme, list);
  }

  return {
    themes: themeNames,
    implicitThemes,
    pluginThemes,
    tokens,
    absences,
    stylesheet: sheet,
    registeredTokens: [...registered.entries()]
      .sort(([a], [b]) => byPath(a, b))
      .map(([name, reg]) => ({
        name,
        value: reg.value,
        kind: classifyValue(reg.value),
        line: reg.line,
        ...(reg.origin !== undefined ? { importOrigin: reg.origin } : {}),
      })),
    tokensFor(theme) {
      return byTheme.get(theme) ?? [];
    },
    token(name, theme) {
      return (byTheme.get(theme) ?? []).find((t) => t.name === name);
    },
    collisionGroups(theme) {
      const groups = new Map<string, string[]>();
      for (const t of byTheme.get(theme) ?? []) {
        if (t.kind !== "color" || t.color === null) continue;
        const key = toCss(t.color);
        const names = groups.get(key) ?? [];
        names.push(t.name);
        groups.set(key, names);
      }
      return [...groups.entries()]
        .filter(([, names]) => names.length > 1)
        .map(([value, names]) => ({ theme, value, names: [...names].sort() }))
        .sort((a, b) => a.value.localeCompare(b.value));
    },
  };
}

/** Convenience: parse and resolve in one call. */
export function resolveCss(source: string): ResolvedStylesheet {
  return resolveStylesheet(parseStylesheet(source));
}

/**
 * Replace every `var()` operand of a whole-value `color-mix()` — nested
 * `color-mix()` operands included — with the colour text `resolveOperand`
 * returns for it, rebuilding `color-mix(in <space>, A [N%], B [M%])`.
 *
 * Returns the value unchanged when it is not a two-item `color-mix()` or holds
 * no `var()` operand (the caller's classifier then judges the literal text),
 * and `null` when a `var()` operand could not be resolved to a colour — the
 * token must then stay as written.
 */
function substituteColorMix(
  value: string,
  resolveOperand: (operand: string) => string | null,
): string | null {
  const parts = colorMixParts(value);
  if (parts === null) return value;
  const rebuilt: string[] = [];
  let changed = false;
  for (const item of [parts.first, parts.second]) {
    let operand = item.color;
    if (VAR_ONLY.test(operand)) {
      const resolved = resolveOperand(operand);
      if (resolved === null) return null;
      operand = resolved;
      changed = true;
    } else {
      const nested = substituteColorMix(operand, resolveOperand);
      if (nested === null) return null;
      if (nested !== operand) changed = true;
      operand = nested;
    }
    rebuilt.push(item.percent === null ? operand : `${operand} ${item.percent}%`);
  }
  // Untouched when nothing was substituted, so a literal mix keeps its bytes.
  return changed ? `color-mix(in ${parts.space}, ${rebuilt[0]}, ${rebuilt[1]})` : value;
}

/** The colour functions whose `var()` arguments are evaluated per theme view. */
const FUNCTIONAL_COLORS = new Set([
  "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch",
]);

const CHANNEL_NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|deg|grad|rad|turn)?`;
const CHANNEL_ITEM = String.raw`(?:${CHANNEL_NUMBER}|none)`;
/**
 * The text a `var()` argument may resolve to for the call to be rebuilt: one or
 * more numbers, percentages, angles or `none`, separated by whitespace, commas
 * or a `/` — a single channel (`120`) or a bare triple (`222 47% 11%`). Anything
 * else (`red`, `calc(...)`, a colour) declines.
 */
const CHANNEL_TEXT = new RegExp(
  String.raw`^${CHANNEL_ITEM}(?:(?:\s*[,/]\s*|\s+)${CHANNEL_ITEM})*$`,
  "i",
);

/**
 * Replace every top-level `var()` argument of a whole-value `rgb()` / `hsl()` /
 * `hwb()` / `lab()` / `lch()` / `oklab()` / `oklch()` call with the text
 * `resolveOperand` returns for it, keeping the original separators.
 *
 * Returns the value unchanged when it is not such a call, is a relative-colour
 * (`from`) form, or holds no top-level `var()` argument; and `null` when an
 * argument could not be evaluated: a `var()` that does not resolve to channel
 * text, or a `var()` nested inside another argument (`calc(var(--h) + 10)`).
 */
function substituteFunctionalColor(
  value: string,
  resolveOperand: (operand: string) => string | null,
): string | null {
  const v = value.trim();
  const open = v.match(/^([a-zA-Z]+)\(/);
  if (open === null || !FUNCTIONAL_COLORS.has(open[1]!.toLowerCase()) || !v.endsWith(")")) {
    return value;
  }
  const bodyStart = open[0].length;
  const body = v.slice(bodyStart, -1);
  // The call's own closing paren must be the last character.
  let depth = 0;
  for (const ch of body) {
    if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) return value;
  }
  if (depth !== 0 || /^\s*from(?:\s|$)/i.test(body)) return value;

  let out = "";
  let changed = false;
  let i = 0;
  while (i < body.length) {
    const ch = body[i]!;
    if (/[\s,/]/.test(ch)) {
      out += ch;
      i++;
      continue;
    }
    let j = i;
    let d = 0;
    for (; j < body.length; j++) {
      const c = body[j]!;
      if (c === "(") d++;
      else if (c === ")") d--;
      else if (d === 0 && /[\s,/]/.test(c)) break;
    }
    const token = body.slice(i, j);
    if (VAR_ONLY.test(token)) {
      const resolved = resolveOperand(token);
      if (resolved === null) return null;
      out += resolved;
      changed = true;
    } else if (/var\(/i.test(token)) {
      return null;
    } else {
      out += token;
    }
    i = j;
  }
  return changed ? `${v.slice(0, bodyStart)}${out})` : value;
}

function classifyValue(value: string): TokenKind {
  return parseTokenColor(value) === null ? "non-color" : "color";
}
