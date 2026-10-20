#!/usr/bin/env node
'use strict';
// Note: aggregate runner (Thread 014, RR-8/N-7g): runs every Node check of scripts/guided-*.cjs one after another and prints name, expected cost, measured wall time and exit status.
// Note: evidence class Simulation verified / static (Node only, no browser); browser probes (*.fast.cjs, *-probe.cjs) are not part of it.
// Note: usage: node scripts/guided-all-checks.cjs [--list] [--all] [--fast] [--only id,id] [--stop] [--lock FILE] [--json]
//   --list  print the manifest (id, cost, class, opt-in) without running anything
//   --all   also run the opt-in entries (speed22 baseline, second regress seed, ...)
//   --fast  run only the entries marked `fast: true` in the manifest (the explicit quick set, no long simulations; never chosen by a cost threshold)
//   --only  run only the listed ids (comma separated, implies the opt-in ones if named)
//   --stop  stop at the first failure
// Note: --lock FILE  take the owner-record lock FILE (a file, never a directory; scripts/lib/lock.cjs) around every single run and release it between runs, so several agents can share one machine
// Note: an entry with expect 'fail' is a mutant run: it passes only on exit status exactly 1 (checks exit 1 on a failed assertion, 2 on a crash); a signal, spawn error, timeout, other status or crash text in the output is FAIL.
// Note: every run has a timeout (entry `timeout`, or the larger of 60 s, 4 x cost and budget + 30 s; GUIDED_ALL_TIMEOUT_SCALE multiplies it); at the timeout the whole process group gets SIGTERM, 5 s later SIGKILL.
// Note: the child gets GUIDED_DEADLINE_S = timeout - 10 s; a script with its own wall-time budget (manifest `budget`) must stop and exit 3 with a message before that deadline (rm16-W1), never be killed silently.
// Note: a lock is stale only when its owner pid is dead (a live long run is never taken over); a lock wait over 45 min fails the entry.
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
  { id: 'exploration-mutant-inline-script', file: 'guided-exploration-check.cjs', args: ['--mutate=inline-script'], expect: 'fail', cost: 0.3, cls: 'static/source (mutant: inline-script)' },
  { id: 'exploration-mutant-manifest-order', file: 'guided-exploration-check.cjs', args: ['--mutate=manifest-order'], expect: 'fail', cost: 0.3, cls: 'static/source (mutant: manifest-order)' },
  { id: 'change-selection', file: 'guided-change-selection-check.cjs', cost: 0.5, cls: 'static/source', fast: true },
  { id: 'change-selection-mutant-drop', file: 'guided-change-selection-check.cjs', args: ['--mutate=drop'], expect: 'fail', cost: 1, cls: 'static/source (mutant: drop)' },
  { id: 'change-selection-mutant-empty', file: 'guided-change-selection-check.cjs', args: ['--mutate=empty'], expect: 'fail', cost: 1, cls: 'static/source (mutant: empty)' },
  { id: 'change-selection-mutant-badgroup', file: 'guided-change-selection-check.cjs', args: ['--mutate=badgroup'], expect: 'fail', cost: 1, cls: 'static/source (mutant: badgroup)' },
  { id: 'typography', file: 'guided-typography-check.cjs', cost: 1, cls: 'static/source', fast: true },
  { id: 'typography-selftest', file: 'guided-typography-check.cjs', args: ['--self-test'], cost: 15, cls: 'static/source (mutants)' },
  { id: 'typography-mutant-family', file: 'guided-typography-check.cjs', args: ['--mutate=family'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-color', file: 'guided-typography-check.cjs', args: ['--mutate=color'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-color-inline', file: 'guided-typography-check.cjs', args: ['--mutate=color-inline'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-weight', file: 'guided-typography-check.cjs', args: ['--mutate=weight600'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-size', file: 'guided-typography-check.cjs', args: ['--mutate=size'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-size-inline', file: 'guided-typography-check.cjs', args: ['--mutate=size-inline'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-italic', file: 'guided-typography-check.cjs', args: ['--mutate=italic'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-uppercase', file: 'guided-typography-check.cjs', args: ['--mutate=uppercase'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-override', file: 'guided-typography-check.cjs', args: ['--mutate=override'], expect: 'fail', cost: 1, cls: 'static/source (mutant)', fast: true },
  { id: 'typography-mutant-tablet-family', file: 'guided-typography-check.cjs', args: ['--mutate=tablet-family'], expect: 'fail', cost: 1, cls: 'static/source (mutant)' },
  { id: 'typography-mutant-tablet-size', file: 'guided-typography-check.cjs', args: ['--mutate=tablet-size'], expect: 'fail', cost: 1, cls: 'static/source (mutant)' },
  { id: 'terminal-views', file: 'guided-terminal-views-check.cjs', cost: 8, cls: 'candidate-simulation (stub DOM render)' },
  { id: 'terminal-views-mutant-work-effect-first', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'work-effect-first' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-no-scope', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-no-scope' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-expanded', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-expanded' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-no-beside', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-no-beside' }, expect: 'fail', cost: 20, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-beside-uncounted', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-beside-uncounted' }, expect: 'fail', cost: 20, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-beside-no-anchor', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-beside-no-anchor' }, expect: 'fail', cost: 20, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-no-beside-panel', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-no-beside-panel' }, expect: 'fail', cost: 20, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-controls-no-hint', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'controls-no-hint' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-readings-flat', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'readings-flat' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-readings-inverted', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'readings-inverted' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-readings-empty-rows', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'readings-empty-rows' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'terminal-views-mutant-readings-expanded', file: 'guided-terminal-views-check.cjs', env: { TV_MUTANT: 'readings-expanded' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant)' },
  { id: 'render-rate', file: 'guided-render-rate-check.cjs', cost: 12, cls: 'candidate-simulation (stub DOM, fake worker)' },
  { id: 'render-rate-mutant-ungated-completion', file: 'guided-render-rate-check.cjs', env: { RR_MUTANT: 'ungated-completion' }, expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'render-rate-mutant-full-completion', file: 'guided-render-rate-check.cjs', env: { RR_MUTANT: 'full-completion' }, expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'render-rate-mutant-never-render', file: 'guided-render-rate-check.cjs', env: { RR_MUTANT: 'never-render' }, expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'programs-grid', file: 'guided-programs-grid-check.cjs', cost: 6, cls: 'candidate-simulation (stub DOM render)' },
  { id: 'programs-grid-mutant-chain', file: 'guided-programs-grid-check.cjs', env: { PGGRID_MUTANT: 'chain' }, expect: 'fail', cost: 19, cls: 'candidate-simulation (mutant)' },
  { id: 'programs-grid-mutant-saveabove', file: 'guided-programs-grid-check.cjs', env: { PGGRID_MUTANT: 'saveabove' }, expect: 'fail', cost: 19, cls: 'candidate-simulation (mutant)' },
  { id: 'programs-grid-mutant-table', file: 'guided-programs-grid-check.cjs', env: { PGGRID_MUTANT: 'table' }, expect: 'fail', cost: 19, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout', file: 'guided-grid-layout-check.cjs', cost: 3, cls: 'candidate-simulation (stub DOM render, grid CSS model)' },
  { id: 'grid-layout-mutant-state-narrow', file: 'guided-grid-layout-check.cjs', args: ['--mutate=state-narrow'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout-mutant-lead-reserved', file: 'guided-grid-layout-check.cjs', args: ['--mutate=lead-reserved'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout-mutant-lead-shown', file: 'guided-grid-layout-check.cjs', args: ['--mutate=lead-shown'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout-mutant-blank-space', file: 'guided-grid-layout-check.cjs', args: ['--mutate=blank-space'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout-mutant-plural', file: 'guided-grid-layout-check.cjs', args: ['--mutate=plural'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout-mutant-hyphen-break', file: 'guided-grid-layout-check.cjs', args: ['--mutate=hyphen-break'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout-mutant-legend-arrow', file: 'guided-grid-layout-check.cjs', args: ['--mutate=legend-arrow'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout-mutant-tablet-lead', file: 'guided-grid-layout-check.cjs', args: ['--mutate=tablet-lead'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'grid-layout-mutant-tablet-plural', file: 'guided-grid-layout-check.cjs', args: ['--mutate=tablet-plural'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant)' },
  { id: 'docs-grid', file: 'guided-docs-grid-check.cjs', cost: 1, cls: 'candidate-simulation (stub DOM render)', fast: true },
  { id: 'docs-grid-mutant-inline', file: 'guided-docs-grid-check.cjs', env: { DOCGRID_MUTANT: 'inline' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'docs-grid-mutant-empty', file: 'guided-docs-grid-check.cjs', env: { DOCGRID_MUTANT: 'empty' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'docs-grid-mutant-expanded', file: 'guided-docs-grid-check.cjs', env: { DOCGRID_MUTANT: 'expanded' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant)', fast: true },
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
  { id: 'tablet', file: 'guided-tablet-check.cjs', cost: 2, cls: 'candidate-simulation (C-034 tablet model and UI smoke)', fast: true },
  { id: 'tablet-mutants', file: 'guided-tablet-check.cjs', args: ['--mutate=all'], cost: 6, cls: 'candidate-simulation (27 mutants, one per guard; exit 0 only when every one is killed)' },
  { id: 'docs', file: 'guided-docs-check.cjs', cost: 3, cls: 'candidate-simulation', fast: true },
  { id: 'worker-views', file: 'guided-worker-views-check.cjs', cost: 10, cls: 'candidate-simulation', fast: true },
  { id: 'worker-views-push-rates', file: 'guided-worker-views-check.cjs', args: ['--push-rates'], cost: 2, cls: 'candidate-simulation (E-033 gate push rates, measured 2 s)' },
  { id: 'programming-ui', file: 'guided-programming-ui-check.cjs', cost: 16, cls: 'candidate-simulation' },
  { id: 'lang-scale', file: 'guided-lang-scale-check.cjs', cost: 2, cls: 'candidate-simulation', fast: true },
  { id: 'lang-scale-mutant-lang', file: 'guided-lang-scale-check.cjs', env: { LANGSCALE_MUTANT: 'lang' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'lang-scale-mutant-bus', file: 'guided-lang-scale-check.cjs', env: { LANGSCALE_MUTANT: 'bus' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'lang-scale-mutant-both', file: 'guided-lang-scale-check.cjs', env: { LANGSCALE_MUTANT: 'both' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)', fast: true },
  { id: 'stores', file: 'guided-stores-check.cjs', cost: 4, cls: 'candidate-simulation', fast: true },
  { id: 'entry-proof', file: 'guided-entry-proof-check.cjs', cost: 15, cls: 'candidate-simulation' },
  { id: 'entry-proof-mutant-kit-check-off', file: 'guided-entry-proof-check.cjs', args: ['--mutate=kit-check-off'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant)' },
  { id: 'entry-proof-mutant-free-ignores-reservations', file: 'guided-entry-proof-check.cjs', args: ['--mutate=free-ignores-reservations'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant)' },
  { id: 'entry-proof-mutant-settle-proof-off', file: 'guided-entry-proof-check.cjs', args: ['--mutate=settle-proof-off'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant)' },
  { id: 'entry-proof-mutant-copy-proof-weak', file: 'guided-entry-proof-check.cjs', args: ['--mutate=copy-proof-weak'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant)' },
  { id: 'entry-proof-mutant-fab-proof-weak', file: 'guided-entry-proof-check.cjs', args: ['--mutate=fab-proof-weak'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant)' },
  { id: 'thermal', file: 'guided-thermal-check.cjs', cost: 14, cls: 'candidate-simulation', fast: true },
  { id: 'work', file: 'guided-work-check.cjs', cost: 80, cls: 'candidate-simulation' },
  { id: 'work-mutant-copy-refused', file: 'guided-work-check.cjs', env: { WORK_MUTANT: 'copy-refused', WORK_ONLY: 'categories' }, expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant)' },
  { id: 'work-mutant-chain-condition', file: 'guided-work-check.cjs', env: { WORK_MUTANT: 'chain-condition', WORK_ONLY: 'categories' }, expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant)' },
  { id: 'deps-mutant-waterlink', file: 'guided-deps-check.cjs', env: { DEPS_MUTANT: 'waterlink' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant)' },
  { id: 'thermal-mutant-save-dispatch', file: 'guided-thermal-check.cjs', env: { THERMAL_MUTANT: 'save-dispatch' }, expect: 'fail', cost: 18, cls: 'candidate-simulation (mutant)' },
  { id: 'thermal-mutant-restore-redispatch', file: 'guided-thermal-check.cjs', env: { THERMAL_MUTANT: 'restore-redispatch' }, expect: 'fail', cost: 18, cls: 'candidate-simulation (mutant)' },
  { id: 'thermal-mutant-restore-stock', file: 'guided-thermal-check.cjs', env: { THERMAL_MUTANT: 'restore-stock' }, expect: 'fail', cost: 18, cls: 'candidate-simulation (mutant)' },
  { id: 'thermal-mutant-timing-shift', file: 'guided-thermal-check.cjs', env: { THERMAL_MUTANT: 'timing-shift' }, expect: 'fail', cost: 18, cls: 'candidate-simulation (mutant)' },
  { id: 'thermal-mutant-a-link-exposed', file: 'guided-thermal-check.cjs', env: { THERMAL_MUTANT: 'a-link-exposed' }, expect: 'fail', cost: 18, cls: 'candidate-simulation (mutant)' },
  { id: 'supply-cause', file: 'guided-supply-cause-check.cjs', cost: 3, cls: 'candidate-simulation', fast: true },
  { id: 'level-lift-views', file: 'guided-level-lift-views-check.cjs', cost: 1, cls: 'candidate-simulation', fast: true },
  { id: 'level-lift', file: 'guided-level-lift-check.cjs', cost: 61, cls: 'candidate-simulation' },
  { id: 'level-lift-baseline', file: 'guided-level-lift-check.cjs', args: ['--baseline-only'], cost: 2, cls: 'candidate-simulation (C-033 baseline equivalence, with its mutants)', fast: true },
  { id: 'legacy-restore', file: 'guided-legacy-restore-check.cjs', cost: 30, cls: 'candidate-simulation (C-025/C-031/C-033 older save restored through the real boot path, class pass over every installer)' },
  { id: 'legacy-restore-mutant-noreinstall', file: 'guided-legacy-restore-check.cjs', args: ['--mutant=noreinstall'], expect: 'fail', cost: 30, cls: 'candidate-simulation (mutant: no reinstall on restore)' },
  { id: 'legacy-restore-mutant-overwrite', file: 'guided-legacy-restore-check.cjs', args: ['--mutant=overwrite'], expect: 'fail', cost: 30, cls: 'candidate-simulation (mutant: reinstall replaces the player revision)' },
  { id: 'legacy-restore-mutant-latelost', file: 'guided-legacy-restore-check.cjs', args: ['--mutant=latelost'], expect: 'fail', cost: 30, cls: 'candidate-simulation (mutant: reinstalled belt programs not late)' },
  { id: 'legacy-restore-mutant-nocarry', file: 'guided-legacy-restore-check.cjs', args: ['--mutant=nocarry'], expect: 'fail', cost: 30, cls: 'candidate-simulation (mutant: late flag not carried over on restore)' },
  { id: 'level-lift-walk', file: 'guided-level-lift-walk-check.cjs', cost: 39, budget: 170, cls: 'geometry/grid proof' },
  { id: 'level-lift-walk-mutant-hole', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=hole'], expect: 'fail', cost: 22, budget: 90, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-opendoor', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=opendoor'], expect: 'fail', cost: 9, budget: 90, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-norestore', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=norestore'], expect: 'fail', cost: 30, budget: 90, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-nocall', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=nocall'], expect: 'fail', cost: 18, budget: 90, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-nolabels', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=nolabels'], expect: 'fail', cost: 8, budget: 90, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-oldground', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=oldground'], expect: 'fail', cost: 38, budget: 90, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-polishleaf', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=polishleaf'], expect: 'fail', cost: 15, budget: 90, cls: 'geometry/grid proof (mutant, A9 render data)' },
  { id: 'level-lift-walk-mutant-flatliner', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=flatliner'], expect: 'fail', cost: 15, budget: 90, cls: 'geometry/grid proof (mutant, A9 render data)' },
  { id: 'level-lift-walk-mutant-buffer', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=buffer'], expect: 'fail', cost: 15, budget: 90, cls: 'geometry/grid proof (mutant, A9 render data)' },
  { id: 'level-lift-walk-mutant-bufferhigh', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=bufferhigh'], expect: 'fail', cost: 6, budget: 90, cls: 'geometry/grid proof (mutant, A9 render data)' },
  { id: 'lift-restore', file: 'guided-lift-restore-check.cjs', cost: 57, cls: 'candidate-simulation (C-033 spoke A and central lift mid-ride save/restore, RC16-shaders-6)' },
  { id: 'lift-restore-mutant-detach', file: 'guided-lift-restore-check.cjs', args: ['--mutate=detach'], expect: 'fail', cost: 50, cls: 'candidate-simulation (mutant)' },
  { id: 'lift-restore-mutant-nopose', file: 'guided-lift-restore-check.cjs', args: ['--mutate=nopose'], expect: 'fail', cost: 50, cls: 'candidate-simulation (mutant)' },
  { id: 'breaker-links', file: 'guided-breaker-links-check.cjs', cost: 340, cls: 'candidate-simulation (E-025, with mutant)' },
  { id: 'wall-label', file: 'guided-wall-label-check.cjs', args: ['--all'], cost: 85, cls: 'geometry/grid proof (G18/H15/A59 audit, all mounts: wall, board, beam, post)' },
  { id: 'wall-label-mutant-resolver-off', file: 'guided-wall-label-check.cjs', args: ['--mutant=resolver-off'], expect: 'fail', cost: 30, cls: 'geometry/grid proof (mutant: A59 wall resolver off)' },
  { id: 'wall-label-mutant-hidden-blind', file: 'guided-wall-label-check.cjs', args: ['--mutant=hidden-blind'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: hidden-channel rays blind; rm-F5 self test)' },
  { id: 'wall-label-mutant-near-all', file: 'guided-wall-label-check.cjs', args: ['--mutant=near-all'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: near eyes for every plate class; E-032 rule test)' },
  { id: 'wall-label-mutant-wallclear-false', file: 'guided-wall-label-check.cjs', args: ['--mutant=wallclear-false'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: every placement records wallClear false; rm-F4/rm-P1)' },
  { id: 'wall-label-mutant-console-fallback', file: 'guided-wall-label-check.cjs', args: ['--mutant=console-fallback'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: no console spot fits, fallback of choose(); rm-P1)' },
  { id: 'wall-label-mutant-no-door-gap', file: 'guided-wall-label-check.cjs', args: ['--mutant=no-door-gap'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: cabinet rows back in front of room doors; E-032 room-inside plates)' },
  { id: 'wall-label-mutant-dp-font-12', file: 'guided-wall-label-check.cjs', args: ['--mutant=dp-font-12', '--ring-only'], expect: 'fail', cost: 70, cls: 'geometry/grid proof (mutant: dP plate captions 12 px)' },
  { id: 'wall-label-mutant-partial-blind', file: 'guided-wall-label-check.cjs', args: ['--mutant=partial-blind', '--ring-only'], expect: 'fail', cost: 70, cls: 'geometry/grid proof (mutant: partial-visibility tier blind)' },
  { id: 'lane-arrows', file: 'guided-lane-arrows-check.cjs', cost: 127, cls: 'geometry/grid proof (headless ring; chevrons, belt unit lookup, phase, 4 builds)' },
  { id: 'route-lines', file: 'guided-route-lines-check.cjs', cost: 158, cls: 'geometry/grid proof (headless ring; route lines beside belts, decals, hall lines, gate capsule)' },
  { id: 'hall-sync', file: 'guided-hall-sync-check.cjs', cost: 33, cls: 'geometry/grid proof (headless ship)' },
  { id: 'label-overlap', file: 'guided-label-overlap-check.cjs', cost: 32, cls: 'geometry/grid proof' },
  { id: 'facade-plate', file: 'guided-facade-plate-check.cjs', cost: 36, cls: 'geometry/grid proof (facade board vs canopy sight lines)' },
  { id: 'facade-plate-mutant-wall', file: 'guided-facade-plate-check.cjs', args: ['--mutate=wall'], expect: 'fail', cost: 46, cls: 'geometry/grid proof (mutant: board back on the wall)' },
  { id: 'facade-plate-mutant-behind', file: 'guided-facade-plate-check.cjs', args: ['--mutate=behind'], expect: 'fail', cost: 46, cls: 'geometry/grid proof (mutant: board pulled back onto the canopy roof)' },
  { id: 'facade-plate-mutant-nocanopy', file: 'guided-facade-plate-check.cjs', args: ['--mutate=nocanopy'], expect: 'fail', cost: 46, cls: 'geometry/grid proof (mutant: canopy not registered)' },
  { id: 'arch-walk', file: 'guided-arch-walk-check.cjs', cost: 38, cls: 'geometry/grid proof (A30 rib/archway style, gate.jam)' },
  { id: 'arch-walk-mutant-jam-open', file: 'guided-arch-walk-check.cjs', args: ['--mutate=jam-open'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: jammed leaf reads open whatever its position)' },
  { id: 'arch-walk-mutant-leaf-ignores-jam', file: 'guided-arch-walk-check.cjs', args: ['--mutate=leaf-ignores-jam'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: leaf planner ignores the jam)' },
  { id: 'arch-walk-mutant-rib-step', file: 'guided-arch-walk-check.cjs', args: ['--mutate=rib-step'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: rib spacing 5 m instead of 6 m)' },
  { id: 'arch-walk-mutant-rib-drop', file: 'guided-arch-walk-check.cjs', args: ['--mutate=rib-drop'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: one hall rib missing per wing without door or stair)' },
  { id: 'arch-walk-mutant-rib-offgrid', file: 'guided-arch-walk-check.cjs', args: ['--mutate=rib-offgrid'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: ribs off the 6 m grid)' },
  { id: 'arch-walk-mutant-arch-narrow', file: 'guided-arch-walk-check.cjs', args: ['--mutate=arch-narrow'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: archway narrowed to 1.2 m of opening)' },
  { id: 'service-groups', file: 'guided-service-groups-check.cjs', cost: 35, cls: 'geometry/grid proof' },
  { id: 'regress', file: 'guided-regress-check.cjs', cost: 47, cls: 'candidate-simulation (one seed)' },
  { id: 'regress-2seeds', file: 'guided-regress-check.cjs', args: ['--seeds', '731,4242'], cost: 96, cls: 'candidate-simulation (two seeds)', optIn: true },
  { id: 'routes', file: 'guided-routes-check.cjs', cost: 183, cls: 'geometry/grid proof (default legs)' },
  { id: 'routes-homecore', file: 'guided-routes-check.cjs', args: ['homecore'], cost: 14, cls: 'geometry/grid proof' },
  { id: 'routes-speed', file: 'guided-routes-check.cjs', args: ['speed'], cost: 40, cls: 'geometry/grid proof (14 m/s, both directions, margin floor)' },
  { id: 'routes-power', file: 'guided-routes-check.cjs', args: ['power'], cost: 12, cls: 'geometry/grid proof', fast: true },
  { id: 'routes-negative', file: 'guided-routes-check.cjs', args: ['negative'], cost: 35, cls: 'geometry/grid proof' },
  { id: 'routes-register', file: 'guided-routes-check.cjs', args: ['register'], cost: 1, cls: 'candidate-simulation', fast: true },
  { id: 'routes-persist', file: 'guided-routes-check.cjs', args: ['persist'], cost: 2, cls: 'candidate-simulation', fast: true },
  { id: 'routes-release', file: 'guided-routes-check.cjs', args: ['release'], cost: 66, cls: 'geometry/grid proof (gate release)' },
  { id: 'routes-release-semantics', file: 'guided-routes-check.cjs', args: ['release', 'semantics'], cost: 4, cls: 'candidate-simulation (E-026 release semantics)', fast: true },
  { id: 'routes-release-semantics-mutants', file: 'guided-routes-check.cjs', args: ['release', 'semantics', 'mutants'], cost: 17, cls: 'candidate-simulation (E-026 mutants, each must be caught)' },
  { id: 'routes-release-guards-mutants', file: 'guided-routes-check.cjs', args: ['release', 'guards', 'mutants'], cost: 30, cls: 'candidate-simulation (E-026 enclosed-cell guard mutants handler, powered, panel-guard; exit 0 = all caught)' },
  { id: 'routes-homecore-mutant-instant-car', file: 'guided-routes-check.cjs', args: ['homecore', 'lift', 'mutant:instant-car'], expect: 'fail', cost: 11, cls: 'geometry/grid proof (mutant: Home Core lift car arrives instantly)' },
  { id: 'routes-homecore-mutant-landing-door', file: 'guided-routes-check.cjs', args: ['homecore', 'lift', 'mutant:landing-door'], expect: 'fail', cost: 11, cls: 'geometry/grid proof (mutant: Home Core lift landing door ignored)' },
  { id: 'routes-homecore-mutant-noclose', file: 'guided-routes-check.cjs', args: ['homecore', 'trip', 'mutant:noclose'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant: breaker CLOSE pushbutton dropped, no fixture reset)' },
  { id: 'routes-mutant-ack-isolation', file: 'guided-routes-check.cjs', args: ['J02', 'mutant:ack-isolation'], expect: 'fail', cost: 8, cls: 'geometry/grid proof (mutant: gates sealed after the ACK, J02 must fail)' },
  { id: 'routes-mutant-wrong-turn-seal', file: 'guided-routes-check.cjs', args: ['J03', 'mutant:wrong-turn-seal'], expect: 'fail', cost: 34, cls: 'geometry/grid proof (mutant: gates sealed after the wrong turn, J03 back leg must fail)' },
  { id: 'routes-mutant-margin-floor', file: 'guided-routes-check.cjs', args: ['speed'], env: { GUIDED_MARGIN_FLOOR: '0.5' }, expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant: margin floor lowered below 1.5 m must fail)' },
  { id: 'routes-extra', file: 'guided-routes-check.cjs', args: ['extra'], cost: 125, cls: 'geometry/grid proof (extra legs)', optIn: true },
  { id: 'routes-speed22', file: 'guided-routes-check.cjs', args: ['speed22'], cost: 28, cls: 'geometry/grid proof (22 m/s = sprint on a powered belt, asserted: zero collisions, margin floor)' },
  { id: 'routes-speed22-mutant-reach-literal', file: 'guided-routes-check.cjs', args: ['speed22', 'mutant:reach-literal'], expect: 'fail', cost: 28, cls: 'geometry/grid proof (mutant: gate reach back to a literal)' },
  { id: 'routes-speed22-mutant-no-belt-drive', file: 'guided-routes-check.cjs', args: ['speed22', 'mutant:no-belt-drive'], expect: 'fail', cost: 28, cls: 'geometry/grid proof (mutant: floor drive removed)' },
  { id: 'routes-speed22-interlock', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock'], cost: 45, cls: 'geometry/grid proof (A49 at 22 m/s: healthy control, no power, membrane, jam, pressure; real plant state, real belt units)' },
  { id: 'routes-speed22-interlock-mutant-no-power', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:power', 'mutant:il-no-power'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: bndPowered always true)' },
  { id: 'routes-speed22-interlock-mutant-jam', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:jam', 'mutant:il-jam'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: jammed leaf moves)' },
  { id: 'routes-speed22-interlock-mutant-membrane', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:membrane', 'mutant:il-membrane'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: collider ignores the membrane)' },
  { id: 'routes-speed22-interlock-mutant-pressure', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:pressure', 'mutant:il-pressure'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: pressure refusal layers dropped)' },
  { id: 'routes-speed22-interlock-mutant-leak-cause', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:pressure', 'mutant:il-leak-cause'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: leak hold cause line lost)' },
  { id: 'routes-speed22-interlock-mutant-belt-leak-no-halt', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:pressure', 'mutant:il-belt-leak-no-halt'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: belts ignore the leak hold)' },
  { id: 'routes-speed22-interlock-mutant-follows-request', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:jam', 'mutant:il-follows-request'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: collider follows the request)' },
  { id: 'routes-speed22-interlock-mutant-no-cue', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:jam', 'mutant:il-no-cue'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: door-blocked cue off)' },
  { id: 'routes-speed22-interlock-mutant-belt-no-halt', file: 'guided-routes-check.cjs', args: ['speed22', 'interlock', 'variant:jam', 'mutant:il-belt-no-halt'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (A49 mutant: belts never halt before a refusing gate)' },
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
  { id: 'origins', file: 'guided-origins-check.cjs', cost: 3, cls: 'candidate-simulation (A32 origin enumeration, data-only fixtures)', fast: true },
  { id: 'origins-mutant-assoc', file: 'guided-origins-check.cjs', args: ['--mutate=assoc'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: assoc)' },
  { id: 'origins-mutant-slot-controller', file: 'guided-origins-check.cjs', args: ['--mutate=slot-controller'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: slot-controller)' },
  { id: 'origins-mutant-whitelist', file: 'guided-origins-check.cjs', args: ['--mutate=whitelist'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: whitelist)' },
  { id: 'origins-mutant-honesty', file: 'guided-origins-check.cjs', args: ['--mutate=honesty'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: honesty)' },
  { id: 'origins-mutant-robot-shape', file: 'guided-origins-check.cjs', args: ['--mutate=robot-shape'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: robot-shape)' },
  { id: 'origins-mutant-control-assoc', file: 'guided-origins-check.cjs', args: ['--mutate=control-assoc'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: control-assoc)' },
  { id: 'origins-mutant-work-drop', file: 'guided-origins-check.cjs', args: ['--mutate=work-drop'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: work-drop)' },
  { id: 'origins-mutant-literal', file: 'guided-origins-check.cjs', args: ['--mutate=literal'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: literal)' },
  { id: 'origins-mutant-fixture-incomplete', file: 'guided-origins-check.cjs', args: ['--mutate=fixture-incomplete'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: fixture-incomplete)' },
  { id: 'origins-mutant-new-view-file', file: 'guided-origins-check.cjs', args: ['--mutate=new-view-file'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: new-view-file)' },
  { id: 'matrix', file: 'guided-matrix-check.cjs', cost: 1, cls: 'static/source (evidence matrix)', fast: true },
  { id: 'matrix-mutant-unknown-check', file: 'guided-matrix-check.cjs', args: ['--mutate=unknown-check'], expect: 'fail', cost: 1, cls: 'static/source (mutant: unknown-check)', fast: true },
  { id: 'matrix-mutant-missing-id', file: 'guided-matrix-check.cjs', args: ['--mutate=missing-id'], expect: 'fail', cost: 1, cls: 'static/source (mutant: missing-id)', fast: true },
  { id: 'matrix-mutant-silent-gap', file: 'guided-matrix-check.cjs', args: ['--mutate=silent-gap'], expect: 'fail', cost: 1, cls: 'static/source (mutant: silent-gap)', fast: true },
  { id: 'matrix-mutant-bad-class', file: 'guided-matrix-check.cjs', args: ['--mutate=bad-class'], expect: 'fail', cost: 1, cls: 'static/source (mutant: bad-class)', fast: true },
  { id: 'matrix-mutant-missing-journal', file: 'guided-matrix-check.cjs', args: ['--mutate=missing-journal'], expect: 'fail', cost: 1, cls: 'static/source (mutant: missing-journal)', fast: true },
  { id: 'shader-lint', file: 'guided-shader-lint-check.cjs', cost: 2, cls: 'static/source (RC16-shaders-2: ANGLE/D3D11 shader rules over all GLSL templates)', fast: true },
  { id: 'shader-lint-selftest', file: 'guided-shader-lint-check.cjs', args: ['--self-test'], cost: 2, cls: 'static/source (healthy tree plus all 11 mutants and 2 accept probes in one run)' },
  { id: 'shader-lint-mutant-vs-shadow-direct', file: 'guided-shader-lint-check.cjs', args: ['--mutate=vs-shadow-direct'], expect: 'fail', cost: 2, cls: 'static/source (mutant: vs-shadow-direct)' },
  { id: 'shader-lint-mutant-vs-shadow-call', file: 'guided-shader-lint-check.cjs', args: ['--mutate=vs-shadow-call'], expect: 'fail', cost: 2, cls: 'static/source (mutant: vs-shadow-call)' },
  { id: 'shader-lint-mutant-vs-shadow-wrapper', file: 'guided-shader-lint-check.cjs', args: ['--mutate=vs-shadow-wrapper'], expect: 'fail', cost: 2, cls: 'static/source (mutant: vs-shadow-wrapper)' },
  { id: 'shader-lint-mutant-loop-zero-missing', file: 'guided-shader-lint-check.cjs', args: ['--mutate=loop-zero-missing'], expect: 'fail', cost: 2, cls: 'static/source (mutant: loop-zero-missing)' },
  { id: 'shader-lint-mutant-loop-start-variable', file: 'guided-shader-lint-check.cjs', args: ['--mutate=loop-start-variable'], expect: 'fail', cost: 2, cls: 'static/source (mutant: loop-start-variable)' },
  { id: 'shader-lint-mutant-index-runtime', file: 'guided-shader-lint-check.cjs', args: ['--mutate=index-runtime'], expect: 'fail', cost: 2, cls: 'static/source (mutant: index-runtime)' },
  { id: 'shader-lint-mutant-index-loop-zero', file: 'guided-shader-lint-check.cjs', args: ['--mutate=index-loop-zero'], expect: 'fail', cost: 2, cls: 'static/source (mutant: index-loop-zero)' },
  { id: 'shader-lint-mutant-index-new-allowlisted-array', file: 'guided-shader-lint-check.cjs', args: ['--mutate=index-new-allowlisted-array'], expect: 'fail', cost: 2, cls: 'static/source (mutant: index-new-allowlisted-array)' },
  { id: 'shader-lint-mutant-index-template-opaque', file: 'guided-shader-lint-check.cjs', args: ['--mutate=index-template-opaque'], expect: 'fail', cost: 2, cls: 'static/source (mutant: index-template-opaque)' },
  { id: 'shader-lint-mutant-index-template-call', file: 'guided-shader-lint-check.cjs', args: ['--mutate=index-template-call'], expect: 'fail', cost: 2, cls: 'static/source (mutant: index-template-call)' },
  { id: 'shader-lint-mutant-index-template-named-dynamic', file: 'guided-shader-lint-check.cjs', args: ['--mutate=index-template-named-dynamic'], expect: 'fail', cost: 2, cls: 'static/source (mutant: index-template-named-dynamic)' },
  { id: 'shader-equiv', file: 'guided-shader-equiv-check.cjs', cost: 1, cls: 'static/source (RC17-shader-1: areaLight constant select vs uAreaLight[i >> 2][i & 3], 17 cases)', fast: true },
  { id: 'shader-equiv-selftest', file: 'guided-shader-equiv-check.cjs', args: ['--self-test'], cost: 1, cls: 'static/source (healthy tree plus 8 mutants in one run)' },
  { id: 'shader-equiv-mutant-runtime-index', file: 'guided-shader-equiv-check.cjs', args: ['--mutate=runtime-index'], expect: 'fail', cost: 1, cls: 'static/source (mutant: runtime-index)' },
  { id: 'shader-equiv-mutant-wrong-index-mid', file: 'guided-shader-equiv-check.cjs', args: ['--mutate=wrong-index-mid'], expect: 'fail', cost: 1, cls: 'static/source (mutant: wrong-index-mid)' },
  { id: 'shader-equiv-mutant-wrong-index-last', file: 'guided-shader-equiv-check.cjs', args: ['--mutate=wrong-index-last'], expect: 'fail', cost: 1, cls: 'static/source (mutant: wrong-index-last)' },
  { id: 'shader-equiv-mutant-boundary-off-high', file: 'guided-shader-equiv-check.cjs', args: ['--mutate=boundary-off-high'], expect: 'fail', cost: 1, cls: 'static/source (mutant: boundary-off-high)' },
  { id: 'shader-equiv-mutant-boundary-off-low', file: 'guided-shader-equiv-check.cjs', args: ['--mutate=boundary-off-low'], expect: 'fail', cost: 1, cls: 'static/source (mutant: boundary-off-low)' },
  { id: 'shader-equiv-mutant-boundary-off-last', file: 'guided-shader-equiv-check.cjs', args: ['--mutate=boundary-off-last'], expect: 'fail', cost: 1, cls: 'static/source (mutant: boundary-off-last)' },
  { id: 'shader-equiv-mutant-out-of-range-index', file: 'guided-shader-equiv-check.cjs', args: ['--mutate=out-of-range-index'], expect: 'fail', cost: 1, cls: 'static/source (mutant: out-of-range-index)' },
  { id: 'shader-equiv-mutant-component-swap', file: 'guided-shader-equiv-check.cjs', args: ['--mutate=component-swap'], expect: 'fail', cost: 1, cls: 'static/source (mutant: component-swap)' },
  { id: 'opening-baseline', file: 'guided-opening-baseline-check.cjs', cost: 91, cls: 'candidate-simulation (C-001 AC3 state vs 98bc6f1 reference)' },
  { id: 'opening-baseline-mutant-stamp', file: 'guided-opening-baseline-check.cjs', args: ['--mutate=stamp'], expect: 'fail', cost: 7, cls: 'candidate-simulation (mutant: stamp)' },
  { id: 'opening-baseline-mutant-protected', file: 'guided-opening-baseline-check.cjs', args: ['--mutate=protected'], expect: 'fail', cost: 7, cls: 'candidate-simulation (mutant: protected)' },
  { id: 'first-cycle-stagger', file: 'guided-first-cycle-stagger-check.cjs', args: ['--no-mutants'], cost: 2, cls: 'candidate-simulation (C-001 AC3 fast guard: late equipment moves no sample time; 4 checks)', fast: true },
  { id: 'first-cycle-stagger-mutants', file: 'guided-first-cycle-stagger-check.cjs', args: ['--mutants-only'], cost: 8, cls: 'candidate-simulation (5 mutants, each must be caught)' },
  { id: 'opening-legs', file: 'guided-opening-legs-check.cjs', cost: 14, cls: 'candidate-simulation (J01-J03 simulation side, F-routes-2)' },
  { id: 'opening-legs-mutant-ack-clears', file: 'guided-opening-legs-check.cjs', args: ['--mutate=ack-clears'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: ack-clears)' },
  { id: 'opening-legs-mutant-resume-advances', file: 'guided-opening-legs-check.cjs', args: ['--mutate=resume-advances'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: resume-advances)' },
  { id: 'opening-legs-mutant-view-no-preroll', file: 'guided-opening-legs-check.cjs', args: ['--mutate=view-no-preroll'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: view-no-preroll)' },
  { id: 'opening-legs-mutant-story-no-advance', file: 'guided-opening-legs-check.cjs', args: ['--mutate=story-no-advance'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: story-no-advance)' },
  { id: 'first-frame', file: 'guided-first-frame-check.cjs', cost: 2, cls: 'candidate-simulation (C-012 first mirrored frame)', fast: true },
  { id: 'first-frame-mutant', file: 'guided-first-frame-check.cjs', args: ['--mutate=ready-on-pending'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: ready-on-pending)', fast: true },
  { id: 'belt-units', file: 'guided-belt-units-check.cjs', cost: 80, cls: 'geometry/grid proof (A46/A53 derived units vs real ring, with 5 mutants; obstacle/door sweep of the belt band and 24 exit runs)' },
  { id: 'belt-units-mutant-inject', file: 'guided-belt-units-check.cjs', args: ['--mutate=inject'], expect: 'fail', cost: 80, cls: 'geometry/grid proof (mutant: prop in one unit and one exit run)' },
  { id: 'belt-units-mutant-weak', file: 'guided-belt-units-check.cjs', args: ['--mutate=weak'], expect: 'fail', cost: 80, cls: 'geometry/grid proof (mutant: 1.0 m cells, 1.5 m band)' },
  { id: 'belt-sim', file: 'guided-belt-sim-check.cjs', args: ['--no-mutants'], cost: 5, cls: 'candidate-simulation (A50-A52 belt equipment, worker files)', fast: true },
  { id: 'belt-sim-mutants', file: 'guided-belt-sim-check.cjs', args: ['--mutants-only'], cost: 37, cls: 'candidate-simulation (7 mutants, each must be caught)' },
  { id: 'belt-stations', file: 'guided-belt-sim-check.cjs', args: ['--stations'], cost: 121, cls: 'geometry/grid proof (placed belt stations, with mutant)' },
  { id: 'belts-join', file: 'guided-belts-join-check.cjs', args: ['--no-mutants'], cost: 10, cls: 'candidate-simulation (worker -> host mirror -> lane skin and floor drive)' },
  { id: 'belts-join-mutants', file: 'guided-belts-join-check.cjs', args: ['--mutants-only'], cost: 70, cls: 'candidate-simulation (6 mutants, each must be caught)' },
  { id: 'belt-times', file: 'guided-belt-times-check.cjs', cost: 40, cls: 'geometry/grid proof (A54 leg times, belts powered vs unpowered, real capsule and floor drive)' },
  { id: 'belt-times-mutant-feed-zero', file: 'guided-belt-times-check.cjs', args: ['--mutate=feed-zero'], expect: 'fail', cost: 29, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-feed-reverse', file: 'guided-belt-times-check.cjs', args: ['--mutate=feed-reverse'], expect: 'fail', cost: 32, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-no-drive', file: 'guided-belt-times-check.cjs', args: ['--mutate=no-drive'], expect: 'fail', cost: 37, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-unpowered-moves', file: 'guided-belt-times-check.cjs', args: ['--mutate=unpowered-moves'], expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-gate-leaf-blocks', file: 'guided-belt-times-check.cjs', args: ['--mutate=gate-leaf-blocks'], expect: 'fail', cost: 28, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-feed-half', file: 'guided-belt-times-check.cjs', args: ['--mutate=feed-half'], expect: 'fail', cost: 30, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-feed-half-thermal', file: 'guided-belt-times-check.cjs', args: ['--mutate=feed-half-thermal'], expect: 'fail', cost: 23, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-stall-both', file: 'guided-belt-times-check.cjs', args: ['--mutate=stall-both'], expect: 'fail', cost: 11, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-ease-slow', file: 'guided-belt-times-check.cjs', args: ['--mutate=ease-slow'], expect: 'fail', cost: 11, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-walk-no-lateral', file: 'guided-belt-times-check.cjs', args: ['--mutate=walk-no-lateral'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'belt-times-mutant-joint-gap', file: 'guided-belt-times-check.cjs', args: ['--mutate=joint-gap'], expect: 'fail', cost: 4, cls: 'geometry/grid proof (mutant)' },
  { id: 'docs-render-all', file: 'guided-docs-render-all-check.cjs', cost: 1, cls: 'candidate-simulation (RC17-rc-1: every manual rendered under the strict DOM stub)', fast: true },
  { id: 'docs-render-all-mutant-flat1', file: 'guided-docs-render-all-check.cjs', env: { DOCRENDER_MUTANT: 'flat1' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant: flat1)' },
  { id: 'docs-render-all-mutant-stubloose', file: 'guided-docs-render-all-check.cjs', env: { DOCRENDER_MUTANT: 'stubloose' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant: stubloose)' },
  { id: 'docs-render-all-mutant-onlydefault', file: 'guided-docs-render-all-check.cjs', env: { DOCRENDER_MUTANT: 'onlydefault' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant: onlydefault)' },
  { id: 'route-anchors', file: 'guided-route-anchors-check.cjs', cost: 3, cls: 'candidate-simulation (route anchors, doors, ENTRY VIA)', fast: true },
  { id: 'route-anchors-mutant-record-sector-wrong', file: 'guided-route-anchors-check.cjs', args: ['--mutate=record-sector-wrong'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: record-sector-wrong)' },
  { id: 'route-anchors-mutant-register-via-renamed', file: 'guided-route-anchors-check.cjs', args: ['--mutate=register-via-renamed'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: register-via-renamed)' },
  { id: 'route-anchors-mutant-route-anchor-dropped', file: 'guided-route-anchors-check.cjs', args: ['--mutate=route-anchor-dropped'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: route-anchor-dropped)' },
  { id: 'route-anchors-mutant-route-anchor-in-wall', file: 'guided-route-anchors-check.cjs', args: ['--mutate=route-anchor-in-wall'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: route-anchor-in-wall)' },
  { id: 'ui-layout', file: 'guided-ui-layout-check.cjs', cost: 4, cls: 'candidate-simulation (stub DOM render, CSS cascade model)', fast: true },
  { id: 'ui-layout-mutant-list-margin', file: 'guided-ui-layout-check.cjs', args: ['--mutate=list-margin'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: list-margin)' },
  { id: 'ui-layout-mutant-list-right', file: 'guided-ui-layout-check.cjs', args: ['--mutate=list-right'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: list-right)' },
  { id: 'ui-layout-mutant-list-pad', file: 'guided-ui-layout-check.cjs', args: ['--mutate=list-pad'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: list-pad)' },
  { id: 'ui-layout-mutant-item-pad', file: 'guided-ui-layout-check.cjs', args: ['--mutate=item-pad'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: item-pad)' },
  { id: 'ui-layout-mutant-item-margin', file: 'guided-ui-layout-check.cjs', args: ['--mutate=item-margin'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: item-margin)' },
  { id: 'ui-layout-mutant-sub-pad', file: 'guided-ui-layout-check.cjs', args: ['--mutate=sub-pad'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: sub-pad)' },
  { id: 'ui-layout-mutant-list-sub-pad', file: 'guided-ui-layout-check.cjs', args: ['--mutate=list-sub-pad'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: list-sub-pad)' },
  { id: 'ui-layout-mutant-input-width', file: 'guided-ui-layout-check.cjs', args: ['--mutate=input-width'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: input-width)' },
  { id: 'ui-layout-mutant-body-margin', file: 'guided-ui-layout-check.cjs', args: ['--mutate=body-margin'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: body-margin)' },
  { id: 'ui-layout-mutant-placeholder-long', file: 'guided-ui-layout-check.cjs', args: ['--mutate=placeholder-long'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: placeholder-long)' },
  { id: 'ui-layout-mutant-head-key', file: 'guided-ui-layout-check.cjs', args: ['--mutate=head-key'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: head-key)' },
  { id: 'ui-layout-mutant-button-fade', file: 'guided-ui-layout-check.cjs', args: ['--mutate=button-fade'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: button-fade)' },
  { id: 'ui-layout-mutant-reveal-nomargin', file: 'guided-ui-layout-check.cjs', args: ['--mutate=reveal-nomargin'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: reveal-nomargin)' },
  { id: 'ui-layout-mutant-reveal-above', file: 'guided-ui-layout-check.cjs', args: ['--mutate=reveal-above'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: reveal-above)' },
  { id: 'ui-layout-mutant-reveal-below', file: 'guided-ui-layout-check.cjs', args: ['--mutate=reveal-below'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: reveal-below)' },
  { id: 'ui-layout-mutant-focus-nearest', file: 'guided-ui-layout-check.cjs', args: ['--mutate=focus-nearest'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: focus-nearest)' },
  { id: 'ui-layout-mutant-pick-noreveal', file: 'guided-ui-layout-check.cjs', args: ['--mutate=pick-noreveal'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: pick-noreveal)' },
  { id: 'ui-layout-mutant-head-codes', file: 'guided-ui-layout-check.cjs', args: ['--mutate=head-codes'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: head-codes)' },
  { id: 'ui-layout-mutant-owner-untitled', file: 'guided-ui-layout-check.cjs', args: ['--mutate=owner-untitled'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: owner-untitled)' },
  { id: 'ui-layout-mutant-id-nowbr', file: 'guided-ui-layout-check.cjs', args: ['--mutate=id-nowbr'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: id-nowbr)' },
  { id: 'ui-layout-mutant-id-wbr-late', file: 'guided-ui-layout-check.cjs', args: ['--mutate=id-wbr-late'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: id-wbr-late)' },
  { id: 'ui-layout-mutant-hud-prompt-high', file: 'guided-ui-layout-check.cjs', args: ['--mutate=hud-prompt-high'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: hud-prompt-high)' },
  { id: 'ui-layout-mutant-nbsp-dur', file: 'guided-ui-layout-check.cjs', args: ['--mutate=nbsp-dur'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: nbsp-dur)' },
  { id: 'ui-layout-mutant-nbsp-age', file: 'guided-ui-layout-check.cjs', args: ['--mutate=nbsp-age'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: nbsp-age)' },
  { id: 'ui-layout-mutant-row-anywhere', file: 'guided-ui-layout-check.cjs', args: ['--mutate=row-anywhere'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: row-anywhere)' },
  { id: 'ui-layout-mutant-strip-wrap', file: 'guided-ui-layout-check.cjs', args: ['--mutate=strip-wrap'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: strip-wrap)' },
  { id: 'ui-layout-mutant-strip-hint', file: 'guided-ui-layout-check.cjs', args: ['--mutate=strip-hint'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: strip-hint)' },
  { id: 'ui-layout-mutant-hist-unavailable', file: 'guided-ui-layout-check.cjs', args: ['--mutate=hist-unavailable'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: hist-unavailable)' },
  { id: 'old-save', file: 'guided-old-save-check.cjs', cost: 8, cls: 'candidate-simulation (genuine 98bc6f1/5ac612f save fixtures restored)' },
  { id: 'old-save-mutant-noupgrade', file: 'guided-old-save-check.cjs', args: ['--mutant=noupgrade'], expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant: noupgrade)' },
  { id: 'old-save-mutant-nosite86', file: 'guided-old-save-check.cjs', args: ['--mutant=nosite86'], expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant: nosite86)' },
  { id: 'old-save-mutant-noplantsite', file: 'guided-old-save-check.cjs', args: ['--mutant=noplantsite'], expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant: noplantsite)' },
  { id: 'old-save-mutant-revcompare', file: 'guided-old-save-check.cjs', args: ['--mutant=revcompare'], expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant: revcompare)' },
  { id: 'old-save-mutant-overwriteplayer', file: 'guided-old-save-check.cjs', args: ['--mutant=overwriteplayer'], expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant: overwriteplayer)' },
  { id: 'installer-guard', file: 'guided-installer-guard-check.cjs', cost: 2, cls: 'static/source (every .installer( call guarded; RC17-regress-1)' },
  { id: 'installer-guard-mutant-unguard', file: 'guided-installer-guard-check.cjs', args: ['--mutant=unguard'], expect: 'fail', cost: 2, cls: 'static/source (mutant: unguard)' },
  { id: 'installer-guard-mutant-unguard-content', file: 'guided-installer-guard-check.cjs', args: ['--mutant=unguard-content'], expect: 'fail', cost: 2, cls: 'static/source (mutant: unguard-content)' },
  { id: 'installer-guard-mutant-guard-after-call', file: 'guided-installer-guard-check.cjs', args: ['--mutant=guard-after-call'], expect: 'fail', cost: 2, cls: 'static/source (mutant: guard-after-call)' },
  { id: 'belt-slat-fade', file: 'guided-belt-slat-fade-check.cjs', cost: 2, cls: 'candidate-simulation (RC17-belts-slats-1 slat fade uniform and select)' },
  { id: 'belt-slat-fade-mutant-fade-ignores-dt', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=fade-ignores-dt'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: fade-ignores-dt)' },
  { id: 'belt-slat-fade-mutant-fade-always-1', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=fade-always-1'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: fade-always-1)' },
  { id: 'belt-slat-fade-mutant-fade-late-threshold', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=fade-late-threshold'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: fade-late-threshold)' },
  { id: 'belt-slat-fade-mutant-fade-early-threshold', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=fade-early-threshold'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: fade-early-threshold)' },
  { id: 'belt-slat-fade-mutant-fade-not-monotone', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=fade-not-monotone'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: fade-not-monotone)' },
  { id: 'belt-slat-fade-mutant-select-unit-offset', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=select-unit-offset'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: select-unit-offset)' },
  { id: 'belt-slat-fade-mutant-select-last-unit', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=select-last-unit'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: select-last-unit)' },
  { id: 'belt-slat-fade-mutant-select-dynamic-index', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=select-dynamic-index'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: select-dynamic-index)' },
  { id: 'belt-slat-fade-mutant-select-wrong-array', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=select-wrong-array'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: select-wrong-array)' },
  { id: 'belt-slat-fade-mutant-player-speed-ignored', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=player-speed-ignored'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: player-speed-ignored)' },
  { id: 'belt-slat-fade-mutant-player-sign-flipped', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=player-sign-flipped'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: player-sign-flipped)' },
  { id: 'belt-slat-fade-mutant-dir-ignored', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=dir-ignored'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: dir-ignored)' },
  { id: 'belt-slat-fade-mutant-nan-fade-unguarded', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=nan-fade-unguarded'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: nan-fade-unguarded)' },
  { id: 'belt-slat-fade-mutant-lane-fade-uninit', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=lane-fade-uninit'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: lane-fade-uninit)' },
  { id: 'belt-slat-fade-mutant-fade-slot-shifted', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=fade-slot-shifted'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: fade-slot-shifted)' },
  { id: 'belt-slat-fade-mutant-fade-scales-amount', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=fade-scales-amount'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: fade-scales-amount)' },
  { id: 'belt-slat-fade-mutant-shader-no-fade-groove', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=shader-no-fade-groove'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: shader-no-fade-groove)' },
  { id: 'belt-slat-fade-mutant-shader-wrong-mean', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=shader-wrong-mean'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: shader-wrong-mean)' },
  { id: 'belt-slat-fade-mutant-render-no-upload', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=render-no-upload'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: render-no-upload)' },
  { id: 'belt-slat-fade-mutant-render-small-ubo', file: 'guided-belt-slat-fade-check.cjs', args: ['--mutate=render-small-ubo'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: render-small-ubo)' },
  { id: 'gate-plate', file: 'guided-gate-plate-check.cjs', cost: 41, cls: 'geometry/grid proof (gate wall furniture: lamp vs legend plate, cabinet cue)' },
  { id: 'gate-plate-mutant-lamp-low', file: 'guided-gate-plate-check.cjs', args: ['--mutate=lamp-low'], expect: 'fail', cost: 41, cls: 'geometry/grid proof (mutant: lamp-low)' },
  { id: 'gate-plate-mutant-plate-wide', file: 'guided-gate-plate-check.cjs', args: ['--mutate=plate-wide'], expect: 'fail', cost: 41, cls: 'geometry/grid proof (mutant: plate-wide)' },
  { id: 'gate-plate-mutant-cabinet-front', file: 'guided-gate-plate-check.cjs', args: ['--mutate=cabinet-front'], expect: 'fail', cost: 31, cls: 'geometry/grid proof (mutant: cabinet-front)' },
  { id: 'gate-plate-mutant-nocue', file: 'guided-gate-plate-check.cjs', args: ['--mutate=nocue'], expect: 'fail', cost: 41, cls: 'geometry/grid proof (mutant: nocue)' },
  { id: 'gate-plate-mutant-tinyfoot', file: 'guided-gate-plate-check.cjs', args: ['--mutate=tinyfoot'], expect: 'fail', cost: 41, cls: 'geometry/grid proof (mutant: tinyfoot)' },
  { id: 'gate-plate-mutant-legend-half', file: 'guided-gate-plate-check.cjs', args: ['--mutate=legend-half'], expect: 'fail', cost: 41, cls: 'geometry/grid proof (mutant: legend-half)' },
  { id: 'gate-plate-mutant-em-unrecorded', file: 'guided-gate-plate-check.cjs', args: ['--mutate=em-unrecorded'], expect: 'fail', cost: 41, cls: 'geometry/grid proof (mutant: em-unrecorded)' },
  { id: 'gate-plate-mutant-negzero', file: 'guided-gate-plate-check.cjs', args: ['--mutate=negzero'], expect: 'fail', cost: 41, cls: 'geometry/grid proof (mutant: negzero)' },
  { id: 'gate-plate-mutant-dup-hull', file: 'guided-gate-plate-check.cjs', args: ['--mutate=dup-hull'], expect: 'fail', cost: 41, cls: 'geometry/grid proof (mutant: dup-hull)' },
  { id: 'wall-seam', file: 'guided-wall-seam-check.cjs', cost: 27, cls: 'geometry/grid proof (bxs chunk seams butt, no overlap wedge)' },
  { id: 'wall-seam-mutant-overlap', file: 'guided-wall-seam-check.cjs', args: ['--mutate=overlap'], expect: 'fail', cost: 27, cls: 'geometry/grid proof (mutant: overlap)' },
  { id: 'wall-seam-mutant-hexa-no-inward-assert', file: 'guided-wall-seam-check.cjs', args: ['--mutate=hexa-no-inward-assert'], expect: 'fail', cost: 27, cls: 'geometry/grid proof (mutant: hexa-no-inward-assert)' },
  { id: 'wall-seam-mutant-hexa-no-planar-assert', file: 'guided-wall-seam-check.cjs', args: ['--mutate=hexa-no-planar-assert'], expect: 'fail', cost: 27, cls: 'geometry/grid proof (mutant: hexa-no-planar-assert)' },
  { id: 'floor-layer', file: 'guided-floor-layer-check.cjs', cost: 24, cls: 'geometry/grid proof (route lines and floor-layer boxes lie above every covering box)' },
  { id: 'floor-layer-mutant-plinth', file: 'guided-floor-layer-check.cjs', args: ['--mutate=plinth'], expect: 'fail', cost: 30, cls: 'geometry/grid proof (mutant: plinth)' },
  { id: 'floor-layer-mutant-skirt-nogap', file: 'guided-floor-layer-check.cjs', args: ['--mutate=skirt-nogap'], expect: 'fail', cost: 30, cls: 'geometry/grid proof (mutant: skirt-nogap)' },
  { id: 'floor-layer-mutant-no-vestibule-kit', file: 'guided-floor-layer-check.cjs', args: ['--mutate=no-vestibule-kit'], expect: 'fail', cost: 30, cls: 'geometry/grid proof (mutant: no-vestibule-kit)' },
  { id: 'floor-layer-mutant-vestibule-tiny', file: 'guided-floor-layer-check.cjs', args: ['--mutate=vestibule-tiny'], expect: 'fail', cost: 30, cls: 'geometry/grid proof (mutant: vestibule-tiny)' },
  { id: 'prop-kit', file: 'guided-prop-kit-check.cjs', cost: 25, cls: 'geometry/grid proof (fabricator plate, lamp, seam; hanger rods end on beams; no flat black vents; plates name only ops units)' },
  { id: 'prop-kit-mutant-no-plate', file: 'guided-prop-kit-check.cjs', args: ['--mutate=no-plate'], expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant: no-plate)' },
  { id: 'prop-kit-mutant-no-lamp', file: 'guided-prop-kit-check.cjs', args: ['--mutate=no-lamp'], expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant: no-lamp)' },
  { id: 'prop-kit-mutant-no-seam', file: 'guided-prop-kit-check.cjs', args: ['--mutate=no-seam'], expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant: no-seam)' },
  { id: 'prop-kit-mutant-rods-off-beam', file: 'guided-prop-kit-check.cjs', args: ['--mutate=rods-off-beam'], expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant: rods-off-beam)' },
  { id: 'prop-kit-mutant-flat-vent', file: 'guided-prop-kit-check.cjs', args: ['--mutate=flat-vent'], expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant: flat-vent)' },
  { id: 'prop-kit-mutant-fab-b', file: 'guided-prop-kit-check.cjs', args: ['--mutate=fab-b'], expect: 'fail', cost: 40, cls: 'geometry/grid proof (mutant: fab-b)' },
  { id: 'render-bounds', file: 'guided-render-bounds-check.cjs', cost: 25, cls: 'geometry/grid proof (culling sphere contains every LOD vertex)' },
  { id: 'render-bounds-mutant-near-only', file: 'guided-render-bounds-check.cjs', args: ['--mutate=near-only'], expect: 'fail', cost: 20, cls: 'geometry/grid proof (mutant: near-only)' },
  { id: 'render-bounds-mutant-chunk-mid', file: 'guided-render-bounds-check.cjs', args: ['--mutate=chunk-mid'], expect: 'fail', cost: 20, cls: 'geometry/grid proof (mutant: chunk-mid)' },
  { id: 'lift-door', file: 'guided-lift-door-check.cjs', cost: 25, cls: 'geometry/grid proof (level-lift landing door kit: frame, indicator, lit call button; V-062)' },
  { id: 'lift-door-mutant-nojamb', file: 'guided-lift-door-check.cjs', args: ['--mutate=nojamb'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: nojamb)' },
  { id: 'lift-door-mutant-noheader', file: 'guided-lift-door-check.cjs', args: ['--mutate=noheader'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: noheader)' },
  { id: 'lift-door-mutant-nowindows', file: 'guided-lift-door-check.cjs', args: ['--mutate=nowindows'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: nowindows)' },
  { id: 'lift-door-mutant-nolabels', file: 'guided-lift-door-check.cjs', args: ['--mutate=nolabels'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: nolabels)' },
  { id: 'lift-door-mutant-small-plate', file: 'guided-lift-door-check.cjs', args: ['--mutate=small-plate'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: small-plate)' },
  { id: 'lift-door-mutant-nohalo', file: 'guided-lift-door-check.cjs', args: ['--mutate=nohalo'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: nohalo)' },
  { id: 'lift-door-mutant-hidden-lamp', file: 'guided-lift-door-check.cjs', args: ['--mutate=hidden-lamp'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: hidden-lamp)' },
  { id: 'clip-w', file: 'guided-clip-w-check.cjs', cost: 1, cls: 'candidate-simulation (Node, shader source evaluated: toClip moves w = 0 behind the eye; every world gl_Position via toClip; V-059)' },
  { id: 'clip-w-mutant-noguard', file: 'guided-clip-w-check.cjs', args: ['--mutate=noguard'], expect: 'fail', cost: 1, cls: 'candidate-simulation (Node, shader source evaluated; mutant: noguard)' },
  { id: 'clip-w-mutant-narrow', file: 'guided-clip-w-check.cjs', args: ['--mutate=narrow'], expect: 'fail', cost: 1, cls: 'candidate-simulation (Node, shader source evaluated; mutant: narrow)' },
  { id: 'clip-w-mutant-bypass', file: 'guided-clip-w-check.cjs', args: ['--mutate=bypass'], expect: 'fail', cost: 1, cls: 'candidate-simulation (Node, shader source evaluated; mutant: bypass)' },
  { id: 'tablet-link', file: 'guided-tablet-link-check.cjs', cost: 66, cls: 'candidate-simulation (tablet links without an injected list; landing call cone)' },
  { id: 'tablet-link-mutant-nocone', file: 'guided-tablet-link-check.cjs', args: ['--mutate=nocone'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: nocone)' },
  { id: 'tablet-link-mutant-widecone', file: 'guided-tablet-link-check.cjs', args: ['--mutate=widecone'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: widecone)' },
  { id: 'tablet-link-mutant-nocall', file: 'guided-tablet-link-check.cjs', args: ['--mutate=nocall'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: nocall)' },
  { id: 'plate-mount', file: 'guided-plate-mount-check.cjs', cost: 35, cls: 'geometry/grid proof (panel headers, plate mounts, sight lines)' },
  { id: 'plate-mount-mutant-no-panel-header', file: 'guided-plate-mount-check.cjs', args: ['--mutate=no-panel-header'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: no-panel-header)' },
  { id: 'plate-mount-mutant-noposts', file: 'guided-plate-mount-check.cjs', args: ['--mutate=noposts'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: noposts)' },
  { id: 'plate-mount-mutant-tiny-line', file: 'guided-plate-mount-check.cjs', args: ['--mutate=tiny-line'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: tiny-line)' },
  { id: 'plate-mount-mutant-one-sided', file: 'guided-plate-mount-check.cjs', args: ['--mutate=one-sided'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: one-sided)' },
  { id: 'plate-mount-mutant-no-sight', file: 'guided-plate-mount-check.cjs', args: ['--mutate=no-sight'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: no-sight)' },
  { id: 'plate-mount-mutant-dup-name', file: 'guided-plate-mount-check.cjs', args: ['--mutate=dup-name'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: dup-name)' },
  { id: 'plate-mount-mutant-stubs', file: 'guided-plate-mount-check.cjs', args: ['--mutate=stubs'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: stubs)' },
  { id: 'plate-mount-mutant-top-copy', file: 'guided-plate-mount-check.cjs', args: ['--mutate=top-copy'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: top-copy)' },
  { id: 'plate-mount-mutant-num-flush', file: 'guided-plate-mount-check.cjs', args: ['--mutate=num-flush'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: num-flush)' },
  { id: 'plate-mount-mutant-bare-lamp', file: 'guided-plate-mount-check.cjs', args: ['--mutate=bare-lamp'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: bare-lamp)' },
  { id: 'plate-mount-mutant-hot-lamp', file: 'guided-plate-mount-check.cjs', args: ['--mutate=hot-lamp'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: hot-lamp)' },
  { id: 'plate-mount-mutant-no-aim-ring', file: 'guided-plate-mount-check.cjs', args: ['--mutate=no-aim-ring'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: no-aim-ring)' },
  { id: 'plate-mount-mutant-ring-off-control', file: 'guided-plate-mount-check.cjs', args: ['--mutate=ring-off-control'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: ring-off-control)' },
  { id: 'plate-mount-mutant-legend-wide', file: 'guided-plate-mount-check.cjs', args: ['--mutate=legend-wide'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: legend-wide)' },
  { id: 'plate-mount-mutant-kit-tall', file: 'guided-plate-mount-check.cjs', args: ['--mutate=kit-tall'], expect: 'fail', cost: 35, cls: 'geometry/grid proof (mutant: kit-tall)' },
  { id: 'label-glyph', file: 'guided-label-glyph-check.cjs', cost: 38, cls: 'candidate-simulation (pixel font maps every drawn glyph)' },
  { id: 'label-glyph-mutant-noendash', file: 'guided-label-glyph-check.cjs', args: ['--mutate=noendash'], expect: 'fail', cost: 38, cls: 'candidate-simulation (mutant: noendash)' },
  { id: 'label-glyph-mutant-norecord', file: 'guided-label-glyph-check.cjs', args: ['--mutate=norecord'], expect: 'fail', cost: 38, cls: 'candidate-simulation (mutant: norecord)' },
  { id: 'grid-layout-mutant-table-anywhere', file: 'guided-grid-layout-check.cjs', args: ['--mutate=table-anywhere'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: table-anywhere)' },
  { id: 'entry-proof-mutant-holder-build-op-id', file: 'guided-entry-proof-check.cjs', args: ['--mutate=holder-build-op-id'], expect: 'fail', cost: 19, cls: 'candidate-simulation (mutant: holder-build-op-id)' },
  { id: 'entry-proof-mutant-holder-reserve-op-id', file: 'guided-entry-proof-check.cjs', args: ['--mutate=holder-reserve-op-id'], expect: 'fail', cost: 16, cls: 'candidate-simulation (mutant: holder-reserve-op-id)' },
  { id: 'entry-proof-mutant-holder-release-op-id', file: 'guided-entry-proof-check.cjs', args: ['--mutate=holder-release-op-id'], expect: 'fail', cost: 16, cls: 'candidate-simulation (mutant: holder-release-op-id)' },
  { id: 'entry-proof-mutant-holder-of-order', file: 'guided-entry-proof-check.cjs', args: ['--mutate=holder-of-order'], expect: 'fail', cost: 16, cls: 'candidate-simulation (mutant: holder-of-order)' },
  { id: 'entry-proof-mutant-errors-unlisted-rob-replace', file: 'guided-entry-proof-check.cjs', args: ['--mutate=errors-unlisted-rob-replace'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: errors-unlisted-rob-replace)' },
  { id: 'entry-proof-mutant-errors-unlisted-rob-inspect', file: 'guided-entry-proof-check.cjs', args: ['--mutate=errors-unlisted-rob-inspect'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: errors-unlisted-rob-inspect)' },
  { id: 'entry-proof-mutant-errors-unlisted-com-receive', file: 'guided-entry-proof-check.cjs', args: ['--mutate=errors-unlisted-com-receive'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: errors-unlisted-com-receive)' },
  { id: 'entry-proof-mutant-receive-fraction-weak', file: 'guided-entry-proof-check.cjs', args: ['--mutate=receive-fraction-weak'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: receive-fraction-weak)' },
  { id: 'entry-proof-mutant-receive-fraction-shape', file: 'guided-entry-proof-check.cjs', args: ['--mutate=receive-fraction-shape'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: receive-fraction-shape)' },
  { id: 'entry-proof-mutant-receive-proof-off', file: 'guided-entry-proof-check.cjs', args: ['--mutate=receive-proof-off'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: receive-proof-off)' },
  { id: 'entry-proof-mutant-receive-record-unchecked', file: 'guided-entry-proof-check.cjs', args: ['--mutate=receive-record-unchecked'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: receive-record-unchecked)' },
  { id: 'entry-proof-mutant-replace-proof-weak', file: 'guided-entry-proof-check.cjs', args: ['--mutate=replace-proof-weak'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: replace-proof-weak)' },
  { id: 'entry-proof-mutant-inspect-proof-weak', file: 'guided-entry-proof-check.cjs', args: ['--mutate=inspect-proof-weak'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: inspect-proof-weak)' },
  { id: 'entry-proof-mutant-inspect-record-unchecked', file: 'guided-entry-proof-check.cjs', args: ['--mutate=inspect-record-unchecked'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: inspect-record-unchecked)' },
  { id: 'facade-plate-mutant-noboard-one', file: 'guided-facade-plate-check.cjs', args: ['--mutate=noboard-one'], expect: 'fail', cost: 46, cls: 'geometry/grid proof (mutant: noboard-one)' },
  { id: 'facade-plate-mutant-literal', file: 'guided-facade-plate-check.cjs', args: ['--mutate=literal'], expect: 'fail', cost: 46, cls: 'geometry/grid proof (mutant: literal)' },
  { id: 'facade-plate-mutant-no-fascia', file: 'guided-facade-plate-check.cjs', args: ['--mutate=no-fascia'], expect: 'fail', cost: 46, cls: 'geometry/grid proof (mutant: no-fascia)' },
  { id: 'facade-plate-mutant-status-inside', file: 'guided-facade-plate-check.cjs', args: ['--mutate=status-inside'], expect: 'fail', cost: 46, cls: 'geometry/grid proof (mutant: status-inside)' },
  { id: 'work-mutant-water-no-unmet', file: 'guided-work-check.cjs', env: { WORK_MUTANT: 'water-no-unmet', WORK_ONLY: 'categories' }, expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: water-no-unmet)' },
  { id: 'work-mutant-water-wrong-control', file: 'guided-work-check.cjs', env: { WORK_MUTANT: 'water-wrong-control', WORK_ONLY: 'categories' }, expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: water-wrong-control)' },
  { id: 'work-mutant-slow-list', file: 'guided-work-check.cjs', env: { WORK_MUTANT: 'slow-list' }, expect: 'fail', cost: 8, cls: 'candidate-simulation (mutant: slow-list)' },
  { id: 'work-mutant-supply-no-dependents', file: 'guided-work-check.cjs', env: { WORK_MUTANT: 'supply-no-dependents', WORK_ONLY: 'supply' }, expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: supply-no-dependents)' },
  { id: 'work-mutant-supply-state-ignored', file: 'guided-work-check.cjs', env: { WORK_MUTANT: 'supply-state-ignored', WORK_ONLY: 'categories' }, expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: supply-state-ignored)' },
  { id: 'work-mutant-supply-link-chain', file: 'guided-work-check.cjs', env: { WORK_MUTANT: 'supply-link-chain', WORK_ONLY: 'categories' }, expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: supply-link-chain)' },
  { id: 'origins-mutant-belt-obs-drop', file: 'guided-origins-check.cjs', args: ['--mutate=belt-obs-drop'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: belt-obs-drop)' },
  { id: 'origins-mutant-belt-path-hole', file: 'guided-origins-check.cjs', args: ['--mutate=belt-path-hole'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: belt-path-hole)' },
  { id: 'origins-mutant-belt-trip-silent', file: 'guided-origins-check.cjs', args: ['--mutate=belt-trip-silent'], expect: 'fail', cost: 10, cls: 'candidate-simulation (mutant: belt-trip-silent)' },
  { id: 'loader', file: 'guided-loader-check.cjs', cost: 30, cls: 'candidate-simulation (RC17-L2: headless loaders throw on a runtime throw at load)' },
  { id: 'loader-mutant-ring-old-regex', file: 'guided-loader-check.cjs', args: ['--mutate=ring-old-regex'], expect: 'fail', cost: 18, cls: 'candidate-simulation (mutant: ring-old-regex)' },
  { id: 'loader-mutant-ship-old-regex', file: 'guided-loader-check.cjs', args: ['--mutate=ship-old-regex'], expect: 'fail', cost: 18, cls: 'candidate-simulation (mutant: ship-old-regex)' },
  { id: 'loader-mutant-swallow-log', file: 'guided-loader-check.cjs', args: ['--mutate=swallow-log'], expect: 'fail', cost: 18, cls: 'candidate-simulation (mutant: swallow-log)' },
  { id: 'comment', file: 'guided-comment-check.cjs', cost: 2, cls: 'static/source (rm17-C2: comments added since 4a41dcb follow the rule)' },
  { id: 'comment-mutant-unprefixed-banner-allowed', file: 'guided-comment-check.cjs', args: ['--mutate=unprefixed-banner-allowed'], expect: 'fail', cost: 2, cls: 'static/source (mutant: unprefixed-banner-allowed)' },
  { id: 'comment-mutant-multi-sentence-allowed', file: 'guided-comment-check.cjs', args: ['--mutate=multi-sentence-allowed'], expect: 'fail', cost: 2, cls: 'static/source (mutant: multi-sentence-allowed)' },
  { id: 'comment-mutant-separator-not-exempt', file: 'guided-comment-check.cjs', args: ['--mutate=separator-not-exempt'], expect: 'fail', cost: 2, cls: 'static/source (mutant: separator-not-exempt)' },
  { id: 'comment-mutant-baseline-ignored', file: 'guided-comment-check.cjs', args: ['--mutate=baseline-ignored'], expect: 'fail', cost: 2, cls: 'static/source (mutant: baseline-ignored)' },
  { id: 'mutant-contract', file: 'guided-mutant-contract-check.cjs', cost: 3, cls: 'static/source (no raw mkdtempSync or hand-written marker; mutant lists match the manifest)' },
  { id: 'mutant-contract-mutant-raw-mkdtemp-allowed', file: 'guided-mutant-contract-check.cjs', args: ['--mutate=raw-mkdtemp-allowed'], expect: 'fail', cost: 2, cls: 'static/source (mutant: raw-mkdtemp-allowed)' },
  { id: 'mutant-contract-mutant-hand-marker-allowed', file: 'guided-mutant-contract-check.cjs', args: ['--mutate=hand-marker-allowed'], expect: 'fail', cost: 2, cls: 'static/source (mutant: hand-marker-allowed)' },
  { id: 'mutant-contract-mutant-allowlist-everything', file: 'guided-mutant-contract-check.cjs', args: ['--mutate=allowlist-everything'], expect: 'fail', cost: 2, cls: 'static/source (mutant: allowlist-everything)' },
  { id: 'mutant-contract-mutant-list-one-way', file: 'guided-mutant-contract-check.cjs', args: ['--mutate=list-one-way'], expect: 'fail', cost: 2, cls: 'static/source (mutant: list-one-way)' },
  { id: 'mutant-contract-mutant-nolist-allowed', file: 'guided-mutant-contract-check.cjs', args: ['--mutate=nolist-allowed'], expect: 'fail', cost: 2, cls: 'static/source (mutant: nolist-allowed)' },
  // Note: Thread 021 entries (tooling): generated rows, costs are sequential single runs, see implement-tooling.md.
  { id: 'tablet-core', file: 'guided-tablet-core-check.cjs', cost: 2, cls: 'candidate-simulation (C-034/E-047 tablet core: bindings edited through the worker only, reach, procedure and automatic-program refusal)' },
  { id: 'tablet-core-mutant-nullauth', file: 'guided-tablet-core-check.cjs', args: ['--mutate=nullauth'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: nullauth)' },
  { id: 'tablet-core-mutant-nonprog', file: 'guided-tablet-core-check.cjs', args: ['--mutate=nonprog'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: nonprog)' },
  { id: 'tablet-core-mutant-noreach', file: 'guided-tablet-core-check.cjs', args: ['--mutate=noreach'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: noreach)' },
  { id: 'tablet-core-mutant-nochain', file: 'guided-tablet-core-check.cjs', args: ['--mutate=nochain'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: nochain)' },
  { id: 'tablet-core-mutant-procedure', file: 'guided-tablet-core-check.cjs', args: ['--mutate=procedure'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: procedure)' },
  { id: 'tablet-core-mutant-savedispatch', file: 'guided-tablet-core-check.cjs', args: ['--mutate=savedispatch'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: savedispatch)' },
  { id: 'tablet-core-mutant-retirefires', file: 'guided-tablet-core-check.cjs', args: ['--mutate=retirefires'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: retirefires)' },
  { id: 'tablet-core-mutant-reinstall', file: 'guided-tablet-core-check.cjs', args: ['--mutate=reinstall'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: reinstall)' },
  { id: 'tablet-core-mutant-nocaller', file: 'guided-tablet-core-check.cjs', args: ['--mutate=nocaller'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: nocaller)' },
  { id: 'tablet-core-mutant-kitbypass', file: 'guided-tablet-core-check.cjs', args: ['--mutate=kitbypass'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: kitbypass)' },
  { id: 'tablet-core-mutant-noalt', file: 'guided-tablet-core-check.cjs', args: ['--mutate=noalt'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: noalt)' },
  { id: 'tablet-core-mutant-nowhitelist', file: 'guided-tablet-core-check.cjs', args: ['--mutate=nowhitelist'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: nowhitelist)' },
  { id: 'tablet-edit', file: 'guided-tablet-edit-check.cjs', cost: 4, cls: 'candidate-simulation (G19 tablet editor render smoke on the real simulation: tabs, rail, drafts, wide mode, keys)', fast: true },
  { id: 'tablet-edit-mutant-kitbypass', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=kitbypass'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: kitbypass)' },
  { id: 'tablet-edit-mutant-noreach', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=noreach'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: noreach)' },
  { id: 'tablet-edit-mutant-qclose', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=qclose'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: qclose)' },
  { id: 'tablet-edit-mutant-escclose', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=escclose'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: escclose)' },
  { id: 'tablet-edit-mutant-confirm', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=confirm'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: confirm)' },
  { id: 'tablet-edit-mutant-rail', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=rail'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: rail)' },
  { id: 'tablet-edit-mutant-procedit', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=procedit'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: procedit)' },
  { id: 'tablet-edit-mutant-nowide', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=nowide'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: nowide)' },
  { id: 'tablet-edit-mutant-noaimed', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=noaimed'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: noaimed)' },
  { id: 'tablet-edit-mutant-nodrafts', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=nodrafts'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: nodrafts)' },
  { id: 'tablet-edit-mutant-nomigrate', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=nomigrate'], expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: nomigrate)' },
  { id: 'tablet-edit-mutant-dupedit', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=dupedit'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: dupedit)' },
  { id: 'tablet-edit-mutant-herecap', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=herecap'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: herecap)' },
  { id: 'tablet-edit-mutant-noheader', file: 'guided-tablet-edit-check.cjs', args: ['--mutate=noheader'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: noheader)' },
  { id: 'floor-decal', file: 'guided-floor-decal-check.cjs', cost: 44, cls: 'geometry/grid proof (headless ring: floor decals and lane fit, G22.4/G22.5/G22.7, V-062)' },
  { id: 'floor-decal-mutant-overlap', file: 'guided-floor-decal-check.cjs', env: { MUTANT: 'overlap' }, expect: 'fail', cost: 44, cls: 'candidate-simulation (mutant: overlap)' },
  { id: 'floor-decal-mutant-under-door', file: 'guided-floor-decal-check.cjs', env: { MUTANT: 'under-door' }, expect: 'fail', cost: 43, cls: 'candidate-simulation (mutant: under-door)' },
  { id: 'floor-decal-mutant-colour-word', file: 'guided-floor-decal-check.cjs', env: { MUTANT: 'colour-word' }, expect: 'fail', cost: 44, cls: 'candidate-simulation (mutant: colour-word)' },
  { id: 'floor-decal-mutant-mirrored', file: 'guided-floor-decal-check.cjs', env: { MUTANT: 'mirrored' }, expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: mirrored)' },
  { id: 'floor-decal-mutant-by-facility', file: 'guided-floor-decal-check.cjs', env: { MUTANT: 'by-facility' }, expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: by-facility)' },
  { id: 'floor-decal-mutant-pad-away', file: 'guided-floor-decal-check.cjs', env: { MUTANT: 'pad-away' }, expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: pad-away)' },
  { id: 'floor-decal-mutant-lane-wide', file: 'guided-floor-decal-check.cjs', env: { MUTANT: 'lane-wide' }, expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: lane-wide)' },
  { id: 'floor-decal-mutant-seam', file: 'guided-floor-decal-check.cjs', env: { MUTANT: 'seam' }, expect: 'fail', cost: 47, cls: 'candidate-simulation (mutant: seam)' },
  { id: 'sign-mount', file: 'guided-sign-mount-check.cjs', cost: 67, cls: 'geometry/grid proof (headless ship: sign and plate mounts, posts behind boards, G22.6, V-061)' },
  { id: 'sign-mount-mutant-no-frame', file: 'guided-sign-mount-check.cjs', args: ['--mutate=no-frame'], expect: 'fail', cost: 60, cls: 'geometry/grid proof (mutant: no-frame)' },
  { id: 'sign-mount-mutant-short-post', file: 'guided-sign-mount-check.cjs', args: ['--mutate=short-post'], expect: 'fail', cost: 60, cls: 'geometry/grid proof (mutant: short-post)' },
  { id: 'sign-mount-mutant-thin-rod', file: 'guided-sign-mount-check.cjs', args: ['--mutate=thin-rod'], expect: 'fail', cost: 60, cls: 'geometry/grid proof (mutant: thin-rod)' },
  { id: 'sign-mount-mutant-post-front', file: 'guided-sign-mount-check.cjs', args: ['--mutate=post-front'], expect: 'fail', cost: 63, cls: 'geometry/grid proof (mutant: post-front)' },
  { id: 'sign-mount-mutant-bracket-front', file: 'guided-sign-mount-check.cjs', args: ['--mutate=bracket-front'], expect: 'fail', cost: 70, cls: 'geometry/grid proof (mutant: bracket-front)' },
  { id: 'sign-mount-mutant-bare-lift', file: 'guided-sign-mount-check.cjs', args: ['--mutate=bare-lift'], expect: 'fail', cost: 59, cls: 'geometry/grid proof (mutant: bare-lift)' },
  { id: 'sign-mount-mutant-no-board-posts', file: 'guided-sign-mount-check.cjs', args: ['--mutate=no-board-posts'], expect: 'fail', cost: 59, cls: 'geometry/grid proof (mutant: no-board-posts)' },
  { id: 'wall-coplanar', file: 'guided-wall-coplanar-check.cjs', cost: 51, cls: 'geometry/grid proof (headless ring: no coplanar wall faces of different materials, RC20-rc-1, V-003)' },
  { id: 'wall-coplanar-mutant-rc20', file: 'guided-wall-coplanar-check.cjs', args: ['--mutate=rc20'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: rc20)' },
  { id: 'wall-coplanar-mutant-skin-ledge', file: 'guided-wall-coplanar-check.cjs', args: ['--mutate=skin-ledge'], expect: 'fail', cost: 45, cls: 'geometry/grid proof (mutant: skin-ledge)' },
  { id: 'wall-coplanar-mutant-lintel', file: 'guided-wall-coplanar-check.cjs', args: ['--mutate=lintel'], expect: 'fail', cost: 58, cls: 'geometry/grid proof (mutant: lintel)' },
  { id: 'wall-coplanar-mutant-v003', file: 'guided-wall-coplanar-check.cjs', args: ['--mutate=v003'], expect: 'fail', cost: 46, cls: 'geometry/grid proof (mutant: v003)' },
  { id: 'wall-coplanar-mutant-flush-mullion', file: 'guided-wall-coplanar-check.cjs', args: ['--mutate=flush-mullion'], expect: 'fail', cost: 58, cls: 'geometry/grid proof (mutant: flush-mullion)' },
  { id: 'screens', file: 'guided-screens-check.cjs', cost: 1, cls: 'candidate-simulation (G22.2 every screen layout bound to a live source with quality and time)' },
  { id: 'screens-mutant-no-source', file: 'guided-screens-check.cjs', args: ['--mutate=no-source'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: no-source)' },
  { id: 'screens-mutant-unregistered-box', file: 'guided-screens-check.cjs', args: ['--mutate=unregistered-box'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: unregistered-box)' },
  { id: 'screens-mutant-cabin-unbound', file: 'guided-screens-check.cjs', args: ['--mutate=cabin-unbound'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: cabin-unbound)' },
  { id: 'screens-mutant-bad-quality', file: 'guided-screens-check.cjs', args: ['--mutate=bad-quality'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: bad-quality)' },
  { id: 'controls-truth', file: 'guided-controls-truth-check.cjs', cost: 70, cls: 'candidate-simulation (G22.3 every listed control is registered and placed; no stale control id literal)' },
  { id: 'controls-truth-mutant-unplaced', file: 'guided-controls-truth-check.cjs', args: ['--mutate=unplaced'], expect: 'fail', cost: 117, cls: 'candidate-simulation (mutant: unplaced)' },
  { id: 'controls-truth-mutant-stale-literal', file: 'guided-controls-truth-check.cjs', args: ['--mutate=stale-literal'], expect: 'fail', cost: 120, cls: 'candidate-simulation (mutant: stale-literal)' },
  { id: 'controls-truth-mutant-stale-registry', file: 'guided-controls-truth-check.cjs', args: ['--mutate=stale-registry'], expect: 'fail', cost: 124, cls: 'candidate-simulation (mutant: stale-registry)' },
  { id: 'intro', file: 'guided-intro-check.cjs', cost: 1, cls: 'candidate-simulation (G22.1 intro place and flight end equal the spawn pose registry values)' },
  { id: 'intro-mutant-literal-room', file: 'guided-intro-check.cjs', args: ['--mutate=literal-room'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: literal-room)' },
  { id: 'intro-mutant-literal-sector', file: 'guided-intro-check.cjs', args: ['--mutate=literal-sector'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: literal-sector)' },
  { id: 'intro-mutant-end-elsewhere', file: 'guided-intro-check.cjs', args: ['--mutate=end-elsewhere'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: end-elsewhere)' },
  { id: 'intro-mutant-above-elsewhere', file: 'guided-intro-check.cjs', args: ['--mutate=above-elsewhere'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: above-elsewhere)' },
  { id: 'intro-mutant-caption-literal', file: 'guided-intro-check.cjs', args: ['--mutate=caption-literal'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: caption-literal)' },
  { id: 'nav', file: 'guided-nav-check.cjs', cost: 50, cls: 'candidate-simulation (G21.1-4/G21.8 navigation: link targets, Back, breadcrumbs, resolver, terminal save refusal)' },
  { id: 'nav-mutant-dead-id', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'dead-id' }, expect: 'fail', cost: 63, cls: 'candidate-simulation (mutant: dead-id)' },
  { id: 'nav-mutant-phantom-push', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'phantom-push' }, expect: 'fail', cost: 62, cls: 'candidate-simulation (mutant: phantom-push)' },
  { id: 'nav-mutant-no-restore', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'no-restore' }, expect: 'fail', cost: 63, cls: 'candidate-simulation (mutant: no-restore)' },
  { id: 'nav-mutant-whitelist', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'whitelist' }, expect: 'fail', cost: 75, cls: 'candidate-simulation (mutant: whitelist)' },
  { id: 'nav-mutant-no-continue', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'no-continue' }, expect: 'fail', cost: 67, cls: 'candidate-simulation (mutant: no-continue)' },
  { id: 'nav-mutant-execution-label', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'execution-label' }, expect: 'fail', cost: 62, cls: 'candidate-simulation (mutant: execution-label)' },
  { id: 'nav-mutant-save-open', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'save-open' }, expect: 'fail', cost: 79, cls: 'candidate-simulation (mutant: save-open)' },
  { id: 'nav-mutant-no-unplaced', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'no-unplaced' }, expect: 'fail', cost: 89, cls: 'candidate-simulation (mutant: no-unplaced)' },
  { id: 'nav-mutant-host-place', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'host-place' }, expect: 'fail', cost: 78, cls: 'candidate-simulation (mutant: host-place)' },
  { id: 'nav-mutant-shape-only', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'shape-only' }, expect: 'fail', cost: 71, cls: 'candidate-simulation (mutant: shape-only)' },
  { id: 'nav-mutant-status-squeeze', file: 'guided-nav-check.cjs', env: { NAV_MUTANT: 'status-squeeze' }, expect: 'fail', cost: 50, cls: 'candidate-simulation (mutant: status-squeeze)' },
  { id: 'strong', file: 'guided-strong-check.cjs', cost: 24, cls: 'candidate-simulation (G21.6 bold only through data-strong over every rendered view; attention words and budget)' },
  { id: 'strong-mutant-bold-sentence', file: 'guided-strong-check.cjs', env: { STRONG_MUTANT: 'bold-sentence' }, expect: 'fail', cost: 24, cls: 'candidate-simulation (mutant: bold-sentence)' },
  { id: 'strong-mutant-bold-id', file: 'guided-strong-check.cjs', env: { STRONG_MUTANT: 'bold-id' }, expect: 'fail', cost: 24, cls: 'candidate-simulation (mutant: bold-id)' },
  { id: 'strong-mutant-two-cells', file: 'guided-strong-check.cjs', env: { STRONG_MUTANT: 'two-cells' }, expect: 'fail', cost: 24, cls: 'candidate-simulation (mutant: two-cells)' },
  { id: 'strong-mutant-bad-reason', file: 'guided-strong-check.cjs', env: { STRONG_MUTANT: 'bad-reason' }, expect: 'fail', cost: 24, cls: 'candidate-simulation (mutant: bad-reason)' },
  { id: 'strong-mutant-bold-body', file: 'guided-strong-check.cjs', env: { STRONG_MUTANT: 'bold-body' }, expect: 'fail', cost: 24, cls: 'candidate-simulation (mutant: bold-body)' },
  { id: 'tab-distinct', file: 'guided-tab-distinct-check.cjs', cost: 25, cls: 'candidate-simulation (G21.7 no two tabs of a terminal print the same content; Records and Notices partition; unread mark)' },
  { id: 'tab-distinct-mutant-same-filter', file: 'guided-tab-distinct-check.cjs', env: { TABS_MUTANT: 'same-filter' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: same-filter)' },
  { id: 'tab-distinct-mutant-overlap', file: 'guided-tab-distinct-check.cjs', env: { TABS_MUTANT: 'overlap' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: overlap)' },
  { id: 'tab-distinct-mutant-old-label', file: 'guided-tab-distinct-check.cjs', env: { TABS_MUTANT: 'old-label' }, expect: 'fail', cost: 41, cls: 'candidate-simulation (mutant: old-label)' },
  { id: 'tab-distinct-mutant-no-board', file: 'guided-tab-distinct-check.cjs', env: { TABS_MUTANT: 'no-board' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: no-board)' },
  { id: 'tab-distinct-mutant-no-arrival', file: 'guided-tab-distinct-check.cjs', env: { TABS_MUTANT: 'no-arrival' }, expect: 'fail', cost: 41, cls: 'candidate-simulation (mutant: no-arrival)' },
  { id: 'tab-distinct-mutant-no-unread', file: 'guided-tab-distinct-check.cjs', env: { TABS_MUTANT: 'no-unread' }, expect: 'fail', cost: 41, cls: 'candidate-simulation (mutant: no-unread)' },
  { id: 'tab-distinct-mutant-no-mark-read', file: 'guided-tab-distinct-check.cjs', env: { TABS_MUTANT: 'no-mark-read' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: no-mark-read)' },
  { id: 'tab-distinct-mutant-no-persist-read', file: 'guided-tab-distinct-check.cjs', env: { TABS_MUTANT: 'no-persist-read' }, expect: 'fail', cost: 41, cls: 'candidate-simulation (mutant: no-persist-read)' },
  { id: 'work-card', file: 'guided-work-card-check.cjs', cost: 13, cls: 'candidate-simulation (G21.5 Work card: one Next line, Via refs, conditions in array order, failed rows keep conditions)' },
  { id: 'work-card-mutant-no-via', file: 'guided-work-card-check.cjs', env: { WCARD_MUTANT: 'no-via' }, expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: no-via)' },
  { id: 'work-card-mutant-next-plain', file: 'guided-work-card-check.cjs', env: { WCARD_MUTANT: 'next-plain' }, expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: next-plain)' },
  { id: 'work-card-mutant-cond-reverse', file: 'guided-work-card-check.cjs', env: { WCARD_MUTANT: 'cond-reverse' }, expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: cond-reverse)' },
  { id: 'work-card-mutant-cond-no-refs', file: 'guided-work-card-check.cjs', env: { WCARD_MUTANT: 'cond-no-refs' }, expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: cond-no-refs)' },
  { id: 'work-card-mutant-failed-hides', file: 'guided-work-card-check.cjs', env: { WCARD_MUTANT: 'failed-hides' }, expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: failed-hides)' },
  { id: 'work-card-mutant-status-all-bold', file: 'guided-work-card-check.cjs', env: { WCARD_MUTANT: 'status-all-bold' }, expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: status-all-bold)' },
  { id: 'work-card-mutant-patch-no-link', file: 'guided-work-card-check.cjs', env: { WCARD_MUTANT: 'patch-no-link' }, expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: patch-no-link)' },
  { id: 'work-card-mutant-patch-rewrites', file: 'guided-work-card-check.cjs', env: { WCARD_MUTANT: 'patch-rewrites' }, expect: 'fail', cost: 9, cls: 'candidate-simulation (mutant: patch-rewrites)' },
  { id: 'text-census', file: 'guided-text-census-check.cjs', cost: 26, cls: 'candidate-simulation (RC20-rc-3/4 every text node of every view: ids break only at points, number and unit stay together)' },
  { id: 'text-census-mutant-no-polish', file: 'guided-text-census-check.cjs', env: { CENSUS_MUTANT: 'no-polish' }, expect: 'fail', cost: 16, cls: 'candidate-simulation (mutant: no-polish)' },
  { id: 'text-census-mutant-no-wbr', file: 'guided-text-census-check.cjs', env: { CENSUS_MUTANT: 'no-wbr' }, expect: 'fail', cost: 16, cls: 'candidate-simulation (mutant: no-wbr)' },
  { id: 'text-census-mutant-no-nbsp', file: 'guided-text-census-check.cjs', env: { CENSUS_MUTANT: 'no-nbsp' }, expect: 'fail', cost: 16, cls: 'candidate-simulation (mutant: no-nbsp)' },
  { id: 'text-census-mutant-thermal-no-link', file: 'guided-text-census-check.cjs', env: { CENSUS_MUTANT: 'thermal-no-link' }, expect: 'fail', cost: 16, cls: 'candidate-simulation (mutant: thermal-no-link)' },
  { id: 'text-census-mutant-thermal-no-polish', file: 'guided-text-census-check.cjs', env: { CENSUS_MUTANT: 'thermal-no-polish' }, expect: 'fail', cost: 16, cls: 'candidate-simulation (mutant: thermal-no-polish)' },
  { id: 'work-boundary', file: 'guided-work-check.cjs', env: { WORK_ONLY: 'boundary' }, cost: 37, cls: 'candidate-simulation (G21.5 boundary supply dead end: door, airlock hatch and retrip guidance, 14 route boundaries)' },
  { id: 'work-boundary-mutant-executor-target', file: 'guided-work-check.cjs', env: { BOUNDARY_MUTANT: 'executor-target' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: executor-target)' },
  { id: 'work-boundary-mutant-aggregate-unexpanded', file: 'guided-work-check.cjs', env: { BOUNDARY_MUTANT: 'aggregate-unexpanded' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: aggregate-unexpanded)' },
  { id: 'work-boundary-mutant-lock-volume-supply', file: 'guided-work-check.cjs', env: { BOUNDARY_MUTANT: 'lock-volume-supply' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: lock-volume-supply)' },
  { id: 'work-boundary-mutant-failed-drop', file: 'guided-work-check.cjs', env: { BOUNDARY_MUTANT: 'failed-drop' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: failed-drop)' },
  { id: 'work-boundary-mutant-retrip-ignored', file: 'guided-work-check.cjs', env: { BOUNDARY_MUTANT: 'retrip-ignored' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: retrip-ignored)' },
  { id: 'work-boundary-mutant-airlock-port-key', file: 'guided-work-check.cjs', env: { BOUNDARY_MUTANT: 'airlock-port-key' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: airlock-port-key)' },
  { id: 'work-boundary-mutant-next-missing', file: 'guided-work-check.cjs', env: { BOUNDARY_MUTANT: 'next-missing' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: next-missing)' },
  { id: 'work-boundary-mutant-auto-next-tablet', file: 'guided-work-check.cjs', env: { BOUNDARY_MUTANT: 'auto-next-tablet' }, expect: 'fail', cost: 25, cls: 'candidate-simulation (mutant: auto-next-tablet)' },
  { id: 'deps-mutant-crawleronly', file: 'guided-deps-check.cjs', env: { DEPS_MUTANT: 'crawleronly' }, expect: 'fail', cost: 1, cls: 'candidate-simulation (mutant: crawleronly)', fast: true },
  { id: 'docs-mutant-phrase-sentence', file: 'guided-docs-check.cjs', env: { DOCPHRASE_MUTANT: 'sentence' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: phrase-sentence)' },
  { id: 'docs-mutant-phrase-listitem', file: 'guided-docs-check.cjs', env: { DOCPHRASE_MUTANT: 'listitem' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: phrase-listitem)' },
  { id: 'docs-mutant-phrase-cells', file: 'guided-docs-check.cjs', env: { DOCPHRASE_MUTANT: 'cells' }, expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: phrase-cells)' },
  { id: 'clip-w-mutant-t020', file: 'guided-clip-w-check.cjs', args: ['--mutate=t020'], expect: 'fail', cost: 1, cls: 'candidate-simulation (Node, shader source evaluated; mutant: t020)' },
  { id: 'clip-w-mutant-wide', file: 'guided-clip-w-check.cjs', args: ['--mutate=wide'], expect: 'fail', cost: 1, cls: 'candidate-simulation (Node, shader source evaluated; mutant: wide)' },
  { id: 'programs-grid-mutant-roedit', file: 'guided-programs-grid-check.cjs', env: { PGGRID_MUTANT: 'roedit' }, expect: 'fail', cost: 19, cls: 'candidate-simulation (mutant: roedit)' },
  // Note: end of the Thread 021 entries.
  // Note: Thread 022 entries (plain cost measured alone where the report says so; mutant cost = plain cost until measured).
  { id: 'analysis', file: 'guided-analysis-check.cjs', cost: 2, cls: 'candidate-simulation' },
  { id: 'analysis-mutant-thalia-hardcoded', file: 'guided-analysis-check.cjs', args: ['--mutate=thalia-hardcoded'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: thalia-hardcoded)' },
  { id: 'analysis-mutant-threshold-constant', file: 'guided-analysis-check.cjs', args: ['--mutate=threshold-constant'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: threshold-constant)' },
  { id: 'analysis-mutant-local-grade-releases', file: 'guided-analysis-check.cjs', args: ['--mutate=local-grade-releases'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: local-grade-releases)' },
  { id: 'analysis-mutant-evaluate-writes-source', file: 'guided-analysis-check.cjs', args: ['--mutate=evaluate-writes-source'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: evaluate-writes-source)' },
  { id: 'analysis-mutant-margin-wrong', file: 'guided-analysis-check.cjs', args: ['--mutate=margin-wrong'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: margin-wrong)' },
  { id: 'analysis-mutant-plan-id-always-required', file: 'guided-analysis-check.cjs', args: ['--mutate=plan-id-always-required'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: plan-id-always-required)' },
  { id: 'destination-register', file: 'guided-destination-register-check.cjs', cost: 3, cls: 'candidate-simulation' },
  { id: 'destination-register-mutant-room-renamed', file: 'guided-destination-register-check.cjs', args: ['--mutate=room-renamed'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: room-renamed)' },
  { id: 'destination-register-mutant-portal-label-dropped', file: 'guided-destination-register-check.cjs', args: ['--mutate=portal-label-dropped'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: portal-label-dropped)' },
  { id: 'destination-register-mutant-external-destination', file: 'guided-destination-register-check.cjs', args: ['--mutate=external-destination'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: external-destination)' },
  { id: 'destination-register-mutant-external-connection', file: 'guided-destination-register-check.cjs', args: ['--mutate=external-connection'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: external-connection)' },
  { id: 'destination-register-mutant-id-unknown', file: 'guided-destination-register-check.cjs', args: ['--mutate=id-unknown'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: id-unknown)' },
  { id: 'destination-register-mutant-sector-wrong', file: 'guided-destination-register-check.cjs', args: ['--mutate=sector-wrong'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: sector-wrong)' },
  { id: 'destination-register-mutant-roundtrip-dropped', file: 'guided-destination-register-check.cjs', args: ['--mutate=roundtrip-dropped'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: roundtrip-dropped)' },
  { id: 'destination-register-mutant-garden-dropped', file: 'guided-destination-register-check.cjs', args: ['--mutate=garden-dropped'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: garden-dropped)' },
  { id: 'destination-register-mutant-below-deck-without-via', file: 'guided-destination-register-check.cjs', args: ['--mutate=below-deck-without-via'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: below-deck-without-via)' },
  { id: 'destination-register-mutant-h-row-dropped', file: 'guided-destination-register-check.cjs', args: ['--mutate=h-row-dropped'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: h-row-dropped)' },
  { id: 'destination-register-mutant-h-gate-empty', file: 'guided-destination-register-check.cjs', args: ['--mutate=h-gate-empty'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: h-gate-empty)' },
  { id: 'destination-register-mutant-h-met-without-proof', file: 'guided-destination-register-check.cjs', args: ['--mutate=h-met-without-proof'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: h-met-without-proof)' },
  { id: 'destination-register-mutant-leg-without-connection', file: 'guided-destination-register-check.cjs', args: ['--mutate=leg-without-connection'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: leg-without-connection)' },
  { id: 'evaluate-readonly', file: 'guided-evaluate-readonly-check.cjs', cost: 7, cls: 'candidate-simulation' },
  { id: 'evaluate-readonly-mutant-evaluate-sets-release', file: 'guided-evaluate-readonly-check.cjs', args: ['--mutate=evaluate-sets-release'], expect: 'fail', cost: 7, cls: 'candidate-simulation (mutant: evaluate-sets-release)' },
  { id: 'evidence', file: 'guided-evidence-check.cjs', cost: 5, cls: 'candidate-simulation' },
  { id: 'evidence-mutant-packet-id-verdict', file: 'guided-evidence-check.cjs', args: ['--mutate=packet-id-verdict'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: packet-id-verdict)' },
  { id: 'evidence-mutant-copies-count-twice', file: 'guided-evidence-check.cjs', args: ['--mutate=copies-count-twice'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: copies-count-twice)' },
  { id: 'evidence-mutant-title-counts', file: 'guided-evidence-check.cjs', args: ['--mutate=title-counts'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: title-counts)' },
  { id: 'evidence-mutant-flag-counts', file: 'guided-evidence-check.cjs', args: ['--mutate=flag-counts'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: flag-counts)' },
  { id: 'evidence-mutant-evaluate-writes-source', file: 'guided-evidence-check.cjs', args: ['--mutate=evaluate-writes-source'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: evaluate-writes-source)' },
  { id: 'evidence-mutant-margin-wrong', file: 'guided-evidence-check.cjs', args: ['--mutate=margin-wrong'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: margin-wrong)' },
  { id: 'evidence-mutant-plan-id-always-required', file: 'guided-evidence-check.cjs', args: ['--mutate=plan-id-always-required'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: plan-id-always-required)' },
  { id: 'evidence-mutant-label-in-mechanism', file: 'guided-evidence-check.cjs', args: ['--mutate=label-in-mechanism'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: label-in-mechanism)' },
  { id: 'evidence-mutant-have-by-title', file: 'guided-evidence-check.cjs', args: ['--mutate=have-by-title'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: have-by-title)' },
  { id: 'evidence-mutant-duplicates-count', file: 'guided-evidence-check.cjs', args: ['--mutate=duplicates-count'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: duplicates-count)' },
  { id: 'evidence-mutant-flag-grants', file: 'guided-evidence-check.cjs', args: ['--mutate=flag-grants'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: flag-grants)' },
  { id: 'failure-honesty', file: 'guided-failure-honesty-check.cjs', cost: 5, cls: 'candidate-simulation' },
  { id: 'failure-honesty-mutant-qa-fail-keeps-inputs', file: 'guided-failure-honesty-check.cjs', args: ['--mutate=qa-fail-keeps-inputs'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: qa-fail-keeps-inputs)' },
  { id: 'failure-honesty-mutant-poor-plate-conclusive', file: 'guided-failure-honesty-check.cjs', args: ['--mutate=poor-plate-conclusive'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: poor-plate-conclusive)' },
  { id: 'failure-honesty-mutant-blocked-survey-success', file: 'guided-failure-honesty-check.cjs', args: ['--mutate=blocked-survey-success'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: blocked-survey-success)' },
  { id: 'failure-honesty-mutant-cause-random', file: 'guided-failure-honesty-check.cjs', args: ['--mutate=cause-random'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: cause-random)' },
  { id: 'failure-honesty-mutant-injection-lint-blind', file: 'guided-failure-honesty-check.cjs', args: ['--mutate=injection-lint-blind'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: injection-lint-blind)' },
  { id: 'failure-honesty-mutant-registry-drops-cause', file: 'guided-failure-honesty-check.cjs', args: ['--mutate=registry-drops-cause'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: registry-drops-cause)' },
  { id: 'failure-honesty-mutant-engine-poor-conclusive', file: 'guided-failure-honesty-check.cjs', args: ['--mutate=engine-poor-conclusive'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: engine-poor-conclusive)' },
  { id: 'failure-honesty-mutant-engine-qa-stocks-failed', file: 'guided-failure-honesty-check.cjs', args: ['--mutate=engine-qa-stocks-failed'], expect: 'fail', cost: 5, cls: 'candidate-simulation (mutant: engine-qa-stocks-failed)' },
  { id: 'forecast', file: 'guided-forecast-check.cjs', cost: 2, cls: 'candidate-simulation' },
  { id: 'forecast-mutant-forecast-from-local-schedule', file: 'guided-forecast-check.cjs', args: ['--mutate=forecast-from-local-schedule'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: forecast-from-local-schedule)' },
  { id: 'forecast-mutant-mutable-payload', file: 'guided-forecast-check.cjs', args: ['--mutate=mutable-payload'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: mutable-payload)' },
  { id: 'forecast-mutant-copy-changes-contentId-forecast', file: 'guided-forecast-check.cjs', args: ['--mutate=copy-changes-contentId-forecast'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: copy-changes-contentId-forecast)' },
  { id: 'forecast-mutant-late-accepted', file: 'guided-forecast-check.cjs', args: ['--mutate=late-accepted'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: late-accepted)' },
  { id: 'forecast-reach', file: 'guided-forecast-reach-check.cjs', cost: 3, cls: 'candidate-simulation' },
  { id: 'forecast-reach-mutant-comparison-needs-keep', file: 'guided-forecast-reach-check.cjs', args: ['--mutate=comparison-needs-keep'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: comparison-needs-keep)' },
  { id: 'forecast-reach-mutant-evaluate-writes-source-on-view', file: 'guided-forecast-reach-check.cjs', args: ['--mutate=evaluate-writes-source-on-view'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: evaluate-writes-source-on-view)' },
  { id: 'forecast-reach-mutant-pair-by-title', file: 'guided-forecast-reach-check.cjs', args: ['--mutate=pair-by-title'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: pair-by-title)' },
  { id: 'forecast-reach-mutant-eclipse-window-dropped', file: 'guided-forecast-reach-check.cjs', args: ['--mutate=eclipse-window-dropped'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: eclipse-window-dropped)' },
  { id: 'generality', file: 'guided-generality-check.cjs', cost: 3, cls: 'static/source' },
  { id: 'generality-mutant-story-rank', file: 'guided-generality-check.cjs', args: ['--mutate=story-rank'], expect: 'fail', cost: 3, cls: 'static/source (mutant: story-rank)' },
  { id: 'generality-mutant-literal-in-engine', file: 'guided-generality-check.cjs', args: ['--mutate=literal-in-engine'], expect: 'fail', cost: 3, cls: 'static/source (mutant: literal-in-engine)' },
  { id: 'generality-mutant-have-literal', file: 'guided-generality-check.cjs', args: ['--mutate=have-literal'], expect: 'fail', cost: 3, cls: 'static/source (mutant: have-literal)' },
  { id: 'generality-mutant-evidence-flag-verdict', file: 'guided-generality-check.cjs', args: ['--mutate=evidence-flag-verdict'], expect: 'fail', cost: 3, cls: 'static/source (mutant: evidence-flag-verdict)' },
  { id: 'generality-mutant-native-story-handler', file: 'guided-generality-check.cjs', args: ['--mutate=native-story-handler'], expect: 'fail', cost: 3, cls: 'static/source (mutant: native-story-handler)' },
  { id: 'generality-mutant-flag-write-in-evaluate', file: 'guided-generality-check.cjs', args: ['--mutate=flag-write-in-evaluate'], expect: 'fail', cost: 3, cls: 'static/source (mutant: flag-write-in-evaluate)' },
  { id: 'generality-mutant-rename-breaks', file: 'guided-generality-check.cjs', args: ['--mutate=rename-breaks'], expect: 'fail', cost: 3, cls: 'static/source (mutant: rename-breaks)' },
  { id: 'generality-mutant-new-engine-file', file: 'guided-generality-check.cjs', args: ['--mutate=new-engine-file'], expect: 'fail', cost: 3, cls: 'static/source (mutant: new-engine-file)' },
  { id: 'generality-mutant-unregistered-registry', file: 'guided-generality-check.cjs', args: ['--mutate=unregistered-registry'], expect: 'fail', cost: 3, cls: 'static/source (mutant: unregistered-registry)' },
  { id: 'generality-mutant-census-hole', file: 'guided-generality-check.cjs', args: ['--mutate=census-hole'], expect: 'fail', cost: 3, cls: 'static/source (mutant: census-hole)' },
  { id: 'generality-mutant-seeded-current-obs', file: 'guided-generality-check.cjs', args: ['--mutate=seeded-current-obs'], expect: 'fail', cost: 3, cls: 'static/source (mutant: seeded-current-obs)' },
  { id: 'generality-mutant-fixture-skipped', file: 'guided-generality-check.cjs', args: ['--mutate=fixture-skipped'], expect: 'fail', cost: 3, cls: 'static/source (mutant: fixture-skipped)' },
  { id: 'generality-mutant-counterfeit-label-wins', file: 'guided-generality-check.cjs', args: ['--mutate=counterfeit-label-wins'], expect: 'fail', cost: 3, cls: 'static/source (mutant: counterfeit-label-wins)' },
  { id: 'generality-mutant-counterfeit-title-wins', file: 'guided-generality-check.cjs', args: ['--mutate=counterfeit-title-wins'], expect: 'fail', cost: 3, cls: 'static/source (mutant: counterfeit-title-wins)' },
  { id: 'generality-mutant-fixture-name-sensitive', file: 'guided-generality-check.cjs', args: ['--mutate=fixture-name-sensitive'], expect: 'fail', cost: 3, cls: 'static/source (mutant: fixture-name-sensitive)' },
  { id: 'generality-mutant-rename-leak', file: 'guided-generality-check.cjs', args: ['--mutate=rename-leak'], expect: 'fail', cost: 3, cls: 'static/source (mutant: rename-leak)' },
  { id: 'generality-mutant-prefix-dispatch-upper', file: 'guided-generality-check.cjs', args: ['--mutate=prefix-dispatch-upper'], expect: 'fail', cost: 3, cls: 'static/source (mutant: prefix-dispatch-upper)' },
  { id: 'generality-mutant-scan-misses-new-file', file: 'guided-generality-check.cjs', args: ['--mutate=scan-misses-new-file'], expect: 'fail', cost: 3, cls: 'static/source (mutant: scan-misses-new-file)' },
  { id: 'generality-mutant-audit-category-hole', file: 'guided-generality-check.cjs', args: ['--mutate=audit-category-hole'], expect: 'fail', cost: 3, cls: 'static/source (mutant: audit-category-hole)' },
  { id: 'ident', file: 'guided-ident-check.cjs', cost: 2, cls: 'candidate-simulation' },
  { id: 'ident-mutant-unstable-id', file: 'guided-ident-check.cjs', args: ['--mutate=unstable-id'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: unstable-id)' },
  { id: 'ident-mutant-packet-id-leak', file: 'guided-ident-check.cjs', args: ['--mutate=packet-id-leak'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: packet-id-leak)' },
  { id: 'ident-mutant-reception-rewrites-producedAt', file: 'guided-ident-check.cjs', args: ['--mutate=reception-rewrites-producedAt'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: reception-rewrites-producedAt)' },
  { id: 'ident-mutant-receipts-in-content', file: 'guided-ident-check.cjs', args: ['--mutate=receipts-in-content'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: receipts-in-content)' },
  { id: 'ident-mutant-copy-changes-contentId', file: 'guided-ident-check.cjs', args: ['--mutate=copy-changes-contentId'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: copy-changes-contentId)' },
  { id: 'ident-mutant-old-save-unnormalised', file: 'guided-ident-check.cjs', args: ['--mutate=old-save-unnormalised'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: old-save-unnormalised)' },
  { id: 'ident-mutant-holders-persisted', file: 'guided-ident-check.cjs', args: ['--mutate=holders-persisted'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: holders-persisted)' },
  { id: 'ident-mutant-census-hole-hidden', file: 'guided-ident-check.cjs', args: ['--mutate=census-hole-hidden'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: census-hole-hidden)' },
  { id: 'interiors', file: 'guided-interiors-check.cjs', cost: 44, cls: 'geometry/grid proof' },
  { id: 'interiors-mutant-narrow-hall', file: 'guided-interiors-check.cjs', args: ['--mutate=narrow-hall'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: narrow-hall)' },
  { id: 'interiors-mutant-low-ceiling', file: 'guided-interiors-check.cjs', args: ['--mutate=low-ceiling'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: low-ceiling)' },
  { id: 'interiors-mutant-no-ribs', file: 'guided-interiors-check.cjs', args: ['--mutate=no-ribs'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: no-ribs)' },
  { id: 'interiors-mutant-rib-gap', file: 'guided-interiors-check.cjs', args: ['--mutate=rib-gap'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: rib-gap)' },
  { id: 'interiors-mutant-no-arch', file: 'guided-interiors-check.cjs', args: ['--mutate=no-arch'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: no-arch)' },
  { id: 'interiors-mutant-missing-egress-width', file: 'guided-interiors-check.cjs', args: ['--mutate=missing-egress-width'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: missing-egress-width)' },
  { id: 'interiors-mutant-unmapped-wing', file: 'guided-interiors-check.cjs', args: ['--mutate=unmapped-wing'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: unmapped-wing)' },
  { id: 'interiors-mutant-no-door', file: 'guided-interiors-check.cjs', args: ['--mutate=no-door'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: no-door)' },
  { id: 'interiors-mutant-narrow-arch', file: 'guided-interiors-check.cjs', args: ['--mutate=narrow-arch'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: narrow-arch)' },
  { id: 'interiors-mutant-blocked-arch', file: 'guided-interiors-check.cjs', args: ['--mutate=blocked-arch'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: blocked-arch)' },
  { id: 'interiors-mutant-low-core-ceiling', file: 'guided-interiors-check.cjs', args: ['--mutate=low-core-ceiling'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: low-core-ceiling)' },
  { id: 'interiors-mutant-no-sign', file: 'guided-interiors-check.cjs', args: ['--mutate=no-sign'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: no-sign)' },
  { id: 'interiors-mutant-tall-cab', file: 'guided-interiors-check.cjs', args: ['--mutate=tall-cab'], expect: 'fail', cost: 44, cls: 'geometry/grid proof (mutant: tall-cab)' },
  { id: 'interiors-walk', file: 'guided-interiors-walk-check.cjs', cost: 37, cls: 'geometry/grid proof' },
  { id: 'interiors-walk-mutant-blocked-arch', file: 'guided-interiors-walk-check.cjs', args: ['--mutate=blocked-arch'], expect: 'fail', cost: 37, cls: 'geometry/grid proof (mutant: blocked-arch)' },
  { id: 'interiors-walk-mutant-narrow-gap', file: 'guided-interiors-walk-check.cjs', args: ['--mutate=narrow-gap'], expect: 'fail', cost: 37, cls: 'geometry/grid proof (mutant: narrow-gap)' },
  { id: 'no-gate', file: 'guided-no-gate-check.cjs', cost: 14, cls: 'candidate-simulation' },
  { id: 'no-gate-mutant-door-reads-beats', file: 'guided-no-gate-check.cjs', args: ['--mutate=door-reads-beats'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: door-reads-beats)' },
  { id: 'no-gate-mutant-control-reads-have', file: 'guided-no-gate-check.cjs', args: ['--mutate=control-reads-have'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: control-reads-have)' },
  { id: 'no-gate-mutant-chapter-flag', file: 'guided-no-gate-check.cjs', args: ['--mutate=chapter-flag'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: chapter-flag)' },
  { id: 'no-gate-mutant-campaign-opens-gate', file: 'guided-no-gate-check.cjs', args: ['--mutate=campaign-opens-gate'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: campaign-opens-gate)' },
  { id: 'no-gate-mutant-campaign-setter', file: 'guided-no-gate-check.cjs', args: ['--mutate=campaign-setter'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: campaign-setter)' },
  { id: 'no-gate-mutant-control-gated-dynamic', file: 'guided-no-gate-check.cjs', args: ['--mutate=control-gated-dynamic'], expect: 'fail', cost: 14, cls: 'candidate-simulation (mutant: control-gated-dynamic)' },
  { id: 'outcome-display', file: 'guided-outcome-display-check.cjs', cost: 6, cls: 'candidate-simulation' },
  { id: 'outcome-display-mutant-display-from-flag', file: 'guided-outcome-display-check.cjs', args: ['--mutate=display-from-flag'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: display-from-flag)' },
  { id: 'outcome-display-mutant-display-hides-unavailable-reason', file: 'guided-outcome-display-check.cjs', args: ['--mutate=display-hides-unavailable-reason'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: display-hides-unavailable-reason)' },
  { id: 'outcome-display-mutant-display-writes-state', file: 'guided-outcome-display-check.cjs', args: ['--mutate=display-writes-state'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: display-writes-state)' },
  { id: 'outcome-display-mutant-label-by-title', file: 'guided-outcome-display-check.cjs', args: ['--mutate=label-by-title'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: label-by-title)' },
  { id: 'outcome-honesty', file: 'guided-outcome-honesty-check.cjs', cost: 4, cls: 'candidate-simulation' },
  { id: 'outcome-honesty-mutant-label-from-flag', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=label-from-flag'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: label-from-flag)' },
  { id: 'outcome-honesty-mutant-lost-evidence-counts', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=lost-evidence-counts'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: lost-evidence-counts)' },
  { id: 'outcome-honesty-mutant-counterfeit-title-counts', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=counterfeit-title-counts'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: counterfeit-title-counts)' },
  { id: 'outcome-honesty-mutant-copy-counts-twice', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=copy-counts-twice'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: copy-counts-twice)' },
  { id: 'outcome-honesty-mutant-restore-rewrites', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=restore-rewrites'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: restore-rewrites)' },
  { id: 'outcome-honesty-mutant-injection-lint-blind', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=injection-lint-blind'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: injection-lint-blind)' },
  { id: 'outcome-honesty-mutant-outcome-have-literal', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=outcome-have-literal'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: outcome-have-literal)' },
  { id: 'outcome-honesty-mutant-engine-flag-grants', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=engine-flag-grants'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: engine-flag-grants)' },
  { id: 'outcome-honesty-mutant-engine-restore-drops-run-end', file: 'guided-outcome-honesty-check.cjs', args: ['--mutate=engine-restore-drops-run-end'], expect: 'fail', cost: 4, cls: 'candidate-simulation (mutant: engine-restore-drops-run-end)' },
  { id: 'plan', file: 'guided-plan-check.cjs', cost: 15, cls: 'candidate-simulation' },
  { id: 'plan-mutant-regex-recognition', file: 'guided-plan-check.cjs', args: ['--mutate=regex-recognition'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: regex-recognition)' },
  { id: 'plan-mutant-name-filter', file: 'guided-plan-check.cjs', args: ['--mutate=name-filter'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: name-filter)' },
  { id: 'plan-mutant-plan-ignores-deps', file: 'guided-plan-check.cjs', args: ['--mutate=plan-ignores-deps'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: plan-ignores-deps)' },
  { id: 'plan-mutant-args-not-effective', file: 'guided-plan-check.cjs', args: ['--mutate=args-not-effective'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: args-not-effective)' },
  { id: 'plan-mutant-lineage-from-runs', file: 'guided-plan-check.cjs', args: ['--mutate=lineage-from-runs'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: lineage-from-runs)' },
  { id: 'plan-mutant-unknown-guessed', file: 'guided-plan-check.cjs', args: ['--mutate=unknown-guessed'], expect: 'fail', cost: 15, cls: 'candidate-simulation (mutant: unknown-guessed)' },
  { id: 'projects', file: 'guided-projects-check.cjs', cost: 165, cls: 'candidate-simulation' },
  { id: 'projects-mutant-qa-fail-yields-stock', file: 'guided-projects-check.cjs', args: ['--mutate=qa-fail-yields-stock'], expect: 'fail', cost: 165, cls: 'candidate-simulation (mutant: qa-fail-yields-stock)' },
  { id: 'projects-mutant-copy-counts-request', file: 'guided-projects-check.cjs', args: ['--mutate=copy-counts-request'], expect: 'fail', cost: 165, cls: 'candidate-simulation (mutant: copy-counts-request)' },
  { id: 'projects-mutant-beats-gate', file: 'guided-projects-check.cjs', args: ['--mutate=beats-gate'], expect: 'fail', cost: 165, cls: 'candidate-simulation (mutant: beats-gate)' },
  { id: 'provenance', file: 'guided-provenance-check.cjs', cost: 3, cls: 'candidate-simulation' },
  { id: 'provenance-mutant-reception-rewrites-producedAt', file: 'guided-provenance-check.cjs', args: ['--mutate=reception-rewrites-producedAt'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: reception-rewrites-producedAt)' },
  { id: 'provenance-mutant-assign-recomputes-payload', file: 'guided-provenance-check.cjs', args: ['--mutate=assign-recomputes-payload'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: assign-recomputes-payload)' },
  { id: 'provenance-mutant-producer-reads-prog', file: 'guided-provenance-check.cjs', args: ['--mutate=producer-reads-prog'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: producer-reads-prog)' },
  { id: 'provenance-mutant-partial-as-corrupt', file: 'guided-provenance-check.cjs', args: ['--mutate=partial-as-corrupt'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: partial-as-corrupt)' },
  { id: 'provenance-mutant-copy-changes-contentId', file: 'guided-provenance-check.cjs', args: ['--mutate=copy-changes-contentId'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: copy-changes-contentId)' },
  { id: 'provenance-mutant-claims-promoted', file: 'guided-provenance-check.cjs', args: ['--mutate=claims-promoted'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: claims-promoted)' },
  { id: 'reception', file: 'guided-reception-check.cjs', cost: 2, cls: 'candidate-simulation' },
  { id: 'reception-mutant-status-collapses-phases', file: 'guided-reception-check.cjs', args: ['--mutate=status-collapses-phases'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: status-collapses-phases)' },
  { id: 'reception-mutant-partial-as-char-slice', file: 'guided-reception-check.cjs', args: ['--mutate=partial-as-char-slice'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: partial-as-char-slice)' },
  { id: 'reception-mutant-window-shift', file: 'guided-reception-check.cjs', args: ['--mutate=window-shift'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: window-shift)' },
  { id: 'reception-mutant-unread-flag-off', file: 'guided-reception-check.cjs', args: ['--mutate=unread-flag-off'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: unread-flag-off)' },
  { id: 'reception-honesty', file: 'guided-reception-honesty-check.cjs', cost: 12, cls: 'candidate-simulation' },
  { id: 'reception-honesty-mutant-reuse-closed-window', file: 'guided-reception-honesty-check.cjs', args: ['--mutate=reuse-closed-window'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: reuse-closed-window)' },
  { id: 'reception-honesty-mutant-restart-from-zero', file: 'guided-reception-honesty-check.cjs', args: ['--mutate=restart-from-zero'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: restart-from-zero)' },
  { id: 'reception-honesty-mutant-complete-at-nominal', file: 'guided-reception-honesty-check.cjs', args: ['--mutate=complete-at-nominal'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: complete-at-nominal)' },
  { id: 'reception-honesty-mutant-limits-ignored', file: 'guided-reception-honesty-check.cjs', args: ['--mutate=limits-ignored'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: limits-ignored)' },
  { id: 'reception-honesty-mutant-product-forecast-shift', file: 'guided-reception-honesty-check.cjs', args: ['--mutate=product-forecast-shift'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: product-forecast-shift)' },
  { id: 'reception-honesty-mutant-injection-lint-blind', file: 'guided-reception-honesty-check.cjs', args: ['--mutate=injection-lint-blind'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: injection-lint-blind)' },
  { id: 'reception-honesty-mutant-engine-partial-discarded', file: 'guided-reception-honesty-check.cjs', args: ['--mutate=engine-partial-discarded'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: engine-partial-discarded)' },
  { id: 'reception-honesty-mutant-engine-size-from-table', file: 'guided-reception-honesty-check.cjs', args: ['--mutate=engine-size-from-table'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: engine-size-from-table)' },
  { id: 'record-provenance-view', file: 'guided-record-provenance-view-check.cjs', cost: 2, cls: 'candidate-simulation' },
  { id: 'record-provenance-view-mutant-row-from-content-text', file: 'guided-record-provenance-view-check.cjs', args: ['--mutate=row-from-content-text'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: row-from-content-text)' },
  { id: 'record-provenance-view-mutant-holders-ignored', file: 'guided-record-provenance-view-check.cjs', args: ['--mutate=holders-ignored'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: holders-ignored)' },
  { id: 'record-provenance-view-mutant-received-equals-produced', file: 'guided-record-provenance-view-check.cjs', args: ['--mutate=received-equals-produced'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: received-equals-produced)' },
  { id: 'records-audit', file: 'guided-records-audit-check.cjs', cost: 12, cls: 'candidate-simulation' },
  { id: 'records-audit-mutant-unlisted-record', file: 'guided-records-audit-check.cjs', args: ['--mutate=unlisted-record'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: unlisted-record)' },
  { id: 'records-audit-mutant-forbidden-id', file: 'guided-records-audit-check.cjs', args: ['--mutate=forbidden-id'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: forbidden-id)' },
  { id: 'records-audit-mutant-new-record-instruction', file: 'guided-records-audit-check.cjs', args: ['--mutate=new-record-instruction'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: new-record-instruction)' },
  { id: 'records-audit-mutant-plot-substitute-live', file: 'guided-records-audit-check.cjs', args: ['--mutate=plot-substitute-live'], expect: 'fail', cost: 12, cls: 'candidate-simulation (mutant: plot-substitute-live)' },
  { id: 'refuge', file: 'guided-refuge-check.cjs', cost: 95, cls: 'candidate-simulation' },
  { id: 'refuge-mutant-release-ignores-stale', file: 'guided-refuge-check.cjs', args: ['--mutate=release-ignores-stale'], expect: 'fail', cost: 95, cls: 'candidate-simulation (mutant: release-ignores-stale)' },
  { id: 'refuge-mutant-monitor-quality-ignored', file: 'guided-refuge-check.cjs', args: ['--mutate=monitor-quality-ignored'], expect: 'fail', cost: 95, cls: 'candidate-simulation (mutant: monitor-quality-ignored)' },
  { id: 'refuge-mutant-ring-rate-no-quality', file: 'guided-refuge-check.cjs', args: ['--mutate=ring-rate-no-quality'], expect: 'fail', cost: 95, cls: 'candidate-simulation (mutant: ring-rate-no-quality)' },
  { id: 'refuge-mutant-closure-delay-zero', file: 'guided-refuge-check.cjs', args: ['--mutate=closure-delay-zero'], expect: 'fail', cost: 95, cls: 'candidate-simulation (mutant: closure-delay-zero)' },
  { id: 'route-evidence', file: 'guided-route-evidence-check.cjs', cost: 1, cls: 'geometry/grid proof' },
  { id: 'route-evidence-mutant-teleport', file: 'guided-route-evidence-check.cjs', args: ['--mutate=teleport'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: teleport)' },
  { id: 'route-evidence-mutant-time-too-short', file: 'guided-route-evidence-check.cjs', args: ['--mutate=time-too-short'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: time-too-short)' },
  { id: 'route-evidence-mutant-missing-wait', file: 'guided-route-evidence-check.cjs', args: ['--mutate=missing-wait'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: missing-wait)' },
  { id: 'route-evidence-mutant-lift-wait-zero', file: 'guided-route-evidence-check.cjs', args: ['--mutate=lift-wait-zero'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: lift-wait-zero)' },
  { id: 'route-evidence-mutant-missing-connection', file: 'guided-route-evidence-check.cjs', args: ['--mutate=missing-connection'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: missing-connection)' },
  { id: 'route-evidence-mutant-waypoints-stale', file: 'guided-route-evidence-check.cjs', args: ['--mutate=waypoints-stale'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: waypoints-stale)' },
  { id: 'route-evidence-mutant-garden-walked-without-ride', file: 'guided-route-evidence-check.cjs', args: ['--mutate=garden-walked-without-ride'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: garden-walked-without-ride)' },
  { id: 'route-evidence-mutant-teleport-in-ride', file: 'guided-route-evidence-check.cjs', args: ['--mutate=teleport-in-ride'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: teleport-in-ride)' },
  { id: 'route-evidence-mutant-silent-open', file: 'guided-route-evidence-check.cjs', args: ['--mutate=silent-open'], expect: 'fail', cost: 1, cls: 'geometry/grid proof (mutant: silent-open)' },
  { id: 'save-no-dispatch', file: 'guided-save-no-dispatch-check.cjs', cost: 11, cls: 'candidate-simulation' },
  { id: 'save-no-dispatch-mutant-save-starts-run', file: 'guided-save-no-dispatch-check.cjs', args: ['--mutate=save-starts-run'], expect: 'fail', cost: 11, cls: 'candidate-simulation (mutant: save-starts-run)' },
  { id: 'save-no-dispatch-mutant-unlisted-callsite', file: 'guided-save-no-dispatch-check.cjs', args: ['--mutate=unlisted-callsite'], expect: 'fail', cost: 11, cls: 'candidate-simulation (mutant: unlisted-callsite)' },
  { id: 'schedule-display', file: 'guided-schedule-display-check.cjs', cost: 2, cls: 'candidate-simulation' },
  { id: 'schedule-display-mutant-display-guesses-unknown', file: 'guided-schedule-display-check.cjs', args: ['--mutate=display-guesses-unknown'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: display-guesses-unknown)' },
  { id: 'schedule-display-mutant-margin-off', file: 'guided-schedule-display-check.cjs', args: ['--mutate=margin-off'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: margin-off)' },
  { id: 'schedule-display-mutant-name-filter-display', file: 'guided-schedule-display-check.cjs', args: ['--mutate=name-filter-display'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: name-filter-display)' },
  { id: 'schedule-display-mutant-gap-hardcoded', file: 'guided-schedule-display-check.cjs', args: ['--mutate=gap-hardcoded'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: gap-hardcoded)' },
  { id: 'schedule-display-mutant-ui-rows-dropped', file: 'guided-schedule-display-check.cjs', args: ['--mutate=ui-rows-dropped'], expect: 'fail', cost: 2, cls: 'candidate-simulation (mutant: ui-rows-dropped)' },
  { id: 'science-ui', file: 'guided-science-ui-check.cjs', cost: 3, cls: 'candidate-simulation' },
  { id: 'science-ui-mutant-forecast-row-from-local-schedule', file: 'guided-science-ui-check.cjs', args: ['--mutate=forecast-row-from-local-schedule'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: forecast-row-from-local-schedule)' },
  { id: 'science-ui-mutant-compare-writes-state', file: 'guided-science-ui-check.cjs', args: ['--mutate=compare-writes-state'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: compare-writes-state)' },
  { id: 'science-ui-mutant-margin-ignores-later-transfer', file: 'guided-science-ui-check.cjs', args: ['--mutate=margin-ignores-later-transfer'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: margin-ignores-later-transfer)' },
  { id: 'science-ui-mutant-duration-hardcoded', file: 'guided-science-ui-check.cjs', args: ['--mutate=duration-hardcoded'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: duration-hardcoded)' },
  { id: 'science-ui-mutant-exposure-check-dropped', file: 'guided-science-ui-check.cjs', args: ['--mutate=exposure-check-dropped'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: exposure-check-dropped)' },
  { id: 'science-ui-mutant-ui-installed-dropped', file: 'guided-science-ui-check.cjs', args: ['--mutate=ui-installed-dropped'], expect: 'fail', cost: 3, cls: 'candidate-simulation (mutant: ui-installed-dropped)' },
  { id: 'survey', file: 'guided-survey-check.cjs', cost: 32, cls: 'candidate-simulation' },
  { id: 'survey-mutant-seal-handler-reinstated', file: 'guided-survey-check.cjs', args: ['--mutate=seal-handler-reinstated'], expect: 'fail', cost: 32, cls: 'candidate-simulation (mutant: seal-handler-reinstated)' },
  { id: 'survey-mutant-survey-claims-seal', file: 'guided-survey-check.cjs', args: ['--mutate=survey-claims-seal'], expect: 'fail', cost: 32, cls: 'candidate-simulation (mutant: survey-claims-seal)' },
  { id: 'survey-mutant-boundary-ignored', file: 'guided-survey-check.cjs', args: ['--mutate=boundary-ignored'], expect: 'fail', cost: 32, cls: 'candidate-simulation (mutant: boundary-ignored)' },
  { id: 'survey-mutant-no-reading-says-undamaged', file: 'guided-survey-check.cjs', args: ['--mutate=no-reading-says-undamaged'], expect: 'fail', cost: 32, cls: 'candidate-simulation (mutant: no-reading-says-undamaged)' },
  { id: 'traffic', file: 'guided-traffic-check.cjs', cost: 46, cls: 'candidate-simulation' },
  { id: 'traffic-mutant-story-exempt', file: 'guided-traffic-check.cjs', args: ['--mutate=story-exempt'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: story-exempt)' },
  { id: 'traffic-mutant-size-from-table', file: 'guided-traffic-check.cjs', args: ['--mutate=size-from-table'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: size-from-table)' },
  { id: 'traffic-mutant-deadline-last-ignored', file: 'guided-traffic-check.cjs', args: ['--mutate=deadline-last-ignored'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: deadline-last-ignored)' },
  { id: 'traffic-mutant-partial-discarded', file: 'guided-traffic-check.cjs', args: ['--mutate=partial-discarded'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: partial-discarded)' },
  { id: 'traffic-mutant-budget-hardcoded', file: 'guided-traffic-check.cjs', args: ['--mutate=budget-hardcoded'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: budget-hardcoded)' },
  { id: 'traffic-mutant-index-substitutes-data', file: 'guided-traffic-check.cjs', args: ['--mutate=index-substitutes-data'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: index-substitutes-data)' },
  { id: 'traffic-mutant-default-40mb', file: 'guided-traffic-check.cjs', args: ['--mutate=default-40mb'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: default-40mb)' },
  { id: 'traffic-mutant-class-order-swapped', file: 'guided-traffic-check.cjs', args: ['--mutate=class-order-swapped'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: class-order-swapped)' },
  { id: 'traffic-mutant-no-deadline-first', file: 'guided-traffic-check.cjs', args: ['--mutate=no-deadline-first'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: no-deadline-first)' },
  { id: 'traffic-mutant-partial-ignored', file: 'guided-traffic-check.cjs', args: ['--mutate=partial-ignored'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: partial-ignored)' },
  { id: 'traffic-mutant-id-privilege', file: 'guided-traffic-check.cjs', args: ['--mutate=id-privilege'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: id-privilege)' },
  { id: 'traffic-mutant-chunk-hardcoded', file: 'guided-traffic-check.cjs', args: ['--mutate=chunk-hardcoded'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: chunk-hardcoded)' },
  { id: 'traffic-mutant-urgent-discards-partial', file: 'guided-traffic-check.cjs', args: ['--mutate=urgent-discards-partial'], expect: 'fail', cost: 46, cls: 'candidate-simulation (mutant: urgent-discards-partial)' },
  { id: 'truth-surface', file: 'guided-truth-surface-check.cjs', cost: 1, cls: 'static/source' },
  { id: 'truth-surface-mutant-unlisted-file', file: 'guided-truth-surface-check.cjs', args: ['--mutate=unlisted-file'], expect: 'fail', cost: 1, cls: 'static/source (mutant: unlisted-file)' },
  { id: 'truth-surface-mutant-guard-removed', file: 'guided-truth-surface-check.cjs', args: ['--mutate=guard-removed'], expect: 'fail', cost: 1, cls: 'static/source (mutant: guard-removed)' },
  { id: 'truth-surface-mutant-pending-no-owner', file: 'guided-truth-surface-check.cjs', args: ['--mutate=pending-no-owner'], expect: 'fail', cost: 1, cls: 'static/source (mutant: pending-no-owner)' },
  { id: 'truth-surface-mutant-row-missing-file', file: 'guided-truth-surface-check.cjs', args: ['--mutate=row-missing-file'], expect: 'fail', cost: 1, cls: 'static/source (mutant: row-missing-file)' },
  { id: 'walk-script-lint', file: 'guided-walk-script-lint-check.cjs', cost: 1, cls: 'static/source' },
  { id: 'walk-script-lint-mutant-inject-teleport', file: 'guided-walk-script-lint-check.cjs', args: ['--mutate=inject-teleport'], expect: 'fail', cost: 1, cls: 'static/source (mutant: inject-teleport)' },
  { id: 'walk-script-lint-mutant-inject-forcedoor', file: 'guided-walk-script-lint-check.cjs', args: ['--mutate=inject-forcedoor'], expect: 'fail', cost: 1, cls: 'static/source (mutant: inject-forcedoor)' },
  { id: 'walk-script-lint-mutant-inject-state-write', file: 'guided-walk-script-lint-check.cjs', args: ['--mutate=inject-state-write'], expect: 'fail', cost: 1, cls: 'static/source (mutant: inject-state-write)' },
  { id: 'walk-script-lint-mutant-drop-clock', file: 'guided-walk-script-lint-check.cjs', args: ['--mutate=drop-clock'], expect: 'fail', cost: 1, cls: 'static/source (mutant: drop-clock)' },
  { id: 'walk-script-lint-mutant-drop-marker', file: 'guided-walk-script-lint-check.cjs', args: ['--mutate=drop-marker'], expect: 'fail', cost: 1, cls: 'static/source (mutant: drop-marker)' },
  { id: 'walk-script-lint-mutant-walk-without-waypoints-ok', file: 'guided-walk-script-lint-check.cjs', args: ['--mutate=walk-without-waypoints-ok'], expect: 'fail', cost: 1, cls: 'static/source (mutant: walk-without-waypoints-ok)' },
  { id: 'walk-script-lint-mutant-comment-hides-nothing', file: 'guided-walk-script-lint-check.cjs', args: ['--mutate=comment-hides-nothing'], expect: 'fail', cost: 1, cls: 'static/source (mutant: comment-hides-nothing)' },
  { id: 'worker-views-engine-views', file: 'guided-worker-views-check.cjs', args: ['--engine-views'], cost: 6, cls: 'candidate-simulation (engine view providers and allow-list)' },
  { id: 'worker-views-engine-views-mutant-view-missing-provider', file: 'guided-worker-views-check.cjs', args: ['--engine-views','--mutate=view-missing-provider'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: view-missing-provider)' },
  { id: 'worker-views-engine-views-mutant-allowlist-drift', file: 'guided-worker-views-check.cjs', args: ['--engine-views','--mutate=allowlist-drift'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: allowlist-drift)' },
  { id: 'worker-views-engine-views-mutant-non-cloneable-view', file: 'guided-worker-views-check.cjs', args: ['--engine-views','--mutate=non-cloneable-view'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: non-cloneable-view)' },
  { id: 'worker-views-engine-views-mutant-story-id-in-view', file: 'guided-worker-views-check.cjs', args: ['--engine-views','--mutate=story-id-in-view'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: story-id-in-view)' },
  { id: 'worker-views-engine-views-mutant-required-view-dropped', file: 'guided-worker-views-check.cjs', args: ['--engine-views','--mutate=required-view-dropped'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: required-view-dropped)' },
  { id: 'worker-views-engine-views-mutant-allowlist-extra-name', file: 'guided-worker-views-check.cjs', args: ['--engine-views','--mutate=allowlist-extra-name'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: allowlist-extra-name)' },
  { id: 'worker-views-engine-views-mutant-unthrottled-view', file: 'guided-worker-views-check.cjs', args: ['--engine-views','--mutate=unthrottled-view'], expect: 'fail', cost: 6, cls: 'candidate-simulation (mutant: unthrottled-view)' },
  { id: 'matrix-mutant-static-as-walk', file: 'guided-matrix-check.cjs', args: ['--mutate=static-as-walk'], expect: 'fail', cost: 1, cls: 'static/source (mutant: static-as-walk)' },
  { id: 'matrix-mutant-node-fresh-player', file: 'guided-matrix-check.cjs', args: ['--mutate=node-fresh-player'], expect: 'fail', cost: 1, cls: 'static/source (mutant: node-fresh-player)' },
  { id: 'matrix-mutant-stale-hash', file: 'guided-matrix-check.cjs', args: ['--mutate=stale-hash'], expect: 'fail', cost: 1, cls: 'static/source (mutant: stale-hash)' },
  { id: 'matrix-mutant-wrong-class', file: 'guided-matrix-check.cjs', args: ['--mutate=wrong-class'], expect: 'fail', cost: 1, cls: 'static/source (mutant: wrong-class)' },
  { id: 'matrix-mutant-missing-result', file: 'guided-matrix-check.cjs', args: ['--mutate=missing-result'], expect: 'fail', cost: 1, cls: 'static/source (mutant: missing-result)' },
  { id: 'matrix-mutant-status-exit', file: 'guided-matrix-check.cjs', args: ['--mutate=status-exit'], expect: 'fail', cost: 1, cls: 'static/source (mutant: status-exit)' },
  { id: 'matrix-mutant-failed-passes', file: 'guided-matrix-check.cjs', args: ['--mutate=failed-passes'], expect: 'fail', cost: 1, cls: 'static/source (mutant: failed-passes)' },
  { id: 'matrix-mutant-walk-no-marker', file: 'guided-matrix-check.cjs', args: ['--mutate=walk-no-marker'], expect: 'fail', cost: 1, cls: 'static/source (mutant: walk-no-marker)' },
  { id: 'matrix-mutant-pending-missing-file', file: 'guided-matrix-check.cjs', args: ['--mutate=pending-missing-file'], expect: 'fail', cost: 1, cls: 'static/source (mutant: pending-missing-file)' },
  // Note: end of the Thread 022 entries.
];
// Note: guided-*.cjs files that are deliberately not checks of this runner (CLI tools, servers, daemons).
const EXCLUDED = new Set(['guided-all-checks.cjs', 'guided-run.cjs', 'guided-simulation.cjs', 'guided-static-server.cjs', 'guided-route-walk.cjs', 'guided-waypoints-gen.cjs']);
const FAST_BUDGET_S = 150; // Note: self-test ceiling for the summed cost of the --fast set, so one stale or added entry cannot silently double the quick run.
const LOCK_WAIT_MS = 45 * 60 * 1000, KILL_GRACE_MS = 5000, DEADLINE_MARGIN_S = 10;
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
const KILL_MARKER = /^MUTANT-KILLED /m;
// Note: a mutant entry (expect 'fail') needs exit 1 and, a MUTANT-KILLED marker line for every script, with no legacy exemption (rm16-M2, rm17-Y6): the kill reason is stated by the script, not guessed from a crash-text blacklist.
const killProven = (entry, r) => KILL_MARKER.test((r.stdout || '') + '\n' + (r.stderr || ''));
const passed = (entry, r) => {
  if (!r || r.error || r.signal || r.status === null || r.status === undefined) return false;
  return entry.expect === 'fail' ? r.status === 1 && !crashed(r) && killProven(entry, r) : r.status === 0;
};
// Note: rm20-7 a mutant entry is timed at least by half of the dearest plain entry of its script, so an under-declared mutant cost never becomes a false timeout.
const baseCostOf = (m) => (m.expect === 'fail' ? Math.max(0, ...MANIFEST.filter((x) => x.file === m.file && x.expect !== 'fail').map((x) => x.cost || 0)) : 0);
const timeoutMs = (m, scale) => Math.round((m.timeout || Math.max(60, 4 * Math.max(m.cost || 0, baseCostOf(m) / 2), m.budget ? m.budget + 30 : 0)) * 1000 * (scale || 1));
// Note: pure helper: seconds a script may use before it must stop itself (GUIDED_DEADLINE_S).
const deadlineS = (m, scale) => Math.max(5, Math.floor(timeoutMs(m, scale) / 1000) - DEADLINE_MARGIN_S);
// Note: pure helper: the mutant name an entry selects (--mutate=x, --mutant=x, mutant:x, any *_MUTANT/*_MUTATE env); null for plain entries and for the run-all/flag values `all` and `1`.
const mutantSelector = (m) => {
  const pick1 = (v) => (v && v !== 'all' && v !== '1' ? v : null);
  for (const a of m.args || []) { const x = String(a).match(/^--mutat(?:e|ion)=(.+)$/) || String(a).match(/^--mutant=(.+)$/) || String(a).match(/^mutant:(.+)$/); if (x) return pick1(x[1]); }
  for (const k of Object.keys(m.env || {})) if (/(MUTANT|MUTATE)$/.test(k)) return pick1(m.env[k]);
  return null;
};
// Note: expect 'fail' entries that select no mutant name (env-driven margin mutant, release mutants given as words) are listed here on purpose.
const MUTANT_WITHOUT_SELECTOR = new Set(['routes-mutant-margin-floor']);
const BUDGET_FACTOR = 5, BUDGET_PAD_S = 60;
// Note: pure helper: the script text plus the text of every ./lib file it requires (mutant names may live in a lib).
const scriptSource = (file) => {
  const text = fs.readFileSync(path.join(DIR, file), 'utf8');
  const libs = [...text.matchAll(/require\('\.\/lib\/([\w-]+)(?:\.cjs)?'\)/g)].map((x) => path.join(DIR, 'lib', x[1] + '.cjs')).filter((f) => fs.existsSync(f));
  return text + '\n' + libs.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
};
function selfTest() {
  const bad = [];
  if (unlisted(['guided-new-check.cjs'], MANIFEST, EXCLUDED).length !== 1) bad.push('a new unlisted check is not reported');
  if (unlisted(['guided-run.cjs', 'guided-x.fast.cjs', 'guided-y-probe.cjs', 'README.md'], MANIFEST, EXCLUDED).length !== 0) bad.push('excluded files are reported');
  if (unlisted([MANIFEST[0].file], MANIFEST, EXCLUDED).length !== 0) bad.push('a listed file is reported');
  const R = (status, extra) => Object.assign({ status, signal: null, error: null, stdout: '', stderr: '' }, extra);
  const MUT = { expect: 'fail', file: 'guided-selftest-x.cjs' };
  if (!passed({}, R(0)) || passed({}, R(1)) || passed({}, R(null)) || passed({}, R(0, { signal: 'SIGTERM' })) || passed({}, R(0, { error: new Error('x') }))) bad.push('plain entry verdict');
  if (passed(MUT, R(0)) || !passed(MUT, R(1, { stdout: 'MUTANT-KILLED m: FAIL some assertion' }))) bad.push('mutant entry verdict');
  // Note: rm16-M2 a converted script needs the MUTANT-KILLED marker; exit 1 with other text (plain Error, wrong reason) is no kill, exit 2/3 never is.
  if (passed(MUT, R(1, { stdout: 'FAIL some assertion' })) || passed(MUT, R(1, { stderr: 'Error: Cannot find module x' })) || passed(MUT, R(2, { stdout: 'MUTANT-KILLED m' })) || passed(MUT, R(3, { stdout: 'MUTANT-SURVIVED m' }))) bad.push('mutant marker contract');
  // Note: rm17-V9 the seven former LEGACY_KILL scripts get no exemption: plain exit 1 without the marker is no kill.
  for (const f of ['guided-change-selection-check.cjs', 'guided-deps-check.cjs', 'guided-matrix-check.cjs', 'guided-origins-check.cjs', 'guided-programs-grid-check.cjs', 'guided-typography-check.cjs', 'guided-wall-label-check.cjs']) if (passed({ expect: 'fail', file: f }, R(1, { stdout: 'FAIL x' })) || passed({ expect: 'fail', file: f }, R(1, { stderr: 'Error: boom' }))) bad.push('legacy kill exemption is back for ' + f);
  // Note: rm-F1 a killed, timed-out, crashed or spawn-failed mutant run is no "mutant killed".
  if (passed(MUT, R(null)) || passed(MUT, R(null, { signal: 'SIGKILL' })) || passed(MUT, R(1, { signal: 'SIGTERM' })) || passed(MUT, R(null, { error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) })) || passed(MUT, R(1, { error: new Error('ENOBUFS') }))) bad.push('mutant entry accepts a killed, timed-out or spawn-failed run');
  if (passed(MUT, R(2)) || passed(MUT, R(127)) || passed(MUT, R(1, { stdout: 'MUTANT-KILLED m', stderr: 'Error: mutant anchor missing in 30-ring.js' })) || passed(MUT, R(1, { stdout: 'MUTANT-KILLED m\nERR TypeError: x is not a function' }))) bad.push('mutant entry accepts a crash');
  // Note: rm17-V1/V5 a mutant selector needs expect 'fail' and the reverse; the budget has an upper bound; a selected name must occur in its script (rm17-V2/V4; the both-ways list check is guided-mutant-contract-check.cjs).
  for (const m of MANIFEST) {
    const sel = mutantSelector(m);
    if (sel && m.expect !== 'fail') bad.push(m.id + ' selects mutant "' + sel + '" but lacks expect: fail');
    if (!sel && m.expect === 'fail' && !MUTANT_WITHOUT_SELECTOR.has(m.id) && !/mutants?\b/.test((m.args || []).join(' '))) bad.push(m.id + ' is expect: fail but selects no mutant name');
    if (sel && fs.existsSync(path.join(DIR, m.file))) {
      const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp('(^|[^\\w-])' + esc + '([^\\w-]|$)').test(scriptSource(m.file))) bad.push(m.id + ': mutant name "' + sel + '" does not occur in ' + m.file);
    }
    if (m.budget && (m.budget > BUDGET_FACTOR * (m.cost || 0) + BUDGET_PAD_S || m.budget > 600)) bad.push(m.id + ' budget ' + m.budget + ' s exceeds ' + BUDGET_FACTOR + ' x cost + ' + BUDGET_PAD_S + ' s');
  }
  if (mutantSelector({ args: ['--mutate=zz'] }) !== 'zz' || mutantSelector({ args: ['--mutate=all'] }) || mutantSelector({ args: ['x'] }) || mutantSelector({ env: { A_MUTANT: 'q' } }) !== 'q' || mutantSelector({ args: ['mutant:m1'] }) !== 'm1') bad.push('mutant selector helper');
  const dupIds = MANIFEST.map((m) => m.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (dupIds.length) bad.push('duplicate ids: ' + dupIds.join(', '));
  // Note: rm-C5 selection: default run excludes opt-in, --all includes it, --only names it, --fast is the explicit set and never opt-in.
  const FM = [{ id: 'a', fast: true }, { id: 'b' }, { id: 'c', optIn: true }, { id: 'd', fast: true, optIn: true }];
  const ids = (o) => pick(FM, o).map((m) => m.id).join('');
  if (ids({}) !== 'ab' || ids({ all: true }) !== 'abcd' || ids({ fast: true }) !== 'a' || ids({ fast: true, all: true }) !== 'ad' || ids({ only: ['c'] }) !== 'c' || ids({ only: ['b', 'c'] }) !== 'bc') bad.push('entry selection (--fast/--all/--only)');
  const fast = pick(MANIFEST, { fast: true });
  if (!fast.length || fast.some((m) => m.optIn) || fast.reduce((a, m) => a + (m.cost || 0), 0) > FAST_BUDGET_S) bad.push('--fast set empty, opt-in or over its ' + FAST_BUDGET_S + ' s budget');
  if (MANIFEST.some((m) => m.cost === null || typeof m.cost !== 'number')) bad.push('unmeasured manifest cost');
  // Note: rm20-7 a cheap-declared mutant of a heavy script still gets 4 x half the base cost (tablet-link base 33 s -> 66 s), a plain entry is unchanged.
  const tl = MANIFEST.find((m) => m.id === 'tablet-link');
  if (!tl || timeoutMs({ expect: 'fail', file: tl.file, cost: 1 }) !== Math.round(4 * tl.cost / 2) * 1000 || timeoutMs({ file: tl.file, cost: 1 }) !== 60000) bad.push('mutant timeout inherits the base cost');
  // Note: rm20-8 every manifest cls and every README check-row class cell starts with one of the five evidence classes (README, "Classes"); a sixth name is a drift.
  const CLASSES = /^(static\/source|candidate-simulation|geometry\/grid proof|browser-only probe|tool)\b/;
  if (CLASSES.test('geometry proof (x)') || CLASSES.test('source + simulation proof') || !CLASSES.test('static/source (x)') || !CLASSES.test('tool (probe runner)')) bad.push('evidence class rule');
  for (const m of MANIFEST) if (!CLASSES.test(m.cls)) bad.push(m.id + ': cls "' + String(m.cls).slice(0, 40) + '" is not one of the five evidence classes');
  const readmeFile = path.join(DIR, 'README-endurance.md');
  if (fs.existsSync(readmeFile)) for (const line of fs.readFileSync(readmeFile, 'utf8').split('\n')) {
    const row = /^\| `(guided-[^`]+\.cjs)` \|/.exec(line);
    if (row) { const cells = line.replace(/\s*\|\s*$/, '').split(' | '); if (!CLASSES.test(cells[cells.length - 1].trim())) bad.push('README row ' + row[1] + ': class cell "' + cells[cells.length - 1].trim().slice(0, 40) + '" is not one of the five evidence classes'); }
  }
  if (timeoutMs({ cost: 0.1 }) !== 60000 || timeoutMs({ cost: 77 }) !== 308000 || timeoutMs({ cost: 5, timeout: 10 }) !== 10000 || timeoutMs({ cost: 1 }, 2) !== 120000) bad.push('timeout rule');
  // Note: rm16-G1/G2 every `mutant:<name>` the routes check accepts and every release-guard mutant is reachable from some manifest entry (a mutant nobody runs rots unseen).
  const routesSrc = fs.readFileSync(path.join(DIR, 'guided-routes-check.cjs'), 'utf8');
  for (const n of new Set([...routesSrc.matchAll(/mutant:([a-z][a-z0-9-]+)/g)].map((x) => x[1]))) if (!MANIFEST.some((m) => (m.args || []).includes('mutant:' + n))) bad.push('routes mutant "' + n + '" has no manifest entry');
  if (/'handler', 'powered', 'panel-guard'/.test(fs.readFileSync(path.join(DIR, 'lib/release-check.cjs'), 'utf8')) && !MANIFEST.some((m) => m.file === 'guided-routes-check.cjs' && (m.args || []).includes('guards') && (m.args || []).includes('mutants'))) bad.push('release guard mutants (handler, powered, panel-guard) have no manifest entry');
  // Note: rm16-W1 every entry with its own wall-time budget gets a runner deadline above that budget, so the script's exit 3 is reachable.
  for (const m of MANIFEST) if (m.budget && deadlineS(m) < m.budget) bad.push('deadline of ' + m.id + ' (' + deadlineS(m) + ' s) is below its own budget ' + m.budget + ' s');
  if (deadlineS({ cost: 0.1 }) !== 50 || deadlineS({ cost: 1, budget: 170 }) !== 190 || deadlineS({ cost: 1 }, 2) !== 110) bad.push('deadline rule');
  return bad;
}
// Note: lock self-test (rm16-T4): a dead owner is taken over, a live owner never, release removes only the own lock.
async function lockSelfTest() {
  const bad = [];
  const lock = require('./lib/lock.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guided-lock-selftest-'));
  const f = path.join(dir, 'x.lock');
  try {
    fs.writeFileSync(f, JSON.stringify({ pid: 2 ** 22 + 12345, token: 'dead' }));
    const rel = await lock.acquire(f, { waitMs: 3000, pollMs: 5 });
    if (lock.readOwner(f).pid !== process.pid) bad.push('dead owner not taken over');
    let waited = false; try { await lock.acquire(f, { waitMs: 60, pollMs: 5 }); } catch (e) { waited = /timeout/.test(e.message); }
    if (!waited) bad.push('live owner lock was taken over');
    fs.writeFileSync(f, JSON.stringify({ pid: process.pid, token: 'someone-else' }));
    rel();
    if (!fs.existsSync(f)) bad.push('release removed a lock it does not own');
  } catch (e) { bad.push('lock self-test crashed: ' + e.message); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return bad;
}
// Note: async run of one entry in its own process group (detached): SIGTERM to the group at the timeout, SIGKILL after KILL_GRACE_MS, and a final group kill after exit so no orphan survives (rm16-T2/T3).
function runOne(m, env, scale) {
  return new Promise((resolve) => {
    const to = timeoutMs(m, scale);
    const child = cp.spawn(process.execPath, [path.join(DIR, m.file), ...(m.args || [])], { cwd: path.join(DIR, '..'), detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, env, { GUIDED_DEADLINE_S: String(deadlineS(m, scale)) }, m.env || {}) });
    runOne.current = child;
    let stdout = '', stderr = '', timedOut = false, over = false, spawnErr = null, killTimer = null;
    const group = (sig) => { try { process.kill(-child.pid, sig); } catch (e) { /* group already gone */ } };
    const cap = 1 << 28;
    child.stdout.on('data', (d) => { stdout += d; if (stdout.length > cap && !over) { over = true; group('SIGKILL'); } });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { timedOut = true; group('SIGTERM'); killTimer = setTimeout(() => group('SIGKILL'), KILL_GRACE_MS); }, to);
    child.on('error', (e) => { spawnErr = e; });
    child.on('close', (status, signal) => {
      clearTimeout(timer); if (killTimer) clearTimeout(killTimer);
      group('SIGKILL');
      runOne.current = null;
      const error = spawnErr || (timedOut ? Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) : over ? Object.assign(new Error('ENOBUFS'), { code: 'ENOBUFS' }) : null);
      resolve({ status, signal, error, stdout, stderr });
    });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (n) => argv.includes(n);
  const onlyIx = argv.indexOf('--only');
  const only = onlyIx >= 0 ? String(argv[onlyIx + 1] || '').split(',').filter(Boolean) : null;
  const st = selfTest().concat(await lockSelfTest());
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
    // Note: rm17-B3 set the exit code and return; process.exit() after a large piped write truncates stdout.
    process.exitCode = problems ? 1 : 0;
    return;
  }
  const lockIx = argv.indexOf('--lock'), lockFile = lockIx >= 0 ? argv[lockIx + 1] : null;
  const logDir = process.env.GUIDED_ALL_LOG_DIR || path.join(os.tmpdir(), 'guided-all-checks');
  fs.mkdirSync(logDir, { recursive: true });
  const rows = [];
  const t0 = Date.now();
  let release = null;
  // Note: a signal to the runner stops the running group and gives the lock back, so Ctrl+C or a kill leaves no orphan and no lock.
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { if (runOne.current) { try { process.kill(-runOne.current.pid, 'SIGKILL'); } catch (e) { /* gone */ } } if (release) release(); process.exit(130); });
  const scale = Number(process.env.GUIDED_ALL_TIMEOUT_SCALE || 1);
  for (const m of picked) {
    let lockTimedOut = false;
    if (lockFile) { // Note: wait for the shared heavy-run lock, one run at a time; a lock whose owner pid is dead is taken over by one reaper.
      try { release = await require('./lib/lock.cjs').acquire(lockFile, { waitMs: LOCK_WAIT_MS, onReap: (o) => console.log(`NOTE stale lock ${lockFile} (dead owner ${o.pid || 'legacy'}) taken over`) }); } catch (e) { if (!/lock wait timeout/.test(e.message)) throw e; lockTimedOut = true; }
    }
    const t = Date.now();
    let r = { status: null, signal: null, error: lockTimedOut ? new Error('lock wait timeout') : null, stdout: '', stderr: '' };
    if (!lockTimedOut) {
      try { r = await runOne(m, { ROUTES_LOG_DIR: logDir }, scale); } finally { if (release) { release(); release = null; } }
    }
    const sec = (Date.now() - t) / 1000;
    const log = path.join(logDir, m.id + '.log');
    const tag = (txt) => (m.expect === 'fail' ? String(txt).replace(/^/gm, '[mutant] ') : txt);
    fs.writeFileSync(log, tag(r.stdout || '') + (r.stderr ? '\n--- stderr ---\n' + tag(r.stderr) : ''));
    const ok = passed(m, r);
    const killLine = (((r.stdout || '') + '\n' + (r.stderr || '')).match(/^MUTANT-KILLED .{0,60}/m) || [])[0];
    const why = r.error ? ' (' + (r.error.code || r.error.message) + ')' : r.signal ? ' (signal ' + r.signal + ')' : '';
    rows.push({ id: m.id, ok, status: r.status, signal: r.signal || null, sec: +sec.toFixed(1), cost: m.cost, mutant: m.expect === 'fail', log });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${m.id.padEnd(40)} exit ${String(r.status === null ? (r.signal || 'none') : r.status).padEnd(4)} ${sec.toFixed(1).padStart(6)} s (expected ${m.cost === null ? 'unmeasured' : '~' + m.cost + ' s'})${m.expect === 'fail' ? ' [mutant: ' + (ok ? killLine || 'killed, exit 1 (legacy script)' : 'must exit 1 with MUTANT-KILLED') + ']' : ''}${ok ? '' : why + '  log ' + log}`);
    if (!ok) problems++;
    if (!ok && flag('--stop')) break;
  }
  const failed = rows.filter((r) => !r.ok);
  console.log(`${rows.length} run, ${rows.length - failed.length} pass, ${failed.length} fail, ${((Date.now() - t0) / 1000).toFixed(0)} s total` + (problems && !failed.length ? ' (manifest problems above)' : ''));
  if (flag('--json')) console.log(JSON.stringify(rows));
  process.exit(problems ? 1 : 0);
}

if (require.main === module) main().catch((e) => { console.log('FAIL runner crashed: ' + (e && e.stack || e)); process.exit(2); });
module.exports = { MANIFEST, mutantSelector, passed, selfTest };
