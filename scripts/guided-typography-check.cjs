'use strict';
// Note: G10 source check: parses the terminal CSS template out of 87-ops-ui.js (no DOM, no browser).
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '../public/endurance/js/87-ops-ui.js');
const src = fs.readFileSync(file, 'utf8');
const a = src.indexOf('const CSS = `'), b = src.indexOf('\n  `;', a);
if (a < 0 || b < 0) throw new Error('CSS template not found in 87-ops-ui.js');
const css = src.slice(a + 'const CSS = `'.length, b).replace(/\/\*[\s\S]*?\*\//g, '');
// Note: flatten @media blocks into plain rules in source order.
const rules = [];
for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) rules.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2], at: m.index });
const fails = [];
const need = (ok, msg) => { if (!ok) fails.push(msg); };
const vars = {};
for (const r of rules) for (const m of r.body.matchAll(/(--t-[a-z0-9]+|--cfs)\s*:\s*([\d.]+)px/g)) vars[m[1]] = +m[2];
need(vars['--t-body'] === 16 && vars['--t-meta'] === 13, 'body/meta variables must be 16/13 px, got ' + JSON.stringify(vars));
need(vars['--t-h1'] === 24 && vars['--t-h2'] === 20 && vars['--t-h3'] === 17, 'heading variables must be 24/20/17 px');
need(vars['--cfs'] >= 13, 'source font size --cfs must be >= 13 px');
const root = rules.find((r) => r.sel === '#ops-ws' && /font:/.test(r.body));
need(root && /var\(--t-body, 16px\)\/1\.5/.test(root.body), 'root font must be var(--t-body)/1.5');
const rule = (sel) => rules.find((r) => r.sel === sel);
need(/font-size: var\(--t-h2\)/.test((rule('#ops-ws h3') || {}).body || ''), 'h3 (view title) must use --t-h2 (20 px)');
need(/font-size: var\(--t-h3\)/.test((rule('#ops-ws h4') || {}).body || ''), 'h4 must use --t-h3 (17 px)');
// Note: exempt selectors are DOC surfaces (docs agent, G5-G7) only.
const exempt = (sel) => /\.man\b|\.doc-surface/.test(sel);
const px = (decl) => {
  const out = [];
  for (const m of decl.matchAll(/var\((--[a-z0-9-]+)(?:,\s*([\d.]+)px)?[^)]*\)|([\d.]+)px/g)) {
    if (m[1]) { const v = vars[m[1]] !== undefined ? vars[m[1]] : m[2] !== undefined ? +m[2] : null; if (v !== null && /--t-|--cfs/.test(m[1])) out.push(v); } else out.push(+m[3]);
  }
  return out;
};
let checked = 0;
for (const r of rules) {
  if (exempt(r.sel)) continue;
  for (const d of r.body.split(';')) {
    const m = /^\s*(font-size|font)\s*:\s*(.+)$/s.exec(d);
    if (!m) continue;
    // Note: for the font shorthand only the size/line-height pair before the family counts; line-height after "/" is skipped.
    let v = m[2];
    if (m[1] === 'font') { const sm = /(?:^|\s)((?:var\([^)]*\)|[\d.]+px))(?:\/[^\s]+)?\s+(?:var|[a-z'"-])/.exec(v); v = sm ? sm[1] : ''; }
    for (const s of px(v)) { checked++; need(s >= 13, `font size ${s}px < 13px in "${r.sel}"`); }
  }
}
need(checked > 30, 'too few font declarations parsed: ' + checked);
// Note: inline font-size overrides must precede the first .doc-surface rule so docs rules win ties.
const ov = rules.findIndex((r) => r.sel === '#ops-ws [style*="font-size"]');
const ds = rules.findIndex((r) => /\.doc-surface/.test(r.sel));
need(ov >= 0 && ds >= 0 && ov < ds, 'inline font-size override must exist and precede .doc-surface rules');
need(rules.some((r) => r.sel === '#ops-ws .pgsplit > .pglist' && /width: 240px/.test(r.body)), '240 px program list rule missing');
need(rules.some((r) => r.sel === '#ops-ws .pgsplit' && /flex-direction: column/.test(r.body)), 'program list must stack below 800 px');
// Note: operational text proportional: .mono and td.v use the proportional family; only pre/code/source editors are mono.
const mono = rules.find((r) => r.sel === '#ops-ws .mono, #ops-ws td.v');
need(mono && /var\(--font/.test(mono.body), '.mono/td.v must be proportional');
if (fails.length) { console.error('guided-typography-check FAILED\n - ' + fails.join('\n - ')); process.exit(1); }
console.log(`guided-typography-check OK: ${rules.length} rules, ${checked} font declarations >= 13 px outside DOC surfaces`);
