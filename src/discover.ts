/**
 * Directory arguments: expand a positional that names a directory into the
 * stylesheets under it.
 *
 * Why the CLI does this itself: auditing a project's stylesheets from CI or a
 * pre-commit hook otherwise depends on shell glob expansion, which cmd.exe and
 * PowerShell do not perform and which quoted CI globs deliver literally.
 *
 * Rules (the README states the same):
 *   - `*.css` plus the component files `.vue`, `.svelte` and `.astro`,
 *     recursively, in sorted order (plain code-unit comparison of the joined
 *     paths, so the order never depends on the locale). `.html`/`.htm` are
 *     host files too but stay named-only: in a directory they are mostly build
 *     output and pages. A component with no CSS `<style>` block is SKIPPED
 *     (reported to the caller, which names it, sorted like `files`), never fatal; a component NAMED
 *     on the command line without one still fails fast.
 *   - `node_modules` and dot-directories are skipped.
 *   - Paths the config's `exclude` key names are PRUNED: a discovered file
 *     under one is not an entry (it is returned in `excluded`, with the element
 *     and the config that reached it, so the caller can count and name it).
 *     The argument's governing config applies to the whole walk; a
 *     `themeguard.config.json` found in a subdirectory during the walk adds its
 *     own elements, resolved against its own directory, for that subtree only
 *     (and is not read inside an already-excluded subtree). Pruning is about
 *     ENTRIES only: an excluded file another audited file `@import`s is still
 *     read through that importer, and a file named on the command line is
 *     never discovery's to prune. An exclude that contains the directory
 *     argument itself is not applied (naming a directory beats configuring
 *     it away); one strictly below it is.
 *   - Symlinked DIRECTORIES are not followed, which rules out cycles. A
 *     symlink to a `*.css` FILE is discovered like the file it points at.
 *   - A discovered file that another discovered file imports (directly or
 *     through the closure) is a PARTIAL: its findings already arrive through
 *     the importer's closure, and auditing it alone reports the false
 *     dead-token / unresolved-reference findings the closure exists to
 *     prevent. Partials are folded into their importers and not audited as
 *     entries of their own. Files named explicitly on the command line are
 *     never folded. Two files that import each other (a cycle) are peers:
 *     neither is folded.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { CONFIG_FILENAME, ConfigError, readConfigDocument } from "./config.js";
import { parseStylesheet } from "./parse.js";
import { extractStyleBlocks, isHostFile } from "./styleblocks.js";

/** Component extensions a directory argument discovers (the first three host extensions). */
const COMPONENT_EXTENSIONS: readonly string[] = [".vue", ".svelte", ".astro"];

function isComponent(name: string): boolean {
  const lower = name.toLowerCase();
  return COMPONENT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** A discovered component with no CSS `<style>` block, left out of the audit. */
export interface SkippedComponent {
  readonly path: string;
  /** The `lang`/`type` spellings of its non-CSS blocks (empty when it has no `<style>` at all). */
  readonly kinds: readonly string[];
}

/** A discovered file the config's `exclude` pruned, and the `exclude` element that reached it. */
export interface ExcludedFile {
  readonly path: string;
  /** The element as the config spells it. */
  readonly by: string;
  /** The config file that named that element. */
  readonly config: string;
}

/** One resolved `exclude` element: its spelling in the config, the config that named it, and its absolute path. */
export interface ExcludePath {
  readonly label: string;
  readonly path: string;
  /** The `themeguard.config.json` this element came from. */
  readonly config: string;
}

export interface Discovery {
  readonly files: string[];
  readonly skipped: SkippedComponent[];
  /** Files `exclude` pruned, sorted by path; empty when no exclude applied. */
  readonly excluded: ExcludedFile[];
  /**
   * Every `exclude` element the walk applied: the argument's own first, then
   * those of nested configs it read, sorted by config path (elements in each
   * config's own order). Lets the caller name an element that pruned nothing.
   */
  readonly excludes: ExcludePath[];
}

/**
 * The `exclude` elements the config file at `configPath` names, resolved
 * against that config's own directory (the base `consumers` and
 * `suppress[].file` use). `[]` when it has no `exclude` key. A malformed
 * config throws {@link ConfigError}.
 */
export function excludePathsOf(configPath: string): ExcludePath[] {
  const elements = readConfigDocument(configPath)?.exclude ?? [];
  const base = dirname(configPath);
  return elements.map((label) => ({ label, path: resolve(base, label), config: configPath }));
}

/** The `themeguard.config.json` inside `dir` itself, or null; a stat failure other than absence throws. */
function configIn(dir: string): string | null {
  const candidate = join(dir, CONFIG_FILENAME);
  try {
    statSync(candidate);
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return null;
    throw new ConfigError(
      candidate,
      `could not be read — ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return candidate;
}

/** Whether `path` is a directory (following symlinks, as `readFileSync` would). */
export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Every auditable file under `dir`, recursively, as `dir`-prefixed paths,
 * sorted: `*.css` files and the `.vue`/`.svelte`/`.astro` components that carry
 * a CSS `<style>` block (decided here by reading each component once). A
 * component without one is returned in `skipped` instead. A component that
 * cannot be read stays in `files`, so the audit reports it the way it reports
 * an unreadable `*.css`. Throws the underlying fs error when a directory cannot
 * be read; the CLI turns that into a `cannot read` diagnostic and exit 2.
 */
export function discoverCss(dir: string, exclude: readonly ExcludePath[] = []): Discovery {
  const found: string[] = [];
  const skipped: SkippedComponent[] = [];
  const excluded: ExcludedFile[] = [];
  const root = resolve(dir);
  // An exclude that contains the directory argument is not applied, wherever
  // the config naming it sits.
  const applicable = (list: readonly ExcludePath[]): ExcludePath[] =>
    list.filter((e) => root !== e.path && !root.startsWith(e.path + sep));
  const nested: ExcludePath[] = [];
  const excludedBy = (path: string, prune: readonly ExcludePath[]): ExcludePath | undefined => {
    const abs = resolve(path);
    return prune.find((e) => abs === e.path || abs.startsWith(e.path + sep));
  };
  // `by` is the exclude element this subtree sits under, once one matched: the
  // walk then applies the same skip rules and the same "would it have been an
  // entry" test, but collects into `excluded` instead of `found`. `prune` is
  // the elements in force here: the argument's, plus those of every nested
  // config on the way down (each applies to its own subtree only).
  const walk = (current: string, by: ExcludePath | undefined, prune: readonly ExcludePath[]): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        const dirBy = by ?? excludedBy(path, prune);
        let inForce = prune;
        // A config in a subdirectory names its own elements for that subtree.
        // Inside an already-excluded subtree nothing is an entry, so its
        // configs are not consulted.
        const nestedConfig = dirBy === undefined ? configIn(path) : null;
        if (nestedConfig !== null) {
          const own = excludePathsOf(nestedConfig);
          nested.push(...own);
          inForce = [...prune, ...applicable(own)];
        }
        walk(path, dirBy, inForce);
      } else if (entry.name.endsWith(".css") || isComponent(entry.name)) {
        if (!(entry.isFile() || (entry.isSymbolicLink() && isRegularFile(path)))) continue;
        const owner = by ?? excludedBy(path, prune);
        const place = (): void => {
          if (owner === undefined) found.push(path);
          else excluded.push({ path, by: owner.label, config: owner.config });
        };
        if (!entry.name.endsWith(".css")) {
          let blocks;
          try {
            blocks = extractStyleBlocks(readFileSync(path, "utf8"));
          } catch {
            place();
            continue;
          }
          if (blocks.css === 0) {
            // A style-less component under an excluded path is neither an
            // entry nor a skipped one: it was never going to be audited.
            if (owner === undefined) skipped.push({ path, kinds: blocks.skipped });
            continue;
          }
        }
        place();
      }
    }
  };
  walk(dir, undefined, applicable(exclude));
  const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  // Sorted like `files`: `readdirSync` order is filesystem-dependent, and the
  // CLI names the skipped components, so the order must not be.
  skipped.sort((a, b) => byPath(a.path, b.path));
  excluded.sort((a, b) => byPath(a.path, b.path));
  nested.sort((a, b) => byPath(a.config, b.config));
  return { files: found.sort(byPath), skipped, excluded, excludes: [...exclude, ...nested] };
}

function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The files `file` imports through relative specifiers, resolved; none when unreadable. */
function relativeImports(file: string): string[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const dir = dirname(file);
  // A component's `@import` lives inside its `<style>` bodies; the markup
  // around them must never reach the parser as a selector prelude.
  if (isHostFile(file)) text = extractStyleBlocks(text).text;
  return parseStylesheet(text)
    .imports.filter((i) => i.specifier.startsWith("./") || i.specifier.startsWith("../"))
    .map((i) => resolve(dir, i.specifier));
}

/**
 * The subset of `candidates` that is NOT imported by another candidate, in the
 * candidates' own order, and how many were folded away. Reachability follows
 * the import edges through any file (a partial may be reached via an
 * undiscovered intermediary), reading each file at most once.
 */
export function foldPartials(candidates: readonly string[]): {
  readonly entries: string[];
  readonly folded: number;
} {
  const edges = new Map<string, string[]>();
  const edgesOf = (file: string): string[] => {
    let e = edges.get(file);
    if (e === undefined) {
      e = relativeImports(file);
      edges.set(file, e);
    }
    return e;
  };
  const reach = (from: string): Set<string> => {
    const seen = new Set<string>();
    const stack = [...edgesOf(from)];
    while (stack.length > 0) {
      const next = stack.pop() as string;
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(...edgesOf(next));
    }
    return seen;
  };

  const absolute = candidates.map((c) => resolve(c));
  const reaches = absolute.map(reach);
  const entries: string[] = [];
  let folded = 0;
  candidates.forEach((candidate, i) => {
    const me = absolute[i] as string;
    const isPartial = absolute.some(
      (other, j) =>
        j !== i &&
        other !== me &&
        (reaches[j] as Set<string>).has(me) &&
        !(reaches[i] as Set<string>).has(other),
    );
    if (isPartial) folded += 1;
    else entries.push(candidate);
  });
  return { entries, folded };
}
