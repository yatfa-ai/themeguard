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

import { relative, resolve, sep } from "node:path";
import { ConfigError } from "./config.js";
import { discoverCss, excludePathsOf } from "./discover.js";
import { byPath, elementBase, elementStatError, readPathElements } from "./elements.js";

/** One co-loaded sheet: where it is, and how the report spells it. */
export interface SharedFile {
  /** Absolute path. */
  readonly file: string;
  /** Relative to the config's directory, `/`-separated — the report's spelling. */
  readonly label: string;
}

/** What a `shared` element is said to name — the `does not exist` tail. */
const ELEMENT_NAMES = "naming a stylesheet or a directory of them";

/**
 * A directory element's files: stylesheet discovery's own walk (the config's
 * `exclude` pruned inside it, per {@link discoverCss}), kept to the `*.css`
 * files discovery returns — discovery deliberately reads non-`.css` hosts for
 * their `<style>` blocks, and a co-loaded stylesheet is only ever a `.css`
 * file, so the rest drop here. Discovered paths are re-`resolve`d (normalize)
 * as they are recorded.
 */
function walkCss(configPath: string, target: string, out: Set<string>): void {
  for (const f of discoverCss(target, excludePathsOf(configPath)).files.filter((f) =>
    f.toLowerCase().endsWith(".css"),
  )) {
    out.add(resolve(f));
  }
}

/**
 * Read the config's `shared` elements. `configPath` is the discovered config
 * file; its directory is the base every element resolves against. Throws
 * {@link ConfigError} naming the element for a missing or unreadable path or a
 * directory with no `*.css`; the files come back sorted, each once however many
 * elements reach it.
 *
 * The element loop is the shared skeleton ({@link readPathElements}); this
 * key's divergences are: stylesheet discovery as the walk (with the
 * `*.css`-only filter — {@link walkCss}), the `exclude` pruning inside that
 * walk, the empty-walk refusal below, the named-file read INSIDE the element
 * loop (a read failure names the ELEMENT, the same construction a failed
 * `stat` builds), and the labels-only output below — the sheets' contents are
 * the loader's.
 */
export function readShared(configPath: string, elements: readonly string[]): readonly SharedFile[] {
  const base = elementBase(configPath);
  const { files } = readPathElements(configPath, "shared", elements, {
    elementNames: ELEMENT_NAMES,
    walk: (target, out) => walkCss(configPath, target, out),
    prune: (found) => found,
    emptyRefusal: (where) =>
      new ConfigError(
        configPath,
        `${where} holds no *.css file — a directory element is walked for stylesheets (node_modules, dot-directories and the config's "exclude" paths are skipped)`,
      ),
    readNamedInLoop: true,
    unreadable: (where, error) => elementStatError(configPath, where, error, ELEMENT_NAMES),
  });
  return [...files].sort(byPath).map((file) => ({
    file,
    label: relative(base, file).split(sep).join("/"),
  }));
}
