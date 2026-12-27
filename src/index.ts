/**
 * themeguard — the resolver, the maths, and the nine rules.
 *
 * Two stages, kept apart on purpose:
 *
 *   - `parse.ts` / `resolve.ts` / `color.ts` produce DATA. They report what a
 *     stylesheet contains and what each token resolves to per theme, and pass
 *     no judgement: nothing there decides that two tokens holding one colour is
 *     a defect, or that an unreferenced token is dead.
 *   - `audit.ts` and `rules/` JUDGE that data, as pure functions over
 *     `resolveStylesheet`'s output. {@link audit} is the entry point and
 *     answers all nine of the README's questions in one pass, returning
 *     findings tagged `collision`, `dead-token`, `scale-collapse`,
 *     `family-consistency`, `unresolved-reference`, `cycle-reference`,
 *     `duplicate-declaration`, `unresolved-import` or `theme-partial-token`,
 *     plus the per-theme
 *     coverage inventory the fourth rule is measured over.
 *
 * ```ts
 * import { resolveCss, audit } from "themeguard";
 *
 * for (const finding of audit(resolveCss(css)).findings) {
 *   console.log(`[${finding.rule}] ${finding.message}`);
 * }
 * ```
 *
 * `resolveCss` audits TEXT — no base directory is known, so `@import`
 * statements are collected but not followed. A caller with a FILE — the usual
 * case, and the CLI's — loads the file's import closure instead, and the same
 * audit sees the one document CSS says the sheet is:
 *
 * ```ts
 * import { loadStylesheet, resolveStylesheet, audit } from "themeguard";
 *
 * const report = audit(resolveStylesheet(loadStylesheet("application.css")));
 * ```
 *
 * The same nine rules are also a command: `themeguard <file.css>` (see
 * `cli.ts`), which is I/O and presentation over exactly this `audit()` call and
 * adds no judgement of its own.
 */

export {
  audit,
  crossFileAims,
  skippedAims,
  siblingAims,
  themelessAims,
  closureOrigins,
  findingLinesIn,
  findingSiteCoordinates,
  matchesEntryIdentity,
  siteLineCovers,
  type AuditReport,
  type ConsumersReport,
  type SharedReport,
  type InlineReport,
  type AuditOptions,
  type CrossFileAim,
  type ThemelessAim,
  type SkippedAim,
  type SiblingAim,
  type IdentityTarget,
  type SiteCoordinate,
  type SuppressedFinding,
  type SiteScopedSuppressionEntry,
  type PolicySuppressedFinding,
  type PolicySuppressedSkipped,
} from "./audit.js";

export type { SuppressionEntry, ConfigDocument } from "./config.js";
export { readConsumers, consumerNames, type ConsumerSource } from "./consumers.js";
export { readShared, type SharedFile } from "./shared.js";
export { readInline, inlineStyleNames, type InlineSource } from "./inline.js";
export { rgbWrappedNames, wrapperUses } from "./rgb-wrapper.js";

export {
  sortFindings,
  positionClause,
  citeSite,
  citeSiteList,
  siteFromToken,
  THEMELESS_RULES,
  type Finding,
  type FindingSite,
  type RuleId,
} from "./rules/finding.js";

export { collisionRule } from "./rules/collision.js";
export { deadTokenRule } from "./rules/dead-token.js";
export { unresolvedReferenceRule } from "./rules/unresolved-reference.js";
export { unresolvedImportRule } from "./rules/unresolved-import.js";
export { cycleReferenceRule } from "./rules/cycle-reference.js";
export { duplicateDeclarationRule } from "./rules/duplicate-declaration.js";
export { themePartialTokenRule } from "./rules/theme-partial-token.js";
export {
  scaleCollapseRule,
  VISIBLE_STEP_LSTAR,
  type ScaleCollapseResult,
  type SkippedPair,
  type SkipReason,
  type SiblingScope,
} from "./rules/scale-collapse.js";
export {
  coverageReport,
  familyConsistencyRule,
  type CoverageEntry,
  type CoverageStatus,
  type ThemeCoverage,
} from "./rules/coverage.js";
export {
  unreadColorsReport,
  unreadColorSyntax,
  themeTokenTotals,
  type UnreadColor,
  type UnreadColorTotals,
} from "./rules/unread-colors.js";
export {
  TokenNames,
  STATE_SUFFIXES,
  type StatePair,
  type StateSuffix,
} from "./rules/tokens.js";

export {
  parseColor,
  parseHslTriple,
  parseRgbTriple,
  parseTokenColor,
  fromHsl,
  rgba,
  over,
  relativeLuminance,
  lstar,
  deltaLstar,
  contrastRatio,
  isTranslucent,
  toHex,
  toCss,
  TranslucentColorError,
  type Color,
} from "./color.js";

export {
  classAttributeCompoundPaletteSelectors,
  descendantPaletteThemes,
  multiClassPaletteSelectors,
  operatorAttributePalettes,
  parseStylesheet,
  registeredInitialValues,
  rootStatePaletteSelectors,
  unrecognisedAttributeTheme,
  unrecognisedAttributeThemes,
  unrecognisedClassTheme,
  unrecognisedClassThemes,
  type OperatorAttributePalette,
  type Declaration,
  type Reference,
  type Registration,
  type RegisteredInitial,
  type ParseOptions,
  type Scope,
  type ScopeKind,
  type Stylesheet,
  type SharedContext,
  type InlineContext,
  type StylesheetImport,
  type UnresolvedImport,
  type UnparsedRegion,
} from "./parse.js";

export { loadStylesheet, StyleBlockError, type LoadOptions } from "./load.js";
export { extractStyleBlocks, HOST_EXTENSIONS, type StyleBlocks } from "./styleblocks.js";

export {
  resolveCss,
  resolveStylesheet,
  type ResolveOptions,
  ROOT_THEME,
  type ResolvedStylesheet,
  type ResolvedToken,
  type RegisteredToken,
  type ThemeAbsence,
  type TokenKind,
  type TokenOrigin,
  type ValueGroup,
} from "./resolve.js";
