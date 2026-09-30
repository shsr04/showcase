// Note: shared evidence output: tees console output into the ledger evidence directory with a header (date, git HEAD, bundle SHA-256, command); screenshots default to the ledger screenshots directory.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const LEDGER = process.env.GUIDED_LEDGER || '/home/simon/PersonalProjects/showcase/tmp/main-dev-loop/guided-exploration/ledger/thread-003';
exports.EVIDENCE_DIR = process.env.GUIDED_EVIDENCE_DIR || path.join(LEDGER, 'evidence');
exports.SHOTS_DIR = process.env.GUIDED_SHOTS_DIR || path.join(LEDGER, 'screenshots');

const repo = path.resolve(__dirname, '..');
const bundlePath = process.env.GUIDED_BUNDLE || path.join(repo, 'public/endurance/index.html');
const sh = (cmd) => { try { return execSync(cmd, { cwd: repo, encoding: 'utf8' }).trim(); } catch (e) { return 'unavailable'; } };

exports.header = (note) => {
  const sha = fs.existsSync(bundlePath) ? crypto.createHash('sha256').update(fs.readFileSync(bundlePath)).digest('hex') : 'missing';
  const dirty = sh('git status --porcelain -- public scripts') ? ' (working tree modified)' : '';
  return [
    '# date: ' + new Date().toString(),
    '# git HEAD: ' + sh('git rev-parse HEAD') + dirty,
    '# bundle: ' + bundlePath + ' sha256 ' + sha,
    '# command: ' + (process.env.GUIDED_COMMAND || 'node ' + process.argv.slice(1).join(' ')) + (process.env.GUIDED_BASE ? '  [GUIDED_BASE=' + process.env.GUIDED_BASE + ']' : ''),
    note ? '# note: ' + note : null,
  ].filter(Boolean).join('\n');
};

// Note: name is the log file stem in the evidence directory; every console.log/console.error line is appended.
exports.tee = (name, note) => {
  fs.mkdirSync(exports.EVIDENCE_DIR, { recursive: true });
  const file = path.join(exports.EVIDENCE_DIR, name + '.log');
  fs.writeFileSync(file, exports.header(note) + '\n');
  const log = console.log.bind(console), err = console.error.bind(console);
  const fmt = (args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log = (...args) => { fs.appendFileSync(file, fmt(args) + '\n'); log(...args); };
  console.error = (...args) => { fs.appendFileSync(file, fmt(args) + '\n'); err(...args); };
  exports.logFile = file;
  return file;
};
