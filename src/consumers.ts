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
 * A path that does not exist or cannot be read is a {@link ConfigError}
 * naming the element, never a silent skip: a consumer the tool could not read
 * is a user who believes tokens were credited when they were not.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { ConfigError } from "./config.js";
import { consumerWrapperEvidence } from "./rgb-wrapper.js";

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

const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function walk(dir: string, out: Set<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      walk(path, out);
    } else if (CONSUMER_EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
      let regular = entry.isFile();
      if (!regular && entry.isSymbolicLink()) {
        try {
          regular = statSync(path).isFile();
        } catch {
          regular = false;
        }
      }
      if (regular) out.add(path);
    }
  }
}

/**
 * Read the config's `consumers` elements. `configPath` is the discovered
 * config file; its directory is the base every element resolves against.
 * Throws {@link ConfigError} naming the element for a missing or unreadable
 * path; the files come back sorted, each once however many elements reach it.
 */
export function readConsumers(
  configPath: string,
  elements: readonly string[],
): readonly ConsumerSource[] {
  const base = resolve(configPath, "..");
  const files = new Set<string>();
  const named = new Map<string, string>(); // file → the first element that reached it
  elements.forEach((element, index) => {
    const where = `element ${index + 1} of "consumers": ${JSON.stringify(element)}`;
    const target = resolve(base, element);
    let isDir: boolean;
    try {
      isDir = statSync(target).isDirectory();
    } catch (error) {
      const missing = (error as { code?: string }).code === "ENOENT";
      throw new ConfigError(
        configPath,
        missing
          ? `${where} does not exist — a path relative to this config's directory, naming a file or a directory`
          : `${where} could not be read — ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    try {
      const reached = new Set<string>();
      if (isDir) walk(target, reached);
      else reached.add(target);
      for (const file of reached) {
        files.add(file);
        if (!named.has(file)) named.set(file, where);
      }
    } catch (error) {
      throw new ConfigError(
        configPath,
        `${where} could not be read — ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });

  const sources: ConsumerSource[] = [];
  for (const file of [...files].sort(byPath)) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      throw new ConfigError(
        configPath,
        `${named.get(file) as string} could not be read (${relative(base, file).split(sep).join("/")}) — ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    const evidence = consumerWrapperEvidence(text);
    sources.push({
      path: relative(base, file).split(sep).join("/"),
      names: consumerNames(text),
      rgbWrapped: evidence.rgbWrapped,
      nonRgbUses: evidence.nonRgbUses,
    });
  }
  sources.sort((a, b) => byPath(a.path, b.path));
  return sources;
}

