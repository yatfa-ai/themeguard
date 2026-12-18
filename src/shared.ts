/**
 * The `shared` config key: stylesheets a layout loads BESIDE the audited one,
 * with no `@import` between them, whose declarations are context for it.
 *
 * The motivating layout is one shared token sheet plus N per-page sheets: the
 * HTML layout links `y.css` and `ui.css` for every page and each page view
 * links its own `pages/<name>.css`. Audited alone a page sheet reports every
 * shared token unresolved, and the shared sheet reports tokens dead that the
 * pages read. Nothing in the sheets says they are co-loaded, and themeguard
 * does not infer it from markup or an asset pipeline — the key is the
 * explicit declaration, and this module is its path half.
 *
 * ── Paths ──────────────────────────────────────────────────────────────────
 * Each element is a file or a directory, relative to the config's directory,
 * literal (no globs). A directory is walked for `*.css` with stylesheet
 * discovery's own rules (`node_modules` and dot-directories skipped, symlinked
 * directories not followed) and the config's `exclude` honoured. A named file is
 * taken as written, whatever it is called. A path that does not exist, cannot
 * be read, or is a directory holding no `*.css` is a {@link ConfigError}
 * naming the element, never a silent skip: a co-loaded sheet the tool could not
 * read is a user who believes their references resolve when they were never
 * looked up.
 *
 * What the audit does with the files is the loader's (`loadStylesheet`'s
 * `shared` option): it splices them in as read-only context.
 */

import { readFileSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { ConfigError } from "./config.js";
import { discoverCss, excludePathsOf } from "./discover.js";

/** One co-loaded sheet: where it is, and how the report spells it. */
export interface SharedFile {
  /** Absolute path. */
  readonly file: string;
  /** Relative to the config's directory, `/`-separated — the report's spelling. */
  readonly label: string;
}

const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Read the config's `shared` elements. `configPath` is the discovered config
 * file; its directory is the base every element resolves against. Throws
 * {@link ConfigError} naming the element for a missing or unreadable path or a
 * directory with no `*.css`; the files come back sorted, each once however many
 * elements reach it.
 */
export function readShared(configPath: string, elements: readonly string[]): readonly SharedFile[] {
  const base = resolve(configPath, "..");
  const files = new Set<string>();
  const failure = (where: string, error: unknown): ConfigError => {
    const missing = (error as { code?: string }).code === "ENOENT";
    return new ConfigError(
      configPath,
      missing
        ? `${where} does not exist — a path relative to this config's directory, naming a stylesheet or a directory of them`
        : `${where} could not be read — ${error instanceof Error ? error.message : String(error)}`,
    );
  };
  elements.forEach((element, index) => {
    const where = `element ${index + 1} of "shared": ${JSON.stringify(element)}`;
    const target = resolve(base, element);
    let isDir: boolean;
    try {
      isDir = statSync(target).isDirectory();
    } catch (error) {
      throw failure(where, error);
    }
    if (isDir) {
      let found: string[];
      try {
        found = discoverCss(target, excludePathsOf(configPath)).files.filter((f) =>
          f.toLowerCase().endsWith(".css"),
        );
      } catch (error) {
        throw failure(where, error);
      }
      if (found.length === 0) {
        throw new ConfigError(
          configPath,
          `${where} holds no *.css file — a directory element is walked for stylesheets (node_modules, dot-directories and the config's "exclude" paths are skipped)`,
        );
      }
      for (const f of found) files.add(resolve(f));
    } else {
      try {
        readFileSync(target, "utf8");
      } catch (error) {
        throw failure(where, error);
      }
      files.add(target);
    }
  });
  return [...files].sort(byPath).map((file) => ({
    file,
    label: relative(base, file).split(sep).join("/"),
  }));
}
