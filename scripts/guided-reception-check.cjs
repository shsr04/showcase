#!/usr/bin/env node
'use strict';
// Note: C-015 AC1/2/4 / A20: reception status phases in order, interrupted contact is partial with resume, missed pass gives the next real contact, unread and arrival order, no modal, identity from data.
// Note: evidence class Simulation verified (worker files in Node) plus Source inspected for the no-modal and no-story-id scans; no browser.
// Usage: node scripts/guided-reception-check.cjs [--mutate=NAME]
// Note: mutants: status-collapses-phases | partial-as-char-slice | window-shift | unread-flag-off
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
const mutate = require('./lib/mutate.cjs');

const MUTANTS = ['status-collapses-phases', 'partial-as-char-slice', 'window-shift', 'unread-flag-off'];
const SRC = '94d-ops-reception.js';
const EDITS = {
  'status-collapses-phases': [[SRC, "phase = rx.mode !== 'active' || !rx.frontEnd ? 'warming' : !rx.lock ? 'pointing' : 'receiving';", "phase = 'receiving';"]],
  'partial-as-char-slice': [[SRC, 'const receivedBytes = (r, fr) => ', "const receivedBytes = (r, fr) => String(r.data && r.data.text || '').length; const receivedBytesFrames = (r, fr) => "]],
  'window-shift': [[SRC, 'return { state: now >= w.open ? \'open\' : \'forecast\', id: w.id, endpoint: w.endpoint || null, open: w.open, close: w.close };', 'return { state: now >= w.open ? \'open\' : \'forecast\', id: w.id, endpoint: w.endpoint || null, open: w.open + 60, close: w.close + 60 };']],
  'unread-flag-off': [[SRC, 'return Number.isFinite(t) && live && !(readHas && readHas(r.id));', 'return false;']],
};
const JS = path.join(__dirname, '../public/endurance/js');

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 220))); };
  const w = createSimulation({ seed: 7, directory });
  await w.init();
  const O = w.sandbox.H.ops;
  const R = O.reception;
  if (!R || typeof R.derive !== 'function' || typeof R.status !== 'function' || typeof R.contactOf !== 'function' || typeof R.recordState !== 'function' || typeof R.unread !== 'function') return ['API missing: O.reception (derive, status, contactOf, recordState, unread)'];

  // Note: 1 phases in order, derived from observed receiver facts only.
  const win = { state: 'forecast', open: 5000, close: 5400, endpoint: 'G-2' };
  const base = (rx, extra) => Object.assign({ now: 4000, fmt: (t) => 'T' + t, contact: win, rx: Object.assign({ mode: 'standby', frontEnd: false, lock: false, requested: true, transfer: null }, rx), last: null, resume: null, failure: null }, extra || {});
  const seq = [
    ['waiting', base({})],
    ['warming', base({ mode: 'warming', frontEnd: true, transfer: { gotBytes: 0, totalBytes: 8e6 } }, { contact: Object.assign({}, win, { state: 'open' }) })],
    ['pointing', base({ mode: 'active', frontEnd: true, lock: false, transfer: { gotBytes: 0, totalBytes: 8e6 } }, { contact: Object.assign({}, win, { state: 'open' }) })],
    ['receiving', base({ mode: 'active', frontEnd: true, lock: true, transfer: { gotBytes: 3.5e6, totalBytes: 8e6 } }, { contact: Object.assign({}, win, { state: 'open' }) })],
    ['stored', base({ requested: false }, { last: { recordId: 'rec.x', state: 'received', complete: true, fraction: 1, t: 4500 } })],
  ];
  const ids = [];
  for (const [want, f] of seq) { const s = R.derive(f); ids.push(s.phase); ok(s.phase === want, 'phase ' + want, s.phase); }
  ok(ids.join() === 'waiting,warming,pointing,receiving,stored', 'five distinct phases in order', ids);
  const sw = R.derive(seq[0][1]);
  ok(/Waiting for contact/.test(sw.line) && /T5000/.test(sw.line), 'waiting line names the opening time of the next contact', sw.line);
  const sr = R.derive(seq[3][1]);
  ok(/Receiving/.test(sr.line) && /3\.5 of 8\.0 MB/.test(sr.line) && sr.transfer && Math.abs(sr.transfer.fraction - 0.4375) < 1e-9, 'receiving line shows got and total from bytes', sr.line);
  ok(sr.phases.map((p) => p.state).join() === 'done,done,done,current,pending' && sr.phases.length === 5, 'phase list marks done / current / pending', sr.phases);
  ok(R.derive(seq[1][1]).line !== R.derive(seq[2][1]).line && R.derive(seq[2][1]).line !== sr.line, 'warming, pointing and receiving print different lines');

  // Note: 2 interrupted contact: partial plus resume; a new request waits for the next real contact and keeps the resume point.
  const part = R.derive(base({ requested: false }, { last: { recordId: 'rec.p', state: 'partial', complete: false, fraction: 0.4375, t: 5300 }, resume: { offerId: 'of-1', bytes: 3.5e6, total: 8e6 }, contact: Object.assign({}, win, { open: 9000, close: 9400 }) }));
  ok(part.phase === 'partial' && /Partial/.test(part.line) && /3\.5 of 8\.0 MB/.test(part.line) && /resum/i.test(part.line) && /T9000/.test(part.line) && part.resume && part.resume.bytes === 3.5e6, 'interrupted contact is partial and names the resume point and the next contact', part);
  const again = R.derive(base({ requested: true }, { last: { recordId: 'rec.p', state: 'partial', complete: false, fraction: 0.4375, t: 5300 }, resume: { offerId: 'of-1', bytes: 3.5e6, total: 8e6 }, contact: Object.assign({}, win, { open: 9000, close: 9400 }) }));
  ok(again.phase === 'waiting' && again.resume && /resum/i.test(again.line) && /T9000/.test(again.line), 'a new request waits for the next contact and keeps the resume point', again);
  const failed = R.derive(base({ requested: false }, { failure: { code: 'E-COM-0605', text: 'contact ended before the package was complete', t: 5300 }, last: { recordId: 'rec.p', state: 'partial', complete: false, fraction: 0.5, t: 5200 } }));
  ok(failed.phase === 'failed' && /E-COM-0605/.test(failed.line), 'failure reason is printed with its code', failed.line);
  const cut = R.derive(base({ requested: false }, { failure: { code: 'E-COM-0605', text: 'contact ended before the package was complete', t: 5300 }, last: { recordId: 'rec.p', state: 'partial', complete: false, fraction: 0.5, t: 5300 } }));
  ok(cut.phase === 'partial', 'a cut with a stored partial in the same tick reads partial, not failed', cut.phase);

  // Note: 3 missed pass: the next real contact is the forecast successor, never a shifted copy.
  const wins = [{ id: 'w1', open: 1000, close: 1200, feasible: true, endpoint: 'G-2' }, { id: 'w2', open: 7000, close: 7200, feasible: true, endpoint: 'G-2' }, { id: 'w3', open: 13000, close: 13200, feasible: true }];
  const c0 = R.contactOf(wins, 500), c1 = R.contactOf(wins, 1300), c2 = R.contactOf(wins, 1100);
  ok(c0 && c0.id === 'w1' && c0.open === 1000 && c0.state === 'forecast', 'before the pass: forecast contact is the first window unchanged', c0);
  ok(c2 && c2.id === 'w1' && c2.state === 'open' && c2.close === 1200, 'during the pass the contact is open with its real close', c2);
  ok(c1 && c1.id === 'w2' && c1.open === 7000 && c1.close === 7200, 'after a missed pass the next contact is the successor at its real time', c1);
  const real = O.flight.windows(4);
  const st0 = R.status();
  ok(real.length && st0.nextContact && st0.nextContact.open === real[0].open && st0.nextContact.close === real[0].close, 'live status next contact equals the flight forecast', [st0.nextContact, real[0] && real[0].open]);
  ok(st0.phase === 'waiting' && /Waiting for contact/.test(st0.line), 'live status before any request is waiting', st0.line);

  // Note: 4 live reception through the landed source API: partial delivery then complete delivery; partial is frame-addressable, not a character slice.
  const store = Object.keys(O.services.RSTORES)[0];
  const offs = O.sources.offers(O.clock.t + 1e9).filter((o) => !o.repeat && o.frames.length >= 3 && o.bytes > 4e6);
  ok(offs.length >= 1, 'a seeded multi-frame offer with real byte size exists', offs.length);
  const of = offs[0];
  const ds = O.sources.dataset(of.datasetId);
  const f1 = ds.frames[0].bytes;
  const p1 = O.sources.deliver(of.offerId, { t: O.clock.t, holder: store, via: 'relay', contact: 'C-1', bytesReceived: f1 + 1 + O.traffic.config().ackBlockBytes });
  const rsP = R.recordState(p1);
  const presentBytes = p1.data.frames.filter((f) => f.state === 'present').reduce((a, f) => a + f.bytes, 0);
  ok(rsP.state === 'partial' && rsP.receivedBytes === presentBytes && rsP.receivedBytes !== String(p1.data.text || '').length, 'partial record counts received frames by byte size, not text characters', [rsP.state, rsP.receivedBytes, presentBytes, String(p1.data.text || '').length]);
  ok(rsP.totalBytes === ds.bytes && rsP.frames.undelivered >= 1, 'partial record lists undelivered frames and the dataset total', rsP);
  const st1 = R.status();
  ok(st1.phase === 'partial' && st1.last && st1.last.recordId === p1.id && st1.resume && st1.resume.bytes > 0 && st1.resume.total === ds.bytes, 'live status after a partial delivery is partial with a resume point', [st1.phase, st1.resume]);
  const p2 = O.sources.deliver(of.offerId, { t: O.clock.t + 10, holder: store, via: 'relay', contact: 'C-2', bytesReceived: of.bytes });
  const st2 = R.status();
  ok(st2.phase === 'stored' && st2.last && st2.last.recordId === p2.id && st2.last.state === 'received', 'live status after the complete delivery is stored', [st2.phase, st2.last]);

  // Note: 5 state words: absent at source, corrupt, lost copy and received are different states.
  const mk = (id, frames, copies, receipt) => O.records.add({ id, type: 'RX_PACKAGE', title: id, category: 'comms', data: { text: 'x', frames }, copies, receipts: [], origin: { kind: 'received', producer: 'fx.src', external: true }, producedAt: 100, producedUncertaintyS: 1 });
  const fr = (s) => ({ ordinal: 1, kind: 'text', state: s, bytes: 100 });
  const rOk = mk('fx.r.ok', [fr('present')], [{ store, ok: true, t: 50 }]);
  const rAbs = mk('fx.r.abs', [fr('present'), Object.assign(fr('absent'), { ordinal: 2 })], [{ store, ok: true, t: 51 }]);
  const rCor = mk('fx.r.cor', [fr('present'), Object.assign(fr('corrupt'), { ordinal: 2 })], [{ store, ok: true, t: 52 }]);
  const rLost = mk('fx.r.lost', [fr('present')], [{ store, ok: false, t: 53 }]);
  const got = [rOk, rAbs, rCor, rLost].map((r) => R.recordState(r).state);
  ok(got.join() === 'received,absent-at-source,corrupt,lost-copy', 'received / absent-at-source / corrupt / lost-copy are distinct states', got);
  const txt = [rOk, rAbs, rCor, rLost, p1].map((r) => R.recordState(r).text);
  ok(new Set(txt).size === 5 && /absent at source/.test(txt[1]) && /corrupt/.test(txt[2]) && /lost copy/.test(txt[3]) && /partial/.test(txt[4]), 'state texts name each case', txt);

  // Note: 6 unread and arrival order: newest arrival first; only run arrivals can be unread; reading clears one record.
  const arr = R.arrivals(() => false);
  ok(arr.length >= 2 && arr.every((a, i) => i === 0 || a.t <= arr[i - 1].t), 'arrivals are ordered newest first', arr.map((a) => a.t));
  const unreadAll = arr.filter((a) => a.unread);
  ok(unreadAll.length >= 2 && R.unread(p2, () => false) === true, 'a record that arrived during the run is unread', unreadAll.length);
  ok(R.unread(p2, (id) => id === p2.id) === false && R.arrivals((id) => id === p2.id).find((a) => a.id === p2.id).unread === false, 'reading clears only that record', null);
  const seeded = O.records.list().find((r) => !(r.receipts || []).length && r.provenance && Number.isFinite(r.provenance.t) && r.provenance.t < 0);
  ok(seeded && R.unread(seeded, () => false) === false, 'a seeded archive record is not news', seeded && seeded.id);
  ok(R.status({ read: (id) => id === p2.id }).unread === unreadAll.length - 1, 'status counts unread records and honours the read set', R.status({ read: () => false }).unread);

  // Note: 7 no modal and identity from data: no dialog in the reception UI, no story identifier in the new code.
  const read = (f) => fs.readFileSync(path.join(directory || JS, f), 'utf8');
  const code = ['94d-ops-reception.js', '87r-ops-recfacts.js'].map((f) => { try { return read(f); } catch (e) { return ''; } }).join('\n');
  ok(code.length > 0 && !/\b(confirm|alert|prompt)\(|modal|alertdialog|showModal/i.test(code), 'new reception/provenance code opens no modal or dialog');
  const ui = read('87-ops-ui.js'); const a = ui.indexOf('function recordsView'), b = ui.indexOf('RENDER.notices =');
  ok(a > 0 && b > a && !/\b(confirm|alert|prompt)\(|modal|alertdialog|showModal/i.test(ui.slice(a, b)), 'the records view opens no modal or dialog');
  ok(!/R-0931|TL-11[89]|TL-120|7F|Ionescu|Thalia|Kimura/.test(code), 'new code names no scenario identity (R-0931, TL-118..120 stay data)');
  const alltext = O.sources.datasets().map((d) => O.sources.text(d.datasetId)).join('\n') + O.records.list().map((r) => JSON.stringify(r.data)).join('\n');
  ok(/R-0931/.test(alltext) && /TL-118/.test(alltext) && /TL-119/.test(alltext) && /TL-120/.test(alltext), 'R-0931 and TL-118..120 are present as data in datasets/records');
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    let fails;
    try { fails = await body(); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok reception check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'recv-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
