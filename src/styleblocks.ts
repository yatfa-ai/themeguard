/**
 * Style-block extraction for component and markup files.
 *
 * A `.vue` / `.svelte` / `.astro` / `.html` / `.htm` file is not CSS: its
 * stylesheet lives inside `<style>` elements, and parsing the whole file as
 * CSS folds the surrounding markup into a selector prelude, recognises no
 * scope, collects no token and reports a silent green. {@link extractStyleBlocks}
 * turns such a file into ordinary CSS TEXT of the SAME LENGTH — everything
 * outside the CSS `<style>` bodies replaced by spaces, every newline (and
 * carriage return) kept — so every line and column a finding cites matches the
 * file the author opens. The rest of the pipeline sees plain CSS.
 *
 * A style block whose preprocessor is not CSS (`lang="scss|sass|less|stylus|styl"`,
 * or a `type` other than `text/css`) is not parsed — evaluating it is out of
 * scope — and is counted in `skipped` so the caller can say so instead of
 * auditing it as CSS.
 */

import { extname } from "node:path";
import { mediaCondition } from "./parse.js";

/** Extensions whose `<style>` blocks are audited when the file is named. */
export const HOST_EXTENSIONS: readonly string[] = [".vue", ".svelte", ".astro", ".html", ".htm"];

/** The `lang` values that name a preprocessor, not CSS. */
export const NON_CSS_LANGS: ReadonlySet<string> = new Set(["scss", "sass", "less", "stylus", "styl"]);

/**
 * The ONE lang → file-extension map: the extensions a preprocessor's source
 * files carry, and the name the diagnostics call it. The file-extension set a
 * named entry is refused on is derived from {@link NON_CSS_LANGS} through this
 * map, so the `<style lang>` arm and the whole-file arm name the same languages.
 */
export const NON_CSS_LANG_FILES: Readonly<Record<string, { readonly name: string; readonly extensions: readonly string[] }>> = {
  scss: { name: "SCSS", extensions: [".scss"] },
  sass: { name: "Sass", extensions: [".sass"] },
  less: { name: "Less", extensions: [".less"] },
  stylus: { name: "Stylus", extensions: [".styl", ".stylus"] },
  styl: { name: "Stylus", extensions: [".styl", ".stylus"] },
};

/** Preprocessor source extension (lowercase) → the language name it is reported as. */
const PREPROCESSOR_EXTENSIONS: ReadonlyMap<string, string> = new Map(
  [...NON_CSS_LANGS].flatMap((lang) => {
    const entry = NON_CSS_LANG_FILES[lang];
    return entry === undefined ? [] : entry.extensions.map((ext) => [ext, entry.name] as const);
  }),
);

/** The file extensions a named entry is refused on as preprocessor source. */
export const PREPROCESSOR_FILE_EXTENSIONS: readonly string[] = [...PREPROCESSOR_EXTENSIONS.keys()];

/**
 * The preprocessor `path` is the source of, by extension (case-insensitive):
 * `{ extension: ".scss", name: "SCSS" }`, or `undefined` for anything else.
 */
export function preprocessorSource(path: string): { readonly extension: string; readonly name: string } | undefined {
  const extension = extname(path).toLowerCase();
  const name = PREPROCESSOR_EXTENSIONS.get(extension);
  return name === undefined ? undefined : { extension, name };
}

export interface StyleBlocks {
  /** Same length as the input; CSS block bodies kept, everything else blanked. */
  readonly text: string;
  /** Count of `<style>` blocks whose body was kept as CSS. */
  readonly css: number;
  /** The `lang`/`type` spellings of blocks left unparsed because they are not CSS. */
  readonly skipped: readonly string[];
}

/** Whether `path` names a host file whose `<style>` blocks must be extracted. */
export function isHostFile(path: string): boolean {
  return HOST_EXTENSIONS.includes(extname(path).toLowerCase());
}

/** The value of attribute `name` in a start tag's attribute text, or `undefined`. */
function attribute(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|[\\s"'])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  if (m === null) return undefined;
  return m[1] ?? m[2] ?? m[3];
}

/** Blank every character except line terminators. */
function blank(s: string): string {
  return s.replace(/[^\r\n]/g, " ");
}

/**
 * Write `text` (single-space-separated words) into the tail of `blanked`, from
 * `floor` on — the start tag, never the markup before it — keeping every line
 * terminator where it was so the length and every line break are unchanged.
 * The words are right-aligned run by run (a run is a stretch of non-newline
 * positions), working backwards from the end, so a line break only ever falls
 * BETWEEN two words — where CSS reads it as the whitespace it is — and the
 * last word ends against the body. A run too short for the next word is left
 * blank. `null` when a word fits no run.
 */
function overlayTail(blanked: string, floor: number, text: string): string | null {
  const chars = blanked.split("");
  const words = text.split(" ");
  let end = chars.length;
  while (words.length > 0 && end > floor) {
    while (end > floor && (chars[end - 1] === "\r" || chars[end - 1] === "\n")) end--;
    let start = end;
    while (start > floor && chars[start - 1] !== "\r" && chars[start - 1] !== "\n") start--;
    let at = end;
    for (let first = true; words.length > 0; first = false) {
      const w = words[words.length - 1] as string;
      const need = w.length + (first ? 0 : 1);
      if (at - need < start) break;
      const wordEnd = first ? at : at - 1;
      if (!first) chars[wordEnd] = " ";
      for (let k = 0; k < w.length; k++) chars[wordEnd - w.length + k] = w[k] as string;
      at -= need;
      words.pop();
    }
    end = start; // a run too short for the next word is left blank
  }
  return words.length === 0 ? chars.join("") : null;
}

/**
 * Extract the CSS `<style>` bodies of a host file's text. HTML comments are
 * skipped whole (a commented-out `<style>` is not a stylesheet), a `<style>`
 * tag may carry attributes (`scoped`, `lang`, `media`, `is:global`), and the
 * body runs to the first `</style>`, as HTML defines raw text. A `media`
 * attribute naming a palette condition (`(prefers-color-scheme: dark)`, `print`,
 * …) is written into the blanked start tag as `@media <value>{`, and the first
 * character of the blanked `</style>` becomes the closing `}`, so the block
 * reads exactly like the same rules inside that `@media` rule, at unchanged
 * offsets.
 */
export function extractStyleBlocks(text: string): StyleBlocks {
  const token = /<!--[\s\S]*?(?:-->|$)|<style\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)(?:<\/style\s*>|$)/gi;
  let out = "";
  let cursor = 0;
  let css = 0;
  const skipped: string[] = [];
  for (let m = token.exec(text); m !== null; m = token.exec(text)) {
    if (m[0].startsWith("<!--")) continue;
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    const bodyStart = m.index + "<style".length + attrs.length + 1;
    const lang = attribute(attrs, "lang")?.trim().toLowerCase();
    const type = attribute(attrs, "type")?.trim().toLowerCase();
    const nonCss =
      (lang !== undefined && NON_CSS_LANGS.has(lang)) ||
      (type !== undefined && type !== "" && type !== "text/css");
    let opening = blank(text.slice(cursor, bodyStart));
    let closing = "";
    if (!nonCss) {
      // A `media` attribute conditions the whole block, so the block is read
      // as if written inside that `@media` rule. Only a condition the `@media`
      // classifier models is carried; any other query (`screen`,
      // `(min-width: 600px)`) leaves the block byte-identical to before.
      // Skipped when the body holds an `@import` (a nested one would no
      // longer be collected) or the block is never closed (no room to close
      // the rule).
      const media = attribute(attrs, "media")?.trim();
      if (
        media !== undefined &&
        mediaCondition(media) !== null &&
        !/@import\b/i.test(body) &&
        /^<\/style/i.test(text.slice(bodyStart + body.length))
      ) {
        const wrapped = overlayTail(opening, m.index - cursor, `@media ${media.replace(/\s+/g, " ")}{`);
        if (wrapped !== null) {
          opening = wrapped;
          closing = "}";
        }
      }
    }
    out += opening;
    if (nonCss) {
      skipped.push(lang !== undefined && NON_CSS_LANGS.has(lang) ? `lang="${lang}"` : `type="${type}"`);
      out += blank(body);
    } else {
      css++;
      out += body + closing;
    }
    cursor = bodyStart + body.length + closing.length;
  }
  out += blank(text.slice(cursor));
  return { text: out, css, skipped };
}
