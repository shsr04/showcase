# Endurance simulation scripts

The app's source lives in `public/endurance/js/`. `public/endurance/index.html` loads the ordered app files. `worker-manifest.js` selects the same simulation files for the Web Worker and Node verification; `sim-worker.js` and `sim-worker-runtime.js` are shared too. Edit those tracked files directly. The older `tmp/halcyon` authoring tree is not the source for this candidate.

## Node API

```js
const { createSimulation } = require('./lib/simulation.cjs');
const world = createSimulation({ seed: 731 });
try {
  await world.init();
  await world.jump(301); // Fresh world: -299 -> 2, the story's control horizon.
  const state = await world.serialize();
  await world.command('save.now', ['verification']);
  const storage = world.storage();
} finally {
  world.close();
}
```

For save/restore, pass `storage` to another `createSimulation` with `search: ''`. A fresh world and a restored world are separate contexts. Protocol failures reject requests; unanswered requests have a timeout. Those request timers cannot interrupt synchronous simulation work. This adapter executes the actual worker files using Node VM and local message/storage adapters. It does not render the app or verify player movement.

## CLI

`node scripts/guided-simulation.cjs --seed 731` initializes a world and accepts one JSON worker command per input line:

```json
{"type":"jump","seconds":301}
{"type":"read","path":"flight.state","args":[]}
{"type":"serialize"}
{"type":"storage"}
```

Use `--storage path.json --search ''` to restore a saved storage map. Errors set a failing exit status. The CLI uses no browser dependencies.

## How to run

```sh
node scripts/guided-all-checks.cjs --fast         # the quick set: entries marked `fast: true`
node scripts/guided-all-checks.cjs                # default run: every Node check, mutants included
node scripts/guided-all-checks.cjs --all          # default run plus the opt-in entries (routes-extra, regress-2seeds)
node scripts/guided-all-checks.cjs --only id,id   # only the named entries (an opt-in id named here runs too)
node scripts/guided-all-checks.cjs --list         # ids, costs, totals; runs nothing
node scripts/guided-wall-label-check.cjs --all    # one check by hand: its own flags, see "Flags and environment"
```

1. The runner prints id, expected cost, measured wall time and exit status per entry, and exits 1 when any entry fails. Other runner flags: `--stop` (first failure ends the run), `--json`, `--lock FILE` (several agents share one machine: one lock file around every single run, `lib/lock.cjs`; stale only when its owner process is dead). Unknown flags exit 2.
2. Each entry is one script run with fixed `args` and `env` from the manifest in `guided-all-checks.cjs`. Run one by hand with the same arguments (`--list` shows the id; the manifest line shows `args` and `env`).
3. Fast set and default run totals are printed by `--list`; they are the only totals (no number repeated here).
4. Run logs go to `$GUIDED_ALL_LOG_DIR` (default `<tmp>/guided-all-checks`), never into `scripts/`.
5. Every run has a timeout (entry `timeout`, or the larger of 60 s, 4 x cost and `budget` + 30 s; `GUIDED_ALL_TIMEOUT_SCALE` multiplies it). At the timeout the whole process group gets SIGTERM, 5 s later SIGKILL. The child sees `GUIDED_DEADLINE_S` (timeout minus 10 s); a script with its own wall-time budget stops and exits 3 with a message before it, never a silent kill.
6. A check missing from the manifest fails the run, so a new `guided-*.cjs` file needs a manifest entry and a README row.

## Reading mutant output

A mutant is a deliberate defect in an in-memory or temp copy of the source. The check that owns it must fail. Never in the real tree: the mutant copy is a temp directory made by `lib/mutate.cjs` (`mutantDir`/`withMutantDir`) and removed on exit, SIGINT and SIGTERM; only SIGKILL can leak one. `guided-mutant-contract-check.cjs` forbids raw `mkdtempSync` and hand-written `MUTANT-*` markers in `guided-*.cjs`.

| output | exit | meaning |
|---|---|---|
| `MUTANT-KILLED <name>` | 1 | the check failed on the mutant: killed, as wanted |
| `MUTANT-ERROR <name>: ...` | 2 | the mutant itself is broken: anchor text missing or found twice in the source, unknown mutant name, or a crash; counts as FAIL, never as killed |
| `MUTANT-SURVIVED <name>` | 3 | the check passed on the mutant: it has a blind spot; FAIL |

1. A single-mutant manifest entry (`expect: 'fail'`) passes only on exit 1 plus the `MUTANT-KILLED` line. A crash, signal, timeout, exit 2 or exit 3 is FAIL.
2. Loop scripts run all their mutants themselves (`--mutate=all`, `--mutants-only`, `--self-test`, a bare `guided-belts-join-check.cjs`) and exit 0 only when every mutant was killed. An anchor error or crash inside the loop is a FAIL, not a kill. Their manifest entries are plain entries (no `expect`).
3. Every mutant entry needs the marker line (the runner has no legacy exemption); an injected crash under a mutant exits 2, never 1. A script that uses `runMutant` or `checkName` (both in `lib/mutate.cjs`, with `judge` and `mutantArg`) also answers `--mutate=__list__` (or its env/`--mutant=` form) with its mutant names; the contract check compares them with the manifest both ways.
4. Mutant selection is by flag (`--mutate=NAME`, `--mutant=NAME`) or by env (`TV_MUTANT`, `PGGRID_MUTANT`, `DOCGRID_MUTANT`, `DEPS_MUTANT`, `LANGSCALE_MUTANT`, `RR_MUTANT`, `THERMAL_MUTANT`, `WORK_MUTANT`, `PROGUI_MUTANT`, `DOCRENDER_MUTANT`, `NAV_MUTANT`, `STRONG_MUTANT`, `TABS_MUTANT`, `WCARD_MUTANT`, `CENSUS_MUTANT`, `BOUNDARY_MUTANT`, `DOCPHRASE_MUTANT`, `MUTANT` of floor-decal), per script; see below. The runner self-test requires `expect: 'fail'` for every entry that selects a mutant (and the reverse), a mutant name that occurs in its script, and a `budget` of at most 5 x cost + 60 s.
5. `RR_DEBUG=1` (render-rate-check) prints extra debug lines; no verdict change.

## Flags and environment

Only flags a script parses are listed. A flag the manifest passes is marked (runner). Script names are the file names without `guided-` and `.cjs`.

| script | flag or env | effect |
|---|---|---|
| (all mutant scripts) | `--mutate=NAME` | run one mutant; the list of names is in the script header |
| typography-check | `--src=DIR`, `--json`, `--list`, `--self-test [--expect-clean]`, env `TYPO_MUTANT` | other JS tree; machine output; list rules; run all mutants (`--expect-clean`: the baseline must be clean too); env equals `--mutate` |
| wall-label-check | `--all` (runner), `--ring-only`, `--no-hidden`, `--json`, `--explain=TEXT`, `--mutant=NAME` (runner) | `--all`: overlap audit covers station and console plates too (mount `post`), without it only mounts `wall`, `board`, `beam`; `--ring-only`: skip the station and console placement audit; `--no-hidden`: skip the hidden-channel proof; `--explain`: why one label passes or fails |
| belt-sim-check | `--no-mutants` (runner), `--mutants-only` (runner), `--stations` (runner), `--mutant=NAME`, env `BELT_CHECK_TMP` | main run without mutants; mutants only; placed stations; one mutant; base dir of the mutant temp copies |
| belts-join-check | `--no-mutants` (runner), `--mutants-only` (runner), `--mutate=NAME` | main run without mutants; mutants only; one mutant; a bare run includes the mutants |
| belt-units-check | `--mutate=inject` (runner), `--mutate=weak` (runner), `--mutate=inject-unit`, `--mutate=inject-exit` | prop in one unit and one exit run; 1.0 m cells and 1.5 m band (guard fails); prop in a unit only; prop in an exit run only; all must exit 1 and print the coordinates |
| belt-times-check | `--mutate=NAME` (runner, 11 mutants) | one mutant (feed-zero, feed-reverse, no-drive, unpowered-moves, stall-both, ease-slow, walk-no-lateral on the first leg; gate-leaf-blocks, feed-half on the second leg; feed-half-thermal on the Thermal leg; joint-gap probe only); must exit 1 with `MUTANT-KILLED` |
| level-lift-check | `--no-mutants`, `--baseline-only` (runner), `--verbose` | skip mutants; baseline equivalence against the former-lift commit with its two mutants, no ride suite; more output |
| level-lift-walk | `--mutate=NAME`, `--full`, env `WALK_BUDGET_S` | one mutant runs only its target groups, `--full` all; wall-time budget (default 170 s, 90 s for a mutant), overrun exits 3 |
| origins-check | `--no-fixture`, `--mutate=NAME`, env `ORIGINS_WIDE` | skip the data-only fixtures (shipped registries only); one mutant; list 4000 instead of 260 characters per violation |
| opening-baseline-check | `--stages`, `--seed`, `--belts-open`, `--tree-dir`, `--write-reference`, `--ref-dir` | see the script header |
| opening-check | `--legacy` | the old "annunciations only" view logic; must fail the ACK check |
| arch-walk-check | `--map=WING` | print an ASCII occupancy map of one wing (debug) |
| regress-check | `--seeds 731,4242`, env `REGRESS_SEEDS` | more seeds; each costs about the same again |
| routes-check | mode or leg-name words, env `ROUTES_LOG_DIR`, `GUIDED_MARGIN_FLOOR` | see the mode table; log directory; floor for the `speed` mode (below 1.5 m fails the run) |
| programming-ui-check | env `PROGUI_RED=1` | RED run: one assertion expects the old text, so the check must fail |
| programs-grid-check | env `PGGRID_CAP`, `PGGRID_MUTANT` | at most N terminals sampled (default 16); mutant |
| grid-layout-check | `--mutate=NAME`, `--list-mutants`, env `GRID_MUTANT`, `GRID_SRC` | one source mutant (exit 1 when caught); list mutants; run on another JS copy |
| deps-check | env `DEPS_JS_DIR`, `DEPS_MUTANT` | simulate another JS tree (RED runs); mutant |
| simulation | `--seed`, `--storage`, `--search`, `--directory` | see the CLI section; `--directory` selects another JS tree |
| tablet-core-check | `--mutate=NAME`, `--list-mutants` | one mutant; list names |
| floor-decal-check | env `MUTANT` | one mutant by env |
| screens-check | `--with-ring-patch`, `--mutate=NAME` | apply the C-09 ring patch text in memory (a mutant implies it) |
| nav-check | env `NAV_MUTANT`, `NAV_ONLY=dead\|nav` | one mutant; run half of the check |
| work-check | env `WORK_ONLY=boundary\|categories\|supply`, `WORK_MUTANT`, `BOUNDARY_MUTANT` | run one scenario group alone; a work mutant; a boundary source mutant (it runs the boundary scenario alone) |
| docs-check | env `DOCPHRASE_MUTANT=sentence\|listitem\|cells` | inject one page shape that the RD-B phrase rule must catch |
| strong-check, tab-distinct-check, work-card-check, text-census-check | env `STRONG_MUTANT`, `TABS_MUTANT`, `WCARD_MUTANT`, `CENSUS_MUTANT` | one mutant (names in the script header) |
| all-checks | `--list --all --fast --only --stop --lock FILE --json`, env `GUIDED_ALL_LOG_DIR`, `GUIDED_ALL_TIMEOUT_SCALE`; set for each child: `GUIDED_DEADLINE_S`, `ROUTES_LOG_DIR` | see "How to run" |

## Checks and evidence

### Classes and the cost column

Evidence classes (the manifest `cls` field adds free detail in parentheses, never a new class):

1. static/source: reads source, no simulation.
2. candidate-simulation (Node): real worker files in a Node VM (or a stub DOM on top of them), no browser.
3. geometry/grid proof: headless ring and ship geometry, Node.
4. browser-only probe: needs Chrome; not runnable in Implement. Never part of the runner, never a fresh-player result.
5. tool: no verdict of its own.

Cost column (checked by `guided-docs-check.cjs` F-docs-7 against the `guided-all-checks.cjs` manifest, by entry id):

1. `about N s` is the manifest cost of the entry named like the script (`guided-X-check.cjs` -> `X`).
2. Every further non-mutant entry of the script follows as `; <entry-id> about N s` (an entry with args or env is one more entry, with its own number).
3. `(text)` after a timing is a free note. `unmeasured` is only for files without a manifest entry.
4. A row that does not follow this fails the check. Single-mutant entries (`expect: 'fail'`) need no timing.
5. A timing is one measured wall-clock run on WSL2 with other agents running (an upper-ish estimate, no repeats); it never comes from file comments or script headers (they carry no runtimes). Costs are load-sensitive: read each value as a rough scale, not a bound.
6. Vintage: most values are Thread 014 or Thread 016 measurements, edited where a Thread changed the entry. Thread 017 re-costed 3 entries (worker-views, origins, work) from the Thread 016 review timings taken alone; the Thread 017 measurement ran under machine load 10-30 and was used only for thermal (18 s) and worker-views-push-rates (2 s). Thread 018 added entries with costs measured under load 25-30 (upper bounds) and moved opening-legs and work out of the fast set. Under load a check can run several times slower than its cost.
7. Mutant-entry costs are not compared with the README; F-docs-7 only bounds each (a number, at most max(60 s, 3 x the dearest non-mutant entry of its script)). Numbers in README prose are not compared.

### Checks (one row per `scripts/guided-*.cjs` check)

| script | what it proves | typical cost | evidence class |
|---|---|---|---|
| `guided-exploration-check.cjs` | opening/timeline constants and required source strings | about 0.3 s | static/source |
| `guided-change-selection-check.cjs` | change-selection and source graph pick the right parts; every product file names an owning probe group; no second script list; 3 mutants (`--mutate=drop\|empty\|badgroup`) | about 0.5 s | static/source |
| `guided-typography-check.cjs` | G20 ratchet: every CSS literal and inline style of `87*.js`/`95-ops-controls.js` allows only 2 families, sizes 16/13 px, weights 400/700, ink/muted/paper/line plus accent (caution strip exempt); G21.6 BOLD rule (bold only through `[data-strong]`, b/strong/th/h3/h4/summary reset to 400 in `#ops-ws`; 7 `bold-*` mutants run by `--self-test`); `--self-test` and `--mutate=` mutants; browser twin `guided-typography-probe.fast.cjs` (not in the runner) | about 1 s; typography-selftest about 15 s | static/source |
| `guided-terminal-views-check.cjs` | G20 views through a stub DOM (`lib/render-smoke.cjs`): Work chain order, Controls scope and hints, Readings hierarchy against `OPS.deps` edges at all 12 programming terminals, controls beside a terminal listed and counted (ops.main, ops.alt, computers), 12 source mutants (`TV_MUTANT`) | about 8 s | candidate-simulation (stub DOM) |
| `guided-render-rate-check.cjs` | RC16-render-1/2, RC16-g3-2: worker-mode Ops Subsystems, Work and Traces render at most 2 per second over 10 s (fake worker, 5 ms reads, virtual 10 Hz clock), first load reaches the screen within 0.9 s, a focused input survives refresh; 3 source mutants (`RR_MUTANT`) | about 12 s | candidate-simulation (stub DOM, fake worker) |
| `guided-programs-grid-check.cjs` | G20 Programs tab through a stub DOM: panel order Pick, Starts from, Source, Actions, Save result, Latest run on every programming terminal; no chain boxes, arrows, pills or wide tables; a binding at a terminal renders read only with the tablet hint and no editor (E-047), the tablet Program tab renders per editable binding (no Pick rail), an invalid Save through the tablet keeps the revision; 4 mutants (`PGGRID_MUTANT`) | about 6 s | candidate-simulation (stub DOM) |
| `guided-grid-layout-check.cjs` | G20 grid layout through a stub DOM and a small model of the grid CSS: an empty lead or trail cell takes no column, the state column fits its longest word, list bodies keep a minimum width (console and tablet Here and Program tabs, wide 880 px), one plural helper, arrow legend lines, id tokens do not break at a hyphen; 10 mutants (`--mutate`) | about 3 s | candidate-simulation (stub DOM, grid CSS model) |
| `guided-docs-grid-check.cjs` | G20 grid rules for DOC, Ops console tabs, Stores, Info, panels, thermal mounts; error catalogue collapsed; 3 mutants (`DOCGRID_MUTANT`) | about 1 s | candidate-simulation (stub DOM) |
| `guided-deps-check.cjs` | `OPS.deps` registry: layout properties (random DAGs, cycles, diamonds), real edges and declarations per subsystem, robot-to-boundary route edges from `OPS.services.routeBoundaries()` (not a label match), 8 mutants (`DEPS_MUTANT`) | about 1 s | candidate-simulation (Node) |
| `guided-simulation-check.cjs` | Node adapter: init, save/restore, timeouts, identity hash change | about 1 s | candidate-simulation (Node) |
| `guided-opening-check.cjs` | H0/H1 opening: startup, ACK vs fault, record removal, save tolerance | about 3 s | candidate-simulation (Node) |
| `guided-opening-baseline-check.cjs` | C-001 AC3: same-seed opening state equals the committed reference of git 98bc6f1 at t=2, 1 h and 12 h (`guided-opening-baseline.json.gz`); the comparer names the worst leaf; AC2 record stamps and the PROTECTED_S end are asserted from the reference `extras`; mutants `--mutate=stamp`, `--mutate=protected` | about 91 s | candidate-simulation (Node) |
| `guided-first-cycle-stagger-check.cjs` | C-001 AC3 fast guard (F-1): sample times of the tree equal the 98bc6f1 reference at t=2; the belt sense reading its downstream gate moves none; a late-installed controller (any id) moves none, an early ordinary one does; idle belts add no load; 4 checks, run by `--no-mutants` (the entry `first-cycle-stagger`); the 5 mutants (`--mutants-only`, the entry `first-cycle-stagger-mutants`) must each fail their named checks | about 2 s; first-cycle-stagger-mutants about 8 s | candidate-simulation (Node) |
| `guided-opening-legs-check.cjs` | J01-J03 simulation side (no ACK, ACK at Home Core, resume after a wrong turn) and the `?pos=`/`?place=` pre-roll; 4 mutants (`--mutate=`) | about 14 s | candidate-simulation (Node) |
| `guided-first-frame-check.cjs` | C-012: a pressed control never reads Ready before the worker answers `events.get`; `--mutate=ready-on-pending` | about 2 s | candidate-simulation (Node) |
| `guided-origins-check.cjs` | A32/C-024 AC3: every registry origin of thermal loops, controllers, links, boundaries, robots, work and controls gets the same shared views, associations and healthy/unreachable/stale honesty; data-only fixtures; no ID literal in the view code; 13 mutants (`--mutate=`) | about 3 s | candidate-simulation (Node) |
| `guided-matrix-check.cjs` | C-008 AC1/A68: `guided-matrix.json` maps A01-A64 and J01-J28 to runner check ids and lists the cases with no automated check; fails on an unknown check id, missing id or silent gap; `--gaps`, 5 mutants (`--mutate=`) | about 1 s | static/source |
| `guided-shader-lint-check.cjs` | RC16-shaders-2 (E-014 gate of AGENT-BRIEF 3.4): scans every GLSL template literal of `public/endurance/js/*.js` (nested templates, `#include`-free call graph over all templates): (a) no shadow-map fetch reachable from a vertex shader, (b) every `for (int` starts at LOOP_ZERO (or is a literal-start loop with a literal bound up to 4), (c) no uniform array `u[A-Z]*[...]` indexed by a runtime expression; shipped instances are an explicit allowlist with reasons (`--list-allow`), so only new ones fail and a vanished one fails too; `--mutate=NAME` runs 8 injected snippets (3 vertex-shadow, 2 loop, 3 index), `--self-test` runs them all; static, no compile and no GPU | about 2 s; shader-lint-selftest about 2 s | static/source |
| `guided-shader-equiv-check.cjs` | RC17-shader-1: the constant select form of `areaLight` equals `uAreaLight[i >> 2][i & 3]` over 17 cases; 8 mutants (`--mutate=`, `--self-test` runs all) | about 1 s; shader-equiv-selftest about 1 s | static/source |
| `guided-docs-render-all-check.cjs` | RC17-rc-1: all 114 manuals render under the strict DOM stub (appendChild of a non-Node throws like a browser); 3 mutants (`DOCRENDER_MUTANT`) | about 1 s | candidate-simulation (Node) |
| `guided-route-anchors-check.cjs` | C-002 AC5: route anchors, ring doors and ENTRY VIA paths from the real registry; walkable standing points; `--out FILE` writes JSON; 4 mutants (`--mutate=`) | about 3 s | candidate-simulation (Node, headless geometry) |
| `guided-ui-layout-check.cjs` | RC17-ui-1..5: stub DOM render plus CSS cascade model of the grid list (padding, margins, input width, group headings, placeholders, reveal, focus); 28 mutants (`--mutate=`) | about 4 s | candidate-simulation (Node) |
| `guided-old-save-check.cjs` | RC17-save-3 (C-031/C-025): genuine 98bc6f1 and 5ac612f saves (`scripts/fixtures/old-save-*.json.gz`) restored: factory programs upgraded, player edits kept, 36 belt controllers; 5 mutants (`--mutant=`) | about 8 s | candidate-simulation (Node) |
| `guided-installer-guard-check.cjs` | RC17-regress-1: every `.installer(` call outside `82-ops-lang.js` is guarded on the same line (a boot without 82 never throws); 3 mutants (`--mutant=`) | about 2 s | static/source scan (Node) |
| `guided-belt-slat-fade-check.cjs` | RC17-belts-slats-1: belt slat fade uniform, per-unit select and shader mean, source text cut out and evaluated; 20 mutants (`--mutate=`) | about 2 s | candidate-simulation (Node) |
| `guided-gate-plate-check.cjs` | C-022/C-032 gate furniture: no status lamp over a legend plate, cabinet plate clear of the dP disc, supply cue and readable footer, legend em >= 0.0087 rad from the sign's recorded font size (G4), gate dP never prints -0.000 and the C&W strip repeats no label word (G5, V-018); 9 mutants (`--mutate=`) | about 41 s | geometry/grid proof |
| `guided-wall-seam-check.cjs` | stillsjudge-4 dP rod class: neighbouring chunks of every bxs()-split box butt (no overlap > 1 mm, no coplanar z-fight), seams near panels listed; `MeshBuilder.hexa` contract (24 vertices, outward normals; wrong corner order, non-planar face and inside-out box throw); 3 mutants (`--mutate=overlap|hexa-no-inward-assert|hexa-no-planar-assert`) | about 27 s | geometry/grid proof |
| `guided-floor-layer-check.cjs` | RC19-rc-5/V-033/V-023: every route line and floor-layer box (pad, stripe, threshold) lies at or above every box that covers it; 4 mutants (`--mutate=plinth\|skirt-nogap\|no-vestibule-kit\|vestibule-tiny`) | about 24 s | geometry/grid proof |
| `guided-prop-kit-check.cjs` | V-056/V-044: each fabricator body has a FABRICATOR plate, status lamp and door seam; every ceiling hanger rod ends inside a ceiling beam; no flat black vent; no plate names a lettered unit the ops model lacks (e.g. FABRICATOR B); 6 mutants (`--mutate=no-plate\|no-lamp\|no-seam\|rods-off-beam\|flat-vent\|fab-b`) | about 25 s | geometry/grid proof |
| `guided-render-bounds-check.cjs` | V-059: each static render item's culling sphere contains every vertex of all its LOD meshes; 2 mutants (`--mutate=near-only\|chunk-mid`) | about 25 s | geometry/grid proof |
| `guided-lift-door-check.cjs` | V-062: every level-lift landing has frame jambs and header, DECK/LEVEL indicator windows with labels, a lit call plate of 0.2 x 0.3 m and a call lamp clear of the plate; 7 mutants (`--mutate=nojamb\|noheader\|nowindows\|nolabels\|small-plate\|nohalo\|hidden-lamp`) | about 25 s | geometry/grid proof |
| `guided-clip-w-check.cjs` | V-059: the shared vertex helper `toClip` (03-glsl.js) moves a vertex within 1 mm of the eye plane (|w| < 1e-3) just behind the eye (V-059/V-051: an eye on a mesh vertex row drew a huge floor polygon with a star-field hole), and every world-space `gl_Position` goes through `toClip`; 5 mutants (`--mutate=noguard\|narrow\|t020\|wide\|bypass`; the guard is 5e-3, bounds MIN 5e-3 and MAX 1e-2) | about 1 s | candidate-simulation (Node, shader source evaluated) |
| `guided-tablet-link-check.cjs` | RC19-rc-4/V-065, V-007/V-060: the tablet has no `T.link` (E-044, no linked terminal); the landing call prompt needs a forward cone; 3 mutants (`--mutate=`) | about 66 s | candidate-simulation (Node) |
| `guided-plate-mount-check.cjs` | C-022/C-032: every panel has a header, headers stand on their cabinet, legible lines, no plate covers another from the stand or door eye, one machinery name per console group, door numbers 0.15 m clear of the jamb (P9, V-004), door lamps with a bezel and glow <= 0.5 (P10, V-042), aimed-control ring on 10+ controls (P11, V-054), legend lines capped at the cell width (P12, V-054), no station/console plate hidden by a kit cabinet from 3 m along the row (P13, V-037); 15 mutants (`--mutate=`) | about 35 s | geometry/grid proof |
| `guided-label-glyph-check.cjs` | RC17-shots2-3: every string drawn with the 5x7 pixel font uses mapped glyphs; 2 mutants (`--mutate=`) | about 38 s | candidate-simulation (Node) |
| `guided-loader-check.cjs` | RC17-L2/Y5: the headless loaders (`lib/ring-headless.cjs`, `lib/ship-headless.cjs`) throw when a product file throws while loading, whatever `log` the caller passes; 3 mutants (`--mutate=`) | about 30 s (mutants about 7-18 s) | candidate-simulation (Node) |
| `guided-comment-check.cjs` | rm17-C2: comments added since the baseline 4a41dcb follow the rule (prefix Note:/Attention:/Warning:/HACK:, one sentence, `// ----` exempt); `--list` prints every violation; 4 mutants (`--mutate=`) | about 2 s | static/source |
| `guided-mutant-contract-check.cjs` | rm17-P1/V2/V4: no raw `mkdtempSync` and no hand-written `MUTANT-*` marker in `guided-*.cjs`; each script answering `--mutate=__list__` lists exactly the mutants of its manifest entries; a script that does not answer must be on the frozen 16-name `NO_LIST` (a new script uses `runMutant`); `--no-spawn` skips the list part; 5 mutants (`--mutate=`) | about 3 s | static/source |
| `guided-control-feedback-check.cjs` | G4 per-control feedback status | about 3 s | candidate-simulation (Node) |
| `guided-tablet-check.cjs` | C-034 handheld Ops tablet: registry listing, plate-equivalent operation, shared local reach, honest state, UI smoke on a stub DOM (tabs Control/Here/Program, Here then Enter opens Control, Enter operates); the model side of binding edits is `guided-tablet-core-check.cjs`; `--mutate=all` runs 16 mutants that must all fail | about 2 s; tablet-mutants about 6 s | candidate-simulation (Node) |
| `guided-docs-check.cjs` | G5-G7 docs: references, search, error catalogue (distinct held codes equal all registered codes, per-terminal pins), DOC typography, `D.audit` structure (one Technical reference, no prose in generated lists, 3 mutants), the pinned IF- ids (at most 65, only shrinks; any other IF- page fails), LIFT-OPS §7 as a real table (RD-6), PWR-DIST/LIFT-OPS supply facts against the lift machine table (each with a mutant on the real text), member errors listed in every manual reference (RD-12), manual `rev` ratchet against `guided-docs-revs.json` and the committed ledger (`--update-revs` refuses a re-pin without a rev rise), README timings equal to the runner manifest, one README row per `guided-*.cjs` file (RD-10), no authored page sends the player to a programming terminal to edit or Save a binding (RD-B, E-047), the OPS-TABLET and TERMINAL-USE pages (RD-T, RD-U); 3 phrase mutants (`DOCPHRASE_MUTANT`) | about 3 s | candidate-simulation (Node, fake DOM) |
| `guided-level-lift-views-check.cjs` | C-033 generality: each `C.LEVEL_LIFTS` lift in registry, docs, controls, fault and work data like a spoke lift, with 4 mutants | about 1 s | candidate-simulation (Node) |
| `guided-lane-arrows-check.cjs` | A58 middle-lane chevrons: shader chevrons and painted stencils point the same way in each lane half; the drawn arrow glyph bitmap has its tip up and each half carries its own spoke label; G15.10: `LANE_HALVES` is `C.LANE.halves`, lamp dashes at 3.20-3.35 m, the generated shader belt-unit lookup equals every `C.BELTS` row, the belt phase travels with the belt direction and unpowered units stay plain; 13 mutants must be caught (names in the script) | about 127 s | candidate-simulation (Node, headless ring) |
| `guided-route-lines-check.cjs` | G15.10 / C-031 AC8 / A54 / A66: route lines in two slots per (segment, side) at 3.38-3.86 m on the facility side, never over a belt, colour = function, hall line inside every facility, decals outboard (y from 3.95 m) and free of obstacles, crossings and each other, capsule reach at the gate planes, V-011 exit gantries, V-039 door pads, V-015 board/gantry/decal footprints vs the 168 placed belt stations (full ship load); 14 mutants must be caught | about 158 s | geometry/grid proof (Node, headless ring + ship load) |
| `guided-hall-sync-check.cjs` | hall tables of `30-ring.js`, `83-ops-plant.js` and `92-ops-damage.js` agree, plus ray probe on the ECLSS-A hall glazing | about 33 s | candidate-simulation (Node, headless ring) |
| `guided-label-overlap-check.cjs` | floating role plates and door plates do not overlap in world space over every station | about 32 s | geometry/grid proof (Node) |
| `guided-facade-plate-check.cjs` | C-023 G18 / RC16-shots-6: every facade name board is fully visible from standing eyes in front of the entrance (canopy box never crosses a sight line), no overlap with the door-code plate, solid fascia under each board (F8, V-027/V-038), status panel outside the facade plane (F9, V-026); `--mutate=wall`, `behind`, `nocanopy` must be caught | about 36 s (each mutant about 46 s) | geometry/grid proof |
| `guided-level-lift-check.cjs` | C-033 the five level lifts as real lifts (wait, ride, door interlock, trip mid-ride) with mutants that must fail | about 61 s; level-lift-baseline about 2 s | candidate-simulation (Node) |
| `guided-legacy-restore-check.cjs` | C-025/C-031/C-033/C-034 (RC16-save-1..4): a save without the belt and level-lift programs is stripped from a world save and restored through the real boot path; `O.prog.installer` reinstalls only the missing programs (player revisions kept, late flag), belts start, lifts move, same-seed state identical; class pass strips every installation-record program; 4 mutants (`--mutant=noreinstall\|overwrite\|latelost\|nocarry`) | about 30 s | candidate-simulation (Node) |
| `guided-level-lift-walk-check.cjs` | C-033 walk proof on the level lift cars, shaft and landing doors (nine `--mutate=` mutants hole, opendoor, norestore, nocall, nolabels, oldground, polishleaf, flatliner, buffer must fail; A9 also checks the door leaf, liner contrast and pit buffer render data; each runs only its target assertion groups, `--full` runs all; exit 3 = time budget or no kill) | about 39 s | geometry/grid proof |
| `guided-lift-restore-check.cjs` | C-033 / RC16-shaders-6: mid-ride save and restore on spoke lift A and the central lift (attached, on the car floor, ride finishes); `--mutate=detach` and `--mutate=nopose` must fail | about 57 s | candidate-simulation |
| `guided-belt-physics-check.cjs` | A48/A49 player side of the powered belts (C-031): eased floor drive (standing 8, walk 10.4, run 15, sprint 22 m/s ground-frame, own speed unchanged), both halves, stale or stopped mirror, braking ramp, belt end, 30/60/144 fps, jump, teleport, save round trip, no carry through a step, closed leaf at 22 m/s with `door-blocked`, leaf-following collider, velocity-aware reach, hysteresis; halt before a refusing gate, healthy closed gate keeps running; 16 `--mutate=<name>` runs must fail | about 12 s | geometry/grid proof |
| `guided-breaker-links-check.cjs` | E-025 every registered breaker (`power.cb.*`, including those registered late) has a control link from `ctl.power` and answers open and close; a mutant that removes the late-registration link must fail (`--no-mutants` skips it) | about 340 s | candidate-simulation (Node) |
| `guided-wall-label-check.cjs` | G18/H15/A59 every wall-attached label against built prop geometry and other labels: overlaps, hidden labels, label clashes, `wallClear:false` stations and consoles; near eyes (0.8, 1.2 m) count only for station and console plates (E-032, count reported), self tests: overlap box, hidden-channel slab, near-eye rule. Flags in the flags section; `--mutant=NAME` with NAME one of resolver-off, hidden-blind, near-all, wallclear-false, console-fallback, no-door-gap (each must fail; own runner entries) | about 85 s | geometry/grid proof (Node, headless ring) |
| `guided-supply-cause-check.cjs` | F-OPS-4/RC-2 unpowered gate leaf: computed CAUSE (open breaker, dead bus, load shed) and CB AT on the boundary view and the gate panel | about 3 s | candidate-simulation (Node) |
| `guided-regress-check.cjs` | cross-module regression: t=-299 to t=2 (E5 cautions), +1 h, +12 h, save, restore, +60 s, no boot errors; default seed 731 only (`--seeds 731,4242` or `REGRESS_SEEDS`) | about 47 s; regress-2seeds about 96 s | candidate-simulation (Node) |
| `guided-programming-ui-check.cjs` | programming terminal model (G2, H4b, A09, A10, A34, A35); a binding saved through the terminal kit is refused with the tablet hint (E-047), bindings save through `OPS.tablet.saveVia`, procedures and automatic programs keep the editor; 534 program views | about 16 s | candidate-simulation (Node, plus source) |
| `guided-lang-scale-check.cjs` | programming language scale: language and bus limits; mutants (`LANGSCALE_MUTANT=lang\|bus\|both`, each must fail; own runner entries) | about 2 s | candidate-simulation (Node) |
| `guided-stores-check.cjs` | H4a stores: search, item view, read-only selection | about 4 s | candidate-simulation (Node) |
| `guided-entry-proof-check.cjs` | RC16-g4b-5/-7: entry ops count only physical results (copy at destination, stocked output); a unit never starts on kits another order reserved; 19 mutants (`--mutate=NAME`, each must fail); `--baseline` runs the pre-repair files of commit dfabf6d and is expected to FAIL; `ENTRY_FULL=1` forces the whole scenario for every mutant | about 15 s (mutants: 9 need the whole scenario, 9-19 s; 10 proof-only mutants about 1 s) | candidate-simulation (Node) |
| `guided-thermal-check.cjs` | thermal loop/link views (G1/G8/G9), hull supply (H3); pre-G9 timing signature (5ac612f), legacy-save restore, real Save asserts; 5 mutants | about 14 s | candidate-simulation (Node) |
| `guided-work-check.cjs` | category-neutral work model `O.work`, supply-breaker guidance, water controller guidance; G21.5 boundary supply dead end (door and airlock hatch supply, hull 6 hatch, E-PWR-0102 retrip, one Next line; `WORK_ONLY=boundary`, fixture `lib/dead-end-fixture.cjs`); 16 mutants (`WORK_MUTANT`, `BOUNDARY_MUTANT`) | about 80 s; work-boundary about 37 s | candidate-simulation (Node) |
| `guided-worker-views-check.cjs` | diagnostics log readable via worker bridge, watch <= 2 Hz; machine channels (lifts, belts) rebuilt from the 4 Hz snapshot deltas equal the worker rows, <= 4 pushes per world second; watch table LRU with evicted-key report (F-ops-2); `--engine-views` (own entry, 7 mutants): every engine view provider answers, allow-list equals the providers, views are cloneable and carry no story id; `--engine-views` (own entry, 7 mutants): every engine view provider answers, allow-list equals the providers, views are cloneable and carry no story id; `--engine-views` (own entry, 7 mutants): every engine view provider answers, allow-list equals the providers, views are cloneable and carry no story id; `--engine-views` (own entry, 7 mutants): every engine view provider answers, allow-list equals the providers, views are cloneable and carry no story id; `--push-rates` (own entry): measured world.gate / gateRelease push rates (E-033, RC16-hz-2) with 2 in-check mutants | about 10 s; worker-views-push-rates about 2 s; worker-views-engine-views about 6 s | candidate-simulation (Node) |
| `guided-belt-units-check.cjs` | A46/A53 powered belts: 36 derived units (18 per direction) from lane, gate and spoke data, compared with the real ring pits, stairs and deck ground provider; abutment at gate planes, exit margins, direction per half equals the painted halves; 5 mutants (hand-placed length, no clearance, zero margin, reversed half, row without data); RC16-shaders-5 sweep of the real obstacle hash and ring door boxes (gate leaves excluded) over all 36 units (0.2 m cells, y within 3.0 m of the lane centre) and the 24 spoke-end exit runs (v^2/(2*18)), with a gate-leaf control and self-tests; runner mutants `--mutate=inject` (prop in one unit and one exit run) and `--mutate=weak` (1.0 m cells, 1.5 m band), about 80 s each | about 80 s | geometry/grid proof |
| `guided-belt-sim-check.cjs` | A50-A52 belt equipment on the real worker files: registry and control set of every unit, hardwired native E-stop and RESET, shed priority and kW, AUTO start on presence and idle stop, stop-distance bounds (E-stop, supply loss, host loss), jam and C&W TRIP, persistence, Save installs only; `--mutants-only` 7 mutants (about 37 s), `--stations` placed stations (about 121 s) | about 5 s; belt-sim-mutants about 37 s; belt-stations about 121 s | candidate-simulation (Node) |
| `guided-belts-join-check.cjs` | C-031 belts join: a worker unit started by presence, its 4 Hz snapshot replayed through the real host mirror (96-ops-sim-host, fake Worker), then the lane skin step (30-ring, uniforms) and the player floor drive (62-belt-drive, real capsule) must agree with it for all 36 units: nominal 8 m/s, stopped, E-stop, RESET, unpowered, jammed, blocked gate; shader unit/phase lookup equals `C.BELTS`; snapshot bound 4 Hz with no new push type; `--mutants-only` 5 mutants (about 30 s) | about 10 s; belts-join-mutants about 70 s | candidate-simulation (Node) |
| `guided-belt-times-check.cjs` | A54 / G15.10 / C-002 / C-031 AC7 leg travel times with the lane belts powered and unpowered (RC16-g1-5): real planner with the optional `o.pen` belt-half cost, real 08-physics capsule, real 62-belt-drive floor drive (units fed 8 m/s every 0.25 s); Thermal -> Switchgear (run; plain walk 2.4 m/s unpowered, units fed 0 = unfed) and Ops -> Fabrication (run): no stall, unpowered time = path / own speed, on/off ratio below its bound, powered time within 15% of the on-belt share model; the table is printed; 11 `--mutate=<name>` runs must fail (incl. `walk-no-lateral`: the 2.4 m/s walk without cross-track steering never arrives). Not asserted: sprint (planner corner) and belts-on at walk speed (unit-end stall, RC16-routetimes-2) | about 40 s (28-37 s alone at load 2-5; each of the 11 mutants about 30 s) | geometry/grid proof |
| `guided-arch-walk-check.cjs` | grid walk over ring floor areas, door/egress wings, routes; A30 style per wing (hall rib spacing 6 m, archway span and position; ceiling height is reported, not asserted: E-040); `gate.jam`: a jammed gate leaf reads open only when its gap clears the capsule (RC16-shaders-4); mutants `--mutate=jam-open\|rib-step\|rib-drop\|rib-offgrid\|arch-narrow` (own runner entries) | about 38 s (measured at load average 5; 100 s at load 30-45) | geometry/grid proof |
| `guided-service-groups-check.cjs` | F4 service-group placement: rays and grid on real obstacles | about 35 s | geometry/grid proof |
| `guided-routes-check.cjs` | H2 route legs walked by the real capsule (modes below) | about 183 s (default legs; the other modes are in the mode table below) | geometry/grid proof (plus Node simulation) |
| `guided-tablet-core-check.cjs` | C-034 / E-047 tablet model on the worker: bindings (control-to-procedure link and effective operands) are created, edited and removed through `OPS.tablet` only, at an aimed control or a station within reach (E-044: no remote operating or editing), procedures and automatic programs are refused and shown read only, save dispatch, retire fires, reinstall, caller identity; 12 mutants (`--mutate=NAME`, `--list-mutants`) | about 2 s | candidate-simulation (Node) |
| `guided-tablet-edit-check.cjs` | G19 tablet editor on a stub DOM and the real simulation: tabs Control/Here/Program, command rail, wide mode (880 px), Q and Esc close, confirm, aimed control, drafts and their migration, duplicate edit, Here capacity, header; 14 mutants (`--mutate=NAME`) | about 4 s | candidate-simulation (Node, stub DOM) |
| `guided-floor-decal-check.cjs` | G22.4/G22.5/G22.7, V-062: floor decals and route lines on the headless ring: no overlap, none under a door or wall, one colour word per route, side-aware and not mirrored by facility, pads toward the door, lane fit, chunk seams; 8 mutants (env `MUTANT`) | about 44 s | geometry/grid proof (headless ring) |
| `guided-sign-mount-check.cjs` | G22.6, V-061: on the headless ship every stacked or hanging sign and plate touches a registered, visible support (frames, posts behind boards, exit brackets, level-lift boards); 7 mutants (`--mutate=NAME`) | about 67 s | geometry/grid proof (headless ship) |
| `guided-wall-coplanar-check.cjs` | RC20-rc-1 / V-003: wall pieces of the headless ring have no coplanar side, top or bottom faces of different materials (sills, mullions, heads, lintels), and the hall end tile is plain; 5 mutants (`--mutate=NAME`) | about 51 s | geometry/grid proof (headless ring) |
| `guided-screens-check.cjs` | G22.2: every `36-screens.js` layout resolves to a registered live source with quality and time (footer `SRC`), every placed screen quad has a source, exactly one cabin screen near the C-09 spawn, at most 2 pattern-45 boxes in `30-ring.js`; `--with-ring-patch` applies the C-09 patch in memory; 4 mutants (`--mutate=NAME`) | about 1 s | candidate-simulation (Node, headless ship) |
| `guided-controls-truth-check.cjs` | G22.3: the real Controls view of every terminal lists only registered, placed controls, and every control id literal of `87*.js` and `95-ops-controls.js` is registered; 3 mutants (`--mutate=NAME`) | about 70 s | candidate-simulation (Node, stub DOM) |
| `guided-intro-check.cjs` | G22.1: the intro caption place, room and sector and the flight end equal the registry values at the spawn pose (cabin C-09, Haven A), and `70-ui.js` holds no place literal; 5 mutants (`--mutate=NAME`) | about 1 s | candidate-simulation (Node, headless ship) |
| `guided-nav-check.cjs` | G21.1-4/G21.8, C-011/C-024: record and control links, Back, breadcrumb, held-at resolver, unplaced-control filter, E-047 terminal save refusal (stub DOM and real simulation); `NAV_ONLY=dead` or `nav` runs one half; 11 mutants (`NAV_MUTANT`) | about 50 s | candidate-simulation (Node, stub DOM) |
| `guided-strong-check.cjs` | G21.6: bold only through `data-strong` over every rendered view (title, here, attention, next, match), attention words at most 3 and one bold cell per row, one title per panel, one Next per view, never key caps, buttons, ids, sentences; 10% text budget; 5 mutants (`STRONG_MUTANT`) | about 24 s | candidate-simulation (Node, stub DOM) |
| `guided-tab-distinct-check.cjs` | G21.7 / C-013: no two tabs of a terminal print the same content and no record sits in two list tabs, Records and Notices partition, unread mark and its persistence, Store records, Haven A tabs; 8 mutants (`TABS_MUTANT`) | about 25 s | candidate-simulation (Node, stub DOM) |
| `guided-work-card-check.cjs` | G21.5 Work card render: one Next line, Via refs, conditions in array order with their ids, failed rows keep their conditions, status word only bold, in-place patch keeps links; 8 mutants (`WCARD_MUTANT`) | about 13 s | candidate-simulation (Node, stub DOM) |
| `guided-text-census-check.cjs` | RC20-rc-3/4, 87t links: every text node of every view: id-shaped words break only at points (`<wbr>`), number and registry unit stay together (U+00A0), the thermal view keeps its links after a redraw; 5 mutants (`CENSUS_MUTANT`) | about 26 s | candidate-simulation (Node, stub DOM) |






| `guided-analysis-check.cjs` | C-029 AC3 / C-017 / C-018 (A25, A41): profiles as data, one read-only evaluator, limits, second target and profile without code change, forecast margin, plan identity; 6 mutants (`--mutate=`, list with `--mutate=__list__`) | about 2 s | candidate-simulation (Node) |
| `guided-destination-register-check.cjs` | C-004 AC2 / PK-1a: the F2 destination register as one data file (`lib/destinations.cjs`) compared with the runtime register (`H.ringKit.REGISTER`, `O.term`, ring signs, level stairs); external sources are never destinations; 13 mutants (`--mutate=`, list with `--mutate=__list__`) | about 3 s | candidate-simulation (Node) |
| `guided-evaluate-readonly-check.cjs` | evaluation is read-only: static scan of the functions reachable from each evaluate (94b, 94c, 94) plus a headless paired run with and without evaluate calls; 1 mutants (`--mutate=`, list with `--mutate=__list__`) | about 7 s | candidate-simulation (Node; static scan plus headless run) |
| `guided-evidence-check.cjs` | C-030 / C-020 / A41 / A42: bounded conclusions from readable evidence; labels are scenario data, never proof; a stronger label needs a modelled independent producer; 11 mutants (`--mutate=`, list with `--mutate=__list__`) | about 5 s | candidate-simulation (Node) |
| `guided-failure-honesty-check.cjs` | C-006 AC2 (A21, A23): a failed QA unit consumes its inputs and keeps its cause, a poor measurement is inconclusive, a blocked survey is blocked with the physical cause (reference model, error registry, engine group); 8 mutants (`--mutate=`, list with `--mutate=__list__`) | about 5 s | candidate-simulation (Node) |
| `guided-forecast-check.cjs` | C-029 AC3 / C-018 (A24, A39): a forecast is an independent immutable received dataset; late, mismatched and absent forecasts stay distinct; 4 mutants (`--mutate=`, list with `--mutate=__list__`) | about 2 s | candidate-simulation (Node) |
| `guided-forecast-reach-check.cjs` | science3: the forecast comparison panel is reachable by ordinary play (stored observation plus received forecast) without keep; compareManeuver covers eclipse and observation windows; 4 mutants (`--mutate=`, list with `--mutate=__list__`) | about 3 s | candidate-simulation (Node) |
| `guided-generality-check.cjs` | C-026 / A45: seven groups (registry census, ID-literal scan, forbidden constructs, rename invariance, fixtures by data, flag and label injection, seeded history) over the mechanisms and the campaign code; 19 mutants (`--mutate=`, list with `--mutate=__list__`) | about 3 s | static/source (Node; plus headless fixtures) |
| `guided-ident-check.cjs` | C-026/C-027: content identity (`O.ident`), record schema normaliser, reception receipts, audit census (`O.audit`); 8 mutants (`--mutate=`, list with `--mutate=__list__`) | about 2 s | candidate-simulation (Node) |
| `guided-interiors-check.cjs` | C-004 AC5 / C-023: every wing of `H.ring.wings` against the A30 values in `scripts/fixtures/guided-interiors-a30.json` (hall width, ribs, ceiling, arches, egress); `--audit` prints the table, exit 0; 13 mutants (`--mutate=`, list with `--mutate=__list__`) | about 44 s | geometry/grid proof (Node, headless ring) |
| `guided-interiors-walk-check.cjs` | C-004/C-023: every published archway planned and walked through and every wing hall traversed end to end by the real capsule (43 trips); 2 mutants (`--mutate=`, list with `--mutate=__list__`) | about 37 s | geometry/grid proof (Node) |
| `guided-no-gate-check.cjs` | C-004 AC3 / C-007 AC3 / PK-1c: no story flag, chapter gate or campaign state controls a route, door, control or authority; static scan of every product file plus access snapshots with the campaign state emptied and filled; 6 mutants (`--mutate=`, list with `--mutate=__list__`) | about 14 s | candidate-simulation (Node; static scan) |
| `guided-outcome-display-check.cjs` | C-020 display: the outcome display is data from `O.evidence.outcomeModel` only; flags, titles and saves do not change it (UI wiring source-checked); 4 mutants (`--mutate=`, list with `--mutate=__list__`) | about 6 s | candidate-simulation (Node, stub DOM) |
| `guided-outcome-honesty-check.cjs` | C-006 AC4 (A27, A42): the campaign outcome is a predicate over readable evidence only; flags, titles and duplicate copies never count; lost evidence and save/restore honoured; 9 mutants (`--mutate=`, list with `--mutate=__list__`) | about 4 s | candidate-simulation (Node) |
| `guided-plan-check.cjs` | C-029 AC1/AC2 (A40): the general plan resolver (`P.plan`, `O.plans`) over the real parser, dependency model and engine limits, frozen revision identities and lineage stamps; 6 mutants (`--mutate=`, list with `--mutate=__list__`) | about 15 s | candidate-simulation (Node) |
| `guided-projects-check.cjs` | C-016 (A21/A22): Garden controls act through the plant, a QA-failed CL-2 yields no stock, a copy request is not a copy, a lost store leaves only surviving copies, nothing waits on a beat; 3 mutants (`--mutate=`, list with `--mutate=__list__`) | about 165 s | candidate-simulation (Node) |
| `guided-provenance-check.cjs` | C-027 / A39: sources, immutable datasets, provenance fixed at production, frozen producer environment, receipts and holders as separate facts; 6 mutants (`--mutate=`, list with `--mutate=__list__`) | about 3 s | candidate-simulation (Node) |
| `guided-reception-check.cjs` | C-015 AC1/2/4 (A20): reception phases in order, interrupted contact is partial with resume, missed pass gives the next real contact, unread and arrival order, no modal; 4 mutants (`--mutate=`, list with `--mutate=__list__`) | about 2 s | candidate-simulation (Node) |
| `guided-reception-honesty-check.cjs` | C-006 AC1 (A20): a missed contact is followed by the real next forecast, an interrupted transfer is partial and resumes at its block edge, limits give their own error code; 8 mutants (`--mutate=`, list with `--mutate=__list__`) | about 12 s | candidate-simulation (Node) |
| `guided-record-provenance-view-check.cjs` | C-005: record fact rows (Source, Produced, Received at, Copy held, Consult at, Claims, Reception) come from provenance data, never from content text; 3 mutants (`--mutate=`, list with `--mutate=__list__`) | about 2 s | candidate-simulation (Node) |
| `guided-records-audit-check.cjs` | every record registered at game start has a classified row in `guided-records-audit.json`, no removed id is registered, no campaign-step text without a historical or pending row; 4 mutants (`--mutate=`, list with `--mutate=__list__`) | about 12 s | candidate-simulation (Node) |
| `guided-refuge-check.cjs` | C-019 (A26/A27): an unknown or stale dose reading is never safe, the refuge seals automatically and by button, release needs a good sample below 100 uSv/h, entry feasible up to closure; 4 mutants (`--mutate=`, list with `--mutate=__list__`) | about 95 s | candidate-simulation (Node) |
| `guided-route-evidence-check.cjs` | C-004 PK-1b: per-connection route evidence (anchors, door ids, edges, normal-speed time, slowest wait, no teleport); `--file` checks a `guided-routes-check.cjs --out` record; 9 mutants (`--mutate=`, list with `--mutate=__list__`) | about 1 s | geometry/grid proof (Node; data rules) |
| `guided-save-no-dispatch-check.cjs` | Save installs a program revision and never starts work: static call-site scan of the Ops UI plus a headless Save-then-tick proof per program kind; 2 mutants (`--mutate=`, list with `--mutate=__list__`) | about 11 s | candidate-simulation (Node; static scan plus headless run) |
| `guided-schedule-display-check.cjs` | C-018 AC3/AC5 (A24, A40): the installed trigger of a saved schedule is shown from the resolved plan, unknown stays unknown, the HOLD FULL SET margin is strict (more than 2 s); 5 mutants (`--mutate=`, list with `--mutate=__list__`) | about 2 s | candidate-simulation (Node) |
| `guided-science-ui-check.cjs` | C-017/C-018: forecast comparison rows from the real evaluator, real durations, read-only compareManeuver (state hash), margins for later transfers, exposure/calibration completion, UI wiring (source only); 6 mutants (`--mutate=`, list with `--mutate=__list__`) | about 3 s | candidate-simulation (Node) |
| `guided-survey-check.cjs` | C-017 AC2/AC3 (A23): survey text states only what the crawler sensors establish; completing spindle_survey adds only a SURVEY record, no seal wording, no campaign flag; 4 mutants (`--mutate=`, list with `--mutate=__list__`) | about 32 s | candidate-simulation (Node) |
| `guided-traffic-check.cjs` | C-028 / C-015 AC3,5 (A38): one metadata-driven traffic policy: order, chunk budget, offer lifecycle, receiver behaviour; 13 mutants (`--mutate=`, list with `--mutate=__list__`) | about 46 s | candidate-simulation (Node) |
| `guided-truth-surface-check.cjs` | C-006 AC3 / C-007 AC4 / PK-3b: every view file that reads a sample quality is in the truth-surface registry (`guided-truth-surfaces.json`), each guard exists, pending rows name an owner; 4 mutants (`--mutate=`, list with `--mutate=__list__`) | about 1 s | static/source |
| `guided-walk-script-lint-check.cjs` | static lint of the walk path: no teleport, door forcing, state write or time jump in the walk files; the route walk driver records its clock and marker (no walk is run); 7 mutants (`--mutate=`, list with `--mutate=__list__`) | about 1 s | static/source |

### Tools (no verdict of their own, or the runner)

| script | what it does | typical cost | evidence class |
|---|---|---|---|
| `guided-all-checks.cjs` | tool: aggregate runner over every Node `guided-*` check, see "How to run" and "Reading mutant output"; opt-in entries (`routes-extra`, `regress-2seeds`) need `--all`; `--fast` runs exactly the entries marked `fast: true` (explicit set, summed cost within `FAST_BUDGET_S` of the runner, `--list` prints both); a check missing from its manifest fails the run | unmeasured (sum of the manifest entries; `--list` prints the totals) | tool |
| `guided-route-walk.cjs` | tool: browser driver that walks the route scripts (Review runs it, not the runner; linted by `guided-walk-script-lint-check.cjs`) | unmeasured | tool (browser support) |
| `guided-waypoints-gen.cjs` | tool: generates `lib/destinations-waypoints.json` from the real ring geometry | unmeasured | tool |
| `guided-simulation.cjs` | CLI: JSON-lines worker commands (tool, no verdict) | unmeasured | tool |
| `guided-static-server.cjs` | tool: static file server for browser probes | unmeasured | tool (browser support) |
| `guided-run.cjs` | tool: runs fast probes (`--changed`, `--all`, `--accept`) | unmeasured | tool (probe runner) |

### Browser probes (Chrome; not run in Implement, not in the runner)

| script | what it proves | typical cost | evidence class |
|---|---|---|---|
| `guided-blind-driver.fast.cjs` | tool: command-only player driver, one screenshot per act | unmeasured | browser-only probe |
| `guided-blind-driver-probe.cjs` | walk and wait move the player and advance time after Begin | unmeasured | browser-only probe |
| `guided-h0-start-probe.fast.cjs` | five cold-start scenarios: title, Begin, reload | unmeasured | browser-only probe |
| `guided-h0-newattempt-probe.fast.cjs` | first controllable frame after Begin (first, restart, reload, ended) | unmeasured | browser-only probe |
| `guided-h1-geometry-walk.fast.cjs` | hung blades do not block, posts collide, no drop/respawn | unmeasured | browser-only probe |
| `guided-h1-route-probe.fast.cjs` | H1 route plan (normal, ack, medical, resume) with shots | unmeasured | browser-only probe |
| `guided-ops-console-open-probe.fast.cjs` | Operations console opening view visible at 960x540 | unmeasured | browser-only probe |
| `guided-shift-timeline.fast.cjs` | E-004 timeline shift: world-t values, calendar, orbit phases | unmeasured | browser-only probe |
| `guided-sign-arrow-check.fast.cjs` | route arrow glyph matches camera right vector | unmeasured | browser-only probe |
| `guided-typography-probe.fast.cjs` | G20 computed typography (A63), G21.6 bold category (only `[data-strong]` is bold, attention/next/match at most 10% of the visible text; `--mutate=bold`; not run in Implement): token families, sizes, weights, colours, overflow and column offsets of the terminals, their tabs and the Ops tablet (3 tabs) at 960x540 and 1280x720; `--mutate` family, color, weight, size, tablet-family or tablet-size | unmeasured | browser-only probe |
| `guided-watch-eviction-probe.fast.cjs` | position-keyed watches do not evict gate views | unmeasured | browser-only probe |

`*.fast.cjs` files and all browser probes are not run during Implement. `guided-run.cjs` and `guided-static-server.cjs` only serve those probes.

### `guided-routes-check.cjs` modes

Usage: `node scripts/guided-routes-check.cjs [mode | leg-name ...]`. There is no `--help`: the `MODES` table near the end of the file and the Usage comment at its top list the words. Costs follow the cost column rules above.

| mode | what it proves | typical cost | evidence class |
|---|---|---|---|
| (none) | all default legs: C-09 cabin to Operations (J01 no ACK, J02 after ACK, J03 after a wrong turn to Fabrication and back, J02 and J03 also have mutants, run only with the words `mutant:ack-isolation` and `mutant:wrong-turn-seal` (the run must then fail; own runner entries `routes-mutant-*`), Thermal, Switchgear, both Fabrication approaches, Spares Vault and the back legs Fabrication to Operations and Switchgear; a leg-name filter matching no leg fails | about 183 s | geometry/grid proof (plus Node simulation) |
| `<leg-name>` | only legs whose name contains the text | unmeasured | same |
| `extra` | the 8 extra legs (opt-in in the runner): Thermal to Power Conditioning, Fabrication to Hull Access, Ops to Science offices, Science offices to Observatory, Ops to Grow Hall A, Water Recovery, Haven D, Haven A | about 125 s | same |
| `homecore` | Home Core exits to Ring Deck: stairs, lift (real level-lift wait and ride, A57), lift `trip` mid-ride; scenario words `stairs lift trip mutant:instant-car mutant:landing-door mutant:noclose` (no word = stairs, lift, trip); the two `mutant:` words must fail | about 14 s | same |
| `speed` | sprint (14 m/s) gate crossing passes on both halves in both directions (64 crossings); the open margin is compared unrounded to the 1.5 m floor and `GUIDED_MARGIN_FLOOR` below 1.5 fails the run | about 40 s | same |
| `speed22` | 22 m/s (sprint 14 on a powered belt 8 through the real floor drive) gate crossing, asserted: 32 crossings, zero collisions, margin floor; `mutant:reach-literal` and `mutant:no-belt-drive` must fail | about 28 s | same |
| `speed22 interlock` | A49 at 22 m/s (RC16-g8-2): healthy control passes, and no power, membrane, jam and pressure each stop the belt rider at the leaf face (16 crossings per variant: 30/60 fps x lag 0/100 ms x 2 lanes x 2 tick phases) with a door-blocked cue and a named cause; the real upstream belt units read blocked; real plant state (breaker open and membrane through dispatch; jam and the held pressure difference are FIXTURE patches); `variant:<healthy\|power\|membrane\|jam\|pressure>` selects one; 9 mutants `mutant:il-no-power`, `il-jam`, `il-membrane`, `il-pressure`, `il-leak-cause`, `il-belt-leak-no-halt`, `il-follows-request`, `il-no-cue`, `il-belt-no-halt` (each with its variant word) must exit 1 | about 45 s (mutant about 12 s) | same |
| `release` | C-032 emergency release on the gate faces: enclosed cell, refusals, save/restore, plate legibility; `release semantics` runs the E-026 part alone (charge paid by leaf movement, press without movement free, re-arm during a hold, hold not abortable); add `mutants` for source-copy mutants (press-cost, abort, travel-free, hold-at-boot in the semantics part; plain `release mutants` adds handler, powered, panel-guard), each of which must be caught (the whole run exits 0; 97 checks pass, Simulation verified) | about 66 s (97 checks); routes-release-semantics about 4 s; routes-release-semantics-mutants about 17 s; routes-release-guards-mutants about 30 s | candidate-simulation (Node) |
| `negative` | unsafe gate (closed, pressure) still stops the capsule, shows cause | about 35 s | same |
| `power` | gate breaker open: leaf stays shut, names missing power; remedy reopens (F3) | about 12 s | same |
| `register` | readable address register matches expected places and labels | about 1 s | same |
| `persist` | save then restore keeps closed/default gate states (H2) | about 2 s | candidate-simulation (Node, worker adapter) |

Logs of the routes check go to `$ROUTES_LOG_DIR` (default the system temp directory) as `guided-routes-check[.<mode>].log`, never into `scripts/`; `scripts/*.log` and `scripts/*.out` are git-ignored.

### Docs ratchets (`guided-docs-check.cjs`)

- Manual `rev`: `scripts/guided-docs-revs.json` pins rev and a content fingerprint per authored page. Changed text needs a higher `rev`; a lowered rev or an unpinned page fails. A metadata fingerprint (`mp`: kind, terminal(s), canonical, code, store, covers) is pinned too. After a legitimate change (rev bumped) refresh with `node scripts/guided-docs-check.cjs --update-revs`; it refuses (exit 1, ledger not written) when text or metadata changed without a higher rev, against the file and against `git show HEAD:scripts/guided-docs-revs.json`. `--ledger=PATH` runs against a scratch ledger. The policy: any fact change bumps the rev.
- Error catalogue: the distinct held codes must equal all registered codes (no pin to update when a code is added). `PINNED_HELD` holds per-terminal minimum counts; raise a number on purpose when a code is added to a terminal, never lower it.
- RD-12 (member errors): a hand-written errors list of a Technical reference holds every error of every member of the catalogues it references, and an interface page names every error of its members (E-ROB-0215 and E-WTR-0503 were missing). 4 self-mutants (dropped code, phantom member error, interface page without errors). A new member error needs it in the manual list and a `rev` bump.
- IF- pages: `IF_PINNED` lists the registered legacy ids (65 now, the Q37 kept pages, not folded ones; E-035); the cap is `<= 65` and the list only shrinks (H5 folding). Any other IF- page, generated or authored, fails; folding one never fails the check.
- Space-aligned column text: `ALIGNED_LEGACY` pins 4 legacy sections; any other non-mono section with indented aligned columns fails (use a table block).
- Fixtures that cannot be removed (`docs.add`, `catalog.define`) run in a throw-away simulation; the check asserts the live registry is unchanged at the end.
- RD-B (E-047): no authored page tells the player to edit or Save a binding at a programming terminal; `D.bindingTerminalClaims` scans a sentence, a list item or a whole table row (edit verb, binding, programming terminal, no Ops tablet) and is also a `D.audit` issue; 3 mutants (`DOCPHRASE_MUTANT`).
- RD-T (rev 2): OPS-TABLET is registered at the Ops documentation terminal, its references resolve, it states the local aimed rules, and its generated per-subsystem controls table equals the registry. RD-U: TERMINAL-USE names the navigation words and the tablet refusal, and each key and label exists in `87-ops-ui.js`.
- RD-10: every `scripts/guided-*.cjs` file has one README check row and no row names a missing file.
- README timings: the cost column rules above; every non-mutant manifest entry (args and opt-in ones included) needs its timing, equal to the manifest cost, and an unparsable cell fails. Update both together.

None of these is a browser route walk or a fresh-player result.

Candidate identity covers the HTML, its external app scripts, and worker dependencies, including the worker bootstrap/runtime/manifest. A change in a simulation file changes the evidence identity and invalidates fixtures. Existing browser probes remain available, but no browser or Playwright execution is part of this continuation's verification.
