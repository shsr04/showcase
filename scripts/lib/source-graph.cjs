const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
// Resolve only local assets actually reachable from the entry point. No code is executed.
function sourceGraph(entry) {
  entry = path.resolve(entry);
  const root = fs.realpathSync(path.dirname(entry)), files = new Map();
  function local(base, ref) {
    if (/^(?:[a-z]+:|\/\/|\/)/i.test(ref)) throw new Error('non-relative simulation asset: ' + ref);
    const file = fs.realpathSync(path.resolve(base, ref.split(/[?#]/)[0]));
    if (!file.startsWith(root + path.sep)) throw new Error('asset escapes entry directory: ' + ref);
    return file;
  }
  function visit(file) {
    if (files.has(file)) return;
    const source = fs.readFileSync(file, 'utf8'); files.set(file, source);
    const base = path.dirname(file);
    if (file === entry) {
      for (const match of source.matchAll(/<script\b[^>]*\bsrc\s*=\s*['"]([^'"]+)['"][^>]*>/gi)) visit(local(base, match[1]));
    } else {
      for (const match of source.matchAll(/(?:importScripts\(|new Worker\()\s*['"]([^'"]+)['"]/g)) visit(local(base, match[1]));
      for (const match of source.matchAll(/new URL\(\s*['"]([^'"]+\.js)['"]\s*,\s*document\.baseURI\s*\)/g)) visit(local(root, match[1]));
      for (const match of source.matchAll(/__HALCYON_WORKER_FILES\s*=\s*(\[[^;]*\]);/g)) {
        for (const ref of JSON.parse(match[1])) visit(local(base, ref));
      }
    }
  }
  visit(entry);
  return [...files].map(([file, source]) => ({ file, name: path.relative(root, file).split(path.sep).join('/'), source })).sort((a,b) => a.name.localeCompare(b.name));
}
function assetSha(entry) {
  const graph = sourceGraph(entry);
  // Retain historic identity for genuinely single-file checkpoints.
  if (graph.length === 1) return crypto.createHash('sha256').update(graph[0].source).digest('hex');
  const hash = crypto.createHash('sha256');
  for (const item of graph) hash.update(item.name + '\0' + Buffer.byteLength(item.source) + '\0').update(item.source);
  return hash.digest('hex');
}
module.exports = { sourceGraph, assetSha };
