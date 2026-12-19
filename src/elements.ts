/**
 * The config element-reader skeleton: the one reader behind the `consumers`,
 * `shared` and `inline` config keys.
 *
 * All three keys name files or directories relative to the config's directory
 * and are read with the same discipline, which each key's reader used to
 * hand-paste (`readConsumers`, `readShared`, `readInline` — three births, zero
 * removals, and a fourth path-element key would have pasted a fourth skeleton;
 * a wording fix in one refusal had to be carried to its siblings by hand).
 * This module owns the paste once:
 *
 *   - every element resolves against the config's directory, and a `stat`
 *     that fails refuses — `does not exist` for a missing path, `could not be
 *     read` for anything else — each clause opening with the same
 *     `element N of "<key>"` spelling ({@link elementWhere},
 *     {@link elementStatError});
 *   - a directory element is walked by the key's walk rule
 *     (`PathElementReader.walk`), the walk's files pass the key's exclude rule
 *     (`PathElementReader.prune`), and a walk that keeps nothing meets the
 *     key's empty-walk verdict (`PathElementReader.emptyRefusal` — an empty
 *     walk is allowed where a key says so);
 *   - a named FILE element is taken as written, whatever it is called, and
 *     read inside the element loop where the key says so
 *     (`PathElementReader.readNamedInLoop`), so a read failure names the
 *     ELEMENT;
 *   - every file lands in one set, each once however many elements reach it,
 *     with the first element that reached a file kept so its deferred
 *     read-failure refusal can name that element; the files come back sorted
 *     ({@link byPath}), and the members that read deferred read each file once
 *     through {@link readSourceFiles}.
 *
 * The members state only the divergences they genuinely have — each named on
 * {@link PathElementReader} — and carry no second copy of the skeleton. The
 * refusal wordings are LOCKS: the validation tables in tests/consumers.test.ts,
 * tests/shared.test.ts and tests/inline.test.ts pin them, so a wording change
 * here is a test change first.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { ConfigError } from "./config.js";

/** Sort by path: plain code-unit comparison, so order never depends on the locale. */
export const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The config directory every element resolves against (`base = resolve(configPath, "..")`). */
export function elementBase(configPath: string): string {
  return resolve(configPath, "..");
}

/**
 * The `element N of "<key>": "…"` clause every element-naming refusal opens
 * with, spelled once for the keys that read path elements.
 */
export function elementWhere(key: string, index: number, element: string): string {
  return `element ${index + 1} of "${key}": ${JSON.stringify(element)}`;
}

/**
 * The ENOENT-vs-unreadable element refusal every member builds for a `stat`
 * that fails — and `shared` builds for a failed walk or named-file read, the
 * same construction with its own tail. A missing path refuses with `does not
 * exist` and states what an element may name (`names`); anything else with
 * `could not be read — <reason>`; both clauses lead with {@link elementWhere}.
 */
export function elementStatError(
  configPath: string,
  where: string,
  error: unknown,
  names: string,
): ConfigError {
  const missing = (error as { code?: string }).code === "ENOENT";
  return new ConfigError(
    configPath,
    missing
      ? `${where} does not exist — a path relative to this config's directory, ${names}`
      : `${where} could not be read — ${error instanceof Error ? error.message : String(error)}`,
  );
}

/**
 * The unreadable-element refusal `consumers`/`inline` report a directory
 * walk's own failure with: the `could not be read — <reason>` sentence without
 * the `does not exist` arm, because a walk runs only after the element's
 * `stat` succeeded, so what failed is the walk, never the element's existence.
 */
export function elementUnreadableError(
  configPath: string,
  where: string,
  error: unknown,
): ConfigError {
  return new ConfigError(
    configPath,
    `${where} could not be read — ${error instanceof Error ? error.message : String(error)}`,
  );
}

/**
 * The directory walk `consumers` and `inline` share: `node_modules` and
 * dot-directories skipped, symlinked DIRECTORIES not followed (which rules out
 * cycles), a symlinked FILE kept when it stats to a regular file — read like
 * the file it points at — over `extensions`, case-insensitively. The walk
 * fills `out` with absolute paths; per-key exclude pruning happens afterwards,
 * in `PathElementReader.prune`.
 */
export function walkExtensions(
  extensions: readonly string[],
): (dir: string, out: Set<string>) => void {
  const walk = (dir: string, out: Set<string>): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        walk(path, out);
      } else if (extensions.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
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
  };
  return walk;
}

/** How one config key's path elements are read — the members' real divergences, named. */
export interface PathElementReader {
  /** What a missing/unreadable element is said to name: the stat-failure's `naming …` tail. */
  readonly elementNames: string;
  /** A directory element's walk rule: fills `out` with the files it reaches; throws on an unreadable directory. */
  readonly walk: (target: string, out: Set<string>) => void;
  /** The exclude rule a walk's reached files pass through; the identity for a key that prunes nothing (or prunes inside its walk). */
  readonly prune: (files: readonly string[]) => readonly string[];
  /** The refusal when a pruned walk kept nothing; absent where a key allows an empty walk. */
  readonly emptyRefusal?: (where: string) => ConfigError;
  /** Whether a named FILE element is read (and refused on failure) inside the element loop, so a failure names the ELEMENT. */
  readonly readNamedInLoop: boolean;
  /**
   * The ConfigError a walk's or prune's own failure is reported as — WHATEVER
   * its type. A member's walk can throw a `ConfigError` of its own
   * (`shared`'s walk is stylesheet discovery, which reads each nested config
   * a walked directory holds), and the element clause and the config path
   * the wrapper adds are that member's refusal's lock, so a `ConfigError`
   * from the walk is wrapped like any other failure, never re-thrown bare.
   */
  readonly unreadable: (where: string, error: unknown) => ConfigError;
}

/** The element loop's yield: every file the elements reached, and who reached it first. */
export interface PathElements {
  /** Every file the elements reached, absolute, deduplicated, unsorted. */
  readonly files: Set<string>;
  /** file → the `element N of "<key>"` clause of the first element that reached it. */
  readonly named: Map<string, string>;
}

/**
 * The element loop `consumers`, `shared` and `inline` share: resolve every
 * element against the config's directory, `stat` it (refusing a missing or
 * unreadable path with {@link elementStatError}), walk a directory through the
 * key's walk / prune / empty-walk rules, and record every file the elements
 * reached — each once however many elements reach it, with the first element
 * that reached it kept in `named` for its read-failure refusal. A walk's or
 * prune's own failure is reported through `opts.unreadable`, whatever its
 * type (see {@link PathElementReader.unreadable}); the loop's own refusals
 * (an empty walk, the in-loop named-file read) are `ConfigError`s thrown
 * directly and never pass through that wrapper.
 */
export function readPathElements(
  configPath: string,
  key: string,
  elements: readonly string[],
  opts: PathElementReader,
): PathElements {
  const base = elementBase(configPath);
  const files = new Set<string>();
  const named = new Map<string, string>(); // file → the first element that reached it
  elements.forEach((element, index) => {
    const where = elementWhere(key, index, element);
    const target = resolve(base, element);
    let isDir: boolean;
    try {
      isDir = statSync(target).isDirectory();
    } catch (error) {
      throw elementStatError(configPath, where, error, opts.elementNames);
    }
    let reached: readonly string[];
    if (isDir) {
      const walked = new Set<string>();
      let pruned: readonly string[];
      try {
        opts.walk(target, walked);
        pruned = opts.prune([...walked]);
      } catch (error) {
        // A walk's or prune's own failure is ALWAYS the member's unreadable
        // refusal, whatever its type — a member's walk can throw a
        // ConfigError of its own (`shared`'s walk is stylesheet discovery,
        // which reads each nested config a walked directory holds), and the
        // element clause and the config path the wrapper adds are that
        // member's refusal's lock, so a ConfigError from the walk is wrapped
        // like any other failure, never re-thrown bare.
        throw opts.unreadable(where, error);
      }
      if (pruned.length === 0 && opts.emptyRefusal !== undefined) {
        throw opts.emptyRefusal(where);
      }
      reached = pruned;
    } else {
      if (opts.readNamedInLoop) {
        // The member reads a named file HERE, so a read failure names the
        // ELEMENT — the same ENOENT-vs-unreadable construction the stat
        // arm builds. The members that defer the read leave it to
        // {@link readSourceFiles}, where a failure names the FILE.
        try {
          readFileSync(target, "utf8");
        } catch (error) {
          throw elementStatError(configPath, where, error, opts.elementNames);
        }
      }
      reached = [target];
    }
    for (const file of reached) {
      files.add(file);
      if (!named.has(file)) named.set(file, where);
    }
  });
  return { files, named };
}

/**
 * The source loop the deferring members (`consumers`, `inline`) share: read
 * each reached file once, sorted ({@link byPath}), and build the member's
 * per-file output over its text. A read failure refuses naming the FILE —
 * through the `element N of "<key>"` clause of the first element that reached
 * it ({@link PathElements.named}) — never a silent skip. The built sources
 * re-sort by their own `path`, the members' output order.
 */
export function readSourceFiles<T extends { readonly path: string }>(
  configPath: string,
  base: string,
  files: ReadonlySet<string>,
  named: ReadonlyMap<string, string>,
  extract: (file: string, text: string) => T,
): readonly T[] {
  const sources: T[] = [];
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
    sources.push(extract(file, text));
  }
  sources.sort((a, b) => byPath(a.path, b.path));
  return sources;
}
