#!/usr/bin/env node
'use strict';
// Note: aggregate runner (Thread 014, RR-8/N-7g): runs every Node check of scripts/guided-*.cjs one after another and prints name, expected cost, measured wall time and exit status.
// Note: evidence class Simulation verified / static (Node only, no browser); browser probes (*.fast.cjs, *-probe.cjs) are not part of it.
// Usage: node scripts/guided-all-checks.cjs [--list] [--all] [--fast] [--only id,id] [--stop] [--lock DIR] [--json]
//   --list  print the manifest (id, cost, class, opt-in) without running anything
//   --all   also run the opt-in entries (speed22 baseline, second regress seed, ...)
//   --fast  run only the entries marked `fast: true` in the manifest (the explicit quick set, no long simulations; never chosen by a cost threshold)
//   --only  run only the listed ids (comma separated, implies the opt-in ones if named)
//   --stop  stop at the first failure
//   --lock DIR  take the directory lock DIR (mkdir) around every single run and release it between runs, so several agents can share one machine
// Note: an entry with expect 'fail' is a mutant run: it passes only on exit status exactly 1 (checks exit 1 on a failed assertion, 2 on a crash); a signal, spawn error, timeout, other status or crash text in the output is FAIL.
// Note: every run has a timeout (entry `timeout` or 4 x cost, at least 60 s; GUIDED_ALL_TIMEOUT_SCALE multiplies it); a stale lock directory (older than 15 min) is taken over, a lock wait over 45 min fails the entry.
// Note: costs live in this manifest; the README timing column must equal them (checked by guided-docs-check.cjs F-docs-7).
// Note: a guided-*.cjs file that is neither in the manifest nor in EXCLUDED fails the run, so a new check cannot be forgotten.
// Note: logs of each run go to $GUIDED_ALL_LOG_DIR (default os.tmpdir()/guided-all-checks), never into scripts/.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const DIR = __dirname;
// Note: cost = seconds of one measured wall-clock run (WSL2, shared machine; the only cost source); null = never measured. fast = member of the quick set. env = extra environment of the run.
const MANIFEST = [
  { id: 'exploration', file: 'guided-exploration-check.cjs', cost: 0.3, cls: 'static/source', fast: true },
  { id: 'change-selection', file: 'guided-change-selection-check.cjs', cost: 0.5, cls: 'static/source', fast: true },
  { id: 'change-selection-mutant-drop', file: 'guided-change-selection-check.cjs', args: ['--mutate=drop'], expect: 'fail', cost: 1, cls: 'static/source (mutant: drop)' },
  { id: 'change-selection-mutant-empty', file: 'guided-change-selection-check.cjs', args: ['--mutate=empty'], expect: 'fail', cost: 1, cls: 'static/source (mutant: empty)' },
  { id: 'change-selection-mutant-badgroup', file: 'guided-change-selection-check.cjs', args: ['--mutate=badgroup'], expect: 'fail', cost: 1, cls: 'static/source (mutant: badgroup)' },
  { id: 'typography', file: 'guided-typography-check.cjs', cost: 1, cls: 'static/source', fast: true },
  { id: 'typography-selftest', file: 'guided-typography-check.cjs', args: ['--self-test'], cost: 10, cls: 'static/source (mutants)' },
  { id: 'typography-mutant-family', file: 'guided-typography-check.cjs', args: ['--mutate=family'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-color', file: 'guided-typography-check.cjs', args: ['--mutate=color'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-color-inline', file: 'guided-typography-check.cjs', args: ['--mutate=color-inline'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-weight', file: 'guided-typography-check.cjs', args: ['--mutate=weight600'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-size', file: 'guided-typography-check.cjs', args: ['--mutate=size'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-size-inline', file: 'guided-typography-check.cjs', args: ['--mutate=size-inline'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-italic', file: 'guided-typography-check.cjs', args: ['--mutate=italic'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-uppercase', file: 'guided-typography-check.cjs', args: ['--mutate=uppercase'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-override', file: 'guided-typography-check.cjs', args: ['--mutate=override'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'terminal-views', file: 'guided-terminal-views-check.cjs', cost: 8, cls: 'candidate-simulation (stub DOM render)' },
  { id: 'terminal-views-mutant-work-effect-first', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'work-effect-first' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-no-scope', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-no-scope' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-expanded', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-expanded' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-no-hint', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-no-hint' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-readings-flat', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'readings-flat' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-readings-inverted', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'readings-inverted' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-readings-empty-rows', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'readings-empty-rows' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-readings-expanded', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'readings-expanded' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'programs-grid', file: 'guided-programs-grid-check.cjs', cost: 19, cls: 'candidate-simulation (stub DOM render)' },
  { id: 'programs-grid-mutant-chain', file: 'guided-programs-grid-check.cjs', env: { PGGRID_MUTANT: 'chain' }, expect: 'fail', cost: 19, cls: 'candidate-simulation (mutant)' },
  { id: 'programs-grid-mutant-saveabove', file: 'guided-programs-grid-check.cjs', env: { PGGRID_MUTANT: 'saveabove' }, expect: 'fail', cost: 19, cls: 'candidate-simulation (mutant)' },
  { id: 'programs-grid-mutant-table', file: 'guided-programs-grid-check.cjs', env: { PGGRID_MUTANT: 'table' }, expect: 'fail', cost: 19, cls: 'candidate-simulation (mutant)' },
  { id: 'docs-grid', file: 'guided-docs-grid-check.cjs', cost: 3, cls: 'candidate-simulation (stub DOM render)', fast: true },
  { id: 'docs-grid-mutant-inline', file: 'guided-docs-grid-check.cjs', env: { DOCGRID_MUTANT: 'inline' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant)' },
  { id: 'docs-grid-mutant-empty', file: 'guided-docs-grid-check.cjs', env: { DOCGRID_MUTANT: 'empty' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant)' },
  { id: 'docs-grid-mutant-expanded', file: 'guided-docs-grid-check.cjs', env: { DOCGRID_MUTANT: 'expanded' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant)' },
  { id: 'deps', file: 'guided-deps-check.cjs', cost: 1, cls: 'candidate-simulation', fast: true },
  { id: 'deps-mutant-shortest', file: 'guided-deps-check.cjs', env: { DEPS_MUTANT: 'shortest' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'deps-mutant-idsort', file: 'guided-deps-check.cjs', env: { DEPS_MUTANT: 'idsort' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'deps-mutant-nodir', file: 'guided-deps-check.cjs', env: { DEPS_MUTANT: 'nodir' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'deps-mutant-noscc', file: 'guided-deps-check.cjs', env: { DEPS_MUTANT: 'noscc' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'deps-mutant-nowater', file: 'guided-deps-check.cjs', env: { DEPS_MUTANT: 'nowater' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'deps-mutant-dangling', file: 'guided-deps-check.cjs', env: { DEPS_MUTANT: 'dangling' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'simulation', file: 'guided-simulation-check.cjs', cost: 1, cls: 'candidate-simulation', fast: true },
  { id: 'opening', file: 'guided-opening-check.cjs', cost: 3, cls: 'candidate-simulation', fast: true },
  { id: 'control-feedback', file: 'guided-control-feedback-check.cjs', cost: 3, cls: 'candidate-simulation', fast: true },
  { id: 'tablet', file: 'guided-tablet-check.cjs', cost: 4, cls: 'candidate-simulation (C-034 tablet model and UI smoke)', fast: true },
  { id: 'tablet-mutants', file: 'guided-tablet-check.cjs', args: ['--mutate=all'], cost: 13, cls: 'candidate-simulation (24 mutants, one per guard; exit 0 only when every one is killed)' },
  { id: 'docs', file: 'guided-docs-check.cjs', cost: 0.5, cls: 'candidate-simulation', fast: true },
  { id: 'worker-views', file: 'guided-worker-views-check.cjs', cost: 16, cls: 'candidate-simulation', fast: true },
  { id: 'programming-ui', file: 'guided-programming-ui-check.cjs', cost: 10, cls: 'candidate-simulation' },
  { id: 'lang-scale', file: 'guided-lang-scale-check.cjs', cost: 1, cls: 'candidate-simulation' },
  { id: 'lang-scale-mutant-lang', file: 'guided-lang-scale-check.cjs', env: { LANGSCALE_MUTANT: 'lang' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)' },
  { id: 'lang-scale-mutant-bus', file: 'guided-lang-scale-check.cjs', env: { LANGSCALE_MUTANT: 'bus' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)' },
  { id: 'lang-scale-mutant-all', file: 'guided-lang-scale-check.cjs', env: { LANGSCALE_MUTANT: '1' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)' },
  { id: 'stores', file: 'guided-stores-check.cjs', cost: 4, cls: 'candidate-simulation', fast: true },
  { id: 'thermal', file: 'guided-thermal-check.cjs', cost: 12, cls: 'candidate-simulation', fast: true },
  { id: 'work', file: 'guided-work-check.cjs', cost: 11, cls: 'candidate-simulation', fast: true },
  { id: 'supply-cause', file: 'guided-supply-cause-check.cjs', cost: 3, cls: 'candidate-simulation', fast: true },
  { id: 'level-lift-views', file: 'guided-level-lift-views-check.cjs', cost: 1, cls: 'candidate-simulation', fast: true },
  { id: 'level-lift', file: 'guided-level-lift-check.cjs', cost: 61, cls: 'candidate-simulation' },
  { id: 'level-lift-baseline', file: 'guided-level-lift-check.cjs', args: ['--baseline-only'], cost: 2, cls: 'candidate-simulation (C-033 baseline equivalence, with its mutants)', fast: true },
  { id: 'level-lift-walk', file: 'guided-level-lift-walk-check.cjs', cost: 39, cls: 'geometry/grid proof' },
  { id: 'level-lift-walk-mutant-hole', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=hole'], expect: 'fail', cost: 22, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-opendoor', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=opendoor'], expect: 'fail', cost: 9, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-norestore', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=norestore'], expect: 'fail', cost: 30, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-nocall', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=nocall'], expect: 'fail', cost: 18, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-nolabels', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=nolabels'], expect: 'fail', cost: 8, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-oldground', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=oldground'], expect: 'fail', cost: 38, cls: 'geometry/grid proof (mutant)' },
  { id: 'breaker-links', file: 'guided-breaker-links-check.cjs', cost: 340, cls: 'candidate-simulation (E-025, with mutant)' },
  { id: 'wall-label', file: 'guided-wall-label-check.cjs', args: ['--all'], cost: 76, cls: 'source/geometry (G18/H15/A59 audit, all mounts: wall, board, beam, post)' },
  { id: 'wall-label-mutant-resolver-off', file: 'guided-wall-label-check.cjs', args: ['--mutant=resolver-off'], expect: 'fail', cost: 30, cls: 'source/geometry (mutant: A59 wall resolver off)' },
  { id: 'wall-label-mutant-hidden-blind', file: 'guided-wall-label-check.cjs', args: ['--mutant=hidden-blind'], expect: 'fail', cost: 45, cls: 'source/geometry (mutant: hidden-channel rays blind; rm-F5 self test)' },
  { id: 'wall-label-mutant-near-all', file: 'guided-wall-label-check.cjs', args: ['--mutant=near-all'], expect: 'fail', cost: 45, cls: 'source/geometry (mutant: near eyes for every plate class; E-032 rule test)' },
  { id: 'wall-label-mutant-wallclear-false', file: 'guided-wall-label-check.cjs', args: ['--mutant=wallclear-false'], expect: 'fail', cost: 45, cls: 'source/geometry (mutant: every placement records wallClear false; rm-F4/rm-P1)' },
  { id: 'wall-label-mutant-console-fallback', file: 'guided-wall-label-check.cjs', args: ['--mutant=console-fallback'], expect: 'fail', cost: 45, cls: 'source/geometry (mutant: no console spot fits, fallback of choose(); rm-P1)' },
  { id: 'wall-label-mutant-no-door-gap', file: 'guided-wall-label-check.cjs', args: ['--mutant=no-door-gap'], expect: 'fail', cost: 45, cls: 'source/geometry (mutant: cabinet rows back in front of room doors; E-032 room-inside plates)' },
  { id: 'lane-arrows', file: 'guided-lane-arrows-check.cjs', cost: 150, cls: 'geometry (headless ring; chevrons, belt unit lookup, phase, 4 builds)' },
  { id: 'route-lines', file: 'guided-route-lines-check.cjs', cost: 90, cls: 'geometry (headless ring; route lines beside belts, decals, hall lines, gate capsule)' },
  { id: 'hall-sync', file: 'guided-hall-sync-check.cjs', cost: 33, cls: 'geometry (headless ship)' },
  { id: 'label-overlap', file: 'guided-label-overlap-check.cjs', cost: 32, cls: 'source/geometry' },
  { id: 'arch-walk', file: 'guided-arch-walk-check.cjs', cost: 30, cls: 'geometry/grid proof' },
  { id: 'service-groups', file: 'guided-service-groups-check.cjs', cost: 35, cls: 'geometry/grid proof' },
  { id: 'regress', file: 'guided-regress-check.cjs', cost: 60, cls: 'candidate-simulation (one seed)' },
  { id: 'regress-2seeds', file: 'guided-regress-check.cjs', args: ['--seeds', '731,4242'], cost: 82, cls: 'candidate-simulation (two seeds)', optIn: true },
  { id: 'routes', file: 'guided-routes-check.cjs', cost: 183, cls: 'geometry/grid proof (default legs)' },
  { id: 'routes-homecore', file: 'guided-routes-check.cjs', args: ['homecore'], cost: 14, cls: 'geometry/grid proof' },
  { id: 'routes-speed', file: 'guided-routes-check.cjs', args: ['speed'], cost: 40, cls: 'geometry/grid proof (14 m/s, both directions, margin floor)' },
  { id: 'routes-power', file: 'guided-routes-check.cjs', args: ['power'], cost: 8, cls: 'geometry/grid proof', fast: true },
  { id: 'routes-negative', file: 'guided-routes-check.cjs', args: ['negative'], cost: 23, cls: 'geometry/grid proof' },
  { id: 'routes-register', file: 'guided-routes-check.cjs', args: ['register'], cost: 1, cls: 'candidate-simulation', fast: true },
  { id: 'routes-persist', file: 'guided-routes-check.cjs', args: ['persist'], cost: 2, cls: 'candidate-simulation', fast: true },
  { id: 'routes-release', file: 'guided-routes-check.cjs', args: ['release'], cost: 18, cls: 'geometry/grid proof (gate release)' },
  { id: 'routes-release-semantics', file: 'guided-routes-check.cjs', args: ['release', 'semantics'], cost: 4, cls: 'candidate-simulation (E-026 release semantics)', fast: true },
  { id: 'routes-release-semantics-mutants', file: 'guided-routes-check.cjs', args: ['release', 'semantics', 'mutants'], cost: 17, cls: 'candidate-simulation (E-026 mutants, each must be caught)' },
  { id: 'routes-mutant-ack-isolation', file: 'guided-routes-check.cjs', args: ['J02', 'mutant:ack-isolation'], expect: 'fail', cost: 8, cls: 'geometry/grid proof (mutant: gates sealed after the ACK, J02 must fail)' },
  { id: 'routes-mutant-wrong-turn-seal', file: 'guided-routes-check.cjs', args: ['J03', 'mutant:wrong-turn-seal'], expect: 'fail', cost: 34, cls: 'geometry/grid proof (mutant: gates sealed after the wrong turn, J03 back leg must fail)' },
  { id: 'routes-mutant-margin-floor', file: 'guided-routes-check.cjs', args: ['speed'], env: { GUIDED_MARGIN_FLOOR: '0.5' }, expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant: margin floor lowered below 1.5 m must fail)' },
  { id: 'routes-extra', file: 'guided-routes-check.cjs', args: ['extra'], cost: 125, cls: 'geometry/grid proof (extra legs)', optIn: true },
  { id: 'routes-speed22', file: 'guided-routes-check.cjs', args: ['speed22'], cost: 28, cls: 'geometry/grid proof (22 m/s = sprint on a powered belt, asserted: zero collisions, margin floor)' },
  { id: 'routes-speed22-mutant-reach-literal', file: 'guided-routes-check.cjs', args: ['speed22', 'mutant:reach-literal'], expect: 'fail', cost: 28, cls: 'geometry/grid proof (mutant: gate reach back to a literal)' },
  { id: 'routes-speed22-mutant-no-belt-drive', file: 'guided-routes-check.cjs', args: ['speed22', 'mutant:no-belt-drive'], expect: 'fail', cost: 28, cls: 'geometry/grid proof (mutant: floor drive removed)' },
  { id: 'belt-physics', file: 'guided-belt-physics-check.cjs', cost: 12, cls: 'geometry/grid proof (belt floor drive and gate coupling)' },
  { id: 'belt-physics-mutant-speed-own', file: 'guided-belt-physics-check.cjs', args: ['--mutate=speed-own'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-teleport-keeps-drift', file: 'guided-belt-physics-check.cjs', args: ['--mutate=teleport-keeps-drift'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-no-ground-test', file: 'guided-belt-physics-check.cjs', args: ['--mutate=no-ground-test'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-carry-before-told', file: 'guided-belt-physics-check.cjs', args: ['--mutate=carry-before-told'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-drift-not-cancelled', file: 'guided-belt-physics-check.cjs', args: ['--mutate=drift-not-cancelled'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-no-fold', file: 'guided-belt-physics-check.cjs', args: ['--mutate=no-fold'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-no-transfer', file: 'guided-belt-physics-check.cjs', args: ['--mutate=no-transfer'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-no-ease', file: 'guided-belt-physics-check.cjs', args: ['--mutate=no-ease'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-no-exit-decay', file: 'guided-belt-physics-check.cjs', args: ['--mutate=no-exit-decay'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-stale-hold', file: 'guided-belt-physics-check.cjs', args: ['--mutate=stale-hold'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-reach-literal', file: 'guided-belt-physics-check.cjs', args: ['--mutate=reach-literal'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-binary-leaf', file: 'guided-belt-physics-check.cjs', args: ['--mutate=binary-leaf'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-no-hysteresis', file: 'guided-belt-physics-check.cjs', args: ['--mutate=no-hysteresis'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-no-gate-halt', file: 'guided-belt-physics-check.cjs', args: ['--mutate=no-gate-halt'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-halt-on-closed', file: 'guided-belt-physics-check.cjs', args: ['--mutate=halt-on-closed'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-physics-mutant-no-door-blocked', file: 'guided-belt-physics-check.cjs', args: ['--mutate=no-door-blocked'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'origins', file: 'guided-origins-check.cjs', cost: 10, cls: 'candidate-simulation (A32 origin enumeration, data-only fixtures)', fast: true },
  { id: 'origins-mutant-assoc', file: 'guided-origins-check.cjs', args: ['--mutate=assoc'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: assoc)' },
  { id: 'origins-mutant-slot-controller', file: 'guided-origins-check.cjs', args: ['--mutate=slot-controller'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: slot-controller)' },
  { id: 'origins-mutant-whitelist', file: 'guided-origins-check.cjs', args: ['--mutate=whitelist'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: whitelist)' },
  { id: 'origins-mutant-honesty', file: 'guided-origins-check.cjs', args: ['--mutate=honesty'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: honesty)' },
  { id: 'origins-mutant-robot-shape', file: 'guided-origins-check.cjs', args: ['--mutate=robot-shape'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: robot-shape)' },
  { id: 'origins-mutant-control-assoc', file: 'guided-origins-check.cjs', args: ['--mutate=control-assoc'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: control-assoc)' },
  { id: 'origins-mutant-work-drop', file: 'guided-origins-check.cjs', args: ['--mutate=work-drop'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: work-drop)' },
  { id: 'origins-mutant-literal', file: 'guided-origins-check.cjs', args: ['--mutate=literal'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: literal)' },
  { id: 'origins-mutant-fixture-incomplete', file: 'guided-origins-check.cjs', args: ['--mutate=fixture-incomplete'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: fixture-incomplete)' },
  { id: 'matrix', file: 'guided-matrix-check.cjs', cost: 1, cls: 'static/source (A68 evidence matrix)', fast: true },
  { id: 'matrix-mutant-unknown-check', file: 'guided-matrix-check.cjs', args: ['--mutate=unknown-check'], expect: 'fail', cost: 1, cls: 'static/source (mutant: unknown-check)', fast: true },
  { id: 'matrix-mutant-missing-id', file: 'guided-matrix-check.cjs', args: ['--mutate=missing-id'], expect: 'fail', cost: 1, cls: 'static/source (mutant: missing-id)', fast: true },
  { id: 'matrix-mutant-silent-gap', file: 'guided-matrix-check.cjs', args: ['--mutate=silent-gap'], expect: 'fail', cost: 1, cls: 'static/source (mutant: silent-gap)', fast: true },
  { id: 'matrix-mutant-bad-class', file: 'guided-matrix-check.cjs', args: ['--mutate=bad-class'], expect: 'fail', cost: 1, cls: 'static/source (mutant: bad-class)', fast: true },
  { id: 'matrix-mutant-missing-journal', file: 'guided-matrix-check.cjs', args: ['--mutate=missing-journal'], expect: 'fail', cost: 1, cls: 'static/source (mutant: missing-journal)', fast: true },
  { id: 'opening-baseline', file: 'guided-opening-baseline-check.cjs', cost: 91, cls: 'candidate-simulation (C-001 AC3 state vs 98bc6f1 reference)' },
  { id: 'first-cycle-stagger', file: 'guided-first-cycle-stagger-check.cjs', cost: 15, cls: 'candidate-simulation (C-001 AC3 fast guard: late equipment moves no sample time; 3 mutants)', fast: true },
  { id: 'opening-legs', file: 'guided-opening-legs-check.cjs', cost: 14, cls: 'candidate-simulation (J01-J03 simulation side, F-routes-2)', fast: true },
  { id: 'opening-legs-mutant-ack-clears', file: 'guided-opening-legs-check.cjs', args: ['--mutate=ack-clears'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: ack-clears)' },
  { id: 'opening-legs-mutant-resume-advances', file: 'guided-opening-legs-check.cjs', args: ['--mutate=resume-advances'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: resume-advances)' },
  { id: 'opening-legs-mutant-view-no-preroll', file: 'guided-opening-legs-check.cjs', args: ['--mutate=view-no-preroll'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: view-no-preroll)' },
  { id: 'opening-legs-mutant-story-no-advance', file: 'guided-opening-legs-check.cjs', args: ['--mutate=story-no-advance'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: story-no-advance)' },
  { id: 'first-frame', file: 'guided-first-frame-check.cjs', cost: 2, cls: 'candidate-simulation (C-012 first mirrored frame)', fast: true },
  { id: 'first-frame-mutant', file: 'guided-first-frame-check.cjs', args: ['--mutate=ready-on-pending'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: ready-on-pending)', fast: true },
  { id: 'belt-units', file: 'guided-belt-units-check.cjs', cost: 67, cls: 'geometry/grid proof (A46/A53 derived units vs real ring, with 5 mutants)' },
  { id: 'belt-sim', file: 'guided-belt-sim-check.cjs', args: ['--no-mutants'], cost: 5, cls: 'candidate-simulation (A50-A52 belt equipment, worker files)', fast: true },
  { id: 'belt-sim-mutants', file: 'guided-belt-sim-check.cjs', args: ['--mutants-only'], cost: 37, cls: 'candidate-simulation (7 mutants, each must be caught)' },
  { id: 'belt-stations', file: 'guided-belt-sim-check.cjs', args: ['--stations'], cost: 121, cls: 'geometry/grid proof (placed belt stations, with mutant)' },
  { id: 'belts-join', file: 'guided-belts-join-check.cjs', args: ['--no-mutants'], cost: 10, cls: 'candidate-simulation (worker -> host mirror -> lane skin and floor drive)' },
  { id: 'belts-join-mutants', file: 'guided-belts-join-check.cjs', args: ['--mutants-only'], cost: 30, cls: 'candidate-simulation (5 mutants, each must be caught)' },
];
// Note: guided-*.cjs files that are deliberately not checks of this runner (CLI tools, servers, daemons).
const EXCLUDED = new Set(['guided-all-checks.cjs', 'guided-run.cjs', 'guided-simulation.cjs', 'guided-static-server.cjs']);
const FAST_BUDGET_S = 160; // Note: self-test ceiling for the summed cost of the --fast set, so one stale or added entry cannot silently double the quick run.
const LOCK_STALE_MS = 15 * 60 * 1000, LOCK_WAIT_MS = 45 * 60 * 1000;
const isProbe = (f) => /\.fast\.cjs$|-probe\.cjs$/.test(f);
const KNOWN_FLAGS = new Set(['--list', '--all', '--fast', '--only', '--stop', '--lock', '--json']);

// Note: pure helper (self-tested below): guided-*.cjs files of a directory listing that no entry accounts for.
const unlisted = (files, manifest, excluded) => {
  const known = new Set(manifest.map((m) => m.file));
  return files.filter((f) => /^guided-.*\.cjs$/.test(f) && !isProbe(f) && !excluded.has(f) && !known.has(f));
};
// Note: pure helper: which entries a selection runs. `only` (ids) wins and implies opt-in ones; `fast` is the explicit quick set, never opt-in; `all` adds the opt-in entries.
const pick = (manifest, o) => manifest.filter((m) => (o.only ? o.only.includes(m.id) : (!m.optIn || o.all) && (!o.fast || m.fast === true)));
// Note: pure helper: one run record {status, signal, error, stdout, stderr} -> did it crash (unhandled error text or exit code other than 0/1)?
const CRASH_TEXT = /mutant anchor missing|check crashed|^ERR |\b(TypeError|ReferenceError|SyntaxError|RangeError): /m;
const crashed = (r) => !!(r.error || r.signal || r.status === null || (r.status !== 0 && r.status !== 1) || CRASH_TEXT.test((r.stdout || '') + '\n' + (r.stderr || '')));
// Note: pure helper: did this run satisfy its entry? A plain entry needs exit 0 and no spawn error or signal; a mutant entry (expect 'fail') needs exit exactly 1, so a crash, kill, timeout or ENOBUFS never counts as "mutant killed".
const passed = (entry, r) => {
  if (!r || r.error || r.signal || r.status === null || r.status === undefined) return false;
  return entry.expect === 'fail' ? r.status === 1 && !crashed(r) : r.status === 0;
};
const timeoutMs = (m, scale) => Math.round((m.timeout || Math.max(60, 4 * (m.cost || 0))) * 1000 * (scale || 1));
// Note: pure helper: is a lock directory of this age stale?
const lockStale = (ageMs) => ageMs > LOCK_STALE_MS;
function selfTest() {
  const bad = [];
  if (unlisted(['guided-new-check.cjs'], MANIFEST, EXCLUDED).length !== 1) bad.push('a new unlisted check is not reported');
  if (unlisted(['guided-run.cjs', 'guided-x.fast.cjs', 'guided-y-probe.cjs', 'README.md'], MANIFEST, EXCLUDED).length !== 0) bad.push('excluded files are reported');
  if (unlisted([MANIFEST[0].file], MANIFEST, EXCLUDED).length !== 0) bad.push('a listed file is reported');
  const R = (status, extra) => Object.assign({ status, signal: null, error: null, stdout: '', stderr: '' }, extra);
  const MUT = { expect: 'fail' };
  if (!passed({}, R(0)) || passed({}, R(1)) || passed({}, R(null)) || passed({}, R(0, { signal: 'SIGTERM' })) || passed({}, R(0, { error: new Error('x') }))) bad.push('plain entry verdict');
  if (passed(MUT, R(0)) || !passed(MUT, R(1, { stdout: 'FAIL some assertion' }))) bad.push('mutant entry verdict');
  // Note: rm-F1 a killed, timed-out, crashed or spawn-failed mutant run is no "mutant killed".
  if (passed(MUT, R(null)) || passed(MUT, R(null, { signal: 'SIGKILL' })) || passed(MUT, R(1, { signal: 'SIGTERM' })) || passed(MUT, R(null, { error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) })) || passed(MUT, R(1, { error: new Error('ENOBUFS') }))) bad.push('mutant entry accepts a killed, timed-out or spawn-failed run');
  if (passed(MUT, R(2)) || passed(MUT, R(127)) || passed(MUT, R(1, { stderr: 'Error: mutant anchor missing in 30-ring.js' })) || passed(MUT, R(1, { stdout: 'ERR TypeError: x is not a function' }))) bad.push('mutant entry accepts a crash');
  if (new Set(MANIFEST.map((m) => m.id)).size !== MANIFEST.length) bad.push('duplicate ids');
  // Note: rm-C5 selection: default run excludes opt-in, --all includes it, --only names it, --fast is the explicit set and never opt-in.
  const FM = [{ id: 'a', fast: true }, { id: 'b' }, { id: 'c', optIn: true }, { id: 'd', fast: true, optIn: true }];
  const ids = (o) => pick(FM, o).map((m) => m.id).join('');
  if (ids({}) !== 'ab' || ids({ all: true }) !== 'abcd' || ids({ fast: true }) !== 'a' || ids({ fast: true, all: true }) !== 'ad' || ids({ only: ['c'] }) !== 'c' || ids({ only: ['b', 'c'] }) !== 'bc') bad.push('entry selection (--fast/--all/--only)');
  const fast = pick(MANIFEST, { fast: true });
  if (!fast.length || fast.some((m) => m.optIn) || fast.reduce((a, m) => a + (m.cost || 0), 0) > FAST_BUDGET_S) bad.push('--fast set empty, opt-in or over its ' + FAST_BUDGET_S + ' s budget');
  if (MANIFEST.some((m) => m.cost === null || typeof m.cost !== 'number')) bad.push('unmeasured manifest cost');
  if (timeoutMs({ cost: 0.1 }) !== 60000 || timeoutMs({ cost: 77 }) !== 308000 || timeoutMs({ cost: 5, timeout: 10 }) !== 10000 || timeoutMs({ cost: 1 }, 2) !== 120000) bad.push('timeout rule');
  if (lockStale(1000) || !lockStale(LOCK_STALE_MS + 1)) bad.push('stale lock rule');
  return bad;
}

function main() {
  const argv = process.argv.slice(2);
  const flag = (n) => argv.includes(n);
  const onlyIx = argv.indexOf('--only');
  const only = onlyIx >= 0 ? String(argv[onlyIx + 1] || '').split(',').filter(Boolean) : null;
  const st = selfTest();
  if (st.length) { console.log('FAIL runner self-test: ' + st.join('; ')); process.exit(1); }
  // Note: a mistyped flag must not silently run the default set.
  const badFlags = argv.filter((a, i) => a.startsWith('--') && !KNOWN_FLAGS.has(a));
  if (badFlags.length) { console.log('FAIL unknown flags: ' + badFlags.join(', ')); process.exit(2); }
  const missing = MANIFEST.filter((m) => !fs.existsSync(path.join(DIR, m.file))).map((m) => m.file);
  const extra = unlisted(fs.readdirSync(DIR), MANIFEST, EXCLUDED);
  let problems = 0;
  if (missing.length) { console.log('FAIL manifest lists missing files: ' + missing.join(', ')); problems++; }
  if (extra.length) { console.log('FAIL unlisted guided-*.cjs (add to MANIFEST or EXCLUDED): ' + extra.join(', ')); problems++; }
  if (only) { const unknown = only.filter((o) => !MANIFEST.some((m) => m.id === o)); if (unknown.length) { console.log('FAIL unknown ids: ' + unknown.join(', ')); process.exit(2); } }
  const picked = pick(MANIFEST, { only, all: flag('--all'), fast: flag('--fast') });
  if (flag('--list')) {
    for (const m of MANIFEST) console.log(`${m.id.padEnd(40)} ${(m.cost === null ? 'unmeasured' : '~' + m.cost + ' s').padEnd(11)} ${m.optIn ? 'opt-in ' : '        '}${m.fast ? 'fast ' : '     '}${m.expect === 'fail' ? 'mutant ' : '       '}${m.cls}`);
    const sum = (list) => Math.round(list.reduce((a, m) => a + (m.cost || 0), 0));
    console.log(`${MANIFEST.length} entries, ${pick(MANIFEST, {}).length} in the default run (about ${sum(pick(MANIFEST, {}))} s), ${pick(MANIFEST, { fast: true }).length} in --fast (about ${sum(pick(MANIFEST, { fast: true }))} s), ${pick(MANIFEST, { all: true }).length} with --all (about ${sum(pick(MANIFEST, { all: true }))} s)`);
    process.exit(problems ? 1 : 0);
  }
  const lockIx = argv.indexOf('--lock'), lockDir = lockIx >= 0 ? argv[lockIx + 1] : null;
  const logDir = process.env.GUIDED_ALL_LOG_DIR || path.join(os.tmpdir(), 'guided-all-checks');
  fs.mkdirSync(logDir, { recursive: true });
  const rows = [];
  const t0 = Date.now();
  for (const m of picked) {
    let lockTimedOut = false;
    if (lockDir) { // Note: wait for the shared heavy-run lock, one run at a time; a lock directory older than LOCK_STALE_MS is a dead holder's and is taken over.
      const w0 = Date.now();
      while (true) {
        try { fs.mkdirSync(lockDir); break; } catch (e) {
          if (e.code !== 'EEXIST') throw e;
          try { if (lockStale(Date.now() - fs.statSync(lockDir).mtimeMs)) { fs.rmdirSync(lockDir); console.log(`NOTE stale lock ${lockDir} taken over`); continue; } } catch (e2) { /* holder released meanwhile */ }
          if (Date.now() - w0 > LOCK_WAIT_MS) { lockTimedOut = true; break; }
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
        }
      }
    }
    const t = Date.now();
    let r = { status: null, signal: null, error: lockTimedOut ? new Error('lock wait timeout') : null, stdout: '', stderr: '' };
    if (!lockTimedOut) {
      try { r = cp.spawnSync(process.execPath, [path.join(DIR, m.file), ...(m.args || [])], { cwd: path.join(DIR, '..'), encoding: 'utf8', maxBuffer: 1 << 28, timeout: timeoutMs(m, Number(process.env.GUIDED_ALL_TIMEOUT_SCALE || 1)), killSignal: 'SIGKILL', env: Object.assign({}, process.env, { ROUTES_LOG_DIR: logDir }, m.env || {}) }); } finally { if (lockDir) { try { fs.rmdirSync(lockDir); } catch (e) { /* lock already gone */ } } }
    }
    const sec = (Date.now() - t) / 1000;
    const log = path.join(logDir, m.id + '.log');
    fs.writeFileSync(log, (r.stdout || '') + (r.stderr ? '\n--- stderr ---\n' + r.stderr : ''));
    const ok = passed(m, r);
    const why = r.error ? ' (' + (r.error.code || r.error.message) + ')' : r.signal ? ' (signal ' + r.signal + ')' : '';
    rows.push({ id: m.id, ok, status: r.status, signal: r.signal || null, sec: +sec.toFixed(1), cost: m.cost, mutant: m.expect === 'fail', log });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${m.id.padEnd(40)} exit ${String(r.status === null ? (r.signal || 'none') : r.status).padEnd(4)} ${sec.toFixed(1).padStart(6)} s (expected ${m.cost === null ? 'unmeasured' : '~' + m.cost + ' s'})${m.expect === 'fail' ? ' [mutant: must exit 1]' : ''}${ok ? '' : why + '  log ' + log}`);
    if (!ok) problems++;
    if (!ok && flag('--stop')) break;
  }
  const failed = rows.filter((r) => !r.ok);
  console.log(`${rows.length} run, ${rows.length - failed.length} pass, ${failed.length} fail, ${((Date.now() - t0) / 1000).toFixed(0)} s total` + (problems && !failed.length ? ' (manifest problems above)' : ''));
  if (flag('--json')) console.log(JSON.stringify(rows));
  process.exit(problems ? 1 : 0);
}

main();
