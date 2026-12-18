/**
 * `themeguard.config.json` — the one way to say "this finding is deliberate".
 *
 * A user who agrees with the audit but disagrees with ONE finding needs a way
 * to record that agreement-with-an-exception, or adoption is
 * fix-everything-or-abandon. The config is OPTIONAL and discovered by walking
 * UP from the stylesheet's directory — the FIRST directory on the way to the
 * filesystem root that holds one governs (nearest wins, the
 * eslint/tsconfig/.editorconfig prior), never the process CWD: a run is
 * `themeguard <file.css>`, so what governs a file is decided by where the file
 * LIVES, independent of wherever the command happens to be invoked from. The
 * walk is what lets one ledger govern a subtree — a config at `styles/`
 * reaches `styles/components/` too, so the standard component-library layout
 * (theme tokens at the root, components one directory down) is ONE config, not
 * a copy per directory. No config anywhere up the tree changes nothing at all.
 *
 * The entries are STRUCTURED — a rule id and a token dimension (a scalar
 * `token`, or a `tokens` set the finding must carry in full), optionally
 * scoped to the `theme` the finding was measured in and to the stylesheet
 * (`file`, relative to this config's own directory) the judgement was
 * recorded against — matched against the finding's own fields, never message
 * scraping. A message is prose for a human; matching on it would couple the
 * config to wording.
 *
 * Validation is strict on purpose, and it is the same discipline as the
 * report's own: a config the tool cannot honour is never silently ignored.
 * A malformed entry — an unknown rule id, a missing token dimension, a
 * malformed `theme`, `tokens` or `file`, a missing reason, an unrecognised
 * key, unreadable JSON — is an ERROR naming the offending entry, because a
 * config that silently did nothing is a user who believes a finding was
 * marked deliberate when it was reported after all. An entry whose shape is
 * valid but which matches no finding is NOT an error: the finding it would
 * have named still prints and still moves the exit code, so the miss is
 * self-announcing.
 *
 * That reasoning is SCOPED to the mis-aimed entry — the finding it missed
 * still exists, so it announces the miss. It does NOT cover the expired
 * entry: a judgement written about a defect that has since been FIXED has no
 * finding left to announce anything, and would be invisible here. That case
 * is what the audit report's counted `unmatchedSuppressions` leg — printed by
 * the CLI as its `unmatched` section — exists for: the entry is named there,
 * in declaration order with its reason quoted, still without becoming an
 * error.
 *
 * ── The policy axis: `suppress-rule` ──────────────────────────────────────
 * An entry judges ONE finding. Some judgements are about a RULE — "we have
 * looked at what `dead-token` says about THIS PROJECT and judged it
 * not-a-defect" — and no ledger of per-finding entries can say that: the
 * answer is wholesale, and writing it one entry at a time is one entry per
 * regeneration of every generated sheet the rule fires on. The optional
 * top-level `suppress-rule` key is that judgement: an array of rule ids, each
 * of which stops reporting into the findings and the counts for every
 * stylesheet this config governs, its findings moving instead to the report's
 * counted `suppressedDisabled` leg — printed by the CLI as its
 * `suppressed-disabled` section — under the same counted-not-silent
 * discipline as every other set-aside population. The key is the POLICY, not
 * a bigger entry: it names rules and nothing else, so it carries no reason
 * prose and no scope — a rule is on or off for the project, and the report
 * says which findings the policy took out. Validation is the same strict
 * discipline as `suppress`: the key must be an array, and every element must
 * be a rule id this package knows (the same {@link RULE_IDS} list an entry's
 * `rule` field validates against) — an unknown id is an ERROR naming the
 * element, because a policy the tool silently ignored is a user who believes
 * a rule was off when its findings were reported after all. An empty array is
 * legal and disables nothing; an absent key is byte-identical to the
 * one-key config this file has always parsed.
 *
 * ── The recognition axis: `themes` ────────────────────────────────────────
 * Suppression judges findings; the optional top-level `themes` key does
 * something no entry or policy can: it teaches the parser what a THEME is.
 * The built-in recognition spells four channels — `.dark`/`.light` on a bare,
 * `html`, `body` or `:root` subject, `[data-theme=…]`, Bootstrap 5.3's
 * `[data-bs-theme=…]`, and `prefers-color-scheme` — and a palette written in
 * any other class (`.theme-dark`, `.high-contrast`) is a theme this package
 * half-reads: a `:root`-prefixed block folds its declarations last-wins into
 * the base scope, any other spelling keeps them out of every theme table, and
 * every dark-only defect goes unreported. The key names the class themes the
 * user's own convention stands for — `"themes": ["theme-dark"]` — and each
 * entry is the CLASS NAME (without the dot), never a selector: the class
 * becomes a theme of its own, named as spelled, on exactly the subjects the
 * built-in pair accepts. Validation is the same strict discipline: the key
 * must be an array and every element a non-empty string, because a name the
 * tool silently ignored is a user who believes their dark palette was audited
 * when it was folded into the base. The key never INVENTS a theme — naming
 * `theme-dark` on a sheet that never writes `.theme-dark` changes nothing —
 * and an absent key is byte-identical to the two-key config. Its other half
 * is the loader's refusal: a sheet that DECLARES an unrecognised class theme
 * (a palette variant under a name nothing spells) and is governed by a config
 * naming no themes exits 2 telling the user exactly this key exists for it —
 * see {@link loadStylesheet}.
 *
 * ── The attribute twin: `themeAttributes` ────────────────────────────────
 * The same palette written under another ATTRIBUTE name — mkdocs-material's
 * `[data-md-color-scheme=slate]`, Mantine's `[data-mantine-color-scheme=dark]`,
 * Primer's `[data-color-mode=dark]` — is half-read for the same reason, and
 * `themes` (class names) cannot teach the parser it. The optional
 * `themeAttributes` key names the attributes: `"themeAttributes":
 * ["data-md-color-scheme"]` turns `[data-md-color-scheme=slate]` into the
 * theme `slate` (the attribute VALUE), on the subjects the built-in
 * `data-theme`/`data-bs-theme` accept. Validation, the never-invents rule, the
 * absent-key byte-identity and the loader's exit-2 refusal all mirror
 * `themes`.
 *
 * ── The consumer axis: `consumers` ───────────────────────────────────────
 * Files outside the stylesheet that USE its tokens — the shadcn/Tailwind v3
 * layout, where `globals.css` declares everything and `tailwind.config.js`
 * reads it through `hsl(var(--background))` — are invisible to `dead-token`,
 * which reads the stylesheet's own `var()` uses. `"consumers":
 * ["tailwind.config.js"]` names them (files or directories, relative to the
 * config's directory); each is read as text and every `var(--name` in it counts
 * as a use for `dead-token` and for no other rule. See {@link readConsumers}.
 * Validation is the same strict discipline: a non-array, a non-string or blank
 * element, and (at read time) a missing or unreadable path are errors naming
 * the element. An absent key is byte-identical to the config without it.
 *
 * ── The co-loaded axis: `shared` ──────────────────────────────────────────
 * A site with one token sheet plus N per-page sheets, linked together by the
 * HTML layout rather than by `@import`, audits with false findings: each page
 * sheet reports the shared sheet's tokens unresolved, and the shared sheet
 * reports tokens dead that the pages read. `"shared": ["public/y.css"]` names
 * the co-loaded sheets (files, or directories walked for `*.css`, relative to
 * the config's directory): the audited stylesheet's resolver is given their
 * scopes, registrations and declarations as read-only context, and no finding
 * whose every site lies in them is reported. Explicit declaration, never
 * inference. Validation is `consumers`': a non-array, a non-string or blank
 * element, and (at read time) a missing or unreadable path or a directory
 * with no `*.css` are errors naming the element. An absent key is
 * byte-identical to the config without it. See {@link readShared}.
 *
 * ── The page's own inline style surface: `inline` ─────────────────────────
 * A stylesheet can be complete and still lie: tokens the page establishes in
 * its own markup and JS — `style="--cols: …"` attributes and
 * `setProperty('--mx', …)` calls — are declaration names no CSS read can see,
 * so every reference to them reports `unresolved-reference` falsely.
 * `"inline": ["app/views", "app/javascript"]` names the page's own files
 * (files or directories, relative to the config's directory); each is read as
 * TEXT and every `--name:` head inside a `style="…"` attribute value and every
 * literal `--`-named first argument of a `setProperty(` call credits `--name`
 * into the audited stylesheet's resolution context — as a declaration whose
 * value is opaque, so references to it resolve while no value analysis sees it.
 * See {@link readInline}. Validation is `consumers`': a non-array, a
 * non-string or blank element, and (at read time) a missing or unreadable path
 * or a directory whose walk matches no file are errors naming the element. An
 * absent key is byte-identical to the config without it.
 *
 * ── The discovery axis: `exclude` ────────────────────────────────────────
 * A directory run (`themeguard .`) audits every stylesheet under the tree,
 * build output and vendored libraries included. `"exclude": ["dist",
 * "public/vendor"]` prunes them from DIRECTORY DISCOVERY: files or directories,
 * relative to the config's directory, `consumers`' validation (non-blank
 * strings, strict). Entries only — a file named on the command line is still
 * audited, and an excluded file an audited stylesheet `@import`s is still read
 * through its importer. The config governing the whole walk is the nearest at
 * or above the directory argument; a config found in a SUBDIRECTORY of it
 * during the walk adds its own elements for that subtree only (resolved
 * against its own directory). See `expandDirectories` in the CLI.
 */

import { readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { RULE_IDS, type RuleId } from "./rules/finding.js";

/** The file name, discovered at or above the stylesheet — nearest ancestor wins. */
export const CONFIG_FILENAME = "themeguard.config.json";

/**
 * Every rule id a suppression entry may name — and every rule id the
 * `suppress-rule` policy may turn off. ONE list ({@link RULE_IDS}, shared with
 * the rest of the library) is the single source of truth for both spellings of
 * "a rule this package knows", so a rule the entries accept and a rule the
 * policy accepts can never disagree.
 */
const KNOWN_RULE_IDS: readonly string[] = RULE_IDS;

/**
 * One deliberate finding: the rule that reported it, the token dimension it
 * names — a scalar {@link token}, or the whole set via {@link tokens} — an
 * optional {@link theme} scope, and why.
 */
export interface SuppressionEntry {
  /** The rule id the finding was reported under. */
  readonly rule: RuleId;
  /**
   * A token the finding carries. A finding is suppressed when its rule matches
   * and its `tokens` include this name. Optional: the token dimension is named
   * EITHER by this scalar — any one token the finding carries — OR by the
   * {@link tokens} set, never both. The scalar stays the spelling for
   * single-token findings and for every config written before sets existed.
   */
  readonly token?: string;
  /**
   * The token SET the finding must carry: the finding is suppressed only when
   * every name listed is among its `tokens`. This is what gives a collision
   * PAIR the precision the docstring always promised — an entry on the pair,
   * not a stroke across every finding that happens to carry one member.
   * Optional; must be non-empty when present (an empty set would match every
   * finding and suppress what was never judged).
   */
  readonly tokens?: readonly string[];
  /**
   * The theme the finding was measured in. A scoped entry matches only
   * findings measured in THAT theme, so a deliberate equality in one theme
   * never silences the same question in another. Optional: `undefined` (the
   * key absent) keeps the unscoped, every-theme behaviour. Findings that are
   * not theme-specific — a dead token is measured stylesheet-wide — carry
   * `theme: null` and are never matched by a scoped entry.
   */
  readonly theme?: string;
  /**
   * The stylesheet the judgement was recorded against, relative to the
   * config's own directory. A scoped entry matches only findings reported
   * for THAT stylesheet, which is what makes the config's own doctrine —
   * "a suppression is worth exactly the file it was recorded against" — true
   * by declaration rather than by accident of where the file sits: the
   * standard component-library layout shares ONE config among sibling
   * stylesheets, and without this field a judgement written for one of them
   * silently governed all of them. RELATIVE on purpose (directory
   * independence): an absolute path would make the same config mean
   * different things from different checkouts, so it is a validation error,
   * not a shape. Optional: `undefined` (the key absent) keeps the
   * whole-config reading — the CLI resolves the field against the config's
   * own directory — the home discovery found, which may sit above the
   * stylesheet — before matching, so the same relative spelling means the
   * same file wherever the checkout lives. That home is also this field's
   * boundary: a config governs its own directory and below, so a scope
   * naming a file outside that subtree can never be honoured, and the
   * report says so.
   */
  readonly file?: string;
  /** Why this finding is deliberate — printed verbatim in the report. */
  readonly reason: string;
}

/** A config this package cannot honour — always the user's own file. */
export class ConfigError extends Error {
  /** The path of the config that failed. */
  readonly path: string;

  constructor(path: string, detail: string) {
    super(`invalid ${CONFIG_FILENAME} at ${path} — ${detail}`);
    this.name = "ConfigError";
    this.path = path;
  }
}

/**
 * A refusal the loader raises about a STYLESHEET (or the absence of a config),
 * not about a config file's content: it rides {@link ConfigError}'s name,
 * `path` and the CLI's exit-2 branch, but its message is the caller's own
 * sentence — never the `invalid themeguard.config.json at …` frame, which
 * claims a file is at fault.
 */
export class LoaderRefusalError extends ConfigError {
  constructor(path: string, message: string) {
    super(path, message);
    this.message = message;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The config governing `cssPath`: walk UP from the stylesheet's directory —
 * that directory first, then each parent, bounded at the filesystem root —
 * and return the first `themeguard.config.json` found, or `null` when no
 * directory up the tree holds one. NEAREST wins: a config beside the
 * stylesheet shadows any ancestor's, which is also why every layout the
 * previous discovery understood — the config in the stylesheet's own
 * directory — behaves byte-identically (it is the walk's first hop). This is
 * the ecosystem's strongest default, the eslint/tsconfig/.editorconfig prior.
 *
 * The error contract is the read's own, lifted to the walk: a candidate the
 * walk cannot even STAT — a directory along the way that refuses the lookup,
 * anything other than a clean absence — is an ERROR naming the candidate,
 * never a silent skip. The bound, by contrast, is honest and quiet: the
 * filesystem root is where "nearest ancestor" ends, and reaching it having
 * found nothing is the answer `null`, not a failure.
 */
export function configPathFor(cssPath: string): string | null {
  return configPathAtOrAbove(dirname(resolve(cssPath)));
}

/**
 * The `themeguard.config.json` inside `dir` itself, or null when there is none.
 * The one stat the ancestor walk ({@link configPathAtOrAbove}) and discovery's
 * nested-config lookup share: absence (ENOENT) is the answer `null`, any other
 * stat failure is a {@link ConfigError} naming the candidate — never a skip.
 */
export function configInDir(dir: string): string | null {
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

/**
 * The same walk started at a DIRECTORY: `dir` itself first, then each parent.
 * {@link configPathFor} is this walk begun at a stylesheet's directory; a
 * directory argument's discovery (`exclude`, see {@link ConfigDocument}) begins
 * it at the argument.
 */
export function configPathAtOrAbove(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    const candidate = configInDir(dir);
    if (candidate !== null) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null; // the filesystem root — no config anywhere up the tree
    dir = parent;
  }
}

/**
 * The whole document a config file declares: the suppression entries under
 * `suppress`, and the project-level rule policy under `suppress-rule`. ONE
 * read hands back both halves because the CLI needs them from one walk —
 * the entries to merge into the suppression list, the policy to hand the
 * audit alongside them — and a second read of the same file would be a
 * second place to disagree about what the file says.
 */
export interface ConfigDocument {
  /** The per-finding judgements, exactly as {@link parseConfig} returns them. */
  readonly suppress: readonly SuppressionEntry[];
  /**
   * The rule ids the project policy turned off — the `suppress-rule` key,
   * validated against the same rule-id list an entry's `rule` field names.
   * Empty when the key is absent or an empty array; the audit treats it as
   * the set of rules whose findings never reach the findings or the counts.
   */
  readonly disabledRules: readonly RuleId[];
  /**
   * The class theme names the user's convention stands for — the `themes`
   * key, each element the class name (without the dot) that names a theme.
   * Empty when the key is absent or an empty array; the loader hands the
   * names to the parser, which turns each spelled class into a theme of its
   * own. Naming a class the sheet never writes changes nothing: the key adds
   * recognition, it never mints a theme.
   */
  readonly themes: readonly string[];
  /**
   * The attribute names the user's convention writes themes under — the
   * `themeAttributes` key, each element the attribute NAME
   * (`data-md-color-scheme`, no brackets) whose VALUE names a theme. Empty
   * when the key is absent or an empty array; the loader hands the names to
   * the parser beside `themes`. Naming an attribute the sheet never writes
   * changes nothing: the key adds recognition, it never mints a theme.
   */
  readonly themeAttributes: readonly string[];
  /**
   * The `consumers` key — files or directories (relative to this config's
   * directory) outside the stylesheet whose `var(--name` uses count as uses
   * for `dead-token` alone. `undefined` when the key is absent, which is what
   * keeps every report byte-identical to before the key existed; an empty
   * array is a present key naming nothing. Only the SHAPE is validated here
   * (the parse is pure); the paths are read by {@link readConsumers}, which
   * refuses a missing or unreadable one by name.
   */
  readonly consumers?: readonly string[];
  /**
   * The `shared` key — files or directories (relative to this config's
   * directory, literal paths) naming stylesheets a layout loads BESIDE the
   * audited one without an `@import` between them: their scopes, `@property`
   * registrations and declarations are read-only CONTEXT for the audited
   * stylesheet's resolver, and no finding whose every site lies in them is
   * reported in that run. `undefined` when the key is absent, which keeps every
   * report byte-identical to before the key existed. Only the SHAPE is
   * validated here (the parse is pure); the paths are read by
   * {@link readShared}, which refuses a missing, unreadable or CSS-less one by
   * name.
   */
  readonly shared?: readonly string[];
  /**
   * The `inline` key — files or directories (relative to this config's
   * directory, literal paths) naming the page's OWN files whose inline style
   * surfaces establish declaration names: `style="--x: …"` attributes in
   * markup (HTML, ERB, JS template literals that generate markup) and literal
   * `--`-named first arguments of `setProperty(` calls in the page's JS. Each
   * credited name enters the audited stylesheet's resolution context as a
   * declaration whose value is opaque — `var()` references to it resolve —
   * and nothing else: no value analysis sees it, and nothing is ever reported
   * sited in these files. `undefined` when the key is absent, which keeps
   * every report byte-identical to before the key existed. Only the SHAPE is
   * validated here (the parse is pure); the paths are read by
   * {@link readInline}, which refuses a missing or unreadable one — and a
   * directory whose walk matches no file — by name.
   */
  readonly inline?: readonly string[];
  /**
   * The `exclude` key — files or directories (relative to this config's
   * directory, resolved like `consumers`) that a DIRECTORY run's discovery
   * prunes: a discovered stylesheet under one is not audited as an entry. It
   * prunes entries only — an excluded file an audited stylesheet `@import`s is
   * still read through that importer's closure, and a file NAMED on the
   * command line is always audited. `undefined` when the key is absent, which
   * keeps every run byte-identical to before the key existed. Only the SHAPE
   * is validated; a path that matches nothing is not an error (a repo with no
   * `dist/` yet) but is named on the directory-run note.
   */
  readonly exclude?: readonly string[];
}

/**
 * Read and parse the config at a path {@link configPathFor} already found —
 * the half {@link loadConfig} composes with the walk. Separated because the
 * CLI needs the discovery home and the document from ONE walk, not two: it
 * resolves `file` scopes against the found config's directory, so it asks for
 * the path and the whole document as one answer. A file deleted between
 * discovery and read is `null`, the same answer discovery would have given;
 * any other read failure, and any malformed content, throw exactly as in
 * {@link loadConfig} — things the user wrote and must hear about.
 */
export function readConfigDocument(path: string): ConfigDocument | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ENOENT") return null;
    throw new ConfigError(
      path,
      `could not be read — ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return parseConfigDocument(raw, path);
}

/**
 * The config's suppression entries alone — the read the directive scanner and
 * entries-only callers use, projected from {@link readConfigDocument} so both
 * spellings parse the file exactly once, through the same validator, with the
 * same error contract. A file deleted between discovery and read is `null`,
 * the same answer discovery would have given.
 */
export function readConfig(path: string): readonly SuppressionEntry[] | null {
  return readConfigDocument(path)?.suppress ?? null;
}

/**
 * Discover `themeguard.config.json` the way {@link configPathFor} walks — the
 * stylesheet's directory first, then each parent, bounded at the filesystem
 * root — and return the nearest one's suppression entries, or `null` when no
 * directory up the tree holds a config. Any other failure to read — a config
 * that exists but cannot be read — throws, as does any malformed content:
 * both are things the user wrote and must hear about.
 */
export function loadConfig(cssPath: string): readonly SuppressionEntry[] | null {
  const path = configPathFor(cssPath);
  return path === null ? null : readConfig(path);
}

/**
 * Parse and validate config text into the whole document — all three top-level
 * keys, each with the strict never-silently-ignored discipline. Pure — the
 * file read lives in {@link loadConfig} / {@link readConfigDocument} — so the
 * validation rules are testable as data.
 *
 * `suppress` validates exactly as it always has ({@link parseEntry}, per
 * entry). `suppress-rule` is the policy half: the key must be an array, and
 * every element must be one of the {@link RULE_IDS} — the SAME list an
 * entry's `rule` field validates against, so the two spellings of "a rule
 * this package knows" cannot drift apart. An unknown element is an ERROR
 * naming it, reusing the entry sentence's shape: a policy the tool silently
 * ignored is a user who believes a rule was off while its findings were
 * reported after all. An empty array is legal and disables nothing; a
 * duplicated id is harmless (the audit reads the policy as a set) and is not
 * an error, because it changes no meaning. `themes` is the recognition half:
 * the key must be an array and every element a non-empty theme name ({@link
 * parseThemeNames}), because a name the tool silently ignored is a user who
 * believes their class palette was audited when it still folded into the
 * base. None of the keys is required: `{}` is the config that governs
 * nothing, byte-identical to no config at all.
 */
export function parseConfigDocument(raw: string, path: string): ConfigDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ConfigError(
      path,
      `not valid JSON — ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!isObject(parsed)) {
    throw new ConfigError(path, `expected a JSON object with a "suppress" key`);
  }

  const allowed = [
    "suppress",
    "suppress-rule",
    "themes",
    "themeAttributes",
    "consumers",
    "exclude",
    "shared",
    "inline",
  ];
  for (const key of Object.keys(parsed)) {
    if (!allowed.includes(key)) {
      throw new ConfigError(
        path,
        `unknown key "${key}" — expected "suppress", "suppress-rule", "themes", "themeAttributes", "consumers" or "exclude" (or "shared", the co-loaded sheets, or "inline", the page's own inline style surfaces). A key this package does not know would otherwise do nothing, silently.`,
      );
    }
  }

  const suppress =
    parsed["suppress"] === undefined ? [] : parseSuppressList(parsed["suppress"], path);
  const disabledRules =
    parsed["suppress-rule"] === undefined
      ? []
      : parseDisabledRules(parsed["suppress-rule"], path);
  const themes = parsed["themes"] === undefined ? [] : parseThemeNames(parsed["themes"], path);

  const themeAttributes =
    parsed["themeAttributes"] === undefined
      ? []
      : parseThemeAttributeNames(parsed["themeAttributes"], path);

  const consumers =
    parsed["consumers"] === undefined ? undefined : parseConsumers(parsed["consumers"], path);

  const exclude =
    parsed["exclude"] === undefined ? undefined : parseExclude(parsed["exclude"], path);

  const shared =
    parsed["shared"] === undefined ? undefined : parseShared(parsed["shared"], path);

  const inline =
    parsed["inline"] === undefined ? undefined : parseInline(parsed["inline"], path);

  return {
    suppress,
    disabledRules,
    themes,
    themeAttributes,
    ...(consumers !== undefined ? { consumers } : {}),
    ...(exclude !== undefined ? { exclude } : {}),
    ...(shared !== undefined ? { shared } : {}),
    ...(inline !== undefined ? { inline } : {}),
  };
}

/**
 * The config's suppression entries alone — the view the directive scanner
 * round-trips through (its rule-id validation is THIS file's, unexported, and
 * this function is its door) and entries-only callers use. The full document
 * parser is {@link parseConfigDocument}; this is its `suppress` half, with an
 * unchanged signature so every config written before the policy key existed
 * parses byte-identically.
 */
export function parseConfig(raw: string, path: string): readonly SuppressionEntry[] {
  return parseConfigDocument(raw, path).suppress;
}

/**
 * The array-shape gate the list-valued config keys share: a non-array
 * throws BEFORE any element is read, with the one sentence every key has
 * always used, then each element is handed to `each` (which owns the
 * per-element `element N of "key": ...` errors).
 */
function mapArrayKey<T>(
  value: unknown,
  path: string,
  key: string,
  noun: string,
  each: (element: unknown, index: number) => T,
): readonly T[] {
  if (!Array.isArray(value)) {
    throw new ConfigError(
      path,
      `"${key}" must be an array of ${noun}, got ${JSON.stringify(value)}`,
    );
  }
  return value.map((element, index) => each(element, index));
}

/** `suppress`, with the array-shape gate it has always had. */
function parseSuppressList(value: unknown, path: string): readonly SuppressionEntry[] {
  return mapArrayKey(value, path, "suppress", "entries", (item, index) =>
    parseEntry(item, index, path),
  );
}

/**
 * `suppress-rule`, with the same shape gate and the same unknown-id sentence
 * the entries validate their `rule` field with: the canonical list is
 * {@link RULE_IDS}, and an element outside it exits 2 naming the element —
 * never a silent no-op policy.
 */
function parseDisabledRules(value: unknown, path: string): readonly RuleId[] {
  return mapArrayKey(value, path, "suppress-rule", "rule ids", (element, index) => {
    if (typeof element !== "string" || !KNOWN_RULE_IDS.includes(element)) {
      throw new ConfigError(
        path,
        `element ${index + 1} of "suppress-rule": unknown rule ${JSON.stringify(
          element ?? null,
        )} — expected one of ${RULE_IDS.join(", ")}`,
      );
    }
    return element as RuleId;
  });
}

/**
 * `themes`, with the same shape gate the other two keys have and the same
 * never-silently-ignored reason behind it: an element the tool could not read
 * as a theme NAME would otherwise be a theme the user believes is recognised
 * while its palette still folds into the base. Each element is the class name
 * (without the dot) that names a theme — a non-string, an empty string or a
 * whitespace-only one is an ERROR naming the element and what was found. A
 * duplicated name is harmless (the parser reads the set, and a name repeated
 * changes no meaning); a name that cannot spell one class (`"my.theme"`,
 * `"a b"`) is ACCEPTED here and simply never matches a subject, the same
 * honest no-op a selector-valued spelling would deserve — the key adds
 * recognition, it never mints a theme.
 */
function parseThemeNames(value: unknown, path: string): readonly string[] {
  return mapArrayKey(value, path, "themes", "theme names", (element, index) => {
    if (typeof element !== "string" || element.trim() === "") {
      throw new ConfigError(
        path,
        `element ${index + 1} of "themes": must be a non-empty theme name — the class name the theme stands for, not a selector — got ${JSON.stringify(
          element ?? null,
        )}`,
      );
    }
    return element;
  });
}

/**
 * `themeAttributes`: the attribute twin of {@link parseThemeNames}, with the
 * same never-silently-ignored discipline. Each element is the attribute NAME
 * whose value names a theme — `"data-md-color-scheme"`, not
 * `"[data-md-color-scheme]"`, not `"[data-md-color-scheme=slate]"` and not a
 * class: an element that does not read as a bare attribute name (letters,
 * digits, `-`, `_`; not starting with a digit or `-`) is an ERROR naming the
 * element, because a selector-shaped spelling the matcher can never find is a
 * user who believes a palette was audited when it was not. A duplicated name
 * is harmless.
 */
function parseThemeAttributeNames(value: unknown, path: string): readonly string[] {
  return mapArrayKey(value, path, "themeAttributes", "attribute names", (element, index) => {
    if (typeof element !== "string" || !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(element)) {
      throw new ConfigError(
        path,
        `element ${index + 1} of "themeAttributes": must be an attribute name — the bare name whose value names the theme, like "data-md-color-scheme", not a selector — got ${JSON.stringify(
          element ?? null,
        )}`,
      );
    }
    return element;
  });
}

/**
 * `consumers`: the array-shape gate and a per-element check that each is a
 * non-blank string. Whether the path EXISTS is not decided here — this parse
 * is pure — but by {@link readConsumers}, which the CLI runs before any report
 * prints and which names the element on a miss.
 */
function parseConsumers(value: unknown, path: string): readonly string[] {
  return mapArrayKey(value, path, "consumers", "file or directory paths", (element, index) => {
    if (typeof element !== "string" || element.trim() === "") {
      throw new ConfigError(
        path,
        `element ${index + 1} of "consumers": must be a non-blank path to a file or directory, relative to this config's directory, got ${JSON.stringify(
          element ?? null,
        )}`,
      );
    }
    return element;
  });
}

/**
 * `shared`: `consumers`' validation, for the sheets a layout co-loads — the
 * array-shape gate and a non-blank string per element, paths relative to the
 * config's directory. Whether a path exists, can be read and (for a
 * directory) holds any `*.css` is decided by {@link readShared}, which the CLI
 * runs before any report prints and which names the element on a miss.
 */
function parseShared(value: unknown, path: string): readonly string[] {
  return mapArrayKey(value, path, "shared", "file or directory paths", (element, index) => {
    if (typeof element !== "string" || element.trim() === "") {
      throw new ConfigError(
        path,
        `element ${index + 1} of "shared": must be a non-blank path to a stylesheet or a directory of them, relative to this config's directory, got ${JSON.stringify(
          element ?? null,
        )}`,
      );
    }
    return element;
  });
}

/**
 * `inline`: `consumers`' validation, for the page's own files whose inline
 * style surfaces establish declaration names — the array-shape gate and a
 * non-blank string per element, paths relative to the config's directory.
 * Whether a path exists, can be read and (for a directory) walks to any file
 * is decided by {@link readInline}, which the CLI runs before any report
 * prints and which names the element on a miss.
 */
function parseInline(value: unknown, path: string): readonly string[] {
  return mapArrayKey(value, path, "inline", "file or directory paths", (element, index) => {
    if (typeof element !== "string" || element.trim() === "") {
      throw new ConfigError(
        path,
        `element ${index + 1} of "inline": must be a non-blank path to a file or directory, relative to this config's directory, got ${JSON.stringify(
          element ?? null,
        )}`,
      );
    }
    return element;
  });
}

/**
 * `exclude`: `consumers`' validation and path semantics, for the other
 * direction — the array-shape gate and a non-blank string per element, paths
 * relative to the config's directory. Never silently ignored: a non-array or a
 * bad element exits 2 naming the key and element. Whether a path exists is NOT
 * checked (it may simply not have been built yet); the directory run names the
 * paths that matched nothing instead.
 */
function parseExclude(value: unknown, path: string): readonly string[] {
  return mapArrayKey(value, path, "exclude", "file or directory paths", (element, index) => {
    if (typeof element !== "string" || element.trim() === "") {
      throw new ConfigError(
        path,
        `element ${index + 1} of "exclude": must be a non-blank path to a file or directory, relative to this config's directory, got ${JSON.stringify(
          element ?? null,
        )}`,
      );
    }
    return element;
  });
}

function parseEntry(item: unknown, index: number, path: string): SuppressionEntry {
  const where = `entry ${index + 1} of "suppress"`;
  if (!isObject(item)) {
    throw new ConfigError(path, `${where} must be an object, got ${JSON.stringify(item)}`);
  }

  const allowed = ["rule", "token", "tokens", "theme", "file", "reason"];
  for (const key of Object.keys(item)) {
    if (!allowed.includes(key)) {
      throw new ConfigError(
        path,
        `${where}: unknown key "${key}" — expected "rule", "token", "tokens", "theme", "file", "reason". A key this package does not know would otherwise do nothing, silently.`,
      );
    }
  }

  const rule = item["rule"];
  if (typeof rule !== "string" || !KNOWN_RULE_IDS.includes(rule)) {
    throw new ConfigError(
      path,
      `${where}: unknown rule ${JSON.stringify(rule ?? null)} — expected one of ${RULE_IDS.join(", ")}`,
    );
  }

  // The token dimension, in one of two spellings. Carrying both is an error
  // for the same reason an unknown key is: two spellings of one dimension is
  // an ambiguity, and an ambiguity this package honoured would suppress by
  // whichever reading happened to be implemented.
  const rawToken = item["token"];
  const rawTokens = item["tokens"];
  if (rawToken !== undefined && rawTokens !== undefined) {
    throw new ConfigError(
      path,
      `${where}: "token" and "tokens" are two spellings of one dimension — an entry carries one or the other, never both`,
    );
  }

  let token: string | undefined;
  let tokens: readonly string[] | undefined;
  if (rawToken !== undefined) {
    if (typeof rawToken !== "string" || rawToken.length === 0) {
      throw new ConfigError(
        path,
        `${where}: "token" must be a non-empty string naming the token the finding carries, got ${JSON.stringify(rawToken ?? null)}`,
      );
    }
    token = rawToken;
  } else if (rawTokens !== undefined) {
    if (!Array.isArray(rawTokens) || rawTokens.length === 0) {
      // The empty array is rejected outright, not merely typed: under the
      // matcher's "the finding carries every name listed" reading, an empty
      // list is carried by EVERY finding — an entry that would suppress
      // everything while looking like it named nothing.
      throw new ConfigError(
        path,
        `${where}: "tokens" must be a non-empty array of token names — an empty array would match every finding, silently suppressing what was never judged`,
      );
    }
    if (rawTokens.some((t) => typeof t !== "string" || t.length === 0)) {
      throw new ConfigError(
        path,
        `${where}: "tokens" members must each be a non-empty string naming one token the finding carries, got ${JSON.stringify(rawTokens)}`,
      );
    }
    tokens = rawTokens as readonly string[];
  } else {
    // Neither spelling — the same error the scalar-only schema raised, so a
    // pre-`tokens` config validates byte-identically; the sentence now names
    // the array form as the other way to satisfy the requirement.
    throw new ConfigError(
      path,
      `${where}: "token" must be a non-empty string naming the token the finding carries, got null — an entry carries "token" (one name) or "tokens" (the set)`,
    );
  }

  const theme = item["theme"];
  if (theme !== undefined && (typeof theme !== "string" || theme.length === 0)) {
    throw new ConfigError(
      path,
      `${where}: "theme" must be a non-empty string naming the theme the finding was measured in, got ${JSON.stringify(theme ?? null)}`,
    );
  }

  const file = item["file"];
  if (file !== undefined) {
    if (typeof file !== "string" || file.length === 0) {
      throw new ConfigError(
        path,
        `${where}: "file" must be a non-empty string naming the stylesheet the judgement was recorded against, relative to this config's directory, got ${JSON.stringify(file ?? null)}`,
      );
    }
    if (isAbsolute(file)) {
      // Absolute is rejected, not merely resolved: the field's meaning is
      // "the file this judgement is about", and that meaning has to survive
      // the config moving between checkouts. An absolute path would bind the
      // judgement to one machine's directory layout — the same config would
      // suppress on one checkout and report on another.
      throw new ConfigError(
        path,
        `${where}: "file" must be a path relative to this config's directory — an absolute path (${JSON.stringify(file)}) would make the same config mean different things from different checkouts`,
      );
    }
  }

  const reason = item["reason"];
  if (typeof reason !== "string" || reason.trim().length === 0) {
    throw new ConfigError(
      path,
      `${where}: "reason" must be a non-empty string — the report quotes it, and a deliberate finding without a stated why is a suppression waiting to be forgotten`,
    );
  }

  // Only the keys the user wrote are carried — absence IS the unscoped
  // reading the matcher tests for, so an entry is never padded with nulls or
  // empty shapes that a reader (or a future key) could mistake for a scope.
  return {
    rule: rule as RuleId,
    reason,
    ...(token !== undefined ? { token } : {}),
    ...(tokens !== undefined ? { tokens } : {}),
    ...(theme !== undefined ? { theme } : {}),
    ...(file !== undefined ? { file } : {}),
  };
}
