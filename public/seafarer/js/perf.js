// Note: Opt-in profiler (?perf): CPU time per section, GPU time per section from timer queries, shown as a table.
// Note: GPU queries cannot nest, so a section that starts while another runs only gets its CPU time.
export class Perf {
  constructor(renderer) {
    this.gl = renderer.getContext();
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.rows = new Map();
    this.pending = [];
    this.active = false;
    this.interval = 0;
    this.shown = 0;
    this.el = document.createElement('pre');
    this.el.style.cssText = 'position:fixed;left:8px;top:8px;margin:0;padding:8px 10px;background:rgba(0,0,0,.72);color:#d8f0e0;font:12px/1.35 monospace;z-index:10;pointer-events:none';
    document.body.append(this.el);
  }

  row(label) {
    let r = this.rows.get(label);
    if (!r) { r = { cpuAcc: 0, cpu: null, gpu: null }; this.rows.set(label, r); }
    return r;
  }

  begin(label) {
    if (!this.ext || this.active) return null;
    const q = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = true;
    return { label, q };
  }

  end(entry) {
    if (!entry) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.active = false;
    this.pending.push(entry);
  }

  // Note: Runs fn, adds its CPU time to the label and, when gpu is set, wraps it in a timer query.
  section(label, fn, gpu = false) {
    const entry = gpu ? this.begin(label) : null;
    const t = performance.now();
    const out = fn();
    this.row(label).cpuAcc += performance.now() - t;
    this.end(entry);
    return out;
  }

  // Note: Times one mesh's draw on the GPU through its render callbacks.
  hook(label, mesh) {
    let entry = null;
    mesh.onBeforeRender = () => { entry = this.begin(label); };
    mesh.onAfterRender = () => { this.end(entry); entry = null; };
  }

  // Note: Call once per displayed frame with the frame interval in milliseconds.
  endFrame(ms) {
    const gl = this.gl, mix = (old, v) => (old === null ? v : old + (v - old) * 0.1);
    while (this.pending.length && gl.getQueryParameter(this.pending[0].q, gl.QUERY_RESULT_AVAILABLE)) {
      const { label, q } = this.pending.shift();
      if (!gl.getParameter(this.ext.GPU_DISJOINT_EXT)) { const r = this.row(label); r.gpu = mix(r.gpu, gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); }
      gl.deleteQuery(q);
    }
    for (const r of this.rows.values()) { r.cpu = mix(r.cpu, r.cpuAcc); r.cpuAcc = 0; }
    if (ms > 0 && ms < 250) this.interval = this.interval ? this.interval + (ms - this.interval) * 0.1 : ms;
    const now = performance.now();
    if (now - this.shown < 500) return;
    this.shown = now;
    const f = (v) => (v === null ? '    -' : v.toFixed(2).padStart(5));
    const lines = [`${(1000 / this.interval).toFixed(0)} fps  ${this.interval.toFixed(1)} ms  buffer ${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`,
      this.ext ? '' : 'GPU timer queries unavailable', `${'section'.padEnd(16)}  cpu ms  gpu ms`];
    let gpuSum = 0;
    for (const [label, r] of this.rows) { lines.push(`${label.padEnd(16)}  ${f(r.cpu)}   ${f(r.gpu)}`); gpuSum += r.gpu || 0; }
    lines.push(`${'gpu sum'.padEnd(16)}          ${f(gpuSum)}`);
    this.el.textContent = lines.filter(Boolean).join('\n');
  }
}
