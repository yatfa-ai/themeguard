/**
 * Rule 4 — FAMILY CONSISTENCY, and the per-theme coverage facts it is measured
 * over.
 *
 * The first three rules all judge WITHIN a theme. The cross-theme question a
 * token author most needs — what does each theme actually receive? — is
 * answered here, in two halves kept apart the same way the resolver and the
 * rules are:
 *
 *   1. COVERAGE (a fact inventory, never a judgement). {@link coverageReport}
 *      marks every base-theme (`:root`) token per theme as `overridden` — the
 *      theme declares it itself — or `inherited` — the theme says nothing and
 *      the base value flows in — each with the kind the theme's copy resolves
 *      to (colour vs non-colour). Inherited is NORMAL, not a defect: the
 *      theme-independent tokens (focus geometry, control sizing, transitions)
 *      deliberately have no override, and inventing a finding for them would
 *      be inventing intent. The resolver already represents the fact —
 *      `absences` and `origin` — so this is a re-arrangement of data the
 *      resolver vouches for, never a second parser.
 *
 *      The POPULATION boundary, stated rather than left to look like an
 *      oversight: a name declared only inside one theme's own block is
 *      outside this inventory BY CONSTRUCTION, because the population is the
 *      base theme's (`:root`) names and a name in no base table is not a base
 *      token in any view — including the views that lack it. That is why a
 *      report can say "root: declares all 2 base tokens" while a third token
 *      is missing from that very view: the inventory's job is the base
 *      tokens' overridden/inherited split, and the per-theme availability of
 *      theme-only names is a DIFFERENT question, judged by
 *      `theme-partial-token` (`rules/theme-partial-token.ts`) straight off
 *      the resolver's `kind: "unresolved"` fact. Widening this inventory to
 *      union every theme's names would change every theme's headline count
 *      and answer a question no reader asked; the gap this paragraph names
 *      is claimed by rule 9 instead.
 *
 *      REGISTRATIONS ARE BASE-LEVEL BY CSS SEMANTICS, so they join the
 *      population. An `@property` registration with a usable initial value is
 *      not theme-scoped: its name resolves to that value in every theme that
 *      declares nothing over it, `:root` included. A sheet that declares
 *      tokens only through `@property` therefore has base tokens, and an
 *      inventory that counted "0 base tokens" for it would contradict rule 5,
 *      which already treats the name as declared. The population is the
 *      declared `:root` names UNION the registered names
 *      ({@link ResolvedStylesheet.registeredTokens}); a registered name that
 *      a theme (or `:root`) declares takes the ordinary `overridden` path, and
 *      one nothing declares in that theme is `registered` — the initial value
 *      flows in. This is NOT the widening to theme-block-only names the
 *      paragraph above refuses (that question is rule 9's): a theme-only name
 *      with no registration stays outside, and a registered name is in
 *      because the registration makes it base-level, not because some theme
 *      declares it. A registration mints no token row, so nothing else about
 *      the resolver's populations moves; a sheet with no registrations
 *      reports exactly what it did before.
 *      IMPLICIT THEMES are inventoried like any other. A theme no scope
 *      declares — today the implicit `dark` view the resolver mints for a
 *      base palette written in `light-dark()` with no declared dark theme —
 *      carries the same declared/inherited split (all `inherited`: its own
 *      table is empty by construction), and its row is marked `implicit: true`
 *      so the reader knows the view is the OS-dark one, not a declared block.
 *      The finding half of this rule can never fire on such a view: its
 *      evidence demands a sibling the theme DECLARES, and it declares nothing.
 *   2. THE FINDING (the evidence-bearing half, exit-code-active like the other
 *      rules). {@link familyConsistencyRule} reports an inherited token when
 *      the theme's OWN declarations prove per-theme tuning of its family: at
 *      least one member sharing the token's DECLARED family head is
 *      overridden. That is the mixed shape — a theme that re-declares
 *      `--app-success-border`, `--app-success-surface` and friends but not
 *      `--app-success` itself has tuned the family and silently kept the base
 *      value for the one member it did not restate. The overridden siblings
 *      are the evidence, and they travel with the finding so the verdict can
 *      be checked rather than taken. The resolved value rides along as a
 *      courtesy when the member's chain resolves; when it does not, there is
 *      no value to carry and the evidence omits the key — `resolvedValue` is
 *      typed `string`, and a `null` is no string — while `kind` names the
 *      no-value state on every finding, so an absent key reads as "nothing
 *      resolves here" and never as a forgotten one.
 *
 * ── Why the family head is the hinge, and why it is read, never guessed ────
 * Family membership is {@link TokenNames.head}'s derivation, unchanged: a
 * prefix is only a family head when the stylesheet ITSELF declares that
 * shorter name. The discipline is what keeps this rule from over-firing. The
 * calibration stylesheet inherits `--app-solid-label` in winter, and a naive
 * "inherited token that shares a prefix with an overridden token" reading
 * reports it — its prefix neighbour `--app-solid-hover` IS overridden. But
 * `--app-solid` is never declared, so `--app-solid-label` is its own head, the
 * `--app-solid-*` names are a DIFFERENT family, and the correct answer is no
 * finding: the stylesheet's declarations say nothing about a family there, and
 * a rule that reported one would be reporting a vocabulary it invented.
 *
 * ── What is deliberately NOT reported ──────────────────────────────────────
 *   - WHOLLY-INHERITED FAMILIES. When a theme re-declares no member of a
 *     family, inheritance is the theme's whole answer and there is nothing to
 *     cite: no finding, listing only. The fixture's control-height, radius,
 *     sidebar, transition and font families are exactly this, and they are the
 *     reason the correct finding set over the live stylesheet is 7 and not 8.
 *   - ANY VALUE-CORRECTNESS JUDGEMENT. The finding says a value flowed in
 *     un-restated; which value SHOULD win — the theme's tuning or the base —
 *     is a design decision this package has no standing to make, the same
 *     stance `collision` takes on which side of a collision should move.
 *   - THE ALIAS LAYER. `@theme inline` names are a reference layer (see
 *     `dead-token.ts`): they never resolve with origin `declared`, so they can
 *     be neither the inherited token nor the evidence, and a family finding
 *     never cites one.
 *   - SORTED-ADJACENCY REVIVED. Which tokens form a family is read from
 *     declared heads — the derivation `scale-collapse.ts` documents in its
 *     refutation of lightness-sorted adjacency, whose manufacture of pairs the
 *     fixture denies applies with equal force here.
 *   - TRANSLUCENCY IS IRRELEVANT. This is a declaration-PRESENCE fact, never a
 *     colour measurement, so a translucent value is reported like any other.

 *
 * The coverage half carries no exit-code weight anywhere: the CLI prints it as
 * an informational section under the `skipped` precedent — counted, named,
 * headline even at zero — and only the findings half is a rule.
 */

import { PARTIAL_MEDIUM_THEMES } from "../parse.js";
import { ROOT_THEME, type ResolvedStylesheet } from "../resolve.js";
import type { TokenKind } from "../resolve.js";
import { positionClause, siteFromToken, type Finding, type FindingSite } from "./finding.js";
import { TokenNames } from "./tokens.js";

/** Whether the theme declares the base token itself or inherits it. */
export type CoverageStatus =
  /** The theme declares the token in its own scope. */
  | "overridden"
  /** The theme declares nothing; the value comes from `:root`. */
  | "inherited"
  /**
   * The name is an `@property` registration no scope in this theme's view
   * declares; its `initial-value` flows in. Only a registered name can have
   * this status — there is no `:root` declaration to inherit it from.
   */
  | "registered";

/** One base-theme token, as one theme receives it. */
export interface CoverageEntry {
  readonly name: string;
  readonly status: CoverageStatus;
  /**
   * What the theme's copy of the token resolves to. An inherited token
   * resolves through the THEME, so this is per-theme data, not a property of
   * the name: a `var()` at `:root` pointing at a token only one theme declares
   * is a colour there and unresolved elsewhere, and coverage reports what each
   * theme actually receives rather than what the name means at `:root`.
   */
  readonly kind: TokenKind;
}

/** Per theme, how the theme's token set relates to the base theme's. */
export interface ThemeCoverage {
  readonly theme: string;
  /** How many base-theme (`:root`) tokens are in scope for this theme. */
  readonly baseTokens: number;
  /** The base tokens this theme declares itself, sorted by name. */
  readonly overridden: readonly CoverageEntry[];
  /**
   * The base tokens this theme inherits from `:root`, sorted by name. The root
   * theme is the base and inherits nothing; a theme-independent token lives
   * here by design, which is why this is a listing and not a defect set.
   */
  readonly inherited: readonly CoverageEntry[];
  /**
   * The registered names no scope in this theme's view declares, sorted by
   * name: the `@property` initial value flows in. Present ONLY when non-empty,
   * so a sheet without registrations reports (and serialises) exactly what it
   * did before registrations were inventoried.
   */
  readonly registered?: readonly CoverageEntry[];
  /**
   * True only on a theme NO scope declares — the implicit `dark` view the
   * resolver minted for a base palette written in `light-dark()` when the
   * sheet declares no dark theme ({@link ResolvedStylesheet.implicitThemes}).
   * Its every entry is `inherited`, because the view's own table is empty by
   * construction; the flag keeps a reader from mistaking it for a declared
   * block. Absent on every declared theme, so a sheet whose every theme is
   * declared serialises exactly what it did before.
   */
  readonly implicit?: boolean;
  /**
   * True only on a theme declared ONLY by daisyUI `@plugin "daisyui/theme"`
   * blocks ({@link ResolvedStylesheet.pluginThemes}). daisyUI merges such a
   * block over its own built-in theme of that name, so a base token the block
   * does not write is not known to come from `:root`: {@link inherited} is
   * left empty and no inheritance is asserted. Absent on every other theme.
   */
  readonly plugin?: boolean;
}

/**
 * Per theme, every base-theme token marked overridden or inherited.
 *
 * A fact inventory over the resolver's own output — `tokensFor(ROOT_THEME)`
 * and `registeredTokens` for the population, `absences`/`origin` for the
 * split, `token()` for the per-theme kind. No rule runs here and nothing is
 * judged.
 */
export function coverageReport(
  resolved: ResolvedStylesheet,
): readonly ThemeCoverage[] {
  const declaredBase = resolved
    .tokensFor(ROOT_THEME)
    .filter((t) => t.origin === "declared")
    .map((t) => t.name);
  // Registered names join the population unless the sheet already speaks for
  // them: a name declared at `:root` is in already, and one the `@theme inline`
  // alias layer carries (a root row that is not `declared`) is an alias — the
  // layer this inventory has always left out, which the alias wins over a
  // registration in the resolver's lookup anyway.
  const inPopulation = new Set(declaredBase);
  const registeredFact = new Map(resolved.registeredTokens.map((r) => [r.name, r] as const));
  const registeredOnly = new Set<string>();
  for (const r of resolved.registeredTokens) {
    if (inPopulation.has(r.name)) continue;
    if (resolved.token(r.name, ROOT_THEME) !== undefined) continue;
    registeredOnly.add(r.name);
  }
  const baseNames = [...declaredBase, ...registeredOnly].sort();

  return resolved.themes.map((theme) => {
    const overridden: CoverageEntry[] = [];
    const inherited: CoverageEntry[] = [];
    const registered: CoverageEntry[] = [];
    const plugin = resolved.pluginThemes.includes(theme);
    for (const name of baseNames) {
      const token = resolved.token(name, theme);
      if (token === undefined) {
        // Only a registered-only name can be missing from a theme's rows: every
        // declared base name resolves in every theme (own scope, then `:root`).
        // Nothing in this theme declares it, so the initial value flows in.
        const fact = registeredFact.get(name);
        if (fact === undefined) continue;
        registered.push({ name, status: "registered", kind: fact.kind });
        continue;
      }
      const entry: CoverageEntry = {
        name,
        status: token.origin === "declared" ? "overridden" : "inherited",
        kind: token.kind,
      };
      if (entry.status === "inherited") {
        // A plugin theme's unwritten tokens come from daisyUI, not `:root`.
        if (!plugin) inherited.push(entry);
      } else overridden.push(entry);
    }
    return {
      theme,
      baseTokens: baseNames.length,
      overridden,
      inherited,
      ...(registered.length > 0 ? { registered } : {}),
      ...(resolved.implicitThemes.includes(theme) ? { implicit: true as const } : {}),
      ...(plugin ? { plugin: true as const } : {}),
    };
  });
}

/**
 * Rule 4 — an inherited token whose family the theme's own declarations tune.
 *
 * The evidence predicate demands a SIBLING, not a prefix match: a member
 * sharing the token's declared family head, overridden by THIS theme. A theme
 * that declares nothing about the family provides no evidence, and an
 * undeclared family head means there is no family to tune (see the module
 * docstring's `--app-solid-label` case).
 */
export function familyConsistencyRule(
  resolved: ResolvedStylesheet,
  names: TokenNames = new TokenNames(resolved),
): Finding[] {
  const findings: Finding[] = [];

  // Family membership runs over the stylesheet's own names, alias layer
  // excluded — an alias restates a token under a second name and tunes
  // nothing. (They are excluded twice over: they never resolve with origin
  // `declared` either, so they could not be evidence regardless.)
  const members = [...names.declared].filter((n) => !names.isAlias(n)).sort();

  for (const theme of resolved.themes) {
    // A `print` / `forced-colors` block restates only the few tokens that
    // medium needs; the rest inheriting is its normal shape, not a family
    // left half-tuned (see {@link PARTIAL_MEDIUM_THEMES}).
    if (PARTIAL_MEDIUM_THEMES.includes(theme)) continue;
    // A daisyUI plugin theme is merged over daisyUI's own built-in theme, so
    // "inherited from :root" is not a fact about it (see {@link
    // ResolvedStylesheet.pluginThemes}).
    if (resolved.pluginThemes.includes(theme)) continue;
    for (const token of resolved.tokensFor(theme)) {
      if (token.origin !== "inherited") continue;
      const head = names.head(token.name);
      const overriddenSiblings = members.filter(
        (n) =>
          n !== token.name &&
          names.head(n) === head &&
          resolved.token(n, theme)?.origin === "declared",
      );
      if (overriddenSiblings.length === 0) continue;
      // The finding is a declaration-PRESENCE fact; the resolved value is a
      // courtesy beside it, and a courtesy must not lie. `resolvedValue` is
      // typed `string | null` — `null` when the chain does not resolve — and
      // `Finding["evidence"]` is typed `string | number | readonly string[]`,
      // so a cast would ship a runtime `null` through a `string` field to
      // every consumer reading the declared type. When there is no value,
      // there is no key: the evidence omits it, the message says the chain
      // does not resolve, and `kind` rides on EVERY finding so the absence
      // explains itself.
      const valueClause =
        token.resolvedValue === null
          ? `its var() chain does not resolve in this theme`
          : `resolving to ${token.resolvedValue}`;
      // WHERE the inherited value comes from: the `:root` declaration this
      // theme is silently reading. The token's origin is `inherited` by the
      // guard at the top of the loop, so `line` is the BASE declaration's line
      // — the one to copy into the theme's own block, which is exactly the
      // remedy this finding implies and the question it could not answer
      // before. (It is never a line in the theme's block: a theme that declared
      // the member would not be inheriting it.) When the base declaration was
      // spliced in over an `@import` edge, `siteFromToken` carries its file, so
      // the citation names the file to copy from rather than a line in the
      // reader's own.
      const sites: FindingSite[] = [siteFromToken(token.name, token)];
      findings.push({
        rule: "family-consistency",
        theme,
        tokens: [token.name],
        message:
          `${token.name} is inherited from :root in theme "${theme}" (${valueClause}) ` +
          `while the same theme declares ` +
          `${overriddenSiblings.join(", ")} — the theme tunes this family, so ` +
          `the member it does not re-declare silently keeps the base value. ` +
          positionClause(sites),
        sites,
        evidence: {
          familyHead: head,
          /** The `:root` declaration's value, as written. */
          inheritedValue: token.declaredValue,
          /**
           * What the theme's copy resolves to — colour, non-colour, or one of
           * the two no-value kinds. Present on every finding, so a missing
           * `resolvedValue` reads as "nothing resolves here", never as a
           * forgotten one.
           */
          kind: token.kind,
          /**
           * What the theme actually receives, after `var()` substitution.
           * Omitted when the chain does not resolve: the field is typed
           * `string`, and `null` is no string. The absence is the honest
           * form of "there is no value here".
           */
          ...(token.resolvedValue === null
            ? {}
            : { resolvedValue: token.resolvedValue }),
          /** The overridden family members cited as evidence, sorted. */
          overriddenSiblings,
        },
      });
    }
  }
  return findings;
}
