/**
 * Wrapper evidence for bare `R G B` channel triples.
 *
 * `--bg: 255 255 255` is three numbers; it is an RGB colour only because the
 * consumer writes `rgb(var(--bg))` around it (Tailwind v3, Bootstrap 5's
 * `--bs-*-rgb`). The wrapper is not in the token's value, but it IS in the
 * stylesheet: every use of the token is already collected as a
 * {@link Reference}. This module reads those uses — and, when the config's
 * `consumers` key names files, the consumers' text — and answers one question
 * per NAME: is every use of this token the sole leading colour argument of an
 * `rgb()`/`rgba()` call?
 *
 * ── The rule ───────────────────────────────────────────────────────────────
 * A name is rgb-wrapped when it has at least one `var()` use in the audited
 * closure (or in a consumer file) AND every one of those uses is
 * `rgb(var(--x))`, `rgb(var(--x) / a)` or `rgba(var(--x), a)`. Evidence is per
 * NAME across all theme views, because the wrapper belongs to the consumer, not
 * to a theme.
 *
 * Mixed evidence stays unread. A bare `var(--x)`, `hsl(var(--x))`,
 * `oklch(var(--x))`, a use inside `calc()` / `color-mix()` operand position, a
 * `var()` with a fallback, or a name with no use at all is NOT a wrapper, and a
 * single such use keeps the token unread — the tool does not guess which of two
 * consumers is right.
 */

import type { Reference } from "./parse.js";

const VAR_USE = /var\(\s*(--[\w-]+)/g;

/** `rgb(` / `rgba(` not preceded by an identifier character (`argb(`, `x-rgb(`). */
const RGB_OPEN = /(?<![\w-])rgba?\(\s*var\(\s*(--[\w-]+)\s*\)/gi;

/** How many uses of each name a text holds, and how many of them are rgb wrappers. */
export interface WrapperUses {
  /** Names with at least one rgb-wrapper use. */
  readonly wrapped: ReadonlySet<string>;
  /** Names with at least one use that is NOT an rgb wrapper. */
  readonly unwrapped: ReadonlySet<string>;
}

/**
 * Classify every `var(--name` use in a text as an rgb wrapper or not. A use is
 * a wrapper when it is `rgb(`/`rgba(` + `var(--name)` (no fallback) followed
 * by the call's end, a `/ alpha` or a `, alpha` — so `rgb(var(--x) 0 0)` and
 * `rgb(calc(var(--x)))` are not.
 */
export function wrapperUses(text: string): WrapperUses {
  const total = new Map<string, number>();
  for (const m of text.matchAll(VAR_USE)) {
    const name = m[1] as string;
    total.set(name, (total.get(name) ?? 0) + 1);
  }
  const wrappedCount = new Map<string, number>();
  for (const m of text.matchAll(RGB_OPEN)) {
    const rest = text.slice((m.index as number) + m[0].length);
    if (!/^\s*(?:[)/,])/.test(rest)) continue;
    const name = m[1] as string;
    wrappedCount.set(name, (wrappedCount.get(name) ?? 0) + 1);
  }
  const wrapped = new Set<string>();
  const unwrapped = new Set<string>();
  for (const [name, count] of total) {
    const w = wrappedCount.get(name) ?? 0;
    if (w > 0) wrapped.add(name);
    if (count > w) unwrapped.add(name);
  }
  return { wrapped, unwrapped };
}

/** What a consumer file's text contributes: see {@link wrapperUses}. */
export interface ConsumerWrapperEvidence {
  readonly rgbWrapped: readonly string[];
  readonly nonRgbUses: readonly string[];
}

/** {@link wrapperUses} over a consumer file's text, as sorted name lists. */
export function consumerWrapperEvidence(text: string): ConsumerWrapperEvidence {
  const { wrapped, unwrapped } = wrapperUses(text);
  return { rgbWrapped: [...wrapped].sort(), nonRgbUses: [...unwrapped].sort() };
}

/** The slice of a consumer file this module reads (see `ConsumerSource`). */
export interface ConsumerWrapperSource {
  readonly rgbWrapped?: readonly string[];
  readonly nonRgbUses?: readonly string[];
}

/**
 * The names whose every use — in the closure's references and in the consumer
 * files — is an `rgb()`/`rgba()` wrapper, with at least one use. A consumer
 * file's `rgb(var(--x) / <alpha-value>)` counts as an rgb use of `--x` for this
 * purpose only; a consumer's non-rgb use of the name spoils it like a
 * stylesheet's would.
 */
export function rgbWrappedNames(
  references: readonly Reference[],
  consumers: readonly ConsumerWrapperSource[] = [],
): ReadonlySet<string> {
  const used = new Set<string>();
  const spoiled = new Set<string>();
  const byValue = new Map<string, WrapperUses>();
  for (const ref of references) {
    used.add(ref.name);
    let uses = byValue.get(ref.value);
    if (uses === undefined) byValue.set(ref.value, (uses = wrapperUses(ref.value)));
    if (uses.unwrapped.has(ref.name)) spoiled.add(ref.name);
  }
  for (const source of consumers) {
    for (const name of source.rgbWrapped ?? []) used.add(name);
    for (const name of source.nonRgbUses ?? []) {
      used.add(name);
      spoiled.add(name);
    }
  }
  const out = new Set<string>();
  for (const name of used) if (!spoiled.has(name)) out.add(name);
  return out;
}
