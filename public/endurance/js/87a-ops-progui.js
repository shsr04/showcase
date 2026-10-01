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
    const legend = lines ? lines.join(' / ') : (typeof d.legend === 'string' && d.legend ? d.legend : d.label || id);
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
    if (r.control) nodes.push({ id: 'control', kind: 'control', title: r.control.human, sub: r.control.place || '', target: { control: r.control.id } });
    else if (auto) nodes.push({ id: 'trigger', kind: 'trigger', title: auto.text, sub: 'Automatic trigger', target: null });
    else if (r.program.kind === 'binding' && r.bindingView) nodes.push({ id: 'trigger', kind: 'trigger', title: (equipLabel(r.bindingView.source) || r.bindingView.source) + ' ' + r.bindingView.event, sub: 'Event source', target: null });
    if (r.binding) {
      const ops = r.bindingView && r.bindingView.operands ? r.bindingView.operands : [];
      nodes.push({ id: 'binding', kind: 'binding', title: 'Binding r' + (r.binding.active ? r.binding.active.rev : '—'), sub: r.binding.id + (ops.length ? ' · ' + ops.map((o) => o.name + '=' + o.value).join(', ') : ''), target: { program: r.binding.id } });
    }
    if (r.proc) {
      const defs = parseSettings(r.proc.active ? r.proc.active.text : '').filter((s) => s.default !== null).slice(0, 3);
      const others = r.proc === r.program ? r.callers.length : 0;
      nodes.push({ id: 'procedure', kind: 'procedure', title: humanName(r.proc.name) + ' r' + (r.proc.active ? r.proc.active.rev : '—'), sub: r.proc.id + (defs.length ? ' · defaults ' + defs.map((s) => s.name).join(', ') : '') + (others > 1 ? ' · ' + others + ' callers' : ''), target: { program: r.proc.id } });
    } else if (r.program.kind !== 'binding') {
      nodes.push({ id: 'procedure', kind: 'procedure', title: humanName(r.program.name) + ' r' + (r.program.active ? r.program.active.rev : '—'), sub: r.program.id + ' · ' + r.program.kind, target: { program: r.program.id } });
    }
    const subject = r.proc || r.program;
    const run = subject ? latestRun(subject.id, r.binding ? r.binding.id : null) : null;
    nodes.push(run
      ? { id: 'run', kind: 'run', title: 'Run ' + run.id, sub: run.status + (Number.isFinite(run.started) ? ' · ' + OPS.clock.fmt(run.started) : ''), target: { run: run.id } }
      : { id: 'run', kind: 'run', title: 'No run yet', sub: 'Nothing started from this path', target: null, pending: true });
    if (run) {
      const ids = (run.ops || []).slice();
      const ops = ids.map((id) => safe(() => OPS.op.get(id), null)).filter(Boolean);
      nodes.push(ids.length
        ? { id: 'order', kind: 'order', title: 'Work ' + ids[0], sub: ops.length ? ops[0].status + (ops[0].member ? ' · ' + ops[0].member : '') : 'recorded', target: { view: 'work' } }
        : { id: 'order', kind: 'order', title: 'No physical work', sub: 'This run issued no equipment operation', target: null, pending: true });
      if (ids.length) nodes.push({ id: 'jobs', kind: 'jobs', title: ids.length + (ids.length > 1 ? ' execution jobs' : ' execution job'), sub: ops.map((o) => o.id + ' ' + o.status).slice(0, 3).join(', '), target: { view: 'work' } });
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
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return e;
  }
  const CSS = `
  #ops-ws .pg-search { width: 100%; margin-bottom: 6px; }
  #ops-ws .pg-grp { margin: 10px 0 2px; padding: 0 9px; font-weight: 600; font-size: var(--t-meta, 13px); color: #69737c; }
  #ops-ws .pglist .lst .it { padding: 6px 9px; }
  #ops-ws .pg-name { font-size: var(--t-body, 16px); line-height: 1.3; overflow-wrap: anywhere; }
  #ops-ws .pg-meta { font-size: var(--t-meta, 13px); color: #69737c; overflow-wrap: anywhere; }
  #ops-ws .pg-new { display: flex; gap: 6px; margin-top: 8px; align-items: center; flex-wrap: wrap; }
  #ops-ws .pg-new input { flex: 1 1 100px; min-width: 0; }
  #ops-ws .pg-start { margin: 0 0 6px; font-size: var(--t-body, 16px); line-height: 1.4; overflow-wrap: anywhere; }
  #ops-ws .pg-chain { display: flex; flex-wrap: wrap; gap: 6px 2px; align-items: stretch; margin: 4px 0 6px; }
  #ops-ws .pg-arrow { align-self: center; color: #69737c; padding: 0 2px; }
  #ops-ws button.pg-node { text-align: left; font: inherit; font-size: var(--t-meta, 13px); line-height: 1.3; padding: 4px 8px; background: #fff; color: #1b2127; border: 1px solid rgba(27,33,39,0.22); border-radius: 2px; cursor: pointer; min-width: 0; max-width: 100%; overflow-wrap: anywhere; letter-spacing: normal; text-transform: none; }
  #ops-ws button.pg-node b { display: block; font-weight: 600; font-size: var(--t-meta, 13px); }
  #ops-ws button.pg-node span { display: block; color: #69737c; }
  #ops-ws button.pg-node.on { box-shadow: inset 0 -3px 0 #ff7a1a; border-color: rgba(255,122,26,0.6); }
  #ops-ws button.pg-node.pend { border-style: dashed; color: #69737c; }
  #ops-ws .pg-node.k-control { border-left: 4px solid #2b62b8; } #ops-ws .pg-node.k-binding { border-left: 4px solid #ff7a1a; } #ops-ws .pg-node.k-procedure { border-left: 4px solid #2e6b3a; }
  #ops-ws .pg-detail { margin: 4px 0 8px; padding: 6px 10px; border: 1px solid rgba(27,33,39,0.12); background: #fff; font-size: var(--t-body, 16px); line-height: 1.4; overflow-wrap: anywhere; }
  #ops-ws .pg-detail .act { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0; align-items: center; }
  #ops-ws .pg-params { width: 100%; table-layout: auto; }
  #ops-ws .pg-params td, #ops-ws .pg-params th { overflow-wrap: anywhere; }
  #ops-ws .pg-params tr.over td:first-child { box-shadow: inset 3px 0 0 #ff7a1a; padding-left: 6px; }
  #ops-ws .pg-params .draftv { color: #d45f00; }
  #ops-ws .pg-savebar { position: sticky; top: 0; z-index: 2; background: rgba(240,243,245,0.98); padding: 4px 0 2px; border-bottom: 1px solid rgba(27,33,39,0.12); margin-bottom: 4px; }
  #ops-ws .pg-savemsg { margin: 4px 0; font-size: var(--t-body, 16px); line-height: 1.4; overflow-wrap: anywhere; }
  #ops-ws .pg-savemsg.ok { color: #2e6b3a; } #ops-ws .pg-savemsg.invalid, #ops-ws .pg-savemsg.failed { color: #b3261e; }
  #ops-ws .pg-savemsg b { font-weight: 600; }
  #ops-ws .pg-savemsg .dim { font-size: var(--t-meta, 13px); }
  #ops-ws details.pg-others { margin: 2px 0 6px; font-size: var(--t-meta, 13px); }
  #ops-ws details.pg-others summary { cursor: pointer; }
  @media (max-width: 800px) {
    #ops-ws .pg-chain { flex-direction: column; flex-wrap: nowrap; }
    #ops-ws .pg-arrow { transform: rotate(90deg); align-self: flex-start; padding-left: 12px; }
    #ops-ws button.pg-node { width: 100%; }
  }
  `;
  function ensureCss() {
    if (document.getElementById('ops-progui-css')) return;
    const st = document.createElement('style');
    st.id = 'ops-progui-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const GROUP_NAME = Object.fromEntries(PG.groups);

  // ------------------------------------------------------------ chain nodes and detail
  function chainEl(ch, selNode, onNode) {
    const box = el('div', { class: 'pg-chain', 'data-list': 'h', 'data-region': '', role: 'group', 'aria-label': 'Control, binding, procedure, run and work chain', 'data-keep': 'pg-chain' });
    ch.nodes.forEach((n, i) => {
      if (i) box.appendChild(el('span', { class: 'pg-arrow', 'aria-hidden': 'true' }, '→'));
      box.appendChild(el('button', { type: 'button', class: 'pg-node k-' + n.kind + (n.id === selNode ? ' on' : '') + (n.pending ? ' pend' : ''), 'data-item': '', 'data-k': 'node:' + n.id, tabindex: '-1', 'aria-pressed': n.id === selNode ? 'true' : 'false', title: n.title, onclick: () => onNode(n) },
        el('b', null, n.title), n.sub ? el('span', null, n.sub) : null));
    });
    return box;
  }
  const chainSig = (ch) => JSON.stringify(ch.nodes.map((n) => [n.id, n.title, n.sub]));
  function paramEl(pt, ctxLabel) {
    const wrap = el('div', { 'data-fk': 'params' });
    if (!pt) return wrap;
    wrap.appendChild(el('h4', null, 'Effective operands'));
    wrap.appendChild(el('div', { class: 'dim', style: 'margin-bottom:3px' }, ctxLabel));
    const head = ['Operand', 'Effective value', 'Source', 'Procedure default'];
    if (pt.draft) head.push('Unsaved draft');
    const tbl = el('table', { class: 'pg-params' }, el('tr', null, head.map((h) => el('th', null, h))));
    for (const r of pt.rows) {
      const src = r.source + (r.note ? ' — ' + r.note : '');
      const tr = el('tr', { class: r.overridden ? 'over' : '' }, el('td', null, r.name), el('td', null, r.value === null ? '—' : r.value), el('td', null, src), el('td', null, r.procDefault === null ? '—' : r.procDefault));
      if (pt.draft) tr.appendChild(el('td', { class: 'draftv' }, r.draft !== undefined ? 'would be ' + r.draft : r.draftDefault !== undefined ? 'default would be ' + r.draftDefault : ''));
      tbl.appendChild(tr);
    }
    wrap.appendChild(tbl);
    for (const a of pt.accepted) {
      const keys = pt.rows.filter((r) => a.args[r.name] !== undefined).map((r) => r.name + ' = ' + a.args[r.name]);
      if (keys.length) wrap.appendChild(el('div', { class: 'dim' }, 'Accepted by active ' + a.run + ' (' + a.status + '): ' + keys.join(', ') + '. Saving does not change it.'));
    }
    return wrap;
  }
  function saveEl(sv) {
    const box = el('div', { class: 'pg-savemsg' + (sv ? ' ' + sv.kind : ''), role: 'status', 'data-fk': 'save-msg' });
    if (!sv) return box;
    box.appendChild(el('b', null, sv.text));
    if (sv.detail) box.appendChild(el('div', { class: 'dim' }, sv.detail));
    if (sv.others && sv.others.length) box.appendChild(el('details', { class: 'pg-others' }, el('summary', null, 'Other starts (' + sv.others.length + ')'), sv.others.map((o) => el('div', null, o.text))));
    return box;
  }

  // Note: search + grouped vertical program list shared by the Programs views; selKey names the selected row in the terminal's selection state.
  function railList(X, t, sel, selKey, onPick) {
    const rail = el('div', { class: 'pglist', 'data-keep': 'pg-rail' });
    const q = el('input', { type: 'text', class: 'pg-search', placeholder: 'Search name, equipment, control or ID', spellcheck: 'false', autocomplete: 'off', 'data-slash': '', 'data-results': '', 'data-region': '', 'data-fk': 'pg-search', 'aria-label': 'Search programs', value: sel.pq || '' });
    const lst = el('div', { class: 'lst', 'data-list': '', 'data-region': '', role: 'listbox', 'aria-label': 'Programs' });
    const drawList = () => {
      sel.pq = q.value;
      const rs = PG.rows(t.id, q.value);
      lst.innerHTML = '';
      let g = null;
      for (const r of rs) {
        if (r.group !== g) { g = r.group; lst.appendChild(el('div', { class: 'pg-grp', role: 'presentation' }, GROUP_NAME[g])); }
        const on = r.id === sel[selKey];
        lst.appendChild(el('div', { class: 'it' + (on ? ' on' : ''), 'data-item': '', 'data-opens': '', 'data-k': 'pg:' + r.id, 'data-autofocus': on ? '' : null, tabindex: '-1', role: 'option', 'aria-selected': on ? 'true' : 'false', onclick: () => onPick(r.id) },
          el('div', { class: 'pg-name' }, r.name, r.running ? el('span', { class: 'tag' }, 'running') : null),
          el('div', { class: 'pg-meta' }, r.id + ' \u00b7 r' + (r.rev || '\u2014') + (X.ui.buffers.has(r.id) ? ' \u00b7 unsaved' : r.hasDraft ? ' \u00b7 not installed' : ''))));
      }
      if (!rs.length) lst.appendChild(el('div', { class: 'dim', style: 'padding:6px 9px' }, q.value ? 'No program matches.' : 'None listed for this console.'));
      X.roveAll();
    };
    q.addEventListener('input', drawList);
    rail.appendChild(q);
    rail.appendChild(lst);
    drawList();
    return { rail, drawList };
  }

  // ------------------------------------------------------------ the Programs view (programming terminals)
  // Note: X = the host console's internals (87-ops-ui.js passes them per call): S, ui, stashEditor, codeView, traceBlock, busy, prog, lang, runs, unavailable, fmtDiag, switchView, roveAll, focusEl, K.
  function editor(main, t, full, X) {
    const P = X.prog();
    if (!full) { if (X.ui.editor && X.ui.editor.side && !X.busy()) X.ui.editor.side(); return; }
    ensureCss();
    const keepTop = main.scrollTop;
    const prevRail = main.querySelector('.pglist');
    const railTop = prevRail ? prevRail.scrollTop : 0;
    main.innerHTML = '';
    if (!P) return X.unavailable(main, 'controller unavailable · procedure store not responding');
    const sel = X.S(t.id);
    const list = safe(() => P.list(t.id), []) || [];
    if (!sel.prog || !list.some((p) => p.id === sel.prog)) sel.prog = list.length ? list[0].id : null;
    const redraw = () => editor(main, t, true, X);
    // Note: focus returns to the chosen row after a rebuild so keyboard users stay in the list.
    const refocus = (hadFocus) => { if (!hadFocus) return; const it = main.querySelector('.pglist [data-k="pg:' + sel.prog + '"]'); if (it) X.focusEl(it, false); };
    const pick = (id, node, ctl) => {
      const had = !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.pglist'));
      X.stashEditor();
      sel.prog = id; sel.nodeFor = id; sel.diags = null; sel.save = null; sel.msg = null; sel.node = node || null;
      if (!node) sel.bind = null;
      if (!ctl) sel.pgctl = null; else sel.pgctl = ctl;
      redraw();
      refocus(had);
    };

    // -- left rail: search + grouped vertical list + new procedure
    const { rail } = railList(X, t, sel, 'prog', (id) => pick(id));
    const nn = el('input', { type: 'text', placeholder: 'new_procedure_name', spellcheck: 'false', autocomplete: 'off', 'data-fk': 'newproc', 'data-sk': 'n', 'data-sl': 'NEW PROC', 'aria-label': 'New procedure name' });
    const create = () => {
      const name = nn.value.trim();
      if (!name) return;
      const r = safe(() => P.create(name, t.id), null);
      if (r && r.ok) { sel.prog = r.id; sel.msg = 'Created ' + r.id; sel.diags = null; sel.save = null; sel.node = null; sel.bind = null; } else { sel.diags = (r && r.diags) || [{ code: '—', msg: 'create refused' }]; sel.msg = 'Create refused'; }
      redraw();
    };
    nn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
    rail.appendChild(el('div', { class: 'pg-new' }, nn, el('button', { class: 'b', type: 'button', onclick: create }, 'New')));

    // -- right pane
    const pane = el('div', { class: 'pgmain', 'data-detail': '', 'data-scroll': '', tabindex: '0', 'data-fk': 'pg-pane', 'aria-label': 'Program editor' });
    const layout = el('div', { class: 'pgsplit' }, rail, pane);
    main.appendChild(layout);
    rail.scrollTop = railTop;
    X.ui.editor = { progId: null, view: null, side: null };
    if (!sel.prog) { pane.appendChild(el('div', { class: 'card dim' }, 'Select a program.')); return; }
    const pg = safe(() => P.get(sel.prog), null);
    if (!pg) { pane.appendChild(el('div', { class: 'card dim' }, 'Procedure record unavailable.')); return; }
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
    const res = () => PG.resolve(pg.id, { bindingId: sel.bind, controlId: sel.pgctl });
    const chainNow = () => PG.chain(pg.id, { bindingId: sel.bind, controlId: sel.pgctl });

    // -- start control line
    const r0 = res();
    const startLine = el('div', { class: 'pg-start', 'data-fk': 'start-control' });
    const drawStart = () => {
      const r = res();
      const txt = r && r.control ? PG.startControlText(r.control.id, t.id) : null;
      const auto = r && r.starts.find((s) => s.type !== 'program');
      startLine.textContent = txt || (auto ? 'Starts from: ' + auto.text : r && r.starts.length ? 'Started by another program' : 'No start configured');
    };
    drawStart();
    pane.appendChild(startLine);
    // Note: Save, status and its message stay at the top of the pane while the pane scrolls (spec G2).
    const saveBar = el('div', { class: 'pg-savebar' });
    pane.appendChild(saveBar);

    // -- chain, node detail, parameter table
    const ch0 = chainNow();
    // Note: a program opened from elsewhere (Work, Controls) lands on its default node unless the opener named one.
    if (sel.nodeFor !== sel.prog) { sel.node = sel.nodeSet === sel.prog ? sel.node : null; sel.nodeFor = sel.prog; }
    const nodeIds = ch0 ? ch0.nodes.map((n) => n.id) : [];
    const defaultNode = () => (pg.kind === 'binding' ? (nodeIds.includes('control') ? 'control' : 'binding') : nodeIds.includes('control') ? 'control' : nodeIds.includes('procedure') ? 'procedure' : nodeIds[0]);
    if (!sel.node || !nodeIds.includes(sel.node)) sel.node = defaultNode();
    const chainBox = el('div');
    const detail = el('div', { class: 'pg-detail', 'data-fk': 'node-detail' });
    const paramBox = el('div');
    const openRun = (id) => { sel.run = id; X.switchView('runs', { detail: true }); };
    const drawChain = () => {
      const ch = chainNow();
      chainBox.innerHTML = '';
      if (ch) chainBox.appendChild(chainEl(ch, sel.node, (n) => {
        if ((n.kind === 'binding' || n.kind === 'procedure') && n.target && n.target.program && n.target.program !== pg.id) { pick(n.target.program, n.kind); return; }
        sel.node = n.id; drawChain(); drawDetail();
      }));
      chainBox.dataset.sig = ch ? chainSig(ch) : '';
      X.roveAll();
    };
    const btn = (label, fn) => el('button', { class: 'b', type: 'button', onclick: fn }, label);
    function drawDetail() {
      const ch = chainNow();
      const n = ch ? ch.nodes.find((x) => x.id === sel.node) : null;
      detail.innerHTML = '';
      if (!n) return;
      const r = ch.resolved;
      if (n.kind === 'control') {
        const c = r.control;
        const rec = c ? K.controlRecord(c.id) : null;
        detail.appendChild(el('div', null, el('b', null, c ? c.human : n.title), c && c.place ? el('span', { class: 'dim' }, ' · ' + c.place + (c.area ? ' · ' + c.area : '')) : null));
        const stt = c && OPS.panelControls && OPS.panelControls.status ? safe(() => OPS.panelControls.status(c.id), null) : null;
        if (stt) detail.appendChild(el('div', { 'data-fk': 'ctl-status', role: 'status' }, 'Status: ' + stt.text));
        detail.appendChild(el('div', { class: 'dim' }, 'Selecting a control does not press it.'));
        if (stt && stt.state !== 'ready') detail.appendChild(el('div', { class: 'act' }, btn('Open Work', () => { if (OPS.panelControls.acknowledgeView) safe(() => OPS.panelControls.acknowledgeView(c.id)); X.switchView('work'); })));
        const bs = rec ? rec.bindings.filter((b) => b.program) : [];
        if (!bs.length) detail.appendChild(el('div', null, 'No binding installed · operating it starts nothing.'));
        for (const b of bs) {
          const tgt = b.entry || '';
          detail.appendChild(el('div', null, b.program + ' r' + (b.rev || '—') + ' → ' + tgt + (b.repeat ? ' · repeat ' + b.repeat : '')));
          detail.appendChild(el('div', { class: 'act' }, btn('Edit control binding', () => pick(b.program, 'binding', c ? c.id : null)), tgt ? btn('Inspect procedure', () => pick(tgt, 'procedure', c ? c.id : null)) : null));
        }
      } else if (n.kind === 'binding') {
        const bv = r.bindingView;
        detail.appendChild(el('div', null, el('b', null, r.binding.id + ' r' + (r.binding.active ? r.binding.active.rev : '—')), el('span', { class: 'dim' }, ' · ' + (bv ? (bv.source + ' ' + bv.event + ' → ' + (bv.targetName || bv.target || '?') + (bv.repeat ? ' · repeat ' + bv.repeat : '')) : ''))));
        detail.appendChild(el('div', { class: 'dim' }, 'Picks the procedure and supplies its values.'));
        if ((r.entries || []).length > 1) {
          detail.appendChild(el('div', null, 'Controls handled by this program (' + r.entries.length + ')'));
          for (const e of r.entries) { const ci = PG.controlInfo(e.source); detail.appendChild(el('div', { class: 'act' }, el('span', null, (ci ? ci.human : e.source + ' ' + e.event) + (e.operands && e.operands.length ? ' · ' + e.operands.map((o) => o.name + '=' + o.value).join(', ') : '')), btn(e.source === (bv && bv.source) ? 'Shown' : 'Show operands', () => { X.stashEditor(); sel.pgctl = e.source; sel.node = 'binding'; redraw(); }))); }
        }
        if (r.proc) detail.appendChild(el('div', { class: 'act' }, btn('Inspect procedure', () => pick(r.proc.id, 'procedure'))));
      } else if (n.kind === 'procedure') {
        const pr = r.proc || r.program;
        detail.appendChild(el('div', null, el('b', null, pr.id + ' r' + (pr.active ? pr.active.rev : '—')), el('span', { class: 'dim' }, ' · ' + pr.kind + ' · host ' + (pr.host || '—'))));
        detail.appendChild(el('div', { class: 'dim' }, pr.kind !== 'procedure' ? 'This program starts itself from its own trigger.' : 'Holds the steps and default values. A binding value wins.'));
        const cs = r.callers;
        if (cs.length) {
          detail.appendChild(el('div', null, cs.length > 1 ? 'Installed callers (' + cs.length + ')' : 'Installed caller'));
          for (const c of cs) detail.appendChild(el('div', { class: 'act' }, el('span', null, (c.control ? c.control.human : c.source + ' ' + c.event) + ' via ' + c.id + ' r' + (c.rev || '—')),
            btn(c.id === (r.binding && r.binding.id) && c.source === (r.bindingView && r.bindingView.source) ? 'Shown' : 'Show operands', () => { X.stashEditor(); sel.bind = c.id; sel.pgctl = c.source; sel.node = 'procedure'; redraw(); }), btn('Edit control binding', () => pick(c.id, 'binding', c.source))));
        } else detail.appendChild(el('div', null, 'No binding names this procedure.'));
        const rest = r.starts.filter((s) => s.type !== 'control');
        if (rest.length) detail.appendChild(el('details', { class: 'pg-others' }, el('summary', null, 'Other starts (' + rest.length + ')'), rest.map((s) => el('div', null, s.text))));
      } else if (n.kind === 'run' || n.kind === 'order' || n.kind === 'jobs') {
        detail.appendChild(el('div', null, el('b', null, n.title), n.sub ? el('span', { class: 'dim' }, ' · ' + n.sub) : null));
        if (n.pending) detail.appendChild(el('div', { class: 'dim' }, n.kind === 'run' ? 'Nothing has been started from this path yet.' : 'No physical work was issued.'));
        if (n.kind === 'run' && n.target && n.target.run) detail.appendChild(el('div', { class: 'act' }, btn('Open run trace', () => openRun(n.target.run))));
        if ((n.kind === 'order' || n.kind === 'jobs') && n.target) detail.appendChild(el('div', { class: 'act' }, btn('Open Work', () => X.switchView('work'))));
      } else detail.appendChild(el('div', null, el('b', null, n.title), n.sub ? el('span', { class: 'dim' }, ' · ' + n.sub) : null));
    }
    const drawParams = (text) => {
      const r = res();
      paramBox.innerHTML = '';
      if (!r || !r.proc) return;
      const bind = r.binding;
      const draftOf = (id) => (id === pg.id ? text : X.ui.buffers.has(id) ? X.ui.buffers.get(id) : null);
      const pt = PG.paramTable({ procId: r.proc.id, bindingId: bind ? bind.id : null, source: r.bindingView ? r.bindingView.source : null, draftProc: draftOf(r.proc.id), draftBinding: bind ? draftOf(bind.id) : null });
      const lab = bind ? 'Binding ' + bind.id + ' r' + (bind.active ? bind.active.rev : '—') + ' → ' + r.proc.id + ' r' + (r.proc.active ? r.proc.active.rev : '—') : 'Procedure defaults only';
      paramBox.appendChild(paramEl(pt, lab));
    };
    drawChain(); drawDetail();
    pane.appendChild(chainBox);
    pane.appendChild(detail);
    pane.appendChild(paramBox);

    // -- editor with Save
    const dirty = el('span', { class: 'dirty' });
    const bad = new Set((sel.diags || []).filter((d) => d.line).map((d) => d.line));
    const cons = el('div', { class: 'cons', 'data-fk': 'consequence', role: 'note', 'aria-label': 'On Save' });
    let consT = 0;
    const drawCons = (text) => { cons.innerHTML = ''; cons.appendChild(el('b', null, 'On Save')); for (const l of safe(() => K.consequence(pg.id, text), []) || []) cons.appendChild(el('div', null, l)); };
    const ed = X.codeView(draftText, { readonly: false, badLines: bad, fk: 'draft', onChange: (v) => { if (v !== savedText) X.ui.buffers.set(pg.id, v); else X.ui.buffers.delete(pg.id); setDirty(); clearTimeout(consT); consT = setTimeout(() => { drawCons(v); drawParams(v); }, 400); } });
    const stateEl = el('span', { class: 'edstate', 'data-fk': 'edstate', role: 'status' });
    function setDirty() {
      const unsaved = ed.ta.value !== savedText;
      dirty.textContent = unsaved ? '· unsaved edits' : '';
      const rv = pg.active ? 'r' + pg.active.rev : null;
      stateEl.className = 'edstate ' + (unsaved ? 'st-unsaved' : kept ? 'st-invalid' : 'st-inst');
      stateEl.textContent = unsaved ? 'Unsaved draft' + (rv ? ' · Installed ' + rv : '') : kept ? 'Save refused — ' + (rv ? rv + ' remains installed' : 'nothing installed') : 'Installed ' + (rv || '—');
    }
    const aLbl = 'Installed r' + (pg.active ? pg.active.rev : '—') + ' · ' + (pg.host || 'host') + (pg.active && pg.active.appliedAt !== undefined && pg.active.appliedAt !== null ? ' · since ' + fmtT(pg.active.appliedAt) : '');
    X.ui.editor = { progId: pg.id, view: ed, side: null, base: savedText };
    setDirty();
    drawCons(draftText);
    drawParams(draftText);
    const act = (what) => {
      ed.renumber();
      X.stashEditor();
      const text = ed.ta.value;
      if (what === 'save') {
        const r = K.save(pg.id, text, t.id);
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
    saveBar.appendChild(el('div', { class: 'row', style: 'gap: 6px; flex-wrap: wrap; align-items: center', 'data-region': '' },
      el('button', { class: 'b pri', 'data-act': 'save', 'data-sk': 's', 'data-sl': 'SAVE', onclick: () => act('save') }, 'Save revision'),
      el('button', { class: 'b', 'data-act': 'copy', 'data-sk': 'c', 'data-sl': 'REVERT DRAFT', 'data-arm': '', onclick: () => act('copy') }, 'Revert draft to installed'),
      stateEl, dirty));
    saveBar.appendChild(saveEl(sel.save));
    if (!sel.save && sel.msg) saveBar.appendChild(el('div', { class: 'pg-savemsg', role: 'status' }, sel.msg));
    pane.appendChild(cons);
    // Note: diagnostics sit between the Save row and the editor so a refused Save is visible without scrolling.
    const dl = el('div', { 'data-list': '', 'data-region': '' });
    (sel.diags || []).forEach((d, i) => dl.appendChild(el('div', { class: 'diag', 'data-item': '', 'data-k': 'dg:' + i + ':' + d.code, tabindex: '-1', role: 'button', onclick: () => { if (d.line) ed.gotoLine(d.line); } }, X.fmtDiag(d))));
    pane.appendChild(dl);
    // Note: installed source is collapsed by default and shown on demand above the draft.
    const showInst = !!sel.showInstalled;
    pane.appendChild(el('div', { class: 'row', style: 'gap: 6px; align-items: center; margin-top: 6px', 'data-region': '' },
      el('b', { style: 'font-weight:600' }, 'Draft' + (kept && kept.savedAt !== undefined && kept.savedAt !== null ? ' · kept ' + fmtT(kept.savedAt) : '')),
      el('button', { class: 'b', type: 'button', 'data-sk': 'f', 'data-sl': showInst ? 'HIDE INSTALLED' : 'SHOW INSTALLED', title: aLbl, onclick: () => { X.stashEditor(); sel.showInstalled = !showInst; redraw(); } }, showInst ? 'Hide installed source' : 'Show installed source')));
    if (showInst) {
      pane.appendChild(el('div', { class: 'dim', style: 'margin-top:4px' }, aLbl));
      const iv = X.codeView(activeText, { readonly: true, fk: 'active' });
      iv.style.height = '150px';
      pane.appendChild(iv);
    }
    pane.appendChild(ed);
    // Note: the latest run of this procedure, refreshed live under the editor.
    const side = el('div', { tabindex: '0', 'data-scroll': '', 'data-region': '', 'data-fk': 'latest-run', 'aria-label': 'Latest run' });
    pane.appendChild(side);
    const drawSide = () => {
      // Note: live patch: chain and list meta rebuild only when their facts changed and focus is not inside them.
      const ch = chainNow();
      if (ch && chainBox.dataset.sig !== chainSig(ch) && !chainBox.contains(document.activeElement)) { drawChain(); drawDetail(); }
      const R = X.runs();
      side.innerHTML = '';
      if (!R) return;
      const rs = (safe(() => R.list({ program: pg.id, limit: 5 }), []) || []).slice().sort((a, b) => (b.started || 0) - (a.started || 0));
      if (!rs.length) return;
      const cur = safe(() => R.get(rs[0].id), null) || rs[0];
      side.appendChild(el('h3', { style: 'margin-top: 10px' }, 'Latest run'));
      side.appendChild(X.traceBlock(cur, t.id));
    };
    drawSide();
    X.ui.editor.side = drawSide;
    main.scrollTop = keepTop;
  }

  OPS.progui.ui = { editor, railList };
})();
} catch (e) { __halcyonFileError("87a-ops-progui.js", e); } }
