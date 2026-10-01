// Note: evidence output for the fast harness: header (date, git HEAD, bundle SHA-256, command, mode, label), a log sink teed to the ledger and the screenshot placement rules.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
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

// Note: the bundle hash is cached by path, size and mtime so repeated calls in one run stay cheap.
const shaCache = new Map();
exports.bundleSha = (file) => {
  file = file || exports.bundlePath();
  if (!fs.existsSync(file)) return 'missing';
  const st = fs.statSync(file), k = file + ':' + st.size + ':' + st.mtimeMs;
  if (!shaCache.has(k)) shaCache.set(k, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  return shaCache.get(k);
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
