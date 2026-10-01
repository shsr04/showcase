#!/usr/bin/env node
// JSON-lines worker protocol. Each line is {type,...payload}; replies are JSON.
const fs = require('node:fs');
const readline = require('node:readline');
const { createSimulation } = require('./lib/simulation.cjs');
async function main() {
  const argv = process.argv.slice(2), options = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i], value = argv[++i];
    if (value === undefined) throw new Error('missing value for ' + flag);
    if (flag === '--seed') options.seed = Number(value);
    else if (flag === '--search') options.search = value;
    else if (flag === '--directory') options.directory = value;
    else if (flag === '--storage') options.storage = JSON.parse(fs.readFileSync(value, 'utf8'));
    else throw new Error('unknown option ' + flag);
  }
  const world = createSimulation(options);
  try {
    console.log(JSON.stringify({ type: 'initialized', data: await world.init() }));
    for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      try { const { type, ...data } = JSON.parse(line); console.log(JSON.stringify({ type, data: type === 'storage' ? world.storage() : await world.send(type, data) })); }
      catch (error) { console.log(JSON.stringify({ type: 'error', error: error.message })); process.exitCode = 1; }
    }
  } finally { world.close(); }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
