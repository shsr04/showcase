'use strict';
// Note: shared fixtures of the analysis and forecast checks: boot, typed observation records, fixture forecast producer, state hash.
const { createSimulation } = require('./simulation.cjs');

async function boot(directory) {
  const w = createSimulation({ seed: 7, directory });
  await w.init();
  const O = w.sandbox.H.ops;
  const store = Object.keys(O.services.RSTORES)[0];
  const store2 = Object.keys(O.services.RSTORES)[1];
  let n = 0;
  const base = (t) => ({ type: 'SCI_REC', copies: [{ store, ok: true, t }], provenance: { source: 'science.telescope', t }, origin: { kind: 'produced', producer: 'science.telescope', external: false }, producedAt: t });
  // Note: exposure through the real flight measurement model, stored as a record with typed measurements.
  function exposure(target, start, q, o = {}) {
    const ms = O.flight.measure(target, { start, t: start + 40, instrument: o.instrument || 'science.telescope', durationS: o.partial ? 12 : 40, requestedS: 40, quality: q, pointingDeg: o.pointingDeg === undefined ? 0.02 : o.pointingDeg, partial: !!o.partial, inEclipse: false });
    if (o.value !== undefined) { ms[0].value = o.value; ms[0].sigma = o.sigma === undefined ? 0.3 : o.sigma; }
    const id = 'fx.rec.' + (++n);
    const origin = Object.assign({}, base(start).origin, o.inputs ? { inputs: o.inputs } : {});
    O.services.addRecord(Object.assign(base(start), { id, title: id, origin, data: { text: 'x', measurements: ms } }));
    return id;
  }
  const epoch = () => O.analysis.pulse('limb-point', 30000).next;
  // Note: fixture forecast producer: an external actor with no onboard input.
  const fsrc = { id: 'fx.forecaster', kind: 'actor', external: true, inputs: [], output: { kind: 'forecast', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never' }, clockClass: 'g2.ingress' };
  function forecast(spec, producedAt, receivedAt, id) {
    if (!O.sources.source(fsrc.id)) O.sources.define(fsrc);
    const ds = O.sources.produce(fsrc.id, producedAt, () => ({ title: 'forecast ' + (id || ''), frames: [O.analysis.forecastFrame(spec)] }));
    const off = O.sources.offers(producedAt).find((x) => x.datasetId === ds.datasetId);
    return O.sources.deliver(off.offerId, { t: receivedAt, holder: store, via: 'relay', contact: 'C-F', bytesReceived: off.bytes });
  }
  const hash = () => O.ident.contentId({ s: O.sources.list(), d: O.sources.datasets().map((d) => d.contentId), o: O.sources.offers(1e9), snap: O.persist.snapshot().parts.sources });
  return { w, O, store, store2, exposure, epoch, forecast, hash };
}
module.exports = { boot };
