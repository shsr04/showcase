'use strict';
/* ==== 86a-ops-docs.js ==== */
window.__halcyonFile = "86a-ops-docs.js";
{ try {
// Note: documentation layer (G5-G7, I3): reference resolution with aliases, legacy-body to block conversion, error lists. Pure data and text; the DOM renderers live in 87-ops-ui.js.
(() => {
  const O = H.ops;
  if (!O || !O.docs) { H.error('86a-ops-docs: H.ops docs missing'); return; }
  const content = (O.content = O.content || {});
  const D = (content.docs = {});

  const oneLine = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const bodyText = (b) => (Array.isArray(b) ? b.join('\n') : String(b == null ? '' : b));

  // ------------------------------------------------------------ reference resolution
  // Note: a manual may carry `legacy` ({old section: anchor}) and `absorbs` ([{id, code, anchor, sections}]); both are data on the canonical page.
  const REF = /^([A-Z0-9][A-Z0-9_-]*)(?:\s*§\s*([0-9]+(?:\.[0-9]+)*))?/;
  const termLabel = (id) => (content.termLabel ? content.termLabel(id) : id);
  // Note: an anchor is a section number/name, or "<section>.<child>" for a heading block or a generated reference of that section.
  function sectionOf(d, anchor) {
    const a = String(anchor);
    const hit = (d.sections || []).find((s) => String(s.n) === a);
    if (hit) return hit;
    const dot = a.indexOf('.');
    if (dot < 0) return null;
    const parent = (d.sections || []).find((s) => String(s.n) === a.slice(0, dot));
    if (!parent) return null;
    const child = a.slice(dot + 1);
    const h = (parent.blocks || []).find((b) => b.t === 'h' && b.n === child);
    if (h) return { n: a, h: h.text };
    const ref = (parent.reference || []).map((r) => (typeof r === 'string' ? r : r.code)).find((r) => r === child);
    if (ref) { const decl = O.catalog.get(ref); return { n: a, h: ref + (decl ? ' v' + decl.version + ' · ' + (decl.title || '') : '') }; }
    return null;
  }
  // Note: canonical pages have named anchors; the position fallback keeps "§n" usable for them without shadowing a legacy meaning.
  function pickSection(d, sec) {
    if (!sec) return { s: null, aliased: false };
    const legacy = d.legacy && d.legacy[sec];
    if (legacy) { const s = sectionOf(d, legacy); if (s) return { s, aliased: true }; }
    const own = sectionOf(d, sec);
    if (own) return { s: own, aliased: false };
    if (d.canonical && /^[1-9]$/.test(sec)) { const s = (d.sections || []).filter((x) => !x.collapsed)[+sec - 1]; if (s) return { s, aliased: true }; }
    return { s: null, aliased: false };
  }
  // Returns {manual, rev, section, heading, terminal, terminalLabel, matchedRef, aliased, key} or null (reference unavailable).
  D.resolve = (ref) => {
    const m = REF.exec(String(ref || '').trim());
    if (!m) return null;
    const requested = m[1] + (m[2] ? ' §' + m[2] : '');
    let d = O.docs.get(m[1]);
    if (!d) return null;
    let sec = m[2] || null, aliased = false, s = null;
    if (d.aliasOf) {
      // Note: an alias document points into a canonical page; its own numbering maps through aliasSections.
      const canon = O.docs.get(d.aliasOf);
      if (!canon) return null;
      const anchor = sec ? (d.aliasSections || {})[sec] : d.aliasSection;
      s = anchor ? sectionOf(canon, anchor) : null;
      if (sec && !s) return null;
      d = canon; aliased = true;
    } else {
      const p = pickSection(d, sec);
      if (sec && !p.s) return null;
      s = p.s; aliased = p.aliased;
    }
    return { manual: d.id, rev: d.rev, section: s ? s.n : null, heading: s ? s.h : null, terminal: d.terminal, terminalLabel: termLabel(d.terminal), matchedRef: requested, aliased, key: d.id + (s ? '#' + s.n : '') };
  };
  content.resolveRef = D.resolve;

  // Note: the canonical home of a catalogue interface: the page whose section lists it under `reference`, or its own manual.
  D.interfaceHome = (code) => {
    for (const d of O.docs.list()) {
      if (d.aliasOf) continue;
      for (const s of d.sections || []) if ((s.reference || []).some((r) => (typeof r === 'string' ? r : r.code) === code)) return { manual: d.id, rev: d.rev, section: s.n, terminal: d.terminal, key: d.id + '#' + s.n };
    }
    const decl = O.catalog.get(code);
    const own = decl && decl.manual && O.docs.get(decl.manual);
    if (own && !own.aliasOf) return { manual: own.id, rev: own.rev, section: null, terminal: own.terminal, key: own.id };
    if (own && own.aliasOf) { const r = D.resolve(own.id); if (r) return r; }
    return null;
  };

  // ------------------------------------------------------------ errors
  const codeOf = (x) => (typeof x === 'string' ? x : x && x.code);
  D.errorList = (codes) => {
    const seen = new Set(), out = [];
    for (const c of (codes || []).map(codeOf)) {
      if (!c || seen.has(c)) continue;
      seen.add(c);
      const g = O.diag.get(c);
      out.push({ code: c, title: g && g.title && g.title !== c ? g.title : null, defined: !!g, meaning: g ? oneLine(g.semantics) : '' });
    }
    return out.sort((a, b) => a.code.localeCompare(b.code));
  };
  // Note: every error code a page documents: declared coverage, section lists, and the members of the interfaces it references.
  D.pageErrors = (d) => {
    const set = new Set((d.covers && d.covers.errors) || []);
    for (const s of d.sections || []) {
      for (const c of s.errors || []) set.add(codeOf(c));
      for (const r of s.reference || []) {
        const decl = O.catalog.get(typeof r === 'string' ? r : r.code);
        if (!decl) continue;
        for (const e of decl.errors || []) set.add(codeOf(e));
        for (const mem of Object.values(decl.members || {})) for (const e of mem.errors || []) set.add(codeOf(e));
      }
    }
    return [...set].filter(Boolean);
  };
  const heldDocs = (tid) => O.docs.atTerminal(tid).filter((d) => !d.aliasOf);
  // Note: one entry per code held at this terminal: by page coverage, by a resolved reference or by the definition's own manual field.
  D.heldErrors = (tid) => {
    const docs = heldDocs(tid), here = new Set(docs.map((d) => d.id));
    const codes = new Set();
    for (const d of docs) for (const c of D.pageErrors(d)) codes.add(c);
    for (const g of O.diag.defs()) {
      if ((g.refs || []).some((r) => { const rr = D.resolve(r); return rr && here.has(rr.manual); })) codes.add(g.code);
      else if (g.manual && here.has(g.manual)) codes.add(g.code);
    }
    return [...codes].sort();
  };
  // Note: an entry matches by code, registered title or reporting device/owner (G7 search).
  D.errorMatches = (code, q) => {
    const Q = String(q || '').trim().toLowerCase();
    if (!Q) return true;
    const g = O.diag.get(code);
    return [code, g && g.title, g && g.reporter, g && g.owner].some((x) => x && String(x).toLowerCase().includes(Q));
  };

  // ------------------------------------------------------------ search (pure data; the terminal view renders the rows)
  const SECTION_REF = /^[A-Za-z0-9][A-Za-z0-9_-]*\s*§\s*\d+(?:\.\d+)*$/;
  const DOC_ID_LIKE = /^[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+$/;
  const ERROR_CODE = /^[EVR]-[A-Z]+-\d{4}$/;
  const ifaceHere = (tid, c) => {
    if (!c || !c.manual) return false;
    const m = O.docs.get(c.manual, c.manualRev) || O.docs.get(c.manual);
    return !!m && (m.terminal === tid || (m.terminals || []).includes(tid));
  };
  D.held = heldDocs;
  // Note: results are unique per canonical page and anchor; every other spelling that reached the same place stays as a matched-reference label.
  D.search = (tid, q) => {
    const raw = String(q || '').trim(), Q = raw.toLowerCase();
    const res = [], byKey = new Map();
    if (!Q) return res;
    const push = (r, matched) => {
      const hit = byKey.get(r.key);
      if (hit) { if (matched && !hit.matched.includes(matched)) hit.matched.push(matched); return hit; }
      r.matched = matched ? [matched] : [];
      byKey.set(r.key, r);
      res.push(r);
      return r;
    };
    const best = new Map();
    for (const d of heldDocs(tid)) if (!best.has(d.id) || best.get(d.id).rev < d.rev) best.set(d.id, d);
    const man = [...best.values()];
    const rr = D.resolve(raw);
    if (rr) {
      const target = rr.manual + (rr.section ? ' §' + rr.section : '');
      const label = rr.matchedRef !== target ? rr.matchedRef : null;
      const d = man.find((x) => x.id === rr.manual);
      if (d) push({ kind: 'manual', id: target, key: rr.key, title: rr.heading || d.title, d, sec: rr.section }, label);
      else push({ kind: 'remote', id: target, key: 'remote:' + rr.key, title: rr.terminalLabel, rr }, label);
    }
    for (const d of man) if ([d.id, d.ref, d.code, d.title, ...(d.aliases || [])].some((x) => x && String(x).toLowerCase().includes(Q))) push({ kind: 'manual', id: d.id, key: d.id, title: d.title, d, sec: null }, null);
    // Note: an absorbed interface manual is an alias document; it leads to the canonical page and anchor, never to a copy.
    for (const a of O.docs.atTerminal(tid)) {
      if (!a.aliasOf || ![a.id, a.code, a.title].some((x) => x && String(x).toLowerCase().includes(Q))) continue;
      const r2 = D.resolve(a.id);
      const d = r2 && man.find((x) => x.id === r2.manual);
      if (d) push({ kind: 'manual', id: r2.manual + (r2.section ? ' §' + r2.section : ''), key: r2.key, title: r2.heading || d.title, d, sec: r2.section }, a.id);
    }
    for (const c of O.catalog.list()) {
      if (!ifaceHere(tid, c)) continue;
      const home = D.interfaceHome(c.code);
      const homeDoc = home && man.find((x) => x.id === home.manual);
      if (c.code.toLowerCase().includes(Q) || String(c.title).toLowerCase().includes(Q)) {
        const anchor = home && home.section ? home.section + '.' + c.code : null;
        if (homeDoc) push({ kind: 'manual', id: home.manual + (anchor ? ' §' + anchor : ''), key: home.manual + (anchor ? '#' + anchor : ''), title: c.code + ' v' + c.version + ' · ' + c.title, d: homeDoc, sec: anchor }, c.code);
        else push({ kind: 'interface', id: c.code + ' v' + c.version, key: 'if:' + c.code + '@' + c.version, title: c.title, c }, null);
      }
      for (const m of Object.values(c.members || {})) if (m.name.toLowerCase() === Q || (Q.length > 3 && m.name.toLowerCase().includes(Q))) push({ kind: 'member', id: c.code + ' v' + c.version + ' · ' + m.name, key: 'm:' + c.code + '@' + c.version + '.' + m.name, title: m.kind, c, m }, null);
    }
    for (const e of O.equip.list()) {
      if (!e.id.toLowerCase().includes(Q) && !String(e.label || '').toLowerCase().includes(Q)) continue;
      const here = e.docTerminal === tid || (e.interfaces || []).some((i) => ifaceHere(tid, O.catalog.get(i.code, i.version))) || (e.manual && man.some((d) => String(e.manual).startsWith(d.id)));
      if (here) push({ kind: 'equipment', id: e.id, key: 'e:' + e.id, title: e.label, e }, null);
    }
    const held = new Set(D.heldErrors(tid));
    for (const g of O.diag.defs()) if (held.has(g.code) && D.errorMatches(g.code, Q)) push({ kind: 'error', id: g.code, key: 'err:' + g.code, title: g.title, g }, null);
    for (const r of O.records.list((x) => x.type === 'DRAWING' || x.kind === 'drawing')) if (String(r.id).toLowerCase().includes(Q)) push({ kind: 'record', id: r.id, key: 'rec:' + r.id, title: r.title, r }, null);
    if (!res.length) {
      // Note: a code without a registered definition is shown as such; an unresolved document reference keeps its literal text.
      if (ERROR_CODE.test(raw) && !O.diag.get(raw)) push({ kind: 'error', id: raw, key: 'err:' + raw, title: 'Definition unavailable', g: null }, null);
      else if (SECTION_REF.test(raw) || DOC_ID_LIKE.test(raw)) push({ kind: 'unavailable', id: raw, key: 'unavailable:' + raw, title: 'Reference unavailable' }, null);
    }
    return res.slice(0, 80);
  };

  // ------------------------------------------------------------ legacy body to blocks
  // Block kinds: p {text}, list {items}, steps {items}, table {columns?, rows}, example {text}, figure {title?, groups, links} | {lines}, reference {codes}, errors {codes}.
  const BOX = /[─-╿▲►▼◄]/;
  const CODE_START = /^(PROCEDURE|RULE|BINDING|CONTROLLER)\s+[a-z_]/;
  const STMT = /^\s*(?:\d{3}\s+)?(?:READ|INSPECT|SET|IF|ELSE|ENDIF|LOG|ON|WAIT|LET|EACH|ENDEACH|SETTINGS|STEPS|STATE|TRIGGER|END)\b/;
  const MARK = /^\s{0,6}(?:(?:[a-z]|\d+(?:\.\d+)*)[.)]|\d+\.\d+)\s+\S/;
  function listFrom(lines) {
    const items = [];
    for (const raw of lines) {
      const mk = /^\s*(?:(?:[a-z]|\d+(?:\.\d+)*)[.)]|\d+\.\d+)\s+(.*)$/.exec(raw);
      if (mk && (MARK.test(raw))) items.push(oneLine(mk[1]));
      else if (items.length) items[items.length - 1] += ' ' + oneLine(raw);
      else items.push(oneLine(raw));
    }
    return items;
  }
  function columnsOf(lines) {
    const rows = lines.map((l) => l.trim().split(/\s{2,}/));
    const n = Math.max(...rows.map((r) => r.length));
    if (n < 2 || rows.length < 2) return null;
    // Note: rows with fewer cells than the widest row are continuation text of their last cell.
    const out = [];
    for (const r of rows) {
      if (r.length === n) out.push(r);
      else if (r.length === 1 && out.length) out[out.length - 1][n - 1] += ' ' + r[0];
      else return null;
    }
    return out.length >= 2 ? out : null;
  }
  function chunkBlocks(chunk) {
    const lines = chunk.replace(/\s+$/, '').split('\n');
    if (lines.some((l) => BOX.test(l))) return [{ t: 'figure', lines }];
    const first = lines.findIndex((l) => MARK.test(l));
    if (first >= 0) {
      const lead = lines.slice(0, first).map(oneLine).filter(Boolean).join(' ');
      const rest = lines.slice(first);
      const numeric = rest.every((l) => !MARK.test(l) || /^\s*\d/.test(l));
      const blocks = [];
      if (lead) blocks.push({ t: 'p', text: lead });
      blocks.push({ t: numeric ? 'steps' : 'list', items: listFrom(rest) });
      return blocks;
    }
    if (lines.length >= 2 && lines.every((l) => /\S\s{2,}\S/.test(l) || /^\s{2,}\S/.test(l))) {
      const rows = columnsOf(lines);
      if (rows) return [{ t: 'table', rows }];
    }
    if (lines.length >= 2 && lines.every((l) => /^\s+\S/.test(l))) return [{ t: 'list', items: lines.map(oneLine) }];
    // Note: a leading paragraph followed by indented aligned rows is split into a paragraph and a table.
    const firstIdx = lines.findIndex((l, i) => i > 0 && /^\s{2,}\S/.test(l) && /\S\s{2,}\S/.test(l));
    if (firstIdx > 0) {
      const rows = columnsOf(lines.slice(firstIdx));
      if (rows) return [{ t: 'p', text: oneLine(lines.slice(0, firstIdx).join(' ')) }, { t: 'table', rows }];
    }
    return [{ t: 'p', text: oneLine(lines.join(' ')) }];
  }
  const codeLine = (l) => STMT.test(l) || /^\s+\S/.test(l);
  // Note: the last line of a statement run; blank lines belong to the run when more statements follow.
  function runEnd(lines, i) {
    let j = i;
    for (let k = i + 1; k < lines.length; k++) {
      if (!lines[k].trim()) {
        let n = k + 1;
        while (n < lines.length && !lines[n].trim()) n++;
        if (n < lines.length && codeLine(lines[n])) { k = n - 1; continue; }
        break;
      }
      if (codeLine(lines[k])) j = k; else break;
    }
    return j;
  }
  function legacyBlocks(text, mono) {
    const src = String(text == null ? '' : text).replace(/\r/g, '');
    if (!src.trim()) return [];
    const lines = src.split('\n');
    const blocks = [];
    let buf = [];
    const flush = () => { if (buf.length) { for (const b of chunkBlocks(buf.join('\n'))) blocks.push(b); buf = []; } };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const proc = CODE_START.test(line.trim());
      const stmt = !proc && mono && !buf.some((b) => b.trim()) && STMT.test(line) && /^\S/.test(line);
      if (proc || stmt) {
        // Note: a source run keeps its exact lines, including blank lines, up to END or the end of its statements.
        let end = i;
        if (proc) { while (end < lines.length && lines[end].trim() !== 'END') end++; if (end >= lines.length) end = lines.length - 1; } else end = runEnd(lines, i);
        flush();
        blocks.push({ t: 'example', text: lines.slice(i, end + 1).join('\n') });
        i = end;
        continue;
      }
      if (!line.trim()) { flush(); continue; }
      buf.push(line);
    }
    flush();
    return blocks;
  }
  const cache = new WeakMap();
  // Returns the block list of one section; the signature guards against bodies the content layer rewrote after the first read.
  D.blocks = (s) => {
    const sig = bodyText(s.body) + '|' + (s.mono ? 1 : 0) + '|' + (s.blocks ? s.blocks.length : 0) + '|' + (s.table ? 1 : 0) + '|' + (s.steps ? s.steps.length : 0);
    const hit = cache.get(s);
    if (hit && hit.sig === sig) return hit.blocks;
    const out = [];
    if (s.blocks) out.push(...s.blocks);
    else {
      const b = bodyText(s.body);
      if (b.trim()) out.push(...legacyBlocks(b, !!s.mono));
      if (s.table) out.push({ t: 'table', columns: s.table.columns, rows: s.table.rows });
      if (s.steps) out.push({ t: 'steps', items: s.steps });
    }
    if (s.reference && s.reference.length) out.push({ t: 'reference', codes: s.reference.map((r) => (typeof r === 'string' ? r : r.code)) });
    if (s.errors && s.errors.length) out.push({ t: 'errors', codes: s.errors });
    cache.set(s, { sig, blocks: out });
    return out;
  };

  // ------------------------------------------------------------ structure checks (used by scripts/guided-docs-check.cjs)
  D.CANONICAL_SECTIONS = ['operation', 'before-starting', 'controls', 'procedure', 'during-work', 'completion', 'troubleshooting', 'reference'];
  D.audit = (d) => {
    const issues = [];
    const secs = d.sections || [];
    if (d.canonical) {
      const names = [...new Set(secs.filter((s) => !s.collapsed).map((s) => String(s.n).split('.')[0]))];
      D.CANONICAL_SECTIONS.forEach((n, i) => { if (names[i] !== n) issues.push('canonical order: expected ' + n + ' at ' + (i + 1) + ', found ' + (names[i] || 'none')); });
    }
    for (const s of secs) {
      const blocks = D.blocks(s);
      for (const b of blocks) {
        if (b.t === 'figure' && b.lines) issues.push('ASCII diagram in ' + s.n);
        if (b.t === 'example' && !/^(PROCEDURE|RULE|BINDING|CONTROLLER|READ|INSPECT|SET|IF|LOG|ON|WAIT|LET|EACH|SETTINGS|STEPS|STATE|TRIGGER|\d{3})/.test(b.text.trim())) issues.push('non-source example in ' + s.n);
        if (b.t === 'p' && /\b(ERROR CODES|METHODS)\b/.test(b.text) && /^(ERROR CODES|METHODS)/.test(b.text)) issues.push('generic group heading text in ' + s.n);
      }
      const txt = bodyText(s.body);
      if (/[─-╿]/.test(txt)) issues.push('box drawing in ' + s.n);
    }
    return issues;
  };

  // ------------------------------------------------------------ absorbed interface manuals become aliases
  // Note: a canonical page lists `absorbs: [{code, id?, anchor?}]`; the interface manual of that code keeps only an alias document, its generated members render once in the page's Technical reference and its authored text moves to a collapsed notes section.
  const NOTE_NAMES = { '2': 'operating', '3': 'parameters', '4': 'example', '5': 'prerequisites', '6': 'effects', '7': 'completion' };
  function absorb(d, a) {
    const olds = O.docs.list((x) => (a.id ? x.id === a.id : x.code === a.code && x.kind === 'interface'));
    const old = olds.sort((x, y) => y.rev - x.rev)[0];
    if (!old || old.aliasOf) return;
    const code = a.code || old.code;
    const anchor = a.anchor || 'reference.' + code;
    const refSec = (d.sections || []).find((s) => s.n === 'reference');
    if (refSec) refSec.reference = [...new Set([...(refSec.reference || []), code])];
    const noteN = 'notes-' + code;
    const aliasSections = Object.assign({ '1': anchor, '8': anchor, '9': anchor }, a.sections || {});
    const keep = (old.sections || []).filter((s) => NOTE_NAMES[String(s.n)] && bodyText(s.body).trim() && !s.reference && !s.errors);
    if (keep.length && !(d.sections || []).some((s) => s.n === noteN)) {
      const blocks = [];
      for (const s of keep) {
        blocks.push({ t: 'h', n: NOTE_NAMES[String(s.n)], text: String(s.h || '').replace(/^§\S+\s+/, '') });
        blocks.push(...legacyBlocks(bodyText(s.body), !!s.mono));
        aliasSections[String(s.n)] = noteN + '.' + NOTE_NAMES[String(s.n)];
      }
      d.sections.push({ n: noteN, h: code + ' · interface notes', blocks, collapsed: true });
    }
    const errs = new Set([...((d.covers && d.covers.errors) || []), ...((old.covers && old.covers.errors) || [])]);
    d.covers = Object.assign({}, d.covers, { errors: [...errs] });
    O.docs.add({ id: old.id, rev: old.rev, title: a.title || old.title, kind: 'interface', terminal: d.terminal, code: old.code || code, covers: old.covers || {}, sections: [], aliasOf: d.id, aliasSection: anchor, aliasSections });
  }
  function registerAliases() {
    for (const d of O.docs.list()) {
      if (d.aliasOf || !d.absorbs) continue;
      for (const a of d.absorbs) absorb(d, a);
    }
  }
  D.registerAliases = registerAliases;

  H.addModule({
    name: 'ops-docs',
    order: 96,
    headless: true,
    label: 'Indexing documentation',
    lateInit() {
      registerAliases();
      let tries = 0;
      // Note: generated manuals may register on early ticks; aliases are re-applied until the docs set is stable.
      const off = O.onTick('record', () => { tries++; registerAliases(); if (tries > 6) off(); }, 99, 'docs-alias');
      if (O.native && O.native.declare) O.native.declare('record:docs-alias', 'runtime', 'Registers alias documents for absorbed interface manuals at boot, then unregisters; issues no station commands.', 'content');
    },
  });
})();
} catch (e) { __halcyonFileError("86a-ops-docs.js", e); } }
