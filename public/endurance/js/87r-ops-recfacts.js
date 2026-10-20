'use strict';
/* ==== 87r-ops-recfacts.js ==== */
window.__halcyonFile = "87r-ops-recfacts.js";
{ try {
// Note: C-005 record fact rows (Source, Produced, Received at, Copy held, Consult at, Claims, Reception): derived from the provenance view and record data fields, never from content text.
// Note: pure read-only helper; terminals and document views render the rows it returns.
(() => {
  const OPS = H.ops;
  if (!OPS) return;
  const safe = (fn, dflt) => { try { const v = fn(); return v === undefined ? dflt : v; } catch (e) { return dflt; } };

  const storeName = (id) => { const s = safe(() => OPS.recordStores.list().find((x) => x.id === id), null); return s ? s.label : id; };
  // Note: consult points are the terminals that list the record; stores and sources are never consult points.
  function consultAt(r, view) {
    const ids = Array.isArray(r.readAt) ? r.readAt : [];
    const names = ids.map((id) => safe(() => OPS.term.get(id), null)).filter(Boolean).map((t) => t.label);
    if (names.length) return { value: names.slice(0, 3).join(' · ') + (names.length > 3 ? ' · +' + (names.length - 3) + ' more' : ''), state: 'declared', names };
    const row = view.rows.find((x) => x.label === 'Consult at');
    return row ? { value: row.value, state: row.status, names: [] } : { value: 'not offered at a console', state: 'none', names: [] };
  }

  // Note: recordFacts(id, fromTerminal?) -> {rows:[{label, value, state}], state, frames}; state is received / partial / absent-at-source / corrupt / lost-copy.
  function recordFacts(id) {
    const r = OPS.records.get(id);
    const view = OPS.provenance && OPS.provenance.view ? OPS.provenance.view(id) : null;
    if (!r || !view) return null;
    const row = (label) => view.rows.find((x) => x.label === label) || { label, value: 'unknown', status: 'unknown' };
    const rs = OPS.reception ? OPS.reception.recordState(r) : { state: 'received', text: 'received', frames: {} };
    const out = [];
    const add = (label, value, state) => out.push({ label, value, state });

    const src = row('Source');
    add('Source', String(src.value).replace(/ \(external\)$/, ' · external, not aboard').replace(/ \(onboard\)$/, ' · aboard'), src.status);
    const pr = row('Produced at');
    add('Produced', pr.value, pr.status);
    const rcv = row('Received at');
    add('Received at', rcv.value, rcv.status);
    const held = row('Copy held');
    const items = held.value === 'none' ? [] : String(held.value).split(', ');
    const alive = items.filter((x) => !/ \(lost\)$/.test(x)).map(storeName);
    const lost = items.filter((x) => / \(lost\)$/.test(x)).map((x) => storeName(x.replace(/ \(lost\)$/, '')));
    add('Copy held', items.length ? (alive.length ? 'held at ' + alive.join(', ') : 'no surviving copy') + (lost.length ? ' · lost: ' + lost.join(', ') : '') : 'no stored copy', held.status);
    const c = consultAt(r, view);
    add('Consult at', c.value, c.state);
    const claims = view.rows.filter((x) => /^Claim: /.test(x.label));
    const made = claims.filter((x) => x.status !== 'unknown');
    add('Claims', made.length ? made.map((x) => x.label.slice(7) + ' ' + x.status).join(', ') + ' · unverified' : 'none made', made.length ? 'claimed' : 'none');
    add('Reception', rs.text, rs.state);
    return { rows: out, consult: c.names, state: rs.state, flags: rs.flags || [], frames: view.frames || [] };
  }

  OPS.recordFacts = recordFacts;
})();
} catch (e) { H.error('87r-ops-recfacts: ' + (e && e.message)); } }
