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
| `guided-change-selection-check.cjs` | change-selection and source graph pick the right parts | about 0.2 s | static/source |
| `guided-typography-check.cjs` | terminal CSS rules (parsed from `87-ops-ui.js`) | under 0.1 s | static/source |
| `guided-simulation-check.cjs` | Node adapter: init, save/restore, timeouts, identity hash change | about 1 s | candidate-simulation (Node) |
| `guided-opening-check.cjs` | H0/H1 opening: startup, ACK vs fault, record removal, save tolerance | about 3 s | candidate-simulation (Node) |
| `guided-control-feedback-check.cjs` | G4 per-control feedback status | about 3 s | candidate-simulation (Node) |
| `guided-docs-check.cjs` | G5-G7 docs: references, search, error catalogue (distinct held codes equal all registered codes, per-terminal pins), DOC typography, `D.audit` structure (one Technical reference, no prose in generated lists, 3 mutants), the 65 pinned IF- ids (any other IF- page fails), PWR-DIST/LIFT-OPS supply facts against the lift machine table, manual `rev` ratchet against `guided-docs-revs.json` (refresh with `--update-revs`) | about 0.5 s | candidate-simulation (Node, fake DOM) |
| `guided-level-lift-views-check.cjs` | C-033 generality: each `C.LEVEL_LIFTS` lift in registry, docs, controls, fault and work data like a spoke lift, with 3 mutants | about 1 s | candidate-simulation (Node) |
| `guided-lane-arrows-check.cjs` | A58 middle-lane chevrons: shader chevrons and painted stencils point the same way in each lane half (old-direction mutant caught) | about 7 s | candidate-simulation (Node, headless ring) |
| `guided-hall-sync-check.cjs` | hall tables of `30-ring.js`, `83-ops-plant.js` and `92-ops-damage.js` agree, plus ray probe on the ECLSS-A hall glazing | about 11 s | candidate-simulation (Node, headless ring) |
| `guided-label-overlap-check.cjs` | floating role plates and door plates do not overlap in world space over every station | about 12 s | source/geometry (Node) |
| `guided-level-lift-check.cjs` | C-033 the five level lifts as real lifts (wait, ride, door interlock, trip mid-ride) with mutants that must fail | about 72 s | candidate-simulation (Node) |
| `guided-level-lift-walk-check.cjs` | C-033 walk proof on the level lift cars, shaft and landing doors (`--mutate=hole` and `--mutate=opendoor` must fail) | about 12 s | geometry/grid proof |
| `guided-breaker-links-check.cjs` | E-025 every registered breaker (`power.cb.*`, including those registered late) has a control link from `ctl.power` and answers open and close; a mutant that removes the late-registration link must fail (`--no-mutants` skips it) | about 32 s | candidate-simulation (Node) |
| `guided-wall-label-check.cjs` | G18/H15/A59 every wall-attached label against built prop geometry and other labels: overlaps, hidden labels, label clashes; a deliberately overlapping fixture must fail (`--fixture-only`) | about 61 s | source/geometry (Node, headless ring) |
| `guided-supply-cause-check.cjs` | F-OPS-4/RC-2 unpowered gate leaf: computed CAUSE (open breaker, dead bus, load shed) and CB AT on the boundary view and the gate panel | about 3 s | candidate-simulation (Node) |
| `guided-regress-check.cjs` | cross-module regression: t=-299 to t=2 (E5 cautions), +1 h, +12 h, save, restore, +60 s, no boot errors; default seed 731 only (`--seeds 731,4242` or `REGRESS_SEEDS`) | about 48 s per seed | candidate-simulation (Node) |
| `guided-programming-ui-check.cjs` | programming terminal model (G2, H4b, A09, A10, A34, A35) | about 9 s | candidate-simulation (Node) + source |
| `guided-stores-check.cjs` | H4a stores: search, item view, read-only selection | about 4 s | candidate-simulation (Node) |
| `guided-thermal-check.cjs` | thermal loop/link views (G1/G8/G9), hull supply (H3) | about 9 s | candidate-simulation (Node) |
| `guided-work-check.cjs` | category-neutral work model `O.work` | about 11 s | candidate-simulation (Node) |
| `guided-worker-views-check.cjs` | diagnostics log readable via worker bridge, watch <= 2 Hz | about 1 s | candidate-simulation (Node) |
| `guided-arch-walk-check.cjs` | grid walk over ring floor areas, door/egress wings, routes | about 8 s | geometry/grid proof |
| `guided-service-groups-check.cjs` | F4 service-group placement: rays and grid on real obstacles | about 14 s | geometry/grid proof |
| `guided-routes-check.cjs` | H2 route legs walked by the real capsule (modes below) | see mode table | geometry/grid proof + candidate-simulation |
| `guided-all-checks.cjs` | tool: aggregate runner over every Node `guided-*` check: name, expected cost, measured wall time, exit status; opt-in entries (speed22, second regress seed) need `--all`; mutant entries pass on a non-zero exit; a check missing from its manifest fails the run (`--list`, `--only`, `--stop`, `--json`); `--fast` runs only the entries with a measured cost of at most 15 s (the quick set, no long simulations) | unmeasured (sum of the rows above; the `--fast` set is the sum of its entries, also not timed as a whole) | tool, candidate-simulation (Node) |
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
| `guided-watch-eviction-probe.fast.cjs` | position-keyed watches do not evict gate views | unmeasured | browser-only probe |

`*.fast.cjs` files and all browser probes are not run during Implement. `guided-run.cjs` and `guided-static-server.cjs` only serve those probes.

### `guided-routes-check.cjs` modes

Usage: `node scripts/guided-routes-check.cjs [mode | leg-name ...]`. Modes as of now; there is no `--help`, so read the `want.includes` chain at the end of the file for later additions. Costs are single measured runs where given, `unmeasured` otherwise.

| mode | what it proves | typical cost | evidence class |
|---|---|---|---|
| (none) | all default legs, C-09 cabin to Spares Vault and back | about 77 s | geometry/grid proof + simulation (Node) |
| `<leg-name>` | only legs whose name contains the text | unmeasured | same |
| `extra` | the extra legs (returns, Hull Access, Science, Grow Hall, Water, Haven) | about 125 s | same |
| `homecore` | Home Core exits to Ring Deck: stairs, lift (real level-lift wait and ride, A57), lift `trip` mid-ride; scenario words `stairs lift trip mutant:instant-car mutant:landing-door` (no word = stairs, lift, trip); the two `mutant:` words must fail | about 16 s | same |
| `speed` | sprint (14 m/s) gate crossing passes; 22 m/s is a baseline | about 16 s | same |
| `speed22` | informational 22 m/s baseline, opt-in; some cases fail by design, not asserted (exit 0 in the timed run) | about 17 s | same |
| `release` | C-032 emergency release on the gate faces: enclosed cell, refusals, save/restore, plate legibility; `release semantics` runs the E-026 part alone (charge paid by leaf movement, press without movement free, re-arm during a hold, hold not abortable); add `mutants` for source-copy mutants (handler, powered, press-cost, abort, travel-free, hold-at-boot), which must fail | about 33 s (89 checks); `release semantics mutants` about 12 s | candidate-simulation (Node) |
| `negative` | unsafe gate (closed, pressure) still stops the capsule, shows cause | about 29 s | same |
| `power` | gate breaker open: leaf stays shut, names missing power; remedy reopens (F3) | about 10 s | same |
| `register` | readable address register matches expected places and labels | about 2 s | same |
| `persist` | save then restore keeps closed/default gate states (H2) | about 2 s | simulation (Node, worker adapter) |

Logs of the routes check go to `$ROUTES_LOG_DIR` (default the system temp directory) as `guided-routes-check[.<mode>].log`, never into `scripts/`; `scripts/*.log` and `scripts/*.out` are git-ignored.

### Docs ratchets (`guided-docs-check.cjs`)

- Manual `rev`: `scripts/guided-docs-revs.json` pins rev and a content fingerprint per authored page. Changed text needs a higher `rev`; a lowered rev or an unpinned page fails. After a legitimate change (rev bumped) refresh with `node scripts/guided-docs-check.cjs --update-revs`. The policy: any fact change bumps the rev.
- Error catalogue: the distinct held codes must equal all registered codes (no pin to update when a code is added). `PINNED_HELD` holds per-terminal minimum counts; raise a number on purpose when a code is added to a terminal, never lower it.
- IF- pages: `IF_PINNED` lists the 65 existing ids; it only shrinks (H5 folding). Any other IF- page, generated or authored, fails.

None of these is a browser route walk or a fresh-player result.

Candidate identity covers the HTML, its external app scripts, and worker dependencies, including the worker bootstrap/runtime/manifest. A change in a simulation file changes the evidence identity and invalidates fixtures. Existing browser probes remain available, but no browser or Playwright execution is part of this continuation's verification.
