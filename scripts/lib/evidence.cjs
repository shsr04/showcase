// Note: evidence output for the fast harness: header (date, git HEAD, bundle SHA-256, command, mode, label), a log sink teed to the ledger and the screenshot placement rules.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
// Note: no thread default; an unset GUIDED_LEDGER writes to a neutral temp directory, never to an old thread.
const LEDGER = process.env.GUIDED_LEDGER || path.join(os.tmpdir(), 'guided-ledger');
const EVIDENCE_DIR = process.env.GUIDED_EVIDENCE_DIR || path.join(LEDGER, 'evidence');
const SHOTS_DIR = process.env.GUIDED_SHOTS_DIR || path.join(LEDGER, 'screenshots');

exports.REPO = REPO;
exports.LEDGER = LEDGER;
exports.bundlePath = () => process.env.GUIDED_BUNDLE || path.join(REPO, 'public/endurance/index.html');

// Candidate identity includes every referenced script and shared worker dependency.
exports.bundleSha = (file) => {
  file = file || exports.bundlePath();
  if (!fs.existsSync(file)) return 'missing';
  return require('./source-graph.cjs').assetSha(file);
};

const sh = (cmd) => { try { return execSync(cmd, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return 'unavailable'; } };

// Note: evidence label rules: only --accept (cold start, no fixtures, full walk) is acceptance evidence; every other run is dev-loop evidence.
exports.label = (mode) => (mode.accept ? 'ACCEPTANCE EVIDENCE (cold start, no fixtures, full walk)' : 'DEV-LOOP EVIDENCE (not acceptance evidence)');

exports.header = (mode, command) => {
  const dirty = sh('git status --porcelain -- public scripts') ? ' (working tree modified)' : '';
  return [
    '# date: ' + new Date().toString(),
    '# git HEAD: ' + sh('git rev-parse HEAD') + dirty,
    '# bundle: ' + exports.bundlePath() + ' sha256 ' + exports.bundleSha(),
    '# command: ' + command,
    '# mode: ' + (mode.fixtures && mode.fixtures.length ? 'fixture ' + mode.fixtures.join(',') : 'cold') + '; ' + mode.pace + (mode.accept ? '; accept' : ''),
    '# label: ' + exports.label(mode),
  ].join('\n');
};

// Note: dev-loop evidence and screenshots live in dev/ subdirectories so they can never overwrite acceptance files of the same name.
exports.dirs = (mode) => ({
  evidence: mode.accept ? EVIDENCE_DIR : path.join(EVIDENCE_DIR, 'dev'),
  shots: mode.accept ? SHOTS_DIR : path.join(SHOTS_DIR, 'dev'),
});

// Note: a sink writes lines to the evidence log and forwards them to an output function (stdout or the daemon socket).
exports.sink = (file, out) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let headerLines = null;
  const fmt = (args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  return {
    file,
    start(header) { headerLines = header; fs.writeFileSync(file, header + '\n'); },
    // Note: the mode line can be completed once the fixtures actually used are known.
    rewriteHeader(header) { const body = fs.readFileSync(file, 'utf8').split('\n').slice(headerLines.split('\n').length).join('\n'); headerLines = header; fs.writeFileSync(file, header + '\n' + body); },
    log(...args) { const line = fmt(args); fs.appendFileSync(file, line + '\n'); out(line); },
    quiet(...args) { fs.appendFileSync(file, fmt(args) + '\n'); },
  };
};

exports.stamp = () => new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);

// Note: C-008 AC1 result store: one JSON file per candidate hash in the ledger; the class of a result is copied from the matrix, never inferred.
exports.candidateHash = () => exports.bundleSha();
exports.resultsFile = (hash) => path.join(LEDGER, 'matrix-results-' + String(hash || exports.candidateHash()).slice(0, 16) + '.json');
exports.loadResults = (hash) => {
  const f = process.env.GUIDED_MATRIX_RESULTS || exports.resultsFile(hash);
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; }
};
// Note: merge rows by (entry, check); a later row for the same pair replaces the earlier one.
exports.saveResults = (hash, rows, extra) => {
  const f = process.env.GUIDED_MATRIX_RESULTS || exports.resultsFile(hash);
  const old = exports.loadResults(hash);
  const keep = old && old.candidate === hash ? old.results.filter((o) => !rows.some((r) => r.entry === o.entry && r.check === o.check)) : [];
  const doc = Object.assign({ candidate: hash, at: new Date().toISOString(), results: keep.concat(rows) }, extra || {});
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(doc, null, 1) + '\n');
  return f;
};
