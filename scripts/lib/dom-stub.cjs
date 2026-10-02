'use strict';
// Note: minimal DOM for Node render smokes (no browser): enough for el()/OPS.grid and the terminal views; no layout, no styles.
const SELF_CLOSING = new Set(['input', 'br', 'hr', 'img']);
class Node_ { constructor() { this.parentNode = null; this.childNodes = []; } }
class Text extends Node_ { constructor(t) { super(); this.nodeType = 3; this.data = String(t); } get textContent() { return this.data; } set textContent(v) { this.data = String(v); } }
function parseSel(sel) {
  return sel.split(',').map((s) => s.trim()).filter(Boolean).map((part) => {
    // Note: supports descendant (space) and child (>) combinators of compound selectors: tag, #id, .class, [attr], [attr=val].
    const toks = part.replace(/\s*>\s*/g, ' > ').split(/\s+/);
    const chain = []; let comb = ' ';
    for (const t of toks) {
      if (t === '>') { comb = '>'; continue; }
      const c = { comb, tag: null, id: null, cls: [], attrs: [] };
      const re = /^([a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w:-]+)(?:([~|^$*]?=)"?([^\]"]*)"?)?\]|:not\(([^)]*)\)/g;
      let m; while ((m = re.exec(t))) {
        if (m[1]) c.tag = m[1].toLowerCase(); else if (m[2]) c.id = m[2]; else if (m[3]) c.cls.push(m[3]); else if (m[4]) c.attrs.push({ n: m[4], op: m[5] || null, v: m[6] }); else if (m[7]) c.attrs.push({ n: '', not: m[7] });
      }
      chain.push(c); comb = ' ';
    }
    return chain;
  });
}
// Attention: strict like a browser: appending a non-Node (array, plain object, null) throws TypeError (RC17-strict-2).
function assertNode(c) { if (!(c instanceof Node_)) throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'."); }
class Element extends Node_ {
  constructor(tag, doc) {
    super(); this.nodeType = 1; this.tagName = tag.toUpperCase(); this.ownerDocument = doc; this.attrs = new Map(); this.style = {}; this.listeners = {}; this.scrollTop = 0; this.scrollLeft = 0;
    const self = this;
    this.classList = { contains: (c) => self.className.split(/\s+/).includes(c), add(c) { if (!this.contains(c)) self.className = (self.className + ' ' + c).trim(); }, remove(c) { self.className = self.className.split(/\s+/).filter((x) => x && x !== c).join(' '); }, toggle(c, on) { const has = this.contains(c); const w = on === undefined ? !has : !!on; if (w) this.add(c); else this.remove(c); return w; } };
    this.dataset = new Proxy({}, { get: (_, k) => { const v = self.attrs.get('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())); return v; }, set: (_, k, v) => { self.attrs.set('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()), String(v)); return true; }, has: (_, k) => self.attrs.has('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())) });
  }
  get className() { return this.attrs.get('class') || ''; } set className(v) { this.attrs.set('class', String(v)); }
  get id() { return this.attrs.get('id') || ''; } set id(v) { this.attrs.set('id', String(v)); }
  get tabIndex() { const v = this.attrs.get('tabindex'); return v === undefined ? (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName) ? 0 : -1) : +v; }
  get value() { return this._value !== undefined ? this._value : this.attrs.get('value') || ''; } set value(v) { this._value = String(v); }
  get placeholder() { return this.attrs.get('placeholder') || ''; }
  get disabled() { return this.attrs.has('disabled'); }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument.documentElement_ || n === this.ownerDocument.body || n.tagName === 'HTML'; }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] || null; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = v === '' ? [] : [new Text(v)]; if (this.childNodes[0]) this.childNodes[0].parentNode = this; }
  get innerHTML() { return this._html !== undefined && !this.childNodes.length ? this._html : this.childNodes.map((c) => (c.nodeType === 3 ? c.data : c.outerHTML)).join(''); }
  set innerHTML(v) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; this._html = String(v); if (v) { const t = new Text(String(v).replace(/<[^>]*>/g, '')); t.parentNode = this; this.childNodes.push(t); } }
  get outerHTML() { return `<${this.tagName.toLowerCase()}${[...this.attrs].map(([k, v]) => ` ${k}="${v}"`).join('')}>${SELF_CLOSING.has(this.tagName.toLowerCase()) ? '' : this.innerHTML + '</' + this.tagName.toLowerCase() + '>'}`; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); } getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; } hasAttribute(k) { return this.attrs.has(k); } removeAttribute(k) { this.attrs.delete(k); }
  appendChild(c) { assertNode(c); if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.childNodes.push(c); return c; }
  insertBefore(c, ref) { assertNode(c); if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; const i = ref ? this.childNodes.indexOf(ref) : -1; if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c); return c; }
  removeChild(c) { const i = this.childNodes.indexOf(c); if (i >= 0) this.childNodes.splice(i, 1); c.parentNode = null; return c; }
  replaceChildren(...k) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; for (const x of k) this.appendChild(typeof x === 'string' ? new Text(x) : x); }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  addEventListener(n, f) { (this.listeners[n] = this.listeners[n] || []).push(f); }
  removeEventListener(n, f) { this.listeners[n] = (this.listeners[n] || []).filter((x) => x !== f); }
  dispatch(n, ev = {}) { for (const f of this.listeners[n] || []) f(Object.assign({ target: this, type: n, preventDefault() {}, stopPropagation() {} }, ev)); }
  click() { this.dispatch('click'); }
  focus() { this.ownerDocument.activeElement = this; } blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  scrollIntoView() {} getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }; } getClientRects() { return [1]; }
  setSelectionRange() {} contains(n) { while (n) { if (n === this) return true; n = n.parentNode; } return false; }
  matches(sel) { return parseSel(sel).some((chain) => matchChain(this, chain)); }
  closest(sel) { let n = this; while (n && n.nodeType === 1) { if (n.matches(sel)) return n; n = n.parentNode; } return null; }
  querySelectorAll(sel) { const out = []; const chains = parseSel(sel); const walk = (n) => { for (const c of n.childNodes) if (c.nodeType === 1) { if (chains.some((ch) => matchChain(c, ch, this))) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function matchCompound(e, c) {
  if (c.tag && e.tagName.toLowerCase() !== c.tag) return false;
  if (c.id && e.id !== c.id) return false;
  const cl = e.className.split(/\s+/);
  if (!c.cls.every((x) => cl.includes(x))) return false;
  for (const a of c.attrs) {
    if (a.not !== undefined) { if (e.matches(a.not)) return false; continue; }
    const v = e.attrs.get(a.n);
    if (v === undefined) return false;
    if (a.op === '=' && v !== a.v) return false;
    if (a.op === '^=' && !v.startsWith(a.v)) return false;
    if (a.op === '*=' && !v.includes(a.v)) return false;
  }
  return true;
}
function matchChain(e, chain, scope) {
  const last = chain[chain.length - 1];
  if (!matchCompound(e, last)) return false;
  let i = chain.length - 2, n = e, comb = last.comb;
  while (i >= 0) {
    if (comb === '>') { n = n.parentNode; if (!n || n.nodeType !== 1 || !matchCompound(n, chain[i])) return false; comb = chain[i].comb; i--; }
    else { n = n.parentNode; while (n && n.nodeType === 1 && !matchCompound(n, chain[i])) n = n.parentNode; if (!n || n.nodeType !== 1) return false; comb = chain[i].comb; i--; }
  }
  return true;
}
function createDocument() {
  const doc = { createElement: (t) => new Element(t, doc), createTextNode: (t) => new Text(t), getElementById: (id) => doc.documentElement_.querySelector('#' + id) };
  doc.documentElement_ = new Element('html', doc); doc.head = new Element('head', doc); doc.body = new Element('body', doc);
  doc.documentElement_.appendChild(doc.head); doc.documentElement_.appendChild(doc.body); doc.activeElement = doc.body;
  doc.querySelector = (s) => doc.documentElement_.querySelector(s); doc.querySelectorAll = (s) => doc.documentElement_.querySelectorAll(s);
  doc.addEventListener = () => {};
  return doc;
}
module.exports = { createDocument, Element, Text };
