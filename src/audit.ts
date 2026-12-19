/**
 * The audit entry point — the nine rules over one resolved stylesheet.
 *
 * This is the stage the resolver's docstring promises: `resolve.ts` produces
 * DATA and passes no judgement, and `audit()` is where the judging happens.
 * Every rule is a pure function of `resolveStylesheet`'s output. No browser, no
 * DOM, no second parse of the source, no regex rule over the raw CSS — the
 * roadmap's own record of a source-walking implementation (953 phantom nodes, a
 * 5× compositing error) is why.
 *
 * ```ts
 * import { resolveCss, audit } from "themeguard";
 *
 * const report = audit(resolveCss(css));
 * for (const finding of report.findings) console.log(finding.message);
 * ```
 *
 * The nine questions, and where each is argued:
 *
 * | rule id | question | module |
 * |---|---|---|
 * | `collision` | two roles hold byte-identical colours in a theme | `rules/collision.ts` |
 * | `dead-token` | declared, and no `var()` references it | `rules/dead-token.ts` |
 * | `scale-collapse` | a state, or the next text tier, is under ΔL* 4 from its resting value | `rules/scale-collapse.ts` |
 * | `family-consistency` | a theme inherits a token whose family its own declarations tune | `rules/coverage.ts` |
 * | `unresolved-reference` | a `var()` names a property no scope declares | `rules/unresolved-reference.ts` |
 * | `cycle-reference` | a `var()` chain returns to a name already on it | `rules/cycle-reference.ts` |
 * | `duplicate-declaration` | one name is declared twice in one scope — or in a media and a named-selector spelling of one theme — with differing values | `rules/duplicate-declaration.ts` |
 * | `unresolved-import` | a relative `@import` edge the loader could not follow | `rules/unresolved-import.ts` |
 * | `theme-partial-token` | a token one theme declares never reaches a view whose chains break on it | `rules/theme-partial-token.ts` |
 *
 * Alongside the findings, `coverage` carries the fact inventory rule 4 is
 * measured over — per theme, every base-theme token marked overridden or
 * inherited, colour vs non-colour. It is a listing, not a judgement: wholly
 * inherited families are normal, and only the mixed shape above is a finding.
 *
 * `audit(resolved)` is the whole contract for a caller with no opinion. A caller
 * who DOES have one — a user who has looked at a finding and declared it
 * deliberate — passes `suppressions`, and matching findings move from
 * `findings` to the report's `suppressed` leg with their reason attached.
 * The complement is reported alongside: declared entries that matched nothing
 * are carried on `unmatchedSuppressions` — counted, named, still not an
 * error — so a recorded judgement whose defect is gone can announce that
 * instead of going silent.
 * Suppression is a post-audit, explicit, structured declaration (rule id +
 * token dimension, optionally scoped to the theme and the exact token set the
 * finding was measured over — never message scraping): it filters a finished
 * report and edits no rule, so every rule module stays a pure function of the
 * resolver's data. An entry may additionally carry its SITE (`line`), the
 * shape an in-source `themeguard-ignore` directive arrives in — the judgement
 * bound to the position it was recorded at, so the config stays the
 * project-level mechanism and the directive its site-level complement. It may
 * equally carry a FILE SCOPE (`file`), naming the stylesheet the judgement
 * was recorded against — the config's answer to a directory that shares one
 * ledger among sibling stylesheets, where an unscoped judgement would
 * otherwise govern every file beside it.
 *
 * Each module's docstring carries its judgement heuristics and — more usefully
 * — what it deliberately does NOT report, because for every rule the raw
 * data contains far more candidates than there are defects, and the filtering
 * is the rule.
 */

import type { ResolvedStylesheet } from "./resolve.js";
import type { SuppressionEntry } from "./config.js";
import { collisionRule } from "./rules/collision.js";
import {
  coverageReport,
  familyConsistencyRule,
  type ThemeCoverage,
} from "./rules/coverage.js";
import { unreadColorsReport, type UnreadColor } from "./rules/unread-colors.js";
import { deadTokenAnalysis } from "./rules/dead-token.js";
import type { ConsumerSource } from "./consumers.js";
import { cycleReferenceRule } from "./rules/cycle-reference.js";
import { duplicateDeclarationRule } from "./rules/duplicate-declaration.js";
import { unresolvedReferenceRule } from "./rules/unresolved-reference.js";
import { unresolvedImportRule } from "./rules/unresolved-import.js";
import { themePartialTokenRule } from "./rules/theme-partial-token.js";
import { scaleCollapseRule, type SkippedPair, type SkipReason } from "./rules/scale-collapse.js";
import {
  citeSite as citeSiteFromFinding,
  RULE_IDS,
  sortFindings,
  THEMELESS_RULES,
  type Finding,
  type RuleId,
} from "./rules/finding.js";
import { TokenNames } from "./rules/tokens.js";

export interface AuditReport {
  /** Every finding, sorted rule → theme → tokens. */
  readonly findings: readonly Finding[];
  /** Findings per rule id. Every rule id is present, `0` included. */
  readonly countsByRule: Readonly<Record<RuleId, number>>;
  /**
   * Pairs rule 3 could not measure, each naming WHICH silence it is:
   * `translucent` (no lightness until it is composited, and themeguard never
   * invents a backdrop), `not-a-color` (both members resolve, at least one to
   * a non-colour), `absent` (a member is not in this theme's view at all —
   * the row then names the sibling theme that declares it) or `unresolvable`
   * (a `var()` chain found nothing, or came back around). Reported so the
   * silence is countable rather than looking like a pass, and split so a row
   * does not assert something about a value the view has none of. A rule the
   * project's policy turned off does not report here: its skipped pairs are
   * on {@link AuditReport.skippedDisabled}, the channel's counted set-aside.
   */
  readonly skipped: readonly SkippedPair[];
  /**
   * The skipped pairs the project's RULE POLICY set aside — the
   * `suppress-rule` key named the rule they were reported under. The skipped
   * channel is `AuditReport`'s second output leg beside `findings`, and the
   * policy partitions both: a rule turned off whole stops reporting into
   * EITHER channel, so its skipped pairs leave `skipped` exactly as its
   * findings leave `findings`, and land here — whole, in reading order,
   * under the same counted-not-silent discipline — instead of printing
   * beside the kept pairs while `suppressedDisabled` asserted the rule
   * silent. `scale-collapse` is the only rule with a skipped channel (every
   * other rule returns `Finding[]` and is fully partitioned by the findings
   * loop), so the set-aside names that one rule; a second producer would
   * extend this loop, not invent a new leg. Each row carries the policy's
   * own marker as its `reason`, verbatim and the same for every row — the
   * policy names rules, not prose — while the pair's own `reason` (WHICH
   * silence it is) stays nested inside, untouched. Empty on the one-arg call
   * and under a config that names no rule.
   */
  readonly skippedDisabled: readonly PolicySuppressedSkipped[];
  /**
   * Findings the caller declared deliberate via `AuditOptions.suppressions` —
   * each carried whole, with the user's reason, under the same
   * counted-not-silent discipline as `skipped`: a suppression is a recorded
   * judgement, never a silent drop. Empty on the one-arg call.
   */
  readonly suppressed: readonly SuppressedFinding[];
  /**
   * The declared suppressions that matched NO finding — the complement of
   * `suppressed`, in declaration order (config entries first, then
   * directives, exactly the order the caller's array carried). Suppression is
   * a standing ledger of exceptions, and before this leg nothing ever told a
   * reader that one of its entries had outlived the defect it was written
   * about: nothing matched, so nothing printed, and a config carrying dead
   * judgements was byte-indistinguishable from no config at all. Reported
   * under the same counted-not-silent discipline as `skipped` and
   * `suppressed` — hygiene, never a defect in the stylesheet, and it never
   * moves the exit code (the exit stays the unsuppressed-findings question).
   * The report cannot tell an EXPIRED judgement — the defect was fixed, the
   * entry should be retired — from a MIS-AIMED one that never matched
   * anything real — in the general case. It carries both and, for an entry
   * WITHOUT a declared file scope, names neither — the CLI's prose for this
   * section says so rather than pretending to know. An entry that DOES name
   * its file (a {@link FileScopedSuppressionEntry}, the `file` field
   * resolved) is a third, knowable case: it matched nothing HERE because it
   * aims at another stylesheet, and the entry itself says which — so this
   * leg carries the judgement whole, with its `file` spelling, and the CLI's
   * prose carves that case out of the retirement advice instead of pretending
   * the dichotomy still covers it. A FOURTH knowable case, since 0.1.24: an
   * entry carrying a SITE whose rule and tokens match a live finding every one
   * of whose sites lives in ANOTHER file of the closure. There too both
   * readings are false — the defect prints in the same report, and the entry
   * did aim at a finding that exists, one `@import` edge away — and the entry
   * is one file move from working. This leg carries the judgement whole,
   * exactly as before; the derivation that names the aim is
   * {@link crossFileAims}, which reads a FINISHED report and is consulted by
   * nothing that suppresses. A FIFTH knowable case, since 0.1.26: an entry
   * whose `theme` scope names a rule that measures STYLESHEET-WIDE — five of
   * the nine push `theme: null` by construction — so the theme conjunct is
   * not a miss but a structurally DEAD scope: no finding of that rule in any
   * file or any run ever carries a theme. There both readings are false too
   * — the defect prints above, and the entry did aim at a finding that exists
   * — and the entry is ONE KEY DELETION from working. The derivation that
   * names it is {@link themelessAims}, on the same reads-a-finished-report,
   * suppresses-nothing footing. (An entry whose `file` scope names ANOTHER
   * stylesheet is outside the arm: the theme would not be its only dead
   * conjunct, so the derivation declines it whole — see there. A scope naming
   * the audited stylesheet itself is not a second dead conjunct and earns the
   * clause.)
   */
  readonly unmatchedSuppressions: readonly AnySuppressionEntry[];
  /**
   * Findings the project's own RULE POLICY set aside — the rule each was
   * reported under is named in `AuditOptions.disabledRules`, the config's
   * `suppress-rule` key. The complement of the per-finding ledger: an entry
   * judges ONE finding, and no list of entries can say "we have looked at
   * this RULE for this project and judged it not-a-defect" — the answer is
   * wholesale, and one entry per finding is one entry per regeneration of
   * every generated sheet the rule fires on. A disabled rule's findings never
   * reach `findings`, never reach the per-entry match, and never reach the
   * counts — the rule's `countsByRule` entry reads `0`, the key stays — and
   * land here instead, in reading order, under the same counted-not-silent
   * discipline as `suppressed`: a policy that silenced a rule silently would
   * be a silence reading as a pass. Each row carries the finding whole and
   * the policy's own reason, verbatim and the same for every row — the policy
   * names rules, not prose. Empty on the one-arg call and under a config
   * that names no rule, which is the byte-identical-before-0.1.27 case.
   */
  readonly suppressedDisabled: readonly PolicySuppressedFinding[];
  /**
   * Per theme, every base-theme token marked `overridden` or `inherited`, with
   * the kind each theme's copy resolves to. A fact inventory, never a
   * judgement: a wholly inherited family is normal (theme-independent tokens
   * have no override by design), and the finding that names the MIXED shape —
   * a theme inheriting one member of a family it otherwise tunes — lives in
   * `findings` under `family-consistency`. Printed by the CLI as an
   * informational section; it never moves the exit code.
   */
  readonly coverage: readonly ThemeCoverage[];
  /**
   * The `non-color` tokens, per theme, whose value is colour-valued syntax the
   * colour rules do not read (`color-mix()` the colour parser declines, a
   * `light-dark()` whose chosen arm does not resolve to a colour, relative colour
   * that is not evaluated (hwb/lab/lch/`color()`, an unresolved origin, a
   * `var()` / `none` / non-calc function in a channel slot),
   * `color()` in a non-sRGB space, `currentColor`, system colours) — the
   * omission made visible. A whole-value `light-dark()` whose chosen arm
   * resolves is evaluated per theme by the resolver and drops out, the way a
   * readable `color-mix()` does. A fact inventory under the `skipped` /
   * `coverage` precedent: always present, an EMPTY array (not absent) when
   * nothing was left out, and never an exit code. Appended after `coverage` so
   * no existing key moves in the report object's insertion order.
   */
  readonly unreadColors: readonly UnreadColor[];
  /**
   * What the config's `consumers` key contributed to `dead-token`: each file
   * read (sorted), the distinct `--names` it uses, and how many tokens it
   * credited — judged names no `var()` in the stylesheet references that the
   * file names, i.e. the findings it took away. `credited` / `creditedTokens`
   * are the union over every file. ABSENT (not empty) unless
   * {@link AuditOptions.consumers} was passed, so a report without the key is
   * byte-identical to before it existed; appended last so no existing key
   * moves in the insertion order `--json` preserves.
   */
  readonly consumers?: ConsumersReport;
  /**
   * The co-loaded sheets the config's `shared` key contributed as read-only
   * context: each sheet read (sorted) and how many distinct custom-property
   * names it declares. ABSENT (not empty) unless the loader read at least one
   * shared sheet — a config without the key, or one naming only the audited
   * file itself, is byte-identical to before the key existed. Appended after
   * `consumers`, so no existing key moves in the insertion order `--json`
   * preserves.
   */
  readonly shared?: SharedReport;
  /**
   * The page's own inline style surfaces credited into this audit — the
   * config's `inline` key's files, and, when the entry is a host file, the
   * entry's own markup (`loadStylesheet` reads it from the raw text the
   * extraction blanks): each file read (sorted) and the distinct names its
   * `style="…"` attributes
   * and `setProperty` literals establish, plus the distinct union over every
   * file. ABSENT (not empty) unless the loader read at least one inline
   * surface — a config without the key, and a non-host entry, is byte-identical
   * to before the credit existed. Appended after `shared`, so no existing key
   * moves in the insertion order `--json` preserves.
   */
  readonly inline?: InlineReport;
}

/** The `inline` leg of an {@link AuditReport}. */
export interface InlineReport {
  readonly files: readonly {
    readonly path: string;
    /** The distinct names this file's style attributes and `setProperty` literals establish, sorted. */
    readonly names: readonly string[];
  }[];
  /** Distinct names credited across every inline file, sorted. */
  readonly names: readonly string[];
}

/** The `shared` leg of an {@link AuditReport}. */
export interface SharedReport {
  readonly files: readonly {
    readonly path: string;
    /** Distinct custom-property names the sheet (and what it imports) declares. */
    readonly names: number;
  }[];
  /** Distinct names declared across every shared sheet. */
  readonly names: number;
}

/** The `consumers` leg of an {@link AuditReport}. */
export interface ConsumersReport {
  readonly files: readonly {
    readonly path: string;
    /** Distinct `--names` the file uses through `var(--name`. */
    readonly names: number;
    /** Tokens `dead-token` would otherwise have reported that this file names. */
    readonly credited: number;
  }[];
  /** Distinct `--names` over all files. */
  readonly names: number;
  /** Tokens credited by at least one file. */
  readonly credited: number;
  /** Those tokens, sorted. */
  readonly creditedTokens: readonly string[];
}

/**
 * What a caller may declare about the findings before the report is shaped.
 * Omitted entirely by the one-arg call, which behaves exactly as it always
 * has — this parameter is additive, and library consumers are unaffected.
 */
export interface AuditOptions {
  /**
   * Findings to suppress, as STRUCTURED declarations — a rule id and a token
   * dimension (the scalar `token`, or the `tokens` set) matched against the
   * finding's own fields, never message scraping, plus an optional `theme`
   * scope that narrows the entry to findings measured in that one theme. A
   * finding matching any entry moves from `findings` to `suppressed` with the
   * entry's reason; its absence from the counts is the user's recorded
   * judgement, and the report still names it. When several entries match one
   * finding, the first in the list supplies the reason.
   *
   * An entry may also carry a SITE — `line` and `source`, and for a
   * directive scanned from an imported closure member its `origin`, the
   * shape {@link SiteScopedSuppressionEntry} — which is how an in-source
   * `themeguard-ignore` directive participates: the entry then matches only
   * findings living at the directive's own position in its own file (an
   * entry-file directive carries no origin and matches entry-file sites), so
   * the judgement is bound to its site by construction. A config entry never
   * carries one, and config entries behave byte-identically to before this
   * dimension existed.
   *
   * An entry may also carry a FILE SCOPE — `file`, naming the stylesheet the
   * judgement was recorded against. The CLI resolves the spelling against the
   * config's directory and passes the audited ENTRY stylesheet as
   * {@link AuditOptions.stylesheet}; the entry then matches only findings
   * reported for that one stylesheet, so a judgement written for one member
   * of a directory that shares one config never silences its siblings'
   * questions. The scope is the audited ENTRY stylesheet — the unit the
   * invocation asked about — so whatever that unit covers, a matching entry
   * governs. An entry without `file` matches every stylesheet the config
   * governs, exactly the behaviour before this dimension existed.
   *
   * The complement is reported too: a declared entry that matches NO finding
   * moves nothing and stays an error-free no-op, and is carried on the
   * report's `unmatchedSuppressions` leg — counted and named, never an
   * error — so a judgement that has outlived its defect can say so instead
   * of going silent.
   */
  readonly suppressions?: readonly AnySuppressionEntry[];

  /**
   * The stylesheet being audited, normalized the same way the CLI normalizes
   * an entry's resolved `file` (`path.resolve`). Optional and additive: a
   * caller that omits it gets today's semantics for every entry — except
   * that an entry declaring a `file` scope cannot claim a match against a
   * stylesheet the audit was never told about, so such an entry matches
   * nothing and lands on `unmatchedSuppressions`, which is the honest
   * reading: the entry claims a file the report does not cover. Omitted by
   * the one-arg call.
   */
  readonly stylesheet?: string;

  /**
   * Rule ids the project policy has turned OFF — the config's `suppress-rule`
   * key, already validated against the known rule ids by config's parser. A
   * finding reported by a disabled rule never reaches `findings`, never
   * reaches the per-entry match below (the policy check precedes it — a
   * disabled rule's findings are not available for an entry to claim), and
   * never reaches the counts: its `countsByRule` entry reads `0`, the key
   * stays. The findings land whole on the report's `suppressedDisabled` leg,
   * under the same counted-not-silent discipline as `suppressed`. The same
   * partition covers the report's SECOND output channel: a rule turned off
   * whole stops reporting into `skipped` too, and its skipped pairs land
   * whole on `skippedDisabled` instead of printing beside the kept pairs —
   * `scale-collapse` is the only rule with that channel, so the leg's rows
   * all name it. Optional and additive: a caller that omits it — the one-arg
   * call included — gets today's behaviour for every rule, byte-identically,
   * and no rule is off.
   */
  readonly disabledRules?: readonly RuleId[];

  /**
   * The files the config's `consumers` key named, already read (see
   * `readConsumers`). Their `var(--name` uses count as uses for `dead-token`
   * ONLY — no other rule sees them — and the report gains a `consumers` leg.
   * Omitted: today's behaviour, byte-identically, and no such leg.
   */
  readonly consumers?: readonly ConsumerSource[];
}

/**
 * WHERE a site-scoped suppression was recorded — the half a config entry
 * never carries. `line` is the directive comment's own 1-based line and the
 * only half matching reads; `source` is the `file:line` provenance the
 * report's `suppressed` section prints, so a run that exits 0 says where each
 * in-source judgement lives.
 */
export interface SuppressionSite {
  readonly line: number;
  readonly source: string;
  /**
   * The file the directive was scanned from, relative to the audit's ENTRY
   * file — the same spelling a {@link FindingSite} origin writes. Absent for
   * an entry-file directive, which matches no-origin sites exactly as it
   * always has; present for an imported closure member's directive, which
   * matches only the sites of ITS OWN file. The conjunct is what makes a
   * site-scoped judgement exact across a closure: line numbers restart per
   * file, so the origin — never the bare line — is what keeps an entry-file
   * directive from silencing a finding spliced in from a member whose line
   * merely coincides, and what lets a member's own directive silence exactly
   * the finding it was written against.
   */
  readonly origin?: string;
}

/**
 * A suppression entry that carries its site — an in-source
 * `themeguard-ignore` directive, scanned by `directives.ts`. Structurally a
 * config entry (rule id, token dimension, reason), so it merges into
 * `suppressions` at the one seam the CLI already had, with the site as the
 * added conjunct that keeps the judgement where the code is.
 */
export type SiteScopedSuppressionEntry = SuppressionEntry & SuppressionSite;

/**
 * WHERE a file-scoped suppression aims — the half the CLI computes and the
 * config never stores. A config entry's `file` is the stylesheet it was
 * recorded against, RELATIVE to the config's own directory; before matching,
 * the CLI resolves that spelling against the config's directory into this
 * absolute, normalized annotation — the same additive treatment
 * {@link SuppressionSite} gives a directive. `fileResolved` is the only half
 * matching reads; the entry's own `file` keeps the spelling the user wrote,
 * which is what the report's ` [file: …]` clause prints.
 */
export interface SuppressionFileScope {
  /** The entry's `file`, resolved against the config's directory. */
  readonly fileResolved: string;
  /**
   * REPORTING ONLY — matching never reads this. `true` when the resolved
   * scope lies OUTSIDE the config's governed subtree (its own directory and
   * below): the config's reach begins where the config sits, so no
   * stylesheet any run of this config audits can make the entry match. The
   * report's `unmatched` section uses the annotation to say that instead of
   * offering retirement advice about a sibling that cannot exist. Absent —
   * the key is not carried at all — for every in-subtree scope, which keeps
   * the annotation off every entry whose aim the config can honour.
   */
  readonly fileBeyondConfigHome?: true;
}

/**
 * A suppression entry that carries its resolved file scope — a config entry
 * naming the stylesheet it was recorded against, annotated by the CLI at the
 * merge seam. Structurally a config entry (rule id, token dimension, the
 * `file` spelling), so it merges into `suppressions` at the one seam the CLI
 * already had, with the resolved path as the added conjunct that keeps the
 * judgement on the file it was recorded against. An entry without the field
 * — config or directive — is untouched, and behaves byte-identically to
 * before this dimension existed.
 */
export type FileScopedSuppressionEntry = SuppressionEntry & SuppressionFileScope;

/**
 * Every shape a suppression entry can take: unscoped, site-scoped or
 * file-scoped. Spell the family through this alias so widening it is a
 * one-line edit.
 */
export type AnySuppressionEntry = SuppressionEntry | SiteScopedSuppressionEntry | FileScopedSuppressionEntry;

/**
 * A finding the caller has declared deliberate: the finding itself, kept
 * whole so the reader can still check the measurement it was reported with,
 * and the reason the user gave for setting it aside. The matching entry is
 * carried too, so a reader — the CLI's `suppressed` section in particular —
 * can see the scope the entry declared rather than only that one matched.
 */
export interface SuppressedFinding {
  readonly finding: Finding;
  /** The user's reason, verbatim — quoted in the CLI's `suppressed` section. */
  readonly reason: string;
  /**
   * The entry that matched, whole — its declared `theme`/`tokens`/`file`
   * scope included, and for a directive-sourced entry the site it was
   * recorded at.
   */
  readonly entry: AnySuppressionEntry;
}

/**
 * A finding the project's RULE POLICY set aside: the finding itself, kept
 * whole so the reader can still check the measurement it was reported with,
 * and the disabled rule it was reported under. There is deliberately no user
 * reason on this row — the policy names rules, not prose — and no matching
 * entry, because no entry matched: the policy check ran BEFORE the per-entry
 * match, and the finding never reached it. The `reason` is the policy's own,
 * verbatim and the same for every row the policy covers.
 */
export interface PolicySuppressedFinding {
  readonly finding: Finding;
  /** The disabled rule the finding was reported under — the id `suppress-rule` named. */
  readonly rule: RuleId;
  /**
   * The policy's reason, verbatim — the marker the CLI prints where the
   * `suppressed` section quotes a user's reason. One constant, because the
   * judgement being recorded is about the RULE, and it is the same judgement
   * for every finding the rule reported.
   */
  readonly reason: string;
}

/**
 * A skipped pair the project's RULE POLICY set aside: the pair itself, kept
 * whole — its own `reason` (WHICH silence it is: translucent / not-a-color /
 * absent / unresolvable) and its `declaredIn` sibling scopes included — and
 * the disabled rule it was reported under. There is deliberately no user
 * reason on this row, for the same reason {@link PolicySuppressedFinding}
 * carries none: the policy names rules, not prose, and the judgement it
 * records is about the RULE, the same for every row it covers. The two rows
 * are sibling shapes rather than one union because the two channels answer
 * different questions — a finding is a defect held back, a skipped pair is a
 * measurement never taken — and a consumer reading one leg should not have
 * to branch to know which question each row answers.
 */
export interface PolicySuppressedSkipped {
  /** The pair the policy set aside, whole. */
  readonly skipped: SkippedPair;
  /** The disabled rule the pair was reported under — the id `suppress-rule` named. */
  readonly rule: RuleId;
  /**
   * The policy's reason, verbatim — the marker the CLI prints where the
   * `skipped` section's kept rows print the pair's own skip reason. One
   * constant, because the judgement being recorded is about the RULE.
   */
  readonly reason: string;
}

/**
 * WHERE a finding sits, in the one coordinate suppression matching reads: a
 * line plus the closure file it belongs to (`origin` absent for an entry-file
 * site, exactly as {@link import("./rules/finding").FindingSite} spells it).
 *
 * A structural subset of `FindingSite` rather than an alias of it: the sites a
 * rule PUBLISHES carry the token name too, and the sites
 * {@link findingSiteCoordinates} recovers from an `evidence` citation string
 * cannot — the string spells a position, never a name. Matching reads only the
 * position, so this is the widest type that is honest about both sources.
 */
export interface SiteCoordinate {
  readonly line: number;
  readonly origin?: string;
}

/**
 * Every position a finding can be judged AT, across the whole closure — the
 * union {@link findingLinesIn} then filters down to one file.
 *
 * Two sources. Every rule in the library publishes `sites` as data and they
 * are returned as they stand. The `evidence` citation strings
 * (`evidence.declaredIn` in `":root:4"` shape, or `evidence.usedIn` for
 * `unresolved-reference`, whose positions are USE sites) remain a fallback for
 * a finding that carries no `sites` — a future rule, or a hand-built finding —
 * so that case still gains a location dimension for suppression without
 * asking the rule to change; a directive annotating the declaration that
 * holds a dangling `var()` is a judgement at the site the finding lives at,
 * exactly as it is for a declaration site.
 *
 * Both citation spellings put the line last and differ only in what precedes
 * it — an imported site cites its file (`tokens.css:4`), an entry site its
 * selector (`:root:4`) — so ONE read serves both: the prefix is an ORIGIN when
 * `knownOrigins` holds it and a selector otherwise, in which case the site is
 * an entry-file one and carries no origin. The classification is exact rather
 * than a shape guess, because the origins come from the sheet the finding was
 * measured over.
 *
 * @param finding the finding whose positions to recover.
 * @param knownOrigins every closure file the audited sheet spliced content
 *   from — the set that tells an origin prefix from a selector prefix.
 */
export function findingSiteCoordinates(
  finding: Finding,
  knownOrigins: ReadonlySet<string>,
): readonly SiteCoordinate[] {
  if (finding.sites !== undefined) return finding.sites;
  const declared: unknown = finding.evidence["declaredIn"] ?? finding.evidence["usedIn"];
  if (!Array.isArray(declared)) return [];
  const sites: SiteCoordinate[] = [];
  for (const entry of declared as readonly unknown[]) {
    const text = String(entry);
    const at = /:(\d+)$/.exec(text);
    if (at === null) continue;
    const prefix = text.slice(0, text.length - at[0].length);
    sites.push(
      knownOrigins.has(prefix) ? { line: Number(at[1]), origin: prefix } : { line: Number(at[1]) },
    );
  }
  return sites;
}

/**
 * Every closure file the resolved sheet spliced content from — the set
 * {@link findingSiteCoordinates} reads an `origin:line` citation against.
 *
 * Derived from the sheet rather than guessed from the citation's shape: a
 * selector prefix and a file prefix are both "text before the last colon", and
 * only the sheet knows which spellings are files.
 */
export function closureOrigins(resolved: ResolvedStylesheet): ReadonlySet<string> {
  const origins = new Set<string>();
  for (const s of resolved.stylesheet.scopes) if (s.origin !== undefined) origins.add(s.origin);
  for (const r of resolved.stylesheet.references) if (r.origin !== undefined) origins.add(r.origin);
  return origins;
}

/**
 * The finding's position lines in the coordinate ONE directive can match:
 * `origin` is the directive's own file, and the answer is that file's lines —
 * no-origin sites for an entry-file directive, the named file's sites for a
 * closure member's directive. Line numbers restart per file, so the ORIGIN is
 * the coordinate that makes the two readings disjoint: an entry-file directive
 * cannot reach a site spliced in from a member, and a member's directive cannot
 * reach the entry or another member — the fence that keeps a coinciding line
 * from silencing a splice is equality here, never a blanket skip.
 *
 * EMPTY has a precise meaning, and it is the one the CLI's cross-file
 * diagnosis reads: this finding has NO site in the named file at all, which is
 * a different miss from a site in that file at a line the directive does not
 * cover. Hoisted to module level and exported for exactly that reader — the
 * diagnosis must ask this function, never re-derive a twin of it that could
 * drift out of agreement with what actually suppresses.
 *
 * @param finding the finding whose positions to read.
 * @param origin the directive's own file; `undefined` for an entry-file one.
 * @param knownOrigins see {@link findingSiteCoordinates}.
 */
export function findingLinesIn(
  finding: Finding,
  origin: string | undefined,
  knownOrigins: ReadonlySet<string>,
): readonly number[] {
  return findingSiteCoordinates(finding, knownOrigins)
    .filter((s) => s.origin === origin)
    .map((s) => s.line);
}

/**
 * Whether a site-scoped entry's SITE conjunct covers a given line — the two
 * industry placements, and the direction is load-bearing: a directive sits ON
 * the judged declaration (a trailing comment) or ONE LINE ABOVE it (a
 * standalone comment on the preceding line), never below.
 *
 * Exported beside {@link findingLinesIn} for the same reason: the CLI's
 * cross-file diagnosis distinguishes "no site in your file" from "a site in
 * your file your line does not cover", and it must decide the second half with
 * the predicate that actually suppresses.
 */
export function siteLineCovers(entryLine: number, line: number): boolean {
  return line === entryLine || line === entryLine + 1;
}

/**
 * The three finding dimensions the identity conjuncts read — a structural
 * subset of `Finding` rather than the full shape, the same move
 * {@link SiteCoordinate} made for the site reader.
 *
 * The skipped channel is the parameter's second caller: a `SkippedPair` is not
 * a finding — it carries no `message` and no `evidence` — but its identity
 * halves are exactly these three dimensions, and the kept-skipped diagnosis
 * must ask the SAME predicate through a one-line adapter literal, never a
 * re-derived twin. Matching reads only these three, so this is the widest type
 * that is honest about both callers. Widening the parameter is a TYPE change
 * only: the body below is byte-identical, every `Finding` satisfies the subset
 * structurally, and no call site moves.
 */
export interface IdentityTarget {
  readonly rule: RuleId;
  readonly theme: string | null;
  readonly tokens: readonly string[];
}

/**
 * Whether an entry's IDENTITY conjuncts — everything except its site — match a
 * finding: the rule, the theme scope when it names one, and the token
 * dimension (the scalar `token` when the finding carries that ONE name, or the
 * `tokens` set when the finding carries EVERY name listed, the precision a
 * collision PAIR needs).
 *
 * Split out of {@link matchesEntry} so the CLI's cross-file diagnosis can ask
 * the identity question ALONE — "is this judgement about a finding that
 * exists?" — with the same includes-semantics that suppresses, rather than a
 * re-derived twin. Asking it alone is a DIAGNOSIS and never a suppression: the
 * site conjunct is what suppresses, and it is not in here.
 *
 * The finding parameter is {@link IdentityTarget}, the structural subset the
 * conjuncts read — so the skipped-pair adapter ({@link skippedAims}) feeds the
 * SAME predicate the findings do, and the two answers cannot drift.
 */
export function matchesEntryIdentity(
  entry: AnySuppressionEntry,
  finding: IdentityTarget,
): boolean {
  if (entry.rule !== finding.rule) return false;
  if (entry.theme !== undefined && entry.theme !== finding.theme) return false;
  const named = entry.tokens ?? (entry.token !== undefined ? [entry.token] : undefined);
  return named === undefined || named.every((name) => finding.tokens.includes(name));
}

/**
 * WHERE an entry's file scope aims — the one-line read every file-scope
 * comparison shares: `fileResolved` when the CLI has resolved one onto the
 * entry, the entry's own spelling otherwise.
 *
 * Split out of {@link audit}'s file conjunct so the conjunct and the aim
 * derivations read the scope through ONE named read rather than a
 * hand-pasted expression each: five copies (the conjunct, the
 * {@link themelessAims} and {@link skippedAims} declines, the CLI fate-line
 * gate, {@link siblingAims}) meant the next change to how a scope is spelled
 * was a five-way lockstep edit, and a miss silently made an aim derivation
 * disagree with what suppression does. Delegated rather than re-spelled, the
 * same move {@link citeSite} made.
 *
 * NOT read here, deliberately: {@link siblingAims} keeps its inline
 * expression. Its earlier `if (entry.file === undefined) return undefined;`
 * guard narrows `entry.file` to `string`, so the inline read is typed
 * `string` and `return { file: scope }` (`SiblingAim.file: string`) requires
 * it — this helper returns `string | undefined` and substituting would need
 * a non-null assertion or a second overload, noise for no gain.
 *
 * @param entry a suppression entry of any scope shape — an unscoped config
 *   entry, a site-scoped directive, or a file-scoped one.
 * @returns the resolved scope when the CLI supplied one, the entry's own
 *   spelling otherwise — `undefined` when the entry carries no `file` scope
 *   at all.
 */
export function entryFileScope(
  entry: AnySuppressionEntry,
): string | undefined {
  return "fileResolved" in entry ? entry.fileResolved : entry.file;
}

/**
 * WHAT an unmatched site-scoped judgement would have governed one `@import`
 * edge away — the cross-file aim, and the one reading the `unmatched`
 * section's retirement dichotomy gets FLATLY WRONG.
 *
 * `rule` and `site` name the live finding the entry's own conjuncts match,
 * `site` in the finding's own citation voice (`tokens.css:2` for an imported
 * declaration, `line 3` for an entry-file one — the per-site spelling
 * {@link import("./rules/finding").positionClause} uses).
 */
export interface CrossFileAim {
  /** The rule of the live finding the entry's conjuncts match. */
  readonly rule: RuleId;
  /** WHERE that finding sits, cited the way the finding's own message cites it. */
  readonly site: string;
}

/**
 * One site, cited exactly as `positionClause` cites it within a clause.
 *
 * DELEGATED rather than re-spelled: this was a local copy of the same
 * two-branch read, and a second copy is a second place for the origin
 * spelling to drift from the clause it claims to match. `citeSite` is that
 * read, hoisted; `SiteCoordinate` satisfies its structural parameter.
 */
const citeSite = citeSiteFromFinding;

/**
 * The policy's own reason, printed on every row either policy leg carries.
 * The policy names RULES, not prose — the judgement it records is about the
 * rule, and it is the same judgement for every finding and every skipped
 * pair the rule reported — so the marker is one constant the partition loops
 * share, never a second spelling per loop.
 */
const DISABLED_BY_POLICY = "[disabled by policy]";

/**
 * For each unmatched entry, the live finding it would govern IN ANOTHER FILE —
 * or `undefined`, which is every other entry.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The `unmatched` section offers a reader two readings ("the defect was fixed
 * and the judgement can be retired" / "the entry never aimed at a finding that
 * exists"), and for ONE shape both are false in the natural sense: an
 * entry-file `themeguard-ignore` directive whose rule and tokens match a
 * collision living in an imported closure file. The defect is not fixed — the
 * finding PRINTS in the same report, above — and the entry did aim at a
 * finding that exists, one `@import` edge away. A reader following the advice
 * retires a judgement that is one file-move from working, with nothing saying
 * where it would work. That is the same false-retirement harm the every-match
 * booking deleted for the overlap arm, on a different arm of the same section.
 *
 * ── The predicate ─────────────────────────────────────────────────────────
 * Only a `line`-carrying entry qualifies — a directive. A config entry's
 * identity matching is already closure-wide, so "matched nothing" is honest
 * for it and it is returned `undefined` here, which keeps its advice
 * byte-for-byte.
 *
 * For a directive: some kept finding matches its IDENTITY conjuncts (rule,
 * theme where named, the token dimension — asked through
 * {@link matchesEntryIdentity}, the same predicate that suppresses, never a
 * re-derived twin), AND EVERY such finding fails the site conjunct on FILE
 * grounds — {@link findingLinesIn} empty for the entry's own origin, meaning
 * no site of it lives in the directive's file at all.
 *
 * That last clause is what keeps the two misses DISJOINT, and it is the
 * narrower of the two readings on purpose. A finding with a site in the
 * directive's own file at a line the directive does not cover is the
 * SAME-FILE-WRONG-LINE miss, whose existing advice is closer to true (the
 * defect did move, and the entry is about this file); such an entry gets
 * `undefined` here, so the existing prose stands. The suffix is claimed only
 * when the file, not the line, is the whole reason nothing matched.
 *
 * ── What it is NOT ────────────────────────────────────────────────────────
 * DIAGNOSIS, never suppression. Nothing here is consulted by {@link matches}:
 * a directive still governs only the file it is written in, the site conjunct
 * is untouched, the counts are untouched, and the `unmatched` leg still sits
 * outside the exit code. This function reads a finished report and says where
 * a judgement WOULD work; moving it is the reader's to do.
 *
 * @param unmatched the report's `unmatchedSuppressions`, in its own order.
 * @param kept the report's `findings` — the LIVE ones. A finding some other
 *   entry already suppressed is not live, and pointing an author at it would
 *   trade one false claim for another.
 * @param resolved the sheet the findings were measured over — the origin set
 *   the citation reader classifies against.
 * @returns one slot per unmatched entry, ALIGNED BY INDEX with `unmatched`.
 *   Index alignment rather than a keyed lookup because the leg itself reports
 *   SLOTS: two structurally identical judgements are two answers, and a map
 *   keyed on shape would fold them.
 */
export function crossFileAims(
  unmatched: readonly AnySuppressionEntry[],
  kept: readonly Finding[],
  resolved: ResolvedStylesheet,
): readonly (CrossFileAim | undefined)[] {
  const knownOrigins = closureOrigins(resolved);
  return unmatched.map((entry) => {
    if (!("line" in entry)) return undefined;
    const origin = entry.origin;
    let aim: CrossFileAim | undefined;
    for (const finding of kept) {
      if (!matchesEntryIdentity(entry, finding)) continue;
      // A site in the directive's OWN file is the same-file-wrong-line miss,
      // and it disqualifies the whole entry rather than merely this finding:
      // the suffix claims the FILE is the only reason nothing matched, which
      // is false for an entry that ALSO aims at a finding in its own file.
      // `return undefined` rather than `continue`, pinned by the two-finding
      // fixture in "ONE own-file identity-match disqualifies the WHOLE entry".
      if (findingLinesIn(finding, origin, knownOrigins).length > 0) return undefined;
      if (aim !== undefined) continue;
      // The first site of the first identity-match, in the report's own
      // sorted order — a pointer to move the judgement to, not a census. A
      // finding publishing no site at all can be named nowhere, so it cannot
      // supply the aim (and cannot be a same-file miss either: it has no
      // lines in any file, which is why the disqualification above passes).
      const first = findingSiteCoordinates(finding, knownOrigins)[0];
      if (first !== undefined) aim = { rule: finding.rule, site: citeSite(first) };
    }
    return aim;
  });
}

/**
 * WHY an unmatched judgement whose theme scope names a THEME-LESS rule can
 * never match — the other reading the `unmatched` section's retirement
 * dichotomy gets FLATLY WRONG, and a structural dead scope rather than a miss.
 *
 * `rule` is the rule whose findings the entry aims at — the one that publishes
 * `theme: null` by construction, so no theme spelling can ever equal it.
 */
export interface ThemelessAim {
  /** The theme-less rule of the live finding the entry's other conjuncts match. */
  readonly rule: RuleId;
}

/**
 * For each unmatched entry, the THEME-LESS-RULE diagnosis — or `undefined`,
 * which is every other entry.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The `unmatched` section offers a reader two readings ("the defect was fixed
 * and the judgement can be retired" / "the entry never aimed at a finding that
 * exists"), and for ONE more shape both are false: a config entry whose
 * `theme` scope names a rule that measures STYLESHEET-WIDE. The theme conjunct
 * in {@link matchesEntryIdentity} rejects a finding when `entry.theme !==
 * finding.theme`, and five of the nine rules push `theme: null` at their own
 * push sites by construction (`dead-token`, `duplicate-declaration`,
 * `theme-partial-token`, `unresolved-import`, `unresolved-reference` — each
 * docblock says "measured stylesheet-wide, not in a theme"). For those the
 * conjunct is not a near-miss that a different file or a different run might
 * satisfy: no finding of that rule in THIS file, ANY file of the closure, or
 * ANY run of this config ever carries a theme, so the entry can never suppress
 * anything, ever. Meanwhile the defect PRINTS above, and the judgement is ONE
 * KEY DELETION from working. A reader following the advice retires it.
 *
 * ── The predicate ─────────────────────────────────────────────────────────
 * Only an entry that NAMES a theme qualifies (`theme !== undefined`); an
 * unscoped entry has no theme conjunct to be dead, and is returned `undefined`
 * here, which keeps its advice byte-for-byte.
 *
 * For a theme-scoped entry: its rule is one of the five that report `theme:
 * null` BY CONSTRUCTION ({@link THEMELESS_RULES}, declared beside the rule ids
 * themselves), AND at least one kept finding matches its OTHER identity
 * conjuncts — the rule and the token dimension, asked through
 * {@link matchesEntryIdentity} with the theme dropped, so the includes
 * semantics are the matcher's own and never a re-derived twin — AND **every**
 * such finding carries `theme: null`.
 *
 * An entry whose `file` scope names ANOTHER stylesheet declines. The clause
 * claims the theme is the ONLY reason nothing matched, and a scope naming a
 * sibling stylesheet is a second dead conjunct — deleting the theme key
 * would leave the entry unmatched, so the advice would be the very
 * false-advice harm this arm exists to remove. The whole entry disqualifies,
 * the same move {@link crossFileAims} makes for a same-file identity match,
 * and the section's own `[file: …]` clauses still speak for the row. A scope
 * naming the AUDITED stylesheet itself is NOT a second dead conjunct — the
 * file conjunct PASSES there, so deleting the theme key does aim the entry —
 * and the derivation now holds the path that decides it: `auditedStylesheet`,
 * the same resolved value `audit()`'s own file conjunct compares, threaded
 * from the caller that already holds it. A caller that omits the parameter
 * cannot resolve the comparison and keeps the blanket decline — the
 * `options.stylesheet` precedent, and the same standing preference that
 * decided the original shape: a missing sentence costs a reader a hint while
 * a wrong one costs them a working judgement.
 *
 * The declared set is what makes the claim honest, and the all-null quantifier
 * is the belt beside it. The clause asserts something about the RULE — "this
 * rule reports no theme, ever" — which no single report can evidence: a run
 * whose only `cycle-reference` loops happen to be base-authored carries nothing
 * but `theme: null` findings too, and for THAT rule the scope stays aimable in
 * principle (its push site is `themeAuthored ? theme : null`), so it is absent
 * from the set and the arm stays `undefined` — the same shape as the cross-file
 * arm's same-file-wrong-line disqualification. A theme scope on a
 * theme-BEARING rule that simply missed the right theme is likewise left alone:
 * its rule is not in the set, and the generic advice — which may yet be true of
 * it, since a shared-subtree config can aim the entry at a sibling file where
 * that theme exists — is what prints.
 *
 * ── What it is NOT ────────────────────────────────────────────────────────
 * DIAGNOSIS, never suppression. Nothing here is consulted by the matcher:
 * {@link matchesEntryIdentity} is untouched, the entry stays unmatched, the
 * counts are untouched, and the `unmatched` leg still sits outside the exit
 * code. This function reads a finished report and names why the scope is dead;
 * deleting the key is the reader's to do.
 *
 * @param unmatched the report's `unmatchedSuppressions`, in its own order.
 * @param kept the report's `findings` — the LIVE ones. A finding some other
 *   entry already suppressed is not live, and pointing an author at it would
 *   trade one false claim for another.
 * @param auditedStylesheet the audited ENTRY stylesheet, path-resolved — the
 *   same value `audit()` was given as `options.stylesheet`. Omitting it keeps
 *   the blanket decline: a caller that cannot name the audited sheet cannot
 *   resolve the comparison, so a scoped entry still declines there.
 * @returns one slot per unmatched entry, ALIGNED BY INDEX with `unmatched`,
 *   for the same reason {@link crossFileAims} aligns that way: the leg reports
 *   SLOTS, and a map keyed on shape would fold two identical judgements.
 */
export function themelessAims(
  unmatched: readonly AnySuppressionEntry[],
  kept: readonly Finding[],
  auditedStylesheet?: string,
): readonly (ThemelessAim | undefined)[] {
  return unmatched.map((entry) => {
    if (entry.theme === undefined) return undefined;
    // The clause claims the THEME is the whole reason nothing matched. An
    // entry whose `file` scope names ANOTHER stylesheet has a SECOND dead
    // conjunct, so deleting the theme key would not aim it — the advice would
    // be the very false promise this arm exists to remove. The whole entry
    // disqualifies there, the same move `crossFileAims` makes for a same-file
    // identity match; a scope naming the audited stylesheet itself is not a
    // second dead conjunct and earns the clause. The scope is read via
    // `entryFileScope` (the same helper `matches` uses) and compared against
    // the same resolved path the file conjunct compares; with the audited
    // stylesheet unknown the comparison cannot resolve and the entry
    // declines — the `options.stylesheet` precedent.
    const scope = entryFileScope(entry);
    if (scope !== undefined && scope !== auditedStylesheet) {
      return undefined;
    }
    // The RULE's own stance first: the clause claims this rule never publishes
    // a theme, which is a fact about the rule and not about this run. A rule
    // outside the declared set declines here, however theme-less this run's
    // findings happen to be.
    if (!THEMELESS_RULES.has(entry.rule)) return undefined;
    // The entry's identity conjuncts MINUS the theme — asked of the exported
    // predicate with the key dropped rather than re-spelled here, so the token
    // dimension's includes semantics stay the matcher's own.
    const themeless = { ...entry, theme: undefined };
    let matched = false;
    for (const finding of kept) {
      if (!matchesEntryIdentity(themeless, finding)) continue;
      // The belt beside the declared set: one theme-bearing finding of the
      // rule would make the clause false, so it disqualifies the whole entry
      // rather than merely that finding.
      if (finding.theme !== null) return undefined;
      matched = true;
    }
    return matched ? { rule: entry.rule } : undefined;
  });
}

/**
 * WHICH KEPT SKIPPED PAIR an unmatched judgement's identity conjuncts match —
 * the row the `unmatched` section's kept-skipped arm names, and the sixth
 * case that section can tell.
 *
 * `theme`, `base` and `state` name the pair in the skipped section's own
 * vocabulary (`--card-bg-hover against --card-bg in theme "root"`), and
 * `reason` is the pair's own skip reason — WHICH silence it is, the same four
 * values the skipped row prints.
 */
export interface SkippedAim {
  /** The theme the unmeasurable pair was reported in. */
  readonly theme: string;
  /** The pair's resting token name. */
  readonly base: string;
  /** The pair's state token name. */
  readonly state: string;
  /** The pair's own skip reason — which silence it is. */
  readonly reason: SkipReason;
}

/**
 * For each unmatched entry, the FIRST kept skipped pair its identity conjuncts
 * match — or `undefined`, which is every other entry.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The `unmatched` section offers a reader two readings ("the defect was fixed
 * and the judgement can be retired" / "the entry never aimed at a finding that
 * exists"), and for ONE more shape both are false in the natural sense: an
 * entry whose identity conjuncts match a pair rule 3 could not MEASURE. The
 * pair is not a finding, so the entry matched nothing and landed here — and
 * the pair PRINTS, one section up, in the skipped section's own doctrine "not
 * findings, and not a pass either". Both offered readings fail: the target was
 * not fixed (it prints, skipped), and the entry DID aim at a row that exists —
 * same rule id, same token names. A reader following the advice retires a
 * judgement aimed squarely at a row the same report is showing them. The
 * report's verdict on this aim already flips on an unrelated config key —
 * turn the rule off and the SAME entry earns the disabled-rule carve-out
 * ("one policy decision away from working") — so the kept leg cannot honestly
 * claim ignorance the machinery does not have.
 *
 * ── The predicate ─────────────────────────────────────────────────────────
 * The entry's identity conjuncts are asked of the pair through
 * {@link matchesEntryIdentity} — the SAME predicate that suppresses, fed a
 * one-line adapter literal (`{rule: "scale-collapse", theme: pair.theme,
 * tokens: [pair.base, pair.state]}`), never a re-derived twin. The rule id in
 * the adapter is the skipped channel's only producer's — `scale-collapse` is
 * the one rule that returns a `{findings, skipped}` pair, so the channel
 * itself names it and a second producer extends this loop rather than
 * inventing a second channel read. One pointer, not a census: the FIRST
 * matching pair in the report's own order, the same discipline
 * {@link crossFileAims} keeps. Index-aligned by slot like both siblings: the
 * leg reports SLOTS, and a map keyed on shape would fold two identical
 * judgements.
 *
 * ── The file scope: the decline is OTHER-FILE only ────────────────────────
 * An entry whose `file` scope names ANOTHER stylesheet declines whole — the
 * themeless arm's own discipline, narrowed to the population it was built
 * for. The clause's moves (make the pair measurable, accept the silence by
 * policy, retire) are aimed at THIS report's pair, but a file-scoped entry
 * recorded against a sibling was recorded against a sheet whose own skipped
 * rows this report holds none of: the aim here proves the identity conjuncts
 * match, not that the entry's author meant this sheet's pair, and the
 * `[file: …]` clauses are what speak for such an entry. A scope naming the
 * AUDITED stylesheet itself names a pair this report does hold — one section
 * up — so it is NOT a second dead conjunct: the entry earns the clause, and
 * the derivation compares the scope against `auditedStylesheet` — the same
 * resolved path `audit()`'s own file conjunct compares, threaded from the
 * caller that holds it. A caller that omits the parameter cannot resolve the
 * comparison, so a scoped entry still declines there — an entry cannot claim
 * a file the derivation was never told about (the `options.stylesheet`
 * precedent), which keeps every two-argument call byte-identical to the
 * blanket decline.
 *
 * No kept-findings filter is needed here, unlike both siblings:
 * `report.skipped` is ALREADY the kept set — pairs are never suppressed (the
 * findings loop books matches against FINDINGS only), so every entry on the
 * unmatched leg matched nothing, findings or pairs alike, and there is no
 * second population to keep the pointer honest about.
 *
 * ── What it is NOT ────────────────────────────────────────────────────────
 * DIAGNOSIS, never suppression. Nothing here is consulted by the matcher:
 * {@link matchesEntryIdentity} is untouched, the entry stays unmatched — a
 * skip is not a finding and entries govern findings only, so no entry can
 * ever claim a skipped row — the counts are untouched, and the `unmatched`
 * leg still sits outside the exit code. This function reads a finished report
 * and names the row the judgement was aimed at; making the pair measurable,
 * turning the rule off, or retiring the entry is the reader's to do.
 *
 * ── Disjoint from the policy carve-out, by construction ───────────────────
 * When the rule is off, its pairs sit on `skippedDisabled`, not kept
 * `skipped` — the policy partitions both channels — so this derivation finds
 * nothing on the disabled arm and the disabled-rule carve-out speaks there
 * byte-identically. An entry aimed at a kept pair and an entry aimed at a
 * disabled rule's pairs can never be the same entry in the same report.
 *
 * @param unmatched the report's `unmatchedSuppressions`, in its own order.
 * @param kept the report's `skipped` — the KEPT pairs. A pair the policy set
 *   aside is on `skippedDisabled`, and the policy carve-out speaks for the
 *   entries aimed there.
 * @param auditedStylesheet the audited ENTRY stylesheet, path-resolved — the
 *   same value `audit()` was given as `options.stylesheet`. Omitting it keeps
 *   the blanket decline: a caller that cannot name the audited sheet cannot
 *   resolve the comparison, so a scoped entry still declines there.
 * @returns one slot per unmatched entry, ALIGNED BY INDEX with `unmatched`,
 *   for the same reason {@link crossFileAims} aligns that way: the leg reports
 *   SLOTS, and a map keyed on shape would fold two identical judgements.
 */
export function skippedAims(
  unmatched: readonly AnySuppressionEntry[],
  kept: readonly SkippedPair[],
  auditedStylesheet?: string,
): readonly (SkippedAim | undefined)[] {
  return unmatched.map((entry) => {
    // The clause's moves are aimed at THIS report's pair. A `file` scope
    // naming ANOTHER stylesheet makes the entry's own target that sheet's
    // pairs, which this report holds none of — the aim here proves the
    // identity conjuncts match, not that the entry's author meant this pair.
    // A scope naming the audited stylesheet itself names a pair one section
    // up, so it earns the clause. Read via `entryFileScope` (the same helper
    // `matches` uses), compared against the same resolved path the file
    // conjunct compares; with the audited stylesheet unknown the comparison
    // cannot resolve and the entry declines — the `options.stylesheet`
    // precedent.
    const scope = entryFileScope(entry);
    if (scope !== undefined && scope !== auditedStylesheet) {
      return undefined;
    }
    let aim: SkippedAim | undefined;
    for (const pair of kept) {
      // The adapter literal is the whole point: the SAME predicate the
      // findings are asked through, fed the pair's three identity halves, so
      // the includes semantics (scalar `token` ⊆ the pair, every `tokens`
      // name carried) are the matcher's own and cannot drift from what
      // suppression would do if the pair ever became a finding.
      const target: IdentityTarget = {
        rule: "scale-collapse",
        theme: pair.theme,
        tokens: [pair.base, pair.state],
      };
      if (!matchesEntryIdentity(entry, target)) continue;
      // One pointer, not a census — the first match in the report's own order.
      if (aim === undefined) {
        aim = { theme: pair.theme, base: pair.base, state: pair.state, reason: pair.reason };
      }
    }
    return aim;
  });
}

/**
 * WHICH SIBLING STYLESHEET an unmatched file-scoped judgement aims at — the
 * fate line's machine form, and the last of the `unmatched` section's six
 * tellable cases to gain a key.
 *
 * `file` names the stylesheet the entry's `file` scope was recorded against —
 * the sibling whose own report is the one that states the judgement's fate,
 * in the section's oldest sentence ("one unmatched entry the prose can vouch
 * for", 0.1.11).
 */
export interface SiblingAim {
  /**
   * The stylesheet the entry aims at — the scope read exactly as
   * {@link audit}'s own file conjunct reads it: `fileResolved` once the CLI
   * has resolved one, the entry's own spelling otherwise.
   */
  readonly file: string;
}

/**
 * For each unmatched entry, the FILE-SIBLING diagnosis — or `undefined`,
 * which is every other entry.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The `unmatched` section tells SIX cases, and the `--json` machine channel
 * carried only three of them as keys: `crossFileAim` (0.1.24), `themelessAim`
 * (0.1.26) and `skippedAim` (0.1.29) — each landing with its own new tell,
 * none retrofitted onto the tells that predate the convention. The OLDEST
 * tell was the unarmed one. The section's fate line has vouched for the
 * file-sibling case since 0.1.11 — an entry carrying a `[file: …]` clause
 * names the stylesheet it was recorded against, so its unmatchedness HERE is
 * neither expiry nor mis-aim, and THAT file's report states its fate — while
 * both a sibling-aiming entry and a same-file dead entry produced `--json`
 * rows carrying no verdict key at all. A pipeline caller pruning stale
 * judgements through the README's own `themeguard --json … | jq …` pattern
 * deletes live sibling-aiming entries byte-identically to dead ones. The
 * verdict is also NOT consumer-derivable from the row: the gate compares the
 * RESOLVED scope against the path-resolved audited stylesheet, and both the
 * config home and the audited sheet are the tool's own discovery — directive
 * rows carry no `fileResolved`, and the entry's `file` is the caller's
 * spelling.
 *
 * ── The predicate ─────────────────────────────────────────────────────────
 * Only an entry carrying a `file` scope qualifies — a config entry. A
 * directive cannot carry one (the SITE is the judgement, and the scope is not
 * in its schema), and an unscoped entry has no file to name; both are
 * returned `undefined` here, which keeps their advice byte-for-byte.
 *
 * For a scoped entry, the SAME gate the prose renderer runs inline, read in
 * the same order:
 *   - the entry carrying the `fileBeyondConfigHome: true` annotation
 *     declines — that boundary arm speaks for itself (the scope resolves
 *     outside the config's governed subtree, so no run of this config audits
 *     the file it names, and the boundary line, not the fate line, is the
 *     section's word for it). The annotation rides the entry itself, so the
 *     check reads the entry directly.
 *   - a scope naming the AUDITED stylesheet declines — the fate line's advice
 *     is circular there ("that file's report" is the report in the reader's
 *     hands), and such an entry does not vouch the line in. The comparison is
 *     the one {@link audit}'s own file conjunct makes, read exactly as
 *     `matches` reads the scope: `fileResolved` once the CLI has resolved
 *     one, the entry's spelling otherwise.
 *   - everything else earns `{file: <that scope>}` — the same population that
 *     vouches the fate line into printing, so the machine key and the prose
 *     line can never disagree about which entries are sibling-aiming.
 *
 * The optional parameter is the `options.stylesheet` precedent (0.1.30):
 * a caller that omits it cannot resolve the same-file comparison, and the
 * population is exactly the prose gate's own under the same omission — every
 * scoped, non-boundary entry — so a one-argument call agrees with a renderer
 * handed no audited stylesheet byte-for-byte.
 *
 * ── What it is NOT ────────────────────────────────────────────────────────
 * DIAGNOSIS, never suppression. Nothing here is consulted by {@link matches}:
 * the file conjunct is untouched, the entry stays unmatched, the counts are
 * untouched, and the `unmatched` leg still sits outside the exit code. This
 * function reads a finished report and names the file whose report is the
 * fate-statement; reading that report is the reader's to do.
 *
 * @param unmatched the report's `unmatchedSuppressions`, in its own order.
 * @param auditedStylesheet the audited ENTRY stylesheet, path-resolved — the
 *   same value `audit()` was given as `options.stylesheet`. Omitting it keeps
 *   the prose gate's own population: a caller that cannot name the audited
 *   sheet cannot resolve the comparison, so every scoped, non-boundary entry
 *   earns — the same entries that vouch the fate line there.
 * @returns one slot per unmatched entry, ALIGNED BY INDEX with `unmatched`,
 *   for the same reason {@link crossFileAims} aligns that way: the leg reports
 *   SLOTS, and a map keyed on shape would fold two identical judgements.
 */
export function siblingAims(
  unmatched: readonly AnySuppressionEntry[],
  auditedStylesheet?: string,
): readonly (SiblingAim | undefined)[] {
  return unmatched.map((entry) => {
    // Only a config entry carrying a `file` scope qualifies: a directive
    // cannot carry one and an unscoped entry has no file to name, so both
    // keep whatever other advice holds for them.
    if (entry.file === undefined) return undefined;
    // The boundary arm speaks for itself: a scope resolving outside the
    // config's governed subtree can never be honoured by any run of this
    // config, and the section's boundary line — not the fate line — is its
    // word. The annotation rides the entry, so it is read directly.
    if ("fileBeyondConfigHome" in entry && entry.fileBeyondConfigHome === true) {
      return undefined;
    }
    // The scope is read exactly as `matches` reads it (`fileResolved` once
    // the CLI has resolved one, the entry's own spelling otherwise), and the
    // comparison is the same one the file conjunct makes. A scope naming the
    // audited stylesheet itself does not aim elsewhere — the fate line's
    // advice is circular there — so it declines, exactly as the prose gate
    // stops such an entry from vouching the line in.
    const scope = "fileResolved" in entry ? entry.fileResolved : entry.file;
    if (scope === auditedStylesheet) return undefined;
    return { file: scope };
  });
}

/**
 * Run all nine rules over a resolved stylesheet.
 *
 * @param resolved the resolver's output — the facts to judge.
 * @param options optional caller declarations; omit for the plain report.
 */
export function audit(
  resolved: ResolvedStylesheet,
  options: AuditOptions = {},
): AuditReport {
  // Built once and shared: the naming structure is the same question for all
  // the rules, and deriving it twice invites them to disagree about it.
  const names = new TokenNames(resolved);
  // The files whose content the loader spliced in as `shared` context. A
  // finding whose every site lies in them is about the context, not the
  // audited sheet, and is dropped below (not suppressed — nothing was judged).
  const sharedOrigins = new Set<string>(resolved.stylesheet.shared?.origins ?? []);
  const shareKnownOrigins = closureOrigins(resolved);

  const collisions = collisionRule(resolved, names);
  const consumerNames = new Set<string>(
    (options.consumers ?? []).flatMap((source) => source.names),
  );
  const { findings: dead, credited: creditedNames } = deadTokenAnalysis(
    resolved,
    names,
    consumerNames,
  );
  const scale = scaleCollapseRule(resolved, names);
  const family = familyConsistencyRule(resolved, names);
  const unresolved = unresolvedReferenceRule(resolved, names);
  const cycles = cycleReferenceRule(resolved);
  const duplicates = duplicateDeclarationRule(resolved);
  const unresolvedImports = unresolvedImportRule(resolved);
  const themePartials = themePartialTokenRule(resolved, names);

  // Partition the sorted report: kept findings, and the ones the caller has
  // marked deliberate. The partition reads the FINDING's own fields, so it
  // cannot be fooled by reworded messages; the order of `suppressed` is the
  // same reading order as `findings`, so the two legs read as one list.
  //
  // Matching is structured on three of the finding's own dimensions, each
  // narrowed only when the entry actually names it:
  //   - `rule` — always required.
  //   - `theme` — a scoped entry matches only findings measured in that
  //     theme. `undefined` (key absent) is the unscoped every-theme reading,
  //     exactly the behaviour before this field existed. Strict `===` also
  //     keeps a scoped entry off the theme-less findings (`theme: null` — a
  //     dead token is measured stylesheet-wide, not in a theme); no coercion.
  //   - the token dimension — the scalar `token` matches when the finding
  //     carries that ONE name; the `tokens` set matches only when the finding
  //     carries EVERY name listed, which is the precision a collision PAIR
  //     needs. Validation guarantees one spelling or the other — from the
  //     CONFIG, that is: a site-scoped directive may carry neither, because
  //     there the SITE is the judgement and the token dimension is genuinely
  //     optional, matching any finding of the rule that lives at the site.
  //   - the SITE — carried only by an in-source `themeguard-ignore` directive
  //     (`line`, and since 0.1.19 `origin`, see `directives.ts`); a config
  //     entry never has one, and for it this conjunct is absent, which is
  //     why config entries behave byte-identically to before it existed. A
  //     directive matches when one of the finding's own position lines
  //     equals the directive's line (a trailing comment on the judged
  //     declaration) or the line directly below it (a standalone comment on
  //     the preceding line) — the two industry placements — within the file
  //     the directive names: an entry-file directive (no origin) matches
  //     only no-origin sites, a closure member's directive only its own
  //     file's sites, so a coinciding line across an import edge never
  //     silences a splice. Move the defect and the directive orphans:
  //     nothing matches, the finding prints and moves the exit code — the
  //     self-announcing miss, never a silence. That miss is self-announcing
  //     only while the finding EXISTS: fix the defect rather than move it and
  //     there is nothing left to announce anything, which is the gap the
  //     `unmatchedSuppressions` leg below exists to close — the orphaned
  //     judgement is named there, still without becoming an error.
  //   - the FILE SCOPE — carried only by a config entry that names the
  //     stylesheet it was recorded against (`file`, resolved by the CLI into
  //     `fileResolved`; see `config.ts` for the field). The conjunct compares
  //     that resolved scope against `options.stylesheet` — the audited ENTRY
  //     stylesheet, the unit this invocation asked about — so a judgement
  //     written for one member of a directory that shares one config never
  //     governs its siblings. An entry without the scope matches every
  //     stylesheet, exactly the behaviour before this conjunct existed; an
  //     entry WITH one that names some other file matches nothing HERE — the
  //     truthful outcome, and it is self-announcing on the leg below, where
  //     the entry now can SAY which file it does aim at. A caller that omits
  //     `stylesheet` gets the same honest no-match for a scoped entry: an
  //     entry cannot claim a file the audit was never told about.
  // The origin set the site conjunct's citation reader classifies prefixes
  // against, derived once per audit from the sheet the findings were measured
  // over — the same set the CLI's cross-file diagnosis reads, from the same
  // exported helper.
  const knownOrigins = closureOrigins(resolved);
  const matches = (
    entry: AnySuppressionEntry,
    finding: Finding,
  ): boolean => {
    // Everything except the site, in one exported predicate — the half the
    // CLI's cross-file diagnosis asks alone, so the two readings cannot drift.
    if (!matchesEntryIdentity(entry, finding)) return false;
    if ("file" in entry) {
      // The scope read via `entryFileScope` — the resolved scope when the
      // CLI supplied one, the entry's own spelling otherwise; a library
      // caller passing a scope hands the spelling it wants compared. Against
      // `options.stylesheet` this is the one conjunct: defined and different
      // ⇒ the entry aims at another stylesheet and matches nothing here.
      const scope = entryFileScope(entry);
      if (scope !== undefined && scope !== options.stylesheet) return false;
    }
    if ("line" in entry) {
      // The site conjunct is ORIGIN-AWARE since 0.1.19: the directive's own
      // file narrows `findingLinesIn` to that file's sites. An entry-file
      // directive carries no origin and gets today's no-origin reading,
      // byte-identical; an imported member's directive gets its own file's
      // sites and can never reach across an edge.
      const at = findingLinesIn(finding, entry.origin, knownOrigins);
      if (!at.some((line) => siteLineCovers(entry.line, line))) return false;
    }
    return true;
  };
  const suppressions = options.suppressions ?? [];
  // Which declared entries matched is tracked by POSITION in the caller's
  // array, never by shape: the same entry can match many findings, and two
  // distinct entries can be structurally similar, so the complement below is
  // a set-difference over the entries themselves — the array's own slots —
  // and not over their fields.
  //
  // EVERY matching slot is booked, not just the one that supplies the reason.
  // The two questions the loop answers are separate: WHICH entry attributes
  // the suppression (the FIRST match — a finding is suppressed once, with one
  // reason, and that pinned rule is unchanged) and WHICH entries matched
  // anything at all (all of them). Booking only the first conflated the two,
  // so a second entry that legitimately covered the same finding fell into
  // the complement below and the report told its author the judgement had
  // outlived its defect and could be retired — false advice about a working
  // entry, with the finding it covers sitting right there under `suppressed`.
  // Two config entries for one pair, and the config-entry + directive
  // combination the README advertises, are both that shape.
  const matched = new Array<boolean>(suppressions.length).fill(false);
  const suppressed: SuppressedFinding[] = [];
  const kept: Finding[] = [];
  // The policy check PRECEDES the per-entry match: a disabled rule's findings
  // never reach the entry loop at all. That ordering is the semantics, not an
  // optimization — a config entry naming a disabled rule must stay UNMATCHED
  // (it lands on `unmatchedSuppressions`, where the CLI can tell its author
  // the rule is off), not silently absorb the honour the policy took away,
  // and the counts must read the KEPT findings only.
  const disabled = new Set<RuleId>(options.disabledRules ?? []);
  const suppressedDisabled: PolicySuppressedFinding[] = [];
  for (const finding of sortFindings([
    ...collisions,
    ...dead,
    ...scale.findings,
    ...family,
    ...unresolved,
    ...cycles,
    ...duplicates,
    ...unresolvedImports,
    ...themePartials,
  ])) {
    // Shared context is never the subject: a finding all of whose sites sit in
    // a co-loaded sheet is that sheet's own (its own audit reports it), so it
    // is not reported here — before the policy and the entry match, so it is
    // neither counted, nor set aside, nor able to matter to an entry. A finding
    // with no sites, or one site in the audited stylesheet, is kept whole.
    if (sharedOrigins.size > 0) {
      const at = findingSiteCoordinates(finding, shareKnownOrigins);
      if (at.length > 0 && at.every((site) => site.origin !== undefined && sharedOrigins.has(site.origin))) {
        continue;
      }
    }
    if (disabled.has(finding.rule)) {
      suppressedDisabled.push({
        finding,
        rule: finding.rule,
        reason: DISABLED_BY_POLICY,
      });
      continue;
    }
    let index = -1;
    for (let i = 0; i < suppressions.length; i += 1) {
      const candidate = suppressions[i] as AnySuppressionEntry;
      if (!matches(candidate, finding)) continue;
      // Booked whether or not it attributes: a later slot covering the same
      // finding matched, and the complement must not claim otherwise.
      matched[i] = true;
      if (index === -1) index = i;
    }
    if (index === -1) kept.push(finding);
    else {
      // Attribution is the FIRST match, as it has always been: one row in
      // `suppressed`, carrying that entry's reason and identity.
      const entry = suppressions[index] as AnySuppressionEntry;
      suppressed.push({ finding, reason: entry.reason, entry });
    }
  }

  // The skipped channel partitions at the SAME `disabled` set, on the
  // findings loop's own semantics: a rule turned off whole stops reporting
  // into either channel the report has, so its skipped pairs move off
  // `skipped` exactly as its findings move off `findings` — onto a counted
  // set-aside, never into a silence. `scale-collapse` is the only rule with
  // a skipped channel (every other rule returns `Finding[]` and was fully
  // partitioned by the loop above), so the check names that one rule id; a
  // second producer would extend this loop, not invent a new leg. The kept
  // pairs keep the rule's own reading order, and so do the set-aside rows:
  // the policy moved the population, it did not reshuffle it.
  const skippedDisabled: PolicySuppressedSkipped[] = [];
  const keptSkipped: SkippedPair[] = [];
  if (disabled.has("scale-collapse")) {
    for (const pair of scale.skipped) {
      skippedDisabled.push({ skipped: pair, rule: "scale-collapse", reason: DISABLED_BY_POLICY });
    }
  } else {
    keptSkipped.push(...scale.skipped);
  }

  return {
    findings: kept,
    // Built from the tuple, so key order is declaration order — the CLI
    // documents `JSON.stringify(report.countsByRule)` as an exact byte string.
    countsByRule: Object.fromEntries(
      RULE_IDS.map((rule) => [rule, kept.filter((f) => f.rule === rule).length]),
    ) as Record<RuleId, number>,
    suppressed,
    // The complement, in declaration order: the caller's slots that no
    // finding claimed. Declared entries arrive as one ordered array at the
    // CLI's single merge seam (config entries first, then directives), so
    // this order IS the order the judgements were recorded in.
    unmatchedSuppressions: suppressions.filter((_, i) => !matched[i]),
    // The policy's set-aside, in the same reading order `suppressed` reports:
    // the sorted findings the policy took out of `findings` and the counts,
    // named so the silence a disabled rule would otherwise be is a counted
    // section instead. The counts above read `kept`, so a disabled rule's
    // entry is `0` with its key intact — the population moved, it did not
    // vanish from the vocabulary.
    suppressedDisabled,
    skipped: keptSkipped,
    // The skipped channel's own set-aside, in the rule's reading order — the
    // policy half of the leg above, named so a disabled rule's skipped pairs
    // are a counted section and not a silence reading as a pass. Emitted
    // after `skipped` so the two legs of one channel sit beside each other
    // in the report object's insertion order, which `--json` preserves.
    skippedDisabled,
    coverage: coverageReport(resolved),
    unreadColors: unreadColorsReport(resolved),
    ...(options.consumers !== undefined
      ? {
          consumers: {
            files: options.consumers.map((source) => ({
              path: source.path,
              names: source.names.length,
              credited: source.names.filter((n) => creditedNames.has(n)).length,
            })),
            names: consumerNames.size,
            credited: creditedNames.size,
            creditedTokens: [...creditedNames].sort(),
          },
        }
      : {}),
    ...(resolved.stylesheet.shared !== undefined
      ? {
          shared: {
            files: resolved.stylesheet.shared.files.map((f) => ({ path: f.path, names: f.names })),
            names: resolved.stylesheet.shared.names,
          },
        }
      : {}),
    ...(resolved.stylesheet.inline !== undefined
      ? {
          inline: {
            files: resolved.stylesheet.inline.files.map((f) => ({
              path: f.path,
              names: f.names,
            })),
            names: resolved.stylesheet.inline.names,
          },
        }
      : {}),
  };
}
