'use strict';
/* ==== 87d-ops-docview.js ==== */
window.__halcyonFile = "87d-ops-docview.js";
{ try {
// Note: DOC surface renderers (G5-G7): pages from blocks, generated Technical reference, error entries and lists. 87-ops-ui.js passes its DOM helpers through make(ctx); no DOM is touched at load.
(() => {
  const OPS = H.ops;
  if (!OPS || !OPS.content || !OPS.content.docs) return;
  const D = OPS.content.docs;

  OPS.docview = {
    make(ctx) {
      const { el, refNodes, fmtVal } = ctx;
      const safe = ctx.safe || ((f, d) => { try { return f(); } catch (e) { return d; } });
      const one = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
      const txt = (s) => refNodes(String(s == null ? '' : s));
      const plain = (v) => (v && typeof v === 'object' && v.q && OPS.qtyFormat ? OPS.qtyFormat(v) : fmtVal(v));
      // Note: G20 grid pieces built with ctx.el (the docs check renders with a minimal fake DOM); class names match OPS.grid in 87c.
      // Note: same cell rule as OPS.grid: a blank cell has no child (its grid column collapses) and an identifier token gets the 'id' class.
      const cell = (c, v) => (v === null || v === undefined || v === false || (typeof v === 'string' && !v.trim()) ? el('div', { class: c }) : el('div', { class: c + (OPS.grid && OPS.grid.idClass ? OPS.grid.idClass(v) : '') }, OPS.grid && OPS.grid.idKids && OPS.grid.idClass(v) ? OPS.grid.idKids(v, el) : v));
      const row = (lead, body, trail, o) => el('div', { class: 'og-row' + (o && o.cls ? ' ' + o.cls : '') + (o && o.bold ? ' bold' : '') }, cell('lead', lead), cell('body', body), cell('trail', trail));
      const note = (text, o) => el('div', { class: 'og-row full muted' + (o && o.bold ? ' bold' : '') + (o && o.cls ? ' ' + o.cls : '') }, text);
      const page = (cls, attrs) => el('section', Object.assign({ class: 'og-pn doc-page' + (cls ? ' ' + cls : '') }, attrs || {}));

      // ---------------------------------------------------------- typed catalogue pieces
      function typeText(p) {
        let s = p.type || (p.dim ? p.dim : '');
        if (p.unit) s += ' [' + p.unit + ']';
        const vals = p.values || p.enum;
        if (vals && vals.length) s += ' {' + vals.join(' | ') + '}';
        return s || '—';
      }
      function rangeText(p) {
        const span = (a) => plain(a[0]) + ' … ' + plain(a[1]);
        const r = p.range || p.recommended || p.limits;
        if (!r) return '';
        if (Array.isArray(r)) return span(r);
        if (typeof r === 'object') {
          // Note: a catalogue range is {recommended, limits}; both stay visible.
          return [r.recommended ? 'recommended ' + (Array.isArray(r.recommended) ? span(r.recommended) : plain(r.recommended)) : '', r.limits ? 'limits ' + (Array.isArray(r.limits) ? span(r.limits) : plain(r.limits)) : '', r.min !== undefined ? 'min ' + plain(r.min) : '', r.max !== undefined ? 'max ' + plain(r.max) : '', r.note || ''].filter(Boolean).join(' · ');
        }
        return String(r);
      }
      function limitsText(p) {
        const out = [];
        if (p.required === false || p.optional) out.push('optional');
        if (p.default !== undefined) out.push('default ' + plain(p.default));
        const r = rangeText(p);
        if (r) out.push('range ' + r);
        return out.join(' · ') || '—';
      }
      const meaningOf = (m, fallback) => one(m.doc || m.title || m.semantics || m.reports) || fallback;
      function errorLinks(codes) {
        const list = D.errorList(codes);
        if (!list.length) return null;
        const p = el('div', { class: 'body meta' }, 'Errors: ');
        list.forEach((e, i) => {
          if (i) p.appendChild(document.createTextNode(' · '));
          p.appendChild(el('button', { class: 'ref', type: 'button', 'data-ref': e.code, onclick: () => ctx.followRef(e.code) }, e.code));
        });
        return p;
      }

      // ---------------------------------------------------------- blocks
      function table(b) {
        const cols = b.columns && b.columns.length ? b.columns : null;
        const t = el('table', { class: 'doc-table' + (cols ? '' : ' kv-table') });
        if (cols) t.appendChild(el('thead', null, el('tr', null, cols.map((c) => el('th', { scope: 'col' }, c)))));
        const tb = el('tbody');
        for (const row of b.rows || []) {
          const tr = el('tr');
          row.forEach((v, i) => tr.appendChild(el('td', { class: 'body' + (!cols && i === 0 ? ' key' : ''), 'data-label': cols ? cols[i] : null }, txt(v))));
          tb.appendChild(tr);
        }
        t.appendChild(tb);
        return t;
      }
      // Note: examples keep their exact source lines (copy button gives the byte-exact text); the line numbers are generated content and cannot be selected.
      function example(b) {
        const fig = el('figure', { class: 'doc-example', 'aria-label': 'Example source' });
        const copy = el('button', { class: 'b ex-copy', type: 'button', onclick: () => safe(() => navigator.clipboard.writeText(b.text), null) }, 'Copy example');
        fig.appendChild(el('div', { class: 'ex-head' }, el('span', { class: 'meta' }, b.caption || 'Example'), copy));
        const src = el('div', { class: 'ex-src', tabindex: '0', 'data-source': b.text });
        b.text.split('\n').forEach((line, i) => src.appendChild(el('div', { class: 'ln', 'data-n': String(i + 1) }, line)));
        fig.appendChild(src);
        return fig;
      }
      // Note: a figure is labelled boxes in groups plus a From / Via / To table; both wrap and stay proportional.
      function figure(b) {
        const fig = el('figure', { class: 'doc-figure' });
        if (b.title) fig.appendChild(el('figcaption', { class: 'fig-title' }, b.title));
        if (b.lines) {
          // Note: an unconverted text drawing is shown as wrapped lines and flagged by the docs check.
          // Note: connectivity of a box drawing is lost here; its labels stay readable until the drawing is converted to groups and links.
          const labels = [];
          for (const l of b.lines) for (const part of l.replace(/[─-╿▲►▼◄═║╔╗╚╝╠╣·]/g, '  ').split(/\s{2,}/)) { const t = one(part); if (t.length > 1 && !labels.includes(t)) labels.push(t); }
          fig.appendChild(el('div', { class: 'meta' }, 'Labels in this drawing'));
          fig.appendChild(list({ items: labels }, 'ul'));
          return fig;
        }
        // Note: groups read top to bottom as rows: lead = group label (first node only), body = node label and note, trail = node id.
        const groups = el('div', { class: 'fig-rows' });
        for (const g of b.groups || []) (g.nodes && g.nodes.length ? g.nodes : [{}]).forEach((n, i) => groups.appendChild(row(i ? '' : g.label, n.label || n.id ? [el('strong', null, n.label || n.id), n.note ? ' · ' : null, n.note ? txt(n.note) : null] : '', n.id && n.label ? n.id : '', { cls: 'fig-node' })));
        fig.appendChild(groups);
        if (b.links && b.links.length) fig.appendChild(table({ columns: ['From', 'Via', 'To'], rows: b.links.map((l) => [l.from, l.via, l.to]) }));
        if (b.note) fig.appendChild(el('div', { class: 'body meta' }, txt(b.note)));
        return fig;
      }
      function list(b, tag) { const l = el(tag, { class: tag === 'ol' ? 'doc-steps' : 'doc-list' }); for (const i of b.items || []) l.appendChild(el('li', null, txt(i))); return l; }

      // ---------------------------------------------------------- generated Technical reference (members, rendered once from the catalogue)
      function memberTable(members, label) {
        return table({ columns: [label, 'Type / unit', 'Meaning', 'Default / limits'], rows: members.map((m) => [m.name, typeText(m), meaningOf(m, '—'), limitsText(m) + (m.protection ? ' · protection ' + m.protection : '')]) });
      }
      function methodBlock(m) {
        const mx = el('div', { class: 'doc-method' });
        mx.appendChild(el('h4', { class: 'method-name' }, m.name, m.cap ? ' · capability ' + m.cap : null));
        if (m.doc || m.title) mx.appendChild(el('div', { class: 'body' }, txt(one(m.doc || m.title))));
        const params = Object.entries(m.params || {});
        if (params.length) mx.appendChild(table({ columns: ['Parameter', 'Type / unit', 'Meaning', 'Default / limits'], rows: params.map(([n, p]) => [n, typeText(p), one(p.doc) || '—', limitsText(p)]) }));
        const done = one(m.completion) || Object.entries(m.flags || {}).map(([k, v]) => k + ': ' + one(v)).join('; ');
        if (m.result || done) mx.appendChild(el('div', { class: 'body' }, el('strong', null, 'Returns '), txt((m.result || 'operation handle') + (done ? ' · ' + done : ''))));
        if (m.errors && m.errors.length) mx.appendChild(errorLinks(m.errors));
        if (m.refs && m.refs.length) mx.appendChild(el('div', { class: 'body meta' }, txt(m.refs.join(' · '))));
        return mx;
      }
      function reference(code, focus, bare) {
        const c = OPS.catalog.get(code);
        const anchor = 'reference.' + code;
        if (!c) return el('div', { class: 'sec doc-ref', 'data-sec': anchor }, el('h3', null, code), note('Reference unavailable.'));
        const box = el('div', { class: 'sec doc-ref', 'data-sec': anchor });
        if (focus === anchor) { box.id = 'ops-focus-sec'; box.classList.add('focus'); }
        if (!bare) box.appendChild(el('h3', null, `${c.code} v${c.version} · ${c.title || ''}`));
        const versions = OPS.catalog.versions(c.code);
        if (versions.length > 1) box.appendChild(el('div', { class: 'meta' }, 'Versions aboard: ' + versions.map((v) => 'v' + v).join(', ')));
        if (c.doc) box.appendChild(el('div', { class: 'body' }, txt(one(c.doc))));
        const all = Object.values(c.members || {});
        const ops = all.filter((m) => m.kind === 'op');
        if (ops.length) box.appendChild(el('h4', null, 'Methods'));
        for (const m of ops) box.appendChild(methodBlock(m));
        for (const [kind, label] of [['obs', 'Observations'], ['setting', 'Settings'], ['event', 'Events']]) {
          const ms = all.filter((m) => m.kind === kind);
          if (!ms.length) continue;
          box.appendChild(el('h4', null, label));
          if (kind === 'event') box.appendChild(table({ columns: ['Event', 'Parameters', 'Meaning', 'Limits'], rows: ms.map((m) => [m.name, Object.entries(m.params || {}).map(([n, p]) => n + ' : ' + typeText(p)).join('; ') || '—', meaningOf(m, '—'), limitsText(m)]) }));
          else box.appendChild(memberTable(ms, kind === 'obs' ? 'Observation' : 'Setting'));
        }
        const rest = all.filter((m) => !['op', 'obs', 'setting', 'event'].includes(m.kind));
        if (rest.length) { box.appendChild(el('h4', null, 'Other members')); box.appendChild(memberTable(rest, 'Member')); }
        return box;
      }

      // ---------------------------------------------------------- errors
      // Note: one deduplicated list with linked codes; the full definition lives once in the Error catalogue.
      function errorList(codes) {
        const items = D.errorList(codes);
        const ul = el('ul', { class: 'doc-errors' });
        for (const e of items) ul.appendChild(el('li', null, el('button', { class: 'ref', type: 'button', 'data-ref': e.code, onclick: () => ctx.followRef(e.code) }, e.code), ' · ', e.title || 'Definition unavailable'));
        return items.length ? ul : null;
      }
      function renderErrorCodes(codes) {
        const ul = errorList(codes);
        if (!ul) return null;
        return el('div', { class: 'sec related-errors' }, el('h2', null, 'Related errors'), ul);
      }
      // Note: checks come from the registered data, or from concrete check rows and sentences in the referenced operating page.
      const ACTION = /\b(check|inspect|verify|confirm|read|measure|test|compare|look for|press|open|close)\b/i;
      function checksFor(g) {
        const direct = g && g.checks;
        if (Array.isArray(direct) && direct.length) return direct.map(one).filter(Boolean);
        if (typeof direct === 'string' && direct.trim()) return [one(direct)];
        const out = [], seen = new Set();
        const add = (ref, text) => { const t = ref + ' · ' + text; if (!seen.has(t) && out.length < 5) { seen.add(t); out.push(t); } };
        for (const ref of (g && g.refs) || []) {
          const rr = D.resolve(ref);
          const d = rr && OPS.docs.get(rr.manual, rr.rev);
          if (!d) continue;
          const own = (d.sections || []).find((x) => String(x.n) === String(rr.section));
          const base = String(rr.section == null ? '' : rr.section).split('.')[0];
          const secs = [own, ...(d.sections || []).filter((x) => x !== own && String(x.n).startsWith(base + '.') && /read|check|inspect|verify|fail|error|troubleshoot/i.test(String(x.h || '')))].filter(Boolean);
          const label = d.id + (rr.section ? ' §' + rr.section : '');
          for (const sec of secs) {
            for (const b of D.blocks(sec)) {
              if (b.t === 'table' && b.columns && b.columns.length >= 2 && /check/i.test(b.columns.join(' '))) {
                const ci = b.columns.findIndex((c) => /check/i.test(c));
                for (const row of b.rows) if (row.some((cell) => String(cell).includes(g.code))) add(label, one(row[ci]));
              } else if (b.t === 'steps' || b.t === 'list') for (const it of b.items) { if (ACTION.test(it)) add(label, one(it)); }
              else if (b.t === 'p') for (const sentence of b.text.split(/(?<=[.!?])\s+/)) { if (ACTION.test(sentence)) add(label, one(sentence)); }
            }
          }
        }
        return out;
      }
      // Note: entry heading is "[code] · [registered title]"; an unregistered code shows only "Definition unavailable".
      function renderDiagDef(value, headingTag) {
        const code = typeof value === 'string' ? value : value && value.code;
        if (!code) return el('section', { class: 'og-pn error-entry' }, el('h2', null, 'Definition unavailable'), note('No error code was given.'));
        const g = typeof value === 'string' ? OPS.diag.get(code) : value;
        const box = el('section', { class: 'og-pn error-entry', 'data-code': code });
        if (!g) {
          box.appendChild(el(headingTag || 'h1', null, `${code} · Definition unavailable`));
          box.appendChild(note('Definition unavailable.'));
          return box;
        }
        box.appendChild(el(headingTag || 'h1', null, `${code} · ${g.title && g.title !== code ? g.title : 'Definition unavailable'}`));
        const meta = [g.reporter ? 'Reported by ' + g.reporter : null, g.owner ? 'owner ' + g.owner : null].filter(Boolean).join(' · ');
        if (meta) box.appendChild(note(meta));
        const checks = checksFor(g);
        const causes = Array.isArray(g.causes) ? g.causes.map(one).filter(Boolean) : [];
        // Note: each field is one grid row: muted label as lead, content as body.
        const field = (label, content) => el('div', { class: 'og-row error-field' }, cell('lead', el('h4', null, label)), cell('body', content), cell('trail', ''));
        box.appendChild(field('Meaning', el('div', { class: 'body' }, txt(one(g.semantics) || 'Meaning is not registered.'))));
        box.appendChild(field('Possible causes', causes.length ? list({ items: causes }, 'ul') : el('div', { class: 'body' }, 'No possible causes are registered.')));
        box.appendChild(field('Checks', checks.length ? list({ items: checks }, 'ul') : el('div', { class: 'body' }, 'No specific checks are registered.')));
        const refs = Array.isArray(g.refs) ? g.refs : [];
        box.appendChild(field('References', refs.length ? list({ items: refs }, 'ul') : el('div', { class: 'body' }, 'No references are registered.')));
        return box;
      }

      // ---------------------------------------------------------- pages
      function renderBlock(b, s, focus, st) {
        switch (b.t) {
          case 'p': return el('div', { class: 'body' }, txt(b.text));
          case 'list': return list(b, 'ul');
          case 'steps': return list(b, 'ol');
          case 'table': return table(b);
          case 'example': return example(b);
          case 'figure': return figure(b);
          case 'h': { const h = el('h3', { 'data-sec': s.n + '.' + b.n }, b.text); if (focus === s.n + '.' + b.n) { h.id = 'ops-focus-sec'; h.classList.add('focus'); } return h; }
          case 'reference': { const w = el('div', { class: 'doc-refs' }); for (const c of b.codes) w.appendChild(reference(c, focus)); return w; }
          case 'errors': {
            if (st.errorsPrinted) return null;
            st.errorsPrinted = true;
            return errorList(st.allErrors);
          }
          default: return null;
        }
      }
      function renderSection(s, focus, st) {
        const hd = String(s.h || '');
        const sec = el('div', { class: 'sec', 'data-sec': s.n || '' });
        if (hd) sec.appendChild(el('h2', null, hd));
        for (const b of D.blocks(s)) { const node = renderBlock(b, s, focus, st); if (node) sec.appendChild(node); }
        if (focus && String(s.n) === String(focus)) { sec.id = 'ops-focus-sec'; sec.classList.add('focus'); }
        return sec;
      }
      function renderManual(d, focus, via) {
        const box = page();
        box.appendChild(el('h1', null, d.title || d.id));
        box.appendChild(note(`${d.ref || d.id} · revision ${d.rev}${d.kind ? ' · ' + d.kind : ''}${via ? ' · includes ' + via : ''}`));
        if (!OPS.docs.readable(d)) { box.appendChild(note(`Manual store ${d.store} not responding · contents unreadable`, { bold: true })); return box; }
        const cv = d.covers || {};
        const cl = [cv.equipment && cv.equipment.length ? 'Equipment ' + cv.equipment.join(', ') : null].filter(Boolean);
        if (cl.length) box.appendChild(note(cl.join(' · ')));
        const st = { errorsPrinted: false, allErrors: D.pageErrors(d) };
        const hasList = (d.sections || []).some((s) => (s.errors && s.errors.length));
        const visible = (d.sections || []).filter((s) => !s.collapsed), more = (d.sections || []).filter((s) => s.collapsed);
        for (const s of visible) box.appendChild(renderSection(s, focus, st));
        if (more.length) {
          const open = more.some((s) => focus && String(s.n).split('.')[0] === String(focus).split('.')[0]);
          const det = el('details', { class: 'doc-more', open: open ? '' : null }, el('summary', null, 'Supporting background'));
          for (const s of more) det.appendChild(renderSection(s, focus, st));
          box.appendChild(det);
        }
        if (!hasList && st.allErrors.length) { const r = renderErrorCodes(st.allErrors); if (r) box.appendChild(r); }
        if (d.sections && !d.sections.some((s) => s.reference)) {
          // Note: interface manuals written before the consolidation still own their catalogue entries; each member prints once, after the page text.
          for (const c of OPS.catalog.list()) if (c.manual === d.id) box.appendChild(reference(c.code, focus));
        }
        return box;
      }
      function renderEquip(e) {
        const box = page();
        box.appendChild(el('h1', null, e.id));
        const rows = [['Designation', e.label || '—'], ['Kind', e.kind || '—'], ['Subsystem', e.subsystem || '—'], ['Location', [e.location && e.location.area, e.location && e.location.room].filter(Boolean).join(' · ') || '—'], ['Host controller', e.host || '—'], ['Groups', (e.groups || []).join(', ') || '—']];
        for (const i of e.interfaces || []) {
          const c = OPS.catalog.get(i.code, i.version);
          const home = D.interfaceHome(i.code);
          rows.push(['Installed interface', `${i.code} v${i.version}${c ? ' · ' + c.title : ''}`]);
          rows.push(['Documentation', home ? home.manual + (home.section ? ' §' + home.section : '') : (c && c.manual) || e.manual || '—']);
        }
        if (e.manual) rows.push(['Equipment manual', e.manual]);
        if (e.record) rows.push(['Installation record', typeof e.record === 'string' ? e.record : safe(() => JSON.stringify(e.record), '')]);
        for (const [k, v] of rows) box.appendChild(row(k, String(v), ''));
        box.appendChild(note('Installation register entry. Present condition and reachability are not established by this record.'));
        return box;
      }
      // Note: an interface page is the generated reference of one catalogue entry; its documented home (canonical page and anchor) is shown, never a second copy of the prose.
      function renderIface(c) {
        const box = page();
        box.appendChild(el('h1', null, `${c.code} v${c.version} · ${c.title || ''}`));
        const home = D.interfaceHome(c.code);
        const bits = ['Interface reference', home ? 'documented under ' + home.manual + (home.section ? ' §' + home.section : '') : null, 'versions aboard: ' + OPS.catalog.versions(c.code).map((v) => 'v' + v).join(', ')].filter(Boolean);
        box.appendChild(note(txt(bits.join(' · '))));
        box.appendChild(reference(c.code, null, true));
        const codes = Object.values(c.members || {}).flatMap((m) => m.errors || []).concat(c.errors || []);
        const rel = renderErrorCodes(codes);
        if (rel) box.appendChild(rel);
        return box;
      }
      function renderMember(c, m) {
        const box = page();
        box.appendChild(el('h1', null, `${c.code} v${c.version} · ${m.name}`));
        box.appendChild(note(`${m.kind}${m.cap ? ' · capability ' + m.cap : ''}${c.manual ? ' · ' + c.manual : ''}`));
        if (m.kind === 'op') box.appendChild(methodBlock(m));
        else {
          if (m.doc || m.title) box.appendChild(el('div', { class: 'body' }, txt(one(m.doc || m.title))));
          box.appendChild(memberTable([m], m.kind === 'obs' ? 'Observation' : m.kind === 'setting' ? 'Setting' : 'Member'));
          if (m.refs && m.refs.length) box.appendChild(el('div', { class: 'body meta' }, txt(m.refs.join(' · '))));
        }
        return box;
      }
      // Note: records and drawings opened from DOC: identity and provenance as a table, the content as paragraphs.
      function renderRecord(r) {
        const pv = r.provenance || {};
        const box = page();
        box.appendChild(el('h1', null, r.title && r.title !== r.id ? r.title : r.id));
        box.appendChild(note([r.id, r.type, r.category].filter(Boolean).join(' · ')));
        for (const [k, v] of [['Source', pv.source || '—'], ['Recorded', ctx.fmtT ? ctx.fmtT(pv.t) : String(pv.t == null ? '—' : pv.t)], ['Note', pv.note || '—']]) box.appendChild(row(k, v, ''));
        const text = String(ctx.recText ? ctx.recText(r) : '');
        for (const b of D.blocks({ body: text })) { const node = renderBlock(b, { n: 'record' }, null, { errorsPrinted: true, allErrors: [] }); if (node) box.appendChild(node); }
        return box;
      }
      return { renderIface, renderMember, renderRecord, renderManual, renderEquip, renderDiagDef, renderErrorCodes, renderReference: (code, focus) => reference(code, focus), renderBlock, checksFor, table, example, figure, row, note, page };
    },
  };
})();
} catch (e) { __halcyonFileError("87d-ops-docview.js", e); } }
