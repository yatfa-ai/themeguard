/**
 * The `consumers` config key: files OUTSIDE the stylesheet whose `var(--name`
 * uses count as uses for `dead-token` — and for nothing else.
 *
 * The motivating layout is shadcn/ui on Tailwind v3: `globals.css` declares
 * every token but only `@apply`s utilities, and the real consumers are the
 * `hsl(var(--background))` strings in `tailwind.config.js`. Read on its own the
 * stylesheet looks wholly dead. The key lets the user NAME those files.
 *
 * ── Text, not a parser ─────────────────────────────────────────────────────
 * A consumer is read as TEXT. There is no JS/TS parser, no AST and no
 * Tailwind-config evaluation: every `var(--name` occurrence (optional
 * whitespace after the paren; a name inside a `var()` fallback counts like any
 * other) adds `--name` to the set. A bare `"--background"` string, a
 * `--card` inside a block comment or a `--muted:` declaration does not — only a `var(`
 * use is a use, the same bar the stylesheet's own references are held to.
 *
 * ── Paths ──────────────────────────────────────────────────────────────────
 * Each element is a file or a directory, relative to the config's directory
 * (the base `suppress[].file` uses). A directory is walked with the stylesheet
 * discovery's rules — `node_modules` and dot-directories skipped, symlinked
 * directories not followed — over the extensions in {@link CONSUMER_EXTENSIONS}
 * (`.css` among them, so a directory of page sheets credits the tokens they
 * `var()` without naming each file).
 * A path that does not exist or cannot be read is a `ConfigError`
 * naming the element, never a silent skip: a consumer the tool could not read
 * is a user who believes tokens were credited when they were not.
 */

import { relative, sep } from "node:path";
import { consumerWrapperEvidence } from "./rgb-wrapper.js";
import {
  elementBase,
  elementUnreadableError,
  readPathElements,
  readSourceFiles,
  walkExtensions,
} from "./elements.js";

/** The extensions a DIRECTORY element is walked for (a named file is read whatever it is called). */
export const CONSUMER_EXTENSIONS: readonly string[] = [
  ".js",
  ".cjs",
  ".mjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".html",
  ".htm",
  ".vue",
  ".svelte",
  ".astro",
  ".json",
  ".css",
];

/** One consumer file, as read: its config-relative path and the `--names` it uses. */
export interface ConsumerSource {
  /** Relative to the config's directory, `/`-separated. */
  readonly path: string;
  /** The distinct custom-property names its `var(--name` uses carry, sorted. */
  readonly names: readonly string[];
  /**
   * The names with at least one use written as `rgb(var(--x) …)` /
   * `rgba(var(--x), …)` — Tailwind v3's `rgb(var(--x) / <alpha-value>)`. Read
   * ONLY as wrapper evidence for a bare `R G B` channel triple (see
   * `rgb-wrapper.ts`); `dead-token` credits by {@link names} alone.
   */
  readonly rgbWrapped?: readonly string[];
  /** The names with at least one use that is NOT such a wrapper; spoils the wrapper evidence. */
  readonly nonRgbUses?: readonly string[];
}

const VAR_USE = /var\(\s*(--[\w-]+)/g;

/** Every distinct `--name` a text uses through `var(--name`, sorted. */
export function consumerNames(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(VAR_USE)) names.add(match[1] as string);
  return [...names].sort();
}

/**
 * Read the config's `consumers` elements. `configPath` is the discovered
 * config file; its directory is the base every element resolves against.
 * Throws `ConfigError` naming the element for a missing or unreadable
 * path; the files come back sorted, each once however many elements reach it.
 *
 * The element loop is the shared skeleton ({@link readPathElements}); this
 * key's divergences are: the walk over {@link CONSUMER_EXTENSIONS}, no
 * `exclude` pruning (today's behavior — a `consumers` directory is walked in
 * full), an empty walk allowed, the named-file read deferred to the source
 * loop (a read failure names the FILE), and the per-file output below.
 */
export function readConsumers(
  configPath: string,
  elements: readonly string[],
): readonly ConsumerSource[] {
  const base = elementBase(configPath);
  const { files, named } = readPathElements(configPath, "consumers", elements, {
    elementNames: "naming a file or a directory",
    walk: walkExtensions(CONSUMER_EXTENSIONS),
    prune: (files) => files,
    readNamedInLoop: false,
    unreadable: (where, error) => elementUnreadableError(configPath, where, error),
  });
  return readSourceFiles(configPath, base, files, named, (file, text) => {
    const evidence = consumerWrapperEvidence(text);
    return {
      path: relative(base, file).split(sep).join("/"),
      names: consumerNames(text),
      rgbWrapped: evidence.rgbWrapped,
      nonRgbUses: evidence.nonRgbUses,
    };
  });
}

