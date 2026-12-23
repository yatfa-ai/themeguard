# themeguard

> ESLint for your colour variables. Reads the CSS **source**, not the rendered page, and audits how a
> project's colour tokens are *organised* — not whether text passes contrast.

> **Status: 0.1.1 — one command, and a library.** `themeguard <file.css>` audits a stylesheet from a
> terminal, and the same nine rules are importable as functions. The package ships compiled output
> (`dist/`); the calibration fixture and the tests stay in this repository and out of the tarball.

## The nine questions

1. **Value collisions** — two variables that must differ hold byte-identical colours.
   A real one: `--app-border` equalled `--app-surface-raised`, so a panel's 1px border was literally
   invisible. It survived three and a half months and was worked around with a third token rather
   than fixed. "Same colour" means the canonical colour, not the source text: `#fff`, `#FFF` and
   `#ffffff` are one colour, so a pair spelled differently still collides and still counts as restated.
2. **Dead variables** — declared, referenced nowhere.
3. **Ramp collapse across themes** — `--text-muted` and `--text-faint` must stay apart by eye. If they
   converge in one theme, the text hierarchy is gone. Measured in CIE L\* (ΔL\* ≥ 4), **not** in
   contrast ratio: two adjacent surfaces a visibly distinct step apart still sit around 1.2:1.
   Two pair classes are read from the author's names, never by sorting on lightness: a token and its
   declared **interaction state** (`X` / `X-hover`, `-active`, …), and the adjacent members of a closed
   **text-tier ramp** — under a head whose last segment is `text`, `fg`, `foreground`, `content` or `ink`,
   the chains `secondary → tertiary → quaternary` and `muted → subtle → faint` (each declared tier pairs
   with the next *declared* tier of its own chain, so `--text-secondary` / `--text-quaternary` pair when
   `--text-tertiary` is absent; the two chains never cross). The head list is closed: `--border-muted` /
   `--border-faint` or `--primary-muted` / `--primary-faint` are variants of a role, not a text hierarchy,
   and are not paired. Still unpaired, by design: `--gray-100 … --gray-900` ladders and tier words under
   non-text heads.
4. **Family consistency across themes** — when a theme re-declares part of a token family but not all
   of it, the member it skips silently keeps the base theme's value. A dark-tuned green flowing into a
   light theme beside the light theme's own re-tuned siblings is exactly the defect that accumulates
   rather than appears; the finding cites the overridden siblings as the evidence, and the per-theme
   **coverage** inventory behind it is printed as facts — which tokens each theme re-declares, and
   which it inherits, colour and non-colour. A name registered with `@property` (and given an
   `initial-value`) is a base token too, by CSS semantics — it resolves in every theme that does not
   declare it — so the inventory counts it and marks it `registered` where no scope declares it.
5. **Unresolved references** — a `var()` naming a custom property that **no scope declares**. The
   property resolves to nothing: it falls back to unset or inherited, or to whatever fallback was
   written — so a typo'd name, a fallback pointing at nothing, a declaration built on a name nobody
   wrote and an alias chain into a typo all pass silently today. The finding is one per name, lists
   every use site, and stays factual: no did-you-mean guessing, and `@theme inline` declarations
   count as declaring, so an alias that exists is never reported — and so does an `@property`
   registration carrying an `initial-value`, which always resolves (a `syntax: "*"` registration with
   no initial value does not).
6. **Cycle references** — a `var()` chain that returns to a name already on it. Per CSS
   custom-property semantics every property in the loop — and every `var()` consuming a member — is
   invalid at computed-value time, yet the shape audits green: `dead-token` is silent (the names ARE
   referenced, by each other) and `unresolved-reference` is silent (they ARE declared). The closing
   edge counts wherever it is written: the whole value (`--a: var(--b)`) or **embedded in a compound
   one** (`--divider: 1px solid var(--divider-color)`, `calc(var(--x) + 2px)`,
   `color-mix(in srgb, var(--a) 15%, var(--b))`) — the shapes most real token values are written in.
   The reference read from a compound value is each `var()` call's **primary** argument; a name
   inside a `var()`'s own fallback segment is not a scanned edge, because reading one would close a
   loop on the wrong iteration — `--a: var(--b, var(--a))` would report `--a → --a` and lose the real
   `--a → --b → --a`. A loop whose every member carries a compound value — `--a: 1px solid var(--b);
   --b: 2px solid var(--a)` — stops every walk short of the circuit, so it is minted **names-only**:
   the declared primary-position edges form the loop's graph, its members carry the same
   `cycle` fact and the same finding as any other loop, and a declaration that merely consumes a
   member is reported as its own dependent walk. One residual follows from that constraint and is
   pinned rather than papered
   over: the whole-value walk DOES follow a fallback when the primary is undeclared, so
   `var(--nope, var(--a))` is reported and `1px solid var(--nope, var(--a))` is not. The finding is
   one per loop per author: a loop the base declarations (or the `@theme inline` alias namespace)
   author is reported once for the stylesheet, and a loop a theme's own declarations close is
   reported for that theme — a theme that merely inherits a root-authored loop never re-reports it.
7. **Duplicate declarations** — one name declared **twice in one scope** with differing values (a repeat of the
   same colour in a different spelling — `#fff` then `#ffffff` — is not a duplicate). The
   cascade keeps the last declaration and silently discards the rest, so the file the author reads
   says one thing and the browser paints another; until this rule the shape audited green, and the
   report's own coverage inventory even deduped it into one token. The finding is one per source
   block, names the shadowed and the winning site with both values, and is deduped across the two
   scope halves a selector-list prelude (`:root, [data-theme="dark"] { … }`) yields. A cross-scope
   override — `:root` beside `[data-theme="dark"]` — is the theme system working and never fires,
   and a same-value repeat resolves to the identical cascade outcome, so it never fires either.
8. **Unresolved imports** — a **relative `@import` whose target is missing or unreadable**. The
   audit unit is the file's import closure, so a failed edge breaks the audited document's own
   composition — and until this rule the failure was swallowed silently, so `@import "./toens.css";`
   (a one-character path typo) printed `No findings.` and exited 0 while every declaration inside
   the file it names stayed invisible to the audit. Every other tool in the chain notices the
   breakage: postcss-import, vite and webpack error on a missing relative file at build time, and a
   browser fails the request. The finding is one per failed edge, names the specifier exactly as
   written, the resolution outcome (`missing` / `unreadable`) and the statement's own position —
   cited by file when the statement lives in an imported sheet. Bare package specifiers, absolute
   paths and URLs are still not findings (package resolution is a build step, not a source read),
   and an import cycle is still not one either — a browser dedupes an already-applied stylesheet
   the same way, and the closure audits.
9. **Theme-partial tokens** — a custom property declared only inside ONE theme's block is absent from
   every other theme's view, and a declaration chain in such a view that reaches for it ends unresolved:
   the property falls back to unset or inherited. The tool's earlier silence had a precise shape —
   resolution is per-theme, but rule 5 asks a stylesheet-wide question, so a name declared anywhere was
   a lookup hit everywhere. The finding is one per missing name (never per consumer or per theme),
   carries `theme: null`, and names all four halves: the token, the themes that declare it (with their
   declaration sites), the views it never reaches, and the chains that break. **Not detected:** a
   component rule's direct `var()` (`.code-block { background: var(--app-code-bg) }`, no declaration
   chain) mints no unresolved token, so it is out of scope by design — a consumer written *inside* the
   declaring theme's own selector (`[data-theme="dark"] .card { … }`) is correct CSS, and telling the two
   apart needs selector-prefix reasoning the parser deliberately does not do. Reporting correct CSS as a
   defect is worse than this silence, so the chain face — which the resolver itself vouches for — ships,
   and the consumption face is recorded as a residual rather than guessed at.

Defects like these accumulate rather than appear. Over eight months of one growing project's CSS the
palette went 23 → 73 tokens and collisions went 0 → 7. (That figure predates the rule; running
`collision` over the same stylesheet today reports 11 across its two themes — see the table below for
how many candidates that is filtered down from.)

## What themeguard does *not* do

Contrast of text against its background in a rendered page. [axe-core](https://github.com/dequelabs/axe-core)
does that, does it better, and has ten years of edge cases in it. Use axe for the rendered page and
themeguard for the stylesheet; they answer different questions.

## Scope

Any CSS that declares custom properties — `:root`, `[data-theme="…"]`, the class forms `.dark` /
`.light`, and Tailwind v4's `@theme` alike. No framework required and no browser required. SCSS `$variables` are compiled
away before themeguard sees anything: point it at the compiled CSS and it works, but the link back to
the source names is lost.
A stylesheet **named** on the command line that is preprocessor source (`.scss`, `.sass`, `.less`, `.styl`,
`.stylus`, any case) is refused with exit `2` rather than audited as CSS — a `//` comment, nesting or
interpolation changes what the file declares, so reading it as CSS reports on a half-read stylesheet; point
themeguard at the compiled CSS. The extension is the signal, so a `.scss` that happens to be valid CSS is
refused too. A `.scss` reached by `@import` from a CSS entry is not refused.

Tailwind v4's two `@theme` forms are different things and are read differently:

- **`@theme { … }`** (also `@theme static`, `@theme default`, `@theme reference`) declares the palette — its
  literals ARE the tokens. It is judged like a `:root` palette: collision, scale-collapse, duplicate-declaration,
  family-consistency and coverage all read it. It sits at the lowest cascade rank, below `:where(html)`: Tailwind emits
  `@theme` variables into `@layer theme`, and any unlayered `:root` / `html` / `.dark` override beats a layered
  declaration whatever its specificity. Later `@theme` blocks override earlier ones. Its names are exempt from
  `dead-token` only — their consumers are generated utilities (`bg-brand-500`) that a source read cannot see. (The Tailwind v3 /
  shadcn/ui layout is the other case: `globals.css` declares every token and only `@apply`s utilities, while the
  real consumers are `hsl(var(--background))` strings in `tailwind.config.js` — name that file under
  [`consumers`](#consumers-outside-the-stylesheet--consumers) and its `var()` uses count.)
- **`@theme inline { … }`** (including `inline reference`) is the alias namespace: each entry is a `var()` pointer at a palette
  declared elsewhere. It counts as a use of what it points at and is never judged as a palette of its own.
- **daisyUI v5 `@plugin "daisyui/theme" { name: "dark"; --color-base-100: …; }`** (the specifier exactly, either quote) is read as the
  `[data-theme="<name>"]` scope daisyUI generates from it — `name` defaults to `custom-theme`, is quoted or bare, and takes the same
  dark-view reading a hand-written `[data-theme=dark]` block gets. Only `--*` declarations are tokens; `name`, `default`,
  `prefersdark`, `color-scheme`, `themecontroller` and `root` are options. `default: true` additionally feeds the base scope at the
  lowest rank (the `@theme` rank), so a later `:root` still wins. `prefersdark: true` is not read as a second scope: the one
  palette is audited under its `name`. Its names are exempt from `dead-token` only (their consumers are daisyUI's generated
  utilities). **Limit:** daisyUI merges a block over its own built-in theme of that name, so a token the block does not write is
  not known to come from your `:root`: such a theme's coverage row states what it declares and asserts no inheritance, and
  `family-consistency` / `theme-partial-token` skip it. daisyUI's built-in theme tables are not vendored. Every other `@plugin`
  (`"daisyui"`, `"./x.js"`, …) is unread, as before.
- **daisyUI's theme-controller selector** `:root:has(input.theme-controller[value=dark]:checked)` — daisyUI's own published CSS writes
  it beside `[data-theme=dark]` (a selector-list member in v5, a twin block in v4) — is read as the theme `dark`, exactly as
  `[data-theme=dark]` is, so daisyUI's `themes.css` / `daisyui.css` / `full.css` audit instead of exiting 2.

Naming a `.vue`, `.svelte`, `.astro`, `.html` or `.htm` file audits the CSS inside its `<style>` blocks
(any attributes — `scoped`, `lang="css"`, `media`, `is:global`), reported at the file's own line and
column numbers; an `@import` inside a block resolves relative to the host file. A `media` attribute
that names one palette condition — `<style media="(prefers-color-scheme: dark)">`, likewise `print`,
`(forced-colors: active)` and `(prefers-contrast: more|less)` — is honoured exactly like the `@media`
rule: the block is read as the same rules inside that `@media`, so its `:root` palette is that theme and
no longer replaces the base. Any other `media` value (`screen`, `(min-width: 600px)`, a query list or a
second feature) keeps the unconditional reading, and so does a media-carrying block that holds an
`@import` or is never closed. The same holds for an `@import` suffix:
`@import "dark.css" (prefers-color-scheme: dark);` (also `url(…)`, with or without `layer` / `supports()`)
reads the followed file as inside that `@media`, and a file it imports in turn inherits the condition;
`@import "x.css" screen;` still folds unconditionally. `<link media>` is not read. A block that is not CSS
(`lang="scss"`, `sass`, `less`, `stylus`, `styl`, or a `type` other than `text/css`) is not parsed — a
notice on stderr says so — and a host file with no CSS `<style>` block at all (none, or only
preprocessor blocks) exits 2 with a named diagnostic rather than a green "No findings.". A directory
argument discovers `.vue`, `.svelte` and `.astro` components too (see [Directories](#directories--themeguard-dir));
`.html`/`.htm` stay named-only. The page's own inline setters are credited too, zero-config: the entry's
`style="--x: …"` attributes, `setProperty` calls and the framework spellings — the same anchors the
[`inline`](#the-pages-own-inline-style-surface--inline) key credits — are read from the page's raw text, so a page
that establishes its own tokens needs no config to say so. A host file reached by `@import` is not credited: the
entry frame is the credit's only scope, the key's own convention.

The base scope is the document element. `:root` names the `html` element with class-level
specificity, and a palette spelled on the element itself is the same base scope: `html { … }`,
`:where(html) { … }` and `:is(html) { … }` all file where a `:root` block does, so every
base-reading rule (collision — its contrast judgement included, scale-collapse, family-consistency,
theme-partial-token, dead-token, coverage) reads a sheet written without a single `:root`. The recognition is the EXACT spelling —
the whole selector must be the bare element, case-folded — and the boundaries are deliberate:

- **Cascade order across spellings is honoured**: `:root` (specificity 0,1,0) beats a bare `html`
  block (0,0,1) from either side of it, and a `:where(html)` block (0,0,0) loses to both; `:is(html)`
  takes its argument's specificity, so it ties a bare `html` block and document order decides, as
  the cascade does. Within ONE spelling the fold stays document order — the reading two `:root`
  blocks have always had, so existing sheets fold exactly as before.
- **`body` is deliberately still not base**: it is a *descendant* of the element `:root` names, so
  its declarations scope a subtree, and folding them into the base would report a token narrowed to
  one element as the document's value. `body { --tokens… }` keeps its current reading — the
  component-override shape. The same exclusion covers the unions: `html, body`, `:is(html, body)`,
  `:where(html, body)`.
- **Every narrowed spelling of the element keeps its current reading too**: `html .card` (a
  combinator — its subject is `.card`), `html:not(.dark)` (a negation), `html:hover`, `html::before`,
  `html:has(…)` — none of these is the bare element, and none enters the base. (Their `:root`-carrying
  cousins — `:root:hover`, `:root:not(.dark)` — read as base through the `:root` token itself; that
  is today's reading, unchanged.) The one exception is the negation spelling inside a
  `@media (prefers-color-scheme: dark)` block — flat or nested — where `html:not(.light)` is read as
  the dark theme exactly like `:root:not(.light)`, because the media query is itself the dark
  witness; outside such a block it stays `other`. The body subject reads the same exception: a solo
  `body:not(<negations>)` — `body:not(.light)` — inside the block is that theme scope too, named by
  the block's scheme exactly like `body.dark` is, and never the base (the negation is required on
  this arm; a bare `body` in the block keeps the component-override reading); outside such a block
  `body:not(.light)` stays `other`.
- **A grouping follows the cascade's own rule for grouped selectors**: a `:where` anywhere in the
  wrapping chain zeroes the rank (`:where(:is(html))` and `:is(:where(html))` both lose to a bare
  `html` block), and an all-`:is` chain resolves to its argument.
- **The shadow-DOM host is the base too**: a bare `:host { … }` (Lit, Shoelace, Stencil, Material Web)
  files as the base scope, ranked below every `:root` spelling (a `:host` rule loses to the embedding
  document's styles) and `:where(:host)` below it; `:host(.dark)` / `:host([data-theme=dark])` are read
  through their argument as that theme, and so is `:host-context(.dark)` / `:host-context([data-theme=dark])`
  (a judgement: `:host-context(X)` matches the host or any ancestor matching `X`, and it is read as exactly the
  same theme as `:host(X)` — ancestor-or-self is not modelled; an argument naming no theme —
  `:host-context(html)`, `:host-context(:root)`, `:host-context(.card)` — stays out of every table, and an
  unnamed class or attribute there — on `:host(X)` or `:host-context(X)` alike — is refused like any other,
  pointing at the `themes` key). `::slotted()`, `:host .child`
  and `:host(.a) .b` are **not** base — they keep their current reading. `:root, :host { … }` is still one base scope.

An OS-preference palette is a theme of its own, not a shadow over the base. `@media
(prefers-color-scheme: dark) { :root { … } }` — how GitHub Primer, shadcn and plain-vanilla dark mode
all write it — resolves as a `dark` theme beside `root`, with the same declared/inherited split as any
attribute theme. That is what keeps a defect that exists only in the light palette reachable, and an
attribute theme's inherited values resolving to the real base rather than to the dark block's
overrides: a media-conditioned block does not cascade over `:root`, both are live, selected by the OS
setting. The theme is named for the feature value; a stylesheet that *also* declares
`[data-theme="dark"]` (or `.dark`) is stating the dark palette twice, by attribute and by OS preference,
and the two land in one `dark` table — last declaration in source order winning. That is exactly what
two `[data-theme="dark"]` blocks already did, but the two cases are not the same: two blocks of one
spelling are a cascade (the later overrides the earlier), whereas the media copy and the attribute copy
are live in *different* browser states and neither overrides the other, so the audit only ever reads
the later one. `duplicate-declaration` therefore compares the two spellings: a token name BOTH declare
(`dark`/`light`, a colour-scheme media block against a named class or attribute block) with differing
values — the same test the rule uses within one scope, canonical colour else raw text — is reported once,
naming both sites and the one the audit read, in either source order. Tokens only one spelling declares,
equal values, and two blocks of the same spelling stay quiet; the resolved tables are unchanged, and the
finding is silenced like any other (`themeguard-ignore duplicate-declaration`, or a `suppress` entry).
Like the rule's other findings it carries `theme: null`; the shared theme name is `evidence.theme`.
The nested writing works too:
`:root { @media (prefers-color-scheme: dark) { … } }`. The document-element spelling works the same:
`@media (prefers-color-scheme: dark) { html { … } }` and
`html { @media (prefers-color-scheme: dark) { … } }` are that dark theme, exactly like their `:root`
twins.

The same rule reads the contrast preference: a single-feature `@media (prefers-contrast: more) { :root {
… } }` (or `less`) is a theme of its own, named `contrast-more` / `contrast-less`, flat or nested,
on `:root`, `html` or `:where(html)`. Before this reading the high-contrast values were folded into
the base last-declaration-wins, which erased the base palette's collisions and ΔL\* collapses and left
the high-contrast palette itself unaudited; now each is audited as its own palette beside `root`.
`(prefers-contrast: no-preference)` and `custom` name no alternate palette and keep the folded reading.

Two more single-condition palettes are read the same way: a bare `@media print { :root { … } }` is a
theme named `print`, and `@media (forced-colors: active) { :root { … } }` (also with `only`/`screen`/`all`)
is a theme named `forced-colors`, flat or nested, on `:root`, `html` or `:where(html)`. Before this reading
a print block's light values were folded into the base, which erased the screen palette's collisions, and
a forced-colors block's system colours (`Canvas`, `CanvasText`) left every base token "unread". Because
such blocks restate only a few tokens (a print block) or swap a few for system colours the browser then
enforces (forced-colors), two judgements that read a theme's partial coverage as evidence are not applied
to them: `family-consistency` does not fire on a `print` or `forced-colors` theme, and a `forced-colors`
theme is not a witness that two names are *meant* to be equal (two names both `Canvas` there is the medium
collapsing them). `(forced-colors: none)` keeps the folded reading.

A class-based theme is a theme too. `.dark` or `.light` on a bare, `html`, `body` or `:root` subject —
`.dark { … }`, `html.dark { … }`, `body.dark { … }`, `:root.dark { … }`, the way Tailwind's
`darkMode: "class"` and shadcn write it — resolves as the `dark` / `light` theme, the same names the
media query and `[data-theme="dark"]` use, so all the spellings land in one table (last declaration in
source order winning). `:root.dark` is the dark scope, not the base: it no longer overwrites the light
palette. The zero-specificity grouping spellings of the same scope — `:root:is(.dark)`, `:root:where([data-theme="dark"])`,
`:where(:root)[data-theme="dark"]`, `:is(:root, html)[data-theme="dark"]` — are the dark scope only too; a
grouping with no theme witness (`:root:is(.sidebar-open)`) keeps its reading. The boundary is exactly those two class names on those subjects: `.dark .card { … }` (a
descendant — its subject is `.card`), `:root:not(.dark)` (a negation, still the base scope),
`:root:hover`, a second class (`.dark.card`) and another element (`div.dark`) are not themes and keep
their current reading. Any OTHER class name — `.theme-dark`, `.high-contrast` — is not a theme by
default, and a palette written under such a name is half-read (its declarations never reach a theme
table, or under a `:root`-prefixed spelling fold last-wins into the base). That is configurable: name
the class themes your convention stands for in `themeguard.config.json` —
`{"themes": ["theme-dark", "high-contrast"]}` — and each entry becomes a theme of its own, named as
spelled, on exactly the subjects `.dark`/`.light` accept. The value is the theme NAME — the class
without its dot — never a selector, and the built-in spellings need no entry. When a stylesheet
declares a palette variant under a class nothing spells and no configuration names — whatever other
themes the sheet reads, so `[data-theme="dark"]` plus an unnamed `.high-contrast` refuses, and so does a
`themes` list that misses one of several palette classes — the audit refuses (exit `2`) naming every
such class and this key, rather than report success on a half-read palette; a
stylesheet with no palette variant in any class audits exactly as before, configured or not. A
"palette variant" is a class that restates the base palette — at least half of the base tokens, and at
least three — so a component overriding a token or two (`.card-compact { --radius: 2px; }`) is
ordinary and never refuses. With no `:root` base to restate, the classes (or attribute values) are
measured against each other instead: one that shares at least three colour-valued token names with a
sibling (`.theme-light` / `.theme-dark`, `[data-skin=warm]` / `[data-skin=night]`) is a palette variant and refuses
the same way, while a lone class or siblings sharing only lengths and sizes stay quiet.

One boundary is refused rather than merely documented: a palette restated on `body` BENEATH a
recognised theme — `.dark body { … }`, `html.dark body { … }`, `[data-theme=dark] > body { … }`, a
configured `.theme-dark body`. `body`'s only ancestor is `html`, so the block is unambiguously the
theme's palette written one level down, yet a descendant is read as a component and its declarations
reach no theme table. Once it restates at least half of the base palette (and at least three of its
names) — the same bar the unnamed-class and unnamed-attribute refusals use — themeguard exits 2 naming
the selector instead of reporting success on a half-read sheet; the fix is to write the palette on the
theme itself (`.dark { … }`, `html.dark { … }`, `[data-theme=dark] { … }`). Smaller overrides, other
subjects (`.dark .card`, `.dark main`, `.dark #app`) and unrecognised ancestors keep today's reading.

Likewise refused: a full palette written on `:root` under a STATE — the CSS-only dark toggle
`:root:has(#dark:checked) { … }`, `:root:focus-within`, `:root:target`, `:root:lang(ar)`. `:root` is
the base scope, so such a block folds last-wins into the base table: it erases the base's own
collisions (or reports a false one) and the conditional palette is never audited. Once a `:root` block
carrying a state pseudo-class restates at least half of the base palette (and at least three of its
names) — the same bar again — themeguard exits 2 naming the selector; write the palette on a
recognised spelling (`:root.dark`, `[data-theme=dark]`, or a `prefers-color-scheme` block). A small
conditional override (`:root:has(#dark:checked) { --accent: red; }`), negation-only spellings
(`:root:not(.dark)`) and a second plain `:root` block keep today's reading.
One state spelling is read rather than refused: daisyUI's theme controller, `:root:has(<element>.theme-controller[value=X]:checked)`
(any element name or none, bare or quoted `X`, one compound argument), is theme `X`, the fact `[data-theme=X]` states. Anything
narrower or different (`:root:has(#dark:checked)`, `:root:has(input.theme-controller:checked)` with no `value`,
`:root:has(.toggle[value=dark]:checked)`) is still refused.

Likewise refused: a full palette written under an attribute selector with an operator other than `=` —
`[data-theme^="dark"]`, `[data-theme*=dark]`, `:root[data-theme~=dark]`, an unconfigured
`[data-mode~="dark"]`, `:host([data-theme^="dark"])` over a `:host` base (`~= ^= $= *= |=`, case flag
allowed). Those are not read as themes (below), so a
bare block never reaches a theme table and a `:root[…]` block folds last-wins into the base: either way
the palette goes unaudited. Once such a bare, `html`, `body` or `:host(...)` block restates at least half of the base
palette (and at least three of its names), or a `:root[…]` block restates at least half — the same bar
again — themeguard exits 2 naming the selector, the operator and the attribute (and, for an imported
file, the file); rewrite it as one block per value with `=` (`[data-theme="dark"]`), or name an
unrecognised attribute in `themeAttributes`. Smaller blocks (`[class*="btn-"] { --pad: 2rem; }`,
`[data-size^="l"] { … }`) keep today's reading.

Likewise refused: a full palette written on a MULTI-CLASS compound — `html.dark.compact`,
`.dark.compact`, `.compact.dark`, `body.dark.compact`, `:host(.dark.compact)`, or a
`:root`-prefixed one (`:root.dark-theme.compact`). themeguard reads a theme class one at a time, so a
second class on the same compound makes the block unread: a bare/html/body spelling reaches no theme
table and a `:root`-prefixed one folds last-wins into the base — either way the palette goes unaudited
(a compound is not a theme name, so `themes` cannot stand for it). Once such a bare, `html`, `body`,
`:root` or `:host(...)` compound restates at least half of the base palette (and at least three of its
names) — the same bar again — themeguard exits 2 naming the selector; write one block per class
(`.dark { … }` beside the second class's own block), or name the palette's single class in `themes`.
Smaller blocks (`html.dark.compact { --x: 1px; }`, `.btn.primary { --pad: 2rem; }`) keep today's
reading, as do combinators (`html.dark .compact.x` is a component, not a compound) and compounds
carrying an attribute (`[data-theme=dark].compact` already reads as that theme).

Likewise refused: a full palette written on a compound carrying BOTH a class and an attribute no theme
name spells — `[data-skin="night"].compact`, `.compact[data-skin=night]`, `html[data-skin=night].compact`,
`:root[data-skin=night].compact`, `[data-theme^="dark"].compact`, `:host([data-skin=night].compact)`. The
class reader sees one class and no attribute, the attribute readers see a leftover class, so the block
reaches no theme table (bare/`html`/`body`) or folds last-wins into the base (`:root[…]`) and the palette
goes unaudited. Once such a compound restates at least half of the base palette (and, off `:root`, at
least three of its names) — the same bar again — themeguard exits 2 naming the selector; name the
attribute in `themeAttributes` (`{"themeAttributes": ["data-skin"]}` reads the whole family as theme
`night`) or write the palette on the attribute alone. Smaller blocks (`[data-size=lg].compact { --pad: 2rem; }`)
keep today's reading, as do combinators (`[data-skin=night] .compact` is a component) and the recognised
spellings (`[data-theme=dark].compact` reads as theme `dark`).

The attribute form is recognised under two built-in attribute names, `data-theme` and Bootstrap 5.3's
`data-bs-theme` (`[data-bs-theme=dark]`, quoted or not): the theme is the attribute value, so `light` /
`dark` land in the same tables whichever spelling is used, and a compound subject such as
`.navbar[data-bs-theme=dark]` is classified exactly as `.navbar[data-theme=dark]` is. Other attribute
names (`data-mode`, `data-color-scheme`, …) are not themes by default, and a palette written under one is
half-read in the same way an unnamed class is (a bare `[attr=value]` block never reaches a theme table;
`:root[attr=value]` folds last-wins into the base). That is configurable too: name the attributes your
convention writes themes under in `themeguard.config.json` — `{"themeAttributes": ["data-md-color-scheme"]}`
for mkdocs-material's `[data-md-color-scheme=slate]`, `data-mantine-color-scheme` for Mantine,
`data-color-mode` for GitHub Primer, `data-mui-color-scheme` for MUI — and each attribute's VALUE becomes a
theme (`slate`, `dark`) on exactly the subjects `data-theme` accepts. The entry is the attribute NAME,
never a selector (`[data-md-color-scheme]` is an error). When a stylesheet declares a palette variant
under an attribute nothing names — a bare `[attr=value]` or `html[attr=value]` restating at least half of
the base tokens and at least three, or a `:root[attr=value]` restating at least half — the audit refuses
(exit `2`) naming every such attribute and the `themeAttributes` key, on the same bar as the class
refusal, so a component override such as `[data-size=lg] { --pad: 2rem; }` never refuses.

Deliberately not taken: a media prelude whose condition is more than the one feature — a comma list
(an OR of conditions), a second feature (`… and (min-width: …)`), a non-screen type beside a feature (`print and (min-width: …)`) — and
`@supports`/`@layer` conditions all keep today's reading, folded into the base. A palette selected by
*part* of a compound condition is not a palette of its own; modelling that honestly needs
condition-aware tables, which this package does not pretend to have. That includes the compound
`(prefers-color-scheme: dark) and (prefers-contrast: more)`, and a colour-scheme query nested inside a
contrast one (or the reverse) — likewise any two of the colour-scheme, contrast, `print` and
`forced-colors` conditions nested in one another.

Likewise not taken: the attribute operators other than `=` — `|=`, `~=`, `^=`, `$=`, `*=` — whose
substring and list matches select a *set* of values, not one theme. `[data-theme|=dark]` and the like keep
today's reading (not a theme) — but a full palette written under one of them is refused, not read (see the
operator-attribute refusal above); the `=` operator's optional `i`/`s` flag is read (see "Naming your attribute
themes").

**`@scope`.** Inside `@scope (<root>) { … }` the selectors `:scope` and `&` denote the root, and declarations
written directly in the body are declarations on it. themeguard reads the root where a parent rule would stand, so
`@scope (.dark) { :scope { … } }` is the same palette as `.dark { … }`, `@scope ([data-theme=dark])` as
`[data-theme=dark]`, `@scope (:root.dark)` as `:root.dark`, and a class named in the `themes` key
(`@scope (.hc)` with `{"themes": ["hc"]}`) is that theme. A palette under a root themeguard cannot recognise meets
the same refusal its flat `.hc { … }` twin does (exit `2`, naming the class and the `themes` key); a component scope
(`@scope (.card) { :scope { --card-bg: … } }`) stays an `other` scope with no refusal, and so does a descendant
inside the scope (`:scope .child { … }`, or a bare `.child { … }`).

Deliberately not taken: a `to (<limit>)` clause, a root that is a selector list (`@scope (.dark, .hc)`) or carries
a combinator (`@scope (.a .b)`), and a bare `@scope { … }` all keep today's reading — a transparent nesting
at-rule whose `:scope` block is an `other` scope. Scoping proximity and the lower limit are not modelled: the root
is taken to be the element the selector names, wherever it sits.

### Colour formats

A token is judged only if its value is a colour themeguard can place in sRGB. Recognised:

- hex (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`);
- `rgb()`/`rgba()` and `hsl()`/`hsla()`, in the legacy comma and the modern space + `/ alpha` syntax, with hue units `deg`/`grad`/`rad`/`turn` on `hsl()`; a negative saturation clamps to 0 (CSS Color 4), so `hsl(120 -10% 50%)` is `#808080`; saturation above 100% is not clamped.
- a custom property holding a **bare HSL channel triple** — exactly `<hue> <pct> <pct>`, optionally `/ <alpha>`
  (`--background: 222 47% 11%`, the shadcn/ui and Tailwind v3 convention, consumed as
  `hsl(var(--background))`) — read as the `hsl()` of the same channels, so it reports exactly what
  `hsl(222 47% 11%)` would. Two percentages after a hue is unambiguous, so no wrapper is inferred from the
  consumer. A bare `R G B` triple of three numbers is read only through wrapper evidence (next bullet);
- a custom property holding a **bare `R G B` channel triple** — three numbers, space or comma separated,
  optionally `/ <alpha>` (`--bg: 255 255 255` or `--bg: 255, 255, 255`, the Tailwind v3 / Bootstrap
  convention) — read as the `rgb()` of the same channels when the stylesheet's own uses prove the wrapper:
  the name has at least one `var()` use in the audited `@import` closure and *every* use is the sole leading
  argument of `rgb()`/`rgba()` (`rgb(var(--bg))`, `rgb(var(--bg) / .9)`, `rgba(var(--bg), .9)`). Evidence is
  per name across all themes. The config's `consumers` files add wrapper evidence too — a consumer's
  `rgb(var(--bg) / <alpha-value>)` counts as an rgb use of `--bg` (for this and nothing else; `dead-token`
  crediting is unchanged), and a consumer's non-rgb use of the name spoils it like a stylesheet's would.
  Anything else stays unread and named as `channel-triple` (below): a bare `var(--bg)`, `hsl(var(--bg))`,
  a use inside `calc()` / `color-mix()` operand position, a `var()` with a fallback, mixed evidence, a
  triple nothing uses, or an alpha that is not a number (`<alpha-value>`);
- `oklch()`, `oklab()`, `lab()`, `lch()` and `hwb()` in the space-separated `/ alpha` syntax, with
  percentage or number channels, the `none` keyword read as 0, and hue units `deg`/`grad`/`rad`/`turn`;
- `color(srgb r g b)`, optionally `/ alpha`;
- the CSS named-colour keywords (`white`, `rebeccapurple`, …) and `transparent`.

A custom property's `!important` flag is ignored when reading its colour (the cascade priority itself is not modelled).

The non-sRGB functions are converted with the standard CSS Color 4 matrices and then **clipped per
channel** into sRGB and quantised to 0–255, exactly like the legacy forms. There is no gamut mapping: a
high-chroma `oklch()` that lies outside sRGB is clipped, so it can differ from what a wide-gamut display
paints. A stylesheet written in `oklch()` therefore reports the same findings as its hex twin.

`color-mix(in srgb | srgb-linear | oklab, A [N%], B [M%])` is evaluated too, over any operands themeguard already
reads (nested `color-mix()` included): CSS Color 5 percentage normalisation (both omitted is 50/50, one
omitted is 100 minus the other, a sum above 100 is scaled, a sum below 100 multiplies the result's alpha;
a negative or over-100 percentage, or `0% 0%`, is not a colour) and **premultiplied-alpha** interpolation,
so a `transparent` operand fades the mix without darkening it, quantised to 0–255 like every other form.
In the resolver a `var()` operand is replaced by that operand's resolved colour **in the same theme's
view** — `color-mix(in srgb, var(--accent) 15%, var(--surface))` is one colour in `:root` and another in a
theme that redefines `--surface` — and `resolvedValue` becomes the substituted text
(`color-mix(in srgb, #22C55E 15%, #0F172A)`) while `declaredValue` stays as written. An `oklab` mix
interpolates L, a and b independently (premultiplied, same percentage rules) and converts back through
the matrices an `oklab()` literal uses; a result outside the sRGB gamut is **clipped per channel**, exactly
like an `oklch()` literal — there is no gamut mapping. `lab` is deliberately **not** evaluated:
themeguard has the conversion matrices but no independently computed reference to calibrate a mix
against, so it declines rather than ship an unchecked number.

`light-dark(A, B)` is evaluated too, **per theme view**: a view named `dark` — the media query, the
`.dark` class, `[data-theme=dark]`, compared case-insensitively, because the theme name is the only
colour-scheme signal the parser carries — paints the dark arm B, and every other view (`root`,
`light`, a custom theme such as `winter`) paints the light arm A, the CSS default. The chosen arm is
resolved exactly like a `color-mix()` operand, so it may be a colour, a `var()` or a readable
`color-mix()`; `resolvedValue` becomes that arm's resolved text in the view and `declaredValue` stays
the `light-dark()` call as written. An arm that does not resolve to a colour leaves the token unread
**in that view only** — the other view still judges its own arm. Whole-value only: a `light-dark()`
embedded in a compound value (a shadow, a border shorthand) and an `@property` `initial-value` stay
unread.

Because `light-dark()` speaks for the dark view itself, a base palette that writes it — at `:root` or
in the `@theme inline` alias layer — gains a theme when the sheet declares none named `dark`: the
resolver mints an **implicit `dark` view** whose every token is inherited from `:root`, each
`light-dark()` taking its dark arm, so a collision that exists only in the dark arm is reachable.
A pair whose two declarations are both whole-value `light-dark()` calls with equal arms in both views counts as the author restating the equality, so the collision rule treats it as intended exactly as it does the hex-plus-dark-block twin; equal in only one arm, or written as `light-dark()` on only one of the two names, does not.
Coverage marks the row `implicit: true` and the prose prints `dark (implicit)`, so it is never
mistaken for a declared block; a finding measured in it carries `theme: "dark"` either way, and a
suppression scoped to that theme aims at it exactly as at a declared block. Declaring a dark theme by
any spelling (`.dark`, `[data-theme=dark]`, the media query) is the author speaking for that view
themselves, and mints nothing.

A whole-value `rgb()` / `rgba()` / `hsl()` / `hsla()` / `hwb()` / `lab()` / `lch()` / `oklab()` / `oklch()`
call whose arguments are `var()` references is evaluated per theme view as well: each top-level
`var(--x[, fallback])` argument is resolved in THAT view and its text (a number, percentage, angle,
`none`, or a bare `H S L` triple such as `222 47% 11%`) substituted, so `--card: hsl(var(--h) 60% 50%)`
with `--h: 120` in the dark theme reads as `hsl(120 60% 50%)` there and as the root's own hue in `root`,
and the shadcn alpha idiom `hsl(var(--primary) / 0.4)` reads as `hsl(222 47% 11% / 0.4)`. A `var()`
fallback participates as it does everywhere else (`hsl(var(--h, 220) 50% 50%)` with `--h` undeclared
reads as `hsl(220 50% 50%)`). The token then enters collision, scale-collapse and contrast exactly as
its literal twin does; `declaredValue` stays as written. Only a whole-value call is evaluated — a
shadow or border shorthand containing `rgb(var(--x))` is untouched.

A whole-value **relative colour** in `rgb()` / `rgba()` / `hsl()` / `hsla()` / `oklab()` / `oklch()` —
`--hover: oklch(from var(--brand) calc(l - 0.1) c h)`, `--ring: rgb(from var(--brand) r g b / 0.4)` — is
evaluated per theme view too. The origin (a literal colour or a `var()` chain) is resolved in THAT view,
converted into the function's own space to bind the channel keywords (`r g b`, `h s l` with `s` and `l` as
0–100 numbers, `l a b`, `l c h`, plus `alpha`), and each of the three channel slots and the optional alpha
slot — a bare keyword, a number or percentage, or a `calc()` over keywords, numbers and percentages with
`+ - * /` and parentheses — is computed; an omitted alpha is the origin's own. Every keyword of the
function's own space is valid in every slot (`oklch(from #fff h c l)` is evaluated as written), and an
achromatic origin's hue keyword is 0. The token then enters collision, scale-collapse and contrast as its
literal twin does; `declaredValue` stays as written. An origin that is not a colour in the view, a `var()`,
`none`, another function or a keyword of another space in a slot, an unspaced `+`/`-` in `calc()` or a
division by zero leaves the token unread, named `relative-color`; so do `hwb()`, `lab()`, `lch()` and
`color()` relative forms, which are not evaluated. The origin is the sRGB colour themeguard placed it at,
so an out-of-gamut origin is already clipped.

The boundary: values that are not a fixed colour themeguard can place in sRGB are not colours to it —
a `color-mix()` in a polar (`hsl`/`hwb`/`lch`/`oklch`), `xyz*` or `lab` space, with a hue
interpolation method, or with an operand it cannot read (`currentColor`, a system colour, `light-dark()`,
a `calc()`, or a `var()` that is unresolved, loops, or is not a colour), a `light-dark()` whose chosen arm
does not resolve to a colour, relative colour syntax that is not evaluated (a `hwb()` / `lab()` / `lch()` / `color()` `from` form, or an `rgb()` / `hsl()` / `oklab()` / `oklch()` `from` form whose origin is not a colour in the view or whose channel slot holds a `var()`, `none`, another function or a keyword of another space), an `rgb()` / `hsl()` / `hwb()` / `lab()` / `lch()` /
`oklab()` / `oklch()` call with a `var()` or `calc()` argument that is not evaluated in the view
(`calc(var(--h) + 10)`, a `var()` that is undeclared without a fallback, loops or resolves to a
non-numeric word such as `red`, a `var()` nested inside another function's argument — named
`functional-color(var/calc)`), `color()` in any
space other than `srgb` (`display-p3`, `rec2020`, …), system colours, `currentColor` and a bare
three-number value such as `255 255 255` or `255, 255, 255` (the Tailwind v3 / Bootstrap `rgb(var(--x))`
channel shape — read when every use of the token is an `rgb()`/`rgba()` wrapper, and otherwise, with no or
mixed wrapper evidence, named as `channel-triple` rather than guessed). A token with
such a value is classified `non-color` and is left out of the colour rules — but not silently: the
report's counted **`unread-colors`** section names every such token (`--bg (light-dark) in theme
"root", declared at line 2`), with a per-theme headline of how many tokens that is of the theme's
total, and prints a "nothing left out" line at zero. It lists only a value that *is* the unread syntax
(one `light-dark()` / declined `color-mix()` / relative-colour that is not evaluated / colour-function with a `var()` or `calc()` argument not evaluated in the view / non-sRGB `color()` call, or `currentColor` / a
system-colour keyword / a bare three-number `channel-triple`, on its own) — never a length, a font stack or a shadow — and it is facts, not
findings: it never moves the exit code. In `--json` it is `unreadColors` — `{theme, token, syntax,
line, declaration}` rows (plus `importOrigin` for a declaration spliced in over `@import`), always
present, an empty array at zero. A value that merely does not parse is still left out without a line;
the section covers the colour syntax the parser documents it does not read.

One file set per audit, one declared composition per file. Reference resolution does not cross files a
human merely *listed together*: `themeguard a.css b.css` audits two independent sheets, because nothing in
the source says how they relate, and a rule that guessed at a relationship would report defects in a
document nobody wrote. What does cross is what the source *declares*: an `@import` edge is composition with
CSS-defined semantics, and along it the audit reads one document — see
[Stylesheets composed with `@import`](#stylesheets-composed-with-import) — and so does a relationship *you* declare
in the config: a layout that links a token sheet beside every page sheet, with no `@import` between them, says so
through [`shared`](#sheets-a-layout-loads-together--shared), and a name the page itself establishes in its markup
or JS — an inline `style="--cols: …"` attribute, a `setProperty('--mx', …)` call — says so through
[`inline`](#the-pages-own-inline-style-surface--inline) (or, when the page itself is the named host entry,
through nothing: its own markup is credited).

## Install

```bash
npm install --save-dev themeguard
```

## Usage

One command, three output options (`--json`, `--github`, `--suppress-entries`) — point it at a CSS file, or at a directory of them (see [Directories](#directories--themeguard-dir)).

```bash
npx themeguard path/to/application.css
```

`themeguard --help` (or `-h`) prints the usage, the exit-code contract and a pointer to this README, and
`themeguard --version` prints the installed version; both exit `0` without auditing anything, wherever they
appear among the arguments (help wins over version). They are the only arguments besides `--json`, `--github`, `--suppress-entries` and `--reason <text>` that are not
stylesheet paths (or directories).

Several stylesheets take one invocation — the positionals repeat:

```bash
npx themeguard web/app.css admin/panel.css
```

Each file is audited **independently** — each through its own import closure — and each prints its own
report under its own `themeguard — <path>` header: the config governing a stylesheet — the nearest
`themeguard.config.json` beside it or above it — governs that stylesheet alone, and one POSITIONAL's
tokens are invisible to the next. Files named together on a command line state
no relationship, and none is invented; the only thing that crosses is what a file's own text declares,
along the `@import` edges
[Stylesheets composed with `@import`](#stylesheets-composed-with-import) covers. The invocation fails
fast on the first file that cannot be audited (unreadable, an unhonourable config beside it or above it, a
malformed directive in it): the reports already printed stand, and the error names the file that
stopped the run. Otherwise the per-file outcomes aggregate into **one exit code for the
invocation**, precedence `2 > 1 > 0` — any file errored, `2`; else any file reported unsuppressed
findings, `1`; else `0`. A pipeline or pre-commit hook gets one invocation and one verdict over a
whole project's stylesheets, instead of N runs and a hand-ORed aggregate that one mistyped path
silently poisons.

### Directories — `themeguard <dir>`

A positional that is a **directory** stands for the `*.css` files and the `.vue` / `.svelte` / `.astro`
components with a CSS `<style>` block under it, so a CI job or a pre-commit
hook does not depend on shell glob expansion (which cmd.exe and PowerShell do not do, and which quoted
CI globs deliver literally):

```bash
npx themeguard src/styles
npx themeguard --json web/ admin/panel.css
```

- Discovery is **recursive** and the files are audited in **sorted** order (a plain string sort of the
  paths, independent of locale); positionals keep their argument order. `.pcss` and `.scss` are not
  discovered, and neither are `.html` / `.htm` — in a directory they are mostly build output and pages, so
  they stay named-only (name one and its `<style>` blocks are audited). The run does not say nothing about
  them, though: one stderr note counts the stylesheet source files it did not read (`.pcss`, `.postcss`,
  `.scss`, `.sass`, `.less`, `.styl`, `.stylus`; preprocessor kinds first, path order, capped at 20 with
  `and N more`) and lists each; a file you name, one an audited entry `@import`s, or one under an `exclude`
  is not listed. With `--json` a final `{"unreadSources":[{"path":…}]}` line follows `skippedComponents`
  (uncapped, only when non-empty). It never moves the exit code, and `--github` adds no annotation for it.
- A discovered **component without a CSS `<style>` block** (none at all, or only `lang="scss"`-style
  preprocessor blocks) is **skipped, not an error** — it never moves the exit code. One note on stderr
  counts the skipped components and names the non-CSS block kinds, then lists each skipped component on
  its own indented line, as the walk produced the path: `[lang="scss"]` (the actual non-CSS kinds — a real
  coverage hole) or `[no <style>]` (markup only). Preprocessor components come first, each group in path
  order; the list stops at 20 with a trailing `and N more`. With `--json`, a final stdout line
  `{"skippedComponents":[{"path":"src/S1.vue","kinds":["lang=\"scss\""]},{"path":"src/Plain.vue","kinds":[]}]}`
  follows the per-file reports — the same order, **not capped**, printed only when something was skipped
  (so a run that skipped nothing is byte-identical to before) and not printed when the run ends early
  with exit `2`. It has no `path`/`findings` key at the top level, so `jq 'select(.path)'` consumers are
  unaffected. `--github` keeps the list on stderr only (no annotation without a line). A component you
  **name** without one still exits `2`, as above, and is not listed as skipped. An
  `@import` inside a component's `<style>` folds the partial into that component like any other import.
  Auditing stays per file: a token declared in one component's `:root` and read only in another component
  is a dead token in the first.
- `node_modules` and dot-directories (`.git`, `.cache`, …) are skipped, at any depth. So is anything the
  config's [`exclude`](#keeping-build-output-and-vendored-css-out-of-a-directory-run--exclude) key names
  (generated and vendored CSS); `.gitignore` is not consulted.
- Symlinked **directories are not followed**, which rules out cycles; a symlink to a `*.css` file is
  discovered like the file it points at.
- Each discovered file is audited exactly as a named file is: its own import closure, its own nearest
  config, the same `themeguard — <path>` header (or NDJSON line), and the same `2 > 1 > 0` aggregate.
- A directory with no `*.css` file and no component with a CSS `<style>` block is a **usage error**: exit
  `2` with `themeguard: no *.css or component (.vue/.svelte/.astro) files with a CSS <style> block found
  in <dir>` on stderr, before anything is audited — never a silent green.
- **Imported partials are folded.** A discovered file that another discovered file `@import`s (directly or
  through the closure) is not audited as an entry of its own: its findings already arrive through the
  importer's closure, and auditing it alone reports the false dead-token / unresolved-reference findings
  the closure exists to prevent. One note on stderr states how many files were folded (stdout stays pure
  prose or pure NDJSON). Two files that import each other are peers and both stay. There is no opt-out
  flag; to audit a partial on its own, name it on the command line.
- **Files named explicitly are never folded** and behave exactly as before; a file named explicitly and
  also discovered is audited once, at its named position.

### `--json` — the report as data

`--json` replaces the prose on stdout with **NDJSON** — one compact JSON object
per stylesheet, written as that file completes, in argument order:

```bash
npx themeguard --json src/*.css
```

The object is the **same report the library returns**, verbatim, with the audited `path` in front of it:
`findings` (each with its `rule`, `theme`, `tokens`, `message`, `evidence` and its `sites`, each naming
a token, a line and — only when the position arrived over an `@import` edge — the imported file it was
spliced from),
`countsByRule`, `suppressed`, `unmatchedSuppressions`, `suppressedDisabled` (the policy's findings
set-aside: `{finding, rule, reason}` rows, the reason the policy's own marker, verbatim — see
[Turning a rule off for the project](#turning-a-rule-off-for-the-project--suppress-rule)), `skipped`
(each row's `reason` one of
`translucent` / `not-a-color` / `absent` / `unresolvable`, and an `absent` row carrying the additive
`declaredIn` pointer — **absent**, never `null`, on every other reason), `skippedDisabled` (the skipped
channel's own policy set-aside, `{skipped, rule, reason}` rows carrying the pair whole — empty, not
absent, wherever no rule is off, exactly like `suppressedDisabled`) `coverage` and `unreadColors` (the
`non-color` tokens whose colour syntax the colour rules do not read — empty, not absent, at zero). Nothing is
renamed, summarized or dropped. The prose renderer is a lossy projection of that object — sites become
clause text, evidence becomes sentence fragments, scopes become bracket suffixes — so a caller that
wanted *which file, which token, which line* had to scrape sentences shaped for people.

One key is the CLI's own rather than the library's, and it is additive: an `unmatchedSuppressions` row
whose judgement names a live finding in another file of the closure carries `crossFileAim`, `{rule,
site}` — the machine form of the prose's `— matches a live …` clause, so the pointer is read as data
instead of regexed out of a sentence. The key is **absent** (never `null`) on every row without one, the
same absent-never-`null` discipline `sites` carries on `origin`. A second such key rides the same discipline:
`themelessAim`, `{rule}` — the machine form of the dead-theme-scope clause, on a row whose `theme` scope
names a rule that reports no theme at all. A third rides it too: `skippedAim`,
`{theme, base, state, reason}` — the machine form of the kept-skipped clause, the unmeasurable pair an
entry's conjuncts match spelled exactly as the skipped section prints it. And a fourth — the section's
oldest tell, given its key last: `siblingAim`, `{file}` — the machine form of the fate line, on a row
whose `file` scope names a sibling stylesheet this config governs; the key names the file whose own
report states the judgement's fate, read as the audit reads the scope (`fileResolved` once resolved,
the written spelling otherwise), and it is absent on the rows the fate line itself does not vouch for
(a scope resolving beyond the config's home, where the boundary line speaks, and a scope naming this
very sheet, where the advice would be circular). See
[When a judgement matches nothing](#when-a-judgement-matches-nothing--unmatched-n).

It composes with `jq` the way a per-line stream should:

```bash
themeguard --json src/*.css | jq -c 'select(.findings | length > 0)'
themeguard --json src/*.css | jq -r '.path as $p | .findings[] | "\($p): [\(.rule)] \(.message)"'
```

Three properties a pipeline caller may rely on:

- **The exit codes are unchanged.** The flag adds a channel; it does not move the verdict. Branch on the
  number exactly as today, and parse stdout for the detail behind it.
- **stdout is never mixed.** It is either pure prose or pure NDJSON — usage errors, unreadable files, an
  unhonourable config and a malformed directive stay on **stderr as prose** in both modes — so every line
  of a `--json` run parses without a mode check.
- **Fail-fast keeps the lines already written.** The first file that cannot be audited ends the invocation
  with `2`, and the JSON lines for the files before it are already on stdout — which is why this is NDJSON
  rather than one array, whose closing bracket a fail-fast run never reaches.

The flag is accepted in any position among the paths, and repeating it changes nothing. There is no short
alias. Everything that is not `--json`, `--github`, `--suppress-entries`, `--reason <text>`, `--help`/`-h` or `--version` is a positional, exactly as before — an
unknown `--flag` is read as a path and fails as one — and `themeguard --json` with no stylesheet is the usage error it has always
been, never a silent success.

Run over this repository's own calibration fixture (a real 97 KB Tailwind stylesheet with two themes,
vendored at `tests/fixtures/application.tailwind.css`), it prints:

```
themeguard — tests/fixtures/application.tailwind.css

collision (11)
  [collision] --app-border and --app-surface-raised both resolve to #1E293B in theme "root". They are separate roles, and theme "winter" declares them apart — so this theme is repainting one with the other. Declared at lines 41 and 33.
  [collision] --app-cta and --app-success both resolve to #22C55E in theme "root". They are separate roles, and theme "winter" declares them apart — so this theme is repainting one with the other. Declared at lines 29 and 54.
  … 9 more, across both themes

dead-token (2)
  [dead-token] --topbar-height is declared at :root:402 and no var() in this stylesheet references it.
  [dead-token] --transition-slow is declared at :root:407 and no var() in this stylesheet references it.

scale-collapse (2)
  [scale-collapse] --app-accent-ink-hover is ΔL* 3.90 from --app-accent-ink in theme "root" — under the 4 needed for a visible step, so the hover state is not distinguishable from the resting one. Declared at lines 376 and 375.
  [scale-collapse] --app-accent-ink-hover is ΔL* 3.45 from --app-accent-ink in theme "winter" — under the 4 needed for a visible step, so the hover state is not distinguishable from the resting one. Declared at lines 551 and 550.

family-consistency (7)
  [family-consistency] --app-cta-solid-hover is inherited from :root in theme "winter" (resolving to #4ADE80) while the same theme declares --app-cta, --app-cta-hover — the theme tunes this family, so the member it does not re-declare silently keeps the base value. Declared at line 312.
  [family-consistency] --app-success is inherited from :root in theme "winter" (resolving to #22C55E) while the same theme declares --app-success-border, --app-success-on-surface, --app-success-soft, --app-success-surface, --app-success-toast-surface — the theme tunes this family, so the member it does not re-declare silently keeps the base value. Declared at line 54.
  … 5 more

unresolved-reference (0)

cycle-reference (0)

duplicate-declaration (0)

unresolved-import (0)
theme-partial-token (0)

skipped (0)
  nothing skipped — every pair rule 3 derived was measurable.

suppressed (0)
  nothing suppressed — every finding above is one the report stands behind.

unmatched (0)
  nothing unmatched — every recorded judgement still covers a finding this report carries.

suppressed-disabled (0)
  nothing disabled by policy — every finding above was reported by a rule the project has not turned off.

coverage (2 themes, 73 base tokens)
  root: declares all 73 base tokens, inherits 0.
  winter: declares 51 of 73 base tokens, inherits 22 (8 color / 14 non-color).
    [inherited] --app-success (color)
    [inherited] --app-focus-ring-width (non-color)
    … 20 more — every base token each theme inherits, named

unread-colors (0)
  nothing left out — every colour-valued token was read by the colour rules.

22 findings: 11 collision, 2 dead-token, 2 scale-collapse, 7 family-consistency, 0 unresolved-reference, 0 cycle-reference, 0 duplicate-declaration, 0 unresolved-import, 0 theme-partial-token.
```

`color-mix()` evaluation is what moved the `unread-colors` block: before it, the fixture printed
`unread-colors (8)` / `root: 8 of 137 tokens not read` — the four `--app-*-toast-surface` tokens and their four
`--color-app-*` aliases, all `color-mix(in srgb, var(--app-X) 12–15%, var(--app-surface))`. Measured
after, all eight are read and the section is `unread-colors (0)`. The four resolve in `:root` to
`#123132`, `#2A1C2D`, `#322B25` and `#162749` — exactly the values the sheet's own comment (lines 89–92)
hand-computes — and `winter` is unchanged, because it overrides them to plain `--app-*-surface` hexes
(lines 459–462). The report is otherwise byte-for-byte what it was: the same 22 findings in the same
counts, **no new finding** — the newly read colours collide with nothing — so there is no new finding to be
a false positive against those comments.

Four things in that output are deliberate and worth reading.

**All nine rule headings print even at zero.** A rule that reports nothing and a rule that did not run
look identical if the heading is omitted, and "nothing here" reads as a pass.

**`skipped` is a section, not a silence — and each row says WHICH silence.** A pair rule 3 could not
measure is *unmeasured*, which is not the same claim as *clean*. Those pairs are counted and named, and
they do **not** change the exit code: they are not findings. Four reasons, split on the arms the skip
branch's own condition already evaluates rather than on a second classification beside it:

| `reason` | What it says |
|---|---|
| `translucent` | Both members are colours, at least one with alpha < 1. A translucent colour has no lightness until it is composited, and themeguard never invents a backdrop. |
| `not-a-color` | Both members **resolve**, at least one to a value that is not a colour — a length, a duration, a shadow list. |
| `absent` | At least one member is not in this theme's view at all: a `:root` declaration flows into every theme, so a miss means the name lives **only in a sibling theme's block**. The row then names that scope and each member's line — `absent — the pair is declared only in theme "winter" (--card-bg at line 10, --card-bg-hover at line 11)`. Under `--json` the same pointer rides an additive `declaredIn` key, **absent** (never `null`) on every other reason. |
| `unresolvable` | Both members are in the view and at least one `var()` chain found nothing, or came back around. The report's own `unresolved-reference` / `cycle-reference` sections — and coverage's `N unresolved` segments — already say what broke; this row now agrees with them instead of contradicting them. |

A row for a text-tier pair (`--text-muted` against `--text-faint`: `state` is the lower tier, `base` the upper) carries an additive `pairing: "text-tier"` key under `--json`, **absent** (never `null`) on every interaction-state row. A text-tier *finding* carries `evidence.pairing` / `evidence.tier` and `upperLstar` / `lowerLstar` / `upperValue` / `lowerValue` in place of the state pair's `state` / `baseLstar` / `stateLstar` / `baseValue` / `stateValue`.

The last two used to be reported as `not-a-color`, which asserted something about a value the view did
not have. Splitting them changes no count, no finding and no exit code: the rows already existed, and
only the words they say about themselves changed. The rows are also the one place a
[judgement that matched nothing](#when-a-judgement-matches-nothing--unmatched-n) can aim at something
real: an entry whose identity conjuncts match one of these pairs is not retirable against it, and its
row says so.

**`coverage` is facts, not findings.** Inheriting a token is normal — focus geometry, control sizing and
transitions are theme-independent on purpose — so the inventory never moves the exit code. It is printed
under the same discipline as `skipped` (counted, named, headline even at zero) because a theme that
silently receives a value is a fact a reader needs before the `family-consistency` findings above it make
sense; the findings are the judgement, the inventory is what they are judged against.

**`unread-colors` is facts, not findings.** It prints after `coverage`, under the same discipline
(counted, named, headline even at zero, never an exit code): the tokens whose colour the colour rules
could not read, so a stylesheet written in `color-mix(in oklch, …)` — or a `light-dark()` whose chosen
arm does not resolve — does not read as a complete audit. A theme that merely inherits an unread token
lists it too, marked `inherited from :root`.

**`@property` registrations are in both inventories.** A registration with a usable `initial-value`
mints no token row (so no rule's population moves), but it is a base-level fact: a sheet that declares
tokens *only* through `@property` is not "0 base tokens" and not "every colour-valued token was read",
which would contradict `unresolved-reference` treating the same names as declared. `coverage` takes the
declared `:root` names **plus** the registered names as its base population; a theme (or `:root`) that
declares a registered name reports it `overridden` as usual, and one that declares nothing over it reports
it `registered` — the initial value flows in. The per-theme line gains `, registered K` and the section a
`[registered] --name (kind)` row per name only when K > 0, so a sheet without registrations prints exactly
what it did before. In `--json` a theme's `registered` array is **absent**, never empty, when it has none.
`unread-colors` lists a registration whose `initial-value` is unread colour syntax
(`initial-value: light-dark(#000, #fff)`) in every theme that receives it from the registration, marked
`registered by @property at <file:line>` and `declaration: "registered"` in `--json`; the per-theme total
includes those registered tokens. A `syntax: "*"` registration with no initial value (guaranteed-invalid),
and any invalid registration, has no value to inventory and stays absent from both sections — rule 5 still
reports a `var()` naming it. Not modelled: whether the initial value parses against the syntax.

**`suppressed` is what you, not the tool, decided.** The section headline prints even at zero, under the
same discipline as `skipped` and `coverage` — an empty `suppressed` section is the visible proof that
nothing was set aside. When a `themeguard.config.json` governs the stylesheet — beside it, or the nearest
one in a directory above (see the next section) — its findings move here with their reasons quoted: out of
the counts and the exit code by declaration, never by silence.

**`unmatched` is what your judgements have to say about this run.** The complement of `suppressed`:
declared entries — config or directive — that no finding matched, named with their reasons so a
judgement that has outlived its defect announces that instead of going silent. It prints even at zero,
and like `skipped` and `coverage` it never moves the exit code. See
[When a judgement matches nothing](#when-a-judgement-matches-nothing--unmatched-n).

**`suppressed-disabled` is what your project policy decided.** The complement of the per-finding ledger:
findings reported by a rule the project turned OFF in the config's `suppress-rule` key. Where
`suppressed` records a judgement about one finding, this section records a judgement about a RULE —
"we have looked at what this rule says about this project and judged it not-a-defect" — which no list of
per-finding entries can say. It prints even at zero, under the same discipline as `skipped`, `coverage`
and `suppressed`: an empty section is the visible proof that no rule is off. Its findings leave the
counts and the exit code and carry the policy's own marker instead of a quoted reason — the policy names
rules, not prose. See
[Turning a rule off for the project](#turning-a-rule-off-for-the-project--suppress-rule).

### `--github` — annotations on the pull request

`--github` replaces the prose on stdout with one [GitHub workflow command](https://docs.github.com/en/actions/reference/workflow-commands-for-github-actions)
per **site** of each unsuppressed finding, so a finding shows up inline on the PR diff:

```
::warning file=styles/app.css,line=41,title=themeguard/collision::…message…
```

- `file` is the path as you named it on the command line (the same string `--json` calls `path`). A site
  inside an `@import`ed file has its entry-relative origin joined onto the entry file's directory.
- A finding with several sites emits one command per site, each carrying the same message. A finding with
  no `sites` is emitted without `file`/`line` rather than dropped.
- Everything is a `warning` (no severity levels). Suppressed, skipped and unmatched rows are not annotated.
- Values are escaped per GitHub's rules (`%`, CR, LF in the message; additionally `:` and `,` in properties).
- The exit codes are unchanged (`0`/`1`/`2`), diagnostics stay prose on stderr, and `--github` together with
  `--json` is a usage error (exit `2`).

```yaml
# .github/workflows/themeguard.yml
- run: npx themeguard --github web/
```

### Stylesheets composed with `@import`

A stylesheet composed from others — `@import "./tokens.css";` at the top of an application sheet — is ONE
document as far as CSS is concerned, and since 0.1.10 the audit reads it as one. `themeguard` follows the
`@import` edges the entry file's text declares and audits the whole **import closure**: a token declared in
an imported file is declared for the composing sheet's rules, and a token the composing sheet reaches with a
`var()` counts as referenced in the imported file. Without this, each file's audit lied about the other —
the composer reported every imported token as an unresolved reference, and the imported file reported its
own tokens as dead the composer was using.

What is followed, and what is deliberately not:

- **Followed:** relative specifiers — `./tokens.css`, `../shared/props.css` — written either way CSS writes
  them, `@import "./x.css";` or `@import url("./x.css");`, with or without a media suffix. Each target is
  resolved against the directory of the file whose text carries the statement, transitively, and spliced at
  the statement's position: imported rules first, the author's own after, so an importing file's
  re-declaration of an imported name wins exactly as the cascade says — and the resolver reads that merged
  document order, never per-file line numbers, which restart at 1 in every file and would silently hand the
  cascade to whichever block happened to sit deeper in its own file.
- **Skipped, silently, and never a finding:** bare package specifiers (`@import "tailwindcss"` — package
  resolution is a build step, not a source read), absolute paths and URLs. Their silence is deliberate
  and unchanged: the specifier may well resolve at build time, and reporting every bundler-handled
  path as a defect would drown the report in noise.
- **Reported:** a **relative** specifier whose target is missing or unreadable. That failure used to be
  swallowed silently too — so a sheet whose own composition could not load audited green, a
  one-character path typo shipped `No findings.` at exit 0 — while every other tool in the chain
  reports it. Since 0.1.14 the loader records each failed relative edge (with the specifier as
  written, the statement's line, the containing file, and whether the target is `missing` or
  `unreadable`), and rule 8, `unresolved-import`, turns the record into findings that move the exit
  code. An edge broken two hops in is named with its own from-file. This is the boundary of the
  audit's file-graph interest: edges the source declares are judged; files nothing imports are never
  checked.
- **Cycle-proof:** `a.css` importing `b.css` importing `a.css` terminates — a visited set splices each file
  once, however many edges point at it.
- **Cited by file:** a finding whose site lives in an imported file names the file —
  `declared at tokens.css:3` — instead of a bare `selector:line` whose line number would point into whichever
  file the reader had open. The same rule governs every rule's `Declared at …` clause: one finding's
  positions can now sit in two files, so a clause containing any imported position cites each site
  independently (`Declared at tokens.css:3 and line 7.`) rather than pooling bare line numbers that may not
  even share a file. Sites in the entry file render exactly as they always have.
- **Governed by the root's config:** `themeguard.config.json` sits beside the stylesheet you point the
  command at — or at the nearest directory above it holding one — and an unscoped entry matches by rule,
  token and theme — it has no file axis at all — so one judgement written beside the root governs findings
  living anywhere in the closure. A file-scoped entry (0.1.11's `file` field) governs the same span by
  naming it: the stylesheet it names is the ENTRY
  stylesheet, the closure's root, so whatever the invocation audited, the entry covers. `themeguard-ignore` directives are the opposite:
  a judgement written at one site of one file. Since 0.1.19 they are read from EVERY file of the closure —
  each imported file's directives stamped with that file's name — so a directive matches the sites of the
  file it was written in, by line, and never a finding from another file whose line merely coincides. The
  old entry-only fence survives as exact file matching rather than a rule about the entry: an entry-file
  directive still matches only entry-file sites (where an imported finding's line can coincide with it,
  the finding still reports and the directive is named `unmatched`), and an imported file's directive can
  never silence the entry or a sibling — only the file that carries it.

`@import` is the one cross-file relationship that is *declared in source*, which is why it is the one that is
followed: CSS defines the semantics, and the tool invents nothing. The genuinely unknown relationships — a
list of files passed on a command line, a bundler's virtual sheet, a sibling file with no import edge — stay
out of scope: `themeguard` audits one closure per invocation, and rule 5's honesty about what it cannot see
starts at that boundary.

### Suppressing deliberate findings — `themeguard.config.json`

The audit is calibrated to report what it measures, not what it approves of — so a real stylesheet that
documents its own deliberate choices (a hover intentionally a hair off its resting colour, a warning fill
that legitimately equals its border) reports them every run. To agree with the audit *with exceptions*,
put a `themeguard.config.json` **next to the stylesheet** — or in the nearest directory above it that
holds one:

```json
{
  "suppress": [
    { "rule": "scale-collapse", "token": "--app-accent-ink-hover", "reason": "deliberately subtle hover" }
  ]
}
```

Scoped entries — a deliberate collision pair in one theme, and nothing else:

```json
{
  "suppress": [
    {
      "rule": "collision",
      "tokens": ["--app-cta", "--app-success"],
      "theme": "root",
      "reason": "the cta is deliberately the success colour, in the base palette only"
    }
  ]
}
```

A file-scoped entry — a judgement recorded against one stylesheet of a directory that shares one config
(the config may sit in the stylesheet's own directory, or any directory above it — see Discovery below):

```json
{
  "suppress": [
    {
      "rule": "collision",
      "tokens": ["--accent", "--primary"],
      "file": "tokens.css",
      "reason": "brand tokens are identical by design"
    }
  ]
}
```

Each entry names the `rule` that reports the finding, a token dimension, an optional scope, and the
`reason` — which the report quotes back. Matching is against the finding's structured fields (`rule`,
`theme`, `tokens`), never against message prose — plus the stylesheet the entry names, when it names
one, compared against the file being audited. A suppressed finding leaves the per-rule counts and the
exit code, and moves to its own `suppressed (N)` section — counted, named, reason quoted, never silently
dropped, under the same discipline as `skipped`.

**Scope an entry, or it reaches everywhere.** An entry names its token dimension either as the scalar
`token` — any one token the finding carries — or as the `tokens` array — a set the finding must carry in
FULL, which is how a deliberate collision *pair* is recorded as one entry rather than a stroke across
every finding that happens to carry one of its members. An entry may also carry `theme`, narrowing it to
findings measured in that one theme — so a deliberate equality in your base palette never silences the
same question in a `prefers-color-scheme` or `[data-theme=…]` theme, where the equality may be a real
defect. A theme-scoped entry never matches a finding that is not about a theme at all (a dead token is
measured stylesheet-wide) — and since that is true of five of the nine rules by construction, a `theme`
scope on one of them is a scope that can never match anything, which the report now says on the entry's
own line rather than advising retirement; see
[When a judgement matches nothing](#when-a-judgement-matches-nothing--unmatched-n).
And it may carry `file` — the stylesheet the judgement was recorded against,
relative to the config's own directory — narrowing it to findings reported for that ONE stylesheet. This
is what makes a shared-config directory honest: when `styles/` keeps one `themeguard.config.json` beside
`tokens.css` and `buttons.css`, an entry with `"file": "tokens.css"` suppresses the brand collision it
was written about and says nothing about buttons.css's findings — the header's own sentence, "a
suppression is worth exactly the file it was recorded against", true by declaration rather than by
accident of where the config sits. The config's directory is where the spelling is anchored, wherever
discovery found it: with the ledger at `styles/` governing `styles/components/` too, `"file":
"components/card.css"` names card.css relative to `styles/`, and fires on the component file the
judgement was recorded against. That home is also the field's boundary: a config governs its own
directory and below, so a scope naming a file OUTSIDE that subtree can never be honoured — no stylesheet
any run of this config audits sits beyond its reach — and the `unmatched` section says so rather than
offering retirement advice about a file that cannot exist. `file` must be RELATIVE — an absolute path
would make the same config mean different things from different checkouts, so it exits `2` naming the
entry, as would an empty or
non-string one. Omitted keys are the unscoped reading: `token` alone, no `theme`, no `file` — exactly
what one-line configs have always meant. A scoped entry says so in the report, where its finding is
printed:

```
  [suppressed] [collision] --accent and --success both resolve to #ff0000 in theme "root". … — "cta deliberately equals success" [theme: root, tokens: --accent, --success]
```

`rule` and `reason` and one of `token`/`tokens` are required, and a config the package cannot honour — an
unknown rule id, a missing token dimension, `token` AND `tokens` together (two spellings of one
dimension), an empty `tokens` array (which would match every finding), a malformed `theme`, unreadable
JSON — exits `2` naming the offending entry: a config that silently did nothing — or silently did too
much — would leave you believing a finding was marked deliberate when it was reported after all. A
malformed `file` — empty, non-string, or ABSOLUTE — is the same refusal, for the same reason: the field
must mean the same stylesheet from every checkout this config travels through.

**Discovery is nearest-ancestor, deliberately.** The config is found by walking UP from the directory of
the stylesheet you point the command at — that directory first, then each parent, bounded at the
filesystem root — and the FIRST `themeguard.config.json` on that walk governs. Nearest wins, the
`eslint`/`tsconfig`/`.editorconfig` prior, and never the process working directory — so the same command
means the same thing no matter where it is invoked from. The walk is what lets one ledger govern a
SUBTREE: a config at `styles/` reaches `styles/components/` too, so the standard component-library layout
(theme tokens at the root, components one directory down) is one config, not a copy per directory — and a
config beside the stylesheet is still the walk's first hop, so every layout that put it there keeps
byte-identical behaviour, shadowing anything an ancestor might carry. No config anywhere up the tree
means no suppression at all: no existing line of the report changes, the exit codes are unchanged, and
the only difference from a run without the feature is the counted `suppressed` section appended at zero —
with its `unmatched` complement beside it, also at zero.

### Turning a rule off for the project — `suppress-rule`

An entry judges ONE finding. Some judgements are about a RULE — "we have looked at what `dead-token`
says about this project and judged it not-a-defect" — and no ledger of per-finding entries can say that:
the answer is wholesale, and writing it one entry at a time is one entry per finding per regeneration of
every generated sheet the rule fires on. The config's second top-level key is that judgement — an array
of rule ids, each of which stops reporting for every stylesheet this config governs:

```json
{
  "suppress-rule": ["dead-token"]
}
```

A rule named there does not report: its findings leave the per-rule counts (the rule's entry reads `0`
— the key stays, the population moved) and leave the exit code, and are printed instead in the counted
`suppressed-disabled (N)` section, one row per finding under the policy's own marker:

```
suppressed-disabled (2)
  findings reported by a rule the project turned off — its id is named in the "suppress-rule" key of themeguard.config.json. Counted here, named below — out of the counts and the exit code by project policy, never by silence.
  [disabled by policy] [dead-token] --topbar-height is declared at :root:402 and no var() in this stylesheet references it.
  [disabled by policy] [dead-token] --transition-slow is declared at :root:407 and no var() in this stylesheet references it.
```

The rows carry no quoted reason, deliberately: the policy names rules, not prose. Where a `suppressed`
row quotes the reason a human gave for ONE finding, a policy row shows the one judgement the project
made about the RULE — the same for every finding it reported. There are exactly two ways a finding can
leave the counts — a judgement about the finding (`suppress`, or a directive), and a judgement about its
rule (`suppress-rule`) — and the report names which one took it.

The promise covers the rule's WHOLE output, and one rule has two channels: `scale-collapse` is the one
rule that returns findings *and* skipped pairs (every other rule reports findings only), so a disabled
`scale-collapse` stops reporting into `skipped` too. Its skipped pairs move onto the counted
`skippedDisabled` leg in `--json` and print in the skipped section under their own headline — counted,
because a policy making unmeasurable pairs vanish silently would reproduce exactly the
silence-reads-as-a-pass the skipped section exists to prevent:

```
skipped (0)
  nothing kept here — every pair rule 3 derived was set aside below by project policy, not found measurable.
skipped-disabled (1)
  skipped pairs a rule the project turned off in the "suppress-rule" key of themeguard.config.json also reported — counted here, named below, out of this section by project policy and never by a measurement: the pairs are exactly as unmeasured as they were, and the rule is off whole, its findings set aside under suppressed-disabled just as its pairs are set aside here.
  [disabled by policy] [skipped] --scrim-hover against --scrim in theme "root": translucent
```

The row keeps the skipped vocabulary — state, base, theme, the pair's own reason, the sibling-scope
clause — with the policy's marker in front, because WHO removed the pair from the kept list is the fact
the row exists to state. The set-aside prints only when it holds rows — a permanently-printed empty
headline would change every report a config without `suppress-rule` produces — and the kept section's
zero line knows the difference: with a populated set-aside it names where the pairs went, instead of
asserting a measurability the run never established.

The policy composes with the ledger: an entry judges the findings a rule still reports, the policy
decides whether the rule reports at all, and the two answer different questions. A rule whose findings
are all noise TO THIS PROJECT is policy work; a finding inside a live rule you have personally judged is
entry work. Both keys in one config is the ordinary shape:

```json
{
  "suppress": [
    { "rule": "collision", "tokens": ["--accent", "--primary"], "reason": "brand tokens are identical by design" }
  ],
  "suppress-rule": ["dead-token"]
}
```

Validation is the same strict, never-silently-ignored discipline as `suppress`: the key must be an
array, and every element must be a rule id — the SAME list an entry's `rule` field validates against, so
the two spellings of "a rule this package knows" cannot drift apart. An unknown id exits `2` naming the
element (`element 2 of "suppress-rule": unknown rule "no-such-rule" — expected one of …`), because a
policy the tool silently ignored is a user who believes a rule was off while its findings were reported
after all. An empty array is legal and disables nothing, and an absent key is byte-identical to the
one-key config — no existing line of any report changes.

One interaction deserves its name: a `suppress` entry (or a `themeguard-ignore` directive) whose rule
the policy turned off can never match — the policy runs first, and the finding it aims at is no longer
available to claim. Such an entry lands on `unmatched`, where the retirement advice ("the defect was
fixed — retire it") would be FALSE: the rule's output prints in the report's counted policy sections,
and the judgement is one policy decision from working. The report says so instead:

```
unmatched (1)
  declared suppressions no finding matched. Either the defect was fixed and the judgement can be retired, or the entry never aimed at a finding that exists — the report cannot tell which.
  an entry whose rule the project turned OFF in "suppress-rule" is a further case this report CAN tell: a disabled rule reports into the counted policy sections of this report — suppressed-disabled for its findings, skipped-disabled for the pairs it could not measure — and can never match, so this judgement is neither expired nor mis-aimed — it is one policy decision away from working. Re-enable the rule, or retire the entry.
  [unmatched] [dead-token] — "reserved for the print stylesheet" [token: --unused] — [dead-token] is disabled by this project's "suppress-rule" policy, so the judgement can never match while the rule is off: re-enable the rule, or retire the entry.
```

The clause is claimed only where the disabled rule actually REPORTED on this report — into either
counted policy leg: `suppressed-disabled` for its findings, `skipped-disabled` for its skipped pairs. A
rule that is off AND silent on both channels leaves its entries' ordinary advice standing, because there
"the defect was fixed" may be exactly true. The section prints even at zero, and like every counted
section it never moves the exit code — the exit stays the unsuppressed-findings question, and findings the
project's own policy set aside are not findings the report stands behind.

### Adopting on an existing stylesheet — `--suppress-entries`

Pointing themeguard at a stylesheet that already has findings gives exit `1`, and the two ways to reach `0`
by hand are both poor: `suppress-rule` silences the rule's FUTURE findings too, and writing one `suppress`
entry per finding is tedious. `--suppress-entries --reason "<why>"` prints the entries for you:

```bash
npx themeguard --suppress-entries --reason "legacy, tracked in #123" styles/ > /tmp/entries.json \
  && mv /tmp/entries.json styles/themeguard.config.json
```

Redirect to a path **outside** the tree and move the file into place afterwards. Redirecting straight into
`themeguard.config.json` (`… styles/ > styles/themeguard.config.json`, or into the current directory) does not
work: the shell creates the empty target before themeguard starts, config discovery finds that 0-byte file
and refuses it as invalid JSON (exit `2`, no document), and every later run keeps failing until the empty
file is deleted. The config must also live in the directory the entries are relative to — `styles/` here, not
the current directory — or nothing matches and every entry is reported `unmatched`.

stdout carries ONE JSON document, `{ "suppress": [ … ] }`, with one entry per **unsuppressed** finding of
every audited stylesheet — `{ rule, tokens, theme?, file, reason }`, the tokens sorted, `theme` omitted for
a finding that has none (a dead token), identical entries listed once, in report order. Re-running against
a config that already holds them prints an empty `suppress` array.

- `--reason` is required and must not be blank (exit `2` otherwise): themeguard never invents the prose. The
  one reason is stamped on every entry; edit individual ones afterwards.
- Emitting the document is exit `0` whatever it contains; a file that cannot be audited keeps the fail-fast
  `2` and prints no document. The flag cannot be combined with `--json` or `--github` (exit `2`), and it
  never writes a file — redirect it, or merge it into an existing config by hand.
- `file` names the audited stylesheet (the file scope an entry names — also for a finding spliced in from an
  `@import`ed file), relative to the directory of the `themeguard.config.json` that governs it. With no config
  yet, that home is the deepest directory containing every audited stylesheet: the stylesheet's own directory
  for one file, `styles/` for `styles/` — save the document there (see the command above).

Entries beat `suppress-rule` for ratcheting: each one pins a finding that exists today, so a NEW defect of
the same rule still fails the build, and once a defect is fixed its entry is printed under
[`unmatched (N)`](#when-a-judgement-matches-nothing--unmatched-n) — the cue to delete it.

### Naming your class themes — `themes`

Suppression judges findings; the config's `themes` key does something no entry or policy can —
it teaches the parser what a THEME is. The built-in recognition spells four channels: `.dark`/`.light`
on a bare, `html`, `body` or `:root` subject, `[data-theme=…]`, Bootstrap 5.3's `[data-bs-theme=…]`, and
`prefers-color-scheme`. A palette written in any other class — `.theme-dark`, `.high-contrast` — is a
theme this package half-reads: a `:root`-prefixed block folds its declarations last-wins into the base
scope, any other spelling keeps them out of every theme table, and every dark-only defect (collisions,
scale collapse, family consistency, theme-partial tokens) goes unreported while the coverage count lies.
Name the classes your convention stands for and the audit reads the whole sheet:

```json
{
  "themes": ["theme-dark", "high-contrast"]
}
```

Each entry is the theme NAME — the class without its dot, never a selector — and becomes a theme of its
own, named as spelled, on exactly the subjects `.dark`/`.light` accept (a descendant's subject is a
component, a second class is not one class, and class names stay case-sensitive). The theme count,
every cross-theme rule and suppression's `theme` scope simply see more; the built-in spellings need no
entry, and naming a class the sheet never writes changes nothing — the key adds recognition, it never
mints a theme. The key covers CLASS themes only: an attribute theme (`[data-md-color-scheme=slate]`) is
named by the sibling `themeAttributes` key below, and `data-mode` and its cousins stay unrecognised
until it names them.

Two halves travel with the key. Validation is the house discipline: the key must be an array and every
element a non-empty string — a non-string or empty element exits `2` naming it (`element 1 of "themes":
must be a non-empty theme name — the class name the theme stands for, not a selector — got 42`),
because a name the tool silently ignored is a user who believes their dark palette was audited when it
still folded into the base. And the loader refuses the one silence the key exists to end: a stylesheet
that DECLARES a palette variant under a class name nothing spells and no config names — alongside
other recognised themes or not — exits `2` naming every such class, the built-in channels and this key —
`theme block themeguard cannot recognise: .theme-dark (none of .dark/.light on bare/html/body/:root,
[data-theme=…], [data-bs-theme=…], prefers-color-scheme) — name the class themes in
themeguard.config.json: {"themes": ["theme-dark"]}` — riding the same fast-fail an unhonourable config
already takes. A stylesheet with no palette variant in any class — a single-theme sheet, a component
library declaring fresh names or overriding a token or two — never refuses, configured or not: the refusal targets the half-read
palette, not the themeless sheet.

### Naming your attribute themes — `themeAttributes`

The attribute twin of `themes`. The built-in recognition spells two attribute names, `data-theme` and
`data-bs-theme`; a palette written under another — mkdocs-material's `[data-md-color-scheme=slate]`,
Mantine's `[data-mantine-color-scheme=dark]`, Primer's `[data-color-mode=dark]`, MUI's
`[data-mui-color-scheme=dark]` — is half-read: a bare `[attr=value]` block never reaches a theme table, and
`:root[attr=value]` folds its values last-wins into the base. Name the attributes:

```json
{
  "themeAttributes": ["data-md-color-scheme", "data-color-mode"]
}
```

Each entry is the attribute NAME (letters, digits, `-` and `_`) — never a selector, never bracketed — and
the theme is the attribute's VALUE: `[data-md-color-scheme=slate]` is the theme `slate`, on exactly the
subjects `[data-theme]` accepts (a compound such as `.navbar[attr=v]` included; a descendant's subject is a
component). The built-in names need no entry, and naming an attribute the sheet never writes changes
nothing. Validation is the house discipline: the key must be an array and every element a bare attribute
name — anything else exits `2` naming the element (`element 1 of "themeAttributes": must be an attribute
name …`).

The CSS ASCII case-sensitivity flag after the value is read too, for the `=` operator: `[data-theme="dark" i]`,
`[data-theme=dark i]` and `[data-theme="dark" s]` are the theme `dark` — the flag never enters the theme name —
so a flagged and an unflagged block land in one `dark` table (last declaration in source order wins), a flagged
`:root[data-theme="dark" i]` is the dark theme and not the base, and the unnamed-attribute refusal below covers the
flagged spelling of an unconfigured attribute at the same bar. An unknown token after a quoted value
(`[data-theme="dark" x]`) is not a theme, as before.

The loader's refusal mirrors the class one: a stylesheet that DECLARES a palette variant under an
attribute nothing names — a `:root[attr=v]` block restating at least half of the base palette's tokens, or
a bare/`html` `[attr=v]` block restating at least half and at least three — exits `2` with `theme block
themeguard cannot recognise: [data-md-color-scheme=…] (…) — name the attribute themes in
themeguard.config.json: {"themeAttributes": ["data-md-color-scheme"]}`, whatever other themes the sheet
reads. A sheet whose attribute blocks are components below that bar (`[data-size=lg] { --pad: 2rem; }`)
never refuses. When both an attribute and a class palette are unnamed, one refusal names both keys.

The refusal also covers a palette written under SEVERAL unnamed attributes — Primer's
`[data-color-mode="dark"][data-dark-theme="dark"]` (and its `auto` form inside `prefers-color-scheme`),
`:root[data-color-mode=dark][data-dark-theme=dark]` included — at the same bar, and the message names every
unrecognised attribute: `{"themeAttributes": ["data-color-mode", "data-dark-theme"]}`. A compound where one
name IS recognised (`[data-theme="dark"][data-contrast="high"]`, `[data-bs-theme=dark][data-x=y]`), or one
configured under `themeAttributes`, is read as that theme as before; component overrides
(`[data-size=lg][data-density=compact] { --pad: 2rem; }`) never refuse.

### Consumers outside the stylesheet — `consumers`

`dead-token` reads the `var()` uses in the stylesheet (and its `@import` closure). In the shadcn/ui + Tailwind v3
layout that is not where the tokens are consumed: `globals.css` declares every token and only `@apply`s utilities,
and the real uses are `hsl(var(--background))` strings in `tailwind.config.js` — so every token reads as dead.
Name the files that use them:

```json
{
  "consumers": ["tailwind.config.js", "src/components"]
}
```

Each entry is a file or a directory, relative to the config's directory (the base `suppress[].file` uses);
literal paths only, no globs, and nothing is auto-discovered — you name the files. A file is read as TEXT: no
JS/TS parser, no AST, no evaluation of the Tailwind config. Every `var(--name` in it (whitespace after the
paren allowed; a name inside a `var()` fallback counts too) is a use of `--name`. Only that shape counts — a bare
`"--background"` string, a `/* --card */` comment or a `--muted:` declaration in a consumer credits nothing. A
directory is walked with the stylesheet discovery's rules (`node_modules`, dot-directories and symlinked
directories skipped) over `.js .cjs .mjs .ts .tsx .jsx .html .htm .vue .svelte .astro .json .css`, so a directory
of page sheets (`"consumers": ["public/pages"]`) credits the shared token sheet's `dead-token` without naming
each file. A file named explicitly is read whatever it is called.

The uses feed `dead-token` and no other rule: a consumer naming `--typo` changes no `unresolved-reference`,
`theme-partial-token` or `cycle-reference` count, and a declared token no consumer names is still reported dead.
Validation is the house discipline — a non-array, a non-string or blank element, a path that does not exist
and a file that cannot be read each exit `2` naming the element (`element 1 of "consumers": "missing.js" does
not exist …`), with no report printed.

The report gains a `consumers` section after `coverage` — each file read (sorted), how many distinct `--names`
it uses and how many declared tokens it credited — and `--json` an additive `consumers` key
(`{files: [{path, names, credited}], names, credited, creditedTokens}`), last in the object. Without the key
neither exists, and the report and exit code are byte-identical to before.

### Sheets a layout loads together — `shared`

A site can ship one token sheet plus N per-page sheets, linked together by the HTML layout (`<link>` tags), not by
`@import`. Audited one at a time each sheet lies about the other: every page sheet reports the shared tokens
`unresolved-reference` (they are declared in the token sheet the layout also loads), and the token sheet reports
`dead-token` for names its pages read. Nothing in the CSS says the sheets belong together, and themeguard does not
infer it from markup or an asset pipeline — **you declare it**, in the config:

```json
{
  "shared": ["public/y.css", "public/ui.css"],
  "consumers": ["public/pages"]
}
```

`shared` names the sheets every audited stylesheet is loaded *with* — each element a file or a directory,
relative to the config's directory (the base `consumers` and `exclude` use), literal paths only. A directory is
walked for `*.css` with the stylesheet discovery's rules (`node_modules` and dot-directories skipped) and the
config's `exclude` honoured.

- **Context, not subject.** Each shared sheet is spliced in through the loader's `@import` path — before the audited
  stylesheet's own statements, each item carrying its `origin` (`../y.css`) — but only its scopes, `@property`
  registrations and declarations: they resolve the audited sheet's `var()` chains, per-theme views and
  registrations exactly as if the declaration sat in the audited file (a token declared only in a shared
  `[data-theme="dark"]` block resolves in the dark view and stays absent from the base view). The shared sheets'
  own `var()` uses, `themeguard-ignore` directives and failed imports are not carried, and **no finding whose
  every site lies in a shared sheet is reported in this run** — the shared sheet's own defects are the shared
  sheet's own audit's to report, not repeated in every page's. A finding that has a site in the audited sheet
  (a collision between a page token and a shared one, a page's `var(--typo)`) is reported whole.
- **Not a switch-off.** `shared` never turns a rule off: a reference to a name no sheet — page or shared — declares
  is still `unresolved-reference`.
- **The mirror problem is `consumers`.** The shared sheet's own audit still sees its tokens read by nothing it
  can see; name the page directory under [`consumers`](#consumers-outside-the-stylesheet--consumers), whose
  directory walk reads `.css`, and the pages' `var()` uses credit `dead-token`.
- **What it does not do.** It reads no HTML and models no cascade or load order between the bundles beyond
  "shared sheets first, the audited sheet after"; inline `style="--x: …"` setters are the
  [`inline`](#the-pages-own-inline-style-surface--inline) key's question, not this one's; no rule changes.
  An audited file listed in `shared` itself is skipped (an audit with nothing else to read is byte-identical to no
  key), and so is a file the audited sheet already `@import`s — that one is its own content, not context.

Validation is `consumers`' discipline: a non-array, a non-string or blank element, a path that does not exist or
cannot be read, and a directory holding no `*.css` each exit `2` naming the element (`element 1 of "shared":
"missing.css" does not exist …`), with no report printed.

The report gains a `shared` section after `coverage` (and `consumers`) — each sheet read, sorted, with how many
declared names it contributed — and `--json` an additive `shared` key (`{files: [{path, names}], names}`), last in the
object. Without the key, or when every named file is skipped, neither exists and the report and exit code are
byte-identical to before.

### The page's own inline style surface — `inline`

A stylesheet can be complete and still lie about the page: a footer that writes
`<footer style="--cols: <%= columns.size %>">`, a pointer handler that calls
`t.style.setProperty('--mx', …)`, markup assembled in a JS template literal
(`style="--c:${x[1]}"`) — each of those *establishes* a declaration name, outside any stylesheet, where no CSS
read can see it. Audited alone the sheet reports every one of those names `unresolved-reference` ("no scope in
this stylesheet declares it"), and every finding is false about the site. `inline` names the page's own files:

```json
{
  "inline": ["app/views", "app/javascript"]
}
```

Each element is a file or a directory, relative to the config's directory (the base `consumers`, `shared` and
`exclude` use), literal paths only, no globs. A named file is read whatever it is called; a directory is walked
with the stylesheet discovery's rules (`node_modules`, dot-directories and symlinked directories skipped) over
`.html .htm .erb .js .mjs`, with the config's `exclude` honoured.

Naming a `.vue`, `.svelte`, `.astro`, `.html` or `.htm` file on the command line needs none of this: the entry's
own markup is credited zero-config with the same anchors, as one more file in the same section. A config
element naming the entry file is the same surface — one row, the union of names. A host file reached by `@import`
is not credited (the entry frame is the credit's only scope, the key's own convention).

The files are read as TEXT — the `consumers` house style: no HTML parser, no JS parser, no AST. Names are
credited from exactly five anchors — two written literally by markup and JS, three the `.svelte`, `.vue` and
`.astro` host files use:

- **Style-attribute values.** Every `style="…"` / `style='…'` attribute (an attribute spelling — `data-style`
  does not match), and every `--name:` head inside the captured value. The colon is the declaration bar: a USE
  attribute (`style="color:var(--acc2)"`) credits nothing, because `var(--name)` carries no colon. The anchor
  fires on markup — ERB interpolation included — and on JS template literals that generate markup, because both
  write the attribute literally.
- **`setProperty` literals.** The literal `--`-named FIRST argument of a `setProperty(` call. A variable first
  argument mints nothing, and a `--x` literal anywhere but first-argument position (a `getPropertyValue('--x')`
  read, a second-argument mention) establishes nothing.
- **Svelte style directives.** `style:--name={…}` as an attribute, followed by `=`, a `|modifier` (`style:--a|important={y}`),
  whitespace, `/` or `>`. A non-custom directive (`style:color={c}`) and `data-style:--x` credit nothing.
- **Vue `:style` object keys.** Inside the value of a `:style` / `v-bind:style` attribute, a quoted key (`'--tone'`,
  `"--tone"` or a backtick-quoted one) right after `{` or `,` and followed by a colon — object and array forms
  (`:style="[{ '--a': a }, { '--b': b }]"`) alike. A quoted `--x` that is a value (`{ color: '--x' }`) or has no
  following colon credits nothing.
- **Astro `define:vars`.** On a `<style …>` opening tag, the keys of the literal object: `define:vars={{ ink }}`,
  `{{ ink: expr }}` or `{{ 'ink-2': expr }}`. Each key credits `--<key>` verbatim — no kebab-casing, so `inkColor`
  is `--inkColor`. A non-literal argument (`define:vars={vars}`), `define:vars` on a `<script>` tag, and any
  ambiguous entry (a spread, a computed key, an entry the text ends inside) credit nothing for that entry.

A credited name enters the audited stylesheet's resolution context as a declaration whose value is OPAQUE — the
state an `env()` value already sits in — so `var()` references to it resolve, and nothing else: it is
element-conditional and runtime-conditional, so it contributes nothing to collision, scale-collapse,
family-consistency, unread-colours or coverage value analysis, and being no sheet declaration it is invisible to
`dead-token`, `duplicate-declaration` and the coverage inventory. Nothing is ever reported sited in the named
files: they are not audited.

The read is loose at the text level, on purpose: a `--x: …` inside a comment credits (the same bar `consumers`
holds — its `var(` in a comment counts a use), and pathological markup (quotes inside an interpolation value)
can only leave a false finding alive, never silence a true one.

Validation is `consumers`' discipline — a non-array, a non-string or blank element, a path that does not exist
or cannot be read, and a directory whose walk matches no file each exit `2` naming the element
(`element 1 of "inline": "missing.js" does not exist …`), with no report printed.

The report gains an `inline` section after `coverage`, `consumers` and `shared` — each file read (sorted) with
the distinct names it credits, and the distinct union over all of them — and `--json` an additive `inline` key
(`{files: [{path, names}], names}`), last in the object. Without the key — and without a host entry whose own
markup establishes a name — neither exists, and the report and exit code are byte-identical to before.

### Keeping build output and vendored CSS out of a directory run — `exclude`

`themeguard .` audits every stylesheet under the tree, including `dist/assets/index-<hash>.css` (a new name each
build, so a per-finding `suppress` cannot name it) and vendored libraries. `exclude` prunes them from directory
discovery:

```json
{
  "exclude": ["dist", "public/vendor"]
}
```

Each element is a file or a directory, relative to the config's directory — `consumers`' path semantics (literal
paths, no globs, no `.gitignore` parsing) and `consumers`' validation: a non-array, a blank or non-string element
each exit `2` naming the key and element, never ignored. It prunes **discovery entries only**:

- A file **named** on the command line is always audited (`themeguard dist/assets/index-9f8e7d.css` still runs),
  and so is a directory argument that sits inside an excluded path (`themeguard dist`); an exclude strictly
  below the argument still applies.
- A stylesheet that `@import`s an excluded file still reads it through its closure — no unresolved-import
  finding, and the vendored tokens still count. Exclusion is about entries, not composition.
- Discovery runs before any stylesheet is read, so the config that governs the whole walk is the one **nearest
  at or above the directory argument** (the same walk as everywhere else, started at the argument), and its
  paths resolve against that config's own directory. A `themeguard.config.json` found in a **subdirectory** of
  the argument during the walk adds its own `exclude` elements, resolved against that config's directory and
  applied to that subtree only (a nested config inside an already-excluded path is not read). The two combine
  as a union, and a file both name is counted once. In a monorepo, a `packages/app/themeguard.config.json`
  holding `{"exclude": ["dist"]}` makes `themeguard .` from the repo root skip `packages/app/dist` while still
  auditing the root's own `dist/` — the same result as `themeguard packages/app`. A malformed nested `exclude`
  exits `2` naming that config file and the element. Still literal paths only: no globs, no `.gitignore`.
- A path that matches nothing is not an error (the repo may have no `dist/` yet), but it is named: a directory
  run with a non-empty `exclude` prints, on stderr, `themeguard: N files excluded by "exclude" in
  themeguard.config.json` and one `  excluded: <element> (N files)` line per element, so a typo reads
  `excluded: dists (0 files)`. When more than one config file named elements, the note attributes them: the header reads `in N
  themeguard.config.json files` and each element is listed under the path of the config that named it. With `--json`, a final stdout line
  `{"excluded":[{"path":"dist/assets/index-9f8e7d.css","by":"dist"}]}` follows `skippedComponents` — path order,
  not capped, printed only when something was pruned. Without the key nothing changes, byte for byte.

### Marking it at the site — `/* themeguard-ignore … */`

The config records a judgement *next to* the stylesheet; a directive records it *in* the stylesheet, on
the line it is about — which makes it site-precise by construction:

```css
:root {
  /* themeguard-ignore collision --accent --success -- vendor brand: accent is deliberately the success green */
  --accent: #16a34a;
}

--app-cta: #22c55e; /* themeguard-ignore collision --app-cta --app-success -- the cta is the success colour, judged here */
```

The grammar is one comment: the keyword, then the rule id (one of the nine), then optional `--`-prefixed
token names — the same meaning as a config entry's `tokens` set, the finding must carry every name listed
— then a bare `--` separator and a required reason, which the report quotes back. A directive that names
no token is legitimate: there the *site* is the judgement, and every finding of that rule living at the
line is covered.

A directive covers a finding only while the finding still lives at its site — trailing on the judged
declaration's own line, or standalone on the line directly above it, the two placements
`eslint-disable-next-line` and `stylelint-disable-line` established. Refactor the code away from the
annotation and the directive orphans: nothing matches, the finding prints again and moves the exit code.
The miss is self-announcing — exactly like a config entry that matches nothing but whose finding still
exists — and deliberately not a silence. A defect FIXED rather than moved leaves no finding to announce
anything: there the orphaned judgement is named in the report's counted `unmatched (N)` section instead,
still without becoming an error. That is the property the config cannot have: its entries match a
finding's *identity*, so a judgement recorded about one line keeps suppressing after the code moves to
another. Use the config for project-level judgements; use a directive when the judgement belongs to the
file and should travel with it into vendored, regenerated or forked copies — and into every audit that
reaches the file through an `@import`, which since 0.1.19 is where the property actually lives: the
closure is the audit unit, so a vendored file is ordinarily consumed by being imported, and its
judgement is honoured exactly there. The two work together — both
merge into the same `suppressions` section, where a directive's line carries its `[file:line]` source
clause:

```
  [suppressed] [collision] --accent and --success both resolve to #16a34a in theme "root". … — "vendor brand: accent is deliberately the success green" [tokens: --accent, --success] [vendor.css:4]
```

A directive the package cannot honour — an unknown rule id, no rule id at all, a missing or empty reason,
a word in the head that is neither a rule id nor a `--` token name — exits `2` naming the comment's file
and line, in the entry file or in any imported member of its closure (the scan runs over the whole
closure as it loads, so a malformed comment one import edge away is the same hard error, never a silent
ignore), under the config's own never-silently-ignored discipline. In fact the *values* a directive may say are
validated by the config's own parser, so the two mechanisms cannot drift apart on what a suppression may
name. The keyword is recognized only in real comments: the same text inside a CSS string is prose.

### When a judgement matches nothing — `unmatched (N)`

Suppression is a standing ledger of exceptions — entries accumulate, reasons carry sign-off dates, and
nothing ever told you when one had outlived the defect it was written about. An expired entry was
invisible to every surface: nothing matched it, so nothing printed, and a config carrying dead
judgements was byte-indistinguishable from no config at all. The report therefore carries a counted
`unmatched (N)` section — the complement of `suppressed`, in declaration order — naming every declared
entry, config or directive, that no finding matched:

```
unmatched (2)
  declared suppressions no finding matched. Either the defect was fixed and the judgement can be retired, or the entry never aimed at a finding that exists — the report cannot tell which.
  [unmatched] [collision] — "vendor brand, signed off 2026-01-15" [tokens: --page-bg, --page-ink] [app.css:3]
  [unmatched] [scale-collapse] — "reviewed 2025-11-20, kept for the print theme" [token: --page-ink-hover]
```

Each line names the entry's rule, its declared scope (`[token: …]` / `[theme: …]` / `[tokens: …]`), its
`[file:line]` source where it is a directive, and its reason quoted — the same vocabulary a `suppressed`
line uses, because an unmatched entry is an entry like any other, only without a finding behind it. A
`suppressed` line needs no `[token: …]` segment — the finding's own message already names the tokens the
judgement covered — but an unmatched line has no finding to point at, so the token dimension is printed
there instead; without it, two entries differing only in their token would be indistinguishable.

**One unmatched entry the prose can vouch for.** The dichotomy above — expired, or mis-aimed — has a
third reading since `file` scopes exist: an entry carrying a ` [file: …]` clause matched nothing here
because it was recorded against ANOTHER stylesheet, which this config governs too. When the section
holds such an entry, a line beside the prose says exactly that, and names the file the clause names —
the judgement is neither retireable on this report's word nor unaccounted for: the file it aims at is
the one whose report states its fate. A scope naming the audited stylesheet itself earns none of this:
the file it names is the one in the reader's hands, so the advice would be circular, and such an entry
is left to the generic prose or to whichever carve-out does hold for it. One boundary the config itself
cannot cross, and the section
states it too: a config governs its own directory and below, so a scope naming a file OUTSIDE that
subtree can never be honoured by any run — for such an entry the report says exactly that, and that
report is the fate-statement: re-aim the entry inside the config's directory, or retire it.

**And one the prose used to be flatly wrong about — a judgement one file move from working.** A
directive governs only the file it is written in (the fence above). So an entry-file
`themeguard-ignore` whose rule and tokens match a collision living in an imported member of the closure
suppresses nothing — correctly — and lands here, where BOTH readings are false: the defect is not fixed
(the finding prints in the same report, above) and the entry did aim at a finding that exists, one
`@import` edge away. A reader following the retirement advice would retire a judgement one file move
from working, with nothing saying where. So the row names the finding and WHERE it sits, and the two
moves that reach it:

```
unmatched (1)
  declared suppressions no finding matched. Either the defect was fixed and the judgement can be retired, or the entry never aimed at a finding that exists — the report cannot tell which.
  an entry naming a live finding in another file is a third case this report CAN tell: its rule and tokens match a finding printed above, whose declaration lives in another file of the import closure. Neither reading above holds for it — the defect is not fixed, and the entry did aim at a finding that exists — so it is one move from working rather than retirable, and its line names where.
  [unmatched] [collision] — "deliberate: brand tracks success" [tokens: --accent, --success] [main.css:4] — matches a live [collision] finding at tokens.css:2; a directive governs only the file it is written in — move it there, or record it in themeguard.config.json to cover the whole closure.
```

It is a DIAGNOSIS and never a suppression: the entry is still unmatched, the finding still prints, the
counts and the exit code do not move, and a directive still never reaches across an `@import` edge. The
clause is claimed only where the FILE is the whole reason nothing matched — no site of the finding lives
in the directive's own file at all. A directive that missed on its LINE while its own file does hold a
site keeps the existing advice, whose clauses are closer to true there (the defect did move, and the
entry is about this file), and so does an entry that matches nothing, and so does every config entry:
a config entry's matching is already closure-wide, so "matched nothing" is honest for it and there is no
move to suggest. [`--json`](#--json--the-report-as-data) carries the same pointer as data, as an additive
`crossFileAim` key on the unmatched row.

**And one more the prose was flatly wrong about — a judgement one KEY DELETION from working.** An
entry's optional `theme` scope narrows it to findings measured in that one theme (the [config
fields](#the-config-file) above). But five of the nine rules report no theme at all: `dead-token`,
`duplicate-declaration`, `theme-partial-token`, `unresolved-import` and `unresolved-reference` each
report `theme: null`, because what they measure is a fact about the STYLESHEET rather than about one
theme's view of it — a token is dead in the stylesheet, not in a theme. So a `theme` scope on one of
those rules is not a near-miss a different file or a different run might satisfy. It is a
**structurally dead scope**: nothing that rule ever reports, anywhere, carries a theme for the scope to
equal. The entry lands here, where BOTH readings are false again — the defect prints above in the same
report, and the entry's rule and tokens DO match it — and a reader following the retirement advice
retires a judgement that works the moment the `theme` key is deleted:

```
unmatched (1)
  declared suppressions no finding matched. Either the defect was fixed and the judgement can be retired, or the entry never aimed at a finding that exists — the report cannot tell which.
  an entry whose [theme: …] scope names a rule measured STYLESHEET-WIDE is a further case this report CAN tell: five of the nine rules report no theme at all, so such a scope matches nothing in this file, in any file of the closure, or in any run of this config. Neither reading above holds for it — the defect is not fixed, and the entry did aim at a finding that exists — so it is one key deletion from working rather than retirable, and its line names which key.
  [unmatched] [dead-token] — "reviewed winter only" [token: --unused-accent] [theme: winter] — [dead-token] findings are measured stylesheet-wide and carry no theme, so the [theme: winter] scope can never match; drop the theme key to aim the judgement.
```

A DIAGNOSIS on exactly the same terms: the matching semantics are untouched, the entry is still
unmatched, the finding still prints, and the counts and the exit code do not move. The clause is claimed
only where the RULE's own stance is theme-less — a scope on a theme-BEARING rule that simply named the
wrong theme keeps the existing advice, which may yet be true of it, since a config shared across a
subtree can aim that entry at a sibling file where the theme exists. It is equally withheld from an
entry whose `file` scope names ANOTHER stylesheet: there the theme would not be the only reason nothing
matched — the scope names a stylesheet this audit is not — so deleting the theme key would aim nothing,
and the promise would repeat the very false advice the clause exists to replace; the `[file: …]`
carve-outs are what speak for such an entry. A scope naming the audited stylesheet itself is different:
the file conjunct PASSES there, the theme is the only dead scope, and the entry earns the clause —
the one sub-case the original blanket decline knowingly lost, now claimed. `cycle-reference` is deliberately
outside the set: it reports `theme: null` for a loop the base declarations author and a real theme for
one a theme's own declarations close, so its scope stays aimable in principle even in a run whose loops
all happen to be base-authored. [`--json`](#--json--the-report-as-data) carries the same diagnosis as
data, as an additive `themelessAim` key on the unmatched row.

**And one the project disabled itself.** The newest way an entry can match nothing is also the one the
report has the most to say about: its rule is named in the config's `suppress-rule` key. The policy runs
BEFORE the entry match — a disabled rule's findings never reach the ledger — so the entry matched
nothing by construction, and BOTH stock readings are false: the defect is not fixed (the finding prints,
in this same report, under `suppressed-disabled`) and the entry did aim at a finding that exists. The
retirement advice would steer its author into deleting a judgement one policy decision from working. So
the row names the truth — a disabled rule cannot match; re-enable the rule, or retire the entry — and
the section states the case beside its prose, exactly as the three cases above do. The clause is
claimed only where the disabled rule actually REPORTED on this report — into either counted policy leg,
`suppressed-disabled` for its findings or `skipped-disabled` for its skipped pairs: a rule that is off
and silent on both leaves its entries' ordinary advice standing, because there the defect may genuinely
be gone. See
[Turning a rule off for the project](#turning-a-rule-off-for-the-project--suppress-rule).

**And one aimed at a pair the rule never measured.** One more shape both readings are false about: the
entry aimed not at a finding but at a pair rule 3 could not measure — the rows the
[skipped section](#the-report) prints "not findings, and not a pass either". A pair is not a finding,
so an entry whose identity conjuncts match one matched nothing and lands here — and BOTH stock readings
are false in the natural sense: the target was not fixed (the pair prints one section up, under the
same rule id and token names the entry names), and the entry DID aim at a row that exists. Before this
case the report's verdict on an identical aim flipped on an unrelated config key: turn the rule off and
the SAME entry earned the disabled-rule carve-out above, because a disabled rule's pairs move to
`skipped-disabled` — a channel the policy partitions. The kept leg can claim the same knowledge the
policy leg always had. So the row names the pair in the skipped row's own vocabulary, names WHICH
silence it is (translucent / not-a-color / absent / unresolvable), and states the one fact that makes
the retirement advice false — a skip is not a finding, and entries govern findings only, so this
judgement never silenced that row and never will — beside the real moves: make the pair measurable
(fix the value), accept the silence by turning the rule off with `suppress-rule`, or retire the entry.

```
unmatched (1)
  declared suppressions no finding matched. Either the defect was fixed and the judgement can be retired, or the entry never aimed at a finding that exists — the report cannot tell which.
  an entry aimed at a pair rule 3 could not measure is a further case this report CAN tell: the skipped section above holds that pair — not findings, and not a pass either — and the entry's identity conjuncts match it. Neither reading above holds for it — the pair prints, so the judgement is not retirable against it, and a skip is not a finding: entries govern findings only, so this judgement never silenced that row and never will. The real moves are in its line: make the pair measurable (fix the value), accept the silence by turning the rule off with "suppress-rule", or retire the entry.
  [unmatched] [scale-collapse] — "reviewed, translucent by design" [tokens: --card-bg, --card-bg-hover] — its conjuncts match the pair rule 3 could not measure, --card-bg-hover against --card-bg in theme "root" (translucent), printed one section up in skipped; entries govern findings only, so this judgement can never silence a skipped row — make the pair measurable (fix the value), accept the silence by turning the rule off with "suppress-rule", or retire the entry.
```

A DIAGNOSIS on exactly the same terms, and never a suppression: the matching semantics are untouched,
the entry is still unmatched — an entry can never claim a skipped row, which is the point — the counts
and the exit code do not move. The aim is asked of the matcher's OWN identity predicate, fed the pair's
three identity halves (rule `scale-collapse`, the pair's theme, the pair's two names), so the scalar
`token` and the `tokens` set fire exactly as they would against a finding, and the theme scope fires
only on the pair's own theme. One pointer, not a census: the first matching pair in report order. The
clause is withheld from an entry whose `file` scope names ANOTHER stylesheet (the themeless arm's own
discipline — the `[file: …]` carve-outs speak for such an entry) and from a scope naming the view where
the pair MEASURED fine (there the pair never printed as skipped, and the generic advice may genuinely
be true). A scope naming the audited stylesheet itself aims at a pair the skipped section above holds —
the sub-case the original blanket decline knowingly lost, now claimed, with the self-referential fate
line silent beside it.
The disabled arm never fires beside it: a disabled rule's pairs sit on `skippedDisabled`, never kept
`skipped`, so the two carve-outs are disjoint by construction — the same fixture under `suppress-rule`
flips the row to the policy carve-out byte-for-byte.
[`--json`](#--json--the-report-as-data) carries the same aim as data, as an additive `skippedAim` key
on the unmatched row.

**The section prints even at zero.** An empty section is the proof that every recorded judgement is
still doing work, and a section that vanished at zero would reproduce exactly the silence this exists to
remove:

```
unmatched (0)
  nothing unmatched — every recorded judgement still covers a finding this report carries.
```

**It never moves the exit code.** A stale entry is hygiene, not a defect in the stylesheet — the same
posture `skipped` and `coverage` take. In general the report cannot tell the two causes apart, and its
prose says so rather than pretending to: either the defect was fixed and the entry should be retired, or
the entry never aimed at a finding that exists. The five cases it CAN tell — a `file`-scoped entry
aimed at a sibling, a site-scoped judgement whose finding lives one `@import` edge away, a `theme`
scope on a rule that reports no theme, a rule the project's own `suppress-rule` policy turned off, and
an entry aimed at a pair the rule could not measure —
get their own lines beside that prose, and none moves the code
either: the misfiled judgement's finding was already live and already counted, so naming its aim adds a
pointer and nothing else. What it will not do is stay
silent, and what it will never do is
fail your pipeline over a judgement you wrote — the exit stays exactly the question it has always been,
were there unsuppressed findings.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | The audit ran and reported nothing. |
| `1` | The audit ran and reported findings. |
| `2` | The audit did not run — bad usage, the file could not be read, or the named file is preprocessor source (`.scss` / `.sass` / `.less` / `.styl` / `.stylus`) rather than CSS. |

`1` and `2` are kept apart on purpose: in a pipeline or a pre-commit hook the number is all a caller has
*to branch on*, and a real finding must never be confusable with a typo in the path — nor with a clean
stylesheet. The number stays exactly that; [`--json`](#--json--the-report-as-data) adds the DATA beside
it, on stdout, without moving the verdict — a caller reads the code for the decision and the NDJSON for
the detail behind it. Diagnostics stay on stderr as prose in both modes, so stdout is never mixed.
The exit code is the audit verdict even when stdout is closed early (`| head`, `grep -q`): a reader that
stops listening ends the output silently and never turns a `0` into a `1`.

Over one invocation naming several stylesheets, these codes **aggregate per invocation** with the
precedence `2 > 1 > 0`: if any file errored, the invocation exits `2` — fail-fast, with the reports the
files before it already printed left standing and the error naming the file that stopped the run; else
if any file reported unsuppressed findings, it exits `1`; else `0`. Each file is still audited on its own
terms — the config governing it, beside it or above it, is its ledger and its report is its own — the
aggregation is the invocation's
one verdict over all of them.

Suppression moves a finding between those codes **by declaration**: what a `themeguard.config.json`
entry — or a `themeguard-ignore` directive in the stylesheet itself — marks deliberate leaves `1`'s
population for `0`'s, and is still printed and counted in the report's `suppressed` section — the exit
is computed over unsuppressed findings only. Code `2` also covers a config that exists but cannot be
honoured, or a directive that cannot be parsed: the offending entry — or the comment's line — is named
on stderr, never silently skipped.

The project's own RULE POLICY moves them the same way, one level up: findings reported by a rule named
in `suppress-rule` leave `1`'s population for `0`'s, printed and counted in `suppressed-disabled` under
the policy's marker — the exit is computed over kept findings only, and the policy's set-aside is a
recorded judgement, not a defect the report stands behind. A malformed policy is the config case above:
exit `2` naming the offending element, never a silently ignored key.

The `unmatched (N)` section is likewise outside the exit: a declared entry that matched nothing is a
stale or mis-aimed *judgement*, not a defect in the stylesheet, so an expired judgement never turns a
green pipeline red.

### As a library

```ts
import { readFileSync } from "node:fs";
import { resolveCss, audit } from "themeguard";

const report = audit(resolveCss(readFileSync("application.css", "utf8")));
for (const finding of report.findings) {
  console.log(`[${finding.rule}] ${finding.message}`);
}
console.log(report.countsByRule); // { collision: 11, "dead-token": 2, "scale-collapse": 2, "family-consistency": 7, "unresolved-reference": 0, "cycle-reference": 0, "duplicate-declaration": 0, "theme-partial-token": 0 }
```

This is the same object [`themeguard --json`](#--json--the-report-as-data) prints, one line per file — so
a CLI consumer and a library consumer read one shape, and moving between them costs nothing.

`resolveCss` audits the TEXT you hand it — no base directory is known, so `@import` statements are
collected but not followed, and the report describes that one file. A caller with a file on disk — the
CLI's own case — loads the import closure instead, and the same audit sees the whole composed document:

```ts
import { loadStylesheet, resolveStylesheet, audit } from "themeguard";

const report = audit(resolveStylesheet(loadStylesheet("application.css")));
```

Types ship with the package. Every finding carries the `evidence` behind it, so a verdict can be checked
rather than taken — and all nine rules also carry `sites`, one `{ name, line, origin? }` per position the
finding cites. For the rules that measure a resolved token it is the declaration each measured token
resolved from, which is the same position their message ends with, citing the **cascade winner**:
`--app-border` is declared twice in the fixture, at `:root`'s line 41 and winter's line 438, and the root
finding cites 41 while the winter one cites 438. `dead-token` and `duplicate-declaration` carry one site
per declaration (a duplicate's shadowed and winning declarations both), `unresolved-reference` one per use
site, each in the same order as `evidence.declaredIn` / `evidence.usedIn`. `origin` is present only for a
position spliced in over an `@import` edge and absent for an entry-file one, so `line` is always read
against `origin` (line numbers restart at 1 in every imported file). The CSS selector is not part of a
site: it remains only in the `declaredIn` / `usedIn` strings (`:root:402`), kept for compatibility.

A library caller with the same need as the CLI — findings it has itself judged
deliberate — passes them as the optional second argument, and reads `report.suppressed` under the same
counted-not-silent discipline:

```ts
import { resolveCss, audit } from "themeguard";

const report = audit(resolveCss(css), {
  suppressions: [{ rule: "scale-collapse", token: "--app-accent-ink-hover", reason: "deliberately subtle hover" }],
});
for (const { finding, reason } of report.suppressed) {
  console.log(`[suppressed] [${finding.rule}] ${finding.message} — "${reason}"`);
}
```

The project-level face is a library option too: `disabledRules` names rule ids to turn off whole, and
their findings land on `report.suppressedDisabled` — `{finding, rule, reason}` rows, the reason the
policy's own marker, verbatim — out of `findings` and the counts, under the same counted-not-silent
discipline. The partition covers the report's second output channel too: `scale-collapse`'s skipped
pairs land whole on `report.skippedDisabled` — `{skipped, rule, reason}` rows — instead of printing
beside the kept pairs, so a disabled rule is silent on BOTH channels or neither. A disabled rule is
checked before `suppressions` is consulted, so an entry aimed at a
disabled rule stays on `report.unmatchedSuppressions`, where the report can say why it matched nothing.

The complement is on the report too: `report.unmatchedSuppressions` carries the declared entries that
matched nothing — in declaration order, entries whole — under the same counted-not-silent discipline
the CLI prints as its `unmatched (N)` section. The diagnosis the CLI prints beside those rows is
available to a library caller as well: `crossFileAims(report.unmatchedSuppressions, report.findings,
resolved)` returns one `{rule, site}` (or `undefined`) per entry, aligned BY INDEX — the leg reports
slots, so two structurally identical judgements are two answers. Its sibling
`themelessAims(report.unmatchedSuppressions, report.findings, auditedStylesheet)` returns one
`{rule}` (or `undefined`) per entry on the same index alignment, naming a `theme` scope that can never
match because the rule it names reports no theme at all. The theme-lessness read needs no
`ResolvedStylesheet` — the stance it reads is the rule's own declared one (`THEMELESS_RULES`) plus the
findings' own `theme: null` — but the third argument is still load-bearing: it is the audited ENTRY
stylesheet, path-resolved — the same value `audit()` was given as `options.stylesheet` — because a
`file` scope naming the audited stylesheet itself is not a second dead conjunct, so a same-file
entry earns the clause; omitting the argument keeps the blanket file-scope decline. Both read a
FINISHED report and suppress nothing. The suppression matcher's own halves are exported for the same
reason the diagnoses reuse them rather than re-deriving a twin that could drift: `matchesEntryIdentity`,
`findingSiteCoordinates`, `findingLinesIn`, `siteLineCovers` and `closureOrigins`.

Omit the second argument and the report is exactly the nine-rule audit it has always been.

## Development

```bash
npm install
npm test        # vitest
npm run typecheck
npm run build   # tsc -p tsconfig.build.json → dist/
```

The build has its own config on purpose. `tsconfig.json` is the *checking* config — `noEmit: true`, and
it includes `tests/` — so passing `--outDir` to it emits nothing at all, silently. `tsconfig.build.json`
sets `noEmit: false`, `rootDir: "src"` (without it the output nests under `dist/src/` and the manifest's
`bin` path is a lie) and includes `src` only.

The library lives in `src/`, in two stages that are deliberately kept apart — the lower one produces
facts and passes no judgement, the upper one judges those facts and nothing else:

| Module | What it answers |
|---|---|
| `src/parse.ts` | Which blocks declare custom properties, in which of the four shapes — `:root` (or the same base scope spelled on the document element itself: `html`, `:where(html)`, `:is(html)`), `[data-theme=…]`, `@theme` (a palette declaration at the lowest base rank; `@theme inline` is the alias layer), daisyUI v5's `@plugin "daisyui/theme"` palette block (as its `[data-theme="<name>"]` theme), and a `prefers-color-scheme`, single-feature `prefers-contrast`, bare `print` or `(forced-colors: active)` `:root`/`html` block as its own theme — at which line, and every `var()` **use**, from every declaration rather than only the custom-property ones. |
| `src/resolve.ts` | What each property resolves to **per theme**, following `var()` chains — through embedded primary-position references (`1px solid var(--c)`) as well as whole-value ones, re-marking a walk that stopped at a compound value `cycle` when the value it stopped at references a loop MEMBER in that theme's view — iterated to a fixed point, so a dependent several hops out is reached too — and minting, names-only, the loops no walk closes (an all-compound loop never completes a circuit from any seed), so their members carry the same fact and rule 6 judges them beside every other loop. Whole-value `color-mix()` and `light-dark()` evaluate to the colour the theme view paints; a base palette written in `light-dark()` with no declared dark theme gains the implicit `dark` view (`implicitThemes`). Theme absence, translucency, unresolved references and cycles are each represented explicitly — none of them is an error and none is guessed at. |
| `src/color.ts` | Colour parsing (hex 3/4/6/8, `rgb()`/`rgba()`, `hsl()`/`hsla()`, `oklch()`, `oklab()`, `lab()`, `lch()`, `hwb()`, `color(srgb …)`, bare HSL channel triples on token values, bare `R G B` channel triples read through their `rgb()`/`rgba()` wrapper evidence (`src/rgb-wrapper.ts`), named colours and `transparent`, alpha throughout; non-sRGB forms clip per channel, no gamut mapping; `color-mix(in srgb | srgb-linear | oklab, …)` of readable operands, premultiplied), WCAG relative luminance, CIE L\*, contrast ratio, source-over compositing. |
| `src/audit.ts` | `audit(resolved)` — the nine rules in one pass, returning findings tagged `collision`, `dead-token`, `scale-collapse`, `family-consistency`, `unresolved-reference`, `cycle-reference`, `duplicate-declaration`, `unresolved-import` or `theme-partial-token`, plus the per-theme coverage inventory. Passing `suppressions` moves caller-declared findings out of `findings` and the counts into a `suppressed` leg, and the entries that matched nothing onto `unmatchedSuppressions`. Passing `disabledRules` moves a whole rule's output out of the report's live legs — findings off `findings` and the counts onto `suppressedDisabled`, and (for `scale-collapse`, the one rule with a second channel) skipped pairs off `skipped` onto `skippedDisabled` — the project-level policy face, checked before the per-entry match, so an entry naming a disabled rule stays unmatched and the report can say why. Also publishes the suppression matcher's own halves — `matchesEntryIdentity`, `findingSiteCoordinates`, `findingLinesIn`, `siteLineCovers`, `closureOrigins` — and the two reads over a FINISHED report that diagnose an unmatched judgement without suppressing anything: `crossFileAims`, which says which site-scoped judgement would govern a live finding one `@import` edge away, and `themelessAims`, which says which `theme`-scoped judgement names a rule that reports no theme at all. |
| `src/config.ts` | `themeguard.config.json` — optional, discovered at or above the stylesheet (nearest ancestor wins; a config beside the stylesheet is the first hop). Parses and validates the `suppress` entries (strictly: an unhonourable config is an error naming the entry, never a silent skip) and the `suppress-rule` policy — an array of rule ids to turn off whole, validated against the same rule-id list the entries' `rule` field names, an unknown id an error naming the element — into the structured declarations `audit()` filters a finished report by. Also validates the shape of the `consumers` and `exclude` keys. |
| `src/consumers.ts` | `readConsumers` — reads the files the config's `consumers` key names (files, or directories walked like stylesheet discovery) as text and returns the distinct `var(--name` names each uses, which `audit()` counts as uses for `dead-token` only; a missing or unreadable path is a `ConfigError` naming the element. |
| `src/shared.ts` | `readShared` — resolves the config's `shared` key (files, or directories walked for `*.css` with stylesheet discovery's rules and the config's `exclude`) into the co-loaded sheets `loadStylesheet` splices in as read-only context; a missing or unreadable path, or a directory with no `*.css`, is a `ConfigError` naming the element. |
| `src/inline.ts` | `readInline` — resolves the config's `inline` key (files, or directories walked for `.html .htm .erb .js .mjs` with stylesheet discovery's rules and the config's `exclude`) into the page's own files whose inline style surfaces establish declaration names, read as TEXT: every `--name:` head inside a `style="…"` attribute value and every literal `--`-named first argument of a `setProperty(` call credits `--name` as a declaration whose value is opaque — references to it resolve, no value analysis reads it; a missing or unreadable path, or a directory whose walk matches no file, is a `ConfigError` naming the element. The same anchors credit a host ENTRY's own markup zero-config — `loadStylesheet` keeps the entry's raw text aside before its `<style>` extraction and reads it through `inlineStyleNames` (`src/load.ts`), no config and no `readInline`. |
| `src/rules/` | One module per question. Each docstring carries its judgement heuristics and, more usefully, what it deliberately does **not** report. `rules/coverage.ts` also carries the coverage inventory itself (its population includes `@property` registrations) — the facts rule 4 is measured over, printed by the CLI as an informational section and never an exit code. `rules/finding.ts` carries the shared citation the clauses are built from — `citeSite` for one site and `citeSiteList` for a list, which `positionClause` is now the `Declared at …` frame around, so a sibling clause needing the same file-aware spelling reads it rather than re-deriving it. It also declares `THEMELESS_RULES` — the five rules that report `theme: null` by construction, the stance the unmatched section's dead-theme-scope diagnosis reads rather than inferring from one run's findings. |
| `src/cli.ts` | The command. I/O and presentation over `audit()` — no rule, no heuristic and no judgement of its own. Two renderers over the same report: the default prose, and `--json`'s NDJSON projection, which serializes the report verbatim for a pipeline caller. |

```ts
import { resolveCss, audit } from "themeguard";

for (const finding of audit(resolveCss(css)).findings) {
  console.log(`[${finding.rule}] ${finding.message}`);
}
```

**Every rule is mostly a filter, and that is the actual work.** The raw data holds far more candidates
than there are defects, so a rule that reports its input is a rule that reports noise. Measured against
the calibration fixture:

| Rule | Raw candidates | Reported | What the filtering removes |
|---|---|---|---|
| `collision` | 41 value groups (dark) | 11 across both themes | A token beside its own `@theme inline` alias; two names another theme *re-declares* equal in its own right; two members of one family (`--app-warning` / `--app-warning-border` is deliberate, and the fixture says so) — except a surface and its own **foreground role**, which is always reported (text painted in its own surface colour): `X` / `X-foreground`, `-fg`, `-text`, `-ink`, `-label`, `-contrast`, `<head>-<rest>` / `<head>-on-<rest>` and `X` / `on-X`, both names declared, equal in one theme. That pair bypasses the family and lockstep filters (restating the equality in another theme does not make it intended); the alias filter still applies. |
| `dead-token` | 66 unreferenced names | 2 | The 64 `@theme inline` aliases, whose consumers are the utility classes Tailwind generates *from* them and so are unreachable to a source read by construction. (A Tailwind v3 / shadcn sheet whose only consumers are `hsl(var(--x))` strings in `tailwind.config.js` is credited through the config's `consumers` key, not filtered here.) Names declared in a plain `@theme { … }` block are exempt on the same ground (the fixture has none) — and from this rule only; every other rule judges them like `:root` tokens. |
| `scale-collapse` | — | 2 | Pairing is derived from the author's names — **declared interaction states** (`X` / `X-hover`) and the adjacent members of a closed **text-tier ramp** (`--text-muted` → `--text-subtle` → `--text-faint`, `--text-secondary` → `--text-tertiary` → `--text-quaternary`, text heads only) — not by sorting a family by lightness: that alternative returns 29 findings, including all four twins the fixture documents as deliberate. The fixture declares `--app-text-secondary` and `--app-text-muted` (different chains) and no other tier word, so the text-tier class adds no pair and no finding here: the count stays 2. `--gray-100…900` ladders and non-text heads stay unpaired. |
| `family-consistency` | 22 inherited base tokens (winter) | 7 | A finding needs the theme's OWN declarations as evidence: at least one sibling sharing the token's declared family head must be overridden. That drops the other 15 — the 14 wholly-inherited tokens (focus-ring geometry, control heights, topbar height, sidebar widths, radii, transitions, font — a theme inheriting a family whole is a legitimate answer, so no finding and no invented intent) and `--app-solid-label`, whose family head `--app-solid` is never declared, so its prefix neighbours belong to a different family and there is nothing to cite. |
| `unresolved-reference` | 214 `var()` uses naming 72 distinct names | 0 | Nothing to filter on this fixture — all 72 distinct used names are declared somewhere, and the `@theme inline` declarations count as declaring, so the alias namespace is a lookup hit, not a judged population. The rule's four populations (a typo'd use, a dangling fallback, a broken declaration chain, a dangling alias chain) simply do not occur here; the tests pin them on hostile sheets, and pin this 0 as a preservation check. `@property` registrations are read: a name registered with an `initial-value` always resolves, so it counts as declared (and a `var()` chain reaching it resolves to that value, in every theme) — the fixture has none, so this changes nothing here. A registration needs a `syntax`, a non-`*` syntax needs an `initial-value`, and a `syntax: "*"` registration with no initial value is guaranteed-invalid, so that name is still reported. Registrations also enter the `coverage` and `unread-colors` inventories (the fixture has none, so its sections are byte-identical). Not modelled: whether the initial value parses against the syntax. |
| `cycle-reference` | — | 0 | Nothing to filter on this fixture — no `var()` chain in it returns to a name already on the chain, so there are no candidates at all. Its four compound-with-`var()` declarations (the `color-mix` toast surfaces) all point at plain non-ancestor colours, so the compound back-edge scan reads them and finds nothing — the dependent-declaration pass that re-marks compound-stopped walks reads the same finished results, reaches its fixed point on the first round, and finds nothing to re-mark — and the names-only pass that mints the loops no walk closes walks the fixture's 140 primary-position references (every one landing on a declared name) and closes no loop. The tests pin the rule's populations on hostile sheets (a root loop, a self-loop, a theme-authored loop, a compound loop, the override-heals and inherited-dedupe negatives, a tail into a compound loop, a compound tail into a loop, a dependent several hops out, and the all-compound loops the walk-blind mint now names) and pin this 0 as a preservation check. |
| `duplicate-declaration` | 125 in-scope declarations of the 189 parsed, none repeated in one scope | 0 | Nothing to filter on this fixture — no name is declared twice within one scope, and the cross-spelling arm (a colour-scheme media block against a `[data-theme]`/class block of one theme name) finds no shared token with differing values, so there are no candidates at all. The tests pin the rule's populations on hostile sheets (a referenced duplicate, a theme-scope duplicate, the selector-list dedupe, the cross-scope-override and same-value-repeat negatives) and pin this 0 as a preservation check. |
| `theme-partial-token` | — | 0 | Nothing to filter on this fixture — no `var()` chain in it fails to resolve in any theme's view, so the rule's population (unresolved-kind tokens whose missing reference IS declared somewhere) is empty at the source. The tests pin the rule's populations on hostile sheets — the flagship one-theme declaration, theme→theme, the `@theme inline` alias chain, the `prefers-color-scheme` conditioned root — alongside the control partitioned to rule 5, the three negative boundaries in both directions, the recorded direct-consumption residual, and this 0 as a preservation check. |

Three properties are worth stating because they are what the tests defend:

* **Silence is never read as intent.** A rule that treats "no evidence of a defect" as "evidence of no
  defect" fails as a *clean report*, which reads as a pass. `collision` takes a pair to be a deliberate
  identity only when another theme **declares** it equal in its own right — not when the other themes
  merely say nothing. The earlier "equal in every theme" form was vacuously true on a single-theme
  stylesheet and reported nothing at all, including on this README's own opening example; the fixture,
  which has two themes that both override that pair, is structurally incapable of catching it, so the
  case is pinned by hand-written stylesheets instead.
* **A translucent colour is never composited against an invented backdrop.** `lstar()` and
  `relativeLuminance()` refuse one and say so; call `over(color, backdrop)` naming the surface it is
  actually painted on. A colour with alpha has no single value without one — measuring it against an
  assumed black once produced a 1.82:1 reading where the truth was 9.25:1.
* **A rule reports what it measured.** Every finding carries the numbers behind it — the shared value, the
  declaration sites, the ΔL\* and both endpoints — so a verdict can be checked rather than taken. A pair
  rule 3 cannot measure is reported as *skipped*, because silence reads exactly like a pass — and the row
  says WHICH silence it is, because "this value is not a colour" and "this name is a sibling theme's"
  are different facts and only one of them is ever true of a given pair.
* **The maths is calibrated against an independent implementation**, and against a real stylesheet that
  records its own measurements in comments: `tests/math.test.ts` reproduces its documented ΔL\* steps
  (`+6.07`, `−11.49`) to the hundredth. See `tests/fixtures/README.md`.

## Licence

MIT.

---

<p align="center">
  <a href="https://yatfa.com">
    <img src="assets/built-with-yatfa.png" alt="Built with yatfa — a team of AI agents that plans, builds &amp; ships software." width="100%">
  </a>
</p>
