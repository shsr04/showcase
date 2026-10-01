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

Candidate identity covers the HTML, its external app scripts, and worker dependencies, including the worker bootstrap/runtime/manifest. A change in a simulation file changes the evidence identity and invalidates fixtures. Existing browser probes remain available, but no browser or Playwright execution is part of this continuation's verification.
