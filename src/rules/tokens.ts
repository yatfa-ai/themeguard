/**
 * The naming facts the rules read a stylesheet's STRUCTURE from.
 *
 * A design-token stylesheet encodes structure in its names — `--app-surface`,
 * `--app-surface-raised` and `--app-surface-hover` are one role and two
 * variants of it — and every rule needs that structure to
 * avoid reporting a family's own internal arrangement as a defect.
 *
 * Nothing here parses names for their own sake. A prefix is only ever treated
 * as a family head when the stylesheet ITSELF declares that shorter name, so
 * the structure is read out of the declarations rather than guessed from a
 * vocabulary themeguard invented. `--app-neutral-on-surface` has no family in
 * this fixture because `--app-neutral` is not declared, and that is the correct
 * answer rather than a gap.
 */

import type { ResolvedStylesheet } from "../resolve.js";
import { registeredInitialValues } from "../parse.js";

/**
 * Suffixes that name an INTERACTION STATE of the token they are attached to.
 *
 * Used only to pair `X` with `X-hover` when BOTH are declared — the suffix
 * never classifies a token on its own, so a token named `--brand-active` with
 * no `--brand` beside it is not treated as anything's state.
 */
export const STATE_SUFFIXES = [
  "hover",
  "active",
  "pressed",
  "focus",
  "disabled",
  "selected",
  "visited",
] as const;

export type StateSuffix = (typeof STATE_SUFFIXES)[number];

export interface StatePair {
  /** The resting token. */
  readonly base: string;
  /** The token naming a state of it. */
  readonly state: string;
  readonly suffix: StateSuffix;
}

/**
 * The last name segment of a family head under which a TEXT HIERARCHY is
 * written: `--text-muted`, `--app-fg-subtle`, `--ink-faint`. A CLOSED list — a
 * tier word under any other head (`--border-muted`, `--primary-faint`) names a
 * variant of that role, not a step in a text ramp, and is not paired.
 */
export const TEXT_TIER_HEADS = ["text", "fg", "foreground", "content", "ink"] as const;

/**
 * The ordered tier chains, most prominent first. Two chains, and they never
 * cross: `muted` is not a step of the `secondary → tertiary → quaternary`
 * ramp, so a sheet declaring both has two independent hierarchies, and a pair
 * across them is not a comparison the author asserted.
 */
export const TIER_CHAINS: readonly (readonly string[])[] = [
  ["secondary", "tertiary", "quaternary"],
  ["muted", "subtle", "faint"],
];

export interface TierPair {
  /** The more prominent tier of the pair — the earlier chain member. */
  readonly upper: string;
  /** The next DECLARED member of the same chain after {@link upper}. */
  readonly lower: string;
  /** The tier word `lower` is written with (`faint`, `quaternary`, …). */
  readonly tier: string;
}

/**
 * Suffixes that name the FOREGROUND ROLE of the surface token they are attached
 * to: `--primary` / `--primary-foreground`, `--card` / `--card-fg`. This is the
 * shadcn / Radix / Material convention, and it is a pairing the author wrote
 * into the names themselves — a foreground exists to be painted ON its surface.
 *
 * Like {@link STATE_SUFFIXES} the suffix never classifies a token alone; it is
 * only consulted by {@link surfaceCandidates} to propose the surface a name may
 * be the foreground of, and the caller then requires that surface to be
 * declared too.
 */
export const FOREGROUND_SUFFIXES = ["foreground", "fg", "text", "ink", "label", "contrast"] as const;

/**
 * The names `name` could be the FOREGROUND of, derived from its spelling alone.
 *
 *   `--primary-foreground`  → `--primary`            (suffix form)
 *   `--accent-on-surface`   → `--accent-surface`     (`<head>-on-<rest>` form)
 *   `--on-primary`          → `--primary`            (prefix form, empty head)
 *
 * The result is only a list of candidates: the caller keeps the ones the
 * stylesheet actually declares, so a name that merely ends in `-text` with no
 * surface beside it is nothing's foreground.
 */
export function surfaceCandidates(name: string): string[] {
  const bare = name.replace(/^--/, "");
  const out: string[] = [];
  for (const suffix of FOREGROUND_SUFFIXES) {
    if (bare.endsWith(`-${suffix}`) && bare.length > suffix.length + 1) {
      out.push(`--${bare.slice(0, -(suffix.length + 1))}`);
    }
  }
  if (bare.startsWith("on-") && bare.length > 3) out.push(`--${bare.slice(3)}`);
  let at = bare.indexOf("-on-", 1);
  while (at !== -1) {
    const head = bare.slice(0, at);
    const rest = bare.slice(at + 4);
    if (rest.length > 0) out.push(`--${head}-${rest}`);
    at = bare.indexOf("-on-", at + 1);
  }
  return [...new Set(out)];
}

export class TokenNames {
  /** Every custom property the stylesheet declares, in any scope. */
  readonly declared: ReadonlySet<string>;
  /**
   * The names declared in an `@theme inline` block.
   *
   * Tailwind v4's alias namespace is a BUILD-TIME API, not a palette: each
   * entry is a `var()` pointing at a palette token, and it is consumed by
   * generated utility classes that do not exist in this stylesheet. It is
   * therefore a REFERENCE LAYER — it proves the tokens it points at are used —
   * and never a judged population of its own. Judging it reports the whole
   * namespace as dead (64 of the fixture's 66 naive dead tokens) and reports
   * every alias as a collision with the token it aliases.
   */
  readonly aliasLayer: ReadonlySet<string>;
  /**
   * The names declared in a plain Tailwind v4 `@theme { … }` block (`@theme`,
   * `@theme static`, `@theme default`) — the palette Tailwind turns into
   * utilities (`--color-brand-500` → `bg-brand-500`) — and in a daisyUI v5
   * `@plugin "daisyui/theme" { … }` block, whose consumers are daisyUI's
   * generated utilities, equally invisible to a source read.
   *
   * Unlike {@link aliasLayer} these are judged declarations: the literals ARE
   * the palette, so collision, scale-collapse, duplicate-declaration, coverage
   * and family-consistency read them like any `:root` token, and
   * {@link isAlias} is false for them. The one thing a source read cannot
   * establish is whether they are USED — their consumers are generated
   * utilities that do not appear in the stylesheet — so `dead-token` alone
   * skips them, through {@link isThemeLayer}. A name also declared by an
   * ordinary scope is still in this set: the exemption is by name, because the
   * utility consumer reaches the name whichever scope won the cascade.
   */
  readonly themeLayer: ReadonlySet<string>;

  /**
   * The names an `@property` registration gives an initial value (see
   * {@link registeredInitialValues}). Deliberately NOT part of
   * {@link declared}: a registration is not a scope declaration, so it joins no
   * family, pair or collision population. It counts only for the question
   * "does this name resolve?", which is rule 5's — see {@link resolves}.
   */
  readonly registered: ReadonlySet<string>;

  /**
   * The names the page's own inline style surfaces establish — the config's
   * `inline` key (`Stylesheet.inline`), each read as TEXT out of `style="…"`
   * attribute values and literal `setProperty('--x', …)` first arguments.
   * Deliberately NOT part of {@link declared}: the page establishes the name
   * outside any stylesheet, so it is no sheet declaration — it joins no
   * family, no dead-token candidate list, no coverage population. Like
   * {@link registered} it counts only for the question "does this name
   * resolve?", which is rule 5's — see {@link resolves}.
   */
  readonly inline: ReadonlySet<string>;

  private readonly heads = new Map<string, string>();

  constructor(resolved: ResolvedStylesheet) {
    const declared = new Set<string>();
    const alias = new Set<string>();
    const themeLayer = new Set<string>();
    for (const scope of resolved.stylesheet.scopes) {
      for (const d of scope.declarations) {
        declared.add(d.name);
        if (scope.kind === "theme-inline") alias.add(d.name);
        if (scope.atTheme || scope.daisyTheme) themeLayer.add(d.name);
      }
    }
    this.declared = declared;
    this.aliasLayer = alias;
    this.themeLayer = themeLayer;
    this.registered = new Set(registeredInitialValues(resolved.stylesheet.registrations).keys());
    this.inline = new Set(resolved.stylesheet.inline?.names ?? []);
  }

  /**
   * True when a `var()` naming `name` can resolve: a scope declares it, an
   * `@property` registration gives it an initial value, or the page's own
   * inline style surfaces establish it (the `inline` key — a name the page
   * owns, whose value is element- and runtime-conditional, credited as a
   * declaration NAME only). A `syntax: '*'` registration with no initial value
   * is guaranteed-invalid and does not count.
   */
  resolves(name: string): boolean {
    return this.declared.has(name) || this.registered.has(name) || this.inline.has(name);
  }

  /** True for a name in the `@theme inline` alias namespace. */
  isAlias(name: string): boolean {
    return this.aliasLayer.has(name);
  }

  /**
   * True for a name declared in a plain `@theme { … }` block — judged like any
   * palette token, but never reported dead (see {@link themeLayer}).
   */
  isThemeLayer(name: string): boolean {
    return this.themeLayer.has(name);
  }

  /**
   * The head of the family `name` belongs to: the shortest declared name it is
   * a hyphen-segment extension of, found transitively.
   *
   * `--app-surface-raised` → `--app-surface`, because that name is declared.
   * `--app-warning-border` → `--app-warning`, which is why the fixture's
   * deliberate semantic↔`-border` twins are one family and not a collision.
   * A name with no declared proper prefix is its own head.
   */
  head(name: string): string {
    const cached = this.heads.get(name);
    if (cached !== undefined) return cached;
    // Guard against a cycle through a malformed name set before recursing.
    this.heads.set(name, name);
    const bare = name.replace(/^--/, "");
    const parts = bare.split("-");
    for (let i = parts.length - 1; i >= 1; i -= 1) {
      const candidate = `--${parts.slice(0, i).join("-")}`;
      if (candidate !== name && this.declared.has(candidate)) {
        const resolvedHead = this.head(candidate);
        this.heads.set(name, resolvedHead);
        return resolvedHead;
      }
    }
    return name;
  }

  /** True when `name` IS its family's head rather than a variant of one. */
  isHead(name: string): boolean {
    return this.head(name) === name;
  }

  /**
   * Every `X` / `X-<state>` pair where BOTH names are declared, sorted by base
   * then state. This is the pairing rule 3 measures across — see
   * `scale-collapse.ts` for why it is derived this way and not by sorting a
   * ladder by lightness.
   */
  statePairs(): StatePair[] {
    const pairs: StatePair[] = [];
    for (const name of [...this.declared].sort()) {
      for (const suffix of STATE_SUFFIXES) {
        if (!name.endsWith(`-${suffix}`)) continue;
        const base = name.slice(0, -(suffix.length + 1));
        if (this.declared.has(base)) pairs.push({ base, state: name, suffix });
      }
    }
    return pairs;
  }

  /**
   * Every adjacent pair of a TEXT-TIER ramp: names `<…head>-<tierA>` and
   * `<…head>-<tierB>` under one head whose last segment is in
   * {@link TEXT_TIER_HEADS}, where both are declared and `tierB` is the NEXT
   * DECLARED member of the same chain in {@link TIER_CHAINS} after `tierA`
   * (`--text-secondary` pairs with `--text-quaternary` when
   * `--text-tertiary` is not declared). Sorted by upper then lower.
   *
   * Like {@link statePairs} the pairing is read from the author's names, never
   * from sorting by lightness — which would manufacture pairs the author
   * never asserted (see `scale-collapse.ts`).
   */
  tierPairs(): TierPair[] {
    const pairs: TierPair[] = [];
    const heads = new Set<string>();
    for (const name of this.declared) {
      const cut = name.lastIndexOf("-");
      if (cut <= 1) continue; // only the leading `--`: no head segment before the tier word
      heads.add(name.slice(0, cut));
    }
    for (const head of [...heads].sort()) {
      const lastSegment = head.slice(head.lastIndexOf("-") + 1);
      if (!(TEXT_TIER_HEADS as readonly string[]).includes(lastSegment)) continue;
      for (const chain of TIER_CHAINS) {
        const present = chain.filter((tier) => this.declared.has(`${head}-${tier}`));
        for (let i = 0; i + 1 < present.length; i += 1) {
          pairs.push({
            upper: `${head}-${present[i] as string}`,
            lower: `${head}-${present[i + 1] as string}`,
            tier: present[i + 1] as string,
          });
        }
      }
    }
    return pairs.sort((a, b) =>
      a.upper < b.upper ? -1 : a.upper > b.upper ? 1 : a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0,
    );
  }
}
