/**
 * CSS custom-property parser.
 *
 * Reads the SOURCE — no browser, no framework, no CSSOM. It recognises the
 * four declaration shapes themeguard's scope names:
 *
 *   1. `:root { … }`                  the base scope — and the same block
 *                                     spelled on the document element itself:
 *                                     `html { … }`, `:where(html) { … }`,
 *                                     `:is(html) { … }`, all read as the one
 *                                     base scope ({@link classifyOne}'s bare-
 *                                     element test), ranked below `:root` for
 *                                     the cascade ({@link Scope.baseRank})
 *   2. `[data-theme="winter"] { … }`  a theme override scope
 *   3. `@theme inline { … }`          Tailwind v4's alias namespace
 *   4. `@media (prefers-color-scheme: dark) { :root { … } }`
 *                                     an OS-preference palette — its own
 *                                     theme beside the base, never folded
 *                                     into it; the condition travels on the
 *                                     scope ({@link Scope.colorScheme}). The
 *                                     base element spelling works the same:
 *                                     the block may be `html { … }` exactly
 *                                     as well as `:root { … }`.
 *
 * Beside those, daisyUI v5's `@plugin "daisyui/theme" { name: "dark"; --color-…: … }`
 * palette block is read as the `[data-theme="<name>"]` scope it generates
 * ({@link readPluginTheme}); `default: true` also contributes the block to the
 * base at the lowest rank.
 *
 * A fifth spelling of the dark/light scopes is the class form — `.dark`,
 * `html.dark`, `body.dark`, `:root.dark` (and `.light`) — read as the `dark` /
 * `light` theme; see {@link classThemeOf}. Class names beyond that pair are
 * themes only when a caller configures them ({@link ParseOptions.themes} —
 * `themeguard.config.json`'s `themes` key); see {@link unrecognisedClassTheme}
 * for the loader's half of that story. Likewise attribute names beyond
 * `data-theme` / `data-bs-theme` are theme attributes only when configured
 * ({@link ParseOptions.themeAttributes}, the `themeAttributes` key); see
 * {@link unrecognisedAttributeThemes}.
 *
 * A block's prelude is a selector LIST, so it can name more than one of these
 * at once: `:root, [data-theme="dark"] { … }` — the usual way to write "dark is
 * the default theme" — is genuinely both the base scope and the dark scope, and
 * is reported as two scopes over the same declarations.
 *
 * Anything else that declares custom properties (a component class, a `@media`
 * block conditioning on anything but one colour-scheme feature) is still parsed
 * and reported — under the scope kind `other`, or as a `root` scope when the
 * block names the base scope (a `:root` token, or the bare `html` element) —
 * so nothing is silently dropped. Only the four shapes
 * above take part in theme resolution, and the fourth as its OWN theme: the old
 * reading folded a conditioned `:root` into the base table, overwriting the
 * light palette with the dark one. A `:root` under a media condition this file
 * does not model (a comma query list, a second feature, a non-screen type) still
 * folds into the base — a stated limit, not a silent one; see
 * {@link colorSchemeOf}.
 *
 * A block BODY is parsed depth-aware, because since CSS Nesting a body is
 * declarations AND nested rules, and a nested rule's declarations belong to a
 * DIFFERENT subject. Read flat, a `;` written inside a nested rule ends one of
 * the ENCLOSING block's declarations — so the nested value is filed under the
 * enclosing scope, and the nested rule's leftover prelude then absorbs the
 * declaration after its closing brace, dropping it outright. Both failures are
 * silent, and together they can report an ABSENCE that the stylesheet
 * contradicts. So a nested region is taken out of its enclosing block by
 * {@link blankNestedBlocks} and walked separately, its prelude resolved against
 * the parent by {@link resolveNestedSelector} and then classified by exactly the
 * same subject rule a top-level selector gets — `&[data-theme="winter"]` inside
 * `:root` IS the winter scope, and `.card` inside `:root` is `other`, which is
 * what their flat equivalents already resolve to. Nesting is a way of WRITING a
 * selector, never a different selector.
 *
 * A selector names a scope only when it IS that scope, never when it merely
 * CONTAINS one. `[data-theme="winter"] .code-block` is a component inside the
 * winter theme, not the winter theme, and its declarations belong to `other` —
 * merging them into winter's table would report a token narrowed to one subtree
 * as that theme's value everywhere. `html:has([data-theme="winter"])` merely
 * contains one too, by a different route: a functional pseudo-class's argument
 * names some other element, so it cannot classify the subject either. Conversely
 * `:is(:root, [data-theme="dark"])` IS both scopes, so the functional
 * pseudo-classes that only group selectors are looked through.
 * See {@link classifyOne}.
 *
 * This file produces DATA and nothing else. It has no opinion about whether a
 * declaration is good.
 *
 * Alongside the scopes it collects every `var()` USE, from EVERY declaration
 * rather than only from the custom-property ones — see {@link Reference}. A
 * token can be used by an ordinary property in a block that declares no custom
 * property at all, which produces no `Scope`; reading uses out of declaration
 * values alone therefore reports such a token as referenced by nothing, which
 * is a false statement about the stylesheet rather than a judgement call.
 */

import { parseTokenColor } from "./color.js";
import { commentSpans } from "./comments.js";
import type { IgnoreDirective } from "./directives.js";

/**
 * The palette condition a media query can name on a root scope, and — verbatim
 * — the name of the theme it becomes: the two `prefers-color-scheme` values,
 * the two single-feature `prefers-contrast` values, the bare `print` media
 * type, and the single feature `(forced-colors: active)`.
 */
export type PaletteCondition =
  | "dark"
  | "light"
  | "contrast-more"
  | "contrast-less"
  | "print"
  | "forced-colors";

/**
 * The themes a bare `@media print` / `(forced-colors: active)` `:root` block
 * becomes. They are partial by nature — a print block restates a handful of
 * tokens, a forced-colors block swaps a few for system colours the user agent
 * then enforces over the whole page — so rules that read "this theme tunes a
 * family / states an equality" as evidence about the author's intent exempt
 * them (family-consistency, and as a lockstep witness in collision for
 * forced-colors). Contrast and colour-scheme themes keep those readings.
 */
export const PARTIAL_MEDIUM_THEMES: readonly string[] = ["print", "forced-colors"];

/** Which of the recognised declaration shapes a block is. */
export type ScopeKind = "root" | "theme" | "theme-inline" | "other";

export interface Declaration {
  /** Custom property name, including the leading `--`. */
  readonly name: string;
  /**
   * Declared value text, trimmed, with comments removed and a trailing
   * `!important` priority flag removed (the cascade priority is not modelled).
   */
  readonly value: string;
  /** 1-based line of the declaration in the source. */
  readonly line: number;
}

export interface Scope {
  readonly kind: ScopeKind;
  /** The selector or at-rule prelude, normalised to single spaces. */
  readonly selector: string;
  /**
   * The single selector WITHIN {@link selector} that gave this scope its kind.
   *
   * A CSS selector list is *n* selectors and a `Scope` carries one kind, so a
   * block whose prelude is `:root, [data-theme="dark"]` yields TWO scopes over
   * the same declarations — one `root`, one `theme`/`dark` — and this field is
   * what says which half each came from. For a single-selector block it is just
   * {@link selector} again.
   */
  readonly matchedSelector: string;
  /**
   * Theme name for `kind === "theme"` (e.g. `winter` from
   * `[data-theme="winter"]`), otherwise `null`.
   */
  readonly theme: string | null;
  /**
   * The `prefers-color-scheme` value (`dark` | `light`) — or the single
   * `prefers-contrast` feature (`contrast-more` | `contrast-less`), the bare
   * `print` media type, or the single `(forced-colors: active)` feature
   * (`print` | `forced-colors`) — the names the resulting themes carry — of
   * the nearest enclosing conditional at-rule, on the root scopes that
   * condition applies to.
   * Absent when no such at-rule encloses the block, and set on `kind ===
   * "root"` scopes only: a conditioned `:root` is NOT a cascade over the base
   * (both blocks are live, selected by the OS setting), so the resolver reads
   * this field and builds each value its own theme beside the base instead of
   * folding the conditioned declarations into it.
   *
   * Deliberately NOT recognised: any media prelude whose condition is more
   * than the one feature — a comma query list (an OR of conditions), a second
   * feature (`… and (min-width: …)`), or a non-screen media type — and no
   * other at-rule (`@supports`, `@layer`) conditions a palette. Those keep the
   * unconditional reading: today's behaviour, stated as a limit rather than a
   * silent guess. See {@link colorSchemeOf}.
   */
  readonly colorScheme?: PaletteCondition;
  /**
   * Cascade rank among the BASE scopes, set on `kind === "root"` scopes only:
   * which of three specificity classes the declaring spelling sits in. The
   * resolver sorts the base fold on this before its document-order sweep, so
   * the sweep's "last declaration wins" lands on the browser's winner across
   * spellings, not just within one:
   *
   *   - `-1` — a plain Tailwind v4 `@theme { … }` block ({@link atTheme}).
   *     Tailwind emits `@theme` variables into `@layer theme { :root, :host
   *     { … } }`, and any unlayered declaration beats any layered one whatever
   *     its specificity, so every unlayered `:root` / `html` / `:where(html)`
   *     override outranks it. The lowest rank, below `:where(html)`.
   *   - `0` — reached through a zero-specificity grouping: `:where(html)`.
   *   - `1` — the bare document element: `html { … }`, and `:is(html)` (a
   *     grouping takes its argument's specificity, and the argument is `html`);
   *     also the bare shadow host `:host { … }` ({@link BASE_RANK_HOST}, a
   *     documented judgement: a `:host` rule loses to outer-document styles, so
   *     every `:root` spelling out-ranks it), and `:where(:host)` ranks `0`.
   *   - `2` — any spelling carrying the `:root` token: `:root`, `html:root`,
   *     `:root:hover`, … — specificity (0,1,0) and up.
   *
   * Every rank-`2` scope carries the SAME value deliberately: their mutual
   * fold stays document order, which is the reading the resolver has always
   * had between two `:root` blocks, so existing sheets fold exactly as before.
   * The values are the TRUE specificities of every shape this classifier
   * admits to the base table — the bare-element recognition is the exact
   * spelling (`html` alone, case-folded), so `html:hover`, `html::before` and
   * `html:has(…)` never enter the base and never need a finer key. A grouping
   * follows the cascade's own recursive rule for grouped selectors: a `:where`
   * anywhere in the wrapping chain zeroes the rank (`:where(:is(html))` and
   * `:is(:where(html))` both rank 0), an all-`:is` chain resolves to its
   * argument (`:is(html)` ranks 1, the bare element's own specificity).
   */
  readonly baseRank?: number;
  /**
   * True on the `root`-kind scope a plain Tailwind v4 `@theme { … }` block
   * (`@theme`, `@theme static`, `@theme default`) opens — the block whose
   * literals ARE the palette — and absent on every other scope. It is a
   * provenance flag, not a kind: the scope folds into the base table like any
   * `:root` scope (at {@link BASE_RANK_THEME}, the lowest rank), and the flag
   * is only what lets the one rule that must treat it differently
   * (`dead-token`, whose consumers are generated utilities a source read
   * cannot see) and the one label that names it (`declared in @theme at …`)
   * tell it apart. `@theme inline` / `@theme inline reference` is the alias
   * namespace and stays `kind === "theme-inline"`; it never carries this flag.
   */
  readonly atTheme?: true;
  /**
   * True on the scopes a daisyUI v5 `@plugin "daisyui/theme" { … }` block opens
   * ({@link readPluginTheme}) — its `[data-theme="<name>"]` theme scope and, for
   * `default: true`, the base scope it also feeds — and absent elsewhere. A
   * provenance flag: the tokens are consumed by daisyUI's generated utilities a
   * source read cannot see (so `dead-token` skips them, like `@theme`), and the
   * block is merged over daisyUI's own built-in theme of that name, so a token
   * it does not write is NOT necessarily inherited from this sheet's `:root`.
   */
  readonly daisyTheme?: true;
  /**
   * The imported file this scope was spliced from — the target's path relative
   * to the audit's ENTRY file, normalized (`tokens.css`, `shared/props.css`) —
   * set by {@link loadStylesheet} on everything it follows an `@import` edge
   * to, and ABSENT on a scope read from the entry file itself. The absence is
   * load-bearing: every site string a rule renders (`selector:line`) keys on
   * it, so root-file output stays byte-identical whether or not any import was
   * followed.
   */
  readonly origin?: string;
  /** 1-based line of the block's opening brace. */
  readonly line: number;
  readonly declarations: readonly Declaration[];
}

/**
 * One `var(--name)` USE, anywhere in the stylesheet.
 *
 * Kept separately from {@link Scope} because a use and a declaration live in
 * different places: `--sidebar-width` is declared in `:root` and used by
 * `width: var(--sidebar-width)` on a component class that declares no custom
 * property at all, so the block carrying the use produces no `Scope`.
 *
 * Collecting only the uses written in custom-property VALUES — which is all a
 * scope's declarations can tell you — makes exactly those uses invisible, and
 * over this project's own calibration fixture that is the difference between 9
 * apparently-unreferenced tokens and the 2 that are genuinely unreferenced:
 * `--font-family`, `--sidebar-width` and `--app-focus-ring-width` are each
 * used, and used only by an ordinary property.
 *
 * This is still DATA. Nothing here decides that an unreferenced token is a
 * defect, and the uses are reported whether or not anything declares the name.
 */
export interface Reference {
  /** The custom property being referenced, including the leading `--`. */
  readonly name: string;
  /**
   * The property whose value contains the `var()` — `width`, `color`, or
   * another custom property's name when one token is defined in terms of
   * another.
   */
  readonly property: string;
  /** The full declared value text the `var()` was read from. */
  readonly value: string;
  /** The selector or at-rule prelude of the block containing the use. */
  readonly selector: string;
  /**
   * The kinds {@link parseStylesheet} classified that block's prelude as. A
   * list because a prelude is a selector list: `:root, [data-theme="dark"]` is
   * genuinely two scopes, and a use written there belongs to both.
   */
  readonly kinds: readonly ScopeKind[];
  /** 1-based line of the declaration the use was written in. */
  readonly line: number;
  /**
   * The imported file this use was spliced from — same contract as
   * {@link Scope.origin}: set by {@link loadStylesheet} on references that
   * arrived over an `@import` edge, absent on the entry file's own.
   */
  readonly origin?: string;
}

/**
 * One honored `@import` statement: where it points, and where it was written.
 *
 * COLLECTED, never followed — following is {@link loadStylesheet}'s job. The
 * parser has the position information (an `@import` is only live before the
 * first qualified rule) and no file system; the loader has the file system and
 * no position information. Each does its half.
 */
export interface StylesheetImport {
  /**
   * The URL exactly as written — quotes or a `url(…)` wrapper stripped, any
   * media query after it dropped, no resolution attempted. `./tokens.css`,
   * `tailwindcss`, `xterm/css/xterm.css` are all collected as written; telling
   * a relative edge from a package specifier is the LOADER's decision, and
   * needs the raw text.
   */
  readonly specifier: string;
  /** 1-based line of the `@import` statement. */
  readonly line: number;
  /**
   * The palette condition the statement's media suffix names
   * (`@import "dark.css" (prefers-color-scheme: dark);`), read by the same
   * classifier the `@media` rule gets ({@link mediaCondition}). Present only
   * when the suffix names exactly one such condition; absent for no suffix and
   * for every other media query (`screen`, `(min-width: 600px)`), which keep
   * the unconditional follow.
   */
  readonly condition?: PaletteCondition;
}

/**
 * A RELATIVE `@import` edge the loader FAILED to follow, as recorded by
 * {@link loadStylesheet} — the follow's outcome, never silently discarded.
 *
 * Only relative specifiers (`./x.css`, `../shared/x.css`) can arrive here:
 * bare package specifiers, absolute paths and URLs are skipped by the loader's
 * standing fence and never reach the file system, so they are never recorded.
 * One entry per failed EDGE, in the order the statements were attempted — an
 * edge broken two hops in is recorded by the frame whose text carries it, with
 * {@link from} naming that file.
 */
export interface UnresolvedImport {
  /** The specifier exactly as written — quotes or a `url(…)` wrapper stripped, no resolution attempted. */
  readonly specifier: string;
  /** 1-based line of the `@import` statement, in the file named by {@link from}. */
  readonly line: number;
  /**
   * The file whose text carries the statement, relative to the audit's entry
   * file — the same spelling Scope/Reference `origin` writes. Absent when that
   * file is the entry itself.
   */
  readonly from?: string;
  /**
   * Why the follow failed: `"missing"` — nothing exists at the path the
   * specifier names (the file system's ENOENT) — or `"unreadable"` — the path
   * exists but could not be read (a directory, a permission). The distinction
   * is the reader's first diagnostic: a missing file is a typo or an uncommitted
   * file; an unreadable one is the right path with the wrong thing in it.
   */
  readonly code: "missing" | "unreadable";
}

/**
 * An `@property --name { … }` registration, as written — the CSS Properties
 * and Values API's way of giving a custom property a type and, optionally, an
 * initial value. Collected where {@link parseStylesheet} finds the block: top
 * level, or nested in `@layer` / `@media` / `@supports`.
 *
 * A registration is NOT a scope: its body carries `syntax:` / `inherits:` /
 * `initial-value:` descriptors, not `--` declarations, so it contributes no
 * {@link Scope} and no token row. What it contributes is one fact the rules
 * need — a registered property WITH an initial value always resolves — read
 * through {@link registeredInitialValues}, which also applies CSS's own
 * validity rule. Every field here is the descriptor as written (quotes stripped
 * from `syntax`), so a malformed registration is recorded faithfully and
 * judged in one place.
 */
export interface Registration {
  /** The registered custom property, e.g. `--brand`. */
  readonly name: string;
  /** 1-based line of the `@property` prelude. */
  readonly line: number;
  /** The `syntax` descriptor with its quotes stripped (`<color>`, `*`), if written and non-empty. */
  readonly syntax?: string;
  /** The `inherits` descriptor (`true` / `false`), if written. */
  readonly inherits?: string;
  /** The `initial-value` descriptor, if written and non-empty. */
  readonly initialValue?: string;
  /**
   * The imported file the block was spliced from — same spelling as
   * {@link Scope.origin}. Absent on an entry-file registration.
   */
  readonly origin?: string;
}

/** A name's effective initial value, as {@link registeredInitialValues} reads it. */
export interface RegisteredInitial {
  readonly value: string;
  readonly line: number;
  readonly origin?: string;
}

/**
 * The names a stylesheet's `@property` registrations give a usable initial
 * value, each with that value — the lookup the resolver and rule 5 share.
 *
 * Applies CSS's validity rule, conservatively: a registration with no `syntax`
 * is invalid and ignored (a browser drops the whole rule); a non-`*` syntax
 * with no `initial-value` is invalid and ignored; a `*` registration with no
 * initial value is VALID but gives the property none — it is
 * guaranteed-invalid until something declares it, so it overrides an earlier
 * valid registration's initial value rather than adding to it. Registrations
 * are read in array (document) order and the last valid one wins, as in CSS.
 * Not modelled: checking that the initial value actually parses against the
 * syntax — any non-empty value counts.
 */
export function registeredInitialValues(
  registrations: readonly Registration[] | undefined,
): ReadonlyMap<string, RegisteredInitial> {
  const out = new Map<string, RegisteredInitial>();
  for (const r of registrations ?? []) {
    if (r.syntax === undefined) continue;
    if (r.initialValue === undefined) {
      if (r.syntax === "*") out.delete(r.name);
      continue;
    }
    out.set(r.name, {
      value: r.initialValue,
      line: r.line,
      ...(r.origin !== undefined ? { origin: r.origin } : {}),
    });
  }
  return out;
}

/** A place the parser lost the thread of a sheet's structure. */
export interface UnparsedRegion {
  /** 1-based line where the structure broke. */
  readonly line: number;
  /** What broke, in words ("an unterminated string", …). */
  readonly reason: string;
}

export interface Stylesheet {
  readonly scopes: readonly Scope[];
  /** Every `var()` use in the stylesheet, in source order. */
  readonly references: readonly Reference[];
  /**
   * Every `@property` registration, in source order (see {@link Registration}).
   * Absent when the sheet has none, so a sheet without `@property` is
   * byte-identical to what it was before registrations were read.
   */
  readonly registrations?: readonly Registration[];
  /**
   * The `@import` statements in the CSS-legal position — top level, before the
   * first qualified rule — in source order. A later `@import` is dead text by
   * CSS's own rules (every browser ignores it) and is not collected, so this
   * list is exactly what a loader is entitled to follow. Most is not all:
   * a collected import may still name a bare package specifier or a file that
   * does not exist, both of which {@link loadStylesheet} skips — and since the
   * eighth rule a failed RELATIVE follow is recorded on
   * {@link unresolvedImports} rather than discarded, so the skip is a routing
   * decision, never a silence.
   */
  readonly imports: readonly StylesheetImport[];
  /**
   * The RELATIVE edges of this closure that FAILED to follow, when the sheet
   * was loaded by {@link loadStylesheet} — the loader's bookkeeping of every
   * broken composition edge, so a stylesheet whose own closure cannot load
   * reports the breakage instead of auditing green. Absent on the text-only
   * path (`parseStylesheet`/`resolveCss` never set it — there is no file
   * system to consult), and empty when every relative edge followed.
   */
  readonly unresolvedImports?: readonly UnresolvedImport[];
  /**
   * Where the parser LOST THE THREAD of the sheet's structure — a string that
   * never closes, a `{` block that never closes, a `}` that closes nothing —
   * so the text from there on may have been read as part of the broken
   * construct and its scopes and declarations never registered. A rule that
   * reads "no scope declares this name" over such a sheet is measured over a
   * partial parse, and this is the field that says so. Absent when the whole
   * sheet parsed with its structure intact; a loader surfaces each entry as a
   * diagnostic. Never a finding, and no rule reads it.
   */
  readonly unparsed?: readonly UnparsedRegion[];
  /**
   * The `themeguard-ignore` directives scanned from this closure's text, when
   * the sheet was loaded by {@link loadStylesheet} — every member's in-source
   * judgement, each stamped with its own file's entry-relative `origin`
   * (absent for the entry file's own, which is how matching tells an
   * entry-file judgement from an imported one). Absent on the text-only path
   * (`parseStylesheet`/`resolveCss` never set it — there is no file to read
   * the comments from). The GRAMMAR is `directives.ts`'s, not the parser's:
   * this field carries what the loader collected, nothing more.
   */
  readonly directives?: readonly IgnoreDirective[];
  /**
   * Every theme NAME the sheet's own scopes recognise, in first-appearance
   * (document) order: the attribute/media values, the built-in `.dark` /
   * `.light` classes, and any class name a caller configured through
   * {@link ParseOptions.themes}. Absent when the sheet names no theme, so a
   * themeless sheet is byte-identical to what it was before themes were
   * read. An INVENTORY, not an input: nothing in the resolver or the rules
   * consumes it — recognition itself is decided by {@link classifyOne} — but
   * a loader composing the closure needs the names to answer one question
   * the rules cannot ask for themselves: does this sheet spell any theme at
   * all? A sheet whose dark palette lives in a class name outside the
   * recognised set reports no `themes` at all, which is how
   * {@link loadStylesheet} tells a half-read palette from a themeless sheet
   * (see {@link unrecognisedClassTheme} for the matching half).
   */
  readonly themes?: readonly string[];
  /**
   * The co-loaded sheets the config's `shared` key named, as {@link
   * loadStylesheet} read them in as read-only context — absent unless at
   * least one sheet was read, so a sheet audited without the key (or with
   * one that names only the audited file itself) is byte-identical to what it
   * was before the key existed.
   */
  readonly shared?: SharedContext;
  /**
   * The page's own inline style surfaces credited into this audit — the
   * config's `inline` key's files, and, when the entry is a host file, the
   * entry's own markup (`loadStylesheet` reads it from the raw text the
   * extraction blanks) — as {@link loadStylesheet} read them in — absent
   * unless at least one inline surface was read, so a sheet audited without
   * the key is byte-identical to what it was before the key existed. A
   * credited name resolves in the resolver's `var()` walk and in
   * `unresolved-reference`'s "does this name resolve?" lookup, and nothing
   * else reads it.
   */
  readonly inline?: InlineContext;
}

/**
 * What {@link loadStylesheet} read for the `shared` key: the sheets (sorted,
 * as the report spells them), how many distinct custom-property names each
 * declares, and the entry-relative `origin` of every file whose content was
 * spliced in as shared — the sheets themselves and anything THEY import. The
 * audit reads `origins` to drop a finding whose every site lies in shared
 * content: the shared sheets are context, never the subject.
 */
export interface SharedContext {
  readonly files: readonly { readonly path: string; readonly names: number }[];
  /** Distinct custom-property names declared across every shared sheet. */
  readonly names: number;
  readonly origins: readonly string[];
}

/**
 * What {@link loadStylesheet} read for the `inline` key: the page's own files
 * whose inline style surfaces establish declaration names, and the distinct
 * names each — and all together — establish. A host entry's own markup is one
 * more row, credited zero-config beside whatever the config named. NAMES ONLY:
 * a credited name
 * enters the audited sheet's resolution context as a declaration whose value
 * is opaque (the resolver's `var()` walk reads it and resolves), and it
 * contributes nothing else — no scope is minted, so it joins no family, no
 * collision population, no coverage inventory, and `dead-token` never sees it
 * as a declaration. Nothing is ever reported sited in these files: they are
 * the page's own surfaces, not audited sheets.
 */
export interface InlineContext {
  readonly files: readonly {
    readonly path: string;
    /** The distinct names this file's style attributes and `setProperty` literals establish, sorted. */
    readonly names: readonly string[];
  }[];
  /** Distinct names credited across every inline file, sorted. */
  readonly names: readonly string[];
}

/**
 * Optional input to {@link parseStylesheet}: the class theme NAMES a caller's
 * own convention stands for. Each entry is the class name — `.theme-dark` is
 * configured as `"theme-dark"`, never `".theme-dark"` and never a selector —
 * and each configured name becomes a theme of its own, on exactly the subjects
 * the built-in `.dark`/`.light` pair accepts. Absent (or empty) is the
 * byte-identical behaviour the parser has always had: the built-in pair only.
 */
export interface ParseOptions {
  /** Class names (without the dot) that name a theme in the caller's convention. */
  readonly themes?: readonly string[];
  /**
   * Attribute names (`data-md-color-scheme`, never `[data-md-color-scheme]`
   * and never a selector) that name a theme BY VALUE in the caller's
   * convention, beside the built-in `data-theme` / `data-bs-theme`: the theme
   * is the attribute's value (`slate`, `dark`), on exactly the subjects the
   * built-ins accept. Absent (or empty) is the byte-identical behaviour: the
   * built-in pair only.
   */
  readonly themeAttributes?: readonly string[];
  /**
   * The palette condition the WHOLE source is live under, because whoever
   * carried it here stated it outside the CSS — an `@import … (prefers-color-scheme:
   * dark)` suffix. The source is read as if wrapped in the `@media` rule that
   * condition came from. Absent: the byte-identical behaviour.
   */
  readonly ambientCondition?: PaletteCondition;
}

/** What the parser recognises as a theme: the configured class names and the attribute-theme matcher. */
interface Recognition {
  readonly classes: readonly string[];
  readonly attributeTheme: RegExp;
}

/**
 * The CSS attribute-selector ASCII case-sensitivity flag (`[a=v i]`, `[a=v s]`)
 * after the value of an `=` match: whitespace-separated after an unquoted
 * value, optionally adjacent to a closing quote (`[a="v"i]`). Matched, never
 * captured, so the theme NAME stays the bare value. The other operators
 * (`|=`, `~=`, `^=`, `$=`, `*=`) are deliberately not modelled.
 */
const ATTRIBUTE_CASE_FLAG = `(?:(?<=["'])\\s*[iIsS]|\\s+[iIsS])?`;

/**
 * The one spelling of the attribute-selector token grammar,
 * `[ NAME OP "VALUE" CASE_FLAG ]`, shared by every reader of it.
 *
 * - `names` given: the non-capturing theme-name alternation (each entry is a
 *   regex source) with the `=` operator; omitted: the capturing `[\w-]+`
 *   wildcard name.
 * - `capture` picks the groups: `"value"` captures the VALUE as `m[1]`;
 *   `"name"` captures the attribute NAME as `m[1]` (operator fixed to `=`);
 *   `"name-operator"` captures NAME as `m[1]` then the OPERATOR as `m[2]`
 *   (any of `=`, `~=`, `^=`, `$=`, `*=`, `|=`).
 * - `anchored` pins `^…$` for a token already sliced out of a selector;
 *   unanchored searches a whole selector string.
 */
export function attributeTokenRegex(
  capture: "value" | "name" | "name-operator",
  anchored: boolean,
  names?: readonly string[],
): RegExp {
  const name = names ? `(?:${names.join("|")})` : capture === "value" ? "[\\w-]+" : "([\\w-]+)";
  const operator = capture === "name-operator" ? "([~^$*|]?=)" : "=";
  const value = capture === "value" ? `([^"'\\]]+?)` : `[^"'\\]]+?`;
  const body = `\\[\\s*${name}\\s*${operator}\\s*["']?${value}["']?${ATTRIBUTE_CASE_FLAG}\\s*\\]`;
  return new RegExp(anchored ? `^${body}$` : body);
}

/**
 * The attribute selector that names a theme by its VALUE. Two built-in
 * attribute names: `data-theme` (the common convention) and `data-bs-theme`
 * (Bootstrap 5.3 colour modes), plus any name a caller configured
 * ({@link ParseOptions.themeAttributes}: `data-md-color-scheme`,
 * `data-mantine-color-scheme`, …). All go through the one rule, so a compound
 * subject (`.navbar[data-bs-theme=dark]`) behaves exactly as `[data-theme]`
 * does. Any other attribute name (`data-mode`, `data-color-scheme`, …) is not a
 * theme. Quoted and unquoted values are both read.
 */
function attributeThemePattern(configured: readonly string[]): RegExp {
  const names = ["data-(?:bs-)?theme", ...configured.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))];
  return attributeTokenRegex("value", false, names);
}

/**
 * Blank out `/* … *\/` comments, preserving every byte position and newline so
 * line numbers stay true. Comment-aware parsing is not optional here: the
 * calibration stylesheet documents its own palette decisions in comments that
 * contain `--token: value` prose, and a naive line grep miscounts because of
 * them.
 */
function blankComments(css: string): string {
  let out = "";
  let from = 0;
  for (const { start, end } of commentSpans(css)) {
    out += css.slice(from, start);
    for (let j = start; j < end; j += 1) out += css[j] === "\n" ? "\n" : " ";
    from = end;
  }
  return out + css.slice(from);
}

function lineIndex(css: string): number[] {
  // offsets[i] = 1-based line number of character i, built once.
  const lines = new Array<number>(css.length + 1);
  let line = 1;
  for (let i = 0; i < css.length; i += 1) {
    lines[i] = line;
    if (css[i] === "\n") line += 1;
  }
  lines[css.length] = line;
  return lines;
}

/**
 * Yield the index of every character of `s` that lies OUTSIDE a quoted string.
 *
 * The CSS string rules live here and nowhere else among the splitters:
 * a backslash inside a string swallows the next character, a matching quote
 * closes the string, and a `"` or `'` outside one opens it. An unterminated
 * string swallows the rest of `s`. Quote characters themselves are never
 * yielded.
 */
function* outsideStrings(s: string): Generator<number, void, undefined> {
  let inString: string | null = null;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i] as string;
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === inString) inString = null;
    } else if (ch === "\\") {
      // An escape OUTSIDE a string (`.sm\:w-\[\'x\'\]`, a Tailwind class
      // selector) consumes the next character as a literal: an escaped quote
      // opens no string, an escaped bracket or paren opens no group.
      i += 1;
    } else if (ch === '"' || ch === "'") inString = ch;
    else yield i;
  }
}

/**
 * Split `s` on every TOP-LEVEL character for which `isSeparator` holds —
 * outside every paren, bracket and quoted string — then trim the pieces and
 * drop the empty ones.
 */
function splitTopLevel(s: string, isSeparator: (ch: string) => boolean): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (const i of outsideStrings(s)) {
    const ch = s[i] as string;
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0 && isSeparator(ch)) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out.map((piece) => piece.trim()).filter((piece) => piece.length > 0);
}

/**
 * Split a selector LIST on its top-level commas, respecting `(`, `[` and
 * strings so `:is(a, b)` and `[title="x,y"]` stay in one piece.
 */
function splitSelectorList(prelude: string): string[] {
  return splitTopLevel(prelude, (ch) => ch === ",");
}

/**
 * Index of the `)` that closes the `(` at `open`, counting parens only, or -1
 * when the list never closes.
 */
function closingParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i += 1) {
    if (s[i] === "(") depth += 1;
    else if (s[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Remove `:not(…)` arguments before classifying.
 *
 * A negation says what an element is NOT, so the attribute inside it must not
 * decide the scope's kind. `:root:not([data-theme="winter"])` is the base scope
 * — reading `winter` out of it would file dark's declarations under the light
 * theme. This is a deliberate decision, not regex ordering: the dark-default
 * idiom `:root:not([data-theme])` classifies `root` for the same reason.
 */
function stripNegations(selector: string): string {
  let out = selector;
  for (;;) {
    const at = out.search(/:not\s*\(/i);
    if (at === -1) return out;
    const end = closingParen(out, out.indexOf("(", at));
    if (end === -1) return out.slice(0, at);
    out = out.slice(0, at) + out.slice(end + 1);
  }
}

/**
 * Split a single selector on its TOP-LEVEL combinators — descendant (space),
 * `>`, `+` and `~` — respecting parens, brackets and strings.
 *
 * The pieces are compound selectors; the LAST one is the selector's subject
 * (the element the rule actually applies to). More than one piece therefore
 * means the selector is not a scope but something INSIDE one.
 */
function splitCombinators(selector: string): string[] {
  return splitTopLevel(selector, (ch) => ch === " " || ch === ">" || ch === "+" || ch === "~");
}

/**
 * Index of the first match of `re` at nesting depth 0 — outside every paren,
 * bracket and quoted string — or `-1`.
 *
 * `re` is tested against the SUFFIX starting at each candidate index, so it must
 * be anchored with `^`. Depth-awareness is the whole point: a plain
 * `String#search` finds a pseudo-class at ANY nesting depth, which is not the
 * same question as "is this pseudo-class on the subject compound?".
 */
function findTopLevel(s: string, re: RegExp): number {
  let depth = 0;
  for (const i of outsideStrings(s)) {
    const ch = s[i];
    if (depth === 0 && re.test(s.slice(i))) return i;
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
  }
  return -1;
}

/**
 * Pull the argument lists out of every TOP-LEVEL `:is(…)` / `:where(…)` in a
 * compound, returning the compound with those blocks removed plus the arguments
 * as selectors in their own right.
 *
 * These two pseudo-classes only GROUP selectors — `:is(:root, [data-theme="dark"])`
 * matches exactly what `:root, [data-theme="dark"]` matches — so a scope written
 * inside one is genuinely that scope, and must be looked through the same way
 * {@link stripNegations} looks past `:not(…)`. (`:where()` is the zero-specificity
 * form of the same thing, which is precisely why generated stylesheets reach for
 * it.) The arguments are classified as full selectors, so a combinator inside one
 * still disqualifies it.
 *
 * "Top-level" is enforced by {@link findTopLevel} and is load-bearing, not a
 * tidiness note. A depth-blind search also matches a grouping pseudo-class nested
 * INSIDE a containment one — `html:has(:is([data-theme="winter"]))` — and hoisting
 * that argument out promotes it to a scope before {@link stripFunctionalArgs} can
 * see the `:has()` that renders it irrelevant. That is the containment defect
 * arriving by a second route: an element that merely CONTAINS the winter root
 * would claim winter's global table. `:has(:is(a, b))` is exactly how a
 * multi-theme detector is written, so this is a shape real stylesheets take, and
 * wrapping a list in `:is()` must not change a classification the bare list gets
 * right. A grouping pseudo-class nested inside ANOTHER grouping pseudo-class is
 * unaffected: its parent's argument is recursed back through {@link classifyOne},
 * where the inner one is itself top-level.
 */
function extractMatchesAny(compound: string): { rest: string; args: string[] } {
  let rest = compound;
  const args: string[] = [];
  for (;;) {
    const at = findTopLevel(rest, /^:(?:is|where|matches|-webkit-any|-moz-any)\s*\(/i);
    if (at === -1) return { rest, args };
    const open = rest.indexOf("(", at);
    const end = closingParen(rest, open);
    if (end === -1) {
      args.push(...splitSelectorList(rest.slice(open + 1)));
      return { rest: rest.slice(0, at), args };
    }
    args.push(...splitSelectorList(rest.slice(open + 1, end)));
    rest = rest.slice(0, at) + rest.slice(end + 1);
  }
}

/**
 * Remove the ARGUMENTS of every remaining functional pseudo-class/element.
 *
 * Called AFTER {@link stripNegations} and {@link extractMatchesAny} have taken
 * the three pseudo-classes whose arguments genuinely bear on the scope — `:not()`
 * (a negation, so its contents must not classify) and `:is()`/`:where()` (pure
 * grouping, so their contents ARE scopes in their own right). Everything left is
 * a functional pseudo that describes a RELATIONSHIP or a POSITION, and its
 * argument names some OTHER element — never the subject.
 *
 * `html:has([data-theme="winter"])` merely CONTAINS the winter root; it is not
 * it. Reading `winter` out of that argument files a base-scope block under the
 * winter theme, corrupting that theme's values and erasing genuine absences —
 * the same silent-wrong-data defect the combinator check closes for
 * `[data-theme="winter"] .code-block`, arriving by a different route.
 *
 * This strips by SHAPE rather than by name, so `:has()`, `::slotted()`,
 * `:nth-child(… of …)` and any functional pseudo invented next year are all
 * handled by construction — the two that provably ARE the scope are excepted
 * above, and nothing else needs enumerating. A non-functional pseudo
 * (`:root:hover`) carries no arguments and is untouched.
 */
function stripFunctionalArgs(compound: string): string {
  let out = compound;
  for (;;) {
    const at = out.search(/::?[\w-]+\s*\(/);
    if (at === -1) return out;
    const end = closingParen(out, out.indexOf("(", at));
    // An unclosed argument list runs to the end of the selector: drop the rest.
    if (end === -1) return out.slice(0, at);
    out = out.slice(0, at) + out.slice(end + 1);
  }
}

/**
 * The argument of a compound that is EXACTLY `:host-context(<arg>)` (case-folded,
 * the closing paren ending the compound), or `null` for any other shape —
 * `:host-context(.a):hover` and an unclosed argument list decline (and
 * `:host-context(.a) .b` never reaches here: the combinator split already made
 * it two compounds). Read by both the classifier and the unnamed-theme
 * refusal, exactly as its `:host()` sibling {@link hostArgument} is, so the
 * two cannot disagree about which spellings carry a theme.
 */
function hostContextArgument(compound: string): string | null {
  const text = compound.trim();
  if (!/^:host-context\s*\(/i.test(blankStrings(text))) return null;
  const open = text.indexOf("(");
  if (closingParen(text, open) !== text.length - 1) return null;
  return text.slice(open + 1, -1);
}

/**
 * The argument of a compound that is EXACTLY `:host(<arg>)` (case-folded, the
 * closing paren ending the compound), or `null` for any other shape —
 * `:host(.a):hover` and an unclosed argument list decline. The sibling of
 * {@link hostContextArgument}, reading the same thing `classifyOne` reads:
 * the argument of `:host()` is the host element's own compound, so the
 * unnamed-theme refusals read a class or attribute palette written there
 * through it exactly as they read a `:host-context(<arg>)` palette — the
 * classifier already treats the two spellings alike.
 */
function hostArgument(compound: string): string | null {
  const text = compound.trim();
  if (!/^:host\s*\(/i.test(blankStrings(text))) return null;
  const open = text.indexOf("(");
  if (closingParen(text, open) !== text.length - 1) return null;
  return text.slice(open + 1, -1);
}

/**
 * The subject `rest` shared by the unnamed-theme refusals' readers — the
 * compound {@link classThemeSubject}, {@link attributeThemeSubject},
 * {@link operatorAttributeSubject} and {@link multiClassCompoundSubject} all
 * read a subject through — or `null` when `selector` is not exactly one
 * compound. Runs the SAME preprocessing {@link classifyOne} runs on the
 * subject: combinator split (`selector` trimmed first), then, on the one
 * compound, negation stripping, `:is()`/`:where()` grouping via
 * {@link extractMatchesAny} (the caller reads `rest`) and functional-argument
 * stripping, in that order. String contents are NOT blanked here: each
 * caller blanks as its own tail needs, exactly as it did before the fold.
 *
 * A `:host-context(<compound>)` or `:host(<compound>)` subject is read
 * through its argument, exactly as {@link classifyOne} reads it: the argument
 * of `:host()` is the host element's own compound, and the argument of
 * `:host-context()` names the theme the host sits under, so both refusals
 * read a class or attribute palette written there through the argument — the
 * classifier already treats the two spellings alike. The unwrapping recurses
 * (an argument may itself be `:host(...)`-shaped), and a compound that is not
 * exactly one compound after an unwrap declines with `null`, the same shape
 * every caller's own split would have declined with.
 */
function readSubjectCompound(selector: string): string | null {
  const compounds = splitCombinators(selector.trim());
  if (compounds.length !== 1) return null;
  const hostContext = hostContextArgument(compounds[0]);
  if (hostContext !== null) return readSubjectCompound(hostContext);
  const hostArg = hostArgument(compounds[0]);
  if (hostArg !== null) return readSubjectCompound(hostArg);
  const { rest: grouped } = extractMatchesAny(stripNegations(compounds[0]));
  return stripFunctionalArgs(grouped);
}

/** Blank quoted string contents so a literal `:root` in an attribute value cannot classify. */
function blankStrings(s: string): string {
  return s.replace(/(["'])(?:\\.|(?!\1).)*\1?/g, (m) => m[0] + " ".repeat(Math.max(0, m.length - 2)) + m[0]);
}

/**
 * The theme a class-based colour-scheme compound names, or `null`.
 *
 * `.dark` / `.light` on an otherwise bare, `html`, `body` or `:root` subject —
 * `.dark`, `html.dark`, `body.dark`, `:root.dark` — is the dark/light scope, the
 * way Tailwind's `darkMode: "class"` and shadcn write it. The theme names are
 * the ones `[data-theme="dark"]` and the colour-scheme media query already use,
 * so every spelling lands in one table.
 *
 * Deliberately narrow: only these two class names, and only on those subjects —
 * plus any name a caller configured (see {@link ParseOptions.themes}): a user
 * whose system spells the dark palette `.theme-dark` names it in
 * `themeguard.config.json` (`"themes": ["theme-dark"]`) and the class becomes a
 * theme of its own, named `theme-dark`, on the same subjects and under the same
 * rules as `.dark`. Any other class (`.high-contrast`), any second class
 * (`.dark.card`), an id, or any other element type (`div.dark`) is not a theme
 * and returns `null`; so does a compound naming both `.dark` and `.light`.
 * Class names are case-sensitive (the element names are not — pinned), so
 * `.Dark` is not a theme even under a configured `"dark"`.
 * Pseudo-classes (`:hover`) are ignored, exactly as `:root:hover` stays `root`.
 * A descendant (`.dark .card`) never reaches here: its subject is `.card`.
 * `rest` has negations and functional arguments already removed and string
 * contents blanked.
 */
function classThemeOf(rest: string, configured: readonly string[]): string | null {
  const bare = rest.replace(/::?[\w-]+/g, "");
  const m = bare.match(/^(?:[hH][tT][mM][lL]|[bB][oO][dD][yY])?\.([\w-]+)$/);
  if (!m) return null;
  const name = m[1] as string;
  // The built-in pair, then the caller's — membership is exact, so a
  // configured name matches case-sensitively just as `dark` does, and a name
  // with characters a single class cannot spell (`my.theme`) simply never
  // matches: the key adds recognition, it never mints a theme.
  return name === "dark" || name === "light" || configured.includes(name) ? name : null;
}

/**
 * The class name of the FIRST scope in `scopes` that names a class theme the
 * built-in recognition does not spell, or `null`.
 *
 * This is the loader's half of the `themes` configuration story: when a
 * stylesheet declares a palette variant under a class name outside the
 * recognised set — `.theme-dark`, `.high-contrast` — and no configuration
 * names that class, the audit runs on a half-read sheet and
 * {@link loadStylesheet} refuses with the fix spelled out. Reading it back
 * off the scopes (rather than re-scanning source text) means the detection
 * sees exactly what classification saw, across the whole import closure a
 * loader hands it, and answers which class to name in the config.
 *
 * A scope "names a class theme" when its subject is one class on a bare,
 * `html`, `body` or `:root` subject — the exact shape {@link classThemeOf}
 * accepts, read here with the same preprocessing `classifyOne` applies
 * (negations and functional arguments stripped, string contents blanked) so
 * `:root:not(.dark)` and `.dark .card` never read as candidates. Such a scope
 * is only a CANDIDATE when it re-tunes the sheet's own base palette, because
 * the ordinary component-override idiom (`.btn-danger { --accent: … }`,
 * `.card-compact { --radius: … }`) has the same shape and lives in plenty of
 * sheets with no themes at all — the refusal must never fire on those. Two
 * kinds of scope qualify, each with its own harm:
 *
 *   - a `root`-kind scope (`:root.theme-dark`) that re-declares at least half
 *     of the base palette's names: `classifyOne` fell through to the base
 *     test, so the dark palette overwrites the light one;
 *   - an `other`-kind scope (`.theme-dark`, `html.high-contrast`) that
 *     re-declares at least half of the base palette's names AND at least
 *     {@link PALETTE_VARIANT_MIN_OVERLAP} of them. A component overrides a
 *     name or two; a palette variant restates the palette. Its declarations
 *     never reach any theme table.
 *
 * A scope declaring only fresh names, or overriding a token or two, is a
 * component, not a palette variant, and never qualifies. The bar errs toward
 * silence: a variant too small to clear it audits as it always has.
 *
 * When the base palette is EMPTY (no `root`-kind scope declares a name) there
 * is nothing to restate, so "restates the base" would be vacuously false for
 * every candidate. The candidates are then measured against each other: a
 * subject qualifies when at least {@link PALETTE_VARIANT_MIN_OVERLAP} of its
 * colour-valued names are also declared as colours by a different candidate
 * variant (`.theme-light` / `.theme-dark`). A lone class, a pair sharing fewer
 * names, and sibling classes whose shared names are not colours
 * (`.size-sm` / `.size-lg`) stay quiet. A non-empty base never takes this path.
 */
export function unrecognisedClassTheme(scopes: readonly Scope[]): string | null {
  return unrecognisedClassThemes(scopes)[0] ?? null;
}

/**
 * EVERY class name {@link unrecognisedClassTheme} would name, in scope order,
 * deduplicated; `[]` when none qualifies. The loader's refusal reads this
 * form so a sheet declaring several unnamed palettes (`.high-contrast`,
 * `.sepia`) is told about all of them at once. Same qualifying bar, same
 * preprocessing: a class already classified as a theme scope (`.dark`, or a
 * configured name) has kind `theme` and is never a candidate.
 */
export function unrecognisedClassThemes(scopes: readonly Scope[]): string[] {
  return unrecognisedPaletteThemes(scopes, classThemeSubject);
}

/**
 * The shared qualifying loop behind {@link unrecognisedClassThemes} and
 * {@link unrecognisedAttributeThemes}: the subject names, in scope order and
 * deduplicated, of the `root`/`other` scopes `subjectOf` reads a name from that
 * restate at least half the base palette (and, for bare/html/body spellings,
 * at least {@link PALETTE_VARIANT_MIN_OVERLAP} of it). With an empty base the
 * candidates are measured against each other instead ({@link siblingPaletteThemes}).
 */
function unrecognisedPaletteThemes(
  scopes: readonly Scope[],
  subjectOf: (selector: string) => string | null,
): string[] {
  const found: string[] = [];
  const rootNames = basePaletteNames(scopes);
  // No base palette to measure against: the base test below is vacuous (every
  // overlap is 0), so candidates are measured against EACH OTHER instead.
  if (rootNames.size === 0) return siblingPaletteThemes(scopes, subjectOf);
  for (const scope of scopes) {
    if (scope.kind !== "root" && scope.kind !== "other") continue;
    const name = subjectOf(scope.matchedSelector);
    if (name === null) continue;
    const restated = restatedBaseCount(scope, rootNames);
    if (restated === 0) continue;
    // A `:root`-prefixed spelling is theme-shaped enough to need no floor
    // beyond "restates half the palette"; a bare/html/body class, which is
    // also the component idiom, additionally needs the absolute floor.
    if (
      (scope.kind === "root" || restated >= PALETTE_VARIANT_MIN_OVERLAP) &&
      !found.includes(name)
    )
      found.push(name);
  }
  return found;
}

/**
 * The empty-base twin of the loop in {@link unrecognisedPaletteThemes}: when no
 * `root`-kind scope declares any name there is no base palette to restate, so
 * the candidates (the `root`/`other` scopes `subjectOf` reads a name from) are
 * measured against each other. A subject qualifies when its scopes declare at
 * least {@link PALETTE_VARIANT_MIN_OVERLAP} COLOUR-valued names (values
 * {@link parseTokenColor} reads, so `--pad: 4px` never counts) that at least
 * one DIFFERENT variant also declares as colours — two classes restating one
 * palette (a variant is a class, or an attribute NAME plus VALUE, so
 * `[data-skin=warm]` / `[data-skin=night]` are two). A lone variant has no sibling and never qualifies, nor does a pair
 * sharing a name or two (`.btn-primary { --accent }` / `.btn-danger { --accent }`)
 * or non-colour names (`.size-sm` / `.size-lg`). Subjects are returned in scope
 * order, deduplicated.
 */
function siblingPaletteThemes(
  scopes: readonly Scope[],
  subjectOf: (selector: string) => string | null,
): string[] {
  // A candidate is a VARIANT, not a subject name: `[data-skin=warm]` and
  // `[data-skin=night]` share the subject `data-skin` and differ by value, so
  // the attribute's `[…]` text joins the key. A class has none, so
  // `.theme-dark` and `html.theme-dark` stay one variant.
  const variants = new Map<string, { name: string; colours: Set<string> }>();
  for (const scope of scopes) {
    if (scope.kind !== "root" && scope.kind !== "other") continue;
    const name = subjectOf(scope.matchedSelector);
    if (name === null) continue;
    const brackets = (scope.matchedSelector.match(/\[[^\]]*\]/g) ?? []).join("");
    const key = `${name}\0${brackets.replace(/[\s"']/g, "")}`;
    let variant = variants.get(key);
    if (variant === undefined) variants.set(key, (variant = { name, colours: new Set() }));
    for (const d of scope.declarations) if (parseTokenColor(d.value) !== null) variant.colours.add(d.name);
  }
  const found: string[] = [];
  for (const [key, variant] of variants) {
    if (found.includes(variant.name)) continue;
    for (const [otherKey, other] of variants) {
      if (otherKey === key) continue;
      let shared = 0;
      for (const n of variant.colours) if (other.colours.has(n)) shared++;
      if (shared >= PALETTE_VARIANT_MIN_OVERLAP) {
        found.push(variant.name);
        break;
      }
    }
  }
  return found;
}

/**
 * EVERY selector, in scope order and deduplicated, that writes a restated
 * palette on `body` BENEATH a recognised theme — `.dark body`, `html.dark body`,
 * `[data-theme=dark] > body`, `.theme-dark body` (a configured class) — at the
 * palette-variant bar the unnamed-class and unnamed-attribute refusals use;
 * `[]` when none qualifies.
 *
 * Such a palette is half-read: a descendant's subject is `body`, so its
 * declarations are an `other` scope and never reach the theme's table, while
 * the audit still reports success. The ancestor of `body` can only be `html`,
 * so the first compound necessarily selects the document element and the block
 * unambiguously is "the theme's palette written on body" — which is why this
 * is refused where `.dark #app` / `.dark main` / `.dark .card` (components,
 * which may sit anywhere) are not. Refusing is deliberately NOT reading it: the
 * `html.dark > body { … }` descendant reading stays pinned; this only stops
 * the audit calling an unread palette a pass.
 *
 * A scope qualifies when one selector of its prelude is exactly two compounds
 * joined by a descendant (space) or child (`>`) combinator, the second is the
 * bare element `body` (pseudo-classes ignored, exactly as
 * {@link classThemeSubject} ignores them), the first classifies as a
 * RECOGNISED theme under the same recognition the parser applied (the built-in
 * names plus `options`), and the scope restates at least half of the base
 * palette's names AND at least {@link PALETTE_VARIANT_MIN_OVERLAP} of them.
 * Descendant scopes are never counted INTO the base palette
 * ({@link basePaletteNames} reads `root`-kind scopes only).
 */
export function descendantPaletteThemes(
  scopes: readonly Scope[],
  options?: ParseOptions,
): string[] {
  const recognition: Recognition = {
    classes: options?.themes ?? [],
    attributeTheme: attributeThemePattern(options?.themeAttributes ?? []),
  };
  const found: string[] = [];
  const rootNames = basePaletteNames(scopes);
  for (const scope of scopes) {
    if (scope.kind !== "other") continue;
    for (const selector of splitSelectorList(scope.matchedSelector)) {
      if (!bodyUnderTheme(selector, recognition)) continue;
      if (restatedBaseCount(scope, rootNames) < PALETTE_VARIANT_MIN_OVERLAP) continue;
      const normalised = selector.replace(/\s+/g, " ").trim();
      if (!found.includes(normalised)) found.push(normalised);
    }
  }
  return found;
}

/**
 * EVERY selector, in scope order and deduplicated, that writes a restated
 * palette on the document element under a STATE — the CSS-only dark toggle
 * `:root:has(#dark:checked)`, `:root:focus-within`, `:root:target`,
 * `:root:lang(ar)` — at the palette-variant bar the unnamed-class and
 * unnamed-attribute refusals use; `[]` when none qualifies.
 *
 * Such a block's subject is `:root`, so it classifies as the base scope and its
 * declarations fold last-wins into the base table: a full dark palette written
 * this way overwrites the light one, erasing the base's own collisions or
 * reporting a false one, and is never audited as a palette of its own. Refusing
 * is deliberately NOT reading it (the census pins `:root:has(…)` as `root`): it
 * only stops the audit calling an unread palette a pass.
 *
 * A scope qualifies when its matched selector is a single compound whose
 * subject carries `:root` AND at least one non-negation pseudo-class
 * (`:has()`, `:lang()`, `:dir()`, `:focus-within`, `:target`, `:hover`,
 * `:checked`, …) after the SAME preprocessing {@link classifyOne} applies —
 * negations removed, so `:root:not(.dark)` and `:root:not(.dark):not(.light)`
 * (the documented base spellings) carry no condition — and the scope restates
 * at least half of the base palette's names AND at least
 * {@link PALETTE_VARIANT_MIN_OVERLAP} of them. The base is measured over the
 * UNCONDITIONED `root` scopes only ({@link basePaletteNames} with
 * `excludeStateConditioned`), so a candidate's own names never count towards
 * the palette it is measured against. Blocks inside a colour-scheme media
 * query (their own theme), class/attribute-spelled candidates (refused by
 * their own rules) and sheets with an empty base never qualify.
 */
export function rootStatePaletteSelectors(scopes: readonly Scope[]): string[] {
  const found: string[] = [];
  const baseNames = basePaletteNames(scopes, true);
  if (baseNames.size === 0) return found;
  for (const scope of scopes) {
    if (scope.kind !== "root" || scope.colorScheme !== undefined) continue;
    if (!rootStateConditioned(scope.matchedSelector)) continue;
    if (restatedBaseCount(scope, baseNames) < PALETTE_VARIANT_MIN_OVERLAP) continue;
    const normalised = scope.matchedSelector.replace(/\s+/g, " ").trim();
    if (!found.includes(normalised)) found.push(normalised);
  }
  return found;
}

/**
 * EVERY selector, in scope order and deduplicated, that writes a restated
 * palette on a MULTI-class compound — `html.dark.compact`, `.dark.compact`,
 * `body.theme-dark.compact`, `:root.dark-theme.compact`,
 * `:host(.dark.compact)` — at the palette-variant bar the unnamed-class and
 * unnamed-attribute refusals use; `[]` when none qualifies.
 *
 * The class-theme reader ({@link classThemeSubject}, like {@link classThemeOf})
 * sees ONE class, so a second class on the same compound makes the block
 * unread: a bare/html/body spelling classifies `other` and its declarations
 * reach no theme table, while a `:root`-prefixed one folds last-wins into the
 * base table — the dark palette overwrites the light one, reporting the base's
 * collision under `root` or erasing it. Refusing is deliberately NOT reading:
 * a compound is not a theme name ({@link ParseOptions.themes} takes class
 * names, one per entry), so neither half of the compound can stand for the
 * palette; this only stops the audit calling an unread palette a pass.
 *
 * A scope qualifies when one selector of its prelude is a single compound
 * whose subject — read with the SAME preprocessing
 * {@link classThemeSubject} applies: combinator split, `:host()` /
 * `:host-context()` unwrapping, negation and functional-argument stripping —
 * carries TWO OR MORE classes on a bare, `html`, `body` or `:root` subject
 * (a `:host(<compound>)` argument counting as that subject), and the scope
 * restates at least half of the base palette's names AND at least
 * {@link PALETTE_VARIANT_MIN_OVERLAP} of them. The one-class-plus-attribute
 * compound (`[data-theme=dark].compact`) never qualifies: an attribute token
 * survives the preprocessing, so a recognised attribute there is read by
 * {@link classifyOne} as the theme it names — and every compound carrying an
 * attribute keeps today's reading, whatever the attribute spells (the
 * attribute readers take attribute-only subjects). Descendant combinators are
 * not compounds (`html.dark .compact.x` stays a component); blocks inside a
 * colour-scheme media query keep their reading (the resolver lifts
 * conditioned `root` scopes into the scheme theme's own table); the base is
 * measured with the multi-class compounds left out
 * ({@link multiClassBaseNames}) — a candidate's own names never count
 * towards the palette it is measured against; and sheets with an empty base
 * never qualify.
 */
export function multiClassPaletteSelectors(scopes: readonly Scope[]): string[] {
  const found: string[] = [];
  const baseNames = multiClassBaseNames(scopes);
  if (baseNames.size === 0) return found;
  for (const scope of scopes) {
    // `other` scopes (bare/html/body compounds) reach no theme table; an
    // UNCONDITIONED `root` scope (`:root.dark-theme.compact`) folds last-wins
    // into the base. A `:root` compound under a colour-scheme condition is
    // already read — the resolver builds the scheme theme's table from it —
    // so it keeps that reading, exactly as {@link rootStatePaletteSelectors}
    // leaves conditioned blocks alone.
    if (scope.kind !== "other" && !(scope.kind === "root" && scope.colorScheme === undefined))
      continue;
    if (restatedBaseCount(scope, baseNames) < PALETTE_VARIANT_MIN_OVERLAP) continue;
    // A selector list opens one scope; each member is read on its own.
    for (const member of splitSelectorList(scope.matchedSelector)) {
      if (!multiClassCompoundSubject(member)) continue;
      const normalised = member.replace(/\s+/g, " ").trim();
      if (!found.includes(normalised)) found.push(normalised);
    }
  }
  return found;
}

/**
 * Whether ONE `root`-kind selector is `:root` narrowed by a STATE: a single
 * compound that, once negations and `:is()`/`:where()` groupings are removed
 * (the preprocessing {@link classifyOne} runs), still names `:root` and carries
 * a pseudo-class other than `:root` itself — functional (`:has(…)`, `:lang(…)`)
 * or plain (`:focus-within`, `:target`). Class- and attribute-spelled
 * candidates are not state-conditioned here: their own refusals own them.
 */
function rootStateConditioned(selector: string): boolean {
  const raw = selector.trim();
  const compounds = splitCombinators(raw);
  if (compounds.length !== 1) return false;
  const { rest: grouped } = extractMatchesAny(stripNegations(compounds[0]));
  const blanked = blankStrings(grouped);
  if (!/:root\b/.test(blankStrings(stripFunctionalArgs(grouped)))) return false;
  if (classThemeSubject(raw) !== null || attributeThemeSubject(raw) !== null) return false;
  // Single-colon pseudo-classes only: `::before` is an element, not a state.
  const pseudos = blanked.match(/(?<!:):[\w-]+/g) ?? [];
  return pseudos.some((p) => !/^:root$/i.test(p));
}

/**
 * Whether ONE selector is `<recognised theme> body` or `<recognised theme> >
 * body`: exactly two compounds, no sibling combinator, a bare `body` subject
 * and a theme ancestor that is not itself `body`.
 */
function bodyUnderTheme(selector: string, recognition: Recognition): boolean {
  const raw = selector.trim();
  // `+` / `~` are sibling combinators: `body` has no theme-carrying sibling.
  if (splitTopLevel(raw, (ch) => ch === "+" || ch === "~").length !== 1) return false;
  const compounds = splitCombinators(raw);
  if (compounds.length !== 2) return false;
  const [ancestor, subject] = compounds as [string, string];
  const { rest: grouped } = extractMatchesAny(stripNegations(subject));
  const bare = blankStrings(stripFunctionalArgs(grouped)).replace(/::?[\w-]+/g, "");
  if (!/^body$/i.test(bare)) return false;
  // `body` is never an ancestor of `body`; every other recognised theme
  // carrier on the way down is the document element.
  if (/^body(?![\w-])/i.test(ancestor.trim())) return false;
  return classifyOne(ancestor, recognition, true, null, null).some((f) => f.kind === "theme");
}

/**
 * How many of the base palette's names `scope` restates, or 0 when that is
 * fewer than half of them: the one definition of the palette-variant bar ("a
 * scope restates at least half of the base palette"). It returns the count, not
 * a boolean, because callers apply their own absolute floor on top of it.
 */
function restatedBaseCount(scope: Scope, baseNames: ReadonlySet<string>): number {
  const overlap = new Set(scope.declarations.map((d) => d.name).filter((n) => baseNames.has(n)));
  return overlap.size * 2 < baseNames.size ? 0 : overlap.size;
}

/**
 * The names the BASE palette declares: the `root`-kind scopes that are not
 * themselves a class- or attribute-spelled candidate, so `:root.theme-dark`
 * and `:root[data-md-color-scheme=slate]` are never measured against
 * themselves (nor inflate the palette the other kind is measured against).
 * With `excludeStateConditioned`, `:root` blocks narrowed by a state
 * pseudo-class (`:root:has(#dark:checked)`) are left out too — the measure
 * {@link rootStatePaletteSelectors} takes, so a candidate's own names never
 * count towards the base.
 */
function basePaletteNames(scopes: readonly Scope[], excludeStateConditioned = false): Set<string> {
  const names = new Set<string>();
  for (const scope of scopes) {
    if (scope.kind !== "root") continue;
    if (excludeStateConditioned && rootStateConditioned(scope.matchedSelector)) continue;
    if (classThemeSubject(scope.matchedSelector) !== null) continue;
    if (attributeThemeSubject(scope.matchedSelector) !== null) continue;
    if (operatorAttributeSubject(scope.matchedSelector) !== null) continue;
    for (const d of scope.declarations) names.add(d.name);
  }
  return names;
}

/** Fewest base-palette names a bare class must re-declare to read as a palette variant. */
const PALETTE_VARIANT_MIN_OVERLAP = 3;

/**
 * The names the BASE palette declares, with every MULTI-class compound scope
 * (`:root.dark.compact`) left out — the measure
 * {@link multiClassPaletteSelectors} takes, so a candidate's own names never
 * count towards the palette it is measured against, the same property
 * `excludeStateConditioned` gives {@link rootStatePaletteSelectors}. The
 * default {@link basePaletteNames} cannot skip the compound the way it skips a
 * class- or attribute-spelled candidate: {@link classThemeSubject} reads one
 * class, so a `:root`-prefixed compound classifies `root` with no candidate
 * name to skip it by, and its declarations would join the base — letting a
 * block restating none of the real base clear the variant bar against its own
 * names. The DEFAULT measure keeps the compound in, so coverage output never
 * moves; only this refusal's bar is measured on the compound-free base.
 */
function multiClassBaseNames(scopes: readonly Scope[]): Set<string> {
  const compounds = scopes.filter(
    (scope) => !splitSelectorList(scope.matchedSelector).some(multiClassCompoundSubject),
  );
  return basePaletteNames(compounds);
}

/**
 * The attribute NAME of the first scope in `scopes` that names an attribute
 * theme the recognised set does not spell, or `null` — the attribute twin of
 * {@link unrecognisedClassTheme}.
 */
export function unrecognisedAttributeTheme(scopes: readonly Scope[]): string | null {
  return unrecognisedAttributeThemes(scopes)[0] ?? null;
}

/**
 * EVERY attribute name {@link unrecognisedAttributeTheme} would name, in scope
 * order, deduplicated; `[]` when none qualifies. The loader's refusal for the
 * palette written under an attribute nothing spells (`[data-md-color-scheme=
 * slate]`, `[data-mantine-color-scheme=dark]`, `:root[data-color-mode=dark]`)
 * and no configuration names ({@link ParseOptions.themeAttributes}).
 *
 * A scope "names an attribute theme" when its subject is one `[attr=value]`
 * on a bare, `html`, `body` or `:root` subject, read with the same
 * preprocessing {@link classifyOne} applies. The bar is the class bar, for the
 * same reason (`[data-size=lg] { --pad: … }` is a component, not a palette):
 *
 *   - a `root`-kind scope (`:root[attr=v]`) that re-declares at least half of
 *     the base palette's names — its values would overwrite the base;
 *   - an `other`-kind scope (`[attr=v]`, `html[attr=v]`) that re-declares at
 *     least half of them AND at least {@link PALETTE_VARIANT_MIN_OVERLAP}.
 *
 * Attributes the parser recognises (the built-ins and the configured names)
 * classify as `theme` scopes and are never candidates. The bar errs toward
 * silence: a smaller variant audits as it always has.
 */
export function unrecognisedAttributeThemes(scopes: readonly Scope[]): string[] {
  const names: string[] = [];
  for (const subject of unrecognisedPaletteThemes(scopes, attributeThemeSubject))
    for (const name of subject.split(COMPOUND_NAME_SEPARATOR)) if (!names.includes(name)) names.push(name);
  return names;
}

/**
 * One palette written under an attribute OPERATOR other than `=`
 * ({@link operatorAttributePalettes}): the selector as written (whitespace
 * normalised) and each attribute with the operator it was spelled with.
 */
export interface OperatorAttributePalette {
  readonly selector: string;
  readonly attributes: readonly { readonly name: string; readonly operator: string }[];
  /** The imported file the block was written in ({@link Scope.origin}); absent for the entry file. */
  readonly origin?: string;
}

/**
 * EVERY block, in scope order and deduplicated by selector and file, that writes a
 * restated palette under an attribute selector spelled with an operator other
 * than `=` — `[data-theme^="dark"]`, `:root[data-theme*=dark]`,
 * `[data-mode~="dark"]`, `:host([data-theme^=dark])`, `|=`, `$=` — at the
 * palette-variant bar the unnamed-class and unnamed-attribute refusals use;
 * `[]` when none qualifies.
 *
 * Those operators select a SET of values, not one theme, so they are
 * deliberately not read as themes (kind `other`, theme `null`; a `:root`-
 * prefixed one folds into the base last-wins). Refusing is deliberately NOT
 * reading: it only stops the audit calling a palette it never read a pass.
 *
 * A scope qualifies when its subject is a single compound of bare, `html`,
 * `body` or `:root` carrying only `[attr<op>value]` attributes (the `i`/`s`
 * case flag allowed), at least one with a non-`=` operator — a `:host(<compound>)`
 * or `:host-context(<compound>)` subject being read through its argument, exactly
 * as {@link classifyOne} reads it — and it restates
 * the base palette at the same bar {@link unrecognisedAttributeThemes} uses:
 * at least half of its names, plus {@link PALETTE_VARIANT_MIN_OVERLAP} of them
 * unless the scope is `root`-kind. A sheet with an empty base never qualifies.
 */
export function operatorAttributePalettes(scopes: readonly Scope[]): OperatorAttributePalette[] {
  const found: OperatorAttributePalette[] = [];
  const baseNames = basePaletteNames(scopes);
  if (baseNames.size === 0) return found;
  for (const scope of scopes) {
    if (scope.kind !== "root" && scope.kind !== "other") continue;
    const restated = restatedBaseCount(scope, baseNames);
    if (restated === 0) continue;
    if (scope.kind !== "root" && restated < PALETTE_VARIANT_MIN_OVERLAP) continue;
    // A selector list opens one scope; each member is read on its own.
    for (const member of splitSelectorList(scope.matchedSelector)) {
      const attributes = operatorAttributeSubject(member);
      if (attributes === null) continue;
      const selector = member.replace(/\s+/g, " ").trim();
      if (!found.some((f) => f.selector === selector && f.origin === scope.origin))
        found.push({ selector, attributes, ...(scope.origin !== undefined ? { origin: scope.origin } : {}) });
    }
  }
  return found;
}

/**
 * EVERY selector, in scope order and deduplicated, that writes a restated
 * palette on a compound carrying BOTH a class AND an attribute the parser does
 * not read as a theme — `[data-skin="night"].compact`,
 * `.compact[data-theme^="dark"]`, `html[data-skin=night].compact`,
 * `:root[data-skin=night].compact`, `:host([data-skin=night].compact)` — at
 * the palette-variant bar the unnamed-class and unnamed-attribute refusals
 * use; `[]` when none qualifies.
 *
 * Each existing reader sees half of such a compound: the class reader
 * ({@link classThemeSubject}) finds one class and no attribute, the attribute
 * readers ({@link attributeThemeSubject}, {@link operatorAttributeSubject})
 * find a leftover class in the remainder, and {@link multiClassPaletteSelectors}
 * requires two classes — so the block is dropped from every theme table
 * (bare / `html` / `body`) or folded last-wins into the base (`:root[...]`),
 * and the sheet passes. Refusing is deliberately NOT reading: a compound is
 * not a theme name, so neither half stands for the palette. The cure that
 * already works is naming the attribute
 * ({@link ParseOptions.themeAttributes}), after which the compound classifies
 * as a theme scope and never reaches this reader.
 *
 * A selector qualifies when it is a single compound, read with the SAME
 * preprocessing the sibling readers apply ({@link readSubjectCompound}), on a
 * bare, `html`, `body` or `:root` subject that carries at least one class and
 * at least one `[name<op>value]` attribute, none of which is a name the parser
 * recognises (`data-theme` / `data-bs-theme` spelled with `=`; a configured
 * name makes the compound a theme scope, which this reader never sees), and the
 * scope restates the base palette at the bar the siblings use: at least half
 * of its names, plus {@link PALETTE_VARIANT_MIN_OVERLAP} of them unless the
 * scope is `root`-kind. Descendant combinators are not compounds
 * (`[data-skin=night] .compact` stays a component); blocks inside a
 * colour-scheme media query keep their reading; the base is measured with
 * the candidate compounds left out ({@link classAttributeBaseNames}); and
 * sheets with an empty base never qualify.
 */
export function classAttributeCompoundPaletteSelectors(scopes: readonly Scope[]): string[] {
  const found: string[] = [];
  const baseNames = classAttributeBaseNames(scopes);
  if (baseNames.size === 0) return found;
  for (const scope of scopes) {
    if (scope.kind !== "other" && !(scope.kind === "root" && scope.colorScheme === undefined))
      continue;
    const restated = restatedBaseCount(scope, baseNames);
    if (restated === 0) continue;
    if (scope.kind !== "root" && restated < PALETTE_VARIANT_MIN_OVERLAP) continue;
    // A selector list opens one scope; each member is read on its own.
    for (const member of splitSelectorList(scope.matchedSelector)) {
      if (!classAttributeCompoundSubject(member)) continue;
      const normalised = member.replace(/\s+/g, " ").trim();
      if (!found.includes(normalised)) found.push(normalised);
    }
  }
  return found;
}

/**
 * The names the BASE palette declares, with every multi-class and every
 * class-plus-attribute compound scope left out: the measure
 * {@link classAttributeCompoundPaletteSelectors} takes, so a candidate's own
 * names never count towards the palette it is measured against (a `:root`-
 * prefixed compound classifies `root` and would otherwise join the base).
 */
function classAttributeBaseNames(scopes: readonly Scope[]): Set<string> {
  const compounds = scopes.filter(
    (scope) =>
      !splitSelectorList(scope.matchedSelector).some(
        (member) => multiClassCompoundSubject(member) || classAttributeCompoundSubject(member),
      ),
  );
  return basePaletteNames(compounds);
}

/**
 * Whether a selector's subject compound carries at least one class AND at
 * least one `[name<op>value]` attribute, none of them a recognised theme
 * attribute, on a bare, `html`, `body` or `:root` subject — the compound the
 * class and attribute readers each see half of. Run with the SAME
 * preprocessing ({@link readSubjectCompound}), string blanking and
 * pseudo-class removal the siblings apply; an attribute without an
 * `<op>value` part (`[data-skin]`) is not read, as in
 * {@link attributeThemeSubject}.
 */
function classAttributeCompoundSubject(selector: string): boolean {
  const subjectRest = readSubjectCompound(selector);
  if (subjectRest === null) return false;
  const rest = blankStrings(subjectRest);
  const attributes = rest.match(/\[[^\]]*\]/g) ?? [];
  if (attributes.length === 0) return false;
  for (const attribute of attributes) {
    const m = attribute.match(attributeTokenRegex("name-operator", true));
    if (!m) return false;
    // `data-theme=` / `data-bs-theme=` keep the theme reading they have.
    if (m[2] === "=" && /^data-(?:bs-)?theme$/.test(m[1] as string)) return false;
  }
  const remainder = attributes.reduce((acc, a) => acc.replace(a, ""), rest).replace(/::?[\w-]+/g, "");
  return /^(?:[hH][tT][mM][lL]|[bB][oO][dD][yY])?(?:\.[\w-]+)+$/.test(remainder);
}

/**
 * The attributes of a selector whose subject is one or more `[name<op>value]`
 * on a bare, `html`, `body` or `:root` subject — at least one with an operator
 * other than `=` — or `null`: the operator twin of {@link attributeThemeSubject},
 * run with the same preprocessing ({@link readSubjectCompound}). Pure-`=`
 * subjects are that function's.
 */
function operatorAttributeSubject(
  selector: string,
): { readonly name: string; readonly operator: string }[] | null {
  const subjectRest = readSubjectCompound(selector);
  if (subjectRest === null) return null;
  const rest = blankStrings(subjectRest);
  const attributes = rest.match(/\[[^\]]*\]/g) ?? [];
  if (attributes.length === 0) return null;
  const parsed: { name: string; operator: string }[] = [];
  for (const attribute of attributes) {
    const m = attribute.match(attributeTokenRegex("name-operator", true));
    if (!m) return null;
    parsed.push({ name: m[1] as string, operator: m[2] as string });
  }
  if (!parsed.some((a) => a.operator !== "=")) return null;
  const remainder = attributes.reduce((acc, a) => acc.replace(a, ""), rest).replace(/::?[\w-]+/g, "");
  return /^(?:[hH][tT][mM][lL]|[bB][oO][dD][yY])?$/.test(remainder) ? parsed : null;
}

/**
 * The attribute name a selector's subject names as an ATTRIBUTE THEME
 * candidate, or `null`: one or more `[name=value]` on a bare, `html`, `body`
 * or `:root` subject (pseudo-classes ignored), after the SAME preprocessing
 * {@link classThemeSubject} runs. With several attributes the result is their
 * names joined by {@link COMPOUND_NAME_SEPARATOR}. The name check is the
 * caller's: recognised names never reach it as `root`/`other` scopes, since
 * they classify as themes (a compound naming a built-in one is refused here
 * too, so it keeps that reading even if it ever did).
 */
function attributeThemeSubject(selector: string): string | null {
  const subjectRest = readSubjectCompound(selector);
  if (subjectRest === null) return null;
  const rest = blankStrings(subjectRest);
  const attributes = rest.match(/\[[^\]]*\]/g) ?? [];
  if (attributes.length === 0) return null;
  const names: string[] = [];
  for (const attribute of attributes) {
    const m = attribute.match(attributeTokenRegex("name", true));
    if (!m) return null;
    if (!names.includes(m[1] as string)) names.push(m[1] as string);
  }
  // A palette written under SEVERAL attributes (Primer's `[data-color-mode=dark]
  // [data-dark-theme=dark]`) is a candidate only when none of them is a name the
  // parser recognises: a compound naming `data-theme`/`data-bs-theme` keeps the
  // theme reading it has always had.
  if (attributes.length > 1 && names.some((n) => n === "data-theme" || n === "data-bs-theme")) return null;
  const remainder = attributes.reduce((acc, a) => acc.replace(a, ""), rest).replace(/::?[\w-]+/g, "");
  return /^(?:[hH][tT][mM][lL]|[bB][oO][dD][yY])?$/.test(remainder) ? names.join(COMPOUND_NAME_SEPARATOR) : null;
}

/**
 * Joins the attribute names of a compound candidate (`data-color-mode` +
 * `data-dark-theme`) into the one subject string the shared qualifying loop
 * keys on; {@link unrecognisedAttributeThemes} splits it back into names.
 */
const COMPOUND_NAME_SEPARATOR = "\0";

/**
 * The single class a selector's subject names as a CLASS THEME candidate, or
 * `null` when the subject is not that shape. Runs the SAME preprocessing
 * {@link classifyOne} runs ({@link readSubjectCompound}) — combinator split,
 * negation and functional-argument stripping, string blanking — then reads
 * the one-class-on-bare/html/body/:root shape {@link classThemeOf} reads,
 * WITHOUT the name check: the built-in pair and any configured name are both
 * recognised themes, and this function's caller judges the name.
 */
function classThemeSubject(selector: string): string | null {
  const subjectRest = readSubjectCompound(selector);
  if (subjectRest === null) return null;
  const bare = blankStrings(subjectRest).replace(/::?[\w-]+/g, "");
  const m = bare.match(/^(?:[hH][tT][mM][lL]|[bB][oO][dD][yY])?\.([\w-]+)$/);
  return m ? (m[1] as string) : null;
}

/**
 * Whether a selector's subject compound carries TWO OR MORE classes on a
 * bare, `html`, `body` or `:root` subject — the multi-class twin of
 * {@link classThemeSubject}'s one-class read, run with the SAME preprocessing
 * ({@link readSubjectCompound}): combinator split, negation and functional-
 * argument stripping, string blanking, pseudo-classes and pseudo-elements
 * removed. `:root` strips away with the pseudo-classes, exactly as it does
 * for the one-class reader, so `:root.a.b` and `.a.b` read alike. An
 * attribute token survives the preprocessing, so a compound carrying one
 * (`[data-theme=dark].compact.foo`) is never this subject — a compound
 * carrying an attribute keeps today's reading, whatever the attribute spells.
 */
function multiClassCompoundSubject(selector: string): boolean {
  const subjectRest = readSubjectCompound(selector);
  if (subjectRest === null) return false;
  const bare = blankStrings(subjectRest).replace(/::?[\w-]+/g, "");
  return /^(?:[hH][tT][mM][lL]|[bB][oO][dD][yY])?(?:\.[\w-]+){2,}$/.test(bare);
}

/**
 * Classify ONE selector (never a list — see {@link classifySelectors}) into the
 * scopes it opens. Usually none or one; `:is(:root, [data-theme="dark"])` opens two.
 *
 * Classification is on the selector's SUBJECT, not on "does this string contain
 * a recognised token anywhere". A selector with a combinator has a subject that
 * is something else — `[data-theme="winter"] .code-block` is a component inside
 * the winter theme — so it is `other`, and its declarations stay out of winter's
 * table. A functional pseudo-class's ARGUMENT is likewise not the subject:
 * `html:has([data-theme="winter"])` is an element that CONTAINS the winter root,
 * not the winter root, so it is `other` too. Within the subject compound itself
 * the token may sit anywhere, which is what makes `html:root`,
 * `:root:not([data-theme])` and `:root:hover` classify `root`.
 *
 * The bare document element classifies `root` too, under a STRICTER test than
 * the `:root` one: the compound must BE `html` — case-folded, with the
 * `:is()`/`:where()` arguments already pulled out and NOTHING left around them —
 * where the `:root` test is a substring test. The strictness is what keeps the
 * narrowed spellings in their current `other` reading and the base rank honest:
 * `html .card` (a combinator), `html:not(.dark)` (a negation — read on the
 * compound BEFORE negations are stripped, or the stripped remainder would be
 * indistinguishable from the bare element), `html:hover`, `html::before` and
 * `html:has(…)` all keep their `other` reading; only `:root`-carrying cousins
 * of the same shapes classify `root` today. It also bounds the cascade key: the
 * only bare-element shapes that enter the base are `html` (0,0,1),
 * `:is(html)` (its argument's specificity — also 0,0,1) and `:where(html)`
 * (zero specificity), which is exactly the three-value key
 * {@link Scope.baseRank} carries — no general specificity calculator needed.
 *
 * The shadow-DOM host classifies like the document element: a bare `:host` (the
 * whole prelude, case-folded) is the base scope at {@link BASE_RANK_HOST}, and
 * `:host(<compound>)` is read THROUGH its argument — the argument of `:host()` is
 * the host element's own compound, so `:host(.dark)` and `:host([data-theme=dark])`
 * are theme scopes exactly as `.dark` / `[data-theme=dark]` are. `:host-context(<compound>)`
 * is read through its argument the same way, as exactly the theme `:host(<compound>)`
 * names (ancestor-or-self is not modelled). `::slotted()`, `:host .child` and
 * `:host(.a) .b` stay `other`.
 *
 * `solo` says whether this selector is the WHOLE prelude (one selector in the
 * list). The bare-element test requires it: `html, body { … }` declares on the
 * union, and body's half scopes a subtree, so the block is not the base — the
 * same reasoning that keeps a bare `body` out. A grouping's ARGUMENT inherits
 * the same gate (`:where(html)` classifies base, `:where(html, body)` does not)
 * and the chain's rank, when the grouping was the whole compound and named one
 * selector — `:where(html)` classifies base at rank 0; `:where(html):hover`
 * does not classify base at all. The rank follows the cascade's own recursive
 * rule for grouped selectors: a `:where` ANYWHERE in the wrapping chain zeroes
 * it (`:where(:is(html))` and `:is(:where(html))` both rank 0), an all-`:is`
 * chain resolves to its argument (`:is(html)` ranks 1, the bare element's own
 * specificity).
 */

/** Reached through a zero-specificity grouping: `:where(html)`. */
const BASE_RANK_WHERE = 0;
/** The bare document element `html`, and `:is(html)` — specificity (0,0,1). */
const BASE_RANK_ELEMENT = 1;
/**
 * The shadow-DOM host, bare `:host` (also `:is(:host)`) — the Lit / Shoelace /
 * Stencil / Material-Web base-scope spelling. A DOCUMENTED JUDGEMENT, not a
 * value the spec derives: `:host` is a pseudo-class (0,1,0), so by specificity
 * alone it would tie `:root`, but a `:host` rule is an outer-tree-losing rule —
 * styles written in the embedding document beat `:host` rules in the shadow
 * tree's own stylesheet whatever their specificity — so a `:root` block must
 * out-rank it. It shares the bare element's rank (1) rather than minting a
 * fourth value: weaker than every `:root` spelling, stronger than the
 * zero-specificity `:where(…)` forms, and tied with `html`, where document order
 * decides. `:where(:host)` ranks {@link BASE_RANK_WHERE} like `:where(html)`.
 */
const BASE_RANK_HOST = 1;
/**
 * Any spelling carrying the `:root` token — specificity (0,1,0) and up. ONE
 * value for the whole family on purpose: two `:root` blocks fold by document
 * order, the reading the resolver has always had between them, and one value
 * keeps that reading byte for byte.
 */
const BASE_RANK_ROOT = 2;
/**
 * A plain Tailwind v4 `@theme` block. Checked against the Tailwind v4 docs and
 * source (theme.mdx "Default theme variables": `@import "./theme.css"
 * layer(theme)`; `compile()` in `packages/tailwindcss/src/index.ts` replaces the
 * first `@theme` rule with `:root, :host { … }` carrying every merged `@theme`
 * block, with later blocks overriding earlier ones): the variables land in
 * `@layer theme`, which unlayered author CSS always beats. So the block ranks
 * BELOW the weakest unlayered base spelling, `:where(html)`.
 */
const BASE_RANK_THEME = -1;

/**
 * Whether an `@theme` prelude is the alias namespace (`inline`, which includes
 * `inline reference`) or a palette declaration (plain, `static`, `default`,
 * `reference`, `prefix(…)`). Tailwind reads the params as space-separated
 * options (`parseThemeOptions`); `inline` anywhere among them makes every
 * entry a `var()` pointer at a palette declared elsewhere, so it is the one
 * option that changes what the block IS.
 */
function themeAtRuleKind(raw: string): "theme-inline" | "palette" | null {
  const m = raw.match(/^@theme(?=\s|$)(.*)$/is);
  if (m === null) return null;
  // `prefix(…)` is an option with an argument; blank it so a prefix literally
  // named `inline` is not read as the option.
  const options = (m[1] as string).replace(/prefix\([^)]*\)/gi, " ").trim().split(/\s+/);
  return options.some((o) => o.toLowerCase() === "inline") ? "theme-inline" : "palette";
}

/**
 * The theme a daisyUI theme-controller selector names, or `null` when the
 * selector is not that one spelling.
 *
 * daisyUI 4 and 5 write a theme that is selected by a radio/checkbox as
 * `:root:has(input.theme-controller[value=dark]:checked)` — in v5 as a list
 * sibling of `[data-theme=dark]`, in v4 as a twin block. The `:checked`
 * controller's `value` IS the theme name, the same fact `[data-theme=dark]`
 * states, so it is read as that theme. The reading is deliberately narrow: a
 * `:root:has(…)` whose single compound argument is one element (any tag name
 * or none) carrying the class `theme-controller` and ONE `[value=X]`
 * attribute, followed by `:checked`. Every other `:root` state spelling
 * (`:root:has(#dark:checked)`, `:root:has(.toggle[value=dark]:checked)`, a
 * controller with no `[value]`, …) is not this and keeps the `:root`-state
 * refusal. The value is returned as written, exactly as `[data-theme=…]`
 * returns it.
 */
function themeControllerTheme(compound: string): string | null {
  const text = compound.trim();
  if (!/^:root:has\s*\(/i.test(text)) return null;
  const paren = text.indexOf("(");
  if (closingParen(text, paren) !== text.length - 1) return null;
  const inner = text.slice(paren + 1, -1).trim();
  const checked = inner.match(/^(.*?)\s*:checked$/i);
  if (!checked) return null;
  const subject = checked[1] as string;
  const attribute = attributeTokenRegex("value", false, ["value"]);
  const m = subject.match(attribute);
  if (!m) return null;
  const remainder = subject.replace(m[0], "\u0000");
  const tag = "(?:[A-Za-z][\\w-]*)?";
  const shape = new RegExp(
    `^${tag}(?:\\.theme-controller\\u0000|\\u0000\\.theme-controller)$`,
  );
  if (!shape.test(remainder)) return null;
  const name = (m[1] as string).trim();
  return name === "" ? null : name;
}

function classifyOne(
  selector: string,
  recognition: Recognition,
  solo: boolean,
  inheritedRank: number | null,
  scheme: "dark" | "light" | null,
): { kind: Exclude<ScopeKind, "other">; theme: string | null; matched: string; baseRank?: number }[] {
  const raw = selector.trim();
  const themeAt = themeAtRuleKind(raw);
  if (themeAt === "theme-inline") return [{ kind: "theme-inline", theme: null, matched: raw }];
  if (themeAt === "palette")
    return [{ kind: "root", theme: null, matched: raw, baseRank: BASE_RANK_THEME }];

  const compounds = splitCombinators(raw);
  // A combinator means the subject is not the scope but something within it.
  if (compounds.length !== 1) return [];

  // daisyUI's theme-controller spelling is the theme its `value` names.
  const controllerTheme = themeControllerTheme(compounds[0]);
  if (controllerTheme !== null) return [{ kind: "theme", theme: controllerTheme, matched: raw }];

  // The bare-element test reads the compound BEFORE negations are stripped (so
  // `html:not(.dark)` cannot masquerade as `html`) and with string contents
  // blanked. `leftover` is what remains of the compound once its top-level
  // `:is()`/`:where()` groups are pulled out: empty for a pure grouping
  // (`:where(html)`), which is what lets a grouping argument carry the base
  // recognition below.
  const blanked = blankStrings(compounds[0]);

  // `:host(<compound>)` — the ONE functional pseudo whose argument is the
  // subject: the argument of `:host()` is the host element's own compound, so
  // `:host(.dark)` is `.dark` on the host and reads through the class-theme
  // path, `:host([data-theme=dark])` through the attribute-theme path.
  // Everything else about the compound (`:host(.a):hover`, `:host(.a) .b` —
  // already split off above) keeps the current `other` reading. Only THEMES
  // come back from the argument: `:host(html)` / `:host(:root)` name no base.
  const hostCall = blanked.trim().match(/^:host\s*\(/i);
  if (hostCall) {
    const text = compounds[0].trim();
    const open = text.indexOf("(");
    if (closingParen(text, open) !== text.length - 1) return [];
    return classifyOne(text.slice(open + 1, -1), recognition, false, null, scheme)
      .filter((f) => f.kind === "theme")
      .map((f) => ({ ...f, matched: raw }));
  }

  // `:host-context(<compound>)` — the same reading as its `:host(<compound>)`
  // sibling: the argument names the theme the host sits under, read as exactly
  // the theme `:host(<compound>)` would name (ancestor-or-self is not modelled).
  // Only THEMES come back; `:host-context(html)` / `(:root)` / `(.card)` name
  // none and stay `other`.
  const hostContextArg = hostContextArgument(compounds[0]);
  if (hostContextArg !== null) {
    return classifyOne(hostContextArg, recognition, false, null, scheme)
      .filter((f) => f.kind === "theme")
      .map((f) => ({ ...f, matched: raw }));
  }

  const { rest: leftover } = extractMatchesAny(blanked);

  const subject = stripNegations(compounds[0]);
  const { rest: grouped, args } = extractMatchesAny(subject);
  // Whatever functional pseudo-classes remain describe a relationship or a
  // position; their arguments name some other element, never the subject.
  const rest = stripFunctionalArgs(grouped);

  // The argument classification has the whole-prelude standing (`solo`) only
  // when the grouping was the whole compound and named ONE selector —
  // `:where(html)` passes; `:where(html, body)`, `:where(html):hover` and
  // `html:is(.dark)` do not.
  const pureGrouping = args.length === 1 && leftover.trim() === "";

  // The cascade rank the wrapping chain contributes, under the cascade's own
  // recursive rule for grouped selectors: a `:where` anywhere in the chain
  // zeroes it (specificity 0), an all-`:is` chain stays UNDECIDED (`null`)
  // until an inner `:where` zeroes it or the bare element resolves it to its
  // own rank. `inheritedRank` carries the chain's verdict from the enclosing
  // call, so an inherited 0 is final. The first top-level grouping is the one
  // that decides here — under `pureGrouping` there is exactly one top-level
  // grouping, at position 0, so a nested occurrence can never precede it.
  const whereAt = blanked.search(/:\s*where\s*\(/i);
  const isAt = blanked.search(/:\s*(?:is|matches|-webkit-any|-moz-any)\s*\(/i);
  const groupRank =
    inheritedRank ??
    (pureGrouping && whereAt !== -1 && (isAt === -1 || whereAt < isAt) ? BASE_RANK_WHERE : null);

  // The base recognition itself: the whole prelude must be this one selector
  // (`solo`), and through a grouping the argument keeps that standing only
  // under `pureGrouping` — the recursion's `solo` below.
  const bareHtml = solo && /^html$/i.test(leftover.trim());
  // `:host` is the shadow tree's base, under the same whole-prelude standing.
  const bareHost = solo && /^:host$/i.test(leftover.trim());
  // Inside a `prefers-color-scheme` block the media query is itself the dark
  // witness, so the document element carrying only NEGATIONS — `html:not(.light)`,
  // the OS-dark spelling of the `:root:not(.light)` twin — is that palette's
  // scope. Outside the condition the same shape stays `other` (the negation
  // narrows the unconditional base to an unknown subset). Read on the compound
  // with only its `:not()` groups removed: `html:is(.dark)`, `html:hover`,
  // `html::before` and `html:has(…)` leave something behind and stay `other`.
  const negatedHtml = !bareHtml && solo && scheme !== null && /^html$/i.test(stripNegations(blanked).trim());
  // Same gates, body subject: a solo `body:not(<negations>)` — `body:not(.light)`,
  // the OS-dark spelling apps that toggle `document.body` write — is that
  // palette's scope too, as a THEME scope named by the block's scheme exactly
  // like the `body.dark` affirmative spelling ({@link classThemeOf} accepts body
  // as a theme carrier), never the base — body is deliberately not base, so
  // this arm files kind `theme` where the html twin files `root`, and there is
  // no `bareBody` guard to clear: body never carried a base read. The negation
  // is REQUIRED here, unlike on the html arm: html carries its bare spelling
  // (`bareHtml`) into the same conditioned read, while body's unconditional
  // shape is the component-override shape and must stay `other` even inside the
  // block. Read on the compound with only its `:not()` groups removed:
  // `body:not(.light):hover`, `body::before` and `body:has(…)` leave something
  // behind on that compound and stay `other` — the same narrowing the html arm
  // reads past.
  const negatedBody =
    solo && scheme !== null && /:not\s*\(/i.test(blanked) && /^body$/i.test(stripNegations(blanked).trim());

  const found: { kind: Exclude<ScopeKind, "other">; theme: string | null; matched: string; baseRank?: number }[] = [];
  const themeMatch = rest.match(recognition.attributeTheme);
  const classTheme = classThemeOf(blankStrings(rest), recognition.classes);
  const argFound = args.flatMap((arg) =>
    classifyOne(arg, recognition, solo && pureGrouping, groupRank, scheme).map((f) => ({
      ...f,
      matched: arg,
    })),
  );
  // A theme witness (class, attribute or negation) sitting on the same compound
  // as a NON-pure grouping narrows the compound to that theme: the grouping
  // either carries the witness (`:root:is(.dark)`, `:root:where([data-theme=…])`)
  // or is the zero-specificity wrapper around the carrier element
  // (`:where(:root)[data-theme=dark]`, `:is(:root, html)[data-theme=dark]`),
  // exactly as `:root.dark` / `:root[data-theme=dark]` read. Neither spelling
  // is ALSO the base. A pure grouping (`:is(:root, [data-theme=dark])`) is a
  // selector list in disguise and keeps both reads; a grouping with no theme
  // witness anywhere (`:root:is(.sidebar-open)`) keeps today's reading too.
  const argsOpenTheme = !pureGrouping && argFound.some((f) => f.kind === "theme");
  const ownWitness = themeMatch !== null || classTheme !== null;
  if (themeMatch) found.push({ kind: "theme", theme: themeMatch[1].trim(), matched: raw });
  // BEFORE the `:root` test: `:root.dark` is the dark scope, not the base.
  else if (classTheme) found.push({ kind: "theme", theme: classTheme, matched: raw });
  // And before it too: `body:not(.light)` under the scheme block is the scheme's
  // theme scope, not the base (`negatedBody` implies `scheme` is a name).
  else if (negatedBody) found.push({ kind: "theme", theme: scheme as string, matched: raw });
  else if ((/:root\b/.test(blankStrings(rest)) && !argsOpenTheme) || bareHtml || bareHost || negatedHtml)
    found.push({
      kind: "root",
      theme: null,
      matched: raw,
      baseRank:
        inheritedRank ??
        (bareHtml ? BASE_RANK_ELEMENT : bareHost ? BASE_RANK_HOST : BASE_RANK_ROOT),
    });

  for (const f of argFound) {
    // The grouping's `:root` argument only names the carrier of the witness
    // written beside it, so it files no base scope.
    if (!pureGrouping && ownWitness && f.kind === "root") continue;
    found.push(f);
  }
  return found;
}

/**
 * Classify a block's PRELUDE into the scopes it opens.
 *
 * A selector list is *n* selectors and a `Scope` carries one kind, so a prelude
 * that names more than one recognised shape opens more than one scope over the
 * same declarations. `:root, [data-theme="dark"] { … }` — the single most
 * common way to write "dark is the default theme" — genuinely IS both the base
 * scope and the dark theme's scope, and reporting only one of them would drop
 * the other half's tokens while throwing nothing.
 *
 * Only when NO selector in the list names a recognised shape does the block
 * collapse to a single `other` scope, so an ordinary rule stays one scope.
 *
 * Each member is classified with `solo` set only when the list has exactly one
 * member: the bare-`html` base recognition is a whole-prelude test, so
 * `html, body { … }` — and `:where(html), body { … }` — never yields a base
 * scope, while a lone `html { … }` does. `baseRank` travels with a `root`
 * classification ({@link Scope.baseRank}) and is undefined for every other
 * kind.
 */
function classifySelectors(
  prelude: string,
  recognition: Recognition,
  scheme: PaletteCondition | null = null,
): { kind: ScopeKind; theme: string | null; matchedSelector: string; baseRank?: number }[] {
  const selectors = splitSelectorList(prelude);
  const solo = selectors.length === 1;
  // The negation arms (`html:not(.light)`, `body:not(.light)`) read the media
  // query as a DARK witness, which only a colour-scheme condition is; a
  // contrast condition says nothing about which scheme the negation excludes,
  // so under it those shapes keep today's reading.
  const colourScheme = scheme === "dark" || scheme === "light" ? scheme : null;
  const matched: { kind: ScopeKind; theme: string | null; matchedSelector: string; baseRank?: number }[] = [];
  const seen = new Map<string, number>();
  // Keys whose entry was filed by a daisyUI theme-controller member: a list
  // sibling that writes the same theme as a plain attribute/class selector
  // takes over the entry, so the report names that spelling (the one the
  // sheet would carry without the controller twin) rather than the twin.
  const fromController = new Set<string>();
  for (const selector of selectors) {
    const controller = themeControllerTheme(selector) !== null;
    for (const { kind, theme, matched: matchedSelector, baseRank } of classifyOne(selector, recognition, solo, null, colourScheme)) {
      const key = `${kind}\u0000${theme ?? ""}`;
      const at = seen.get(key);
      if (at !== undefined) {
        if (!controller && fromController.delete(key)) matched[at] = { kind, theme, matchedSelector, baseRank };
        continue;
      }
      seen.set(key, matched.length);
      if (controller) fromController.add(key);
      matched.push({ kind, theme, matchedSelector, baseRank });
    }
  }
  if (matched.length > 0) return matched;
  return [{ kind: "other", theme: null, matchedSelector: prelude }];
}

/**
 * Blank every NESTED `{ … }` region of a block body, preserving byte positions
 * and newlines, and writing `;` in place of each nested block's closing brace.
 *
 * Since CSS Nesting a block body is declarations AND nested rules, and a nested
 * rule's declarations belong to a DIFFERENT subject. Left in place they do two
 * kinds of damage, both silent: a `;` written inside the nested block ends one
 * of THIS block's declarations, so the nested value is filed under the enclosing
 * scope; and the nested rule's leftover prelude then absorbs the declaration
 * that follows its closing brace, dropping it outright. The substituted `;` is
 * what stops that absorption — the prelude becomes a chunk of its own, which
 * {@link readDeclarations} discards because it does not start with `--`.
 *
 * Byte positions are preserved for the same reason {@link blankComments}
 * preserves them: the declaration line numbers are read off the ORIGINAL offsets.
 * Strings are tracked the same way {@link blankComments} tracks them too —
 * UNCONDITIONALLY, at every depth. A brace written inside a string is text, not
 * structure, and this scan spends its whole working life at depth > 0, so a
 * depth-gated string scan would be blind exactly where it matters.
 *
 * This only takes the nested region OUT of the enclosing block. It does not
 * discard it — {@link parseStylesheet} walks the same region separately and
 * reports its declarations under their own subject.
 */
function blankNestedBlocks(body: string): string {
  let out = "";
  let depth = 0;
  let inString: string | null = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] as string;
    if (inString) {
      out += depth > 0 && ch !== "\n" ? " " : ch;
      if (ch === "\\") {
        const next = body[i + 1];
        if (next !== undefined) out += depth > 0 && next !== "\n" ? " " : next;
        i += 1;
      } else if (ch === inString) inString = null;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      out += " ";
      continue;
    }
    if (ch === "}") {
      depth = Math.max(0, depth - 1);
      // A separator, so the nested rule's prelude cannot swallow what follows.
      out += depth === 0 ? ";" : " ";
      continue;
    }
    // An escape outside a string takes the next character as a literal (an
    // escaped quote in a class selector opens no string, an escaped brace is
    // no structure) — the reading every other string-tracking loop shares.
    if (ch === "\\") {
      const next = body[i + 1];
      out += depth > 0 ? " " : ch;
      if (next !== undefined) out += depth > 0 && next !== "\n" ? " " : next;
      i += 1;
      continue;
    }
    // Unconditionally, at EVERY depth — as every other string-tracking loop in
    // this file does. Gating this on `depth === 0` would make the scan
    // string-blind inside the very region it exists to blank, where the depth
    // is never 0 by construction: a brace written inside a string there would
    // be counted as structure and desync the depth.
    if (ch === '"' || ch === "'") inString = ch;
    out += depth > 0 && ch !== "\n" ? " " : ch;
  }
  return out;
}

/** Index of the first top-level `&`, or -1. */
function findAmpersand(selector: string): number {
  return findTopLevel(selector, /^&/);
}

/**
 * Resolve a NESTED rule's prelude against its parent, so it can be classified
 * as the ordinary selector it stands for.
 *
 * CSS Nesting gives `&` the parent's meaning, and a nested selector that never
 * writes `&` is an implicit DESCENDANT of the parent. Both are rewritten here
 * into a flat selector, which {@link classifySelectors} then judges by exactly
 * the same subject rule it applies to a top-level one — no second classifier,
 * and no new notion of what a scope is.
 *
 * Two substitutions, and both are deliberately conservative:
 *
 *   - `&` becomes the parent selector when the parent is a single compound, so
 *     `&[data-theme="winter"]` inside `:root` resolves to
 *     `:root[data-theme="winter"]` — the winter scope, which is what it is.
 *     `&:hover` inside `:root` resolves to `:root:hover`, classified `root`,
 *     agreeing with the flat form.
 *   - `&` becomes `*` when the parent is a LIST or carries a combinator. `&`
 *     formally means `:is(parent)` there, and substituting that literally would
 *     hand every scope in the parent list to the child: `&[data-theme="winter"]`
 *     under `:root, [data-theme="dark"]` would claim `root` and `dark` as well
 *     as `winter`. `*` keeps whatever the child itself names and claims nothing
 *     it inherited — under-claiming, which for a data stage is the safe
 *     direction, since an unclaimed block lands in `other` rather than
 *     corrupting a theme's table.
 *
 * An implicit descendant is written `* <selector>`, which carries a combinator,
 * so {@link classifyOne} rejects it as a subject — `.card` inside `:root` is a
 * component within the base scope, not the base scope, exactly as the flat
 * `:root .card` is.
 */
function resolveNestedSelector(prelude: string, parent: string, inScope = false): string {
  const parentSelectors = splitSelectorList(parent);
  const parentIsCompound =
    parentSelectors.length === 1 && splitCombinators(parentSelectors[0] as string).length === 1;
  const target = parentIsCompound ? (parentSelectors[0] as string) : "*";

  return splitSelectorList(prelude)
    .map((raw) => {
      // Directly inside `@scope (<root>)`, `:scope` denotes the scope root, the
      // same element `&` denotes — so it is read as `&` and resolved below.
      const selector = inScope ? replaceScopePseudo(raw) : raw;
      if (findAmpersand(selector) === -1) return `* ${selector}`;
      let out = selector;
      for (;;) {
        const at = findAmpersand(out);
        if (at === -1) return out;
        out = out.slice(0, at) + target + out.slice(at + 1);
      }
    })
    .join(", ");
}

/** Rewrite every `:scope` outside a string to `&` (see {@link resolveNestedSelector}). */
function replaceScopePseudo(selector: string): string {
  const outside = new Set(outsideStrings(selector));
  return selector.replace(/:scope(?![\w-])/gi, (m, at: number) => (outside.has(at) ? "&" : m));
}

/**
 * The scope root an `@scope (<root>) { … }` prelude names, or `null` when the
 * prelude is not one this reader models.
 *
 * Only the plain form is read: exactly one parenthesised root that is ONE
 * compound selector. A `to (<limit>)` clause, a selector-list root, a root
 * carrying a combinator, an empty root (`@scope { … }`) and a root that itself
 * writes `&` or `:scope` all keep today's reading — a transparent nesting
 * at-rule — which is a stated limit in the README's Scope section. Proximity
 * and the lower limit are never modelled.
 */
function scopeRootOf(rawPrelude: string): string | null {
  const open = rawPrelude.search(/\(/);
  if (!/^@scope\s*\(/i.test(rawPrelude) || open === -1) return null;
  if (closingParen(rawPrelude, open) !== rawPrelude.length - 1) return null;
  const root = rawPrelude.slice(open + 1, -1).trim();
  if (root === "" || /&|:scope/i.test(root)) return null;
  if (splitSelectorList(root).length !== 1 || splitCombinators(root).length !== 1) return null;
  return root;
}

/** Split a block body on top-level `;`, respecting parens and strings. */
function splitDeclarations(body: string): { text: string; offset: number }[] {
  const out: { text: string; offset: number }[] = [];
  let depth = 0;
  let start = 0;
  for (const i of outsideStrings(body)) {
    const ch = body[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ";" && depth === 0) {
      out.push({ text: body.slice(start, i), offset: start });
      start = i + 1;
    }
  }
  if (start < body.length) out.push({ text: body.slice(start), offset: start });
  return out;
}

/**
 * Split a block body into `property: value` pairs with true line numbers.
 *
 * Shared by {@link readDeclarations} and {@link readReferences} so the two read
 * the SAME chunks: a use and a declaration are the same syntax seen from two
 * sides, and letting them disagree about where one declaration ends would let a
 * token look unreferenced because its use fell in a chunk only one of them saw.
 */
function readPairs(
  rawBody: string,
  bodyStart: number,
  lines: number[],
): { property: string; value: string; line: number }[] {
  // A nested rule's declarations have a different subject: take them out of
  // this block, so they neither land here nor eat the declaration after them.
  const body = blankNestedBlocks(rawBody);
  const out: { property: string; value: string; line: number }[] = [];
  for (const chunk of splitDeclarations(body)) {
    const trimmed = chunk.text.trim();
    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    const leading = chunk.text.length - chunk.text.trimStart().length;
    out.push({
      property: trimmed.slice(0, colon).trim(),
      value: trimmed.slice(colon + 1).trim(),
      line: lines[bodyStart + chunk.offset + leading] ?? 1,
    });
  }
  return out;
}

function readDeclarations(
  rawBody: string,
  bodyStart: number,
  lines: number[],
): Declaration[] {
  return readPairs(rawBody, bodyStart, lines)
    .filter((p) => /^--[\w-]+$/.test(p.property))
    .map(({ property, value, line }) => ({
      name: property,
      value: value.replace(/\s*!\s*important\s*$/i, ""),
      line,
    }));
}

const VAR_USE = /var\(\s*(--[\w-]+)/g;

/**
 * Every `var()` use written in a block body, from EVERY declaration — not only
 * from the custom-property ones.
 *
 * That distinction is the whole reason this function exists. A token can be
 * used by an ordinary property in a block that declares no custom property at
 * all (`.app-sidebar { width: var(--sidebar-width); }`), which produces no
 * `Scope` and therefore leaves no trace in the declaration data. Reading uses
 * only out of custom-property values reports such a token as referenced by
 * nothing, which is a false statement about the stylesheet rather than a
 * judgement call.
 *
 * Fallbacks count as uses: in `var(--a, var(--b))` both `--a` and `--b` are
 * named by the author, and `--b` is genuinely reachable.
 */
function readReferences(
  rawBody: string,
  bodyStart: number,
  lines: number[],
  selector: string,
  kinds: readonly ScopeKind[],
): Reference[] {
  const out: Reference[] = [];
  for (const { property, value, line } of readPairs(rawBody, bodyStart, lines)) {
    for (const m of value.matchAll(VAR_USE)) {
      out.push({ name: m[1] as string, property, value, selector, kinds, line });
    }
  }
  return out;
}

/** `(prefers-color-scheme: dark|light)`, whitespace- and case-insensitive. */
const COLOR_SCHEME_FEATURE = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/i;

/**
 * What a media PRELUDE may still name once its one colour-scheme feature is
 * removed: the at-rule itself, the `only`/`and` connectives, and the media
 * types a colour scheme can actually apply to. `print` and `speech` fail this
 * and keep the unconditional reading — a palette conditioned on print is not
 * the OS palette (a bare `@media print` is its own reading, {@link printOf}).
 */
const MEDIA_SCHEME_PRELUDE = /^(?:@media|only|screen|all|and|\s)+$/i;

/**
 * The `prefers-color-scheme` value an at-rule prelude conditions a palette on,
 * or `null` when it does not condition on exactly one.
 *
 * "Exactly one" is the whole rule, and each rejection is a decision rather
 * than an oversight. A comma query list (`@media (prefers-color-scheme: dark),
 * print`) is an OR — the block is live in dark AND in print, and no single
 * value names that. A second feature (`… and (min-width: 40rem)`) narrows the
 * condition to part of the dark population, and the palette of a fraction is
 * not the palette. A media type other than `screen`/`all` (`print`, `speech`)
 * beside the feature is the same narrowing by another door. `@supports` and `@layer` condition on
 * capability and cascade order, never on the OS setting. All of these keep
 * today's unconditional reading — folded into the base table — which is a
 * stated limit rather than a silent guess: the README's Scope section names
 * it, and this function is the only door through which a condition reaches a
 * {@link Scope}.
 *
 * `only screen and (prefers-color-scheme: dark)` passes: `only` and `screen`
 * change specificity and medium, not which palette is selected.
 */
function colorSchemeOf(prelude: string): "dark" | "light" | null {
  if (!/^@media\b/i.test(prelude)) return null;
  // An OR of queries names no single palette.
  if (findTopLevel(prelude, /^,/) !== -1) return null;
  const groups = prelude.match(/\([^()]*\)/g) ?? [];
  if (groups.length !== 1) return null;
  const feature = groups[0] as string;
  const m = feature.match(COLOR_SCHEME_FEATURE);
  if (!m) return null;
  if (!MEDIA_SCHEME_PRELUDE.test(prelude.replace(feature, " "))) return null;
  return m[1]?.toLowerCase() as "dark" | "light";
}

/** `(prefers-contrast: more|less)`, whitespace- and case-insensitive. */
const CONTRAST_FEATURE = /\(\s*prefers-contrast\s*:\s*(more|less)\s*\)/i;

/**
 * The theme name (`contrast-more` / `contrast-less`) an at-rule prelude
 * conditions a palette on through `prefers-contrast`, or `null` when it does
 * not condition on exactly one such feature. The rule is
 * {@link colorSchemeOf}'s, unchanged: no comma list, no second feature (so
 * `… and (min-width: 40rem)` stays folded into the base), only the
 * `screen`/`all`/`only` media types. `(prefers-contrast: no-preference)` and
 * `custom` name no alternate palette and keep the unconditional reading. The
 * families never combine: a compound `(prefers-color-scheme: dark) and
 * (prefers-contrast: more)` has two features and is the documented not-taken
 * case.
 */
function contrastOf(prelude: string): "contrast-more" | "contrast-less" | null {
  if (!/^@media\b/i.test(prelude)) return null;
  if (findTopLevel(prelude, /^,/) !== -1) return null;
  const groups = prelude.match(/\([^()]*\)/g) ?? [];
  if (groups.length !== 1) return null;
  const feature = groups[0] as string;
  const m = feature.match(CONTRAST_FEATURE);
  if (!m) return null;
  if (!MEDIA_SCHEME_PRELUDE.test(prelude.replace(feature, " "))) return null;
  return m[1]?.toLowerCase() === "more" ? "contrast-more" : "contrast-less";
}

/** `(forced-colors: active)`, whitespace- and case-insensitive. */
const FORCED_COLORS_FEATURE = /\(\s*forced-colors\s*:\s*active\s*\)/i;

/**
 * `forced-colors` when an at-rule prelude conditions a palette on exactly the
 * one feature `(forced-colors: active)`, `null` otherwise. The rule is
 * {@link contrastOf}'s: no comma list, no second feature, only the
 * `screen`/`all`/`only` media types. `(forced-colors: none)` is the author's
 * ordinary palette restated and keeps the unconditional reading, like
 * `no-preference`.
 */
function forcedColorsOf(prelude: string): "forced-colors" | null {
  if (!/^@media\b/i.test(prelude)) return null;
  if (findTopLevel(prelude, /^,/) !== -1) return null;
  const groups = prelude.match(/\([^()]*\)/g) ?? [];
  if (groups.length !== 1) return null;
  const feature = groups[0] as string;
  if (!FORCED_COLORS_FEATURE.test(feature)) return null;
  if (!MEDIA_SCHEME_PRELUDE.test(prelude.replace(feature, " "))) return null;
  return "forced-colors";
}

/**
 * `print` when an at-rule prelude is exactly the media type `print` —
 * `@media print`, case- and whitespace-insensitive — and `null` otherwise.
 * A feature beside it (`print and (min-width: 40rem)`), a comma list
 * (`print, (prefers-color-scheme: dark)`) or a second medium narrow or widen
 * the condition and keep the unconditional reading.
 */
function printOf(prelude: string): "print" | null {
  return /^@media\s+print$/i.test(prelude.trim()) ? "print" : null;
}

/**
 * The preference family a palette condition belongs to. Conditions of one
 * family nest (the inner wins); conditions of two families are a compound
 * condition, which is not modelled.
 */
function familyOf(condition: PaletteCondition): string {
  if (condition === "dark" || condition === "light") return "scheme";
  if (condition === "contrast-more" || condition === "contrast-less") return "contrast";
  return condition;
}

/**
 * The palette condition a bare media query LIST names — the text of a
 * `<style media="…">` attribute or of an `@import` suffix — or `null` when it
 * names none. It is the `@media` rule's own classifier run on `@media <query>`,
 * so the three spellings of one condition cannot disagree.
 */
export function mediaCondition(query: string): PaletteCondition | null {
  const prelude = `@media ${query.trim().replace(/\s+/g, " ")}`;
  return (
    colorSchemeOf(prelude) ?? contrastOf(prelude) ?? printOf(prelude) ?? forcedColorsOf(prelude)
  );
}

/**
 * The condition a sheet is live under when it is reached through a carrier
 * (`inherited`, from the file that imported it) and states its own
 * (`own`, the import's media suffix): the nearest wins inside one family, and
 * two families are the compound condition that is not modelled, so neither
 * names the palette — exactly the nesting rule of the `@media` walk.
 */
export function combineConditions(
  inherited: PaletteCondition | null,
  own: PaletteCondition | null,
): PaletteCondition | null {
  if (own === null) return inherited;
  if (inherited === null) return own;
  return familyOf(own) === familyOf(inherited) ? own : null;
}

/**
 * `@plugin "daisyui/theme"` — the specifier exactly, either quote. Every other
 * `@plugin` (`"daisyui"`, `"./x.js"`, `"daisyui/theme/extra"`) keeps today's
 * reading: a transparent nesting at-rule that opens no scope.
 */
const DAISY_THEME_PLUGIN = /^@plugin\s+(?:"daisyui\/theme"|'daisyui\/theme')$/i;

/** daisyUI's own default for an unnamed `@plugin "daisyui/theme"` block. */
const DAISY_DEFAULT_THEME_NAME = "custom-theme";

/**
 * Read a `@plugin "daisyui/theme" { … }` body as the palette scopes it
 * generates (daisyUI 5.8.3 `theme/index.js`): the `--*` declarations are the
 * tokens, and `name` (default `custom-theme`) picks the `[data-theme="<name>"]`
 * scope they land in, classified by the same rule a hand-written
 * `[data-theme="…"]` block gets — so `name: "dark"` is the dark view. `default:
 * true` ALSO adds `:where(:root)`, so the block additionally feeds the base
 * scope, at the lowest rank ({@link BASE_RANK_THEME}, the `@theme` rank).
 * `name`, `default`, `prefersdark`, `color-scheme`, `themecontroller` and `root`
 * are options, never tokens. `prefersdark: true` makes daisyUI emit the same
 * declarations again under `@media (prefers-color-scheme: dark)`; that copy is
 * deliberately NOT read — one palette is one theme, audited under its `name`.
 * A block with no `--*` declaration produces nothing.
 */
function readPluginTheme(
  prelude: string,
  body: string,
  bodyStart: number,
  blockLine: number,
  lines: number[],
  recognition: Recognition,
  references: Reference[],
): Scope[] {
  const options = new Map<string, string>();
  for (const { property, value } of readPairs(body, bodyStart, lines)) {
    if (property.startsWith("--")) continue;
    options.set(property.toLowerCase(), value.replace(/^(["'])([\s\S]*)\1$/, "$2").trim());
  }
  const declarations = readDeclarations(body, bodyStart, lines);
  if (declarations.length === 0) return [];
  const rawName = options.get("name") ?? "";
  const name = rawName === "" ? DAISY_DEFAULT_THEME_NAME : rawName;
  const selector = `[data-theme="${name.replace(/["\\\n]/g, "")}"]`;
  const themeMatches = classifySelectors(selector, recognition, null).filter((m) => m.kind === "theme");
  if (themeMatches.length === 0) return [];
  references.push(
    ...readReferences(body, bodyStart, lines, prelude, themeMatches.map((m) => m.kind)),
  );
  const out: Scope[] = themeMatches.map(({ kind, theme, matchedSelector }) => ({
    kind,
    selector: prelude,
    matchedSelector,
    theme,
    daisyTheme: true as const,
    line: blockLine,
    declarations,
  }));
  if (/^true$/i.test(options.get("default") ?? "")) {
    out.push({
      kind: "root",
      selector: prelude,
      matchedSelector: prelude,
      theme: null,
      baseRank: BASE_RANK_THEME,
      daisyTheme: true as const,
      line: blockLine,
      declarations,
    });
  }
  return out;
}

/**
 * Parse a stylesheet into its custom-property-declaring scopes.
 *
 * Nested at-rules (`@media`, `@supports`, `@layer`) are recursed into, so a
 * `:root` inside a media query is found — and a `:root` inside a
 * `prefers-color-scheme` media query additionally carries that condition on
 * its scope ({@link Scope.colorScheme}), in BOTH writings: flat
 * (`@media … { :root { … } }`) and nested (`:root { @media … { … } }`).
 * `@theme` blocks are NOT recursed into because their body is declarations,
 * not rules. A block BODY is parsed depth-aware, because since CSS Nesting a
 * body is declarations AND nested rules. A nested rule's declarations belong to a
 * DIFFERENT subject, so they are taken out of the enclosing block by
 * {@link blankNestedBlocks} and then walked separately: their prelude is
 * resolved against the parent by {@link resolveNestedSelector} and classified by
 * exactly the same subject rule a top-level selector gets. So
 * `&[data-theme="winter"]` written inside `:root` is reported as the winter
 * scope, and `.card` written inside `:root` is reported as `other` — the same
 * two answers their flat equivalents get. Nothing is silently dropped, and
 * nothing is filed under a subject that did not declare it.
 */
export function parseStylesheet(source: string, options?: ParseOptions): Stylesheet {
  const recognition: Recognition = {
    classes: options?.themes ?? [],
    attributeTheme: attributeThemePattern(options?.themeAttributes ?? []),
  };
  const css = blankComments(source);
  const lines = lineIndex(css);
  const scopes: Scope[] = [];
  const references: Reference[] = [];
  const registrations: Registration[] = [];
  // `@import` preludes, collected where CSS makes them live. `sawQualifiedRule`
  // ends the legal region: the first top-level `selector { … }` block is the
  // point past which every browser ignores an `@import`, so collecting one
  // there would invite the loader to follow dead text. At-rules with bodies
  // (`@media …`) do not end the region — only a qualified rule does — and
  // neither does a statement at-rule like `@charset`; this tracks CSS's own
  // line, not a guess about style.
  const imports: StylesheetImport[] = [];
  let sawQualifiedRule = false;
  // Places where the scan lost the thread of the sheet's structure (see
  // {@link Stylesheet.unparsed}).
  const unparsed: UnparsedRegion[] = [];

  const walk = (
    from: number,
    to: number,
    parent: string | null,
    scheme: PaletteCondition | null,
    topLevel = false,
    inScope = false,
  ): void => {
    let i = from;
    let preludeStart = from;
    let depth = 0;
    // Open `(` groups at brace depth 0: a `;` inside one (the CSS `if()`
    // function separates its branches with `;`, `if(style(--a: 1): x; else: y)`)
    // is the function's own punctuation and ends no statement.
    let parenDepth = 0;
    let inString: string | null = null;
    let stringStart = -1;
    let blockStart = -1;
    while (i < to) {
      const ch = css[i];
      if (inString) {
        if (ch === "\\") i += 1;
        else if (ch === inString) inString = null;
        i += 1;
        continue;
      }
      // An escape outside a string takes the next character as a literal — an
      // escaped quote in a class selector (`.before\:content-\[\'\'\]`, how
      // Tailwind writes one) opens no string, an escaped brace is no structure.
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        stringStart = i;
        i += 1;
        continue;
      }
      if (ch === "(") {
        if (depth === 0) parenDepth += 1;
        i += 1;
        continue;
      }
      if (ch === ")") {
        if (depth === 0) parenDepth = Math.max(0, parenDepth - 1);
        i += 1;
        continue;
      }
      if (ch === "{") {
        if (depth === 0) {
          blockStart = i;
          // A block opens: any `(` still open in its prelude was unbalanced
          // text, and must not leak into the statements that follow.
          parenDepth = 0;
        }
        depth += 1;
        i += 1;
        continue;
      }
      if (ch === "}") {
        if (depth === 0) {
          // A `}` that closes nothing in THIS walk. Counting it anyway drove
          // `depth` negative, after which no later `{` ever read as a
          // top-level block opening: every scope after it silently vanished
          // while the text kept being scanned. It is skipped, and the text
          // before it is not allowed to become the next block's prelude.
          unparsed.push({ line: lines[i] ?? 1, reason: "a `}` closing no open block" });
          preludeStart = i + 1;
          parenDepth = 0;
          i += 1;
          continue;
        }
        depth -= 1;
        if (depth === 0) parenDepth = 0;
        if (depth === 0 && blockStart !== -1) {
          const rawSelector = css.slice(preludeStart, blockStart).trim().replace(/\s+/g, " ");
          // Inside a parent rule this prelude is a NESTED selector: `&` carries
          // the parent's meaning and a bare selector is an implicit descendant.
          // Resolved here so one classifier judges every selector.
          const selector =
            parent !== null && !rawSelector.startsWith("@")
              ? resolveNestedSelector(rawSelector, parent, inScope)
              : rawSelector;
          const bodyStart = blockStart + 1;
          const body = css.slice(bodyStart, i);
          const matches = classifySelectors(selector, recognition, scheme);
          // `@theme` is an at-rule that DECLARES (its body is custom
          // properties), so it takes the qualified-rule path below whatever
          // its options — `inline` or not.
          const isNestingAtRule = selector.startsWith("@") && themeAtRuleKind(selector) === null;
          if (parent === null && DAISY_THEME_PLUGIN.test(rawSelector)) {
            // A daisyUI v5 palette block: its body is options and
            // declarations (never rules), so it opens scopes of its own.
            scopes.push(
              ...readPluginTheme(rawSelector, body, bodyStart, lines[blockStart] ?? 1, lines, recognition, references),
            );
          } else if (isNestingAtRule) {
            // `@property --name { … }` registers a custom property; its body
            // is descriptors, not declarations, so it yields a registration
            // and no scope. Only where CSS allows it: not inside a style rule.
            if (parent === null) {
              const rawPrelude = css.slice(preludeStart, blockStart);
              const lead = rawPrelude.length - rawPrelude.trimStart().length;
              const reg = readRegistration(
                rawSelector,
                body,
                bodyStart,
                lines,
                lines[preludeStart + lead] ?? 1,
              );
              if (reg !== null) registrations.push(reg);
            }
            // An at-rule is transparent to nesting: its children still resolve
            // against the at-rule's own parent, not against the at-rule. NOT
            // transparent to palette context: a colour-scheme media query is
            // the one at-rule whose condition selects a palette, so the value
            // it names is carried onto the root scopes below and inherited by
            // everything nested inside, the nearest condition winning.
            const ownCondition =
              colorSchemeOf(rawSelector) ??
              contrastOf(rawSelector) ??
              printOf(rawSelector) ??
              forcedColorsOf(rawSelector);
            // A condition of one preference family inside a condition of
            // another (colour scheme in contrast, print in forced-colors, …)
            // is a compound condition, which is not modelled: neither value
            // names the palette, so the block keeps the unconditional reading.
            const ownScheme =
              ownCondition !== null && scheme !== null && familyOf(ownCondition) !== familyOf(scheme)
                ? null
                : ownCondition;
            const crossFamily = ownScheme === null && ownCondition !== null;
            // `@scope (<root>)` is the one nesting at-rule that names a
            // SUBJECT: inside it `:scope` and `&` denote the root, and
            // declarations written directly in its body are declarations on
            // the root. So the root stands where a parent rule would, and a
            // palette written `@scope (.dark) { :scope { … } }` reads exactly
            // like `.dark { … }`. Only at the top level of a sheet (or of
            // another at-rule): inside a style rule the enclosing rule is the
            // parent and keeps today's reading.
            const scopeRoot = parent === null ? scopeRootOf(rawSelector) : null;
            const effParent = scopeRoot ?? parent;
            walk(
              bodyStart,
              i,
              effParent,
              crossFamily ? null : (ownScheme ?? scheme),
              false,
              scopeRoot !== null ? true : inScope,
            );
            // Declarations written DIRECTLY in a nested at-rule body belong to
            // the parent rule's subject, conditionally — `:root { @media print
            // { --p: … } }` declares `--p` on `:root`. Reported under that
            // parent, which is the same answer the flat `@media print { :root {
            // --p: … } }` already gets; dropping them would be the silent loss
            // this file's header promises against.
            if (effParent !== null) {
              const conditional = readDeclarations(body, bodyStart, lines);
              // An `@scope` carries the colour-scheme condition it sits in; a
              // condition at-rule carries its own.
              const declScheme = scopeRoot !== null ? scheme : crossFamily ? null : ownScheme;
              const parentMatches = classifySelectors(effParent, recognition, declScheme);
              references.push(
                ...readReferences(
                  body,
                  bodyStart,
                  lines,
                  effParent,
                  parentMatches.map((m) => m.kind),
                ),
              );
              if (conditional.length > 0) {
                for (const { kind, theme, matchedSelector, baseRank } of parentMatches) {
                  scopes.push({
                    kind,
                    selector: effParent,
                    matchedSelector,
                    theme,
                    // The condition these declarations are live under is THIS
                    // at-rule — and only this at-rule: an enclosing
                    // non-palette condition (say `min-width` wrapping the
                    // colour-scheme one) is not modelled, so carrying the
                    // outer context here would claim more than is known. Only
                    // a root scope carries it; only the resolver's root fold
                    // ever read it.
                    ...(kind === "root" && declScheme ? { colorScheme: declScheme } : {}),
                    // The declaring spelling's cascade rank — root scopes
                    // only, the key the resolver's base fold sorts on.
                    ...(kind === "root" ? { baseRank } : {}),
                    line: lines[blockStart] ?? 1,
                    declarations: conditional,
                  });
                }
              }
            }
          } else {
            // A qualified rule (`selector { … }`). At the top level its
            // closing is the boundary past which `@import` is dead text, so
            // the collector above stops collecting from here on.
            if (topLevel) sawQualifiedRule = true;
            const declarations = readDeclarations(body, bodyStart, lines);
            references.push(
              ...readReferences(
                body,
                bodyStart,
                lines,
                selector,
                matches.map((m) => m.kind),
              ),
            );
            if (declarations.length > 0) {
              // One scope per recognised selector in the list: a
              // `:root, [data-theme="dark"]` block IS both scopes.
              for (const { kind, theme, matchedSelector, baseRank } of matches) {
                scopes.push({
                  kind,
                  selector,
                  matchedSelector,
                  theme,
                  // The palette context this block is live under — non-null
                  // only inside a colour-scheme media query, and attached to
                  // the root kind only, which is the kind whose fold the
                  // resolver must not perform.
                  ...(kind === "root" && scheme ? { colorScheme: scheme } : {}),
                  // The declaring spelling's cascade rank — root scopes
                  // only, the key the resolver's base fold sorts on.
                  ...(kind === "root" ? { baseRank } : {}),
                  ...(themeAtRuleKind(matchedSelector) === "palette" ? { atTheme: true as const } : {}),
                  line: lines[blockStart] ?? 1,
                  declarations,
                });
              }
            }
            // Then the nested rules this body contains, under their own subject.
            walk(bodyStart, i, selector, scheme);
          }
          preludeStart = i + 1;
          blockStart = -1;
        }
        i += 1;
        continue;
      }
      if (depth === 0 && parenDepth === 0 && ch === ";") {
        // A statement at-rule. `@import` is the one whose prelude carries DATA
        // — the URL this file is composed from — so it is collected rather
        // than discarded, but only where CSS makes it live (see the
        // `sawQualifiedRule` note above; nested walks are never top level, so
        // an `@import` inside a block is never collected either). Every other
        // statement at-rule (`@charset`, a `@layer` statement) is still
        // nothing to collect.
        if (topLevel && !sawQualifiedRule) {
          // The region since the previous statement starts with whatever
          // whitespace separated them, so the @import test runs on the
          // TRIMMED prelude — and `lead` is what dates the statement to its
          // own line, not the blank line before it (the same
          // leading-whitespace skip `readPairs` uses to date a declaration).
          const prelude = css.slice(preludeStart, i);
          const trimmed = prelude.trimStart();
          if (/^@import\b/i.test(trimmed)) {
            const specifier = importSpecifierOf(trimmed);
            if (specifier !== null) {
              const lead = prelude.length - trimmed.length;
              const condition = importMediaCondition(trimmed);
              imports.push({
                specifier,
                line: lines[preludeStart + lead] ?? 1,
                ...(condition !== null ? { condition } : {}),
              });
            }
          }
        }
        preludeStart = i + 1;
      }
      i += 1;
    }
    // The region ended mid-construct: whatever followed the unterminated
    // string or the unclosed block was read as part of it, so the sheet's
    // remainder was not parsed — said, never silently dropped.
    if (inString !== null) {
      unparsed.push({ line: lines[stringStart] ?? 1, reason: "an unterminated string" });
    } else if (depth > 0 && blockStart !== -1) {
      unparsed.push({ line: lines[blockStart] ?? 1, reason: "a `{` block never closed" });
    }
  };

  walk(0, css.length, null, options?.ambientCondition ?? null, true);
  // The recognised-theme inventory: the resolver's own theme-name derivation
  // (attribute themes and the `.dark`/`.light`/configured class pair) plus the
  // colour-scheme themes the media query names, read off the scopes the walk
  // pushed. An inventory for the loader — see {@link Stylesheet.themes}.
  const themeNames: string[] = [];
  const seenThemeNames = new Set<string>();
  for (const scope of scopes) {
    const name =
      scope.kind === "theme"
        ? scope.theme
        : scope.kind === "root"
          ? (scope.colorScheme ?? null)
          : null;
    if (name === null || seenThemeNames.has(name)) continue;
    seenThemeNames.add(name);
    themeNames.push(name);
  }
  return {
    scopes,
    references,
    imports,
    ...(registrations.length > 0 ? { registrations } : {}),
    ...(themeNames.length > 0 ? { themes: themeNames } : {}),
    ...(unparsed.length > 0 ? { unparsed: dedupeUnparsed(unparsed) } : {}),
  };
}

/** One spot per line and reason, in source order. */
function dedupeUnparsed(regions: readonly UnparsedRegion[]): UnparsedRegion[] {
  const seen = new Set<string>();
  const out: UnparsedRegion[] = [];
  for (const r of [...regions].sort((a, b) => a.line - b.line)) {
    const key = `${r.line}:${r.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

const PROPERTY_PRELUDE = /^@property\s+(--[\w-]+)$/i;

/**
 * The registration an `@property` prelude and body describe, or `null` when the
 * prelude is not a well-formed `@property --name`. Descriptor names are
 * case-insensitive; a descriptor written twice keeps the last, as a browser's
 * declaration list does. Empty `syntax` / `initial-value` are treated as not
 * written.
 */
function readRegistration(
  prelude: string,
  body: string,
  bodyStart: number,
  lines: number[],
  line: number,
): Registration | null {
  const m = prelude.match(PROPERTY_PRELUDE);
  if (!m) return null;
  const descriptors = new Map<string, string>();
  for (const p of readPairs(body, bodyStart, lines)) {
    descriptors.set(p.property.toLowerCase(), p.value);
  }
  const syntaxRaw = descriptors.get("syntax")?.trim().replace(/^(["'])([\s\S]*)\1$/, "$2").trim();
  const initial = descriptors.get("initial-value")?.trim();
  const inherits = descriptors.get("inherits")?.trim();
  return {
    name: m[1] as string,
    line,
    ...(syntaxRaw ? { syntax: syntaxRaw } : {}),
    ...(inherits ? { inherits } : {}),
    ...(initial ? { initialValue: initial } : {}),
  };
}

/**
 * The URL an `@import` prelude names — quotes or a `url(…)` wrapper stripped,
 * any media query after it dropped — or `null` when the prelude names no plain
 * URL.
 *
 * Both spellings extract, with or without a media suffix:
 * `@import "./tokens.css";` and `@import url("./tokens.css");` yield
 * `./tokens.css`; `@import "tailwindcss" screen;` yields `tailwindcss` — which
 * the LOADER, not this function, decides what to do with. An empty URL, a
 * prelude that is not an import at all, and a `url()` carrying neither a plain
 * nor a quoted token all return `null` and collect nothing: inventing a
 * specifier for a prelude the source did not clearly write would be a guess
 * printed as data.
 */
function importSpecifierOf(prelude: string): string | null {
  const rest = prelude.replace(/^@import\b/i, "").trim();
  if (rest === "") return null;
  const urlForm = rest.match(/^url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*?))\s*\)/i);
  if (urlForm) {
    const spec = (urlForm[1] ?? urlForm[2] ?? urlForm[3] ?? "").trim();
    return spec === "" ? null : spec;
  }
  const quoted = rest.match(/^"([^"]*)"/) ?? rest.match(/^'([^']*)'/);
  const spec = (quoted?.[1] ?? "").trim();
  return spec === "" ? null : spec;
}

/**
 * The palette condition an `@import` prelude's media suffix names, or `null`.
 * The suffix is what follows the URL; a `layer` / `layer(name)` and a
 * `supports(…)` condition sit before the media query and are not part of it,
 * so they are removed before the query is classified.
 */
function importMediaCondition(prelude: string): PaletteCondition | null {
  const rest = prelude.replace(/^@import\b/i, "").trim();
  const url =
    rest.match(/^url\(\s*(?:"[^"]*"|'[^']*'|[^)'"]*?)\s*\)/i) ?? rest.match(/^"[^"]*"/) ?? rest.match(/^'[^']*'/);
  if (url === null) return null;
  const suffix = rest
    .slice(url[0].length)
    .replace(/\bsupports\((?:[^()]|\([^()]*\))*\)/gi, " ")
    .replace(/\blayer\s*\([^)]*\)/gi, " ")
    .replace(/\blayer\b/gi, " ")
    .trim();
  return suffix === "" ? null : mediaCondition(suffix);
}
