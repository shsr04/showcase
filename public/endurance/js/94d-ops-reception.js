'use strict';
/* ==== 94d-ops-reception.js ==== */
window.__halcyonFile = "94d-ops-reception.js";
{ try {
// Note: C-015 reception status: one derived line from observed receiver, contact and record facts; it stores nothing and starts nothing.
// Note: mechanism only; no scenario identifier, offer name or record id appears here (identity comes from data).
(() => {
  const O = H.ops;
  if (!O) return;
  const safe = (fn, dflt) => { try { const v = fn(); return v === undefined ? dflt : v; } catch (e) { return dflt; } };

  const MB = 1e6;
  const mbText = (b) => (b / MB).toFixed(1);
  // Note: phase slots in order; the last slot is the outcome (stored, partial or failed).
  const SLOTS = [['waiting', 'Waiting for contact'], ['warming', 'Warming'], ['pointing', 'Pointing'], ['receiving', 'Receiving'], ['result', 'Stored']];
  const STATE_TEXT = { received: 'received', partial: 'partial', 'absent-at-source': 'absent at source', corrupt: 'corrupt', 'lost-copy': 'lost copy' };

  // ------------------------------------------------------------ contact windows
  // Note: the contact is the first feasible window that has not closed; a missed pass is simply gone, the forecast successor is never shifted.
  function contactOf(ws, now) {
    const w = (ws || []).find((x) => x && x.feasible !== false && x.close > now);
    if (!w) return null;
    return { state: now >= w.open ? 'open' : 'forecast', id: w.id, endpoint: w.endpoint || null, open: w.open, close: w.close };
  }

  // ------------------------------------------------------------ record state (received / partial / absent at source / corrupt / lost copy)
  const framesOf = (r) => (r && r.data && Array.isArray(r.data.frames) ? r.data.frames : null);
  // Note: received bytes are the byte sizes of the frames that arrived whole; legacy records without frames fall back to the stored MB figure.
  const receivedBytes = (r, fr) => (fr ? fr.filter((f) => f.state === 'present' || f.state === 'corrupt').reduce((a, f) => a + (f.bytes || 0), 0) : Number.isFinite(r.data && r.data.receivedMB) ? r.data.receivedMB * MB : null);
  const totalBytes = (r, fr) => (fr ? fr.reduce((a, f) => a + (f.bytes || 0), 0) : Number.isFinite(r.data && r.data.packageMB) ? r.data.packageMB * MB : null);
  const lastReceipt = (r) => { const rs = (r && r.receipts) || []; return rs.length ? rs[rs.length - 1] : null; };
  function recordState(r) {
    if (!r) return null;
    const fr = framesOf(r);
    const cnt = (s) => (fr ? fr.filter((f) => f.state === s).length : 0);
    const frames = { present: cnt('present'), corrupt: cnt('corrupt'), absent: cnt('absent'), undelivered: cnt('undelivered'), total: fr ? fr.length : null };
    const rc = lastReceipt(r);
    const copies = r.copies || [];
    const flags = [];
    if (copies.length && copies.every((c) => c.ok === false)) flags.push('lost-copy');
    if (rc ? !rc.complete : (r.data && r.data.complete === false)) flags.push('partial');
    if (frames.corrupt) flags.push('corrupt');
    if (frames.absent) flags.push('absent-at-source');
    const state = flags[0] || 'received';
    const rb = receivedBytes(r, fr), tb = totalBytes(r, fr);
    const parts = [STATE_TEXT[state]];
    if (frames.total !== null && frames.total > 0) parts.push(frames.present + ' of ' + frames.total + ' frames present');
    if (frames.undelivered) parts.push(frames.undelivered + ' not received');
    if (frames.corrupt) parts.push(frames.corrupt + ' corrupt at source');
    if (frames.absent) parts.push(frames.absent + ' absent at source');
    if (flags.includes('lost-copy') && state !== 'lost-copy') parts.push('lost copy');
    return { id: r.id, state, flags, frames, receivedBytes: rb, totalBytes: tb, fraction: rb !== null && tb ? rb / tb : (rc ? rc.fraction : null), text: parts.join(' · ') };
  }

  // ------------------------------------------------------------ arrival order and unread
  // Note: arrival is the first receipt, else the first stored copy, else the recorded time.
  const arrivalT = (r) => {
    const rs = ((r && r.receipts) || []).map((x) => x.t).filter(Number.isFinite);
    if (rs.length) return Math.min(...rs);
    const cs = ((r && r.copies) || []).map((c) => c.t).filter(Number.isFinite);
    return cs.length ? Math.min(...cs) : (r && r.provenance ? r.provenance.t : undefined);
  };
  // Note: only a record that arrived during the run (it has a receipt, or arrived at world time >= 0) can be unread; the seeded archive is not news.
  function unread(r, readHas) {
    const t = arrivalT(r);
    const live = !!(r.receipts && r.receipts.length) || t >= 0;
    return Number.isFinite(t) && live && !(readHas && readHas(r.id));
  }
  function arrivals(readHas) {
    return O.records.list((r) => (r.receipts && r.receipts.length) || r.origin && r.origin.kind === 'received' || /^records\.incoming\./.test(r.id))
      .map((r) => ({ id: r.id, title: r.title || r.id, t: arrivalT(r), unread: unread(r, readHas), state: recordState(r).state }))
      .sort((a, b) => (b.t || 0) - (a.t || 0) || String(a.id).localeCompare(String(b.id)));
  }

  // ------------------------------------------------------------ status
  // Note: pure; f = {now, fmt, contact, rx:{mode, frontEnd, lock, requested, transfer:{gotBytes,totalBytes}|null}, last, resume, failure, unread}.
  function derive(f) {
    // Note: gather() returns plain data for the worker bridge, so the default formatter lives here.
    const fmt = f.fmt || ((t) => O.clock.fmt(t));
    const rx = f.rx || {};
    const tr = rx.transfer || null;
    const contact = f.contact || null;
    const active = !!tr || (contact && contact.state === 'open' && rx.requested);
    let phase;
    if (active) {
      phase = rx.mode !== 'active' || !rx.frontEnd ? 'warming' : !rx.lock ? 'pointing' : 'receiving';
    } else if (rx.requested) phase = 'waiting';
    else if (f.failure && (!f.last || f.last.t < f.failure.t)) phase = 'failed';
    else if (f.last && !f.last.complete) phase = 'partial';
    else if (f.last) phase = 'stored';
    else phase = 'waiting';
    const next = contact ? 'next contact ' + fmt(contact.open) : 'no contact in the planning horizon';
    const rs = f.resume || null;
    const resumeText = rs ? 'resumes at ' + mbText(rs.bytes) + ' of ' + mbText(rs.total) + ' MB' : null;
    let line;
    if (phase === 'waiting') line = 'Waiting for contact' + (contact ? ' · ' + (contact.state === 'open' ? 'open now, closes ' + fmt(contact.close) : 'opens ' + fmt(contact.open)) : ' · none in the planning horizon') + (rx.requested ? '' : ' · no reception requested') + (resumeText ? ' · ' + resumeText : '');
    else if (phase === 'warming') line = 'Warming · ' + (rx.mode === 'standby' || !rx.frontEnd ? 'front end off' : rx.mode === 'warming' ? 'front end warming up' : 'receiver ' + rx.mode) + (contact ? ' · contact closes ' + fmt(contact.close) : '');
    else if (phase === 'pointing') line = 'Pointing · no signal lock yet' + (Number.isFinite(rx.pointingDeg) ? ' · dish error ' + rx.pointingDeg.toFixed(2) + ' deg' : '');
    else if (phase === 'receiving') line = 'Receiving · ' + mbText(tr ? tr.gotBytes : 0) + ' of ' + mbText(tr ? tr.totalBytes : 0) + ' MB';
    else if (phase === 'partial') line = 'Partial · ' + (f.last.receivedBytes !== undefined && f.last.receivedBytes !== null && rs ? mbText(rs.bytes) + ' of ' + mbText(rs.total) + ' MB stored' : Math.round((f.last.fraction || 0) * 100) + ' % stored') + ' · ' + (resumeText ? resumeText + ' at the ' : 'continues at the ') + next;
    else if (phase === 'failed') line = 'Failed · ' + f.failure.code + ' ' + f.failure.text;
    else line = 'Stored · ' + f.last.recordId;
    const cur = { waiting: 0, warming: 1, pointing: 2, receiving: 3, stored: 4, partial: 4, failed: 4 }[phase];
    const last = SLOTS.length - 1;
    const phases = SLOTS.map(([id, label], i) => {
      const slot = i === last ? (phase === 'partial' ? ['partial', 'Partial'] : phase === 'failed' ? ['failed', 'Failed'] : ['stored', 'Stored']) : [id, label];
      return { id: slot[0], label: slot[1], state: i < cur ? 'done' : i === cur ? (phase === 'failed' ? 'failed' : 'current') : 'pending' };
    });
    return {
      phase, label: (phases[cur] || {}).label, line, phases, requested: !!rx.requested, contact, nextContact: contact,
      transfer: tr ? { gotBytes: tr.gotBytes, totalBytes: tr.totalBytes, fraction: tr.totalBytes > 0 ? tr.gotBytes / tr.totalBytes : 0 } : null,
      resume: rs, last: f.last || null, failure: f.failure || null, unread: f.unread || 0,
    };
  }

  // Note: facts come from the landed read APIs only: receiver state, flight windows, source offers and records; the traffic owner's progress is used when it exists.
  function gather(opts) {
    opts = opts || {};
    const now = O.clock.t;
    const rcv = safe(() => O.comms.receiver(), null) || {};
    const tr0 = rcv.transfer || null;
    let transfer = null;
    if (tr0) {
      const tp = O.traffic && typeof O.traffic.progress === 'function' && tr0.offerId ? safe(() => O.traffic.progress(tr0.offerId), null) : null;
      const got = tp && Number.isFinite(tp.gotBytes) ? tp.gotBytes : tp && Number.isFinite(tp.bytes) ? tp.bytes : tr0.gotMB * MB;
      const tot = tp && Number.isFinite(tp.totalBytes) ? tp.totalBytes : tp && Number.isFinite(tp.total) ? tp.total : tr0.sizeMB * MB;
      transfer = { gotBytes: got, totalBytes: tot };
    }
    const recs = O.records.list((r) => r.receipts && r.receipts.length);
    const lastRec = recs.sort((a, b) => lastReceipt(b).t - lastReceipt(a).t)[0] || null;
    const ls = lastRec ? recordState(lastRec) : null;
    const lr = lastRec ? lastReceipt(lastRec) : null;
    const offers = safe(() => O.sources.offers(now), []) || [];
    const po = offers.filter((o) => o.partialBytes > 0 && o.completeAt === null && !o.repeat).sort((a, b) => b.partialBytes - a.partialBytes)[0];
    const resume = po ? { offerId: po.offerId, bytes: po.partialBytes, total: po.bytes } : null;
    const fops = O.op.list((o) => o.device === rcv.id && o.member === 'transfer' && O.op.failed(o)).sort((a, b) => b.updated - a.updated)[0];
    const failure = fops && fops.error ? { code: fops.error.code, text: String(fops.error.detail || ''), t: fops.updated } : null;
    const ws = safe(() => O.flight.windows(4), []) || [];
    const requested = !!(rcv.job || (rcv.queue && rcv.queue.length) || rcv.transferOp);
    const readHas = opts.read || null;
    const unreadN = arrivals(readHas || (() => false)).filter((a) => a.unread).length;
    return {
      now, contact: contactOf(ws, now),
      rx: { mode: rcv.mode || 'standby', frontEnd: !!rcv.frontEnd, lock: !!rcv.lock, requested, transfer, pointingDeg: rcv.pointingDeg },
      last: lastRec ? { recordId: lastRec.id, state: ls.state, complete: !!lr.complete, fraction: lr.fraction, t: lr.t, receivedBytes: ls.receivedBytes } : null,
      resume, failure, unread: unreadN,
    };
  }
  const status = (opts) => derive(gather(opts));

  O.reception = { derive, gather, status, contactOf, recordState, arrivalT, unread, arrivals, phases: SLOTS.map((s) => s[0]) };
})();
} catch (e) { H.error('94d-ops-reception: ' + (e && e.message)); } }
