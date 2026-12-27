/**
 * Load a stylesheet AND its `@import` closure as one audit unit.
 *
 * CSS's composition unit is the import closure; the audit's unit was one FILE,
 * and rule 5 (`unresolved-reference`) turned that mismatch from a silent
 * limitation into a false-positive producer. On the standard layout — tokens in
 * a base file, components in other sheets, one composing file importing them —
 * the composing file reported every imported token as an unresolved reference,
 * and each imported file reported its own tokens as dead that the composing
 * sheet's `var()`s reach through the very edge this module follows. Each file's
 * audit lied about the other, and the standing remedy — suppressing the name —
 * was worse than the defect: it blinded the tool to that exact name forever,
 * so when the import LATER genuinely drops the token, the now-real broken
 * reference stays silent.
 *
 * Following the edge is the honest fix, because unlike every other cross-file
 * relationship, composition by `@import` is DECLARED IN SOURCE. The tool
 * invents nothing: CSS defines the semantics — an `@import` splices the target
 * into the sheet at the statement's position, so the imported declarations
 * apply and the imported names are declared — and this module reads that
 * declaration and merges the two files exactly as a browser would. What stays
 * deliberately OUT of scope is every cross-file relationship nobody declared:
 * a CLI argument set (the files' relationship is unknown), a bundler's virtual
 * sheet, a sibling file with no import edge. Those are fenced as before; this
 * module only follows what the source states.
 *
 * ── What is followed, and what is skipped ──────────────────────────────────
 * Only RELATIVE specifiers are followed — `./x.css`, `../shared/x.css`, in
 * either the quoted or the `url()` spelling — resolved against the directory
 * of the file whose text carries the statement. Everything else is skipped,
 * and each skip is a decision:
 *
 *   - A bare specifier (`@import "tailwindcss"`, `@import
 *     "xterm/css/xterm.css"`) names a PACKAGE, and package resolution needs
 *     `node_modules` walking and an exports-map reading that a source-read
 *     audit does not pretend to have. Skipped — the specifier may well resolve
 *     at build time, and guessing at it could follow a file nothing applies.
 *     The silence here is byte-identical to v1 and stays: no bundler, build
 *     step or browser resolves a bare specifier from the source tree, so
 *     recording a failure would report every bundler-handled path as a defect.
 *   - A missing or unreadable RELATIVE target is skipped — but no longer
 *     silently. The failure was swallowed in a bare `catch { continue; }`, so
 *     a stylesheet whose own composition could not load audited green: the
 *     audit unit IS the import closure (since the splice below), and a failed
 *     edge breaks the unit's own composition. Each frame now records its
 *     failed relative edges on the sheet it returns — `UnresolvedImport`,
 *     with the specifier as written, the statement's line, the containing
 *     file's entry-relative origin, and the file-system classification
 *     (`missing` / `unreadable`) — and the eighth rule judges that list. This
 *     is loader bookkeeping, not a new cross-file theory: the tool still
 *     invents nothing, it reads the edge the source declared and reports that
 *     the file it names never loads. Every bundler and every browser notices
 *     this failure; the silence was the outlier. What stays fenced: the audit
 *     judges colour organisation, and the RULE judges the edge the source
 *     wrote — it does not lint the file graph (no existence check of files
 *     nothing imports), and bare/absolute/URL silence is unchanged.
 *   - A repeated edge is skipped: the visited set of resolved paths terminates
 *     cycles (`a` imports `b` imports `a`) and de-duplicates shared imports
 *     (two sheets importing one tokens file splice it once), matching how a
 *     browser de-duplicates a stylesheet already applied. A cycle edge never
 *     reaches the file system, so it is never recorded as a failure either —
 *     a browser dedupes the applied sheet the same way, and the closure
 *     audits.
 *
 * A media suffix does not stop a follow (`@import url("./x.css") screen;` is
 * followed like any other). A suffix that names one palette condition —
 * `@import "dark.css" (prefers-color-scheme: dark);`, likewise `print`,
 * `(forced-colors: active)`, `(prefers-contrast: more)` — also conditions the
 * followed file: it is parsed as if wrapped in that `@media` rule, exactly like
 * the inline spelling, and a file it imports in turn inherits the condition
 * (the nearest condition of one family wins; two families are not modelled).
 * Every other suffix (`screen`, `(min-width: 600px)`) keeps the unconditional
 * fold.
 *
 * ── Splice order, and why it is a prefix ───────────────────────────────────
 * Imported scopes and references are spliced in statement order BEFORE the
 * importing file's own, and the origin of every spliced item records which
 * file it came from. The prefix shape follows from CSS's own legality rule:
 * an `@import` is only live before the first qualified rule, so every honored
 * statement precedes the importing file's rules and browser order — imported
 * rules first, author's rules after — is exactly what the merged array says.
 * That order is what makes the importing file's own re-declaration of an
 * imported name win, which is the cascade's answer.
 *
 * ── Origin ─────────────────────────────────────────────────────────────────
 * Each spliced `Scope` and `Reference` carries `origin`: the target's path
 * relative to the ENTRY file, normalized (`tokens.css`, `shared/props.css`).
 * Rules render it in place of `selector:line` for such sites —
 * `declared at tokens.css:2` — because a bare line number would point the
 * reader into the wrong file. Entry-file sites carry no origin and render
 * byte-identically to before, so no existing report changes unless an import
 * was actually followed.
 *
 * One stamp per item, and it names the file the item was WRITTEN in: a file
 * two hops in is stamped by its own edge, never overwritten by an outer
 * edge's target — a citation that names a file but points at someone else's
 * declaration carries false authority, which is worse than a bare number.
 *
 * ── Directives ─────────────────────────────────────────────────────────────
 * The same frames that stamp origins also scan each member's text for
 * `/* themeguard-ignore … *\/` directives, because since 0.1.19 the
 * judgement written IN a file must reach the audit that reads the file over
 * an `@import` — before this, a directive one import edge away was silently
 * discarded, which falsified the one property the feature documents as its
 * reason to exist (the judgement travels with the file into vendored,
 * regenerated or forked copies — and since 0.1.10 the ordinary way a vendored
 * file is consumed is by being imported). Each frame scans its OWN text
 * before following any edge, and stamps its own entries with that frame's
 * `from` — the entry file's entries carry none, exactly as the entry-only
 * scan left them, so matching stays byte-identical for every entry-file
 * judgement. The visited set splices each member once, so each member's text
 * is scanned exactly once and a directive cannot be double-counted; a member
 * the loader never loads (a bare specifier, an absolute path, a URL) has no
 * text here to scan and contributes no directives BY CONSTRUCTION — the
 * standing import fence, not a new rule. The scan lives with the load so a
 * caller of {@link loadStylesheet} gets the closure's judgements in one
 * return: the audit unit is the closure, and now its suppression ledger is
 * too.
 *
 * One stamp per directive, same as the items above: a child's entries arrive
 * already stamped by the frame that scanned them, and the splice re-stamps
 * nothing ({@link stampOrigin} is the one belt every spliced item type
 * wears). And an unhonourable directive is NOT a failed edge: the
 * edge-classifying catch below rethrows {@link DirectiveError}
 * untouched, so a malformed comment in any member exits 2 naming ITS file
 * and line — config's never-silently-ignored discipline, one edge wider —
 * instead of wearing an `unresolved-import` finding's clothes.
 *
 * ── Co-loaded sheets: the `shared` option ──────────────────────────────────
 * The one cross-file relationship this module reads that the source does not
 * state is the one the CONFIG states: `shared` names sheets a layout links
 * beside the entry with no `@import` between them. They splice through the
 * same path an import does — origin-stamped, before the entry's own
 * statements — but as READ-ONLY CONTEXT: scopes and `@property` registrations
 * only. Their `var()` uses are not carried (the entry's `dead-token` is the
 * `consumers` key's question), neither are their directives or failed edges,
 * and the files they were read from (plus whatever they import) are recorded
 * on `Stylesheet.shared.origins`, which the audit uses to drop every finding
 * whose sites all lie there — splicing as if `@import`ed would print the
 * shared sheets' own findings in every page's report. A file BOTH `@import`ed
 * by the entry and listed is the entry's own content, read through the edge,
 * and is not context.
 *
 * An unreadable ENTRY file throws — that is the caller's error to render (the
 * CLI already turns it into exit 2 with the path named), and swallowing it
 * here would audit nothing and call it a pass.
 */

import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { CONFIG_FILENAME, ConfigError, LoaderRefusalError } from "./config.js";
import { extractStyleBlocks, isHostFile, preprocessorSource } from "./styleblocks.js";
import { byPath } from "./elements.js";
import { inlineStyleNames } from "./inline.js";
import { DirectiveError, scanIgnoreDirectives, type IgnoreDirective } from "./directives.js";
import {
  descendantPaletteThemes,
  operatorAttributePalettes,
  rootStatePaletteSelectors,
  parseStylesheet,
  combineConditions,
  type OperatorAttributePalette,
  type PaletteCondition,
  type Scope,
  type SharedContext,
  type InlineContext,
  type Stylesheet,
  type Reference,
  type Registration,
  type UnresolvedImport,
  unrecognisedAttributeThemes,
  unrecognisedClassThemes,
  classAttributeCompoundPaletteSelectors,
  multiClassPaletteSelectors,
} from "./parse.js";

/**
 * Optional input to {@link loadStylesheet}: the class theme names (and
 * attribute theme names) a caller's
 * convention stands for (`themeguard.config.json`'s `themes` and `themeAttributes` keys, handed over
 * by whoever discovered the config — the loader itself discovers nothing),
 * and the governing config's path so the unrecognised-theme refusal can cite
 * the file that governs. Both absent is the byte-identical behaviour the
 * loader has always had — the built-in recognition only — except for the one
 * refusal below, which is exactly the point: a closure whose palette lives in
 * a class nothing spells must not audit green.
 */
export interface LoadOptions {
  /** Class names (without the dot) that name a theme in the caller's convention. */
  readonly themes?: readonly string[];
  /**
   * Attribute names (`data-md-color-scheme`, no brackets) that name a theme by
   * value in the caller's convention — `themeguard.config.json`'s
   * `themeAttributes` key, handed over the same way `themes` is.
   */
  readonly themeAttributes?: readonly string[];
  /** The governing config's path, cited by the unrecognised-theme refusal. */
  readonly configPath?: string;
  /**
   * The co-loaded sheets the config's `shared` key named (see `readShared`):
   * spliced in as read-only CONTEXT before the entry's own statements — their
   * scopes, `@property` registrations and declarations reach the resolver, so a
   * `var()` in the entry resolves through them, per theme view — while their
   * `var()` uses, directives and failed imports are NOT carried: the shared
   * sheets are the context of the audit, never part of its subject. A file
   * that is the entry itself, or that the entry's own `@import` closure
   * already loaded, is skipped (it is the entry's own content, not context).
   * Absent or empty is the byte-identical behaviour the loader has always had.
   */
  readonly shared?: readonly { readonly file: string; readonly label: string }[];
  /**
   * The page's own inline style surfaces the config's `inline` key named (see
   * `readInline`): files whose `style="--x: …"` attributes and
   * `setProperty('--x', …)` literals establish declaration names. Carried onto
   * the entry sheet as read-only CONTEXT ({@link Stylesheet.inline}): each
   * credited name enters the resolver as a declaration whose value is opaque,
   * so `var()` references to it resolve, and nothing else reads it — the files
   * themselves are never parsed, never spliced, and never audited. Beside
   * these, a HOST entry credits its own markup with the same anchors
   * zero-config (no option needed — the entry's own text is the surface);
   * these options name only the files a config listed. Absent or empty is the
   * byte-identical behaviour the loader has always had — except for that
   * entry credit, which rides on no option at all.
   */
  readonly inline?: readonly { readonly path: string; readonly names: readonly string[] }[];
  /**
   * Receives a one-line notice for a recoverable oddity in the input — a
   * `<style>` block of a host file skipped because it is not CSS, or a
   * stylesheet whose structure the parser lost the thread of (an unterminated
   * string, a `{` block that never closes, a stray `}`). Absent: dropped.
   */
  readonly warn?: (message: string) => void;
}

/**
 * Thrown when a named `.vue` / `.svelte` / `.astro` / `.html` / `.htm` file has
 * no CSS `<style>` block to audit — none at all, or only preprocessor blocks
 * (`lang="scss"`) — and when the named entry is itself preprocessor source
 * (`.scss` / `.sass` / `.less` / `.styl` / `.stylus`). The caller's exit 2 ("cannot audit"), never a green.
 */
export class StyleBlockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StyleBlockError";
  }
}

/**
 * The refusal {@link loadStylesheet} throws when the closure it loaded names
 * palette-variant classes that neither a recognised theme nor the configured
 * `themes` names (however many other themes it reads): the alternative is auditing a half-read palette and calling it a pass. It rides
 * the config file's own error shape — the CLI's exit-2 fast-fail — and its
 * path is the governing config when one exists, the candidate beside the
 * stylesheet when none does, which is where creating one fixes the audit.
 * With a governing config the message keeps the `invalid … at <path>` frame;
 * with none it says no config governs the sheet and names the file to create.
 */
function themeRefusal(
  path: string,
  sheet: string,
  configExists: boolean,
  detail: string,
): ConfigError {
  // A config that exists and merely does not name the theme keeps the config
  // frame; with none, the config is not what is invalid — say so and name the
  // file to create.
  if (configExists) return new ConfigError(path, detail);
  return new LoaderRefusalError(
    path,
    `no ${CONFIG_FILENAME} governs ${sheet} — ${detail.replace(/\.$/, "")}; create ${path}`,
  );
}

function unrecognisedThemeError(
  names: readonly string[],
  configured: readonly string[],
  path: string,
  sheet: string,
  configExists: boolean,
): ConfigError {
  const listed = names.map((n) => `.${n}`).join(", ");
  // The suggested value keeps what the config already names: a partial list
  // is extended, never replaced.
  const quoted = [...new Set([...configured, ...names])].map((n) => `"${n}"`).join(", ");
  return themeRefusal(
    path,
    sheet,
    configExists,
    `theme block themeguard cannot recognise: ${listed} (none of .dark/.light on bare/html/body/:root, [data-theme=…], [data-bs-theme=…], prefers-color-scheme) — name the class themes in themeguard.config.json: {"themes": [${quoted}]}. The value is the theme NAME the class stands for, not a selector; today a :root-prefixed block folds its declarations last-wins into the root scope, and any other spelling keeps them out of every theme table.`,
  );
}

/**
 * The attribute twin of {@link unrecognisedThemeError}: palette-variant
 * ATTRIBUTES (`[data-md-color-scheme=slate]`) that neither the built-ins nor
 * the configured `themeAttributes` name. When the closure ALSO holds unnamed
 * class themes, `classNames` is non-empty and the one error names both keys,
 * so a single fix covers the whole config.
 */
function unrecognisedAttributeThemeError(
  names: readonly string[],
  configuredAttributes: readonly string[],
  classNames: readonly string[],
  configuredClasses: readonly string[],
  path: string,
  sheet: string,
  configExists: boolean,
): ConfigError {
  const listed = names.map((n) => `[${n}=…]`).join(", ");
  const quoted = [...new Set([...configuredAttributes, ...names])].map((n) => `"${n}"`).join(", ");
  const classPart =
    classNames.length === 0
      ? ""
      : ` Also unrecognised: the class themes ${classNames.map((n) => `.${n}`).join(", ")} — name them too: "themes": [${[
          ...new Set([...configuredClasses, ...classNames]),
        ]
          .map((n) => `"${n}"`)
          .join(", ")}].`;
  return themeRefusal(
    path,
    sheet,
    configExists,
    `theme block themeguard cannot recognise: ${listed} (none of [data-theme=…], [data-bs-theme=…], .dark/.light on bare/html/body/:root, prefers-color-scheme) — name the attribute themes in themeguard.config.json: {"themeAttributes": [${quoted}]}. The value is the attribute NAME the theme is written under, not a selector; today a :root-prefixed block folds its declarations last-wins into the root scope, and any other spelling keeps them out of every theme table.${classPart}`,
  );
}

/**
 * The refusal for a palette written on `body` BENEATH a recognised theme
 * (`.dark body`, `[data-theme=dark] > body`): themeguard reads a descendant as
 * a component, so the palette would reach no theme table while the audit
 * reported success. The fix is to write it on the theme itself.
 */
function descendantPaletteError(selectors: readonly string[], path: string): ConfigError {
  // The fix is a stylesheet edit, so no config frame: the refusal reads as
  // what it is. `path` stays on the error for callers that read it.
  return new LoaderRefusalError(
    path,
    `a palette written on body beneath a theme: ${selectors.join(", ")} — themeguard reads a descendant of a theme as a component, so this palette was not audited — write it on the theme itself (\`.dark { … }\`, \`html.dark { … }\`, \`[data-theme=dark] { … }\`).`,
  );
}

/**
 * The refusal for a full palette written on `:root` under a STATE
 * (`:root:has(#dark:checked)`, `:root:focus-within`, `:root:lang(ar)`):
 * themeguard reads that subject as the base scope, so the palette folds
 * last-wins into the base and was never audited as a palette of its own.
 */
function rootStatePaletteError(selectors: readonly string[], path: string): ConfigError {
  return new LoaderRefusalError(
    path,
    `a palette written on :root under a state: ${selectors.join(", ")} — themeguard reads :root as the base scope, so this palette is folded into the base and was not audited — write it on a recognised spelling (\`:root.dark\`, \`[data-theme=dark]\`, or a \`prefers-color-scheme\` block).`,
  );
}

/**
 * The refusal for a full palette written on a MULTI-class compound
 * (`html.dark.compact`, `:root.dark-theme.compact`, `:host(.dark.compact)`):
 * themeguard reads a theme class ONE at a time, so a compound is neither a
 * theme scope nor — on `:root` — kept out of the base fold. At the
 * palette-variant bar the unread palette is refused, not passed.
 */
function multiClassPaletteError(selectors: readonly string[], path: string): ConfigError {
  return new LoaderRefusalError(
    path,
    `a palette written on a multi-class compound: ${selectors.join(", ")} — themeguard reads a theme class one at a time, so this compound names no theme: the palette (restating the base at the variant bar — at least half of the base palette's names, at least three) was not audited — write one block per class (\`.dark { … }\` beside \`.compact { … }\`), or name the palette's single class in themeguard.config.json: {"themes": [...]}.`,
  );
}

/**
 * The refusal for a full palette written on a compound carrying BOTH a class
 * and an attribute nothing recognises (`[data-skin="night"].compact`,
 * `:root[data-skin=night].compact`): the class reader and the attribute
 * readers each see half of it, so the palette is dropped from every theme
 * table or, on `:root`, folded last-wins into the base — never audited.
 */
function classAttributeCompoundPaletteError(selectors: readonly string[], path: string): ConfigError {
  return new LoaderRefusalError(
    path,
    `a palette written on a class-and-attribute compound: ${selectors.join(", ")} — themeguard reads a class or an attribute as a theme, never a compound of both, so this palette (restating the base at the variant bar — at least half of the base palette's names, at least three) was not audited — name the attribute in themeguard.config.json: {"themeAttributes": [...]}, or write the palette on the attribute alone (\`[data-skin="night"] { … }\`).`,
  );
}

/**
 * The refusal for a full palette written under an attribute OPERATOR other
 * than `=` (`[data-theme^="dark"]`, `:root[data-mode~=dark]`): themeguard does
 * not read those as themes (they select a set of values), so the palette is
 * either dropped from every theme table or, on `:root`, folded last-wins into
 * the base — never audited.
 */
function operatorAttributePaletteError(
  palettes: readonly OperatorAttributePalette[],
  path: string,
): ConfigError {
  const listed = palettes.map((p) => (p.origin === undefined ? p.selector : `${p.selector} (in ${p.origin})`)).join(", ");
  const spelled = [
    ...new Set(
      palettes.flatMap((p) => p.attributes.filter((a) => a.operator !== "=").map((a) => `${a.operator} on ${a.name}`)),
    ),
  ].join(", ");
  return new LoaderRefusalError(
    path,
    `a palette written under an attribute operator other than =: ${listed} (${spelled}) — themeguard reads only [attr=value] as a theme, since the other operators select a set of values, so this palette was not audited — rewrite it as one block per value with = (\`[data-theme="dark"]\`), or name an unrecognised attribute in themeguard.config.json: {"themeAttributes": [...]}.`,
  );
}

/**
 * Stamp `origin` onto the items of a child's closure that lack one, leaving
 * the rest untouched. `items` is the child's ENTIRE closure — items spliced
 * in from the child's OWN imports already carry their correct entry-relative
 * origins, stamped by their own recursive frame, and an unconditional spread
 * would overwrite every deeper one with THIS edge's target, citing any item
 * two or more hops in with the wrong file. `parse` sets no origin and nothing
 * else stamps one, so a missing origin selects exactly the child's own items:
 * one stamp per item, naming the file the item was written in.
 */
function stampOrigin<T extends { readonly origin?: string }>(
  items: readonly T[] | undefined,
  origin: string,
): T[] {
  return (items ?? []).map((item) => (item.origin === undefined ? { ...item, origin } : item));
}

/**
 * Read `entryPath`, follow the `@import` edges its text declares, and return
 * the closure as one {@link Stylesheet} — entry scopes and references in
 * their own order, each followed file's spliced in at its statement, every
 * spliced item carrying its `origin`, every failed RELATIVE edge carried
 * on `unresolvedImports`, and every member's `themeguard-ignore` directives
 * carried on `directives`, each imported member's stamped with its
 * entry-relative origin — plus every member's recognised themes carried on
 * `themes`, the closure's inventory. Throws {@link DirectiveError} for an
 * unhonourable directive in ANY member, and a {@link ConfigError} when the
 * closure declares a class theme nothing recognises while no configuration
 * names one — the caller's exit-2 in both cases, never a silent skip.
 */
export function loadStylesheet(entryPath: string, options?: LoadOptions): Stylesheet {
  const entryAbsolute = resolve(entryPath);
  const entryDir = dirname(entryAbsolute);
  // The configured class themes, passed through to every member's parse — the
  // loader discovers no config of its own (the caller's nearest-ancestor walk
  // is the one discovery), it only carries the names.
  const configured = options?.themes ?? [];
  const configuredAttributes = options?.themeAttributes ?? [];
  // Resolved ABSOLUTE paths, not specifiers: `./x.css` and `../dir/x.css` can
  // name one file, and the guard must not splice it twice — and a cycle must
  // terminate on the FILE, whatever route the statements take to reach it.
  const visited = new Set<string>([entryAbsolute]);
  // While the shared sheets load, every file the recursion reads is recorded
  // here by its entry-relative origin; null otherwise.
  let sharedOrigins: Set<string> | null = null;

  const load = (filePath: string, ambient: PaletteCondition | null = null): Stylesheet => {
    // A NAMED entry that is preprocessor source is not CSS: parsing it as CSS
    // reads a `//` comment as part of the next rule and drops declarations, so
    // the audit would report on a half-read file. Refused like a preprocessor-only
    // component — never a green. Only the entry: a `.scss` reached by `@import`
    // from a CSS entry is context and loads as before.
    if (filePath === entryAbsolute) {
      const source = preprocessorSource(filePath);
      if (source !== undefined) {
        throw new StyleBlockError(
          `${entryPath} is ${source.name} source (${source.extension}), not CSS — themeguard does not evaluate preprocessors (comments, nesting, variables and interpolation change what the stylesheet declares); point it at the compiled CSS`,
        );
      }
    }
    let text = readFileSync(filePath, "utf8");
    // A host ENTRY's own inline surfaces — its `style="--x: …"` attributes and
    // its `setProperty` calls — sit outside the `<style>` bodies the extraction
    // below keeps, so the raw text is kept aside before the replacement and the
    // entry frame's inline assembly reads them from it. Only the entry: a host
    // reached by `@import` is context, never the subject (the `inline` key's
    // own convention), so its setters stay invisible there.
    const entryRawText = filePath === entryAbsolute && isHostFile(filePath) ? text : undefined;
    if (sharedOrigins !== null) sharedOrigins.add(relative(entryDir, filePath));
    if (isHostFile(filePath)) {
      // A markup host: audit only its CSS `<style>` bodies, in place, so the
      // citations keep the file's own lines and columns.
      const blocks = extractStyleBlocks(text);
      const label = filePath === entryAbsolute ? entryPath : relative(entryDir, filePath);
      for (const kind of blocks.skipped) {
        options?.warn?.(
          `${label}: skipped a <style ${kind}> block — not CSS, themeguard does not evaluate preprocessors`,
        );
      }
      if (blocks.css === 0) {
        throw new StyleBlockError(
          blocks.skipped.length === 0
            ? `no <style> block in ${label}`
            : `no CSS <style> block in ${label} — only ${blocks.skipped.join(", ")} (preprocessor blocks are not evaluated; point themeguard at the compiled CSS)`,
        );
      }
      text = blocks.text;
    }
    const sheet = parseStylesheet(text, {
      themes: configured,
      themeAttributes: configuredAttributes,
      ...(ambient !== null ? { ambientCondition: ambient } : {}),
    });
    // A sheet whose structure the parser lost the thread of is audited over a
    // partial parse: its findings about names declared past the break are
    // measured over text that never registered. Said on the diagnostic
    // channel, never as a finding — nothing about the verdict moves.
    for (const region of sheet.unparsed ?? []) {
      options?.warn?.(
        `${filePath === entryAbsolute ? entryPath : relative(entryDir, filePath)}:${region.line}: ${region.reason} — the stylesheet's structure was not parsed past this point, so declarations after it may be missing from this audit and its findings about them are unreliable`,
      );
    }
    // Imported content FIRST, the file's own second. Every collected `@import`
    // precedes the first qualified rule (the parser collects nothing later),
    // so browser order — imported rules, then the author's — is exactly this
    // prefix shape, and it is what makes the importing file's own
    // re-declaration of an imported name win: the resolver's root fold takes
    // the LAST declaration in array order.
    const scopes: Scope[] = [];
    const references: Reference[] = [];
    const registrations: Registration[] = [];
    const unresolvedImports: UnresolvedImport[] = [];
    const directives: IgnoreDirective[] = [];
    const themes: string[] = [];
    const seenThemes = new Set<string>();
    const childThemes: string[] = [];
    const fileDir = dirname(filePath);
    // This frame's own entry-relative origin, in the Scope/Reference spelling:
    // absent for the entry file, the normalized relative path for anything
    // spliced in. Failed edges are recorded against the file whose text
    // carries the statement — the same one-stamp-per-item discipline as the
    // origin below, so an edge broken two hops in is named with its own
    // from-file, never with an outer edge's target.
    const from = filePath === entryAbsolute ? undefined : relative(entryDir, filePath);

    // THIS member's own directives, scanned before any edge is followed: the
    // entry file's malformed comment is reported before its imports are even
    // read, the same order the CLI's entry-only scan had before the scan
    // moved in here. The diagnostic spelling keeps the entry's caller-named
    // path (byte-identical to that scan) and names a closure member by its
    // entry-relative origin — the coordinate the report's citations and the
    // entry's own `source` clause use. The origin rides on every entry as
    // the MATCHING half: an entry-file judgement carries none and matches
    // entry sites only, a member's judgement carries its own file and can
    // never reach across an edge — the line-coincidence fence, now exact
    // instead of blanket.
    directives.push(
      ...scanIgnoreDirectives(text, from ?? entryPath, from),
    );

    for (const imp of sheet.imports) {
      // v1 fence, restated: relative specifiers only. `./` and `../` are the
      // two prefixes that say "a file of this project, at a path relative to
      // mine"; anything else is a package (or an absolute path, or a URL) and
      // is skipped, not guessed at — and never reaches the file system, so a
      // failed follow can only ever be a relative edge's.
      if (!imp.specifier.startsWith("./") && !imp.specifier.startsWith("../")) continue;
      const target = resolve(fileDir, imp.specifier);
      if (visited.has(target)) continue; // cycle, or shared import: splice once
      visited.add(target);
      let child: Stylesheet;
      try {
        // The condition the edge carries: the import's own media suffix on top
        // of the condition this file is itself live under.
        child = load(target, combineConditions(ambient, imp.condition ?? null));
      } catch (err) {
        // An unhonourable directive in the child's text is NOT a failed edge:
        // it keeps config's never-silently-ignored contract and propagates as
        // the caller's exit 2, naming the comment's own file and line — it
        // must not be reclassified below as an `unreadable` import and
        // reported as a finding.
        if (err instanceof DirectiveError) throw err;
        // Missing or unreadable RELATIVE import target — recorded, never
        // silent: the closure is the audit unit, and this failed edge breaks
        // its own composition. `missing` is the file system's ENOENT; anything
        // else that threw reading it (a directory, a permission) is
        // `unreadable`. The skip itself is unchanged — this frame's splice
        // simply proceeds without the child — and the eighth rule turns the
        // record into the finding.
        const code =
          (err as NodeJS.ErrnoException | undefined)?.code === "ENOENT" ? "missing" : "unreadable";
        unresolvedImports.push({
          specifier: imp.specifier,
          line: imp.line,
          ...(from !== undefined ? { from } : {}),
          code,
        });
        continue;
      }
      // Normalized relative to the ENTRY file, so every origin in one audit
      // shares one coordinate system: `tokens.css`, `shared/props.css`, from
      // however many hops deep the statement was written.
      const origin = relative(entryDir, target);
      // Every spliced item type is stamped by the one-stamp helper below.
      scopes.push(...stampOrigin(child.scopes, origin));
      references.push(...stampOrigin(child.references, origin));
      // `@property` registrations travel with the child, so a registration in
      // an imported file registers the property for the whole closure
      // (registration is global in CSS).
      registrations.push(...stampOrigin(child.registrations, origin));
      // The child's own failed edges travel with the child: they are failures
      // of THIS closure too, and merging here keeps the final list in
      // statement order — a child's breakage lands where its edge was
      // written, this frame's own failures where theirs were. Not stamped:
      // `from` is set at record time.
      unresolvedImports.push(...(child.unresolvedImports ?? []));
      // The child's directives travel with the child, stamped like the rest.
      directives.push(...stampOrigin(child.directives, origin));
      // The child's recognised themes are the closure's: a tokens file
      // spelling `[data-theme=dark]` for every importer is the recognition
      // the closure carries, wherever in the closure it was written.
      childThemes.push(...(child.themes ?? []));
    }

    // The `shared` sheets, entry frame only: read AFTER the entry's own
    // imports (so a file the entry `@import`s is the entry's content and stays
    // out of the context) and spliced BEFORE them in array order — the
    // cascade's prefix shape, co-loaded sheets first, the entry's closure and
    // then its own statements after.
    let sharedContext: SharedContext | undefined;
    if (filePath === entryAbsolute && (options?.shared?.length ?? 0) > 0) {
      const sharedScopes: Scope[] = [];
      const sharedRegistrations: Registration[] = [];
      const files: { path: string; names: number }[] = [];
      const allNames = new Set<string>();
      const origins = new Set<string>();
      for (const entry of options?.shared ?? []) {
        const target = resolve(entry.file);
        if (visited.has(target)) continue; // the entry itself, or already in its closure
        visited.add(target);
        sharedOrigins = new Set<string>();
        let child: Stylesheet;
        try {
          child = load(target);
        } catch (err) {
          if (
            err instanceof DirectiveError ||
            err instanceof StyleBlockError ||
            err instanceof ConfigError
          ) {
            throw err;
          }
          throw new ConfigError(
            options?.configPath ?? join(entryDir, CONFIG_FILENAME),
            `shared sheet ${entry.label} could not be read — ${err instanceof Error ? err.message : String(err)}`,
          );
        } finally {
          for (const o of sharedOrigins) origins.add(o);
          sharedOrigins = null;
        }
        const origin = relative(entryDir, target);
        const names = new Set<string>();
        for (const scope of child.scopes) {
          for (const d of scope.declarations) {
            names.add(d.name);
            allNames.add(d.name);
          }
        }
        sharedScopes.push(...stampOrigin(child.scopes, origin));
        sharedRegistrations.push(...stampOrigin(child.registrations, origin));
        childThemes.push(...(child.themes ?? []));
        files.push({ path: entry.label, names: names.size });
      }
      scopes.unshift(...sharedScopes);
      registrations.unshift(...sharedRegistrations);
      if (files.length > 0) {
        sharedContext = {
          files: files.sort((a, b) => byPath(a.path, b.path)),
          names: allNames.size,
          origins: [...origins].sort(),
        };
      }
    }

    // The `inline` surfaces, entry frame only: the page's own surfaces whose
    // inline style establishes declaration names — the config's `inline`
    // files, already read (as text) and name-extracted by the CLI's
    // `readInline`, and, when the ENTRY is a host file, the entry's own
    // markup: its `style="--x: …"` attributes and `setProperty` calls sit
    // outside the `<style>` bodies the extraction keeps, so their names are
    // read from the raw text kept aside above via {@link inlineStyleNames}
    // (directly, not through `readInline` — that is the config path: gated on
    // document config, config-relative paths, and a narrower extension walk).
    // Zero-config: naming the file on the command line credits it with the
    // same two anchors the key credits. A config element naming the entry file
    // is the SAME surface — one row, the union of names (deduped, sorted),
    // listed the way the report's header names the entry. The surfaces are
    // never parsed as CSS and never splice scopes: a credited name is a NAME,
    // never a declaration.
    let inlineContext: InlineContext | undefined;
    if (filePath === entryAbsolute) {
      const sources: { path: string; names: readonly string[] }[] = [...(options?.inline ?? [])];
      const entryNames = entryRawText !== undefined ? inlineStyleNames(entryRawText) : [];
      if (entryNames.length > 0) {
        const configDir = dirname(options?.configPath ?? join(entryDir, CONFIG_FILENAME));
        const at = sources.findIndex((f) => resolve(configDir, f.path) === entryAbsolute);
        if (at >= 0) {
          sources[at] = {
            path: entryPath,
            names: [...new Set([...sources[at].names, ...entryNames])].sort(),
          };
        } else {
          sources.push({ path: entryPath, names: entryNames });
        }
      }
      if (sources.length > 0) {
        const allNames = new Set<string>();
        for (const file of sources) {
          for (const name of file.names) allNames.add(name);
        }
        // Sorted like the report spells them, whatever order the caller carried.
        const files = sources.sort((a, b) => byPath(a.path, b.path));
        inlineContext = { files, names: [...allNames].sort() };
      }
    }

    scopes.push(...sheet.scopes);
    references.push(...sheet.references);
    registrations.push(...(sheet.registrations ?? []));

    // The recognised themes of the whole closure, in statement order: each
    // member's own inventory first (children spliced above the entry's own,
    // the same order the scopes arrive in), names deduped across members. An
    // inventory for the refusal below and for whoever composes the closure —
    // the resolver derives its own theme tables and reads none of it.
    for (const name of [...childThemes, ...(sheet.themes ?? [])]) {
      if (seenThemes.has(name)) continue;
      seenThemes.add(name);
      themes.push(name);
    }

    // The entry's OWN import list travels with the sheet: it is what the file
    // declares, even where a statement was skipped — the record of the edges
    // the audit saw and chose not to follow. Beside it, the failed relative
    // follows of the whole closure: the record of the edges the audit tried
    // and could not.
    return {
      scopes,
      references,
      imports: sheet.imports,
      unresolvedImports,
      directives,
      ...(registrations.length > 0 ? { registrations } : {}),
      ...(themes.length > 0 ? { themes } : {}),
      ...(sharedContext !== undefined ? { shared: sharedContext } : {}),
      ...(inlineContext !== undefined ? { inline: inlineContext } : {}),
    };
  };

  const sheet = load(entryAbsolute);
  // The unrecognised-theme refusal, the one place the whole closure is in
  // hand. It fires whenever the closure DECLARES a palette variant under a
  // class name that neither a recognised theme nor the configured `themes`
  // names — whatever else the sheet reads. A recognised theme beside an
  // unnamed palette (`[data-theme="dark"]` plus `.high-contrast`) is the
  // commonest real shape of the gap, and a `themes` list that misses one of
  // several classes is its second face. Classes already classified as theme
  // scopes (built-in or configured) are never candidates, so naming a class
  // is exactly what turns its refusal off. The alternative to refusing is a
  // half-read palette — an unnamed palette folded out of the audit, every
  // defect in it invisible — reported as success, which is the exact
  // silence-reads-as-a-pass this loader's other bookkeeping exists against.
  // A TRULY themeless sheet, or one whose class scopes are components below
  // the qualifying bar, yields no candidate and never refuses.
  // The attribute analogue — the same palette written under an attribute name
  // nothing spells (`[data-md-color-scheme=slate]`) — is refused by the same
  // rule at the same bar; see {@link unrecognisedAttributeThemes}.
  const unrecognised = unrecognisedClassThemes(sheet.scopes);
  const unrecognisedAttributes = unrecognisedAttributeThemes(sheet.scopes);
  const configPath = options?.configPath ?? join(entryDir, CONFIG_FILENAME);
  if (unrecognisedAttributes.length > 0) {
    throw unrecognisedAttributeThemeError(
      unrecognisedAttributes,
      configuredAttributes,
      unrecognised,
      configured,
      configPath,
      entryAbsolute,
      options?.configPath !== undefined,
    );
  }
  if (unrecognised.length > 0) {
    throw unrecognisedThemeError(
      unrecognised,
      configured,
      configPath,
      entryAbsolute,
      options?.configPath !== undefined,
    );
  }
  // A full palette restated on `body` beneath a RECOGNISED theme — read as a
  // component, so unaudited; refused at the same bar rather than passed.
  const descendants = descendantPaletteThemes(sheet.scopes, {
    themes: configured,
    themeAttributes: configuredAttributes,
  });
  if (descendants.length > 0) {
    throw descendantPaletteError(descendants, configPath);
  }
  // A full palette written on `:root` under a state (`:root:has(#dark:checked)`)
  // folds into the base; refused at the same bar rather than passed.
  const stateful = rootStatePaletteSelectors(sheet.scopes);
  if (stateful.length > 0) {
    throw rootStatePaletteError(stateful, configPath);
  }
  // A full palette written on a MULTI-class compound (`html.dark.compact`,
  // `:root.dark-theme.compact`) is neither read as a theme nor — on `:root` —
  // kept out of the base; refused at the same bar rather than passed.
  const multiClass = multiClassPaletteSelectors(sheet.scopes);
  if (multiClass.length > 0) {
    throw multiClassPaletteError(multiClass, configPath);
  }
  // A full palette written on a compound of a class AND an unrecognised
  // attribute (`[data-skin=night].compact`) is read by neither the class nor
  // the attribute readers; refused at the same bar rather than passed.
  const classAttribute = classAttributeCompoundPaletteSelectors(sheet.scopes);
  if (classAttribute.length > 0) {
    throw classAttributeCompoundPaletteError(classAttribute, configPath);
  }
  // A full palette under an attribute operator other than `=` is neither read
  // as a theme nor (for `:root[…]`) kept out of the base; refused at the same bar.
  const operatorPalettes = operatorAttributePalettes(sheet.scopes);
  if (operatorPalettes.length > 0) {
    throw operatorAttributePaletteError(operatorPalettes, configPath);
  }
  return sheet;
}
