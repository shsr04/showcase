'use strict';
/* ==== 87b-ops-faults.js ==== */
window.__halcyonFile = "87b-ops-faults.js";
{ try {
// Note: OPS.faults: pure model of the unresolved conditions an operations console lists (G1). ACK changes annunciation state only; a condition stays listed until its observation clears.
(() => {
  const OPS = H.ops;
  if (!OPS) { H.error('87b-ops-faults: H.ops core missing'); return; }

  const RANK = { emergency: 4, warning: 3, caution: 2 };
  const CLS_TEXT = { emergency: 'EMERGENCY', warning: 'WARNING', caution: 'CAUTION' };

  // Note: an alarm and a diagnostic describe the same condition when they share the device, the diagnostic code or the run.
  function sameCondition(alarm, d) {
    if (!alarm || !d) return false;
    if (alarm.src && alarm.src === d.device) return true;
    if (alarm.title && d.code && String(alarm.title).includes(d.code)) return true;
    if (d.run && alarm.id && String(alarm.id).endsWith(':' + d.run)) return true;
    return false;
  }

  // Note: candidate devices whose current response must be observed; newest diagnostic per device, bounded.
  function candidateDevices(diag, limit) {
    const seen = new Set(), out = [];
    for (let i = (diag || []).length - 1; i >= 0 && out.length < (limit || 8); i--) {
      const d = diag[i];
      if (d && d.device && !seen.has(d.device)) { seen.add(d.device); out.push(d.device); }
    }
    return out;
  }

  // Note: failed or rejected operations are the reported device conditions the worker view exposes; a later successful operation on the same device and member supersedes one.
  function fromOperations(ops, titleOf) {
    const list = Array.isArray(ops) ? ops : [];
    const out = [];
    for (const o of list) {
      if (!o || !o.error || !o.error.code || !o.device || (o.status !== 'failed' && o.status !== 'rejected')) continue;
      const later = list.some((x) => x && x.device === o.device && x.member === o.member && x.status === 'done' && (x.created || 0) > (o.created || 0));
      if (later) continue;
      out.push({ id: o.id, t: Number.isFinite(o.updated) ? o.updated : o.created, code: o.error.code, device: o.device, title: titleOf ? titleOf(o.error.code) : o.error.code, detail: o.error.detail || '', run: o.origin && o.origin.run || null, program: o.origin && o.origin.program || null, op: o.id });
    }
    return out.sort((a, b) => (a.t || 0) - (b.t || 0));
  }

  // Note: input = { active, history, diag, checks: {device: {reachable, sample, field}}, label(deviceId) }; returns the sorted fault list, newest highest-severity first.
  function build(input) {
    const active = Array.isArray(input.active) ? input.active : [];
    const history = Array.isArray(input.history) ? input.history : [];
    const diag = Array.isArray(input.diag) ? input.diag : [];
    const checks = input.checks || {};
    const label = typeof input.label === 'function' ? input.label : (id) => ({ label: id, room: null, doc: null });
    const latestDiag = new Map();
    for (const d of diag) if (d && d.code) latestDiag.set(d.code + '@' + (d.device || ''), d);
    const items = [];
    const claimed = new Set();
    for (const a of active) {
      const merged = [...latestDiag.values()].filter((d) => sameCondition(a, d));
      for (const d of merged) claimed.add(d.code + '@' + (d.device || ''));
      // Note: the annunciator source can be a host controller; the diagnostic names the device that actually failed.
      const device = (merged[0] && merged[0].device) || a.src || null;
      const dev = device ? label(device) : { label: null, room: null, doc: null };
      items.push({
        key: 'cw:' + a.id, kind: 'cw', cls: a.cls, code: a.code, title: a.title || a.code || a.id, device, deviceLabel: dev.label, doc: dev.doc,
        where: a.where || dev.room || null, src: a.src || null, t: a.t, ack: !!a.acked, ackT: a.ackT || null, ackBy: a.ackBy || null, cond: !!a.cond,
        diags: merged, check: device ? checks[device] || null : null, annunciated: true,
        state: a.cond ? 'present' : 'event',
        stateText: a.cond ? 'Condition present' : 'Event report · no continuous condition measured',
      });
    }
    // Note: a diagnostic whose device still gives no answer stays listed after its annunciation was acknowledged and cleared.
    for (const d of latestDiag.values()) {
      const k = d.code + '@' + (d.device || '');
      if (claimed.has(k) || !d.device) continue;
      const chk = checks[d.device] || null;
      let state = null, stateText = null;
      if (chk && chk.reachable === false) { state = 'present'; stateText = 'No response from this console'; }
      else if (!chk) { state = 'unknown'; stateText = 'Current state not observable from this console'; }
      if (!state) continue;
      const cleared = history.filter((h) => h.what === 'clear' && h.title && String(h.title).includes(d.code)).pop() || null;
      const raised = history.filter((h) => h.what === 'raise' && h.title && String(h.title).includes(d.code)).pop() || null;
      const dev = label(d.device);
      items.push({
        key: 'diag:' + d.id, kind: 'diag', cls: raised ? raised.cls : null, code: d.code, title: d.title || d.code, device: d.device, deviceLabel: dev.label, doc: dev.doc,
        where: dev.room || null, src: d.device, t: d.t, ack: null, ackT: null, ackBy: null, cond: state === 'present', diags: [d], check: chk, annunciated: false,
        annunciationCleared: !!cleared, state, stateText,
      });
    }
    const sev = (x) => RANK[x.cls] || (x.state === 'present' ? 1 : 0);
    items.sort((a, b) => sev(b) - sev(a) || (b.t || 0) - (a.t || 0) || (a.key < b.key ? -1 : 1));
    return items;
  }

  // Note: operator-facing wording; Acknowledged and Cleared are different words for different facts.
  function ackText(item) {
    if (item.kind !== 'cw') return item.annunciationCleared ? 'Annunciation cleared after acknowledge · condition still reported' : 'Not annunciated';
    return item.ack ? 'Acknowledged' : 'Not acknowledged';
  }
  function headline(item) {
    const what = item.diags && item.diags[0] && item.diags[0].title;
    const dev = item.deviceLabel || item.device;
    return item.kind === 'cw' ? item.title : (dev ? dev + ' — ' + (what || item.title) : item.title);
  }
  const classText = (item) => (item.cls ? CLS_TEXT[item.cls] || String(item.cls).toUpperCase() : 'REPORT');

  // Note: category adapters register relation providers: fn(deviceId) -> [{ device, field, label? }] naming independent measurements related to that device, or null.
  const providers = [];
  function addRelation(fn) { if (typeof fn === 'function' && !providers.includes(fn)) providers.push(fn); }
  function related(deviceId) {
    const out = [], seen = new Set();
    for (const fn of providers) {
      let rows = null;
      try { rows = fn(deviceId); } catch (e) { H.error('87b-ops-faults relation provider', e); }
      for (const r of rows || []) {
        const k = r && r.device + '.' + r.field;
        if (r && r.device && r.field && !seen.has(k)) { seen.add(k); out.push(r); }
      }
    }
    return out;
  }

  OPS.faults = { build, fromOperations, candidateDevices, sameCondition, ackText, headline, classText, addRelation, related, RANK };
})();
} catch (e) { __halcyonFileError("87b-ops-faults.js", e); } }
