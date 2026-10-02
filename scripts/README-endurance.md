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

## Checks and evidence

```sh
node scripts/guided-exploration-check.cjs
node scripts/guided-simulation-check.cjs
node scripts/guided-change-selection-check.cjs
```

### All `scripts/guided-*.cjs`

Classes: static/source = reads source, no simulation. candidate-simulation (Node) = real worker files in Node VM, no browser. geometry/grid proof = headless ring/ship geometry, Node. browser-only probe = needs Chrome; not runnable in Implement. Cost: `about N s` = one measured wall-clock run (Thread 014, WSL2, machine shared with other agents, so an upper-ish estimate; the only measured value per script, no repeats); `unmeasured` = no timing was taken. Cost never comes from file comments. Costs are load-sensitive: with 4 agent trees running at once the runner measured `guided-lane-arrows-check.cjs` at 50 s, against 7 s on a quiet machine, so read each value as a rough scale, not a bound.

| script | what it proves | typical cost | evidence class |
|---|---|---|---|
| `guided-exploration-check.cjs` | opening/timeline constants and required source strings | about 0.3 s | static/source |
| `guided-change-selection-check.cjs` | change-selection and source graph pick the right parts; every product file names an owning probe group; no second script list; 3 mutants (`--mutate=drop\|empty\|badgroup`) | about 0.5 s | static/source |
| `guided-typography-check.cjs` | G20 ratchet: every CSS literal and inline style of `87*.js`/`95-ops-controls.js` allows only 2 families, sizes 16/13 px, weights 400/700, ink/muted/paper/line plus accent (caution strip exempt); `--self-test` and `--mutate=` mutants; browser twin `guided-typography-probe.fast.cjs` (not in the runner) | about 1 s | static/source |
| `guided-terminal-views-check.cjs` | G20 views through a stub DOM (`lib/render-smoke.cjs`): Work chain order, Controls scope and hints, Readings hierarchy against `OPS.deps` edges at all 12 programming terminals, 8 source mutants (`TV_MUTANT`) | about 8 s | candidate-simulation (stub DOM) |
| `guided-programs-grid-check.cjs` | G20 Programs tab through a stub DOM: panel order Pick, Starts from, Source, Actions, Save result, Latest run on every programming terminal; no chain boxes, arrows, pills or wide tables; 3 mutants (`PGGRID_MUTANT`) | about 19 s | candidate-simulation (stub DOM) |
| `guided-docs-grid-check.cjs` | G20 grid rules for DOC, Ops console tabs, Stores, Info, panels, thermal mounts; error catalogue collapsed; 3 mutants (`DOCGRID_MUTANT`) | about 3 s | candidate-simulation (stub DOM) |
| `guided-deps-check.cjs` | `OPS.deps` registry: layout properties (random DAGs, cycles, diamonds), real edges and declarations per subsystem, 6 mutants (`DEPS_MUTANT`) | about 1 s | candidate-simulation (Node) |
| `guided-simulation-check.cjs` | Node adapter: init, save/restore, timeouts, identity hash change | about 1 s | candidate-simulation (Node) |
| `guided-opening-check.cjs` | H0/H1 opening: startup, ACK vs fault, record removal, save tolerance | about 3 s | candidate-simulation (Node) |
| `guided-opening-baseline-check.cjs` | C-001 AC3: same-seed opening state equals the committed reference of git 98bc6f1 at t=2, 1 h and 12 h (`guided-opening-baseline.json.gz`) | about 91 s | candidate-simulation (Node) |
| `guided-first-cycle-stagger-check.cjs` | C-001 AC3 fast guard (F-1): sample times of the tree equal the 98bc6f1 reference at t=2; the belt sense reading its downstream gate moves none; a late-installed controller (any id) moves none, an early ordinary one does; 3 mutants | about 15 s | candidate-simulation (Node) |
| `guided-opening-legs-check.cjs` | J01-J03 simulation side (no ACK, ACK at Home Core, resume after a wrong turn) and the `?pos=`/`?place=` pre-roll; 4 mutants (`--mutate=`) | about 14 s | candidate-simulation (Node) |
| `guided-first-frame-check.cjs` | C-012: a pressed control never reads Ready before the worker answers `events.get`; `--mutate=ready-on-pending` | about 2 s | candidate-simulation (Node) |
| `guided-origins-check.cjs` | A32/C-024 AC3: every registry origin of thermal loops, controllers, links, boundaries, robots, work and controls gets the same shared views, associations and healthy/unreachable/stale honesty; data-only fixtures; no ID literal in the view code; 9 mutants (`--mutate=`) | about 10 s | candidate-simulation (Node) |
| `guided-matrix-check.cjs` | C-008 AC1/A68: `guided-matrix.json` maps A01-A64 and J01-J28 to runner check ids and lists the cases with no automated check; fails on an unknown check id, missing id or silent gap; `--gaps`, 5 mutants (`--mutate=`) | about 1 s | static/source |
| `guided-control-feedback-check.cjs` | G4 per-control feedback status | about 3 s | candidate-simulation (Node) |
| `guided-tablet-check.cjs` | C-034 handheld Ops tablet: registry listing, plate-equivalent operation, shared local reach, remote guards (flag, link, authority, path, power, never guarded/key/host-less/damaged), honest state, UI smoke on a stub DOM; `--mutate=all` runs 24 mutants that must all fail | about 4 s (mutants about 13 s) | candidate-simulation (Node) |
| `guided-docs-check.cjs` | G5-G7 docs: references, search, error catalogue (distinct held codes equal all registered codes, per-terminal pins), DOC typography, `D.audit` structure (one Technical reference, no prose in generated lists, 3 mutants), the pinned IF- ids (at most 65, only shrinks; any other IF- page fails), LIFT-OPS §7 as a real table (RD-6), PWR-DIST/LIFT-OPS supply facts against the lift machine table (each with a mutant on the real text), manual `rev` ratchet against `guided-docs-revs.json` and the committed ledger (`--update-revs` refuses a re-pin without a rev rise), README timings equal to the runner manifest | about 0.5 s | candidate-simulation (Node, fake DOM) |
| `guided-level-lift-views-check.cjs` | C-033 generality: each `C.LEVEL_LIFTS` lift in registry, docs, controls, fault and work data like a spoke lift, with 3 mutants | about 1 s | candidate-simulation (Node) |
| `guided-lane-arrows-check.cjs` | A58 middle-lane chevrons: shader chevrons and painted stencils point the same way in each lane half; the drawn arrow glyph bitmap has its tip up and each half carries its own spoke label; G15.10: `LANE_HALVES` is `C.LANE.halves`, lamp dashes at 3.20-3.35 m, the generated shader belt-unit lookup equals every `C.BELTS` row, the belt phase travels with the belt direction and unpowered units stay plain; 13 mutants must be caught (old chevron, reversed arc, widened half, flipped plate face, flipped glyph bitmap, switched arrow character, swapped labels, phase sign, on flag, part bound, lamp dashes, half split) | about 150 s | candidate-simulation (Node, headless ring) |
| `guided-route-lines-check.cjs` | G15.10 / C-031 AC8 / A54 / A66: route lines in two slots per (segment, side) at 3.38-3.86 m on the facility side, never over a belt, colour = function, hall line inside every facility, decals outboard (y from 3.95 m) and free of obstacles, crossings and each other, capsule reach at the gate planes; 4 mutants must be caught | about 90 s | geometry (Node, headless ring) |
| `guided-hall-sync-check.cjs` | hall tables of `30-ring.js`, `83-ops-plant.js` and `92-ops-damage.js` agree, plus ray probe on the ECLSS-A hall glazing | about 33 s | candidate-simulation (Node, headless ring) |
| `guided-label-overlap-check.cjs` | floating role plates and door plates do not overlap in world space over every station | about 32 s | source/geometry (Node) |
| `guided-level-lift-check.cjs` | C-033 the five level lifts as real lifts (wait, ride, door interlock, trip mid-ride) with mutants that must fail | about 61 s | candidate-simulation (Node) |
| `guided-level-lift-walk-check.cjs` | C-033 walk proof on the level lift cars, shaft and landing doors (six `--mutate=` mutants hole, opendoor, norestore, nocall, nolabels, oldground must fail; each runs only its target assertion groups, `--full` runs all; exit 3 = time budget or no kill) | about 39 s | geometry/grid proof |
| `guided-belt-physics-check.cjs` | A48/A49 player side of the powered belts (C-031): eased floor drive (standing 8, walk 10.4, run 15, sprint 22 m/s ground-frame, own speed unchanged), both halves, stale or stopped mirror, braking ramp, belt end, 30/60/144 fps, jump, teleport, save round trip, no carry through a step, closed leaf at 22 m/s with `door-blocked`, leaf-following collider, velocity-aware reach, hysteresis; halt before a refusing gate, healthy closed gate keeps running; 16 `--mutate=<name>` runs must fail | about 12 s | geometry/grid proof |
| `guided-breaker-links-check.cjs` | E-025 every registered breaker (`power.cb.*`, including those registered late) has a control link from `ctl.power` and answers open and close; a mutant that removes the late-registration link must fail (`--no-mutants` skips it) | about 340 s | candidate-simulation (Node) |
| `guided-wall-label-check.cjs` | G18/H15/A59 every wall-attached label against built prop geometry and other labels: overlaps, hidden labels, label clashes, `wallClear:false` stations and consoles; near eyes (0.8, 1.2 m) count only for station and console plates (E-032, count reported), self tests: overlap box, hidden-channel slab, near-eye rule. Flags: `--all` (also station and console plates, mount `post`; the runner always passes it), `--ring-only`, `--no-hidden`, `--json`, `--explain=TEXT`, `--mutant=resolver-off|hidden-blind|near-all|wallclear-false|console-fallback|no-door-gap` (each must fail; own runner entries) | about 85 s | source/geometry (Node, headless ring) |
| `guided-supply-cause-check.cjs` | F-OPS-4/RC-2 unpowered gate leaf: computed CAUSE (open breaker, dead bus, load shed) and CB AT on the boundary view and the gate panel | about 3 s | candidate-simulation (Node) |
| `guided-regress-check.cjs` | cross-module regression: t=-299 to t=2 (E5 cautions), +1 h, +12 h, save, restore, +60 s, no boot errors; default seed 731 only (`--seeds 731,4242` or `REGRESS_SEEDS`) | about 60 s | candidate-simulation (Node) |
| `guided-programming-ui-check.cjs` | programming terminal model (G2, H4b, A09, A10, A34, A35) | about 10 s | candidate-simulation (Node) + source |
| `guided-lang-scale-check.cjs` | programming language scale: language and bus limits; mutants (`LANGSCALE_MUTANT=lang\|bus\|1`, each must fail; own runner entries) | about 1 s | candidate-simulation (Node) |
| `guided-stores-check.cjs` | H4a stores: search, item view, read-only selection | about 4 s | candidate-simulation (Node) |
| `guided-thermal-check.cjs` | thermal loop/link views (G1/G8/G9), hull supply (H3) | about 12 s | candidate-simulation (Node) |
| `guided-work-check.cjs` | category-neutral work model `O.work` | about 11 s | candidate-simulation (Node) |
| `guided-worker-views-check.cjs` | diagnostics log readable via worker bridge, watch <= 2 Hz; machine channels (lifts, belts) rebuilt from the 4 Hz snapshot deltas equal the worker rows, <= 4 pushes per world second; watch table LRU with evicted-key report (F-ops-2) | about 16 s | candidate-simulation (Node) |
| `guided-belt-units-check.cjs` | A46/A53 powered belts: 36 derived units (18 per direction) from lane, gate and spoke data, compared with the real ring pits, stairs and deck ground provider; abutment at gate planes, exit margins, direction per half equals the painted halves; 5 mutants (hand-placed length, no clearance, zero margin, reversed half, row without data) | about 67 s | geometry/grid proof |
| `guided-belt-sim-check.cjs` | A50-A52 belt equipment on the real worker files: registry and control set of every unit, hardwired native E-stop and RESET, shed priority and kW, AUTO start on presence and idle stop, stop-distance bounds (E-stop, supply loss, host loss), jam and C&W TRIP, persistence, Save installs only; `--mutants-only` 7 mutants (about 37 s), `--stations` placed stations (about 121 s) | about 5 s | candidate-simulation (Node) |
| `guided-belts-join-check.cjs` | C-031 belts join: a worker unit started by presence, its 4 Hz snapshot replayed through the real host mirror (96-ops-sim-host, fake Worker), then the lane skin step (30-ring, uniforms) and the player floor drive (62-belt-drive, real capsule) must agree with it for all 36 units: nominal 8 m/s, stopped, E-stop, RESET, unpowered, jammed, blocked gate; shader unit/phase lookup equals `C.BELTS`; snapshot bound 4 Hz with no new push type; `--mutants-only` 5 mutants (about 30 s) | about 10 s | candidate-simulation (Node) |
| `guided-arch-walk-check.cjs` | grid walk over ring floor areas, door/egress wings, routes | about 30 s | geometry/grid proof |
| `guided-service-groups-check.cjs` | F4 service-group placement: rays and grid on real obstacles | about 35 s | geometry/grid proof |
| `guided-routes-check.cjs` | H2 route legs walked by the real capsule (modes below) | see mode table | geometry/grid proof + candidate-simulation |
| `guided-all-checks.cjs` | tool: aggregate runner over every Node `guided-*` check: name, expected cost, measured wall time, exit status; opt-in entries (speed22, extra routes, second regress seed) need `--all`; a mutant entry (`expect: 'fail'`) passes only on exit status 1 (a crash, signal, spawn error or timeout is FAIL); every run has a timeout (4 x cost, at least 60 s, `GUIDED_ALL_TIMEOUT_SCALE`); `--lock DIR` takes over a lock older than 15 min; `--fast` runs exactly the entries marked `fast: true` in the manifest (explicit set, summed cost under 150 s); unknown flags exit 2; a check missing from its manifest fails the run (`--list`, `--only`, `--stop`, `--json`) | unmeasured (sum of the manifest entries; `--list` prints the totals) | tool, candidate-simulation (Node) |
| `guided-simulation.cjs` | CLI: JSON-lines worker commands (tool, no verdict) | unmeasured | candidate-simulation (Node), tool |
| `guided-static-server.cjs` | tool: static file server for browser probes | unmeasured | tool, browser support |
| `guided-run.cjs` | tool: runs fast probes (`--changed`, `--all`, `--accept`) | unmeasured | browser-only probe runner |
| `guided-blind-driver.fast.cjs` | tool: command-only player driver, one screenshot per act | unmeasured | browser-only probe |
| `guided-blind-driver-probe.cjs` | walk and wait move the player and advance time after Begin | unmeasured | browser-only probe |
| `guided-h0-start-probe.fast.cjs` | five cold-start scenarios: title, Begin, reload | unmeasured | browser-only probe |
| `guided-h0-newattempt-probe.fast.cjs` | first controllable frame after Begin (first, restart, reload, ended) | unmeasured | browser-only probe |
| `guided-h1-geometry-walk.fast.cjs` | hung blades do not block, posts collide, no drop/respawn | unmeasured | browser-only probe |
| `guided-h1-route-probe.fast.cjs` | H1 route plan (normal, ack, medical, resume) with shots | unmeasured | browser-only probe |
| `guided-ops-console-open-probe.fast.cjs` | Operations console opening view visible at 960x540 | unmeasured | browser-only probe |
| `guided-shift-timeline.fast.cjs` | E-004 timeline shift: world-t values, calendar, orbit phases | unmeasured | browser-only probe |
| `guided-sign-arrow-check.fast.cjs` | route arrow glyph matches camera right vector | unmeasured | browser-only probe |
| `guided-typography-probe.fast.cjs` | G20 computed typography (A63): token families, sizes, weights, colours, overflow and column offsets of the terminals and tabs at 960x540 and 1280x720; `--mutate` family, color, weight or size | unmeasured | browser-only probe |
| `guided-watch-eviction-probe.fast.cjs` | position-keyed watches do not evict gate views | unmeasured | browser-only probe |

`*.fast.cjs` files and all browser probes are not run during Implement. `guided-run.cjs` and `guided-static-server.cjs` only serve those probes.

### `guided-routes-check.cjs` modes

Usage: `node scripts/guided-routes-check.cjs [mode | leg-name ...]`. Modes as of now; there is no `--help`, so read the `want.includes` chain at the end of the file for later additions. Costs are single measured runs where given, `unmeasured` otherwise.

| mode | what it proves | typical cost | evidence class |
|---|---|---|---|
| (none) | all default legs: C-09 cabin to Operations (J01 no ACK, J02 after ACK, J03 after a wrong turn to Fabrication and back, `mutant:ack-isolation` and `mutant:wrong-turn-seal` must fail), Thermal, Switchgear, both Fabrication approaches, Spares Vault and the back legs Fabrication to Operations and Switchgear; a leg-name filter matching no leg fails | about 183 s | geometry/grid proof + simulation (Node) |
| `<leg-name>` | only legs whose name contains the text | unmeasured | same |
| `extra` | the extra legs (Hull Access, Science, Grow Hall, Water, Haven) | about 125 s | same |
| `homecore` | Home Core exits to Ring Deck: stairs, lift (real level-lift wait and ride, A57), lift `trip` mid-ride; scenario words `stairs lift trip mutant:instant-car mutant:landing-door` (no word = stairs, lift, trip); the two `mutant:` words must fail | about 16 s | same |
| `speed` | sprint (14 m/s) gate crossing passes on both halves in both directions (64 crossings); the open margin is compared unrounded to the 1.5 m floor and `GUIDED_MARGIN_FLOOR` below 1.5 fails the run | about 40 s | same |
| `speed22` | 22 m/s (sprint 14 on a powered belt 8 through the real floor drive) gate crossing, asserted: 32 crossings, zero collisions, margin floor; `mutant:reach-literal` and `mutant:no-belt-drive` must fail | about 28 s | same |
| `release` | C-032 emergency release on the gate faces: enclosed cell, refusals, save/restore, plate legibility; `release semantics` runs the E-026 part alone (charge paid by leaf movement, press without movement free, re-arm during a hold, hold not abortable); add `mutants` for source-copy mutants (handler, powered, press-cost, abort, travel-free, hold-at-boot), which must fail | about 33 s (89 checks); `release semantics mutants` about 12 s | candidate-simulation (Node) |
| `negative` | unsafe gate (closed, pressure) still stops the capsule, shows cause | about 29 s | same |
| `power` | gate breaker open: leaf stays shut, names missing power; remedy reopens (F3) | about 10 s | same |
| `register` | readable address register matches expected places and labels | about 2 s | same |
| `persist` | save then restore keeps closed/default gate states (H2) | about 2 s | simulation (Node, worker adapter) |

Logs of the routes check go to `$ROUTES_LOG_DIR` (default the system temp directory) as `guided-routes-check[.<mode>].log`, never into `scripts/`; `scripts/*.log` and `scripts/*.out` are git-ignored.

### Docs ratchets (`guided-docs-check.cjs`)

- Manual `rev`: `scripts/guided-docs-revs.json` pins rev and a content fingerprint per authored page. Changed text needs a higher `rev`; a lowered rev or an unpinned page fails. A metadata fingerprint (`mp`: kind, terminal(s), canonical, code, store, covers) is pinned too. After a legitimate change (rev bumped) refresh with `node scripts/guided-docs-check.cjs --update-revs`; it refuses (exit 1, ledger not written) when text or metadata changed without a higher rev, against the file and against `git show HEAD:scripts/guided-docs-revs.json`. `--ledger=PATH` runs against a scratch ledger. The policy: any fact change bumps the rev.
- Error catalogue: the distinct held codes must equal all registered codes (no pin to update when a code is added). `PINNED_HELD` holds per-terminal minimum counts; raise a number on purpose when a code is added to a terminal, never lower it.
- IF- pages: `IF_PINNED` lists the registered legacy ids (65 now, the Q37 kept pages, not folded ones; E-035); the cap is `<= 65` and the list only shrinks (H5 folding). Any other IF- page, generated or authored, fails; folding one never fails the check.
- Space-aligned column text: `ALIGNED_LEGACY` pins 4 legacy sections; any other non-mono section with indented aligned columns fails (use a table block).
- Fixtures that cannot be removed (`docs.add`, `catalog.define`) run in a throw-away simulation; the check asserts the live registry is unchanged at the end.
- README timings: each row's `about N s` equals the cost in the `guided-all-checks.cjs` manifest; update both together.

None of these is a browser route walk or a fresh-player result.

Candidate identity covers the HTML, its external app scripts, and worker dependencies, including the worker bootstrap/runtime/manifest. A change in a simulation file changes the evidence identity and invalidates fixtures. Existing browser probes remain available, but no browser or Playwright execution is part of this continuation's verification.
