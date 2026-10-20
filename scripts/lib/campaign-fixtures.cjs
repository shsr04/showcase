'use strict';
// Note: shared fixture lib for the campaign honesty checks (A38-A45, C-006): arbitrary-id data, reference models, the engine API contract and the flag-injection guard.
// Note: fixtures are DATA and a read-only world wrapper; there is no setter for S.*, flags, beats or release state (G11-G14: no flag injection).
// Note: engine owners (camp3 `ident/source/traffic/plans/analysis/evidence`) consume the same file for their RED/GREEN checks.
const path = require('node:path');
const vm = require('node:vm');

// Note: the engine API names of design-camp3.md section 5 (and ident NOTICE of 12:05Z); a missing name is a RED check, never a pass.
const API = {
  ident: ['ident.contentId', 'ident.canon', 'records.normalise', 'records.receive', 'records.holders', 'records.verify', 'audit.census'],
  source: ['sources.define', 'sources.seed', 'sources.offers', 'sources.deliver'],
  traffic: ['traffic.order', 'traffic.progress', 'traffic.classify', 'traffic.queue'],
  plans: ['plans.resolve', 'plans.match'],
  analysis: ['analysis.evaluate', 'analysis.profiles'],
  evidence: ['evidence.evaluate', 'evidence.conclusions', 'evidence.has'],
  existing: ['flight.windows', 'records.get', 'records.list', 'dispatch.call'],
};

// Note: which wave lands which group (implement-brief: waves 2-4); checks print this for every RED line.
const WAVE = { ident: 'wave 2 (ident)', source: 'wave 2-3 (source)', traffic: 'wave 3 (traffic)', plans: 'wave 3 (plans)', analysis: 'wave 3-4 (analysis)', evidence: 'wave 4 (evidence)', existing: 'now' };

// Note: pure path probe over a H.ops-like object; returns {group: [missing names]}.
function probeObject(ops, groups) {
  const out = {};
  for (const g of groups || Object.keys(API)) {
    const miss = API[g].filter((n) => { let v = ops; for (const k of n.split('.')) { v = v == null ? undefined : v[k]; } return typeof v !== 'function'; });
    if (miss.length) out[g] = miss;
  }
  return out;
}

// Note: opens the candidate simulation (no browser); the wrapper exposes read-only evaluation helpers only.
async function world(opts) {
  const { createSimulation } = require('./simulation.cjs');
  const w = createSimulation({ seed: (opts && opts.seed) || 731, directory: (opts && opts.directory) || path.join(__dirname, '../../public/endurance/js') });
  const ev = (c) => vm.runInContext(c, w.sandbox);
  const J = (c) => JSON.parse(ev('JSON.stringify(' + c + ') || "null"'));
  await w.init();
  return {
    w, ev, J,
    jump: (s) => w.jump(s),
    now: () => J('H.ops.clock.t'),
    probe: (groups) => {
      const names = {};
      for (const g of groups || Object.keys(API)) names[g] = J('(' + JSON.stringify(API[g]) + ').filter((n) => { let v = H.ops; for (const k of n.split(".")) v = v == null ? undefined : v[k]; return typeof v !== "function"; })');
      const out = {};
      for (const g of Object.keys(names)) if (names[g].length) out[g] = names[g];
      return out;
    },
  };
}

// Note: arbitrary identifiers: nothing here is a scenario id; `tag` makes every id unique per fixture and the rename map proves id invariance.
const rename = (id, tag) => tag + '-' + String(id).split('').reverse().join('');
function offers(tag, n) {
  const classes = ['safety', 'deadline', 'routine', 'bulk', 'routine'];
  const out = [];
  for (let i = 0; i < (n || 5); i++) out.push({ offerId: tag + ':o' + i, datasetId: tag + ':d' + (i % 3), class: classes[i % classes.length], bytes: (1 + ((i * 7) % 5)) * 4e6, deadline: classes[i % classes.length] === 'deadline' ? 5400 + i * 600 : null, createdAt: i * 10, availableFrom: 0, partialBytes: i === 4 ? 6e6 : 0 });
  return out;
}
function renameOffers(list, tag) { return list.map((o) => Object.assign({}, o, { offerId: rename(o.offerId, tag), datasetId: rename(o.datasetId, tag) })); }

// Note: nested wrapper chain of `depth` programs with arbitrary names; abstract tree, rendered as `RUN <next>` lines by `renderChain` (grammar of the OPS-LANG page, unverified against the parser).
function nestedChain(tag, depth, op) {
  const names = Array.from({ length: depth }, (_, i) => tag + '_w' + i);
  return names.map((name, i) => ({ name, calls: i + 1 < depth ? names[i + 1] : null, op: i + 1 < depth ? null : (op || { device: 'ctl.' + tag, member: 'observe', args: { target: tag + '_t' } }) }));
}
const renderChain = (chain) => chain.map((p) => ({ name: p.name, text: p.calls ? 'RUN ' + p.calls : 'RUN ' + p.op.member }));

// Note: counterfeit package: carries every plot-looking label but no readable evidence (A42: labels and flags never count).
function counterfeit(tag) { return { id: tag + ':pkg', title: 'F9 A RETURN ADDRESS ' + tag, flags: { evidence: true, F9: true, released: true }, frames: [] }; }

// Note: copy then lose one store (A22): store names are arbitrary tags, the record comes from `records.add` of the engine.
const copyLoss = (tag) => ({ record: tag + ':rec', stores: [tag + ':A', tag + ':B'], lose: [[tag + ':A'], [tag + ':A', tag + ':B']] });

// Note: flag-injection guard: a check or fixture user must contain none of these patterns (lint is run by the honesty checks and has a mutant).
const FORBIDDEN_WRITES = [
  /campaign\.state\(\)\.(?:flags|beats|rel|pred|pkg)\b[^;\n]*=[^=]/,
  /\bS\.(?:flags|beats|rel|pred)\b[^;\n]*=[^=]/,
  // Note: restoring an unmodified snapshot is honest; loading a subsystem directly or editing a snapshot part is not.
  /\.persist\.load\(|\bh\.load\(/,
  /\.parts\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*\s*=[^=]/,
  /\bhave\(\s*['"]/,
  /\.flags\.[A-Za-z0-9_]+\s*=[^=]/,
];
function lintInjection(src) {
  const bad = [];
  src.split('\n').forEach((line, i) => {
    if (/^\s*\/\//.test(line)) return;
    for (const re of FORBIDDEN_WRITES) if (re.test(line)) bad.push((i + 1) + ': ' + line.trim().slice(0, 100));
  });
  return bad;
}

// Note: reference contact model (pure): windows are a fixed forecast; transfers checkpoint at block edges; each weakness is a named mutant of the model.
function refReceiver(weak) {
  const BLOCK = 0.5, FORECAST = [{ id: 'w1', open: 100, close: 400 }, { id: 'w2', open: 6100, close: 6400 }, { id: 'w3', open: 12100, close: 12400 }];
  const st = { t: 0, partial: {}, done: {}, log: [] };
  const m = {
    forecast: () => FORECAST.map((w) => Object.assign({}, w)),
    windows(t) {
      // Warning: weak `reuse-closed-window` keeps a window that has already closed in the forecast list.
      return FORECAST.filter((w) => (weak === 'reuse-closed-window' ? true : w.close > t)).map((w) => Object.assign({}, w));
    },
    miss(w) { st.t = w.close; return m.windows(st.t)[0]; },
    // Note: transfer of a package of sizeMB at rate MB/s inside window w; contactEnds = absolute time the link drops (<= w.close).
    transfer(pkg, sizeMB, rate, w, contactEnds) {
      const from = weak === 'restart-from-zero' ? 0 : (st.partial[pkg] || 0);
      const need = sizeMB - from, avail = Math.max(0, Math.min(contactEnds, w.close) - w.open);
      let got = from + Math.min(need, avail * rate);
      if (got >= sizeMB - 1e-9 || weak === 'complete-at-nominal') {
        const finishT = weak === 'complete-at-nominal' ? w.open + sizeMB / rate : w.open + need / rate;
        st.done[pkg] = true; delete st.partial[pkg];
        return { complete: true, gotMB: sizeMB, finishT, startMB: from };
      }
      st.partial[pkg] = Math.floor(got / BLOCK + 1e-9) * BLOCK;
      return { complete: false, gotMB: got, edgeMB: st.partial[pkg], startMB: from, fraction: got / sizeMB };
    },
    archive: (opts) => (opts.cold ? { code: 'E-COM-0602' } : opts.mispointed ? { code: 'E-COM-0604' } : opts.archiveFull ? { code: 'E-COM-0606' } : { code: null }),
  };
  if (weak === 'limits-ignored') m.archive = () => ({ code: null });
  return m;
}

// Note: reference failure model (pure): QA failure consumes inputs and keeps its cause, poor measurements are inconclusive, blocked surveys are blocked with their physical cause.
function refFailures(weak) {
  const QMIN = 0.55;
  return {
    qa(stock, kit, qualityRoll) {
      // Warning: weak `qa-fail-keeps-inputs` returns the kit after a failed unit although it was consumed.
      const failed = qualityRoll < 0.2, after = Object.assign({}, stock);
      after[kit] = (after[kit] || 0) - 1;
      if (failed && weak === 'qa-fail-keeps-inputs') after[kit] += 1;
      return { failed, stock: after, stocked: failed ? 0 : 1, cause: failed ? (weak === 'cause-random' ? 'bad luck' : 'unit failed acceptance test') : null };
    },
    measure(ctx) {
      const good = (weak === 'poor-plate-conclusive' ? true : ctx.quality >= QMIN) && !ctx.partial;
      return { verdict: good ? 'candidate' : 'inconclusive', cause: good ? null : (ctx.partial ? 'partial integration' : ctx.warm ? 'detector warm: quality below ' + QMIN : 'quality below ' + QMIN) };
    },
    survey(ctx) {
      const blocked = ctx.blockedBy !== null && ctx.blockedBy !== undefined;
      return { status: blocked && weak !== 'blocked-survey-success' ? 'blocked' : 'done', cause: blocked ? ctx.blockedBy : null };
    },
  };
}

// Note: reference outcome model (pure): labels are a data table over readable evidence; evidence = distinct contentIds with at least one live holder.
function refOutcome(weak) {
  const TABLE = [{ label: 'Keeping Watch', requires: { distinct: 2, kind: 'observation' } }, { label: 'Survived', requires: { distinct: 0, kind: null } }];
  const evidenceOf = (recs) => recs.filter((r) => r.holders.some((h) => h.ok) || (weak === 'lost-evidence-counts' && r.holders.length));
  const count = (recs, kind) => {
    const live = evidenceOf(recs).filter((r) => !kind || r.kind === kind);
    if (weak === 'copy-counts-twice') return live.reduce((n, r) => n + r.holders.filter((h) => h.ok).length, 0);
    return new Set(live.map((r) => r.contentId)).size;
  };
  const m = {
    outcome(recs, extra) {
      extra = extra || {};
      if (weak === 'label-from-flag' && extra.flags && extra.flags.evidence) return TABLE[0].label;
      if (weak === 'counterfeit-title-counts' && recs.some((r) => /Keeping Watch/i.test(r.title))) return TABLE[0].label;
      for (const row of TABLE) if (count(recs, row.requires.kind) >= row.requires.distinct) return row.label;
      return 'Lost';
    },
    // Note: save/restore round trip; the weak variant recomputes the outcome from flags on restore.
    restore(recs, extra) { return weak === 'restore-rewrites' ? m.outcome(recs.map((r) => Object.assign({}, r, { holders: r.holders.map((h) => Object.assign({}, h, { ok: true })) })), extra) : m.outcome(JSON.parse(JSON.stringify(recs)), extra); },
  };
  return m;
}

module.exports = { refOutcome, refFailures, API, WAVE, probeObject, world, rename, offers, renameOffers, nestedChain, renderChain, counterfeit, copyLoss, FORBIDDEN_WRITES, lintInjection, refReceiver };
