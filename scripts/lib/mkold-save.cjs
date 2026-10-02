// Note: usage `node mkold.cjs <old-tree-root> <out.json>`; boots the old tree with its own simulation.cjs and writes a legacy save.
// Note: regenerate: git -C <worktree> archive <commit> public/endurance scripts/lib | tar -x -C <dir>; node mkold-save.cjs <dir> out.json (then gzip -9 or zlib level 9).
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2]), out = process.argv[3];
const { createSimulation } = require(path.join(root, 'scripts/lib/simulation.cjs'));
const KEY = 'endurance.run.v1';
(async () => {
  const w = createSimulation({ seed: 731, directory: path.join(root, 'public/endurance/js'), search: '?newrun=1' });
  try {
    await w.init();
    await w.jump(301);
    await w.command('save.now', ['legacy']);
    const st = w.storage();
    if (!st[KEY]) throw new Error('no save key; keys=' + Object.keys(st));
    fs.writeFileSync(out, JSON.stringify(JSON.parse(st[KEY])));
    console.log('keys', Object.keys(st), 'bytes', fs.statSync(out).size);
  } finally { w.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
