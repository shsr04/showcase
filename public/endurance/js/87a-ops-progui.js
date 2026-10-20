'use strict';
/* ==== 87a-ops-progui.js ==== */
window.__halcyonFile = "87a-ops-progui.js";
{ try {
// Note: C-011 programming terminal model (spec G2/H4b): grouped searchable program rows, control -> binding -> procedure chain, parameter table, exact Save messages.
// Note: everything here derives from installed registrations (OPS.prog, OPS.lang.bindings, OPS.controls, OPS.runs); no origin or program id is named.
(() => {
  const OPS = H.ops;
  if (!OPS) { H.error('87a-ops-progui: H.ops core missing'); return; }
  const safe = (fn, d) => { try { return fn(); } catch (e) { return d; } };
  const P = () => (OPS.prog && OPS.prog.list && OPS.prog.get ? OPS.prog : null);
  const LG = () => (OPS.lang && OPS.lang.bindings ? OPS.lang : null);
  const KIND_NOUN = { button: 'Button', switch: 'Switch', key: 'Key switch', selector: 'Selector' };

  // ------------------------------------------------------------ source scanning (installed or draft text)
  // Note: operand lines of a BINDING entry: the indented "name = value" lines after its RUN up to REPEAT/END/next ON; `source` picks the entry of a multi-ON program.
  function parseOperands(text, source) {
    const out = [];
    let inRun = false, active = !source;
    for (const ln of String(text || '').split('\n')) {
      const on = /^\s*ON\s+(\S+)/.exec(ln);
      if (on) { active = !source || on[1] === source; inRun = false; }
      if (!active) continue;
      if (/\bRUN\b/.test(ln) && (on || /^\s*RUN\b/.test(ln))) { inRun = true; continue; }
      if (/^\s*(REPEAT|END)\b/.test(ln)) { inRun = false; continue; }
      if (!inRun) continue;
      const m = /^\s+([a-z_][a-z0-9_]*)\s*=\s*(.+?)\s*$/.exec(ln.replace(/\s+(#|--).*$/, ''));
      if (m) out.push({ name: m[1], value: m[2] });
    }
    return out;
  }
  // Note: SETTINGS lines "name : TYPE = default" of a procedure.
  function parseSettings(text) {
    const out = [];
    let inSet = false;
    for (const ln of String(text || '').split('\n')) {
      if (/^\s*SETTINGS\b/.test(ln)) { inSet = true; continue; }
      if (/^\s*(STATE|STEPS|END)\b/.test(ln)) inSet = false;
      if (!inSet) continue;
      const m = /^\s+([a-z_][a-z0-9_]*)\s*:\s*([^=]+?)\s*(?:=\s*(.+?))?\s*$/.exec(ln.replace(/\s+(#|--).*$/, ''));
      if (m) out.push({ name: m[1], type: m[2].trim(), default: m[3] === undefined ? null : m[3] });
    }
    return out;
  }
  function parseBindingHead(text) {
    const t = String(text || '');
    const on = /^\s*ON\s+([a-z][\w.]*)\s+([A-Z][A-Z_]*)/m.exec(t);
    const run = /^\s*RUN\s+([a-z][a-z0-9_]*)/m.exec(t);
    const rep = /^\s*REPEAT\s+([A-Z]+)/m.exec(t);
    return { source: on ? on[1] : null, event: on ? on[2] : null, target: run ? run[1] : null, repeat: rep ? rep[1] : null };
  }
  // Note: a value that depends on the triggering event cannot be shown before the trigger.
  const isRuntimeValue = (v) => /\bevent\./.test(String(v || ''));

  // ------------------------------------------------------------ names and control labels
  const humanName = (name) => String(name || '').replace(/^bind\./, '').replace(/[._]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
  const termLabel = (id) => { const t = OPS.term && OPS.term.get ? OPS.term.get(id) : null; return t ? t.label : id || ''; };
  const equipLabel = (id) => { const e = OPS.equip && OPS.equip.get ? safe(() => OPS.equip.get(id), null) : null; return e && e.label ? e.label : null; };
  // Note: an event source is equipment, or a member of equipment (parent label plus the member name).
  function sourceLabel(id) {
    const own = equipLabel(id);
    if (own) return own;
    const m = /^(.+)\.([^.]+)$/.exec(String(id || ''));
    const parent = m ? equipLabel(m[1]) : null;
    return parent ? parent + ' ' + humanName(m[2]).toLowerCase() : String(id || 'event');
  }
  // Note: label of any registered control: legend lines of the panel plate (human), else its registered label.
  function controlInfo(id) {
    const d = id && OPS.controls && OPS.controls.get ? safe(() => OPS.controls.get(id), null) : null;
    if (!d) return null;
    const pc = OPS.panelControls && OPS.panelControls.record ? safe(() => OPS.panelControls.record(id), null) : null;
    const lines = Array.isArray(d.legendLines) && d.legendLines.length ? d.legendLines : (pc && Array.isArray(pc.legendLines) && pc.legendLines.length ? pc.legendLines : null);
    const legend = lines ? (OPS.grid && OPS.grid.legend ? OPS.grid.legend(lines, ' / ') : lines.join(' / ')) : (typeof d.legend === 'string' && d.legend ? d.legend : d.label || id);
    const noun = KIND_NOUN[d.kind] || 'Control';
    const place = (pc && pc.stationLabel) || (d.location && d.location.room) || null;
    const anchor = (pc && pc.anchor) || d.progTerminal || null;
    return { id, kind: d.kind, noun, legend, label: d.label || id, human: noun + ' ' + legend, place, anchor, area: d.location ? d.location.area || null : null };
  }
  // Note: "Start control: REPAIR · LINK B / MAIN — <panel>, beside this terminal" (spec H4b), derived from the control and its station.
  function startControlText(id, termId) {
    const c = controlInfo(id);
    if (!c) return null;
    const where = c.place ? (c.anchor && termId && c.anchor === termId ? c.place + ', beside this terminal' : c.anchor ? c.place + ', beside ' + termLabel(c.anchor) : c.place) : '';
    return 'Start control: ' + c.legend + (where ? ' — ' + where : '');
  }

  // ------------------------------------------------------------ starts: how a program is started (installed registrations)
  function startOf(s) {
    const ctl = s.source ? controlInfo(s.source) : null;
    const o = { raw: s, kind: s.kind, via: s.via || null, viaName: s.name || null, rev: s.rev === undefined ? null : s.rev, event: s.event || null, source: s.source || null, condition: s.condition || null, repeat: s.repeat || null, control: ctl };
    if (ctl && (s.kind === 'binding' || s.kind === 'event')) {
      o.type = 'control';
      o.text = ctl.human + (s.event && s.event !== 'PRESSED' ? ' (' + String(s.event).toLowerCase() + ')' : '');
    } else if (s.kind === 'binding' || s.kind === 'event') {
      o.type = 'automatic';
      o.text = 'Automatic: ' + sourceLabel(s.source) + ' ' + (s.event || '');
    } else if (s.kind === 'edge' || s.kind === 'level') { o.type = 'automatic'; o.text = 'Automatic: when ' + s.condition; }
    else if (s.kind === 'schedule') { o.type = 'schedule'; o.text = 'Schedule ' + s.condition; }
    else if (s.kind === 'controller') { o.type = 'automatic'; o.text = 'Continuous controller' + (s.rate ? ' at ' + s.rate : ''); }
    else if (s.kind === 'rule') { o.type = 'automatic'; o.text = 'Rule ' + humanName(s.name) + (s.condition ? ' (' + s.condition + ')' : ''); }
    else { o.type = 'program'; o.text = 'Called by ' + humanName(s.name); }
    o.text = o.text.replace(/\s+/g, ' ').trim();
    return o;
  }
  function startsOf(programId) {
    const K = OPS.consoles;
    const raw = K && K.programStarts ? safe(() => K.programStarts(programId), []) || [] : [];
    return raw.map(startOf);
  }
  const RANK = { control: 0, automatic: 1, schedule: 2, program: 3 };
  // Note: the start named in the Save message: the selected control if it applies, else physical controls first, then automatic starts; the rest go to an expandable list.
  function primaryStart(starts, ctlId) {
    const list = starts.slice().sort((a, b) => RANK[a.type] - RANK[b.type]);
    const ctx = ctlId ? list.find((s) => s.source === ctlId && s.type === 'control') : null;
    const first = ctx || list[0] || null;
    return { primary: first, others: list.filter((s) => s !== first) };
  }

  // ------------------------------------------------------------ Save messages (spec G2): exact wording, no dispatch
  function saveMessage(r, ctx) {
    ctx = ctx || {};
    const diags = (r && r.diags) || [];
    const errs = diags.filter((d) => d.severity !== 'warning');
    if (r && r.ok && r.installed === false) return { kind: 'nochange', text: 'No change. Revision r' + r.rev + ' remains installed.', rev: r.rev, others: [] };
    if (r && r.ok) {
      const st = ctx.starts || (ctx.programId ? startsOf(ctx.programId) : []);
      const { primary, others } = primaryStart(st, ctx.controlId);
      return { kind: 'ok', rev: r.rev, text: 'Revision r' + r.rev + ' saved. ' + (primary ? 'Start from: ' + primary.text + '.' : 'No start configured.'), primary, others };
    }
    // Note: a refused draft (validation) keeps the installed revision; capability and store failures state their own cause.
    const validation = !!(r && (r.diagId || /draft is kept/.test(r.note || ''))) && errs.length > 0 && !errs.every((d) => /^V-CAP-/.test(d.code || ''));
    const rev = r && r.rev !== null && r.rev !== undefined ? r.rev : null;
    if (validation) return { kind: 'invalid', rev, text: 'Program is invalid! Changes not applied.', detail: rev !== null ? 'Revision r' + rev + ' remains installed.' : 'Nothing is installed.', others: [] };
    const cause = (errs[0] && (errs[0].msg || errs[0].title)) || (r && r.note) || 'unknown cause';
    return { kind: 'failed', rev, text: 'Save failed: ' + cause + '.', detail: rev !== null ? 'Revision r' + rev + ' remains installed.' : 'Nothing is installed.', others: [] };
  }

  // ------------------------------------------------------------ parameter table: effective operand values with source and override
  const fmtArg = (v) => {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'object' && v.ref) return v.ref;
    if (typeof v === 'object' && v.id) return v.id;
    if (OPS.isQty && OPS.isQty(v)) return OPS.qtyFormat(v);
    if (typeof v === 'object') return safe(() => JSON.stringify(v), String(v));
    return String(v);
  };
  // Note: rows for one (binding, procedure) pair; draft texts, when given, add the unsaved effective values beside the installed ones.
  function paramTable(o) {
    const pg = P();
    if (!pg || !o.procId) return null;
    const proc = safe(() => pg.get(o.procId), null);
    if (!proc || !proc.active) return null;
    const bnd = o.bindingId ? safe(() => pg.get(o.bindingId), null) : null;
    const procText = proc.active.text, bndText = bnd && bnd.active ? bnd.active.text : null;
    const sets = parseSettings(procText);
    // Note: a binding program may hold one ON entry per control; the entry of the selected control supplies the operands.
    const entry = bnd ? (bnd.bindings || []).find((b) => o.source && b.source === o.source) || (bnd.bindings || [])[0] || null : null;
    const ops = entry ? (entry.operands || []).map((x) => ({ name: x.name, value: x.value })) : bndText ? parseOperands(bndText) : [];
    const dProc = o.draftProc !== undefined && o.draftProc !== null && o.draftProc !== procText ? parseSettings(o.draftProc) : null;
    const dOps = o.draftBinding !== undefined && o.draftBinding !== null && bndText !== null && o.draftBinding !== bndText ? parseOperands(o.draftBinding, entry ? entry.source : null) : null;
    const accepted = acceptedWork(o.procId);
    const eff = (settings, operands, name) => {
      const def = (settings.find((s) => s.name === name) || {}).default;
      const op = operands.find((x) => x.name === name);
      return { value: op ? op.value : def === undefined ? null : def, def: def === undefined ? null : def, op };
    };
    const rows = sets.map((s) => {
      const cur = eff(sets, ops, s.name);
      let source, note;
      if (cur.op) {
        if (isRuntimeValue(cur.op.value)) { source = 'Resolved when triggered'; note = 'from binding ' + o.bindingId + ' r' + bnd.active.rev; }
        else { source = 'From binding'; note = 'overrides procedure default'; }
      } else { source = 'Procedure default'; note = o.bindingId ? 'not supplied by binding' : 'used by callers that omit it'; }
      const row = { name: s.name, type: s.type, value: cur.value, source, note, procDefault: cur.def, overridden: !!cur.op, fromBinding: !!cur.op };
      if (dProc || dOps) {
        const d = eff(dProc || sets, dOps || ops, s.name);
        if (d.value !== cur.value) row.draft = d.value === null ? '—' : d.value;
        if (dProc) { const dd = (dProc.find((x) => x.name === s.name) || {}).default; if (dd !== undefined && dd !== s.default) row.draftDefault = dd; }
      }
      row.accepted = accepted.filter((a) => a.args[s.name] !== undefined).map((a) => ({ run: a.run, status: a.status, value: a.args[s.name] }));
      return row;
    });
    return { procId: o.procId, procRev: proc.active.rev, bindingId: o.bindingId || null, bindingRev: bnd && bnd.active ? bnd.active.rev : null, rows, draft: !!(dProc || dOps), accepted };
  }
  // Note: arguments accepted by work that is still active; installing a new revision never rewrites them.
  function acceptedWork(procId) {
    const R = OPS.runs && OPS.runs.list ? OPS.runs : null;
    if (!R) return [];
    return (safe(() => R.list({ program: procId, status: ['running', 'waiting'] }), []) || []).map((r) => ({ run: r.id, status: r.status, binding: r.origin ? r.origin.binding : null, args: Object.fromEntries(Object.entries(r.args || {}).map(([k, v]) => [k, fmtArg(v)])) }));
  }

  // ------------------------------------------------------------ program rows: grouped, human name first, searchable
  const GROUPS = [['binding', 'Control bindings'], ['procedure', 'Procedures'], ['auto', 'Automatic programs']];
  function groupOf(p) { return p.kind === 'binding' ? 'binding' : p.kind === 'procedure' ? 'procedure' : 'auto'; }
  // Note: one row per program listed for the terminal; searchable text covers names, ids, hosts, physical control legends/labels and the equipment the program names.
  function rows(termId, query) {
    const pg = P();
    if (!pg) return [];
    const list = safe(() => pg.list(termId), []) || [];
    const lg = LG();
    const binds = lg ? safe(() => lg.bindings(), []) || [] : [];
    const byProg = new Map();
    for (const b of binds) { if (!byProg.has(b.program)) byProg.set(b.program, []); byProg.get(b.program).push(b); }
    const q = String(query || '').trim().toLowerCase();
    const terms = q ? q.split(/\s+/) : [];
    const out = [];
    for (const p of list) {
      const g = groupOf(p);
      const mine = byProg.get(p.id) || [];
      let name = p.label || humanName(p.name || p.id);
      const ctls = [];
      const hay = [p.id, p.name, p.kind, p.host, p.subsystem, termLabel(p.host)];
      if (g === 'binding') {
        for (const b of mine) {
          const c = controlInfo(b.source);
          if (c) ctls.push(c);
          hay.push(b.source, b.event, b.target, b.targetName, humanName(b.target || b.targetName));
          for (const o of b.operands || []) hay.push(o.name, o.value, equipLabel(String(o.value)));
        }
        const c0 = ctls[0];
        const tgt = mine[0] ? humanName(mine[0].targetName || mine[0].target) : '';
        name = mine.length > 1 ? humanName(p.name) + (tgt ? ' → ' + tgt : '') + ' (' + mine.length + ' controls)' : c0 ? c0.human + (tgt ? ' → ' + tgt : '') : tgt ? humanName(p.name) + ' → ' + tgt : name;
        for (const c of ctls) hay.push(c.id, c.label, c.legend, c.place);
      } else {
        const full = safe(() => pg.get(p.id), null);
        const text = full && full.active ? full.active.text : '';
        for (const s of parseSettings(text)) { hay.push(s.name, s.default, s.default ? equipLabel(s.default) : null); }
        const trig = full && full.triggeredBy ? full.triggeredBy : [];
        for (const t of trig) { hay.push(t.id, t.source); const c = controlInfo(t.source); if (c) { hay.push(c.id, c.label, c.legend, c.place); ctls.push(c); } }
      }
      const blob = hay.filter((x) => x !== null && x !== undefined && x !== '').join(' • ').toLowerCase();
      if (terms.length && !terms.every((t) => blob.includes(t))) continue;
      out.push({ id: p.id, group: g, name, kind: p.kind, rev: p.activeRev, host: p.host, running: !!p.running, hasDraft: !!p.hasDraft, controls: ctls.map((c) => c.id) });
    }
    return out.sort((a, b) => GROUPS.findIndex((x) => x[0] === a.group) - GROUPS.findIndex((x) => x[0] === b.group) || a.name.localeCompare(b.name));
  }

  // ------------------------------------------------------------ chain: control -> binding+args -> procedure+defaults -> run -> work order -> jobs
  function latestRun(procId, bindingId) {
    const R = OPS.runs && OPS.runs.list ? OPS.runs : null;
    if (!R) return null;
    const rs = safe(() => R.list({ program: procId }), []) || [];
    const mine = bindingId ? rs.filter((r) => r.origin && r.origin.binding === bindingId) : rs;
    return (mine.length ? mine : bindingId ? [] : rs).slice().sort((a, b) => (b.started || 0) - (a.started || 0))[0] || null;
  }
  // Note: resolves the triple for a selected program: the binding, the procedure and the start control it implies.
  function resolve(programId, pref) {
    const pg = P();
    const g = pg && programId ? safe(() => pg.get(programId), null) : null;
    if (!g) return null;
    pref = pref || {};
    const out = { program: g, binding: null, bindingView: null, proc: null, control: null, starts: [], callers: [] };
    if (g.kind === 'binding') {
      out.binding = g;
      out.entries = g.bindings || [];
      out.bindingView = (pref.controlId && out.entries.find((e) => e.source === pref.controlId)) || out.entries[0] || null;
      const tid = out.bindingView && out.bindingView.target;
      out.proc = tid ? safe(() => pg.get(tid), null) : null;
      out.control = out.bindingView ? controlInfo(out.bindingView.source) : null;
      out.starts = startsOf(g.id);
      return out;
    }
    if (g.kind === 'procedure') {
      out.proc = g;
      out.callers = (g.triggeredBy || []).map((b) => ({ id: b.program, rev: b.rev, source: b.source, event: b.event, repeat: b.repeat, control: controlInfo(b.source) }));
      const pick = (pref.bindingId && out.callers.find((c) => c.id === pref.bindingId && (!pref.controlId || c.source === pref.controlId))) || (pref.bindingId && out.callers.find((c) => c.id === pref.bindingId)) || (pref.controlId && out.callers.find((c) => c.source === pref.controlId)) || out.callers.find((c) => c.control) || out.callers[0] || null;
      if (pick) { out.binding = safe(() => pg.get(pick.id), null); out.entries = out.binding ? out.binding.bindings || [] : []; out.bindingView = out.entries.find((e) => e.source === pick.source && e.target === g.id) || out.entries.find((e) => e.target === g.id) || out.entries[0] || null; out.control = pick.control; }
      out.starts = startsOf(g.id);
      return out;
    }
    out.starts = startsOf(g.id);
    return out;
  }
  function chain(programId, pref) {
    const r = resolve(programId, pref);
    if (!r) return null;
    const nodes = [];
    const auto = r.starts.find((s) => s.type !== 'control' && s.type !== 'program');
    if (r.control) nodes.push({ id: 'control', kind: 'control', title: r.control.human, sub: r.control.place || '', name: r.control.human, trail: '', target: { control: r.control.id } });
    else if (auto) nodes.push({ id: 'trigger', kind: 'trigger', title: auto.text, sub: 'Automatic trigger', name: auto.text, trail: '', target: null });
    else if (r.program.kind === 'binding' && r.bindingView) { const nm = (equipLabel(r.bindingView.source) || r.bindingView.source) + ' ' + r.bindingView.event; nodes.push({ id: 'trigger', kind: 'trigger', title: nm, sub: 'Event source', name: nm, trail: '', target: null }); }
    if (r.binding) {
      const ops = r.bindingView && r.bindingView.operands ? r.bindingView.operands : [];
      nodes.push({ id: 'binding', kind: 'binding', title: 'Binding r' + (r.binding.active ? r.binding.active.rev : '—'), sub: r.binding.id + (ops.length ? ' · ' + ops.map((o) => o.name + '=' + o.value).join(', ') : ''), name: r.binding.id, trail: 'r' + (r.binding.active ? r.binding.active.rev : '—'), target: { program: r.binding.id } });
    }
    if (r.proc) {
      const defs = parseSettings(r.proc.active ? r.proc.active.text : '').filter((s) => s.default !== null).slice(0, 3);
      const others = r.proc === r.program ? r.callers.length : 0;
      nodes.push({ id: 'procedure', kind: 'procedure', title: humanName(r.proc.name) + ' r' + (r.proc.active ? r.proc.active.rev : '—'), sub: r.proc.id + (defs.length ? ' · defaults ' + defs.map((s) => s.name).join(', ') : '') + (others > 1 ? ' · ' + others + ' callers' : ''), name: humanName(r.proc.name), trail: 'r' + (r.proc.active ? r.proc.active.rev : '—'), target: { program: r.proc.id } });
    } else if (r.program.kind !== 'binding') {
      nodes.push({ id: 'procedure', kind: 'procedure', title: humanName(r.program.name) + ' r' + (r.program.active ? r.program.active.rev : '—'), sub: r.program.id + ' · ' + r.program.kind, name: humanName(r.program.name), trail: 'r' + (r.program.active ? r.program.active.rev : '—'), target: { program: r.program.id } });
    }
    const subject = r.proc || r.program;
    const run = subject ? latestRun(subject.id, r.binding ? r.binding.id : null) : null;
    nodes.push(run
      ? { id: 'run', kind: 'run', title: 'Run ' + run.id, sub: run.status + (Number.isFinite(run.started) ? ' · ' + OPS.clock.fmt(run.started) : ''), name: run.id + (Number.isFinite(run.started) ? ' · ' + OPS.clock.fmt(run.started) : ''), trail: String(run.status || ''), target: { run: run.id } }
      : { id: 'run', kind: 'run', title: 'No run yet', sub: 'Nothing started from this path', name: 'No run yet', trail: '', target: null, pending: true });
    if (run) {
      const ids = (run.ops || []).slice();
      const ops = ids.map((id) => safe(() => OPS.op.get(id), null)).filter(Boolean);
      nodes.push(ids.length
        ? { id: 'order', kind: 'order', title: 'Work ' + ids[0], sub: ops.length ? ops[0].status + (ops[0].member ? ' · ' + ops[0].member : '') : 'recorded', name: ids[0] + (ops.length && ops[0].member ? ' · ' + ops[0].member : ''), trail: ops.length ? String(ops[0].status || '') : 'recorded', target: { view: 'work' } }
        : { id: 'order', kind: 'order', title: 'No physical work', sub: 'This run issued no equipment operation', name: 'No physical work', trail: '', target: null, pending: true });
      if (ids.length) nodes.push({ id: 'jobs', kind: 'jobs', title: ids.length + (ids.length > 1 ? ' execution jobs' : ' execution job'), sub: ops.map((o) => o.id + ' ' + o.status).slice(0, 3).join(', '), name: ops.map((o) => o.id + ' ' + o.status).slice(0, 3).join(', ') || ids.length + ' recorded', trail: String(ids.length), target: { view: 'work' } });
    }
    return { nodes, resolved: r };
  }

  OPS.progui = { parseOperands, parseSettings, parseBindingHead, humanName, controlInfo, startControlText, startsOf, startOf, primaryStart, saveMessage, paramTable, acceptedWork, rows, groups: GROUPS, resolve, chain, latestRun };

  // ------------------------------------------------------------ DOM part (terminal only)
  if (typeof document === 'undefined' || !document.createElement) return;
  const PG = OPS.progui;
  const fmtT = (t) => (Number.isFinite(t) ? OPS.clock.fmt(t) : '—');
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return e;
  }
  // Note: G20 tokens only (OPS.grid supplies rows and panels); this template only sizes the Pick list and the read-only source.
  const CSS = `
  #ops-ws .pg-pick .og-list, #ops-tablet .pg-pick .og-list { max-height: 240px; }
  #ops-ws .pg-search, #ops-tablet .pg-search { width: 100%; }
  #ops-ws .pg-new, #ops-tablet .pg-new { display: flex; gap: 8px; align-items: center; }
  #ops-ws .pg-new input, #ops-tablet .pg-new input { flex: 1 1 160px; min-width: 0; }
  #ops-ws .pg-nodes, #ops-ws .pg-detail, #ops-ws .pg-diags, #ops-ws .pg-cons, #ops-tablet .pg-nodes, #ops-tablet .pg-detail, #ops-tablet .pg-diags, #ops-tablet .pg-cons { display: flex; flex-direction: column; gap: 4px; min-width: 0; overflow-wrap: anywhere; }
  #ops-ws .pg-src .code.ro, #ops-tablet .pg-src .code.ro { height: 150px; }
  `;
  function ensureCss() {
    if (document.getElementById('ops-progui-css')) return;
    const st = document.createElement('style');
    st.id = 'ops-progui-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const GROUP_NAME = Object.fromEntries(PG.groups);
  const KIND_LABEL = { control: 'Control', trigger: 'Trigger', binding: 'Binding', procedure: 'Procedure', run: 'Run', order: 'Work order', jobs: 'Jobs' };
  const btn = (label, fn, a) => el('button', Object.assign({ class: 'b', type: 'button', onclick: fn }, a || {}), label);
  const chainSig = (ch) => JSON.stringify(ch.nodes.map((n) => [n.id, n.name, n.trail]));
  // Note: one panel of the vertical stack; returns null when it has no rows (OPS.grid rule) and tags it for checks and styles.
  const panel = (title, rows, cls, o) => OPS.grid.panel(title, rows, Object.assign({ cls }, o || {}));

  // Note: effective operands as rows: lead operand, body value, trail source; override note and unsaved draft values are indented rows below.
  function paramPanel(pt, ctxLabel) {
    const G = OPS.grid;
    if (!pt) return null;
    const rows = [G.note(ctxLabel)];
    for (const r of pt.rows) {
      rows.push(G.row(r.name, r.value === null ? '—' : r.value, r.source));
      const sub = [r.note, r.procDefault === null ? null : 'procedure default ' + r.procDefault].filter(Boolean).join(' · ');
      if (sub) rows.push(G.row('', sub, '', { indent: 1, muted: true }));
      if (r.draft !== undefined || r.draftDefault !== undefined) rows.push(G.row('Unsaved draft', r.draft !== undefined ? 'would be ' + r.draft : 'default would be ' + r.draftDefault, '', { indent: 1, strong: 'attention', cell: 'lead' }));
    }
    for (const a of pt.accepted) {
      const keys = pt.rows.filter((r) => a.args[r.name] !== undefined).map((r) => r.name + ' = ' + a.args[r.name]);
      if (keys.length) rows.push(G.note('Accepted by active ' + a.run + ' (' + a.status + '): ' + keys.join(', ') + '. Saving does not change it.'));
    }
    return panel('Effective operands', rows, 'pg-ops');
  }
  // Note: the Save result rows: exact message (its state words 'Program is invalid!' / 'Save failed:' are the only bold), the kept revision, then other starts, one row each.
  function savePanel(sv, msg) {
    const G = OPS.grid;
    const rows = [];
    if (sv) {
      const bad = sv.kind === 'invalid' ? 'Program is invalid!' : sv.kind === 'failed' ? 'Save failed:' : null;
      rows.push(G.row('Save', bad && sv.text.startsWith(bad) ? [G.strong('attention', bad), sv.text.slice(bad.length)] : sv.text, sv.rev !== null && sv.rev !== undefined ? 'r' + sv.rev : ''));
      if (sv.detail) rows.push(G.row('', sv.detail, '', { muted: true }));
      (sv.others || []).forEach((o, i) => rows.push(G.row(i ? '' : 'Other starts', o.text, '')));
    } else if (msg) rows.push(G.row('Result', msg, ''));
    const p = panel('Save result', rows, 'pg-save');
    if (p) { p.setAttribute('data-fk', 'save-msg'); p.setAttribute('role', 'status'); }
    return p;
  }
  // Note: the newest run of a program: a Latest run panel with the trace jump, then the console's trace panels (traceBlock).
  function runPanels(X, t, r, n, openRun) {
    const G = OPS.grid;
    const head = panel('Latest run', [G.row('Run', r.id + (Number.isFinite(r.started) ? ' · started ' + fmtT(r.started) : ''), String(r.status || ''), { strong: r.status === 'failed' ? 'attention' : null, cell: 'trail' }), n > 1 ? G.note('Newest of ' + n + ' recent runs.') : null, openRun ? G.buttons(btn('Open run trace', () => openRun(r.id))) : null], 'pg-run');
    return [head, X.traceBlock(r, t.id)];
  }

  // Note: Pick panel shared by the Programs views: search, then a grouped vertical list (human name first, id and revision second); selKey names the selected row.
  function railList(X, t, sel, selKey, onPick, opts) {
    const G = OPS.grid;
    opts = opts || {};
    const q = el('input', { type: 'text', class: 'pg-search', placeholder: 'Search name, equipment, control or ID', spellcheck: 'false', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'data-region': '', 'data-fk': 'pg-search', 'aria-label': 'Search programs', value: sel.pq || '' });
    const lst = G.list([], { keep: 'pg-rail', label: 'Programs' });
    // Note: whoever rebuilds the view after a pick (click, soft key, refresh) must leave focus on the selected row, never on the previously focused one (RC16-stillsjudge-10).
    const pickRow = (id) => {
      const a = document.activeElement;
      const had = !!(a && a.closest && a.closest('.pg-pick'));
      onPick(id);
      if (!had) return;
      const root = X.ui && X.ui.root;
      const it = root && root.querySelector('.pg-pick [data-k="pg:' + id + '"]');
      if (it) { X.focusEl(it, false); X.roveAll(); }
    };
    const drawList = () => {
      sel.pq = q.value;
      const rs = PG.rows(t.id, q.value);
      lst.innerHTML = '';
      let g = null;
      for (const r of rs) {
        if (r.group !== g) { g = r.group; lst.appendChild(G.sub(GROUP_NAME[g])); }
        const on = r.id === sel[selKey];
        const state = r.running ? 'Running' : X.ui.buffers.has(r.id) ? 'Unsaved' : r.hasDraft ? 'Not installed' : '';
        const it = G.row(state, el('div', null, el('div', null, r.name), el('div', { class: 'muted' }, r.id)), 'r' + (r.rev || '—'), { item: 'pg:' + r.id, on, opens: true, strong: state === 'Unsaved' || state === 'Not installed' ? 'attention' : null, cell: 'lead', onclick: () => pickRow(r.id) });
        if (on) it.setAttribute('data-autofocus', '');
        lst.appendChild(it);
      }
      if (!rs.length) lst.appendChild(G.note(q.value ? 'No program matches.' : 'None listed for this console.'));
      X.roveAll();
    };
    q.addEventListener('input', drawList);
    drawList();
    const rail = panel(opts.title || 'Programs', [q, lst, ...(opts.rows || [])], 'pglist pg-pick');
    return { rail, drawList, list: lst };
  }

  // ------------------------------------------------------------ the Programs view (programming terminals)
  // Note: X = the host console's internals (87-ops-ui.js passes them per call): S, ui, stashEditor, codeView, traceBlock, busy, prog, lang, runs, unavailable, fmtDiag, switchView, roveAll, focusEl, K.
  // Note: one vertical stack, top to bottom (G20): Pick, Starts from, Effective operands, Source, Actions, Save result, Latest run.
  // Note: E-047/E-048: the terminal kit saves procedures and automatic programs; a binding program is edited only on the Ops tablet, so the terminal refuses it and says where.
  function termSave(id, text, tid) {
    const T = OPS.tablet;
    if (T && T.isBinding && T.isBinding(id)) { const g = safe(() => OPS.prog.get(id), null); const hint = T.editHint(id); return { ok: false, installed: false, rev: g && g.active ? g.active.rev : null, diags: [{ code: 'V-CAP-0160', severity: 'error', msg: hint }], note: hint }; }
    return OPS.consoles.save(id, text, tid);
  }
  function editor(main, t, full, X) {
    const P = X.prog();
    const G = OPS.grid;
    if (!full) { if (X.ui.editor && X.ui.editor.side && !X.busy()) X.ui.editor.side(); return; }
    if (!G) return X.unavailable(main, 'terminal grid not loaded');
    ensureCss();
    const keepTop = main.scrollTop;
    const prevList = main.querySelector('.pg-pick [data-list]');
    const listTop = prevList ? prevList.scrollTop : 0;
    main.innerHTML = '';
    if (!P) return X.unavailable(main, 'controller unavailable · procedure store not responding');
    const sel = X.S(t.id);
    // Note: a host that locks the editor to one program (X.only, the Ops tablet) shows no Pick rail and hands picks of other programs to X.open.
    const only = X.only || null;
    const list = only ? [] : safe(() => P.list(t.id), []) || [];
    if (only) sel.prog = only;
    else if (!sel.prog || !list.some((p) => p.id === sel.prog)) sel.prog = list.length ? list[0].id : null;
    const redraw = () => editor(main, t, true, X);
    // Note: focus returns to the chosen row after a rebuild so keyboard users stay in the list.
    const refocus = (hadFocus) => { if (!hadFocus) return; const it = main.querySelector('.pglist [data-k="pg:' + sel.prog + '"]'); if (it) X.focusEl(it, false); };
    const pick = (id, node, ctl) => {
      if (only && id !== only) { X.stashEditor(); if (X.open) X.open(id, node || null, ctl || null); return; }
      const had = !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.pglist'));
      X.stashEditor();
      sel.revealPick = true;
      sel.prog = id; sel.nodeFor = id; sel.diags = null; sel.save = null; sel.msg = null; sel.node = node || null;
      if (!node) sel.bind = null;
      if (!ctl) sel.pgctl = null; else sel.pgctl = ctl;
      redraw();
      refocus(had);
    };

    // -- Pick: search, grouped list, new procedure
    const nn = el('input', { type: 'text', placeholder: 'new_procedure_name', spellcheck: 'false', autocomplete: 'off', 'data-fk': 'newproc', 'data-sk': 'n', 'data-sl': 'NEW PROC', 'aria-label': 'New procedure name' });
    const create = () => {
      const name = nn.value.trim();
      if (!name) return;
      const r = safe(() => (X.create ? X.create(name, t.id) : P.create(name, t.id)), null);
      if (r && r.ok) { sel.prog = r.id; sel.msg = 'Created ' + r.id; sel.diags = null; sel.save = null; sel.node = null; sel.bind = null; } else { sel.diags = (r && r.diags) || [{ code: '—', msg: 'create refused' }]; sel.msg = 'Create refused'; }
      redraw();
    };
    nn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
    const { rail, list: railScroller } = only ? {} : railList(X, t, sel, 'prog', (id) => pick(id), { rows: [el('div', { class: 'pg-new' }, nn, btn('New', create))] });
    const pane = el('div', { class: 'og-stack pg-pane', 'data-detail': '', 'data-scroll': '', tabindex: '0', 'data-fk': 'pg-pane', 'aria-label': 'Program editor' });
    main.appendChild(only ? G.stack(pane) : G.stack(rail, pane));
    if (railScroller) {
      railScroller.scrollTop = listTop;
      // Note: a picked row is brought fully into the shortened list, with a margin (RC17-shots-7).
      if (sel.revealPick) { sel.revealPick = false; G.reveal(railScroller, railScroller.querySelector('[data-item].on')); }
    }
    X.ui.editor = { progId: null, view: null, side: null };
    if (!sel.prog) { pane.appendChild(panel(null, G.note('Select a program.'), 'pg-none')); return; }
    const pg = safe(() => P.get(sel.prog), null);
    if (!pg) { pane.appendChild(panel(null, G.note('Procedure record unavailable.'), 'pg-none')); return; }
    const activeText = pg.active ? pg.active.text || '' : '';
    // Note: three editor states (spec G2): installed source, unsaved edits, and a kept draft that Save refused.
    const kept = pg.draft && pg.draft.text !== activeText ? pg.draft : null;
    const savedText = kept ? kept.text : activeText;
    const draftText = X.ui.buffers.has(pg.id) ? X.ui.buffers.get(pg.id) : savedText;
    const K = OPS.consoles;
    const ls = K.lastSave(pg.id);
    if (kept && !sel.diags) {
      if (Array.isArray(kept.diags)) sel.diags = kept.diags;
      else if (ls && ls.text === kept.text) sel.diags = ls.diags;
      else { const L = X.lang(); const v = L ? safe(() => L.validate(kept.text, { terminal: t.id, program: pg.id }), null) : null; sel.diags = v ? v.diags || [] : []; }
    }
    // Note: E-047: the terminal kit (no X.save) shows a binding program read-only with where it is edited; procedures and automatic programs stay editable here.
    const TB = OPS.tablet;
    const termKit = !X.save;
    const roBind = termKit && !!(TB && TB.isBinding && safe(() => TB.isBinding(pg.id), false));
    const bindHint = (id) => (TB && TB.editHint ? safe(() => TB.editHint(id), null) : null) || 'Edit on Ops tablet (Q) at the control';
    const editBindLabel = termKit ? 'Show binding' : 'Edit control binding';
    // Note: the tablet Program tab does not offer to edit the binding that is already open.
    const editBtn = (pid, ctl) => (!termKit && only && pid === only ? null : btn(editBindLabel, () => pick(pid, 'binding', ctl)));
    const res = () => PG.resolve(pg.id, { bindingId: sel.bind, controlId: sel.pgctl });
    const chainNow = () => PG.chain(pg.id, { bindingId: sel.bind, controlId: sel.pgctl });

    // -- Starts from: start control line, one row per node (control, binding, procedure, run, work order), node detail rows
    const startLine = G.note('');
    startLine.setAttribute('data-fk', 'start-control');
    const drawStart = () => {
      const r = res();
      const txt = r && r.control ? PG.startControlText(r.control.id, t.id) : null;
      const auto = r && r.starts.find((s) => s.type !== 'program');
      startLine.textContent = txt || (auto ? 'Starts from: ' + auto.text : r && r.starts.length ? 'Started by another program' : 'No start configured');
    };
    drawStart();
    const ch0 = chainNow();
    // Note: a program opened from elsewhere (Work, Controls) lands on its default node unless the opener named one.
    if (sel.nodeFor !== sel.prog) { sel.node = sel.nodeSet === sel.prog ? sel.node : null; sel.nodeFor = sel.prog; }
    const nodeIds = ch0 ? ch0.nodes.map((n) => n.id) : [];
    const defaultNode = () => (pg.kind === 'binding' ? (nodeIds.includes('control') ? 'control' : 'binding') : nodeIds.includes('control') ? 'control' : nodeIds.includes('procedure') ? 'procedure' : nodeIds[0]);
    if (!sel.node || !nodeIds.includes(sel.node)) sel.node = defaultNode();
    const nodesBox = el('div', { class: 'pg-nodes', 'data-list': '', 'data-region': '', role: 'listbox', 'aria-label': 'Starts from: control, binding, procedure, run and work', 'data-keep': 'pg-starts' });
    const detail = el('div', { class: 'pg-detail', 'data-fk': 'node-detail' });
    const openRun = (id) => { sel.run = id; X.switchView('runs', { detail: true }); };
    const onNode = (n) => {
      if ((n.kind === 'binding' || n.kind === 'procedure') && n.target && n.target.program && n.target.program !== pg.id) { pick(n.target.program, n.kind); return; }
      sel.node = n.id; drawChain(); drawDetail();
    };
    function drawChain() {
      const ch = chainNow();
      nodesBox.innerHTML = '';
      if (ch) for (const n of ch.nodes) nodesBox.appendChild(G.row(KIND_LABEL[n.kind] || n.kind, n.name || n.title, n.trail || '', { item: 'node:' + n.id, on: n.id === sel.node, muted: n.pending ? 'body' : null, tip: n.sub || null, onclick: () => onNode(n) }));
      nodesBox.dataset.sig = ch ? chainSig(ch) : '';
      X.roveAll();
    }
    const R = (lead, body, trail, o) => G.row(lead, body, trail || '', o);
    function drawDetail() {
      const ch = chainNow();
      const n = ch ? ch.nodes.find((x) => x.id === sel.node) : null;
      detail.innerHTML = '';
      if (!n) return;
      const r = ch.resolved;
      const add = (...xs) => { for (const x of xs) if (x) detail.appendChild(x); };
      if (n.kind === 'control') {
        const c = r.control;
        const rec = c ? K.controlRecord(c.id) : null;
        if (c && c.place) add(R('Place', c.place + (c.area ? ' · ' + c.area : '')));
        const stt = c && OPS.panelControls && OPS.panelControls.status ? safe(() => OPS.panelControls.status(c.id), null) : null;
        if (stt) { const s = R('Status', stt.text, ''); s.setAttribute('data-fk', 'ctl-status'); s.setAttribute('role', 'status'); add(s); }
        add(G.note('Selecting a control does not press it.'));
        if (stt && stt.state !== 'ready') add(G.buttons(btn('Open Work', () => { if (OPS.panelControls.acknowledgeView) safe(() => OPS.panelControls.acknowledgeView(c.id)); X.switchView('work'); })));
        const bs = rec ? rec.bindings.filter((b) => b.program) : [];
        if (!bs.length) add(G.note('No binding installed · operating it starts nothing.'));
        for (const b of bs) {
          const tgt = b.entry || '';
          add(R('Binding', b.program + (tgt ? ' runs ' + tgt : '') + (b.repeat ? ' · repeat ' + b.repeat : ''), 'r' + (b.rev || '—')));
          if (termKit) add(R('', bindHint(b.program)));
          add(G.buttons(editBtn(b.program, c ? c.id : null), tgt ? btn('Inspect procedure', () => pick(tgt, 'procedure', c ? c.id : null)) : null));
        }
      } else if (n.kind === 'binding') {
        const bv = r.bindingView;
        add(R('Binding', r.binding.id, 'r' + (r.binding.active ? r.binding.active.rev : '—')));
        if (bv) add(R('Event', bv.source + ' ' + bv.event, bv.repeat ? 'repeat ' + bv.repeat : ''), R('Runs', bv.targetName || bv.target || '?'));
        add(G.note('Picks the procedure and supplies its values.'));
        if (termKit && r.binding && TB && TB.isBinding && safe(() => TB.isBinding(r.binding.id), false)) add(R('Edit', bindHint(r.binding.id)));
        if ((r.entries || []).length > 1) {
          add(R('Controls', r.entries.length + ' handled by this program'));
          for (const e of r.entries) { const ci = PG.controlInfo(e.source); add(R('', (ci ? ci.human : e.source + ' ' + e.event) + (e.operands && e.operands.length ? ' · ' + e.operands.map((o) => o.name + '=' + o.value).join(', ') : ''), btn(e.source === (bv && bv.source) ? 'Shown' : 'Show operands', () => { X.stashEditor(); sel.pgctl = e.source; sel.node = 'binding'; redraw(); }))); }
        }
        if (r.proc) add(G.buttons(btn('Inspect procedure', () => pick(r.proc.id, 'procedure'))));
      } else if (n.kind === 'procedure') {
        const pr = r.proc || r.program;
        add(R('Procedure', pr.id, 'r' + (pr.active ? pr.active.rev : '—')), R('Kind', pr.kind, ''), R('Host', pr.host || '—'));
        add(G.note(pr.kind !== 'procedure' ? 'This program starts itself from its own trigger.' : 'Holds the steps and default values. A binding value wins.'));
        const cs = r.callers;
        if (!cs.length) add(G.note('No binding names this procedure.'));
        cs.forEach((c, i) => {
          const shown = c.id === (r.binding && r.binding.id) && c.source === (r.bindingView && r.bindingView.source);
          add(R(i ? '' : cs.length > 1 ? 'Callers (' + cs.length + ')' : 'Caller', (c.control ? c.control.human : c.source + ' ' + c.event) + ' via ' + c.id, 'r' + (c.rev || '—')));
          add(G.buttons(btn(shown ? 'Shown' : 'Show operands', () => { X.stashEditor(); sel.bind = c.id; sel.pgctl = c.source; sel.node = 'procedure'; redraw(); }), editBtn(c.id, c.source)));
        });
        r.starts.filter((s) => s.type !== 'control').forEach((s, i) => add(R(i ? '' : 'Other starts', s.text)));
        // Note: installed trigger, next start and unresolved items come from the resolved plan; unknown stays Unknown / resolved when triggered.
        if (OPS.science && OPS.science.rows) for (const x of safe(() => OPS.science.rows(pr.id), []) || []) add(R(x.label, x.value, x.status === 'unknown' ? 'unknown' : x.status === 'short' ? 'short' : ''));
      } else if (n.kind === 'run' || n.kind === 'order' || n.kind === 'jobs') {
        add(R(KIND_LABEL[n.kind], n.name || n.title, n.trail || ''));
        if (n.pending) add(G.note(n.kind === 'run' ? 'Nothing has been started from this path yet.' : 'No physical work was issued.'));
        if (n.kind === 'run' && n.target && n.target.run) add(G.buttons(btn('Open run trace', () => openRun(n.target.run))));
        if ((n.kind === 'order' || n.kind === 'jobs') && n.target) add(G.buttons(btn('Open Work', () => X.switchView('work'))));
      } else add(R(KIND_LABEL[n.kind] || n.kind, n.name || n.title, n.trail || ''));
    }
    drawChain(); drawDetail();
    pane.appendChild(panel('Starts from', [startLine, nodesBox, detail], 'pg-starts'));

    // -- Effective operands (rebuilt while the draft changes)
    const opsHolder = el('div', { class: 'pg-opswrap', 'data-fk': 'params' });
    const drawParams = (text) => {
      const r = res();
      opsHolder.innerHTML = '';
      if (!r || !r.proc) return;
      const bind = r.binding;
      const draftOf = (id) => (id === pg.id ? text : X.ui.buffers.has(id) ? X.ui.buffers.get(id) : null);
      const pt = PG.paramTable({ procId: r.proc.id, bindingId: bind ? bind.id : null, source: r.bindingView ? r.bindingView.source : null, draftProc: draftOf(r.proc.id), draftBinding: bind ? draftOf(bind.id) : null });
      const lab = bind ? 'Binding ' + bind.id + ' r' + (bind.active ? bind.active.rev : '—') + ' runs ' + r.proc.id + ' r' + (r.proc.active ? r.proc.active.rev : '—') : 'Procedure defaults only';
      const p = paramPanel(pt, lab);
      if (p) opsHolder.appendChild(p);
    };
    pane.appendChild(opsHolder);

    // -- Source: state row, installed source on demand, draft editor, diagnostics beside it, what Save would do
    if (roBind) {
      // Note: read-only binding at a terminal: installed source, the tablet hand-off, no Save or Revert (stashEditor sees no draft).
      X.ui.editor = { progId: null, view: null, side: null };
      const rv0 = pg.active ? 'r' + pg.active.rev : '—';
      const hint = bindHint(pg.id);
      const hr = R('Edit', hint, '');
      hr.setAttribute('data-fk', 'tablet-hint');
      pane.appendChild(panel('Source (read only)', [R('State', 'Installed ' + rv0 + ' · binding', rv0), hr, X.codeView(activeText, { readonly: true, fk: 'active' })], 'pg-src'));
      drawParams(activeText);
      if (sel.save) { const sp0 = savePanel(sel.save, sel.msg); if (sp0) pane.appendChild(sp0); }
      main.scrollTop = keepTop;
      return;
    }
    const bad = new Set((sel.diags || []).filter((d) => d.line).map((d) => d.line));
    const cons = el('div', { class: 'pg-cons', 'data-fk': 'consequence', role: 'note', 'aria-label': 'On Save' });
    let consT = 0;
    const drawCons = (text) => { cons.innerHTML = ''; (safe(() => K.consequence(pg.id, text), []) || []).forEach((l, i) => cons.appendChild(R(i ? '' : 'On Save', l))); };
    const ed = X.codeView(draftText, { readonly: false, badLines: bad, fk: 'draft', onChange: (v) => { if (v !== savedText) X.ui.buffers.set(pg.id, v); else X.ui.buffers.delete(pg.id); setDirty(); clearTimeout(consT); consT = setTimeout(() => { drawCons(v); drawParams(v); }, 400); } });
    const stateBody = el('span', { 'data-fk': 'edstate', role: 'status' });
    const rv = pg.active ? 'r' + pg.active.rev : null;
    let srcPanel = null;
    // Note: state is words; the state word is the only bold part (attention); the accent bar marks the Source panel while the draft differs from what is saved.
    function setDirty() {
      const unsaved = ed.ta.value !== savedText;
      const word = unsaved ? 'Unsaved draft' : kept ? 'Save refused' : '';
      const text = unsaved ? 'Unsaved draft' + (rv ? ' · Installed ' + rv : '') : kept ? 'Save refused — ' + (rv ? rv + ' remains installed' : 'nothing installed') + (kept.savedAt !== undefined && kept.savedAt !== null ? ' · draft kept ' + fmtT(kept.savedAt) : '') : 'Installed ' + (rv || '—');
      stateBody.textContent = '';
      if (word) { stateBody.appendChild(OPS.grid.strong('attention', word)); stateBody.appendChild(document.createTextNode(text.slice(word.length))); } else stateBody.appendChild(document.createTextNode(text));
      if (srcPanel) srcPanel.className = 'og-pn pg-src' + (unsaved ? ' acc' : '');
    }
    const aLbl = 'Installed r' + (pg.active ? pg.active.rev : '—') + ' · ' + (pg.host || 'host') + (pg.active && pg.active.appliedAt !== undefined && pg.active.appliedAt !== null ? ' · since ' + fmtT(pg.active.appliedAt) : '');
    X.ui.editor = { progId: pg.id, view: ed, side: null, base: savedText };
    const showInst = !!sel.showInstalled;
    const dl = el('div', { class: 'pg-diags', 'data-list': '', 'data-region': '' });
    (sel.diags || []).forEach((d, i) => dl.appendChild(R(d.line ? 'Line ' + d.line : d.severity === 'warning' ? 'Warning' : 'Error', X.fmtDiag(d), d.severity === 'warning' ? 'warning' : 'error', { item: 'dg:' + i + ':' + d.code, strong: d.severity === 'warning' ? null : 'attention', cell: 'lead', onclick: () => { if (d.line) ed.gotoLine(d.line); } })));
    const iv = showInst ? X.codeView(activeText, { readonly: true, fk: 'active' }) : null;
    srcPanel = panel('Source', [R('State', stateBody, rv || '—'),
      G.buttons(btn(showInst ? 'Hide installed source' : 'Show installed source', () => { X.stashEditor(); sel.showInstalled = !showInst; redraw(); }, { 'data-sk': 'f', 'data-sl': showInst ? 'HIDE INSTALLED' : 'SHOW INSTALLED', title: aLbl })),
      showInst ? G.note(aLbl) : null, iv, ed, dl, cons], 'pg-src');
    setDirty();
    drawCons(draftText);
    drawParams(draftText);
    pane.appendChild(srcPanel);
    const act = (what) => {
      ed.renumber();
      X.stashEditor();
      const text = ed.ta.value;
      if (what === 'save') {
        const r = (X.save || termSave)(pg.id, text, t.id);
        const g2 = safe(() => P.get(pg.id), null);
        if (r.ok || (g2 && g2.draft && g2.draft.text === text)) X.ui.buffers.delete(pg.id);
        sel.diags = r.ok ? (r.diags && r.diags.length ? r.diags : null) : r.diags || [];
        const rr = res();
        sel.save = PG.saveMessage(r, { programId: pg.id, controlId: rr && rr.control ? rr.control.id : null });
        sel.msg = null;
      } else if (what === 'copy') { ed.ta.value = activeText; ed.refresh(); X.ui.buffers.set(pg.id, activeText); sel.msg = 'Draft replaced with the installed revision (not saved)'; sel.diags = null; sel.save = null; }
      redraw();
    };
    X.ui.editor.act = act;
    // -- Actions directly under the source, the Save result directly under the actions (G20.2)
    pane.appendChild(panel(null, el('div', { class: 'og-btns', 'data-region': '' },
      btn('Save revision', () => act('save'), { class: 'b pri', 'data-act': 'save', 'data-sk': 's', 'data-sl': 'SAVE' }),
      btn('Revert draft to installed', () => act('copy'), { 'data-act': 'copy', 'data-sk': 'c', 'data-sl': 'REVERT DRAFT', 'data-arm': '' })), 'pg-act'));
    const sp = savePanel(sel.save, sel.msg);
    if (sp) pane.appendChild(sp);

    // -- Latest run of this program, refreshed live at the bottom (effect of the start)
    const side = el('div', { class: 'og-stack pg-runwrap', tabindex: '0', 'data-scroll': '', 'data-region': '', 'data-fk': 'latest-run', 'aria-label': 'Latest run' });
    pane.appendChild(side);
    const drawSide = () => {
      // Note: live patch: the Starts-from rows rebuild only when their facts changed and focus is not inside them.
      const ch = chainNow();
      if (ch && nodesBox.dataset.sig !== chainSig(ch) && !nodesBox.contains(document.activeElement)) { drawChain(); drawDetail(); }
      const RR = X.runs();
      side.innerHTML = '';
      if (!RR) return;
      const rs = (safe(() => RR.list({ program: pg.id, limit: 5 }), []) || []).slice().sort((a, b) => (b.started || 0) - (a.started || 0));
      if (!rs.length) return;
      const cur = safe(() => RR.get(rs[0].id), null) || rs[0];
      for (const x of runPanels(X, t, cur, rs.length, openRun)) if (x) side.appendChild(x);
    };
    drawSide();
    X.ui.editor.side = drawSide;
    main.scrollTop = keepTop;
  }

  OPS.progui.ui = { editor, railList, runPanels };
})();
} catch (e) { __halcyonFileError("87a-ops-progui.js", e); } }
