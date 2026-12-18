/**
 * The `inline` config key: the page's OWN files whose inline style surfaces
 * establish declaration names — the `style="--x: …"` attributes markup writes
 * and the `el.style.setProperty('--x', …)` literals the page's JavaScript
 * calls.
 *
 * The motivating site is one stylesheet per page plus a live document: the
 * footer's `<footer style="--cols: <%= columns.size %>">` establishes
 * `--cols`, the pointer handler's `setProperty('--mx', …)` establishes
 * `--mx`/`--my`, and markup assembled in a JS template literal
 * (`style="--c:${x[1]}"`) establishes `--c`. Audited alone the stylesheet
 * reports every one of those names `unresolved-reference` — "no scope in this
 * stylesheet declares it" — and every finding is false about the site: the
 * page itself declares the name, outside any stylesheet, where no CSS read can
 * see it. The key lets the user NAME those files.
 *
 * ── Text, not a parser ─────────────────────────────────────────────────────
 * An inline file is read as TEXT, the `consumers` house style. There is no
 * HTML parser, no JS parser, no AST: names are credited from exactly two
 * anchors.
 *
 *   (A) STYLE-ATTRIBUTE VALUES — `style="…"` or `style='…'` (an attribute
 *       spelling: `data-style` and friends do not match), and every
 *       `--name:` head inside the captured value. The colon is required —
 *       a USE attribute (`style="color:var(--acc2)"`) credits nothing,
 *       because `var(--name)` carries no colon. The anchor fires on markup
 *       (including ERB with interpolation) and on JS template literals that
 *       generate markup, because both write the attribute literally.
 *
 *   (B) `setProperty` LITERALS — the literal `--`-named FIRST argument of a
 *       `setProperty(` call. A variable first argument must never mint a
 *       name; nor may a `--x` literal anywhere but first-argument position
 *       (a `getPropertyValue('--x')` read or a second-argument mention
 *       establishes nothing).
 *
 * Like `consumers`, the read is loose at the text level by design: a
 * `--x: …` inside an HTML comment in a named file credits, exactly as a
 * `var(` inside a consumer's comment counts. The under-credit direction is
 * the safe one — pathological markup (quotes inside interpolation values)
 * can only leave a false finding alive, never silence a true one.
 *
 * ── Names only ─────────────────────────────────────────────────────────────
 * A credited name enters the audited stylesheet's resolution context as a
 * declaration whose value is opaque — a state the resolver already reads
 * (an `env()` value) — so `var()` references to it resolve. It contributes
 * NOTHING to any value analysis: an element-conditional, runtime-conditional
 * value cannot seed a theme view, so collision, scale-collapse,
 * family-consistency and the contrast read see no value from it, and being
 * no sheet declaration it is invisible to `dead-token`, `duplicate-declaration`
 * and coverage alike. Nothing is ever reported sited in the named files —
 * they are not audited.
 *
 * ── Paths ──────────────────────────────────────────────────────────────────
 * Each element is a file or a directory, relative to the config's directory
 * (the base `consumers`/`shared`/`exclude` use), literal paths only. A named
 * file is read whatever it is called. A directory is walked with the
 * stylesheet discovery's rules — `node_modules` and dot-directories skipped,
 * symlinked directories not followed (a symlinked FILE is read like the file
 * it points at, stat'd) — over the extensions in {@link INLINE_EXTENSIONS},
 * with the config's `exclude` honoured. A path that does not exist, cannot
 * be read, or is a directory whose walk matches no file is a
 * {@link ConfigError} naming the element, never a silent skip: a page the
 * tool could not read from is a user who believes tokens were credited when
 * they were not.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { ConfigError } from "./config.js";
import { excludePathsOf, type ExcludePath } from "./discover.js";

/** The extensions a DIRECTORY element is walked for (a named file is read whatever it is called). */
export const INLINE_EXTENSIONS: readonly string[] = [".html", ".htm", ".erb", ".js", ".mjs"];

/** One inline file, as read: its config-relative path and the names its inline surfaces establish. */
export interface InlineSource {
  /** Relative to the config's directory, `/`-separated. */
  readonly path: string;
  /** The distinct custom-property names its style attributes and `setProperty` literals establish, sorted. */
  readonly names: readonly string[];
}

/**
 * Anchor (A): a style ATTRIBUTE and its quoted value — `style="…"` or
 * `style='…'`, never `data-style` or any other spelling (the lookbehind
 * refuses a name whose last character is a word character or `-`). The value
 * is group 1 (double-quoted) or group 2 (single-quoted); everything between
 * the quotes is the attribute's text, ERB interpolation and JS template
 * substitution included.
 */
const STYLE_ATTRIBUTE = /(?<![-\w])style\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The `--name:` heads inside a captured attribute value — the colon makes it a declaration, not a use. */
const INLINE_DECLARATION = /(--[\w-]+)\s*:/g;

/**
 * Anchor (B): the literal `--`-named FIRST argument of a `setProperty(` call.
 * The quoted name must sit immediately after the open paren (whitespace
 * allowed) — a variable first argument (`setProperty(name, …)`) matches
 * nothing here, and so cannot mint a name; a `--x` literal anywhere else in
 * the call is equally untouched.
 */
const SET_PROPERTY = /\bsetProperty\(\s*['"](--[\w-]+)['"]/g;

/**
 * Every distinct custom-property name the text's inline style surfaces
 * establish, sorted. Anchor (A) over every style-attribute value, then (B)
 * over the whole text; the two share one set.
 */
export function inlineStyleNames(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(STYLE_ATTRIBUTE)) {
    const value = (match[1] ?? match[2]) as string;
    for (const decl of value.matchAll(INLINE_DECLARATION)) {
      names.add(decl[1] as string);
    }
  }
  for (const match of text.matchAll(SET_PROPERTY)) {
    names.add(match[1] as string);
  }
  return [...names].sort();
}

const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A directory walk's node_modules / dot-directory / symlinked-directory rules, over {@link INLINE_EXTENSIONS}. */
function walk(dir: string, out: Set<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      walk(path, out);
    } else if (INLINE_EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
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

/** Whether `path` sits under (or is) an `exclude` element — the same match discovery's pruning uses. */
function excludedBy(path: string, exclude: readonly ExcludePath[]): ExcludePath | undefined {
  const abs = resolve(path);
  return exclude.find((e) => abs === e.path || abs.startsWith(e.path + sep));
}

/**
 * Read the config's `inline` elements. `configPath` is the discovered config
 * file; its directory is the base every element resolves against. Throws
 * {@link ConfigError} naming the element for a missing or unreadable path or
 * a directory whose walk matches no file; the files come back sorted, each
 * once however many elements reach it.
 */
export function readInline(configPath: string, elements: readonly string[]): readonly InlineSource[] {
  const base = resolve(configPath, "..");
  const exclude = excludePathsOf(configPath);
  const files = new Set<string>();
  const named = new Map<string, string>(); // file → the first element that reached it
  elements.forEach((element, index) => {
    const where = `element ${index + 1} of "inline": ${JSON.stringify(element)}`;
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
      if (isDir) {
        walk(target, reached);
        // A directory element is walked with the config's `exclude` honoured;
        // a named file is read whatever it is called and never pruned. A walk
        // that matches nothing after the pruning — parity with `shared`'s
        // empty-directory refusal — is an error naming the element, never a
        // silent skip: a page the tool could not read from is a user who
        // believes tokens were credited when they were not.
        const kept = [...reached].filter((file) => excludedBy(file, exclude) === undefined);
        if (kept.length === 0) {
          throw new ConfigError(
            configPath,
            `${where} holds no file to read — a directory element is walked for ${INLINE_EXTENSIONS.join(" ")} (node_modules, dot-directories and the config's "exclude" paths are skipped)`,
          );
        }
        for (const file of kept) {
          files.add(file);
          if (!named.has(file)) named.set(file, where);
        }
      } else {
        files.add(target);
        if (!named.has(target)) named.set(target, where);
      }
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new ConfigError(
        configPath,
        `${where} could not be read — ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });

  const sources: InlineSource[] = [];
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
    sources.push({
      path: relative(base, file).split(sep).join("/"),
      names: inlineStyleNames(text),
    });
  }
  sources.sort((a, b) => byPath(a.path, b.path));
  return sources;
}
