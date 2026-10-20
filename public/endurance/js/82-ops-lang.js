'use strict';
/* ==== 82-ops-lang.js ==== */
window.__halcyonFile = "82-ops-lang.js";
{ try {
// Note: Ops station language and controller runtime (spec §5–§7, OPS-CONTRACT §8): parser, serialiser, validator, interpreter, revisions, rules, runs/traces, one-shot prompt, program store.
(() => {
  const O = H.ops;
  if (!O) { H.error('82-ops-lang: H.ops core missing'); return; }
  const L = (O.lang = O.lang || {});
  const P = (O.prog = O.prog || {});
  const RU = (O.runs = O.runs || {});

  // Note: interpreter limits (documented in OPS-LANG §9); they protect the console software, not the ship.
  const LIM = { text: 20000, steps: 200, depth: 6, each: 64, runDepth: 4, settings: 40, state: 16, perRunTick: 32, perTick: 256, queue: 8, runTotal: 20000, trace: 240, runsKept: 60, linkAck: 30, logKept: 60, ruleEval: 1 };
  L.limits = LIM;
  // Note: §12 feature flags for owners that keep a transitional fallback until these forms exist.
  L.forms = ['PROCEDURE', 'RULE', 'CONTROLLER', 'BINDING', 'ON', 'REPORT', 'MIGRATION'];
  P.controllerSupport = true;
  const QUALS = ['good', 'suspect', 'stale', 'bad', 'none'];
  const BASIC = new Set(['BOOL', 'INT', 'NUM', 'TEXT', 'ENUM']);
  const REFBASES = new Set(['SLOT', 'STOCK', 'OP', 'GROUP', 'EQUIP', 'STOP']);
  const KW = new Set(['PROCEDURE', 'RULE', 'SETTINGS', 'STATE', 'TRIGGER', 'STEPS', 'END', 'INSPECT', 'READ', 'SET', 'WAIT', 'RUN', 'IF', 'ELSE', 'ENDIF', 'EACH', 'IN', 'ENDEACH', 'LOG', 'LET', 'INTO', 'VALUE', 'RESULT', 'TIMEOUT', 'UNTIL', 'AND', 'OR', 'NOT', 'WHEN', 'FOR', 'REARM', 'AFTER', 'EVERY', 'AT', 'BINDING', 'CONTROLLER', 'ON', 'RATE', 'EDGE', 'LEVEL', 'REPEAT', 'MIGRATION', 'INITIALISE', 'REPORT']);
  // Note: §12 repeat policies for inputs that arrive while the receiving program is active.
  const POLICIES = ['IGNORE', 'BUSY', 'QUEUE', 'CANCEL'];
  // Note: the fixed expression function set (no general-purpose functions).
  const FUNCS = { clamp: 3, min: 2, max: 2, abs: 1 };
  const pad3 = (n) => (n === null || n === undefined ? '---' : String(n).padStart(3, '0'));
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const uniq = (a) => [...new Set(a.filter(Boolean))];

  // ------------------------------------------------------------ diagnostic catalogue (V-* validation, R-* runtime)
  const DEFS = [
    ['V-SYN-0001', 'unrecognised source line', 'The line is not a declaration, instruction, operand or block marker of the Ops language.', 'OPS-LANG §1'],
    ['V-SYN-0002', 'block structure incomplete', 'A PROCEDURE, RULE, IF or EACH block is missing its explicit ending, or an ending has no open block.', 'OPS-LANG §1'],
    ['V-SYN-0003', 'step number invalid', 'Instructions carry editor-supplied step numbers that increase through the revision without repeats.', 'OPS-LANG §1'],
    ['V-SYN-0004', 'operand not accepted', 'A continuation operand or clause does not belong to the instruction it follows.', 'OPS-LANG §1'],
    ['V-SYN-0005', 'procedure header invalid', 'The source must begin with PROCEDURE name or RULE name matching the saved program.', 'OPS-LANG §1'],
    ['V-SYN-0006', 'instruction not available here', 'The instruction is not accepted in this context (for example block instructions at a command prompt).', 'OPS-LANG §6'],
    ['V-QTY-0010', 'quantity representation invalid', 'A quantity has no unit, an unknown unit or a malformed number.', 'OPS-LANG §5'],
    ['V-DECL-0020', 'duplicate or conflicting name', 'A setting, state value or local name is declared twice, or a step assigns a name it may not assign.', 'OPS-LANG §2'],
    ['V-DECL-0021', 'unknown type', 'The declared type is not an interface code, reference type, quantity dimension or basic type known aboard.', 'OPS-LANG §2'],
    ['V-DECL-0022', 'declaration value does not match its type', 'The literal value of a declaration cannot represent its declared type.', 'OPS-LANG §2'],
    ['V-NAME-0030', 'undeclared name', 'The name is not a setting, state value or earlier local of this procedure.', 'OPS-LANG §2'],
    ['V-NAME-0031', 'name has no such member', 'A member was used on a value that does not carry it.', 'OPS-LANG §3'],
    ['V-REF-0101', 'reference not registered', 'No equipment, record, stock item, slot, stop or group with this ID is registered aboard.', 'OPS-LANG §3'],
    ['V-REF-0102', 'incompatible reference type', 'The referenced entity does not explicitly declare the required type.', 'OPS-LANG §3'],
    ['V-IF-0110', 'undeclared member', 'The member is not declared by the interface version installed on the equipment.', 'OPS-LANG §4'],
    ['V-IF-0111', 'member kind mismatch', 'The member is declared, but as a different kind (observation, setting or operation) than the instruction requires.', 'OPS-LANG §4'],
    ['V-ARG-0120', 'unknown argument', 'The operation signature does not declare a parameter with this name.', 'OPS-LANG §4'],
    ['V-ARG-0121', 'duplicate argument', 'The same parameter is supplied more than once.', 'OPS-LANG §4'],
    ['V-ARG-0122', 'required argument missing', 'A parameter the operation signature declares as required is not supplied.', 'OPS-LANG §4'],
    ['V-TYPE-0130', 'incompatible type', 'The supplied value is not of the type declared for the parameter, setting or comparison.', 'OPS-LANG §4'],
    ['V-DIM-0140', 'wrong quantity dimension', 'The quantity has a different physical dimension than required.', 'OPS-LANG §5'],
    ['V-ENUM-0150', 'invalid enumeration value', 'The value is not one of the enumeration values declared for the member.', 'OPS-LANG §4'],
    ['V-CAP-0160', 'terminal capability absent', 'This console has no authority to issue the member or to edit the program.', 'OPS-LANG §6'],
    ['V-LIM-0170', 'interpreter limit exceeded', 'The source exceeds a documented interpreter limit (size, steps, nesting, group size or call depth).', 'OPS-LANG §9'],
    ['V-RUN-0180', 'procedure not available', 'RUN names no installed procedure with an active revision.', 'OPS-LANG §7'],
    ['V-RULE-0190', 'trigger invalid', 'A RULE needs exactly one WHEN, EVERY or AT trigger with valid operands; procedures have none.', 'OPS-LANG §8'],
    ['V-STATE-0195', 'program state incompatible', 'Stored program state cannot be carried into the new declaration; the revision must declare INITIALISE name under MIGRATION.', 'OPS-LANG §10'],
    ['V-STATE-0196', 'continuation cannot be mapped', 'A running controller cannot continue in the new revision without repeating or replacing work it already issued, or its current block was removed; the revision must declare END RUNS under MIGRATION (that run ends, equipment untouched).', 'OPS-LANG §10'],
    ['R-WAIT-0001', 'wait timeout', 'The awaited report was not received before TIMEOUT elapsed. Nothing was sent to the equipment; the operation keeps its own status.', 'OPS-LANG §7'],
    ['R-WAIT-0003', 'operation ended without the awaited report', 'The operation finished, but never reported the flag the WAIT watches.', 'OPS-LANG §7'],
    ['R-WAIT-0004', 'operation handle unknown', 'The handle names no operation in the operation register.', 'OPS-LANG §7'],
    ['R-OP-0004', 'operation reported failure', 'The device reported a failure for the awaited operation without a catalogued condition code.', 'OPS-LANG §7'],
    ['R-SMP-0101', 'reading not current', 'A required observation is stale; its last value is history, not a current reading.', 'OPS-LANG §7'],
    ['R-SMP-0102', 'reading unavailable', 'A required observation returned no valid sample (no response, no sensor or bad quality).', 'OPS-LANG §7'],
    ['R-DIM-0010', 'quantity dimension mismatch', 'A value arrived with a dimension that differs from the one the expression requires.', 'OPS-LANG §5'],
    ['R-TYPE-0001', 'value type mismatch', 'A value at run time is not of the kind the instruction requires.', 'OPS-LANG §4'],
    ['R-TYPE-0002', 'bound equipment does not conform', 'The equipment bound to a setting does not declare the setting\'s interface (for example after a replacement); nothing was sent.', 'OPS-LANG §3'],
    ['R-NAME-0001', 'name not bound', 'A local name had no value when the instruction ran (for example it is set only in a branch that did not run).', 'OPS-LANG §2'],
    ['R-HOST-0001', 'host controller not operating', 'The controller that executes the program is not operating; execution stopped. Issued operations and physical effects persist.', 'OPS-LANG §7'],
    ['R-HOST-0002', 'host controller unreachable', 'This console has no path to the controller that hosts the program; the run was not started.', 'OPS-LANG §7'],
    ['R-RUN-0001', 'called procedure did not complete', 'A procedure started by RUN failed or stopped; its own run record holds the cause.', 'OPS-LANG §7'],
    ['R-RUN-0002', 'procedure already running', 'The procedure has an execution in progress; a second one was not started.', 'OPS-LANG §7'],
    ['R-RUN-0003', 'execution stopped by operator', 'The execution was stopped from a console. Issued operations and physical effects persist.', 'OPS-LANG §7'],
    ['R-RUN-0004', 'rules are triggered, not started', 'A RULE runs when its trigger holds on its host controller.', 'OPS-LANG §8'],
    ['R-VAL-0001', 'no valid active revision', 'The program has no applied revision that the interpreter accepts.', 'OPS-LANG §10'],
    ['R-LIM-0001', 'interpreter limit reached', 'The execution exceeded an interpreter limit and stopped issuing instructions. This protects the console software only; it is not a ship safeguard.', 'OPS-LANG §9'],
    ['V-FN-0145', 'function not available', 'Expressions accept only clamp(x, low, high), min(a, b), max(a, b) and abs(x), with arguments of one kind and dimension.', 'OPS-LANG §5'],
    ['V-EVT-0200', 'event not declared', 'The source does not declare this event: controls emit the events of their interface, operations report DONE and FAILED, equipment reports STARTUP.', 'OPS-LANG §13'],
    ['V-BIND-0201', 'binding incomplete', 'A BINDING declares exactly one ON source EVENT line and one RUN entry point; REPEAT takes IGNORE, BUSY, QUEUE or CANCEL.', 'OPS-LANG §11'],
    ['V-ARG-0125', 'entry point has no such setting', 'Operands of a binding or RUN override SETTINGS of the receiving procedure; the receiver declares no setting of this name.', 'OPS-LANG §11'],
    ['V-CTL-0210', 'instruction not available in a controller', 'A CONTROLLER executes all its steps once per period; WAIT, RUN and INSPECT belong to procedures.', 'OPS-LANG §12'],
    ['V-CTL-0211', 'controller rate invalid', 'A CONTROLLER needs RATE with a frequency or period no faster than the 4 Hz interpreter update.', 'OPS-LANG §12'],
    ['V-MIG-0197', 'migration instruction invalid', 'MIGRATION takes INITIALISE state_name (a declared STATE value) and END RUNS.', 'OPS-LANG §10'],
    ['R-RUN-0005', 'execution cancelled by its control', 'A repeated input on a binding with REPEAT CANCEL ended the active execution. Issued operations and physical effects persist.', 'OPS-LANG §14'],
    ['R-RUN-0006', 'input not accepted while busy', 'The receiving procedure was active; the binding reports busy (REPEAT BUSY) or its queue was full. Nothing was started.', 'OPS-LANG §14'],
    ['R-INT-0001', 'interpreter fault', 'The interpreter stopped this execution after an internal fault; the physical simulation and other controllers continue.', 'OPS-LANG §9'],
  ];
  for (const [code, title, semantics, ref] of DEFS) O.diag.define({ code, owner: 'lang', title, reporter: code[0] === 'V' ? 'Ops validator' : 'Ops interpreter', semantics, refs: [ref], manual: 'OPS-LANG' });
  L.codes = () => DEFS.map((d) => d[0]);

  // ------------------------------------------------------------ tokenizer
  const UNIT_LIST = [];
  for (const d of Object.keys(O.DIMS)) for (const u of Object.keys(O.DIMS[d].units)) if (!UNIT_LIST.includes(u)) UNIT_LIST.push(u);
  UNIT_LIST.sort((a, b) => b.length - a.length);
  const wordCh = (c) => !!c && /[A-Za-z0-9_]/.test(c);
  function matchUnit(s, k) {
    for (const u of UNIT_LIST) if (s.startsWith(u, k) && !(wordCh(u[u.length - 1]) && wordCh(s[k + u.length]))) return u;
    return null;
  }
  function stripComment(s) {
    let q = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '"') q = !q;
      else if (!q && ((c === '-' && s[i + 1] === '-') || c === '#')) return s.slice(0, i);
    }
    return s;
  }
  // Note: tokens: num, qty (number + known unit), str, time (hh:mm), id (dotted path or word), op, err; col is 0-based in the line.
  function tokenize(s, off = 0) {
    const out = [];
    let i = 0;
    const n = s.length;
    while (i < n) {
      const c = s[i];
      if (c === ' ' || c === '\t') { i++; continue; }
      if ((c === '-' && s[i + 1] === '-') || c === '#') break;
      const col = i + off;
      if (c === '"') {
        const j = s.indexOf('"', i + 1);
        if (j < 0) { out.push({ t: 'err', v: 'unterminated text', col, len: n - i }); break; }
        out.push({ t: 'str', v: s.slice(i + 1, j), col, len: j - i + 1 });
        i = j + 1; continue;
      }
      const rest = s.slice(i);
      let m = /^(\d{1,2}):(\d{2})(?!\d)/.exec(rest);
      if (m) { out.push({ t: 'time', h: +m[1], mi: +m[2], raw: m[0], col, len: m[0].length }); i += m[0].length; continue; }
      const prev = out[out.length - 1];
      let neg = false;
      if (c === '-' && /\d/.test(s[i + 1] || '') && (!prev || (prev.t === 'op' && prev.v !== ')') || (prev.t === 'id' && KW.has(prev.v)))) neg = true;
      if (/\d/.test(c) || neg) {
        const j0 = neg ? i + 1 : i;
        m = /^\d+(?:\.\d+)?(?:[eE]-?\d+)?/.exec(s.slice(j0));
        const numRaw = (neg ? '-' : '') + m[0];
        const j = j0 + m[0].length;
        let k = j;
        while (s[k] === ' ') k++;
        const u = matchUnit(s, k);
        if (u) { out.push({ t: 'qty', num: parseFloat(numRaw), numRaw, unit: u, dim: O.unitDim(u), col, len: k + u.length - i }); i = k + u.length; continue; }
        out.push({ t: 'num', v: parseFloat(numRaw), raw: numRaw, col, len: j - i });
        i = j; continue;
      }
      m = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*/.exec(rest);
      if (m) { out.push({ t: 'id', v: m[0], col, len: m[0].length }); i += m[0].length; continue; }
      const two = s.substr(i, 2);
      if (['<=', '>=', '<>', '!=', '=='].includes(two)) { out.push({ t: 'op', v: two === '!=' ? '<>' : two === '==' ? '=' : two, col, len: 2 }); i += 2; continue; }
      if ('=<>(),+-*/:'.includes(c)) { out.push({ t: 'op', v: c, col, len: 1 }); i++; continue; }
      out.push({ t: 'err', v: 'unexpected character ' + c, col, len: 1 });
      i++;
    }
    return out;
  }

  // ------------------------------------------------------------ expressions
  const PErr = (msg, tok, code) => ({ perr: true, msg, col: tok ? tok.col : null, code: code || 'V-SYN-0001' });
  const peek = (p) => p.toks[p.i];
  const isKw = (tk, w) => !!tk && tk.t === 'id' && tk.v === w;
  const isOp = (tk, v) => !!tk && tk.t === 'op' && tk.v === v;
  const CMP = new Set(['=', '<>', '<', '>', '<=', '>=']);
  function pOr(p) { let a = pAnd(p); while (isKw(peek(p), 'OR')) { p.i++; a = { t: 'bin', op: 'OR', a, b: pAnd(p) }; } return a; }
  function pAnd(p) { let a = pNot(p); while (isKw(peek(p), 'AND')) { p.i++; a = { t: 'bin', op: 'AND', a, b: pNot(p) }; } return a; }
  function pNot(p) { if (isKw(peek(p), 'NOT')) { p.i++; return { t: 'not', a: pNot(p) }; } return pCmp(p); }
  function pCmp(p) { const a = pAdd(p); const tk = peek(p); if (tk && tk.t === 'op' && CMP.has(tk.v)) { p.i++; return { t: 'bin', op: tk.v, a, b: pAdd(p) }; } return a; }
  function pAdd(p) { let a = pMul(p); for (;;) { const tk = peek(p); if (isOp(tk, '+') || isOp(tk, '-')) { p.i++; a = { t: 'bin', op: tk.v, a, b: pMul(p) }; } else return a; } }
  function pMul(p) { let a = pUnary(p); for (;;) { const tk = peek(p); if (isOp(tk, '*') || isOp(tk, '/')) { p.i++; a = { t: 'bin', op: tk.v, a, b: pUnary(p) }; } else return a; } }
  function pUnary(p) { if (isOp(peek(p), '-')) { p.i++; return { t: 'neg', a: pUnary(p) }; } return pPrim(p); }
  function pPrim(p) {
    const tk = peek(p);
    if (!tk) throw PErr('value expected', p.toks[p.i - 1]);
    if (tk.t === 'err') throw PErr(tk.v, tk);
    p.i++;
    if (tk.t === 'num') {
      const nx = peek(p);
      if (nx && nx.t === 'id' && !KW.has(nx.v) && /^[a-zA-Z%]/.test(nx.v)) throw PErr(`unknown unit "${nx.v}"`, nx, 'V-QTY-0010');
      return { t: 'num', v: tk.v, raw: tk.raw, col: tk.col };
    }
    if (tk.t === 'qty') return { t: 'qty', num: tk.num, numRaw: tk.numRaw, unit: tk.unit, dim: tk.dim, col: tk.col, len: tk.len };
    if (tk.t === 'str') return { t: 'str', v: tk.v, col: tk.col };
    if (tk.t === 'time') return { t: 'time', h: tk.h, mi: tk.mi, raw: tk.raw, col: tk.col };
    if (tk.t === 'id') {
      if (tk.v === 'TRUE' || tk.v === 'FALSE') return { t: 'bool', v: tk.v === 'TRUE', col: tk.col };
      if (KW.has(tk.v)) throw PErr('value expected before ' + tk.v, tk);
      if (isOp(peek(p), '(') && !tk.v.includes('.')) {
        if (!own(FUNCS, tk.v)) throw PErr(`${tk.v}( ) is not an expression function (clamp, min, max, abs)`, tk, 'V-FN-0145');
        p.i++;
        const args = [];
        if (!isOp(peek(p), ')')) { args.push(pOr(p)); while (isOp(peek(p), ',')) { p.i++; args.push(pOr(p)); } }
        if (!isOp(peek(p), ')')) throw PErr('closing ) expected', peek(p) || tk);
        p.i++;
        if (args.length !== FUNCS[tk.v]) throw PErr(`${tk.v} takes ${FUNCS[tk.v]} argument${FUNCS[tk.v] > 1 ? 's' : ''}`, tk, 'V-FN-0145');
        return { t: 'fn', name: tk.v, args, col: tk.col };
      }
      return { t: 'name', path: tk.v, col: tk.col };
    }
    if (isOp(tk, '(')) { const e = pOr(p); if (!isOp(peek(p), ')')) throw PErr('closing ) expected', peek(p) || tk); p.i++; return { t: 'par', a: e }; }
    throw PErr('unexpected ' + (tk.v !== undefined ? tk.v : tk.t), tk);
  }
  function parseExprAll(toks, from = 0) {
    const p = { toks, i: from };
    const e = pOr(p);
    if (p.i < toks.length) throw PErr('unexpected ' + (toks[p.i].v !== undefined ? toks[p.i].v : toks[p.i].t), toks[p.i], 'V-SYN-0004');
    return e;
  }
  function exprText(e) {
    if (!e) return '';
    switch (e.t) {
      case 'num': return e.raw;
      case 'qty': return e.numRaw + ' ' + e.unit;
      case 'str': return '"' + e.v + '"';
      case 'bool': return e.v ? 'TRUE' : 'FALSE';
      case 'time': return e.raw;
      case 'name': return e.path;
      case 'par': return '(' + exprText(e.a) + ')';
      case 'neg': return '-' + exprText(e.a);
      case 'not': return 'NOT ' + exprText(e.a);
      case 'bin': return exprText(e.a) + ' ' + e.op + ' ' + exprText(e.b);
      case 'fn': return e.name + '(' + e.args.map(exprText).join(', ') + ')';
      default: return '?';
    }
  }

  // ------------------------------------------------------------ instructions
  const localName = (tk) => tk && tk.t === 'id' && !tk.v.includes('.') && !KW.has(tk.v);
  function parseInstr(toks, ln, node) {
    const p = { toks, i: 0 };
    const tk = toks[0];
    if (!tk || tk.t !== 'id') throw PErr('instruction expected', tk);
    const w = tk.v;
    p.i = 1;
    const needPath = (what) => { const t2 = peek(p); if (!t2 || t2.t !== 'id' || KW.has(t2.v)) throw PErr(what + ' expected', t2 || tk); p.i++; return { t: 'name', path: t2.v, col: t2.col }; };
    switch (w) {
      case 'INSPECT': node.op = 'INSPECT'; node.target = needPath('equipment'); break;
      case 'READ': node.op = 'READ'; node.target = needPath('device.field'); break;
      case 'SET': node.op = 'SET'; node.target = needPath('device.setting'); break;
      case 'WAIT':
        node.op = 'WAIT';
        if (isKw(peek(p), 'UNTIL')) { p.i++; node.mode = 'until'; node.cond = pOr(p); } else node.expr = pOr(p);
        break;
      case 'RUN': { node.op = 'RUN'; const t2 = peek(p); if (!localName(t2)) throw PErr('procedure name expected', t2 || tk); p.i++; node.name = t2.v; node.args = []; break; }
      case 'IF': node.op = 'IF'; node.then = []; node.else = null; node.cond = pOr(p); break;
      case 'EACH': {
        node.op = 'EACH'; node.body = [];
        const v = peek(p);
        if (!localName(v)) throw PErr('member name expected', v || tk);
        p.i++; node.var = v.v;
        if (!isKw(peek(p), 'IN')) throw PErr('IN expected', peek(p) || v);
        p.i++; node.group = needPath('group');
        break;
      }
      case 'REPORT': {
        // Note: REPORT <catalogued code> with operands device = …, detail = …: a documented device diagnostic raised by the program (the run continues).
        node.op = 'REPORT'; node.args = [];
        const c = peek(p);
        if (!c || c.t !== 'str' || !/^[A-Z]-[A-Z0-9]+-\d{4}$/.test(c.v)) throw PErr('diagnostic code expected (for example REPORT E-BND-0402)', c || tk);
        p.i++; node.code = c.v;
        break;
      }
      case 'LOG':
        node.op = 'LOG'; node.parts = [pOr(p)];
        while (isOp(peek(p), ',')) { p.i++; node.parts.push(pOr(p)); }
        break;
      case 'LET': {
        node.op = 'LET';
        const v = peek(p);
        if (!localName(v)) throw PErr('local name expected', v || tk);
        p.i++; node.name = v.v;
        if (!isOp(peek(p), '=')) throw PErr('= expected', peek(p) || v);
        p.i++; node.value = pOr(p);
        break;
      }
      default:
        if (KW.has(w)) throw PErr(w + ' is not an instruction here', tk);
        if (!w.includes('.')) throw PErr('instruction expected', tk);
        node.op = 'CALL'; node.target = { t: 'name', path: w, col: tk.col }; node.args = [];
    }
    parseClauses(toks, p.i, node, ln);
  }
  function parseClauses(toks, i, node, ln) {
    const p = { toks, i };
    while (p.i < toks.length) {
      const tk = peek(p);
      if (isOp(tk, ',')) { p.i++; continue; }
      if (tk.t === 'err') throw PErr(tk.v, tk);
      if (isKw(tk, 'RESULT') || isKw(tk, 'INTO')) {
        p.i++;
        const nx = peek(p);
        if (!localName(nx)) throw PErr('local name expected after ' + tk.v, nx || tk, 'V-SYN-0004');
        p.i++;
        const f = tk.v === 'RESULT' ? 'result' : 'into';
        if (f === 'result' && node.op !== 'CALL' && node.op !== 'SET') throw PErr('RESULT is not an operand of ' + node.op, tk, 'V-SYN-0004');
        if (f === 'into' && node.op !== 'READ') throw PErr('INTO is not an operand of ' + node.op, tk, 'V-SYN-0004');
        if (node[f]) throw PErr('duplicate ' + tk.v, tk, 'V-SYN-0004');
        node[f] = nx.v;
        continue;
      }
      if (isKw(tk, 'TIMEOUT')) {
        if (node.op !== 'WAIT') throw PErr('TIMEOUT is not an operand of ' + node.op, tk, 'V-SYN-0004');
        if (node.timeout) throw PErr('duplicate TIMEOUT', tk, 'V-SYN-0004');
        p.i++; node.timeout = pOr(p); continue;
      }
      if (isKw(tk, 'VALUE')) {
        if (node.op !== 'SET') throw PErr('VALUE is not an operand of ' + node.op, tk, 'V-SYN-0004');
        if (node.value) throw PErr('duplicate VALUE', tk, 'V-SYN-0004');
        p.i++; node.value = pOr(p); continue;
      }
      if (isKw(tk, 'FOR')) {
        if (node.op !== 'WHEN') throw PErr('FOR is not an operand of ' + (node.op || 'this line'), tk, 'V-SYN-0004');
        p.i++; node.for = pOr(p); continue;
      }
      const nx = toks[p.i + 1];
      if (tk.t === 'id' && !KW.has(tk.v) && isOp(nx, '=')) {
        if (node.op !== 'CALL' && node.op !== 'RUN' && node.op !== 'ON' && node.op !== 'REPORT') throw PErr(`"${tk.v} = …" is not an operand of ${node.op}`, tk, 'V-SYN-0004');
        if (tk.v.includes('.')) throw PErr('parameter name expected', tk, 'V-SYN-0004');
        p.i += 2;
        node.args.push({ name: tk.v, value: pOr(p), line: ln, col: tk.col });
        continue;
      }
      throw PErr('unexpected ' + (tk.v !== undefined ? tk.v : tk.t), tk, 'V-SYN-0004');
    }
  }
  const CONT_RE = /^(RESULT|TIMEOUT|INTO|VALUE)\b|^[a-z_][A-Za-z0-9_]*\s*=(?!=)/;

  // ------------------------------------------------------------ diagnostics helpers
  function vd(code, f) {
    const def = O.diag.get(code);
    return Object.assign({ code, title: def ? def.title : code, severity: 'error', msg: '', line: null, step: null, refs: def ? def.refs.slice() : [], manual: 'OPS-LANG · revision 1' }, f || {});
  }
  function manualOf(decl) { return decl && decl.manual ? decl.manual + ' · revision ' + (decl.manualRev || 1) : null; }
  function docTermOfDecl(decl) {
    if (!decl || !decl.manual) return null;
    const d = O.docs.get(decl.manual);
    const t = d && O.term.get(d.terminal);
    return t ? t.label : d ? d.terminal : null;
  }
  function ifaceLabel(decl) { return decl ? decl.code + ' v' + decl.version : 'no declared interface'; }
  function docTermOfDevice(id) {
    const eq = O.equip.get(id);
    if (!eq) return null;
    let tid = eq.docTerminal || null;
    if (!tid) for (const i of eq.interfaces) { const d = O.catalog.get(i.code, i.version); const m = d && d.manual && O.docs.get(d.manual); if (m && m.terminal) { tid = m.terminal; break; } }
    const t = tid && O.term.get(tid);
    return t ? t.label : tid;
  }

  // ------------------------------------------------------------ parser
  function assignBlocks(list) {
    for (const n of list) {
      const key = n.step !== null && n.step !== undefined ? pad3(n.step) : 'L' + n.line;
      if (n.op === 'IF') { n.blkThen = key + ':then'; n.blkElse = key + ':else'; assignBlocks(n.then); if (n.else) assignBlocks(n.else); }
      if (n.op === 'EACH') { n.blkBody = key + ':body'; assignBlocks(n.body); }
    }
  }
  // Note: ON source EVENT [RUN procedure] [REPEAT policy]; operands follow on their own lines.
  function parseOnLine(line, lead, ln) {
    const toks = tokenize(line.slice(lead), lead);
    const on = { op: 'ON', line: ln, lines: [ln], source: null, event: null, target: null, args: [], repeat: null };
    // Note: ON GROUP <group id> EVENT subscribes every member of a registered equipment group (event.source names the member).
    const g = isKw(toks[1], 'GROUP') || (toks[1] && toks[1].t === 'id' && toks[1].v === 'GROUP') ? 1 : 0;
    if (g) on.group = true;
    const src = toks[1 + g];
    if (!src || src.t !== 'id' || KW.has(src.v)) throw PErr(g ? 'ON GROUP group EVENT expected' : 'ON source EVENT expected', src || toks[0], 'V-BIND-0201');
    on.source = src.v; on.col = src.col;
    const ev = toks[2 + g];
    if (!ev || ev.t !== 'id' || !/^[A-Z][A-Z0-9_]*$/.test(ev.v)) throw PErr('event name expected after ' + src.v, ev || src, 'V-BIND-0201');
    on.event = ev.v;
    for (let i = 3 + g; i < toks.length;) {
      const tk = toks[i];
      if (isKw(tk, 'RUN')) { const n = toks[i + 1]; if (!localName(n)) throw PErr('procedure name expected after RUN', n || tk, 'V-BIND-0201'); if (on.target) throw PErr('one RUN per binding', tk, 'V-BIND-0201'); on.target = n.v; i += 2; continue; }
      if (isKw(tk, 'REPEAT')) { const n = toks[i + 1]; if (!n || !POLICIES.includes(n.v)) throw PErr('REPEAT IGNORE, BUSY, QUEUE or CANCEL expected', n || tk, 'V-BIND-0201'); on.repeat = n.v; i += 2; continue; }
      throw PErr('unexpected ' + (tk.v !== undefined ? tk.v : tk.t), tk, 'V-SYN-0004');
    }
    return on;
  }
  function onOperand(on, line, lead, ln) {
    const toks = tokenize(line.slice(lead), lead);
    if (isKw(toks[0], 'REPEAT')) {
      if (!toks[1] || !POLICIES.includes(toks[1].v) || toks.length > 2) throw PErr('REPEAT IGNORE, BUSY, QUEUE or CANCEL expected', toks[1] || toks[0], 'V-BIND-0201');
      if (on.repeat) throw PErr('REPEAT appears twice', toks[0], 'V-BIND-0201');
      on.repeat = toks[1].v;
    } else parseClauses(toks, 0, on, ln);
    on.lines.push(ln);
  }
  // Note: BINDING body: ON source EVENT · RUN procedure · operand lines · REPEAT policy.
  function bindingLine(ast, line, lead, ln) {
    const t = line.trim();
    if (/^ON\b/.test(t)) {
      const on = parseOnLine(line, lead, ln);
      if (ast.binding && ast.binding.source) throw PErr('a BINDING has one ON line', tokenize(line.slice(lead), lead)[0], 'V-BIND-0201');
      const prev = ast.binding;
      ast.binding = Object.assign(on, prev ? { target: on.target || prev.target, args: prev.args, repeat: on.repeat || prev.repeat, lines: [...prev.lines, ln] } : {});
      return;
    }
    if (!ast.binding) ast.binding = { op: 'ON', line: ln, lines: [], source: null, event: null, target: null, args: [], repeat: null };
    const b = ast.binding;
    const toks = tokenize(line.slice(lead), lead);
    if (isKw(toks[0], 'RUN')) {
      const n = toks[1];
      if (!localName(n)) throw PErr('procedure name expected after RUN', n || toks[0], 'V-BIND-0201');
      if (b.target) throw PErr('a BINDING has one RUN entry point', toks[0], 'V-BIND-0201');
      b.target = n.v; b.targetLine = ln;
      const rest = toks.slice(2);
      if (rest.length) parseClauses(rest, 0, b, ln);
      b.lines.push(ln);
      return;
    }
    onOperand(b, line, lead, ln);
  }
  function parseSource(text) {
    const diags = [];
    const src = String(text === null || text === undefined ? '' : text).replace(/\r/g, '');
    const ast = { kind: null, name: null, line: 0, settings: [], state: [], trigger: null, steps: [], endLine: 0, count: 0, maxDepth: 0, ons: [], binding: null, rate: null, migration: null, sections: [] };
    if (src.length > LIM.text) diags.push(vd('V-LIM-0170', { line: 1, msg: `source is ${src.length} characters; the interpreter accepts ${LIM.text}` }));
    const lines = src.split('\n');
    let section = 'head';
    const seen = new Set();
    const stack = [];
    let cur = ast.steps;
    let last = null;
    let lastStep = -1;
    let ended = false;
    let pendingWhen = null;
    let lastOn = null, shortRun = null, shortSteps = false;
    const perr = (e, ln, extra) => diags.push(vd(e.code || 'V-SYN-0001', Object.assign({ line: ln, col: e.col === null || e.col === undefined ? null : e.col + 1, msg: e.msg }, extra || {})));
    const closeOpen = (ln) => {
      while (stack.length) { const s = stack.pop(); diags.push(vd('V-SYN-0002', { line: ln, step: s.node.step, msg: `${s.node.op} at step ${pad3(s.node.step)} has no ${s.node.op === 'IF' ? 'ENDIF' : 'ENDEACH'}` })); }
      cur = ast.steps;
    };
    for (let li = 0; li < lines.length; li++) {
      const ln = li + 1;
      const line = stripComment(lines[li]);
      const t = line.trim();
      if (!t) continue;
      const lead = line.length - line.trimStart().length;
      // Note: §12 top-level event triggers (ON source EVENT RUN procedure) stand before the program block or after its END.
      if ((section === 'head' || ended) && /^ON\b/.test(t)) {
        try { lastOn = parseOnLine(line, lead, ln); ast.ons.push(lastOn); } catch (e) { if (!e.perr) throw e; perr(e, ln); lastOn = null; }
        continue;
      }
      if ((section === 'head' || ended) && lastOn && (/^REPEAT\b/.test(t) || /^[a-z_][A-Za-z0-9_]*\s*=(?!=)/.test(t))) {
        try { onOperand(lastOn, line, lead, ln); } catch (e) { if (!e.perr) throw e; perr(e, ln); }
        continue;
      }
      lastOn = null;
      if (ended) { diags.push(vd('V-SYN-0002', { line: ln, msg: 'text after END (only ON lines may follow a program)' })); break; }
      if (section === 'head') {
        const m = /^(PROCEDURE|RULE|CONTROLLER|BINDING)\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(t);
        section = 'top';
        if (!m) { diags.push(vd('V-SYN-0005', { line: ln, msg: 'source must begin with PROCEDURE, RULE, CONTROLLER or BINDING name (or ON lines)' })); if (!/^(SETTINGS|STATE|TRIGGER|STEPS|WHEN)$/.test(t)) continue; }
        else { ast.kind = m[1].toLowerCase(); ast.name = m[2]; ast.line = ln; if (ast.kind === 'binding') section = 'binding'; continue; }
      }
      if (/^(SETTINGS|STATE|TRIGGER|STEPS|MIGRATION)$/.test(t)) {
        if (stack.length) closeOpen(ln);
        if (seen.has(t)) diags.push(vd('V-SYN-0001', { line: ln, msg: t + ' appears twice' }));
        seen.add(t);
        ast.sections.push({ name: t, line: ln });
        section = t.toLowerCase(); last = null; pendingWhen = null;
        if (t === 'MIGRATION' && !ast.migration) ast.migration = { init: [], endRuns: false, line: ln };
        continue;
      }
      if (t === 'END') { if (stack.length) closeOpen(ln); ended = true; ast.endLine = ln; continue; }
      if (section === 'binding') {
        try { bindingLine(ast, line, lead, ln); } catch (e) { if (!e.perr) throw e; perr(e, ln); }
        continue;
      }
      if (section === 'migration') {
        const mm = /^INITIALISE\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(t);
        if (mm) ast.migration.init.push({ name: mm[1], line: ln });
        else if (/^END\s+RUNS$/.test(t)) ast.migration.endRuns = true;
        else diags.push(vd('V-MIG-0197', { line: ln, msg: 'MIGRATION takes INITIALISE name or END RUNS' }));
        continue;
      }
      if (section === 'top' && /^RATE\b/.test(t)) {
        try { const toks = tokenize(line.slice(lead), lead); if (ast.rate) throw PErr('RATE appears twice', toks[0], 'V-CTL-0211'); ast.rate = { expr: parseExprAll(toks, 1), line: ln }; } catch (e) { if (!e.perr) throw e; perr(e, ln); }
        continue;
      }
      if (section !== 'steps' && section !== 'trigger' && (/^(WHEN|EVERY|AT|REARM|EDGE|LEVEL|REPEAT)\b/.test(t) || pendingWhen)) section = 'trigger';
      if (section === 'settings' || section === 'state') {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z][A-Za-z0-9_]*(?:<[A-Za-z0-9_|]*>)?)\s*(?:=\s*(.*))?$/.exec(t);
        if (!m) { diags.push(vd('V-SYN-0001', { line: ln, msg: 'declaration expected: name : TYPE = value' })); continue; }
        const d = { name: m[1], type: m[2], line: ln, value: null };
        if (m[3] === undefined || !m[3].trim()) diags.push(vd('V-DECL-0022', { line: ln, setting: m[1], msg: `${m[1]} needs a value` }));
        else {
          const vcol = line.lastIndexOf(m[3]);
          try { d.value = parseExprAll(tokenize(m[3], vcol)); } catch (e) { if (!e.perr) throw e; perr(e, ln, { setting: m[1] }); }
        }
        (section === 'settings' ? ast.settings : ast.state).push(d);
        continue;
      }
      // Note: contract §1 shorthand: a RULE may name its action as `RUN <procedure>` (+ operand lines) after its trigger instead of STEPS.
      if (ast.kind === 'rule' && section === 'trigger' && shortRun && CONT_RE.test(t) && !/^[A-Z]/.test(t)) {
        try { parseClauses(tokenize(line.slice(lead), lead), 0, shortRun, ln); shortRun.lines.push(ln); } catch (e) { if (!e.perr) throw e; perr(e, ln, { step: shortRun.step }); }
        continue;
      }
      if (ast.kind === 'rule' && section === 'trigger' && /^RUN\b/.test(t) && !pendingWhen) {
        if (shortRun || ast.steps.length) { diags.push(vd('V-RULE-0190', { line: ln, msg: 'a RULE names one RUN or has STEPS' })); continue; }
        const node = { op: null, step: 10, line: ln, lines: [ln], depth: 0, short: true };
        try { parseInstr(tokenize(t, lead), ln, node); } catch (e) { if (!e.perr) throw e; perr(e, ln); continue; }
        ast.steps.push(node); ast.count++; shortRun = node; lastStep = 10;
        continue;
      }
      if (section === 'steps' && shortRun && !shortSteps) { shortSteps = true; diags.push(vd('V-RULE-0190', { line: ln, msg: 'a RULE names one RUN or has STEPS' })); }
      if (section === 'trigger' || (section === 'top' && /^(WHEN|EVERY|AT|REARM|FOR)\b/.test(t)) || (pendingWhen && section !== 'steps')) {
        try {
          const toks = tokenize(line.slice(lead), lead);
          const w = toks[0] && toks[0].t === 'id' ? toks[0].v : null;
          if (!ast.trigger) ast.trigger = { line: ln };
          const T = ast.trigger;
          if (w === 'WHEN') {
            if (T.when || T.every || T.at) diags.push(vd('V-RULE-0190', { line: ln, msg: 'a RULE has one trigger' }));
            const node = { op: 'WHEN', line: ln, cond: null, for: null };
            T.when = node;
            if (toks.length > 1) {
              const p = { toks, i: 1 };
              if (!isKw(peek(p), 'FOR')) node.cond = pOr(p);
              parseClauses(toks, p.i, node, ln);
              pendingWhen = node.cond ? null : node;
            } else pendingWhen = node;
          } else if (w === 'FOR') {
            if (!T.when) throw PErr('FOR belongs to WHEN', toks[0], 'V-RULE-0190');
            T.when.for = parseExprAll(toks, 1);
            pendingWhen = null;
          } else if (w === 'REARM') {
            if (T.rearm) throw PErr('REARM appears twice', toks[0], 'V-RULE-0190');
            if (isKw(toks[1], 'AFTER')) T.rearm = { after: parseExprAll(toks, 2), line: ln };
            else {
              const e = parseExprAll(toks, 1);
              // Note: REARM with a duration literal means REARM AFTER that duration.
              T.rearm = e.t === 'qty' && e.dim === 'DURATION' ? { after: e, line: ln } : { cond: e, line: ln };
            }
            pendingWhen = null;
          } else if (w === 'ON') {
            // Note: a RULE may be triggered by an event (ON source EVENT); REARM and REPEAT apply, its STEPS run.
            if (T.when || T.every || T.at || T.on) diags.push(vd('V-RULE-0190', { line: ln, msg: 'a RULE has one trigger' }));
            const on = parseOnLine(line, lead, ln);
            if (on.target) throw PErr('a RULE trigger names no RUN; the rule\'s own STEPS run', toks[0], 'V-RULE-0190');
            on.rule = true;
            T.on = on;
            pendingWhen = null;
          } else if (w === 'EDGE' || w === 'LEVEL') {
            if (toks.length > 1) throw PErr(w + ' stands alone on its line', toks[1], 'V-RULE-0190');
            if (T.mode) throw PErr('a trigger is EDGE or LEVEL once', toks[0], 'V-RULE-0190');
            T.mode = w.toLowerCase(); T.modeLine = ln;
            pendingWhen = null;
          } else if (w === 'REPEAT') {
            if (!toks[1] || !POLICIES.includes(toks[1].v) || toks.length > 2) throw PErr('REPEAT IGNORE, BUSY, QUEUE or CANCEL expected', toks[1] || toks[0], 'V-RULE-0190');
            if (T.repeat) throw PErr('REPEAT appears twice', toks[0], 'V-RULE-0190');
            T.repeat = toks[1].v; T.repeatLine = ln;
            pendingWhen = null;
          } else if (w === 'EVERY') {
            if (T.when || T.every || T.at) diags.push(vd('V-RULE-0190', { line: ln, msg: 'a RULE has one trigger' }));
            T.every = parseExprAll(toks, 1); T.everyLine = ln;
          } else if (w === 'AT') {
            if (T.when || T.every || T.at) diags.push(vd('V-RULE-0190', { line: ln, msg: 'a RULE has one trigger' }));
            if (!toks[1] || toks[1].t !== 'time' || toks.length > 2) throw PErr('AT hh:mm expected', toks[1] || toks[0], 'V-RULE-0190');
            T.at = { h: toks[1].h, mi: toks[1].mi, raw: toks[1].raw, line: ln };
          } else if (pendingWhen) {
            // Note: WHEN on its own line takes its condition from the following line(s).
            const p = { toks, i: 0 };
            const e = pOr(p);
            pendingWhen.cond = pendingWhen.cond ? { t: 'bin', op: 'AND', a: pendingWhen.cond, b: e } : e;
            parseClauses(toks, p.i, pendingWhen, ln);
            if (pendingWhen.for) pendingWhen = null;
          } else throw PErr('trigger line expected (WHEN, FOR, EDGE, LEVEL, REARM, REPEAT, EVERY or AT)', toks[0], 'V-RULE-0190');
        } catch (e) { if (!e.perr) throw e; perr(e, ln); }
        continue;
      }
      if (section !== 'steps') { diags.push(vd('V-SYN-0001', { line: ln, msg: 'line outside SETTINGS, TRIGGER or STEPS' })); continue; }
      const m = /^(\d+)(?:\s+(.*))?$/.exec(t);
      let stepNo = null;
      let body = t;
      let bodyCol = lead;
      if (m) {
        stepNo = parseInt(m[1], 10);
        body = (m[2] || '').trim();
        bodyCol = lead + (m[2] ? t.indexOf(m[2], m[1].length) : t.length);
        if (!body) { diags.push(vd('V-SYN-0001', { line: ln, step: stepNo, msg: `step ${pad3(stepNo)} has no instruction` })); continue; }
      }
      if (/^(ELSE|ENDIF|ENDEACH)$/.test(body)) {
        last = null;
        const top = stack[stack.length - 1];
        if (body === 'ELSE') {
          if (!top || top.node.op !== 'IF' || top.node.else) diags.push(vd('V-SYN-0002', { line: ln, msg: 'ELSE without an open IF' }));
          else { top.node.else = []; top.node.elseLine = ln; cur = top.node.else; }
        } else {
          const want = body === 'ENDIF' ? 'IF' : 'EACH';
          if (!top || top.node.op !== want) diags.push(vd('V-SYN-0002', { line: ln, msg: body + ' without an open ' + want }));
          else { top.node.endLine = ln; stack.pop(); cur = top.parent; }
        }
        continue;
      }
      if (!m && CONT_RE.test(t)) {
        if (!last) { diags.push(vd('V-SYN-0004', { line: ln, msg: 'operand line without an instruction' })); continue; }
        try { parseClauses(tokenize(line.slice(lead), lead), 0, last, ln); last.lines.push(ln); } catch (e) { if (!e.perr) throw e; perr(e, ln, { step: last.step }); }
        continue;
      }
      const node = { op: null, step: stepNo, line: ln, lines: [ln], depth: stack.length };
      if (stepNo === null) diags.push(vd('V-SYN-0003', { line: ln, msg: 'instruction has no step number (renumber the source)' }));
      else if (stepNo <= lastStep) diags.push(vd('V-SYN-0003', { line: ln, step: stepNo, msg: `step ${pad3(stepNo)} does not follow step ${pad3(lastStep)}` }));
      if (stepNo !== null) lastStep = Math.max(lastStep, stepNo);
      let ok = true;
      const rep = /^REPORT\s+([A-Z]-[A-Z0-9]+-\d{4})(?![\w-])/.exec(body);
      const ibody = rep ? 'REPORT "' + rep[1] + '"' + body.slice(rep[0].length) : body;
      try { parseInstr(tokenize(ibody, bodyCol), ln, node); } catch (e) {
        if (!e.perr) throw e;
        perr(e, ln, { step: stepNo });
        ok = false;
        // Note: keep block structure intact after a malformed IF/EACH line so its ENDIF/ENDEACH still matches.
        const w0 = body.split(/\s+/)[0];
        if (w0 === 'IF') { node.op = 'IF'; node.then = []; node.else = null; node.cond = { t: 'bool', v: false }; }
        else if (w0 === 'EACH') { node.op = 'EACH'; node.body = []; node.var = '_'; node.group = { t: 'name', path: '_' }; }
        else { last = null; continue; }
      }
      cur.push(node);
      ast.count++;
      last = ok ? node : null;
      if (node.op === 'IF' || node.op === 'EACH') {
        stack.push({ node, parent: cur });
        cur = node.op === 'IF' ? node.then : node.body;
        ast.maxDepth = Math.max(ast.maxDepth, stack.length);
      }
    }
    // Note: a source of ON lines only is a binding list; it needs no block and no END.
    if (!ast.kind && ast.ons.length && !diags.some((d) => d.code === 'V-SYN-0005')) { ast.kind = 'binding'; ast.list = true; ended = true; }
    if (!ast.kind && !diags.some((d) => d.code === 'V-SYN-0005')) diags.push(vd('V-SYN-0005', { line: 1, msg: 'source must begin with PROCEDURE, RULE, CONTROLLER or BINDING name (or ON lines)' }));
    if (!ended && ast.kind) { if (stack.length) closeOpen(lines.length); diags.push(vd('V-SYN-0002', { line: lines.length, msg: 'END missing' })); }
    if (pendingWhen && !pendingWhen.cond) diags.push(vd('V-RULE-0190', { line: pendingWhen.line, msg: 'WHEN needs a condition' }));
    assignBlocks(ast.steps);
    return { ok: !diags.some((d) => d.severity === 'error'), ast, diags };
  }
  const parseCache = new Map();
  function parseCached(text) {
    const k = String(text);
    let r = parseCache.get(k);
    if (!r) {
      if (parseCache.size > 300) parseCache.clear();
      r = parseSource(k);
      parseCache.set(k, r);
    }
    return r;
  }
  L.parse = (text) => { const r = parseSource(text); return { ok: r.ok, ast: r.ast, diags: r.diags }; };

  // ------------------------------------------------------------ serialiser
  function header(n) {
    switch (n.op) {
      case 'INSPECT': return 'INSPECT ' + exprText(n.target);
      case 'READ': return 'READ ' + exprText(n.target) + (n.into ? ' INTO ' + n.into : '');
      case 'SET': return 'SET ' + exprText(n.target) + (n.value ? ' VALUE ' + exprText(n.value) : '');
      case 'WAIT': return 'WAIT  ' + (n.mode === 'until' ? 'UNTIL ' + exprText(n.cond) : exprText(n.expr));
      case 'RUN': return 'RUN ' + n.name;
      case 'IF': return 'IF ' + exprText(n.cond);
      case 'EACH': return 'EACH ' + n.var + ' IN ' + exprText(n.group);
      case 'LOG': return 'LOG ' + n.parts.map(exprText).join(', ');
      case 'REPORT': return 'REPORT ' + n.code;
      case 'LET': return 'LET ' + n.name + ' = ' + exprText(n.value);
      case 'CALL': return exprText(n.target);
      default: return '?';
    }
  }
  function contLines(n) {
    const out = [];
    if (n.op === 'CALL' || n.op === 'REPORT' || (n.op === 'RUN' && n.args)) for (const a of n.args) out.push(a.name + ' = ' + exprText(a.value));
    if (n.result) out.push('RESULT ' + n.result);
    if (n.op === 'WAIT' && n.timeout) out.push('TIMEOUT ' + exprText(n.timeout));
    return out;
  }
  // Note: one-line instruction text used in traces ("WAIT transfer.done TIMEOUT ack_limit").
  function instrText(n) { return [header(n).replace(/^WAIT {2}/, 'WAIT '), ...contLines(n)].join(' '); }
  L.instrText = instrText;
  function fmtSteps(list, depth, out) {
    list.forEach((n, k) => {
      if (depth === 0 && k > 0) out.push('');
      const ind = '  '.repeat(depth);
      out.push('  ' + (n.step !== null && n.step !== undefined ? pad3(n.step) : '   ') + '  ' + ind + header(n));
      for (const c of contLines(n)) out.push(' '.repeat(9) + ind + c);
      if (n.op === 'IF') {
        fmtSteps(n.then, depth + 1, out);
        if (n.else) { out.push(' '.repeat(7) + ind + 'ELSE'); fmtSteps(n.else, depth + 1, out); }
        out.push(' '.repeat(7) + ind + 'ENDIF');
      }
      if (n.op === 'EACH') { fmtSteps(n.body, depth + 1, out); out.push(' '.repeat(7) + ind + 'ENDEACH'); }
    });
  }
  function fmtDecls(list, out) {
    const nw = Math.max(0, ...list.map((d) => d.name.length));
    const tw = Math.max(0, ...list.map((d) => d.type.length));
    for (const d of list) out.push('  ' + d.name.padEnd(nw) + ' : ' + d.type.padEnd(tw) + ' = ' + exprText(d.value));
  }
  L.format = (ast) => {
    if (typeof ast === 'string') ast = parseSource(ast).ast;
    if (ast && ast.ast) ast = ast.ast;
    if (!ast) return '';
    const onText = (o, ind) => { const r = [ind + 'ON ' + (o.group ? 'GROUP ' : '') + o.source + ' ' + o.event + (o.target ? ' RUN ' + o.target : '')]; for (const a of o.args || []) r.push(ind + '    ' + a.name + ' = ' + exprText(a.value)); if (o.repeat) r.push(ind + '    REPEAT ' + o.repeat); return r; };
    const out = [];
    const ons = ast.ons || [];
    if (ast.list || !ast.kind) { for (const o of ons) out.push(...onText(o, '')); return out.join('\n'); }
    if (ast.kind === 'binding') {
      out.push('BINDING ' + (ast.name || 'unnamed'));
      const b = ast.binding || {};
      out.push('  ON      ' + (b.group ? 'GROUP ' : '') + (b.source || '?') + ' ' + (b.event || '?'));
      out.push('  RUN     ' + (b.target || '?'));
      for (const a of b.args || []) out.push('            ' + a.name + ' = ' + exprText(a.value));
      if (b.repeat) out.push('  REPEAT  ' + b.repeat);
      out.push('END');
      if (ons.length) { out.push(''); for (const o of ons) out.push(...onText(o, '')); }
      return out.join('\n');
    }
    out.push(ast.kind.toUpperCase() + ' ' + (ast.name || 'unnamed'));
    if (ast.rate) out.push('  RATE ' + exprText(ast.rate.expr));
    out.push('');
    if (ast.settings.length) { out.push('SETTINGS'); fmtDecls(ast.settings, out); out.push(''); }
    if (ast.state.length) { out.push('STATE'); fmtDecls(ast.state, out); out.push(''); }
    const T = ast.trigger;
    if (T) {
      out.push('TRIGGER');
      if (T.when) { out.push('  WHEN ' + exprText(T.when.cond)); if (T.when.for) out.push('    FOR ' + exprText(T.when.for)); }
      if (T.on) out.push('  ON ' + (T.on.group ? 'GROUP ' : '') + T.on.source + ' ' + T.on.event);
      if (T.every) out.push('  EVERY ' + exprText(T.every));
      if (T.at) out.push('  AT ' + T.at.raw);
      if (T.mode) out.push('  ' + T.mode.toUpperCase());
      if (T.rearm) out.push('  REARM ' + (T.rearm.after ? 'AFTER ' + exprText(T.rearm.after) : exprText(T.rearm.cond)));
      if (T.repeat) out.push('  REPEAT ' + T.repeat);
      out.push('');
    }
    if (ast.migration) { out.push('MIGRATION'); for (const i of ast.migration.init) out.push('  INITIALISE ' + i.name); if (ast.migration.endRuns) out.push('  END RUNS'); out.push(''); }
    out.push('STEPS');
    fmtSteps(ast.steps, 0, out);
    out.push('END');
    if (ons.length) { out.push(''); for (const o of ons) out.push(...onText(o, '')); }
    return out.join('\n');
  };
  // Note: editor-supplied step numbers 010, 020, …; continuation lines stay with their instruction; line count is preserved.
  L.renumber = (text) => {
    const lines = String(text === null || text === undefined ? '' : text).replace(/\r/g, '').split('\n');
    const steps = [];
    let section = 'head';
    let depth = 0;
    let n = 10;
    let cur = null;
    const out = lines.map((raw) => {
      const code = stripComment(raw);
      const t = code.trim();
      const tr = raw.trim();
      if (!t) { steps.push(section === 'steps' && cur && tr ? { step: cur, head: false } : null); return raw; }
      if (/^(SETTINGS|STATE|TRIGGER|STEPS|MIGRATION)$/.test(t)) { section = t.toLowerCase(); cur = null; steps.push(null); return raw; }
      if (t === 'END' || /^(PROCEDURE|RULE|CONTROLLER|BINDING)\b/.test(t)) { if (t === 'END') section = 'end'; cur = null; steps.push(null); return raw; }
      if (section !== 'steps') { steps.push(null); return raw; }
      const m = /^(\d+)(?:\s+|$)/.exec(tr);
      const bodyRaw = m ? tr.slice(m[0].length) : tr;
      const body = stripComment(bodyRaw).trim();
      if (/^(ELSE|ENDIF|ENDEACH)$/.test(body)) {
        if (body !== 'ELSE') depth = Math.max(0, depth - 1);
        steps.push(null);
        return ' '.repeat(7) + '  '.repeat(Math.max(0, body === 'ELSE' ? depth - 1 : depth)) + bodyRaw;
      }
      if (!m && CONT_RE.test(t)) { steps.push(cur ? { step: cur, head: false } : null); return ' '.repeat(9) + '  '.repeat(depth) + tr; }
      if (!body) { steps.push(null); return raw; }
      cur = pad3(n);
      n += 10;
      steps.push({ step: cur, head: true });
      const line = '  ' + cur + '  ' + '  '.repeat(depth) + bodyRaw;
      if (/^(IF|EACH)\b/.test(body)) depth++;
      return line;
    });
    return { text: out.join('\n'), steps };
  };

  // ------------------------------------------------------------ annotated quantities
  L.quantities = (text) => {
    const out = [];
    const lines = String(text === null || text === undefined ? '' : text).replace(/\r/g, '').split('\n');
    let section = 'head';
    let idx = 0;
    lines.forEach((raw, li) => {
      const line = stripComment(raw);
      const t = line.trim();
      if (!t) return;
      if (/^(SETTINGS|STATE|TRIGGER|STEPS|MIGRATION)$/.test(t)) { section = t.toLowerCase(); return; }
      const lead = line.length - line.trimStart().length;
      let name = null;
      let start = 0;
      if (section === 'settings' || section === 'state') { const m = /^([A-Za-z_]\w*)\s*:/.exec(t); if (m) name = m[1]; }
      else if (section === 'steps') {
        const m = /^(\d+)(\s+)/.exec(t);
        start = m ? lead + m[0].length : lead;
        const body = line.slice(start).trim();
        let mm;
        if ((mm = /^([a-z_]\w*)\s*=(?!=)/.exec(body))) name = mm[1];
        else if (/^TIMEOUT\b/.test(body)) name = 'TIMEOUT';
        else if ((mm = /^SET\s+(\S+)/.exec(body))) name = mm[1];
        else if ((mm = /^LET\s+(\w+)/.exec(body))) name = mm[1];
        else if ((mm = /^WAIT\s/.exec(body))) name = 'WAIT';
      } else if (/^(WHEN|FOR|REARM|EVERY|RATE)\b/.test(t)) name = t.split(/\s+/)[0];
      for (const tk of tokenize(line.slice(start), start)) if (tk.t === 'qty' && tk.dim) out.push({ index: idx++, line: li + 1, col: tk.col + 1, len: tk.len, dim: tk.dim, value: tk.num, unit: tk.unit, name });
    });
    return out;
  };
  const fmtEdit = (v) => { const s = String(parseFloat(Number(v).toPrecision(12))); return s; };
  // Note: rewrites one annotated field; a unit of another dimension is refused (text returned unchanged).
  L.setQuantity = (text, index, value, unit) => {
    const q = L.quantities(text).find((x) => x.index === index);
    if (!q) return text;
    const u = unit || q.unit;
    if (O.unitDim(u) !== q.dim || !Number.isFinite(+value)) return text;
    const lines = String(text).split('\n');
    const ln = lines[q.line - 1];
    lines[q.line - 1] = ln.slice(0, q.col - 1) + fmtEdit(+value) + ' ' + u + ln.slice(q.col - 1 + q.len);
    return lines.join('\n');
  };

  // ------------------------------------------------------------ static types
  // Note: static type objects: qty{dim} num{int} bool text enum{values} word{w} ref{type,id?} group{type,of,id?} handle{type} sample{of} time any.
  function typeInfo(t, values) {
    if (!t) return values ? { k: 'enum', values } : { k: 'any' };
    if (O.DIMS[t]) return { k: 'qty', dim: t };
    if (t === 'BOOL') return { k: 'bool' };
    if (t === 'INT') return { k: 'num', int: true };
    if (t === 'NUM') return { k: 'num' };
    if (t === 'TEXT') return { k: 'text' };
    if (t === 'ENUM') return { k: 'enum', values: values || null };
    const pt = O.parseType(t);
    if (!pt) return { k: 'any' };
    if (pt.base === 'OP') return { k: 'handle', type: t };
    if (pt.base === 'GROUP') return { k: 'group', type: t, of: pt.arg };
    return { k: 'ref', type: t };
  }
  function entityTypeStr(id) {
    const e = O.entity.get(id);
    if (!e) return null;
    const ts = uniq(e.types.map((s) => s.split('@')[0]));
    // Note: prefer the specific STOCK<X> over a bare STOCK when both are declared.
    const spec = ts.filter((s) => !ts.some((o) => o !== s && o.startsWith(s + '<')));
    return spec.join('|') || e.family;
  }
  function typeStr(T) {
    if (!T) return '?';
    switch (T.k) {
      case 'qty': return T.dim;
      case 'num': return T.int ? 'INT' : 'NUM';
      case 'bool': return 'BOOL';
      case 'text': return 'TEXT';
      case 'enum': return 'ENUM';
      case 'word': return 'identifier ' + T.w;
      case 'ref': return T.id ? entityTypeStr(T.id) || T.type || 'reference' : T.type || 'reference';
      case 'group': return T.type || 'GROUP';
      case 'handle': return T.type;
      case 'sample': return typeStr(T.of);
      case 'time': return 'TIME';
      default: return '?';
    }
  }
  const unwrapT = (T) => (T && T.k === 'sample' ? T.of || { k: 'any' } : T || { k: 'any' });
  function knownType(t) {
    if (O.DIMS[t] || BASIC.has(t)) return true;
    const pt = O.parseType(t);
    if (!pt) return false;
    if (REFBASES.has(pt.base)) return true;
    if (O.catalog.get(pt.base) || O.types.get(pt.base) || O.types.get(t)) return true;
    return O.entity.list().some((e) => e.types.some((s) => s === t || s.split('@')[0] === t));
  }
  const isRequired = (p) => p.required === true || (p.required === undefined && !p.optional && !own(p, 'default'));
  // Note: returns null when T may be bound where `exp` is declared, else {code}.
  function assignable(exp, values, T0) {
    if (!exp && !values) return null;
    let T = unwrapT(T0);
    if (T.k === 'any') return null;
    const E = typeInfo(exp, values);
    if (T.k === 'word' && E.k !== 'enum') return { code: 'V-NAME-0030' };
    switch (E.k) {
      case 'any': return null;
      case 'qty': return T.k === 'qty' ? (T.dim === E.dim ? null : { code: 'V-DIM-0140' }) : T.k === 'num' ? { code: 'V-QTY-0010' } : { code: 'V-TYPE-0130' };
      case 'num': return T.k === 'num' ? (E.int && !T.int ? { code: 'V-TYPE-0130' } : null) : { code: 'V-TYPE-0130' };
      case 'bool': return T.k === 'bool' ? null : { code: 'V-TYPE-0130' };
      case 'text': return T.k === 'text' ? null : { code: 'V-TYPE-0130' };
      case 'enum':
        if (T.k === 'word' || T.k === 'text') { const w = T.k === 'word' ? T.w : T.v; return E.values && w !== undefined && !E.values.includes(w) ? { code: 'V-ENUM-0150' } : null; }
        return T.k === 'enum' ? null : { code: 'V-TYPE-0130' };
      case 'ref': {
        if (exp === 'EQUIP') return T.k === 'ref' && (T.id ? !!O.equip.get(T.id) : !!O.catalog.get((O.parseType(T.type || '') || {}).base || '')) ? null : { code: 'V-TYPE-0130' };
        if (T.k !== 'ref') return { code: 'V-TYPE-0130' };
        if (T.id) return O.conforms(T.id, exp) ? null : { code: 'V-TYPE-0130' };
        if (T.type === exp) return null;
        const a = O.parseType(exp);
        const b = O.parseType(T.type || '');
        return a && b && a.base === b.base && a.arg === b.arg ? null : { code: 'V-TYPE-0130' };
      }
      case 'handle': return T.k === 'handle' && (T.type === exp || exp === 'OP' || T.type === 'OP') ? null : { code: 'V-TYPE-0130' };
      case 'group': return T.k === 'group' ? null : { code: 'V-TYPE-0130' };
      default: return null;
    }
  }

  // ------------------------------------------------------------ authority
  const caps = (t) => (t && t.caps) || [];
  // Note: a member without cap is callable from programming terminals of the device's subsystem; `routine` members also from Ops / Alt Ops.
  function canIssue(term, devId, m) {
    if (!term) return true;
    if (!m || m.kind === 'obs') return true;
    const need = m.cap !== undefined && m.cap !== null ? [].concat(m.cap) : null;
    const role = term.role;
    if (need) {
      if (need.includes('routine') && ['ops', 'altops', 'prog', 'panel', 'lobby'].includes(role)) return true;
      return need.some((c) => caps(term).includes(c));
    }
    if (role !== 'prog') return false;
    const eq = O.equip.get(devId);
    return !eq || !eq.subsystem || caps(term).includes(eq.subsystem);
  }
  function canSee(p, t) {
    if (!t) return true;
    if (t.role === 'prog') return ((p.terminals || []).includes(t.id) || (!!p.subsystem && caps(t).includes(p.subsystem))) && capsCover(p, t);
    if ((p.terminals || []).includes(t.id)) return true;
    if (t.role === 'ops' || t.role === 'altops') return !!p.routine;
    return false;
  }
  // Note: a programming terminal lists a program only when its caps cover every member the active revision issues (drafts never hide a program).
  const coverCache = new Map();
  function capsCover(p, t) {
    const text = activeText(p);
    if (!text) return true;
    const key = t.id + '\u0000' + text;
    let ok = coverCache.get(key);
    if (ok === undefined) {
      ok = !L.validate(text, { terminal: t.id }).diags.some((d) => d.code === 'V-CAP-0160');
      if (coverCache.size > 2000) coverCache.clear();
      coverCache.set(key, ok);
    }
    return ok;
  }
  const canEdit = (p, t) => !t || (t.role === 'prog' && canSee(p, t));
  // Note: G19.4 route of an edit (the Ops tablet at a control); the authority stays the named programming terminal.
  const routeOf = (o) => (o && o.via ? { via: String(o.via), control: o.control ? String(o.control) : null } : null);
  const routeText = (r) => (r ? ' (from the Ops tablet' + (r.control ? ' at ' + r.control : '') + ')' : '');
  function hostAlive(h) {
    if (!h) return true;
    const e = O.entity.get(h);
    if (!e) return true;
    if (e.family === 'equip') return O.equip.alive(h);
    if (e.family === 'terminal') return O.term.alive(h);
    return O.nodeAlive(h);
  }

  // ------------------------------------------------------------ validator
  function memberInfo(devId, refType, member) {
    const eq = O.equip.get(devId);
    if (refType && O.catalog.get(refType)) {
      const iface = eq && eq.interfaces.find((i) => i.code === refType);
      const decl = O.catalog.get(refType, iface ? iface.version : undefined) || O.catalog.get(refType);
      return { decl, m: decl && own(decl.members, member) ? decl.members[member] : null };
    }
    if (!eq) return { decl: null, m: null, noEquip: true };
    for (const i of eq.interfaces) { const d = O.catalog.get(i.code, i.version); if (d && own(d.members, member)) return { decl: d, m: d.members[member] }; }
    const i0 = eq.interfaces[0];
    return { decl: i0 ? O.catalog.get(i0.code, i0.version) : null, m: null };
  }
  const KIND_NAME = { obs: 'an observation', setting: 'a setting', op: 'an operation' };
  function mkV(opts) {
    const term = opts.terminal ? O.term.get(opts.terminal) : null;
    return { term, termId: opts.terminal || null, prog: opts.program ? progs.get(opts.program) || null : null, mode: opts.mode || 'program', diags: [], ast: null, scratch: opts.scratch || null };
  }
  function vpush(V, code, f) {
    const d = vd(code, f);
    if (f && f.decl) { d.manual = manualOf(f.decl) || d.manual; d.docTerminal = docTermOfDecl(f.decl); d.iface = ifaceLabel(f.decl); delete d.decl; }
    if (f && f.mref) { d.refs = uniq([...d.refs, ...[].concat(f.mref)]); delete d.mref; }
    V.diags.push(d);
    return d;
  }
  function resolveV(V, sc, path, at) {
    const parts = path.split('.');
    const s = sc.get(parts[0]);
    if (s && s.kind === 'event') {
      if (parts.length !== 2) { vpush(V, 'V-NAME-0031', Object.assign({ msg: 'event.<field>: the event carries source, time and its payload fields' }, at)); return { kind: 'bad' }; }
      const f = parts[1];
      if (f === 'source' || f === 'name') return { kind: 'value', T: { k: 'text' } };
      if (f === 'time') return { kind: 'value', T: { k: 'num' } };
      const pd = s.fields && own(s.fields, f) ? s.fields[f] : null;
      if (!pd) { vpush(V, 'V-NAME-0031', Object.assign({ msg: `the event carries no field ${f}` + (s.fields && Object.keys(s.fields).length ? '' : ' (it has no payload)') }, at)); return { kind: 'bad' }; }
      return { kind: 'value', T: typeInfo(pd.type || pd.dim, pd.values || pd.enum) };
    }
    if (s) {
      const T = s.T;
      if (T.k === 'ref') {
        if (parts.length === 1) return { kind: 'ref', T, id: s.id || null };
        if (parts.length > 3) { vpush(V, 'V-NAME-0031', Object.assign({ msg: `${path}: too many members` }, at)); return { kind: 'bad' }; }
        const devs = s.devs || (s.id ? [s.id] : []);
        if (s.id && !O.equip.get(s.id)) { vpush(V, 'V-NAME-0031', Object.assign({ msg: `${parts[0]} is ${s.id} (${typeStr(T)}), which has no members` }, at)); return { kind: 'bad' }; }
        return { kind: 'member', devs, refType: T.type || null, member: parts[1], suffix: parts[2] || null, alias: parts[0] };
      }
      if (T.k === 'sample') {
        if (parts.length === 1) return { kind: 'value', T };
        const f = parts[1];
        if (parts.length > 2 || !['quality', 'age', 'source', 'value', 'time'].includes(f)) { vpush(V, 'V-NAME-0031', Object.assign({ msg: `${parts[0]} is a reading; it has quality, age, source, time and value` }, at)); return { kind: 'bad' }; }
        return { kind: 'value', T: sampleFieldT(T, f) };
      }
      if (T.k === 'handle') {
        if (parts.length === 1) return { kind: 'value', T };
        if (parts.length > 2) { vpush(V, 'V-NAME-0031', Object.assign({ msg: `${path}: too many members` }, at)); return { kind: 'bad' }; }
        return { kind: 'handle', T, flag: parts[1], decl: s.decl, m: s.m };
      }
      if (parts.length > 1) { vpush(V, 'V-NAME-0031', Object.assign({ msg: `${parts[0]} (${typeStr(T)}) has no member ${parts[1]}` }, at)); return { kind: 'bad' }; }
      return { kind: 'value', T, id: s.id || null };
    }
    const sp = O.splitPath(path);
    if (sp.entity) {
      const e = O.entity.get(sp.entity);
      if (!sp.member) {
        if (e.family === 'group') { const g = O.equip.group(sp.entity); return { kind: 'ref', T: { k: 'group', type: 'GROUP', of: null, id: sp.entity }, id: sp.entity, devs: g }; }
        return { kind: 'ref', T: { k: 'ref', type: entityTypeStr(sp.entity), id: sp.entity }, id: sp.entity };
      }
      if (e.family !== 'equip') { vpush(V, 'V-NAME-0031', Object.assign({ msg: `${sp.entity} is ${e.family === 'record' ? 'a record' : 'a ' + e.family} and has no member ${sp.member}` }, at)); return { kind: 'bad' }; }
      const mp = sp.member.split('.');
      return { kind: 'member', devs: [sp.entity], refType: null, member: mp[0], suffix: mp[1] || null };
    }
    if (parts.length === 1) return { kind: 'word', T: { k: 'word', w: path } };
    // Note: §12 program state of another installed program: <program name>.<STATE name>.
    const tp = parts.length === 2 ? findProgByName(parts[0], V.prog) : null;
    if (tp) {
      const txt = activeText(tp);
      const tast = txt !== null ? parseCached(txt).ast : null;
      const d = tast ? tast.state.find((x) => x.name === parts[1]) : null;
      if (!d) { vpush(V, 'V-NAME-0031', Object.assign({ msg: `${parts[0]} declares no STATE ${parts[1]}` + (txt === null ? ' (no installed revision)' : '') }, at)); return { kind: 'bad' }; }
      return { kind: 'pstate', prog: tp, name: parts[1], T: typeInfo(d.type), decl: d };
    }
    // Note: an unknown first segment that prefixes no registered ID reads as an undeclared local name.
    const pre = parts[0] + '.';
    const idLike = O.entity.list().some((e) => e.id.startsWith(pre));
    if (idLike) vpush(V, 'V-REF-0101', Object.assign({ msg: `${path} is not registered aboard`, got: path }, at));
    else vpush(V, 'V-NAME-0030', Object.assign({ msg: `${parts[0]} is not declared`, got: parts[0] }, at));
    return { kind: 'bad' };
  }
  function sampleFieldT(T, f) {
    if (f === 'quality') return { k: 'enum', values: QUALS };
    if (f === 'age') return { k: 'qty', dim: 'DURATION' };
    if (f === 'source') return { k: 'text' };
    if (f === 'time') return { k: 'num' };
    return T;
  }
  // Note: checks the member on every bound device; returns {m, decl} of the first or null.
  function requireMember(V, r, kinds, at, usage) {
    if (r.kind === 'bad') return null;
    if (r.kind !== 'member') { vpush(V, 'V-TYPE-0130', Object.assign({ msg: `${usage} needs device.member`, expected: 'device member', got: r.T ? typeStr(r.T) : '?' }, at)); return null; }
    let first = null;
    for (const dev of r.devs) {
      const mi = memberInfo(dev, r.refType, r.member);
      if (mi.noEquip) { vpush(V, 'V-REF-0101', Object.assign({ msg: `${dev} is not registered equipment`, got: dev }, at)); return null; }
      if (!mi.m) { vpush(V, 'V-IF-0110', Object.assign({ member: r.member, decl: mi.decl, msg: `${r.member} is not declared by ${ifaceLabel(mi.decl)} (${dev})` }, at)); return null; }
      if (!kinds.includes(mi.m.kind)) { vpush(V, 'V-IF-0111', Object.assign({ member: r.member, decl: mi.decl, mref: mi.m.refs, msg: `${r.member} is declared by ${ifaceLabel(mi.decl)} as ${KIND_NAME[mi.m.kind] || mi.m.kind}, not ${kinds.map((k) => KIND_NAME[k]).join(' or ')}` }, at)); return null; }
      if (!first) first = { m: mi.m, decl: mi.decl, dev };
    }
    return first;
  }
  function capCheck(V, r, mi, at) {
    if (!V.term || !mi) return;
    for (const dev of r.devs) {
      const m = memberInfo(dev, r.refType, r.member).m || mi.m;
      if (!canIssue(V.term, dev, m)) {
        const need = m.cap ? [].concat(m.cap).join('/') : (O.equip.get(dev) || {}).subsystem || 'specialist';
        vpush(V, V.mode === 'command' ? 'R-CAP-0003' : 'V-CAP-0160', Object.assign({ member: r.member, decl: mi.decl, msg: `${V.term.label || V.term.id} has no ${need} authority for ${r.member} on ${dev}` }, at));
        return;
      }
    }
  }
  function typeOf(V, sc, e, at) {
    if (!e) return { k: 'any' };
    switch (e.t) {
      case 'num': return { k: 'num', int: Number.isInteger(e.v) };
      case 'qty': return e.dim ? { k: 'qty', dim: e.dim } : (vpush(V, 'V-QTY-0010', Object.assign({ msg: 'unknown unit ' + e.unit }, at)), { k: 'any' });
      case 'str': return { k: 'text', v: e.v };
      case 'bool': return { k: 'bool' };
      case 'time': return { k: 'time' };
      case 'par': return typeOf(V, sc, e.a, at);
      case 'neg': { const t = unwrapT(typeOf(V, sc, e.a, at)); if (!['qty', 'num', 'any'].includes(t.k)) vpush(V, 'V-TYPE-0130', Object.assign({ msg: 'minus needs a number or quantity', got: typeStr(t) }, at)); return t; }
      case 'not': { boolCheck(V, typeOf(V, sc, e.a, at), at, 'NOT'); return { k: 'bool' }; }
      case 'name': {
        const r = resolveV(V, sc, e.path, at);
        if (r.kind === 'member') {
          const mi = requireMember(V, r, ['obs', 'setting'], at, e.path);
          if (!mi) return { k: 'any' };
          const mt = typeInfo(mi.m.type || mi.m.dim, mi.m.values || mi.m.enum);
          if (r.suffix) {
            if (!['quality', 'age', 'source', 'value', 'time'].includes(r.suffix)) { vpush(V, 'V-NAME-0031', Object.assign({ msg: `${e.path}: a reading has quality, age, source, time and value` }, at)); return { k: 'any' }; }
            return sampleFieldT({ k: 'sample', of: mt }, r.suffix);
          }
          return { k: 'sample', of: mt };
        }
        if (r.kind === 'handle') {
          if (r.flag === 'status') return { k: 'text' };
          if (r.flag === 'progress') return { k: 'num' };
          if (r.flag === 'result') return { k: 'any' };
          return { k: 'bool' };
        }
        if (r.kind === 'bad') return { k: 'any' };
        return r.T;
      }
      case 'fn': {
        const ts = e.args.map((a) => unwrapT(typeOf(V, sc, a, at)));
        const known = ts.filter((t) => t.k !== 'any');
        for (const t of known) if (t.k === 'word') { vpush(V, 'V-NAME-0030', Object.assign({ msg: `${t.w} is not declared`, got: t.w }, at)); return { k: 'any' }; }
        const bad = known.find((t) => t.k !== 'num' && t.k !== 'qty');
        if (bad) { vpush(V, 'V-FN-0145', Object.assign({ msg: `${e.name} needs numbers or quantities, got ${typeStr(bad)}`, got: typeStr(bad) }, at)); return { k: 'any' }; }
        if (!known.length) return { k: 'any' };
        const t0 = known[0];
        for (const t of known) {
          if (t.k !== t0.k) { vpush(V, 'V-QTY-0010', Object.assign({ msg: `${e.name} mixes a quantity with a number that has no unit`, expected: typeStr(t0), got: typeStr(t) }, at)); return { k: 'any' }; }
          if (t.k === 'qty' && t.dim !== t0.dim) { vpush(V, 'V-DIM-0140', Object.assign({ msg: `${e.name} mixes ${t0.dim} with ${t.dim}`, expected: t0.dim, got: t.dim }, at)); return { k: 'any' }; }
        }
        return t0.k === 'num' ? { k: 'num', int: known.every((t) => t.int) && known.length === ts.length } : t0;
      }
      case 'bin': {
        if (e.op === 'AND' || e.op === 'OR') { boolCheck(V, typeOf(V, sc, e.a, at), at, e.op); boolCheck(V, typeOf(V, sc, e.b, at), at, e.op); return { k: 'bool' }; }
        const a = unwrapT(typeOf(V, sc, e.a, at));
        const b = unwrapT(typeOf(V, sc, e.b, at));
        if (CMP.has(e.op)) { cmpCheck(V, a, b, e.op, at); return { k: 'bool' }; }
        return arithT(V, a, b, e.op, at);
      }
      default: return { k: 'any' };
    }
  }
  function boolCheck(V, T0, at, what) {
    const T = unwrapT(T0);
    if (T.k === 'bool' || T.k === 'any') return;
    if (T.k === 'word') { vpush(V, 'V-NAME-0030', Object.assign({ msg: `${T.w} is not declared`, got: T.w }, at)); return; }
    vpush(V, 'V-TYPE-0130', Object.assign({ msg: `${what} needs TRUE/FALSE`, expected: 'BOOL', got: typeStr(T) }, at));
  }
  function cmpCheck(V, a, b, op, at) {
    if (a.k === 'any' || b.k === 'any') return;
    const ord = !['=', '<>'].includes(op);
    if (a.k === 'word' || b.k === 'word') {
      const w = a.k === 'word' ? a : b;
      const o = a.k === 'word' ? b : a;
      if (o.k === 'enum' && !ord) { if (o.values && !o.values.includes(w.w)) vpush(V, 'V-ENUM-0150', Object.assign({ msg: `${w.w} is not a declared value`, got: w.w }, at)); return; }
      if (o.k === 'text' && !ord) return;
      vpush(V, 'V-NAME-0030', Object.assign({ msg: `${w.w} is not declared`, got: w.w }, at));
      return;
    }
    if (a.k === 'qty' || b.k === 'qty') {
      if (a.k === 'qty' && b.k === 'qty') { if (a.dim !== b.dim) vpush(V, 'V-DIM-0140', Object.assign({ msg: `comparing ${a.dim} with ${b.dim}`, expected: a.dim, got: b.dim }, at)); return; }
      if (a.k === 'num' || b.k === 'num') { vpush(V, 'V-QTY-0010', Object.assign({ msg: 'a quantity is compared with a number that has no unit', expected: a.k === 'qty' ? a.dim : b.dim, got: 'number' }, at)); return; }
      vpush(V, 'V-TYPE-0130', Object.assign({ msg: `comparing ${typeStr(a)} with ${typeStr(b)}`, expected: typeStr(a), got: typeStr(b) }, at));
      return;
    }
    const txt = (t) => t.k === 'text' || t.k === 'enum';
    if (a.k === 'num' && b.k === 'num') return;
    if (!ord && ((txt(a) && txt(b)) || (a.k === 'bool' && b.k === 'bool') || (a.k === 'ref' && b.k === 'ref'))) {
      if (a.k === 'enum' && b.k === 'text' && a.values && b.v !== undefined && !a.values.includes(b.v)) vpush(V, 'V-ENUM-0150', Object.assign({ msg: `"${b.v}" is not a declared value`, got: b.v }, at));
      if (b.k === 'enum' && a.k === 'text' && b.values && a.v !== undefined && !b.values.includes(a.v)) vpush(V, 'V-ENUM-0150', Object.assign({ msg: `"${a.v}" is not a declared value`, got: a.v }, at));
      return;
    }
    vpush(V, 'V-TYPE-0130', Object.assign({ msg: `${op} cannot compare ${typeStr(a)} with ${typeStr(b)}`, expected: typeStr(a), got: typeStr(b) }, at));
  }
  function arithT(V, a, b, op, at) {
    if (a.k === 'any' || b.k === 'any') return { k: 'any' };
    for (const x of [a, b]) if (x.k === 'word') { vpush(V, 'V-NAME-0030', Object.assign({ msg: `${x.w} is not declared`, got: x.w }, at)); return { k: 'any' }; }
    if (a.k === 'num' && b.k === 'num') return { k: 'num', int: a.int && b.int && op !== '/' };
    if (op === '+' || op === '-') {
      if (a.k === 'qty' && b.k === 'qty') { if (a.dim !== b.dim) vpush(V, 'V-DIM-0140', Object.assign({ msg: `${a.dim} ${op} ${b.dim}`, expected: a.dim, got: b.dim }, at)); return a; }
      if ((a.k === 'qty' && b.k === 'num') || (a.k === 'num' && b.k === 'qty')) { vpush(V, 'V-QTY-0010', Object.assign({ msg: 'a number without unit is added to a quantity' }, at)); return { k: 'any' }; }
    } else {
      if (a.k === 'qty' && b.k === 'num') return a;
      if (op === '*' && a.k === 'num' && b.k === 'qty') return b;
      if (op === '/' && a.k === 'qty' && b.k === 'qty' && a.dim === b.dim) return { k: 'num' };
    }
    vpush(V, 'V-TYPE-0130', Object.assign({ msg: `${typeStr(a)} ${op} ${typeStr(b)} is not defined`, got: typeStr(b) }, at));
    return { k: 'any' };
  }
  // Note: name → program cache for run-time program-state paths (rebuilt after any install, create or restore).
  let nameIx = null;
  function progNamed(name, near) {
    if (near) return findProgByName(name, near);
    if (!nameIx) { nameIx = new Map(); for (const p of progs.values()) if (!nameIx.has(p.name)) nameIx.set(p.name, findProgByName(p.name)); }
    return nameIx.get(name) || null;
  }
  // Note: a program-state write from another program: typed by the receiver's STATE declaration, never an equipment operation.
  function pstateSet(x, tp, name, v0) {
    const v = v0 && v0.sample ? use(x, v0) : v0;
    if (!own(tp.state, name)) throw rtErr('R-NAME-0001', `${tp.name}.${name} is not program state of r${tp.activeRev}`);
    const T = typeInfo(tp.stateTypes[name]);
    const cur = tp.state[name];
    if (T.k === 'qty' && !(O.isQty(v) && v.q === T.dim)) throw rtErr('R-DIM-0010', `${tp.name}.${name} is ${T.dim}; got ${fmtVal(v)}`);
    if ((T.k === 'bool' && typeof v !== 'boolean') || (T.k === 'num' && typeof v !== 'number') || (T.k === 'text' && typeof v !== 'string')) throw rtErr('R-TYPE-0001', `${tp.name}.${name} is ${tp.stateTypes[name]}; got ${fmtVal(v)}`);
    tp.state[name] = v;
    if (cur !== v) emit('pstate', tp.id, { name });
    return v;
  }
  // Note: name → programs in insertion order; one table walk per mutation of progs instead of one per lookup (P.get was O(N^2)).
  let nameAll = null;
  function findProgByName(name, near) {
    if (!nameAll) { nameAll = new Map(); for (const p of progs.values()) { const l = nameAll.get(p.name); if (l) l.push(p); else nameAll.set(p.name, [p]); } }
    const list = nameAll.get(name);
    let best = null;
    if (list) for (const p of list) if (!best || (near && p.host === near.host && best.host !== near.host)) best = p;
    return best;
  }
  // Note: nested RUN depth of a procedure through active revisions; Infinity on a cycle.
  function callDepth(name, seen) {
    if (seen.has(name)) return Infinity;
    const p = findProgByName(name);
    if (!p || p.activeRev === null) return 0;
    const r = activeText(p);
    if (r === null) return 0;
    const ast = parseCached(r).ast;
    const s2 = new Set(seen); s2.add(name);
    let d = 0;
    walkSteps(ast.steps, (n) => { if (n.op === 'RUN') d = Math.max(d, 1 + callDepth(n.name, s2)); });
    return d;
  }
  function vDecls(V, ast, sc) {
    const all = [...ast.settings.map((d) => ['setting', d]), ...ast.state.map((d) => ['state', d])];
    if (ast.settings.length > LIM.settings) vpush(V, 'V-LIM-0170', { line: ast.settings[LIM.settings].line, msg: `more than ${LIM.settings} settings` });
    if (ast.state.length > LIM.state) vpush(V, 'V-LIM-0170', { line: ast.state[LIM.state].line, msg: `more than ${LIM.state} state values` });
    for (const [kind, d] of all) {
      const at = { line: d.line, setting: d.name };
      if (sc.has(d.name)) vpush(V, 'V-DECL-0020', Object.assign({ msg: `${d.name} is declared twice` }, at));
      if (!knownType(d.type)) { vpush(V, 'V-DECL-0021', Object.assign({ msg: `${d.type} is not a known type`, got: d.type }, at)); sc.set(d.name, { kind, T: { k: 'any' }, decl: d }); continue; }
      const T = typeInfo(d.type);
      const s = { kind, T, decl: d };
      const decl = O.catalog.get((O.parseType(d.type) || {}).base || '');
      if (d.value) {
        if (T.k === 'ref' || T.k === 'group') {
          if (d.value.t !== 'name') vpush(V, 'V-DECL-0022', Object.assign({ msg: `${d.name} needs a registered ID`, expected: d.type, got: exprText(d.value) }, at));
          else {
            const id = d.value.path;
            const e = O.entity.get(id);
            if (!e) vpush(V, 'V-REF-0101', Object.assign({ msg: `${id} is not registered aboard`, expected: d.type, got: id, decl }, at));
            else if (T.k === 'group') {
              if (e.family !== 'group') vpush(V, 'V-REF-0102', Object.assign({ msg: `${id} is not a group`, expected: d.type, got: entityTypeStr(id) }, at));
              else {
                const items = O.equip.group(id);
                const bad = T.of ? items.filter((x) => !O.conforms(x, T.of)) : [];
                if (bad.length) vpush(V, 'V-REF-0102', Object.assign({ msg: `${bad[0]} in ${id} does not declare ${T.of}`, expected: T.of, got: entityTypeStr(bad[0]) }, at));
                s.id = id; s.T = Object.assign({}, T, { id });
              }
            } else if (d.type === 'EQUIP' ? !O.equip.get(id) : !O.conforms(id, d.type)) {
              vpush(V, 'V-REF-0102', Object.assign({ msg: `${id} is declared ${entityTypeStr(id)}, not ${d.type}`, expected: d.type, got: entityTypeStr(id), decl }, at));
            } else { s.id = id; s.T = Object.assign({}, T, { id }); }
          }
        } else if (T.k === 'handle') { if (!(kind === 'setting' && d.value.t === 'name' && d.value.path === 'NONE')) vpush(V, 'V-DECL-0022', Object.assign({ msg: 'operation handles come from RESULT or from a binding operand (declare the setting = NONE)', expected: d.type }, at)); }
        else {
          const lt = typeOf(V, new Map(), d.value, at);
          const x = assignable(d.type, null, lt);
          if (x) vpush(V, x.code === 'V-TYPE-0130' || x.code === 'V-NAME-0030' ? 'V-DECL-0022' : x.code, Object.assign({ msg: `${d.name} is ${d.type}; ${exprText(d.value)} is ${typeStr(lt)}`, expected: d.type, got: typeStr(lt) }, at));
        }
      }
      sc.set(d.name, s);
    }
  }
  function define(V, sc, name, T, at, extra) {
    const s = sc.get(name);
    if (s && (s.kind === 'setting' || s.kind === 'state' || s.kind === 'each')) { vpush(V, 'V-DECL-0020', Object.assign({ msg: `${name} is a ${s.kind === 'each' ? 'group member' : s.kind} and cannot receive a ${extra && extra.what ? extra.what : 'value'}` }, at)); return; }
    sc.set(name, Object.assign({ kind: 'local', T }, extra || {}));
  }
  function vSteps(V, sc, list, ast) {
    for (const n of list) {
      const at = { line: n.line, step: n.step };
      if (ast && ast.kind === 'controller' && (n.op === 'WAIT' || n.op === 'RUN' || n.op === 'INSPECT')) vpush(V, 'V-CTL-0210', Object.assign({ msg: `${n.op} is not available in a CONTROLLER; its steps run once per period` }, at));
      switch (n.op) {
        case 'INSPECT': {
          const r = resolveV(V, sc, n.target.path, at);
          const ok = (r.kind === 'ref' && r.id && O.equip.get(r.id)) || (r.kind === 'ref' && !r.id && r.T.k === 'ref' && O.catalog.get((O.parseType(r.T.type || '') || {}).base || '')) || r.kind === 'bad';
          if (!ok) vpush(V, 'V-TYPE-0130', Object.assign({ msg: 'INSPECT needs equipment', expected: 'equipment', got: r.T ? typeStr(r.T) : '?' }, at));
          break;
        }
        case 'READ': {
          const r = resolveV(V, sc, n.target.path, at);
          if (r.kind === 'pstate') { if (!n.into) vpush(V, 'V-SYN-0004', Object.assign({ msg: 'READ needs INTO name' }, at)); else define(V, sc, n.into, r.T, at, { what: 'reading' }); break; }
          if (r.suffix) vpush(V, 'V-SYN-0004', Object.assign({ msg: 'READ takes device.field' }, at));
          const mi = requireMember(V, r, ['obs', 'setting'], at, 'READ');
          if (!n.into) vpush(V, 'V-SYN-0004', Object.assign({ msg: 'READ needs INTO name' }, at));
          else define(V, sc, n.into, { k: 'sample', of: mi ? typeInfo(mi.m.type || mi.m.dim, mi.m.values || mi.m.enum) : { k: 'any' } }, at, { what: 'reading' });
          break;
        }
        case 'SET': {
          const r = resolveV(V, sc, n.target.path, at);
          if (r.kind === 'pstate') {
            if (!n.value) vpush(V, 'V-SYN-0004', Object.assign({ msg: 'SET needs VALUE' }, at));
            else { const vt = typeOf(V, sc, n.value, at); const x = assignable(r.decl.type, null, vt); if (x) vpush(V, x.code, Object.assign({ expected: r.decl.type, got: typeStr(vt), msg: `${n.target.path} is ${r.decl.type}; ${exprText(n.value)} is ${typeStr(vt)}` }, at)); }
            if (V.term && !canEdit(r.prog, V.term)) vpush(V, 'V-CAP-0160', Object.assign({ msg: `${V.term.label || V.term.id} has no authority over the program state of ${r.prog.name}` }, at));
            if (n.result) vpush(V, 'V-SYN-0004', Object.assign({ msg: 'program state writes return no operation handle' }, at));
            break;
          }
          const mi = requireMember(V, r, ['setting'], at, 'SET');
          if (!n.value) vpush(V, 'V-SYN-0004', Object.assign({ msg: 'SET needs VALUE' }, at));
          else {
            const vt = typeOf(V, sc, n.value, at);
            if (mi) {
              const x = assignable(mi.m.type || mi.m.dim, mi.m.values || mi.m.enum, vt);
              if (x) vpush(V, x.code, Object.assign({ member: r.member, decl: mi.decl, mref: mi.m.refs, expected: mi.m.type || mi.m.dim || 'ENUM', got: typeStr(vt), msg: `${r.member} is ${mi.m.type || mi.m.dim || 'ENUM'}; ${exprText(n.value)} is ${typeStr(vt)}` }, at));
              capCheck(V, r, mi, at);
            }
          }
          if (n.result) define(V, sc, n.result, { k: 'handle', type: 'OP<SET>' }, at, { what: 'handle' });
          break;
        }
        case 'CALL': {
          const r = resolveV(V, sc, n.target.path, at);
          if (r.suffix) vpush(V, 'V-SYN-0004', Object.assign({ msg: 'an operation is written alias.operation' }, at));
          const mi = requireMember(V, r, ['op'], at, 'an operation');
          if (mi) {
            const params = mi.m.params || {};
            const seen = new Set();
            let unknown = 0;
            for (const a of n.args) {
              const aat = { line: a.line, step: n.step };
              const p = own(params, a.name) ? params[a.name] : null;
              if (seen.has(a.name)) vpush(V, 'V-ARG-0121', Object.assign({ arg: a.name, member: r.member, decl: mi.decl, msg: `${a.name} is supplied twice` }, aat));
              seen.add(a.name);
              const vt = typeOf(V, sc, a.value, aat);
              if (!p) { unknown++; vpush(V, 'V-ARG-0120', Object.assign({ arg: a.name, member: r.member, decl: mi.decl, mref: mi.m.refs, got: a.name, msg: `${r.member} (${ifaceLabel(mi.decl)}) declares no parameter "${a.name}"` }, aat)); continue; }
              const x = assignable(p.type || p.dim, p.values || p.enum, vt);
              if (x) vpush(V, x.code, Object.assign({ arg: a.name, member: r.member, decl: mi.decl, mref: mi.m.refs, expected: p.type || p.dim || 'ENUM', got: typeStr(vt), msg: `${a.name} of ${r.member} is ${p.type || p.dim || 'ENUM'}; ${exprText(a.value)} is ${typeStr(vt)}` }, aat));
            }
            const missing = Object.values(params).filter((p) => isRequired(p) && !seen.has(p.name));
            if (missing.length) {
              // Note: when an unknown argument is present, missing names are not printed (no suggestions, spec §5).
              const names = unknown ? null : missing.map((p) => p.name).join(', ');
              vpush(V, 'V-ARG-0122', Object.assign({ member: r.member, decl: mi.decl, mref: mi.m.refs, arg: names && missing.length === 1 ? names : undefined, msg: names ? `${r.member} requires ${names}` : `${missing.length} required parameter${missing.length > 1 ? 's' : ''} of ${r.member} not supplied` }, at));
            }
            capCheck(V, r, mi, at);
          } else for (const a of n.args) typeOf(V, sc, a.value, { line: a.line, step: n.step });
          if (n.result) define(V, sc, n.result, { k: 'handle', type: mi && mi.m.result ? mi.m.result : 'OP' }, at, { what: 'handle', m: mi ? mi.m : null, decl: mi ? mi.decl : null });
          break;
        }
        case 'WAIT': {
          if (n.mode === 'until') boolCheck(V, typeOf(V, sc, n.cond, at), at, 'WAIT UNTIL');
          else {
            const e = n.expr;
            const parts = e.t === 'name' ? e.path.split('.') : [];
            const s = parts.length ? sc.get(parts[0]) : null;
            if (s && s.T.k === 'handle') {
              if (parts.length !== 2) vpush(V, 'V-SYN-0004', Object.assign({ msg: 'WAIT handle.flag' }, at));
              else if (s.m && Array.isArray(s.m.flags) && !['done', 'failed'].includes(parts[1]) && !s.m.flags.includes(parts[1])) vpush(V, 'V-NAME-0031', Object.assign({ member: parts[1], decl: s.decl, msg: `${s.T.type} reports no flag ${parts[1]}` }, at));
            } else {
              const t = unwrapT(typeOf(V, sc, e, at));
              if (!(t.k === 'qty' && t.dim === 'DURATION') && t.k !== 'any') {
                if (e.t === 'name' && parts.length === 2 && !s && !O.splitPath(e.path).entity) { /* already reported by resolve */ }
                else vpush(V, t.k === 'qty' ? 'V-DIM-0140' : t.k === 'num' ? 'V-QTY-0010' : 'V-TYPE-0130', Object.assign({ msg: 'WAIT needs handle.flag, a DURATION or UNTIL condition', expected: 'OP handle flag or DURATION', got: typeStr(t) }, at));
              }
            }
          }
          if (n.timeout) {
            const tt = unwrapT(typeOf(V, sc, n.timeout, at));
            if (!(tt.k === 'qty' && tt.dim === 'DURATION') && tt.k !== 'any') vpush(V, tt.k === 'qty' ? 'V-DIM-0140' : tt.k === 'num' ? 'V-QTY-0010' : tt.k === 'word' ? 'V-NAME-0030' : 'V-TYPE-0130', Object.assign({ msg: `TIMEOUT needs a DURATION; ${exprText(n.timeout)} is ${typeStr(tt)}`, expected: 'DURATION', got: typeStr(tt) }, at));
          }
          break;
        }
        case 'RUN': {
          const target = findProgByName(n.name, V.prog);
          if (ast && n.name === ast.name) vpush(V, 'V-LIM-0170', Object.assign({ msg: `${n.name} calls itself` }, at));
          else if (!target || target.kind !== 'procedure' || target.activeRev === null) vpush(V, 'V-RUN-0180', Object.assign({ msg: `no installed procedure "${n.name}" with an active revision`, got: n.name }, at));
          else {
            const d = 1 + callDepth(n.name, new Set(ast && ast.name ? [ast.name] : []));
            if (d > LIM.runDepth) vpush(V, 'V-LIM-0170', Object.assign({ msg: d === Infinity ? `RUN ${n.name} leads back to this procedure` : `RUN nesting ${d} exceeds ${LIM.runDepth}` }, at));
            if (V.mode === 'command' && V.term && !canSee(target, V.term)) vpush(V, 'R-CAP-0003', Object.assign({ msg: `${n.name} is not available at ${V.term.label || V.term.id}` }, at));
            vEntryArgs(V, sc, n.args || [], target, null, n.step);
          }
          break;
        }
        case 'IF':
          boolCheck(V, typeOf(V, sc, n.cond, at), at, 'IF');
          vSteps(V, sc, n.then, ast);
          if (n.else) vSteps(V, sc, n.else, ast);
          break;
        case 'EACH': {
          const r = resolveV(V, sc, n.group.path, at);
          let gid = null;
          let of = null;
          if (r.kind === 'ref' && r.T.k === 'group') { gid = r.T.id || r.id; of = r.T.of; }
          else if (r.kind === 'value' && r.T.k === 'group') { gid = r.T.id; of = r.T.of; }
          else if (r.kind === 'member') {
            // Note: a device observation of type GROUP<X> names an installed group (installation data); its members are known at run time.
            const mi = requireMember(V, r, ['obs', 'setting'], at, 'EACH');
            const ty = mi ? String(mi.m.type || '') : '';
            if (mi && !/^GROUP\b/.test(ty)) vpush(V, 'V-TYPE-0130', Object.assign({ msg: `EACH needs a device group; ${r.member} is ${ty || 'not a group'}`, expected: 'GROUP', got: ty }, at));
            of = mi ? (O.parseType(ty) || {}).arg || null : null;
          }
          else if (r.kind !== 'bad') vpush(V, 'V-TYPE-0130', Object.assign({ msg: 'EACH needs a device group', expected: 'GROUP', got: r.T ? typeStr(r.T) : '?' }, at));
          const items = gid ? O.equip.group(gid) : [];
          if (items.length > LIM.each) vpush(V, 'V-LIM-0170', Object.assign({ msg: `${gid} has ${items.length} members; EACH accepts ${LIM.each}` }, at));
          const prev = sc.get(n.var);
          if (prev) vpush(V, 'V-DECL-0020', Object.assign({ msg: `${n.var} is already declared` }, at));
          sc.set(n.var, { kind: 'each', T: { k: 'ref', type: of }, devs: items });
          sc.set('__each_' + n.var, { kind: 'marker', T: { k: 'any' } });
          vSteps(V, sc, n.body, ast);
          sc.delete('__each_' + n.var);
          if (prev) sc.set(n.var, prev); else sc.delete(n.var);
          break;
        }
        case 'REPORT': {
          if (!O.diag.get(n.code)) vpush(V, 'V-REF-0101', Object.assign({ msg: `${n.code} is not a catalogued diagnostic`, got: n.code }, at));
          for (const a of n.args || []) {
            const aat = { line: a.line, step: n.step, arg: a.name };
            const vt = unwrapT(typeOf(V, sc, a.value, aat));
            if (a.name === 'device') { if (!(vt.k === 'ref' || vt.k === 'any' || vt.k === 'text')) vpush(V, 'V-TYPE-0130', Object.assign({ msg: 'device names equipment', expected: 'equipment', got: typeStr(vt) }, aat)); }
            else if (a.name === 'detail') { if (vt.k === 'word') vpush(V, 'V-NAME-0030', Object.assign({ msg: `${vt.w} is not declared`, got: vt.w }, aat)); }
            else vpush(V, 'V-ARG-0120', Object.assign({ got: a.name, msg: `REPORT takes device and detail, not "${a.name}"` }, aat));
          }
          break;
        }
        case 'LOG': for (const x of n.parts) { const t = typeOf(V, sc, x, at); if (t.k === 'word') vpush(V, 'V-NAME-0030', Object.assign({ msg: `${t.w} is not declared`, got: t.w }, at)); } break;
        case 'LET': {
          const vt = typeOf(V, sc, n.value, at);
          if (vt.k === 'word') { vpush(V, 'V-NAME-0030', Object.assign({ msg: `${vt.w} is not declared`, got: vt.w }, at)); break; }
          const s = sc.get(n.name);
          if (s && s.kind === 'state') { const x = assignable(s.decl.type, null, vt); if (x) vpush(V, x.code, Object.assign({ msg: `${n.name} is ${s.decl.type}; the value is ${typeStr(vt)}`, expected: s.decl.type, got: typeStr(vt) }, at)); }
          else define(V, sc, n.name, vt, at, { what: 'LET value' });
          break;
        }
        default: break;
      }
      if (n.op === 'IF' || n.op === 'EACH') { if ((n.depth || 0) + 1 > LIM.depth) vpush(V, 'V-LIM-0170', Object.assign({ msg: `nesting deeper than ${LIM.depth}` }, at)); }
    }
  }
  function vTrigger(V, ast, sc) {
    const T = ast.trigger;
    if (ast.kind !== 'rule') { if (T) vpush(V, 'V-RULE-0190', { line: T.line, msg: `a ${ast.kind.toUpperCase()} has no trigger; use RULE (or ON lines)` }); return; }
    if (!T || (!T.when && !T.every && !T.at && !T.on)) { vpush(V, 'V-RULE-0190', { line: ast.line, msg: 'RULE needs WHEN, ON, EVERY or AT' }); return; }
    if (T.on) vOn(V, T.on, ast);
    const dur = (e, line, what) => { const t = unwrapT(typeOf(V, sc, e, { line })); if (!(t.k === 'qty' && t.dim === 'DURATION') && t.k !== 'any') vpush(V, t.k === 'qty' ? 'V-DIM-0140' : t.k === 'num' ? 'V-QTY-0010' : 'V-TYPE-0130', { line, msg: `${what} needs a DURATION`, expected: 'DURATION', got: typeStr(t) }); };
    if (T.when) { if (T.when.cond) boolCheck(V, typeOf(V, sc, T.when.cond, { line: T.when.line }), { line: T.when.line }, 'WHEN'); if (T.when.for) dur(T.when.for, T.when.line, 'FOR'); }
    if (T.every) {
      dur(T.every, T.everyLine, 'EVERY');
      if (T.every.t === 'qty' && T.every.dim === 'DURATION' && O.qty('DURATION', T.every.num, T.every.unit).v < 1) vpush(V, 'V-LIM-0170', { line: T.everyLine, msg: 'EVERY shorter than 1 s' });
    }
    if (T.at && (T.at.h > 23 || T.at.mi > 59)) vpush(V, 'V-RULE-0190', { line: T.at.line, msg: `AT ${T.at.raw} is not a ship time` });
    if (T.rearm) {
      if (T.rearm.after) dur(T.rearm.after, T.rearm.line, 'REARM AFTER');
      else { const rt = unwrapT(typeOf(V, sc, T.rearm.cond, { line: T.rearm.line })); if (!(rt.k === 'qty' && rt.dim === 'DURATION')) boolCheck(V, rt, { line: T.rearm.line }, 'REARM'); }
      if (!T.when && !T.on) vpush(V, 'V-RULE-0190', { line: T.rearm.line, msg: 'REARM belongs to a WHEN or ON trigger' });
    }
    if (T.mode && !T.when) vpush(V, 'V-RULE-0190', { line: T.modeLine, msg: `${T.mode.toUpperCase()} qualifies a WHEN trigger` });
  }
  // Note: operands of a binding or RUN override SETTINGS of the receiving procedure (its entry-point contract); types come from those declarations.
  function vEntryArgs(V, sc, args, target, targetAst, step) {
    const tast = targetAst || (target ? (() => { const tx = activeText(target); return tx !== null ? parseCached(tx).ast : null; })() : null);
    const decls = tast ? tast.settings : [];
    const seen = new Set();
    for (const a of args) {
      const aat = { line: a.line, step, arg: a.name };
      if (seen.has(a.name)) vpush(V, 'V-ARG-0121', Object.assign({ msg: `${a.name} is supplied twice` }, aat));
      seen.add(a.name);
      const vt = typeOf(V, sc, a.value, aat);
      const d = decls.find((x) => x.name === a.name);
      if (!d) { vpush(V, 'V-ARG-0125', Object.assign({ got: a.name, msg: `${tast ? tast.name : 'the receiver'} declares no setting "${a.name}"` }, aat)); continue; }
      if (!knownType(d.type)) continue;
      const dk = typeInfo(d.type).k;
      // Note: event payload ids (TEXT) may bind a handle or reference setting; conformance is checked when the run starts.
      if ((dk === 'handle' || dk === 'ref' || dk === 'group') && unwrapT(vt).k === 'text') continue;
      const x = assignable(d.type, null, vt);
      if (x) vpush(V, x.code === 'V-NAME-0030' ? 'V-TYPE-0130' : x.code, Object.assign({ expected: d.type, got: typeStr(vt), msg: `${a.name} of ${tast.name} is ${d.type}; ${exprText(a.value)} is ${typeStr(vt)}` }, aat));
    }
  }
  // Note: payload declaration of (source, event): control events from the catalogue, DONE/FAILED of operations, STARTUP of equipment.
  const OP_EVENT_FIELDS = { op: { type: 'TEXT' }, status: { type: 'TEXT' }, code: { type: 'TEXT' }, member: { type: 'TEXT' } };
  function eventDeclOf(src, ev) {
    const sp = O.splitPath(src);
    if (!sp.entity) return { code: 'V-REF-0101', msg: `${src} is not registered aboard` };
    const e = O.entity.get(sp.entity);
    if (e.family !== 'equip') return { code: 'V-REF-0102', msg: `${sp.entity} is ${e.family === 'record' ? 'a record' : 'a ' + e.family}; events come from equipment and controls` };
    if (ev === 'DONE' || ev === 'FAILED') {
      if (sp.member) {
        const mi = memberInfo(sp.entity, null, sp.member.split('.')[0]);
        if (!mi.m) return { code: 'V-IF-0110', msg: `${sp.member} is not declared by ${ifaceLabel(mi.decl)} (${sp.entity})`, decl: mi.decl };
        if (mi.m.kind !== 'op') return { code: 'V-IF-0111', msg: `${sp.member} is ${KIND_NAME[mi.m.kind] || mi.m.kind}; only operations report ${ev}`, decl: mi.decl };
      }
      return { fields: OP_EVENT_FIELDS, kind: 'op', device: sp.entity, member: sp.member || null };
    }
    if (sp.member) return { code: 'V-EVT-0200', msg: `no registered control ${src}; ${ev} comes from a control or equipment, not from member ${sp.member} of ${sp.entity} (operations report DONE and FAILED)` };
    if (ev === 'STARTUP') return { fields: {}, kind: 'startup', device: sp.entity };
    const mi = memberInfo(sp.entity, null, ev);
    if (!mi.m || mi.m.kind !== 'event') return { code: 'V-EVT-0200', msg: `${sp.entity} (${ifaceLabel(mi.decl)}) declares no event ${ev}`, decl: mi.decl };
    return { fields: mi.m.params || {}, kind: 'control', device: sp.entity, decl: mi.decl };
  }
  function vOn(V, on, ast) {
    const at = { line: on.line };
    if (!on.source || !on.event) { vpush(V, 'V-BIND-0201', Object.assign({ msg: 'ON source EVENT missing' }, at)); return; }
    if (!on.target && !on.rule) vpush(V, 'V-BIND-0201', Object.assign({ msg: 'RUN entry point missing' }, at));
    let ed;
    if (on.group) {
      const ge = O.entity.get(on.source);
      if (!ge || ge.family !== 'group') ed = { code: ge ? 'V-REF-0102' : 'V-REF-0101', msg: `${on.source} is not a registered group` };
      else {
        const items = O.equip.group(on.source);
        ed = items.length ? null : { code: 'V-REF-0101', msg: `${on.source} has no members` };
        for (const it of items) { const e1 = eventDeclOf(it, on.event); if (e1.code) { ed = e1; break; } if (!ed) ed = e1; }
      }
    } else ed = eventDeclOf(on.source, on.event);
    if (ed.code) vpush(V, ed.code, Object.assign({ msg: ed.msg, got: on.source + ' ' + on.event, decl: ed.decl }, at));
    if (on.rule) return;
    if (!on.target) return;
    // Note: an ON line in a procedure's own source may name that procedure (its settings are this draft's).
    const self = ast.kind === 'procedure' && on.target === ast.name;
    const target = self ? V.prog || null : findProgByName(on.target, V.prog);
    const tAst = self ? ast : null;
    if (!self && (!target || target.kind !== 'procedure' || target.activeRev === null)) { vpush(V, 'V-RUN-0180', Object.assign({ msg: `no installed procedure "${on.target}" with an active revision`, got: on.target, line: on.targetLine || on.line }, at)); return; }
    if (V.term && target && !target.routine && !canEdit(target, V.term)) vpush(V, 'V-CAP-0160', Object.assign({ msg: `${V.term.label || V.term.id} has no authority to bind ${on.target} (${target.subsystem || 'another subsystem'})` }, at));
    const evs = { kind: 'event', T: { k: 'any' }, fields: ed.fields || {} };
    const sc = new Map([['event', evs], ['EVENT', evs]]);
    vEntryArgs(V, sc, on.args || [], target, tAst, null);
  }
  function validateAst(V, parsed) {
    const ast = parsed.ast;
    V.ast = ast;
    V.diags.push(...parsed.diags);
    if (!ast.kind) return;
    if (ast.count > LIM.steps) vpush(V, 'V-LIM-0170', { line: ast.line, msg: `${ast.count} instructions; the interpreter accepts ${LIM.steps}` });
    if (ast.maxDepth > LIM.depth) vpush(V, 'V-LIM-0170', { line: ast.line, msg: `nesting deeper than ${LIM.depth}` });
    const sc = new Map();
    vDecls(V, ast, sc);
    vTrigger(V, ast, sc);
    vSteps(V, sc, ast.steps, ast);
    if (ast.kind === 'binding' && !ast.list) {
      if (ast.steps.length || ast.settings.length || ast.state.length) vpush(V, 'V-BIND-0201', { line: (ast.sections.find((x) => x.name !== 'MIGRATION') || ast).line, msg: 'a BINDING declares ON, RUN, operands and REPEAT only' });
      if (!ast.binding || !ast.binding.source) vpush(V, 'V-BIND-0201', { line: ast.line, msg: 'BINDING needs ON source EVENT' });
      else vOn(V, ast.binding, ast);
    }
    if (ast.kind === 'binding' && ast.list && ast.sections.length) vpush(V, 'V-BIND-0201', { line: ast.sections[0].line, msg: 'a list of ON lines has no sections' });
    for (const on of ast.ons) vOn(V, on, ast);
    if (ast.kind === 'controller') {
      if (!ast.rate) vpush(V, 'V-CTL-0211', { line: ast.line, msg: 'CONTROLLER needs RATE (for example RATE 1 Hz)' });
      else {
        const rt = unwrapT(typeOf(V, sc, ast.rate.expr, { line: ast.rate.line }));
        if (rt.k !== 'any' && !(rt.k === 'qty' && (rt.dim === 'FREQUENCY' || rt.dim === 'DURATION'))) vpush(V, 'V-CTL-0211', { line: ast.rate.line, msg: `RATE needs a frequency or a period; ${exprText(ast.rate.expr)} is ${typeStr(rt)}`, expected: 'FREQUENCY or DURATION', got: typeStr(rt) });
        else { const per = ratePeriod(ast, bindSettings(ast)); if (per !== null && per < O.clock.DT - 1e-9) vpush(V, 'V-CTL-0211', { line: ast.rate.line, msg: `RATE ${exprText(ast.rate.expr)} is faster than the ${1 / O.clock.DT} Hz interpreter update` }); }
      }
    } else if (ast.rate) vpush(V, 'V-CTL-0211', { line: ast.rate.line, msg: 'RATE belongs to a CONTROLLER' });
    if (ast.migration) for (const m of ast.migration.init) if (!ast.state.some((d) => d.name === m.name)) vpush(V, 'V-MIG-0197', { line: m.line, setting: m.name, msg: `${m.name} is not a STATE value of this program` });
    if (V.prog) {
      if (ast.name && ast.name !== V.prog.name) vpush(V, 'V-SYN-0005', { line: ast.line, msg: `source names ${ast.name}; this program is ${V.prog.name}` });
      if (V.prog.activeRev !== null && ast.kind !== V.prog.kind) vpush(V, 'V-SYN-0005', { line: ast.line, msg: `this program is a ${V.prog.kind}` });
    }
    if (V.term && V.prog && !canEdit(V.prog, V.term)) vpush(V, 'V-CAP-0160', { line: ast.line, msg: `${V.term.label || V.term.id} cannot edit ${V.prog.name}` });
  }
  function finishDiags(V) {
    const name = V.ast && V.ast.name;
    const rev = V.prog ? 'draft of r' + (nextRev(V.prog)) : 'draft';
    for (const d of V.diags) { if (d.procedure === undefined) d.procedure = name || null; if (d.rev === undefined) d.rev = rev; }
    V.diags.sort((a, b) => (a.line || 0) - (b.line || 0));
    return V.diags;
  }
  L.validate = (text, opts = {}) => {
    const V = mkV(opts);
    validateAst(V, parseSource(text));
    finishDiags(V);
    return { ok: !V.diags.some((d) => d.severity === 'error'), diags: V.diags, ast: V.ast };
  };

  // ------------------------------------------------------------ program store
  const progs = new Map();
  const runs = new Map();
  const S = { runSeq: 1, pending: [], queued: new Set(), hostUp: {} };
  const emit = (what, id, extra) => H.events.emit('ops-lang', Object.assign({ what, id }, extra || {}));
  const save = (why, urgent) => { if (O.save && typeof O.save.request === 'function') { try { O.save.request(why, !!urgent); } catch (e) { /* Note: the save layer reports its own failures. */ } } };
  function nextRev(p) { return p.revisions.reduce((m, r) => Math.max(m, r.rev), 0) + 1; }
  function activeText(p) { const r = p.revisions.find((x) => x.rev === p.activeRev); return r ? r.text : null; }
  function plog(p, text) { p.log.push({ t: O.clock.t, rev: p.activeRev, text }); if (p.log.length > LIM.logKept) p.log.splice(0, p.log.length - LIM.logKept); }
  const compCache = new Map();
  function compiled(p, rev) {
    const r = p.revisions.find((x) => x.rev === rev);
    return r ? compileText(r.text) : null;
  }
  function compileText(text) {
    const pr = parseCached(text);
    if (!pr.ok) return null;
    let c = compCache.get(pr);
    if (c) return c;
    const ast = pr.ast;
    const blocks = { main: ast.steps };
    const byStep = {};
    const blockOf = {};
    const localNames = new Set();
    // Note: flat is document (pre-)order; nodeBlk/ownerOf let a run's position be mapped through instruction identities.
    const flat = [];
    const nodeBlk = new Map();
    const ownerOf = {};
    const walk = (list, bid) => {
      for (const n of list) {
        flat.push(n);
        nodeBlk.set(n, bid);
        if (n.step !== null && n.step !== undefined) { byStep[n.step] = n; blockOf[n.step] = bid; }
        if (n.into) localNames.add(n.into);
        if (n.result) localNames.add(n.result);
        if (n.op === 'LET') localNames.add(n.name);
        if (n.op === 'IF') { blocks[n.blkThen] = n.then; ownerOf[n.blkThen] = { node: n, part: 'then' }; walk(n.then, n.blkThen); if (n.else) { blocks[n.blkElse] = n.else; ownerOf[n.blkElse] = { node: n, part: 'else' }; walk(n.else, n.blkElse); } }
        if (n.op === 'EACH') { localNames.add(n.var); blocks[n.blkBody] = n.body; ownerOf[n.blkBody] = { node: n, part: 'body' }; walk(n.body, n.blkBody); }
      }
    };
    walk(ast.steps, 'main');
    const stateNames = new Set(ast.state.map((d) => d.name));
    for (const s of stateNames) localNames.delete(s);
    for (const d of ast.settings) localNames.delete(d.name);
    c = { ast, blocks, byStep, blockOf, localNames, stateNames, flat, nodeBlk, ownerOf };
    compCache.set(pr, c);
    if (compCache.size > 300) compCache.clear();
    return c;
  }
  // ------------------------------------------------------------ instruction identities (stable across revisions; step numbers only label a revision)
  const kidsOf = (n) => (n.op === 'IF' ? [n.then, n.else || []] : n.op === 'EACH' ? [n.body] : []);
  const sigOf = (n) => n.op + '|' + instrText(n);
  const tgtMember = (n) => (n.target && n.target.path ? String(n.target.path).split('.').pop() : '');
  const memberKey = (n) => (n.op === 'RUN' ? 'RUN|' + n.name : n.op + '|' + tgtMember(n));
  const issuing = (n) => n.op === 'CALL' || n.op === 'SET' || n.op === 'RUN';
  // Note: pairing key for an instruction edited in place (same instruction word and member, or the same assigned name).
  function keyOf(n) {
    switch (n.op) {
      case 'CALL': case 'SET': case 'RUN': return memberKey(n);
      case 'READ': return 'READ|' + (n.into || '');
      case 'LET': return 'LET|' + n.name;
      case 'WAIT': return 'WAIT|' + (n.mode || 'expr');
      default: return n.op;
    }
  }
  const idNum = (id) => { const m = /^I(\d+)$/.exec(id || ''); return m ? +m[1] : 0; };
  function seqOf(p) {
    if (!Number.isFinite(p.idSeq)) p.idSeq = p.revisions.reduce((m, r) => Math.max(m, ...(r.ids || []).map(idNum)), 0);
    return p.idSeq;
  }
  // Note: identities of newAst in document order: unchanged text (LCS), then in-place edits by keyOf, then unique moves keep the old identity; the rest are new.
  function alignIds(oldC, oldIds, newAst, seq) {
    const oid = new Map();
    if (oldC) oldC.flat.forEach((n, k) => oid.set(n, oldIds[k]));
    const got = new Map();
    const used = new Set();
    const pair = (a, b) => {
      if (used.has(a) || got.has(b) || !oid.get(a)) return;
      got.set(b, oid.get(a)); used.add(a);
      const ka = kidsOf(a), kb = kidsOf(b);
      for (let k = 0; k < kb.length; k++) if (ka[k]) list(ka[k], kb[k]);
    };
    function list(A0, B0) {
      const A = A0.filter((a) => !used.has(a)), B = B0.filter((b) => !got.has(b));
      const n = A.length, m = B.length;
      const sa = A.map(sigOf), sb = B.map(sigOf);
      const T = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = sa[i] === sb[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
      const anchors = [];
      for (let i = 0, j = 0; i < n && j < m;) { if (sa[i] === sb[j]) { anchors.push([i, j]); i++; j++; } else if (T[i + 1][j] >= T[i][j + 1]) i++; else j++; }
      anchors.push([n, m]);
      let pi = 0, pj = 0;
      for (const [ai, aj] of anchors) {
        let s = pi;
        for (let b = pj; b < aj; b++) { const kb = keyOf(B[b]); for (let a = s; a < ai; a++) if (keyOf(A[a]) === kb) { pair(A[a], B[b]); s = a + 1; break; } }
        if (ai < n) pair(A[ai], B[aj]);
        pi = ai + 1; pj = aj + 1;
      }
    }
    const nflat = [];
    const flatten = (l) => { for (const n of l) { nflat.push(n); for (const k of kidsOf(n)) flatten(k); } };
    flatten(newAst.steps);
    if (oldC) {
      list(oldC.ast.steps, newAst.steps);
      // Note: an instruction moved to another block keeps its identity when its text is unique among the unmatched ones.
      const cnt = (l) => { const m = new Map(); for (const n of l) { const s = sigOf(n); m.set(s, m.has(s) ? null : n); } return m; };
      const om = cnt(oldC.flat.filter((a) => !used.has(a)));
      const nm = cnt(nflat.filter((b) => !got.has(b)));
      for (const [s, b] of nm) { const a = om.get(s); if (a && b) pair(a, b); }
    }
    const ids = nflat.map((b) => got.get(b) || 'I' + ++seq);
    return { ids, seq };
  }
  // Note: identities of a stored revision; revisions saved before identities existed are aligned with their predecessor once.
  function revIds(p, r) {
    const c = compileText(r.text);
    if (!c) return null;
    if (Array.isArray(r.ids) && r.ids.length === c.flat.length) return r.ids;
    const k = p.revisions.indexOf(r);
    const prev = k > 0 ? p.revisions[k - 1] : null;
    const pc = prev ? compileText(prev.text) : null;
    const pids = pc ? revIds(p, prev) : null;
    const a = alignIds(pids ? pc : null, pids || [], c.ast, seqOf(p));
    r.ids = a.ids;
    p.idSeq = a.seq;
    return r.ids;
  }
  function mkIx(c, ids) {
    const idOf = new Map(), byId = new Map();
    c.flat.forEach((n, k) => { idOf.set(n, ids[k]); byId.set(ids[k], n); });
    return { c, ids, idOf, byId };
  }
  const ixCache = new WeakMap();
  function ixOf(p, rev) {
    const r = p.revisions.find((x) => x.rev === rev);
    const ids = r ? revIds(p, r) : null;
    if (!ids) return null;
    let e = ixCache.get(r);
    if (!e || e.ids !== ids || e.c !== compileText(r.text)) { e = mkIx(compileText(r.text), ids); ixCache.set(r, e); }
    return e;
  }
  const iterKey = (frames, upto) => { const out = []; for (let k = 0; k <= upto && k < frames.length; k++) if (frames[k].each) out.push(frames[k].each.idx); return out.join(','); };
  // Note: maps a run's position by instruction identity; ok false when continuing could repeat issued work or the block holding the current point is gone.
  function planContinuation(run, oldIx, newIx) {
    const oc = oldIx.c, nc = newIx.c;
    const fail = (why, n) => ({ ok: false, why, line: n ? n.line : null, step: n ? n.step : null });
    const frames = [];
    let wait = null, waitNode = null;
    for (let k = 0; k < run.frames.length; k++) {
      const f = run.frames[k];
      const ob = oc.blocks[f.blk] || [];
      let nbId = 'main';
      if (f.blk !== 'main') {
        const ow = oc.ownerOf[f.blk];
        const nn = ow && newIx.byId.get(oldIx.idOf.get(ow.node));
        if (!ow || !nn) return fail(`the ${ow ? ow.node.op : 'block'} at step ${pad3(ow ? ow.node.step : null)} holding the current point was removed`, ow && ow.node);
        nbId = ow.part === 'then' ? nn.blkThen : ow.part === 'else' ? (nn.else ? nn.blkElse : null) : nn.blkBody;
        if (!nbId) return fail(`the ELSE branch of step ${pad3(nn.step)} holding the current point was removed`, nn);
      }
      const nb = nc.blocks[nbId] || [];
      const top = k === run.frames.length - 1;
      const ci = f.i - 1;
      let j = 0, at = -1;
      for (let a = ci; a >= 0; a--) { const nn = newIx.byId.get(oldIx.idOf.get(ob[a])); if (nn && nc.nodeBlk.get(nn) === nbId) { j = nb.indexOf(nn) + 1; at = a; break; } }
      if (!top && at !== ci) return fail(`the ${ob[ci] ? ob[ci].op : 'block'} at step ${pad3(ob[ci] ? ob[ci].step : null)} holding the current point was removed or moved`, ob[ci]);
      if (top && run.wait) {
        const on = ob[ci];
        if (at !== ci || !on) wait = 'retire';
        else {
          waitNode = nb[j - 1];
          if (run.wait.mode === 'run') wait = waitNode.op === 'RUN' && waitNode.name === on.name ? 'keep' : 'retire';
          else if (waitNode.op === 'WAIT' && (waitNode.mode || 'expr') === (on.mode || 'expr') && exprText(waitNode.expr || waitNode.cond) === exprText(on.expr || on.cond)) wait = 'keep';
          else if (waitNode.op === 'WAIT') { wait = 'rerun'; j -= 1; }
          else wait = 'retire';
        }
      }
      frames.push(Object.assign(JSON.parse(JSON.stringify(f)), { blk: nbId, i: j }));
    }
    // Note: nothing at or after the continuation point may repeat or replace an instruction this run already issued.
    const iss = run.issued || {};
    const keys = Object.keys(iss);
    const gone = new Set();
    for (const key of keys) { const id = key.slice(0, key.indexOf('#')); if (oldIx.byId.has(id) && !newIx.byId.has(id)) gone.add(iss[key].m); }
    const hit = (id, pre, deep) => { for (const key of keys) if (key === id + '#' + pre || key === id + '#?' || (deep && key.startsWith(id + '#' + (pre ? pre + ',' : '')))) return iss[key]; return null; };
    let bad = null;
    const scan = (l, pre, deep) => {
      for (const n of l) {
        if (bad) return;
        if (issuing(n)) {
          const id = newIx.idOf.get(n);
          const h = hit(id, pre, deep);
          if (h) { bad = fail(`step ${pad3(n.step)} (${instrText(n)}) was already executed by this run as ${h.op}; continuing would repeat it`, n); return; }
          if (!oldIx.byId.has(id) && gone.has(memberKey(n))) { bad = fail(`step ${pad3(n.step)} (${instrText(n)}) takes the place of an issued instruction this revision removes; continuing could repeat that work`, n); return; }
        }
        if (n.op === 'IF') { scan(n.then, pre, deep); if (n.else) scan(n.else, pre, deep); }
        if (n.op === 'EACH') scan(n.body, pre, true);
      }
    };
    for (let k = frames.length - 1; k >= 0 && !bad; k--) scan((nc.blocks[frames[k].blk] || []).slice(frames[k].i), iterKey(frames, k), false);
    return bad || { ok: true, frames, wait, waitNode };
  }
  // Note: key of an issuing instruction in a run: identity plus the EACH iteration path of the current frames.
  function issuedKey(run, p, n) {
    const ix = ixOf(p, run.rev);
    const iid = ix && ix.idOf.get(n);
    return iid ? iid + '#' + iterKey(run.frames, run.frames.length - 1) : null;
  }
  // Note: runs saved before identities existed rebuild their issued set from the trace; EACH iterations are unknown there ('#?').
  function ensureIssued(run, p) {
    if (run.issued) return run.issued;
    run.issued = {};
    for (const e of run.trace) {
      if (!(e.kind === 'call' || e.kind === 'set' || e.kind === 'run') || e.step === null) continue;
      const c = compiled(p, e.rev), ix = ixOf(p, e.rev);
      const n = c && c.byStep[e.step];
      if (!n || !ix || !issuing(n)) continue;
      let bid = c.blockOf[e.step], inEach = false;
      while (bid && bid !== 'main') { const ow = c.ownerOf[bid]; if (!ow) break; if (ow.part === 'body') inEach = true; bid = c.nodeBlk.get(ow.node); }
      run.issued[ix.idOf.get(n) + (inEach ? '#?' : '#')] = { op: e.op || e.child || null, m: memberKey(n), rev: e.rev, step: e.step };
    }
    return run.issued;
  }
  const blankRule = () => ({ armed: true, heldSince: null, fired: 0, lastFire: null, nextDue: null, nextAt: null, diag: null, lastEval: null, cond: null, host: 'operating', prev: null, edgeAt: null, history: [] });
  function triggerKey(ast) { const T = ast.trigger; return T ? JSON.stringify([T.when && exprText(T.when.cond), T.when && exprText(T.when.for), T.every && exprText(T.every), T.at && T.at.raw, T.rearm && (T.rearm.after ? 'A' + exprText(T.rearm.after) : exprText(T.rearm.cond)), T.mode || 'level', T.repeat || '', T.on ? (T.on.group ? 'G:' : '') + T.on.source + ' ' + T.on.event : '']) : ''; }
  function scheduleRule(p, ast) {
    const T = ast.trigger;
    const st = p.rule;
    if (!T || !st) return;
    const t = O.clock.t;
    // Note: a rule installed before the run starts (t <= 0) keeps its EVERY grid on the calendar epoch D214 10:00:00, so boot-installed cadences keep their ship-clock times after the E-004 shift.
    if (T.every) { const v = litValue({ type: 'DURATION', value: T.every }, {}); const per = O.isQty(v) && v.v > 0 ? v.v : 60; st.nextDue = (t <= 0 ? Math.min(t, -H.C.RUN_EPOCH_SHIFT_S) : t) + per; while (st.nextDue <= t) st.nextDue += per; }
    if (T.at) { const now = O.clock.shipHour() * 3600; let dtS = (T.at.h * 3600 + T.at.mi * 60 - now + 86400) % 86400; if (dtS < 1) dtS += 86400; st.nextAt = t + dtS; }
  }
  function initState(p, ast, keep, reset) {
    const out = {};
    const types = {};
    for (const d of ast.state) {
      types[d.name] = d.type;
      if (keep && !(reset && reset.has(d.name)) && own(p.state, d.name) && p.stateTypes[d.name] === d.type) out[d.name] = p.state[d.name];
      else out[d.name] = litValue(d, {});
    }
    p.state = out;
    p.stateTypes = types;
  }
  // Note: installers are the equipment modules' own "install my programs" functions; they run once at module load and again after every restore, when P.install skips every id the store already holds.
  const installers = [];
  let skipExisting = false;
  // Note: factory = every revision is an installation record; factory revision numbers do not grow with the text, so the TEXT decides (RC17-save-3, RC17-stale-3).
  const isFactory = (p) => p.revisions.length > 0 && p.revisions.every((r) => /^installation record/.test(r.by || ''));
  function factoryUpgrade(p, d, id) {
    const ar = p.revisions.find((r) => r.rev === p.activeRev);
    // Note: activeRev null = a pre-§12 migration set it aside (RC17-save-2); the installer's text is the station software again.
    // Note: a revision the player removed (P.retire) stays removed after a restore; only Save brings it back.
    if (p.retired || !isFactory(p) || (p.activeRev !== null && (!ar || ar.text === d.text))) return { ok: true, id, skipped: true, diags: [] };
    const pr = parseSource(d.text);
    if (!pr.ok) return { ok: true, id, skipped: true, diags: pr.diags };
    const rev = Math.max(nextRev(p), Number.isFinite(d.rev) ? d.rev : 0);
    const prevAst = ar ? parseSource(ar.text).ast : { trigger: null };
    p.revisions.push({ rev, text: d.text, appliedAt: O.clock.t, by: d.by || 'installation record' });
    if (p.revisions.length > 40) p.revisions.splice(0, p.revisions.length - 40);
    const from = p.activeRev;
    p.activeRev = rev;
    if (pr.ast.kind) { p.kind = pr.ast.kind; initState(p, pr.ast, true); }
    if (p.kind === 'rule') {
      if (!p.rule) p.rule = blankRule();
      if (triggerKey(prevAst) !== triggerKey(pr.ast)) { const old = p.rule; p.rule = blankRule(); for (const k of ['fired', 'lastFire', 'history']) p.rule[k] = old[k]; scheduleRule(p, pr.ast); }
    } else p.rule = null;
    plog(p, from === null ? `installation record r${rev} installed after a restore (r${p.revisions[0].rev} had been set aside by the pre-§12 migration)` : `installation record r${rev} replaces r${from} after a restore (the saved text was older; no player revision)`);
    nameIx = nameAll = null;
    entryCache.delete(id);
    ctlDirty = true;
    resubscribe(p);
    emit('program', id);
    return { ok: true, id, upgraded: true, diags: pr.diags };
  }
  // Note: installers that skip an id the store already holds call this instead, so a restored FACTORY program takes the current text and a player's revision is never touched.
  P.upgradeFactory = (d) => { const p = d && progs.get(d.id || d.name); return p ? factoryUpgrade(p, d, p.id) : { ok: false, diags: [] }; };
  P.installer = (fn) => { if (typeof fn !== 'function') return; installers.push(fn); fn(); };
  P.reinstallMissing = () => {
    skipExisting = true;
    try { for (const fn of installers) { try { fn(); } catch (e) { H.warn('ops-lang: installer failed after restore: ' + (e && e.message)); } } } finally { skipExisting = false; }
  };
  P.install = (d) => {
    if (!d || !d.name || typeof d.text !== 'string') return { ok: false, diags: [vd('V-SYN-0005', { msg: 'install needs name and text' })] };
    const id = d.id || d.name;
    // Note: a restore-time reinstall never replaces a player's revision; a program holding only installation records takes the installer's current text as a new installation record.
    if (skipExisting && progs.has(id)) return factoryUpgrade(progs.get(id), d, id);
    const pr = parseSource(d.text);
    let prefix = d.runPrefix || null;
    let seq = null;
    if (typeof d.runId0 === 'string') { const m = /^(.*?)-?(\d+)$/.exec(d.runId0); if (m) { prefix = prefix || m[1] || null; seq = +m[2]; } }
    else if (Number.isFinite(d.runId0)) seq = d.runId0;
    const rev = Number.isFinite(d.rev) ? d.rev : 1;
    const p = {
      id, name: d.name, kind: pr.ast.kind || d.kind || 'procedure', host: d.host || null, subsystem: d.subsystem || null, terminals: (d.terminals || []).slice(), routine: !!d.routine,
      runPrefix: prefix, runSeq: seq === null ? 1 : seq, revisions: [{ rev, text: d.text, appliedAt: O.clock.t, by: d.by || 'installation record' }], activeRev: rev, draft: null,
      state: {}, stateTypes: {}, rule: null, log: [], installed: true, label: d.label || null,
      // Note: late = equipment added after the reference plant; its controllers sort behind the original ones so no first-cycle stagger of an existing controller moves.
      late: !!d.late,
    };
    if (pr.ast.kind) initState(p, pr.ast, false);
    if (p.kind === 'rule') { p.rule = blankRule(); if (pr.ok) scheduleRule(p, pr.ast); }
    progs.set(id, p);
    nameIx = nameAll = null;
    entryCache.delete(id);
    ctlDirty = true;
    resubscribe(p);
    if (!pr.ok) H.warn('ops-lang install ' + id + ': ' + pr.diags.map((x) => x.code + ' line ' + x.line + ' ' + x.msg).join('; '));
    emit('program', id);
    return { ok: true, id, diags: pr.diags };
  };
  function progView(p, t) {
    return { id: p.id, name: p.name, kind: p.kind, host: p.host, subsystem: p.subsystem, activeRev: p.activeRev, hasDraft: !!p.draft, running: isRunning(p.id), routine: p.routine, label: p.label };
  }
  function isRunning(pid) { for (const r of runs.values()) if (r.program === pid && (r.status === 'running' || r.status === 'waiting')) return true; return false; }
  P.list = (terminal) => {
    const t = terminal ? O.term.get(terminal) : null;
    if (terminal && !t) return [];
    return [...progs.values()].filter((p) => canSee(p, t)).map((p) => progView(p, t)).sort((a, b) => a.name.localeCompare(b.name));
  };
  P.get = (id) => {
    const p = progs.get(id);
    if (!p) return null;
    const ar = p.revisions.find((x) => x.rev === p.activeRev);
    return {
      id: p.id, name: p.name, kind: p.kind, host: p.host, subsystem: p.subsystem, terminals: p.terminals.slice(), routine: p.routine,
      active: ar ? { rev: ar.rev, text: ar.text, appliedAt: ar.appliedAt, by: ar.by } : null,
      draft: p.draft ? Object.assign({}, p.draft) : null, retired: p.retired ? Object.assign({}, p.retired) : null,
      revisions: p.revisions.map((r) => ({ rev: r.rev, text: r.text, appliedAt: r.appliedAt, by: r.by, ids: Array.isArray(r.ids) ? r.ids.slice() : null, authority: r.authority ? Object.assign({}, r.authority) : null, route: r.route ? Object.assign({}, r.route) : null })),
      state: JSON.parse(JSON.stringify(p.state)), log: p.log.slice(), rule: p.rule ? Object.assign({}, p.rule) : null, running: isRunning(p.id),
      bindings: entriesOf(p).map((b) => bindingView(p, b)), controller: p.kind === 'controller' ? ctlView(p) : null, queue: (p.queue || []).map((q) => ({ t: q.t, origin: Object.assign({}, q.origin) })),
      triggeredBy: L.bindings({ target: p.id }).map((b) => ({ id: b.id, program: b.program, source: b.source, event: b.event, repeat: b.repeat, rev: b.rev })),
    };
  };
  function bindingView(p, b) {
    const tp = targetOf(b);
    const h = (p.bindState && p.bindState[b.id]) || null;
    return { id: b.id, kind: b.kind, program: p.id, rev: b.rev, host: p.host, source: b.source, event: b.event, target: tp ? tp.id : null, targetName: b.target, operands: b.args.map((a) => ({ name: a.name, value: exprText(a.value) })), repeat: b.repeat, line: b.line, history: h ? JSON.parse(JSON.stringify(h)) : null };
  }
  function ctlView(p) {
    const c = ctlCompiled(p);
    const st = p.ctl || {};
    return { rate: c ? (c.period >= 1 ? fmtAge(c.period) : Math.round(1 / c.period) + ' Hz') : null, period: c ? c.period : null, host: p.host, status: st.status || 'waiting', cycles: st.cycles || 0, last: st.last || null, rev: st.rev || null, diag: st.diag || null, outputs: JSON.parse(JSON.stringify(st.out || {})), log: (st.log || []).slice(), lastLog: st.lastLog || null };
  }
  // Note: every binding and ON trigger of the installed source, optionally filtered by {source, event, target, program}.
  L.bindings = (f = {}) => {
    const out = [];
    for (const p of progs.values()) for (const b of entriesOf(p)) {
      if (f.source && b.source !== f.source) continue;
      if (f.event && b.event !== f.event) continue;
      if (f.program && p.id !== f.program) continue;
      if (f.target && b.target !== f.target) { const tp = targetOf(b); if (!tp || tp.id !== f.target) continue; }
      out.push(bindingView(p, b));
    }
    return out;
  };
  L.controllers = () => [...progs.values()].filter((p) => p.kind === 'controller' && p.activeRev !== null).map((p) => Object.assign({ id: p.id, name: p.name, rev: p.activeRev, subsystem: p.subsystem }, ctlView(p)));
  // Note: entry-point contracts: each procedure's settings (the operands a binding or RUN may supply) and the events bound to it.
  L.entryPoints = () => [...progs.values()].filter((p) => p.kind === 'procedure' && p.activeRev !== null).map((p) => {
    const ast = parseCached(activeText(p)).ast;
    return { id: p.id, name: p.name, rev: p.activeRev, host: p.host, subsystem: p.subsystem, settings: ast.settings.map((d) => ({ name: d.name, type: d.type, default: exprText(d.value) })), state: ast.state.map((d) => ({ name: d.name, type: d.type })), boundBy: L.bindings({ target: p.id }).map((b) => b.id) };
  });
  P.find = (name) => findProgByName(name);
  // Note: FINAL-INT: cheap per-tick query, the installed revision of a program (same rule as get(id).active) or null.
  P.activeRev = (id) => { const p = progs.get(id); return p && p.activeRev !== null && p.revisions.some((r) => r.rev === p.activeRev) ? p.activeRev : null; };
  // Note: cheap per-tick query of one revision's provenance {rev, by, appliedAt} (no program view is built).
  P.revInfo = (id, rev) => { const p = progs.get(id); const r = p ? p.revisions.find((x) => x.rev === rev) : null; return r ? { rev: r.rev, by: r.by || null, appliedAt: r.appliedAt === undefined ? null : r.appliedAt, contentId: revCid(r) } : null; };
  function pickHost(sub, term) {
    const c = sub && O.equip.get('ctl.' + sub);
    if (c) return c.id;
    return term ? term.node || term.id : null;
  }
  P.create = (name, terminal, opts = {}) => {
    const t = terminal ? O.term.get(terminal) : null;
    const nm = String(name || '').trim();
    if (!t || t.role !== 'prog') return { ok: false, diags: [vd('V-CAP-0160', { msg: 'procedures are created at a programming terminal' })] };
    if (!/^[a-z][a-z0-9_]{0,47}$/.test(nm)) return { ok: false, diags: [vd('V-SYN-0005', { msg: 'name: lowercase letters, digits and _ (starting with a letter)' })] };
    if (findProgByName(nm)) return { ok: false, diags: [vd('V-DECL-0020', { msg: `a program named ${nm} exists` })] };
    const sub = t.subsystem && caps(t).includes(t.subsystem) ? t.subsystem : caps(t)[0] || null;
    let id = nm;
    for (let k = 2; progs.has(id); k++) id = nm + '_' + k;
    nameIx = nameAll = null;
    const p = { id, name: nm, kind: 'procedure', host: pickHost(sub, t), subsystem: sub, terminals: [], routine: false, runPrefix: null, runSeq: 1, revisions: [], activeRev: null, draft: { text: opts.kind === 'binding' ? `BINDING ${nm}\n  ON      control.id PRESSED\n  RUN     procedure_name\n  REPEAT  BUSY\nEND` : opts.kind === 'controller' ? `CONTROLLER ${nm}\n  RATE 1 Hz\n\nSETTINGS\n\nSTEPS\n  010  LOG "${nm}"\nEND` : `PROCEDURE ${nm}\n\nSETTINGS\n\nSTEPS\n  010  LOG "${nm}"\nEND`, savedAt: O.clock.t, by: terminal }, state: {}, stateTypes: {}, rule: null, log: [], installed: false, createdBy: terminal };
    const route = routeOf(opts);
    if (route) { p.createdVia = route; p.draft.route = route; }
    progs.set(id, p); nameIx = nameAll = null;
    plog(p, 'created at ' + (t.label || terminal) + routeText(route));
    emit('program', id);
    save('program created');
    return { ok: true, id, diags: [] };
  };
  P.saveDraft = (id, text, terminal, opts) => {
    const p = progs.get(id);
    const t = terminal ? O.term.get(terminal) : null;
    if (!p) return { ok: false, diags: [vd('V-RUN-0180', { msg: 'no program ' + id })] };
    if ((terminal && !t) || !canEdit(p, t)) return { ok: false, diags: [vd('V-CAP-0160', { msg: 'this console cannot edit ' + p.name })] };
    p.draft = { text: String(text), savedAt: O.clock.t, by: terminal || null, route: routeOf(opts) || undefined };
    emit('program', id);
    save('draft saved');
    return { ok: true };
  };
  // Note: G19.6 Remove: ends the active revision without firing, starting or stopping anything; history, draft and accepted runs stay; Save restores it.
  P.retire = (id, terminal, opts) => {
    const p = progs.get(id);
    const t = terminal ? O.term.get(terminal) : null;
    if (!p) return { ok: false, check: 'program', reason: 'no program ' + id, diags: [vd('V-RUN-0180', { msg: 'no program ' + id })] };
    if (!t || !canEdit(p, t)) return { ok: false, check: 'authority', reason: `${t ? t.label || t.id : terminal || 'no terminal'} cannot edit ${p.name}`, diags: [vd('V-CAP-0160', { msg: `${t ? t.label || t.id : terminal || 'no terminal'} cannot edit ${p.name}` })] };
    if (p.kind !== 'binding' && p.kind !== 'procedure') return { ok: false, check: 'kind', reason: `${p.name} is a ${p.kind}; Remove applies to bindings and procedures`, diags: [] };
    if (p.activeRev === null) return { ok: false, check: 'inactive', reason: `${p.name} has no installed revision`, diags: [] };
    // Note: a procedure still named by another installed binding or trigger keeps its revision; the refusal names the caller.
    const callers = L.bindings({ target: p.id }).filter((b) => b.program !== p.id);
    if (callers.length) return { ok: false, check: 'caller', reason: `${p.name} is still called by ${callers.map((b) => b.program + ' (' + b.source + ' ' + b.event + ')').join(', ')}`, callers: callers.map((b) => b.program), diags: [] };
    const route = routeOf(opts);
    const from = p.activeRev;
    p.retired = { rev: from, t: O.clock.t, by: t.id, route: route || undefined };
    p.activeRev = null;
    nameIx = nameAll = null;
    entryCache.delete(p.id);
    ctlDirty = true;
    resubscribe(p);
    plog(p, `r${from} removed at ${t.label || t.id}` + routeText(route) + '; nothing fired, started or stopped; Save installs it again');
    emit('program', id);
    save('revision removed', true);
    return { ok: true, rev: null, retiredRev: from, check: null, reason: null, note: `r${from} removed · its control now has no binding from ${p.name}; accepted work continues` };
  };
  P.discardDraft = (id, terminal) => { const p = progs.get(id); const t = terminal ? O.term.get(terminal) : null; if (!p || !canEdit(p, t)) return { ok: false }; p.draft = null; emit('program', id); return { ok: true }; };
  // Note: validation and coherent installation shared by Save and the internal apply (tests); opts.initState is the legacy explicit initialisation used only by tests.
  function applyText(p, text, terminal, opts) {
    const id = p.id;
    const t = terminal ? O.term.get(terminal) : null;
    const keepNote = p.activeRev !== null ? `r${p.activeRev} remains active` : 'no revision active';
    const cur = activeText(p);
    const V = mkV({ terminal, program: id });
    validateAst(V, parseSource(text));
    finishDiags(V);
    if (V.diags.some((d) => d.severity === 'error')) return { ok: false, rev: p.activeRev, diags: V.diags, note: keepNote };
    const ast = V.ast;
    const mig = ast.migration || { init: [], endRuns: false };
    const initNames = new Set(mig.init.map((m) => m.name));
    const prevAst = cur !== null ? parseCached(cur).ast : null;
    const clash = ast.state.filter((d) => own(p.state, d.name) && p.stateTypes[d.name] && p.stateTypes[d.name] !== d.type);
    // Note: instruction identities of the new revision, aligned with the active one; each active run must map its position through them.
    const newC = compileText(text);
    const actIx = cur !== null ? ixOf(p, p.activeRev) : null;
    const al = newC ? alignIds(actIx ? actIx.c : null, actIx ? actIx.ids : [], newC.ast, seqOf(p)) : null;
    const newIx = al ? mkIx(newC, al.ids) : null;
    const unmapped = [];
    for (const r of runs.values()) {
      if (r.program !== id || !(r.status === 'running' || r.status === 'waiting') || !newIx) continue;
      ensureIssued(r, p);
      const oldIx = ixOf(p, r.rev);
      const plan = oldIx ? planContinuation(r, oldIx, newIx) : { ok: false, why: `r${r.rev} is no longer stored`, line: null, step: null };
      if (!plan.ok) unmapped.push({ run: r, plan });
    }
    const legacy = !!(opts && opts.initState);
    const badClash = legacy ? [] : clash.filter((d) => !initNames.has(d.name));
    const badRuns = legacy || mig.endRuns ? [] : unmapped;
    if (badClash.length || badRuns.length) {
      const diags = badClash.map((d) => vd('V-STATE-0195', { line: d.line, setting: d.name, expected: d.type, got: p.stateTypes[d.name], procedure: ast.name, rev: 'draft of r' + nextRev(p), msg: `${d.name} holds ${p.stateTypes[d.name]} program state; declared ${d.type}. Declare INITIALISE ${d.name} under MIGRATION to re-initialise it on Save` }));
      for (const u of badRuns) diags.push(vd('V-STATE-0196', { line: u.plan.line, step: u.plan.step, run: u.run.id, procedure: ast.name, rev: 'draft of r' + nextRev(p), msg: `${u.run.id} (r${u.run.rev}) cannot continue: ${u.plan.why}. Declare END RUNS under MIGRATION to end that run on Save; its issued operations continue` }));
      return { ok: false, rev: p.activeRev, diags, note: keepNote + '; the live state cannot carry into this revision' };
    }
    // Note: INITIALISE re-initialises a STATE value only when its declaration differs from the installed one (repeated Saves never reset it again).
    const reset = new Set(clash.map((d) => d.name));
    for (const nm of initNames) {
      const nd = ast.state.find((d) => d.name === nm);
      const od = prevAst ? prevAst.state.find((d) => d.name === nm) : null;
      if (!od || od.type !== nd.type || exprText(od.value) !== exprText(nd.value)) reset.add(nm);
    }
    const rev = nextRev(p);
    if (al) p.idSeq = al.seq;
    // Note: receivers named by bindings and RUN are recorded by stable program identity with the revision.
    const targets = {};
    const tnames = uniq([...(ast.binding && ast.binding.target ? [ast.binding.target] : []), ...ast.ons.map((o) => o.target)]);
    for (const nm of tnames) { const tp = nm === ast.name ? p : findProgByName(nm, p); if (tp) targets[nm] = tp.id; }
    const route = opts && opts.route ? opts.route : null;
    p.revisions.push({ rev, text, contentId: O.ident.contentId(text), appliedAt: O.clock.t, by: terminal || 'system', ids: al ? al.ids : undefined, targets, authority: t ? { terminal: t.id, caps: caps(t).slice() } : { terminal: null, caps: null }, route: route || undefined });
    if (p.revisions.length > 40) p.revisions.splice(0, p.revisions.length - 40);
    const from = p.activeRev;
    p.activeRev = rev;
    p.kind = ast.kind;
    p.draft = null;
    p.retired = null;
    const before = JSON.stringify(p.state);
    if (legacy) initState(p, ast, false);
    else initState(p, ast, true, reset);
    if (legacy) plog(p, `program state initialised explicitly by ${terminal || 'system'} (${clash.map((d) => d.name).join(', ') || 'all'}); equipment untouched`);
    else if (reset.size) plog(p, `r${rev} MIGRATION: ${[...reset].join(', ')} initialised from the declaration; equipment untouched`);
    else if (JSON.stringify(p.state) !== before) plog(p, 'program state carried into r' + rev + ' (new values initialised from declarations)');
    // Note: runs that cannot continue end without continuing (END RUNS); position and locals are discarded, never replayed.
    for (const u of unmapped) {
      const r = u.run;
      trace(r, 'init', r.wait ? r.wait.step : r.step, legacy ? 'controller continuation initialised explicitly' : 'run ended by MIGRATION END RUNS', `r${r.rev} → r${rev}: ${u.plan.why}; run ended without continuing · issued operations continue on the equipment · equipment untouched`);
      r.wait = null; r.ended = O.clock.t;
      setStatus(r, 'stopped');
      plog(p, `${r.id} ended at the installation of r${rev} (issued operations continue)`);
    }
    let trigNote = '';
    if (p.kind === 'rule') {
      if (!p.rule) p.rule = blankRule();
      if (!prevAst || triggerKey(prevAst) !== triggerKey(ast)) {
        const old = p.rule;
        const PT = prevAst && prevAst.trigger, NT = ast.trigger;
        const sameCond = !!(PT && NT && PT.when && NT.when && exprText(PT.when.cond) === exprText(NT.when.cond));
        p.rule = blankRule();
        for (const k of ['fired', 'lastFire', 'history']) p.rule[k] = old[k];
        // Note: §12.5: an unchanged condition keeps its trigger history so repeated Saves cannot duplicate work.
        if (sameCond) for (const k of ['armed', 'heldSince', 'prev', 'edgeAt', 'cond']) p.rule[k] = old[k];
        scheduleRule(p, ast);
        plog(p, sameCond ? 'trigger options changed; condition history kept' : 'trigger changed; rule armed with no history');
      }
      const T = ast.trigger || {};
      trigNote = T.when ? ((T.mode || 'level') === 'edge' ? ' · EDGE: fires on the next false → true transition' : ' · LEVEL: evaluated at the next evaluation; an already true condition may start its work') : T.every ? ' · next EVERY occurrence ' + O.clock.fmt(p.rule.nextDue) : T.at ? ' · next AT occurrence ' + O.clock.fmt(p.rule.nextAt) : '';
    } else p.rule = null;
    nameIx = nameAll = null;
    resubscribe(p);
    ctlDirty = true;
    const active = [...runs.values()].filter((r) => r.program === id && (r.status === 'running' || r.status === 'waiting'));
    plog(p, `r${rev} installed at ${t ? t.label || t.id : 'system'}` + routeText(route) + (from !== null ? ` (was r${from})` : ''));
    emit('program', id);
    // Note: C-029: every installed revision freezes the plan it resolves to; a failure never blocks the Save.
    try { planFreeze(P.plan(id)); } catch (e) { H.warn('ops-lang plan ' + id + ': ' + (e && e.message)); }
    save('revision installed', true);
    const subs = entriesOf(p);
    let note;
    if (p.kind === 'controller') {
      const c = ctlCompiled(p);
      note = `r${rev} installed · CONTROLLER ${p.name} executes r${rev} from its next cycle${c ? ' (every ' + fmtAge(c.period) + ')' : ''} on ${p.host || 'its host'}; its outputs follow the new source at once`;
    } else if (active.length) note = `r${rev} becomes active at the next interpreter boundary of ${active.map((r) => r.id).join(', ')}; issued operations continue`;
    else note = `r${rev} installed on ${p.host || 'its host'}` + (p.kind === 'procedure' ? ' · Save starts nothing; its bindings and triggers invoke it' : '');
    if (subs.length) note += ` · ${subs.length} binding${subs.length > 1 ? 's' : ''} subscribed (${subs.map((b) => b.source + ' ' + b.event + ' → ' + (b.target || '?')).join('; ')}); installing fires none of them`;
    note += trigNote;
    return { ok: true, rev, diags: V.diags, note };
  }
  // Note: internal (event system, tests): installs the draft (or the active text) without the Save bookkeeping; no terminal path.
  P.apply = (id, terminal, opts = {}) => {
    const p = progs.get(id);
    const t = terminal ? O.term.get(terminal) : null;
    if (!p) return { ok: false, rev: null, diags: [vd('V-RUN-0180', { msg: 'no program ' + id })], note: 'no such program' };
    const keepNote = p.activeRev !== null ? `r${p.activeRev} remains active` : 'no revision active';
    if ((terminal && !t) || !canEdit(p, t)) return { ok: false, rev: p.activeRev, diags: [vd('V-CAP-0160', { msg: `${t ? t.label || t.id : terminal} cannot apply ${p.name}` })], note: keepNote };
    const cur = activeText(p);
    const text = p.draft ? p.draft.text : cur;
    if (text === null) return { ok: false, rev: null, diags: [vd('V-SYN-0005', { msg: 'nothing to apply' })], note: keepNote };
    if (cur !== null && text === cur) { p.draft = null; emit('program', id); return { ok: true, rev: p.activeRev, diags: [], note: `no change; r${p.activeRev} remains active and nothing was reissued` }; }
    return applyText(p, text, terminal, opts);
  };
  // Note: §12.4 the one editing action: keeps the draft, validates it and, when valid and compatible with live state, installs it at the next interpreter boundary.
  P.save = (id, text, terminal, opts) => {
    const p = progs.get(id);
    const t = terminal ? O.term.get(terminal) : null;
    if (!p) return { ok: false, installed: false, rev: null, diags: [vd('V-RUN-0180', { msg: 'no program ' + id })], note: 'no such program' };
    if ((terminal && !t) || !canEdit(p, t)) return { ok: false, installed: false, rev: p.activeRev, diags: [vd('V-CAP-0160', { msg: `${t ? t.label || t.id : terminal} cannot edit ${p.name}` })], note: 'nothing saved' };
    const cur = activeText(p);
    const txt = String(text === null || text === undefined ? (p.draft ? p.draft.text : cur || '') : text);
    if (cur !== null && txt === cur) {
      const had = !!p.draft;
      p.draft = null;
      if (had) { emit('program', id); save('draft cleared'); }
      return { ok: true, installed: false, rev: p.activeRev, diags: [], note: `no change · r${p.activeRev} keeps running; nothing was reissued or started` };
    }
    p.draft = { text: txt, savedAt: O.clock.t, by: terminal || null };
    const r = applyText(p, txt, terminal, { route: routeOf(opts) });
    if (!r.ok) {
      const errs = r.diags.filter((d) => d.severity === 'error');
      const first = errs[0] || r.diags[0] || null;
      const raised = first ? O.diag.raise({ code: first.code, detail: `Save of ${p.name} refused at line ${first.line || '—'}: ${first.msg || first.title}`, program: p.id, rev: p.activeRev, terminal: terminal || null, step: first.step === undefined ? null : first.step, line: first.line || null }) : null;
      p.draft = { text: txt, savedAt: O.clock.t, by: terminal || null, invalid: true, diagId: raised ? raised.id : null, diags: r.diags.map((d) => ({ code: d.code, title: d.title, msg: d.msg, line: d.line, col: d.col, step: d.step, severity: d.severity })) };
      plog(p, `Save refused (${first ? first.code : 'invalid'}); r${p.activeRev === null ? '—' : p.activeRev} keeps running; draft kept`);
      emit('program', id);
      save('draft kept', true);
      return { ok: false, installed: false, rev: p.activeRev, diags: r.diags, note: (p.activeRev !== null ? `r${p.activeRev} keeps running` : 'nothing installed') + ' · the draft is kept' + (raised ? ' · ' + raised.id : ''), diagId: raised ? raised.id : null };
    }
    return { ok: true, installed: true, rev: r.rev, diags: r.diags, note: r.note };
  };
  // Note: explicit program-state initialisation (traced); it never touches equipment.
  P.initState = (id, terminal) => {
    const p = progs.get(id);
    const t = terminal ? O.term.get(terminal) : null;
    if (!p || !canEdit(p, t)) return { ok: false };
    const txt = activeText(p);
    const draft = p.draft ? parseSource(p.draft.text) : null;
    const ast = draft && draft.ast.kind ? draft.ast : txt !== null ? parseCached(txt).ast : null;
    if (!ast) return { ok: false };
    initState(p, ast, false);
    plog(p, `program state initialised by ${t ? t.label || t.id : 'system'}; equipment untouched`);
    for (const r of runs.values()) if (r.program === id && (r.status === 'running' || r.status === 'waiting')) trace(r, 'init', null, 'program state initialised', 'values reset from declarations; equipment untouched');
    emit('program', id);
    return { ok: true, state: JSON.parse(JSON.stringify(p.state)) };
  };

  // ------------------------------------------------------------ plans (C-029): what a saved program will do when triggered
  // Note: a plan is resolved from the real parser/compiler output, the installed dependency model and the engine limits; unknown stays unknown.
  const UNK = Object.freeze({ unknown: true });
  function guessNothing(e) { return UNK; }
  const revOf = (p, rev) => (p ? p.revisions.find((r) => r.rev === rev) || null : null);
  function revCid(r) { return r ? (r.contentId || (r.contentId = O.ident.contentId(r.text))) : null; }
  // Note: one walker for every consumer (call depth, plan resolver): pre-order, a visitor returning false takes over the children itself.
  function walkSteps(list, visit, path) {
    const base = path || [];
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const here = base.concat(n.step === undefined || n.step === null ? i : n.step);
      if (visit(n, here) === false) continue;
      for (const kid of kidsOf(n)) walkSteps(kid, visit, here);
    }
  }
  L.walkSteps = walkSteps;
  function runTarget(name, near) {
    const t = findProgByName(name, near);
    return t && t.kind === 'procedure' && t.activeRev !== null ? t : null;
  }
  // Note: comparable plain value of an engine value (quantity -> {q, v}); UNK when it cannot be known.
  function planVal(v) {
    if (v === UNK || v === undefined || v === null) return UNK;
    if (O.isQty(v)) return { q: v.q, v: v.v };
    if (typeof v === 'object') {
      if (v.ref !== undefined) return v.ref;
      if (v.group !== undefined) return v.group;
      if (v.enum !== undefined) return v.enum;
      if (v.time !== undefined) return { time: v.time };
      return UNK;
    }
    return v;
  }
  const wrapVal = (v) => { const pv = v === UNK ? UNK : planVal(v); return pv === UNK ? { unknown: true } : { value: pv }; };
  function planArgs(args) { if (!args) return null; const o = {}; for (const [k, v] of Object.entries(args)) { const pv = planVal(v); o[k] = pv === UNK ? null : pv; } return o; }
  function settingsOf(ast) {
    const out = {};
    for (const d of ast.settings) { const v = litValue(d, out); out[d.name] = v === null || v === undefined ? UNK : v; }
    return out;
  }
  function sevName(env, e) {
    const parts = e.path.split('.');
    const p0 = parts[0];
    if (own(env.locals, p0)) {
      const v = env.locals[p0];
      if (v === UNK || parts.length > 1) return guessNothing(e);
      return v;
    }
    if (env.stateNames.has(p0) || env.localNames.has(p0)) return guessNothing(e);
    let r;
    try { r = rtResolve({ locals: {}, prog: null, stateNames: new Set(), localNames: new Set() }, e.path); } catch (err) { if (err && err.rterr) return guessNothing(e); throw err; }
    return r.val !== undefined ? r.val : guessNothing(e);
  }
  // Note: symbolic evaluation over the same operators as rtEval; any device reading, program state or unresolved name is unknown.
  function sev(env, e) {
    switch (e.t) {
      case 'num': return e.v;
      case 'qty': return O.qty(e.dim, e.num, e.unit);
      case 'str': case 'bool': return e.v;
      case 'par': return sev(env, e.a);
      case 'time': return { time: e.h * 60 + e.mi };
      case 'neg': { const v = sev(env, e.a); if (v === UNK) return guessNothing(e); if (O.isQty(v)) return { q: v.q, v: -v.v, u: v.u }; return typeof v === 'number' ? -v : guessNothing(e); }
      case 'not': { const v = sev(env, e.a); return typeof v === 'boolean' ? !v : guessNothing(e); }
      case 'name': return sevName(env, e);
      case 'bin': {
        const a = sev(env, e.a);
        if (e.op === 'AND' || e.op === 'OR') {
          if (typeof a === 'boolean' && ((e.op === 'AND' && !a) || (e.op === 'OR' && a))) return a;
          const b = sev(env, e.b);
          if (typeof b === 'boolean') { if ((e.op === 'AND' && !b) || (e.op === 'OR' && b)) return b; if (typeof a === 'boolean') return b; }
          return guessNothing(e);
        }
        const b = sev(env, e.b);
        if (a === UNK || b === UNK) return guessNothing(e);
        try { return CMP.has(e.op) ? cmpVals(a, b, e.op) : arith(a, b, e.op); } catch (err) { if (err && err.rterr) return guessNothing(e); throw err; }
      }
      case 'fn': {
        const v = e.args.map((a) => sev(env, a));
        if (v.some((x) => x === UNK)) return guessNothing(e);
        try { return callFn(e.name, v); } catch (err) { if (err && err.rterr) return guessNothing(e); throw err; }
      }
      default: return guessNothing(e);
    }
  }
  const planPath = (env, n) => env.chain.map((c) => c.program).join('>') + '#' + pad3(n.step);
  function planOp(env, n) {
    const parts = n.target.path.split('.');
    const p0 = parts[0];
    let device = null;
    let member = parts[parts.length - 1];
    if (own(env.locals, p0)) { const v = env.locals[p0]; if (v !== UNK && v && v.ref !== undefined && parts.length >= 2) { device = v.ref; member = parts[1]; } }
    else if (env.stateNames.has(p0)) return;
    else {
      const sp = O.splitPath(n.target.path);
      if (sp.entity && sp.member) { device = sp.entity; member = sp.member.split('.')[0]; }
      else if (parts.length === 2 && progNamed(parts[0], env.prog)) return;
    }
    const args = {};
    if (n.op === 'SET') args.value = n.value ? wrapVal(sev(env, n.value)) : { unknown: true };
    else for (const a of n.args || []) args[a.name] = wrapVal(sev(env, a.value));
    const sh = env.sh;
    const key = device + '|' + member;
    const nth = sh.nth[key] = (sh.nth[key] || 0) + 1;
    const unknown = device === null || Object.values(args).some((a) => a.unknown);
    if (unknown) sh.unknown.push(planPath(env, n) + ' ' + n.op + ' ' + n.target.path + (device === null ? ': device resolved when triggered' : ': argument resolved when triggered'));
    sh.ops.push({ kind: n.op === 'SET' ? 'set' : 'call', device, member, args, nth, path: env.chain.map((c) => ({ program: c.program, rev: c.rev })), conditional: env.cond > 0, unknown });
    if (n.result) env.locals[n.result] = UNK;
  }
  function planRun(env, n) {
    const here = planPath(env, n);
    const tgt = runTarget(n.name, env.near);
    if (!tgt) { env.sh.unknown.push(here + ' RUN ' + n.name + ': no installed procedure with an active revision'); return; }
    if (env.depth + 1 > LIM.runDepth) { env.sh.truncated = true; env.sh.unknown.push(here + ' RUN ' + n.name + ': nesting exceeds ' + LIM.runDepth + '; the engine refuses it'); return; }
    if (env.chain.some((c) => c.program === tgt.id)) { env.sh.truncated = true; env.sh.unknown.push(here + ' RUN ' + n.name + ': leads back to ' + tgt.id + '; resolved when triggered'); return; }
    const c = compiled(tgt, tgt.activeRev);
    if (!c) { env.sh.unknown.push(here + ' RUN ' + n.name + ': active revision does not compile'); return; }
    const argVals = {};
    for (const a of n.args || []) argVals[a.name] = sev(env, a.value);
    const childLocals = settingsOf(c.ast);
    Object.assign(childLocals, argVals);
    const ar = revOf(tgt, tgt.activeRev);
    if (!env.sh.deps.has(tgt.id)) env.sh.deps.set(tgt.id, { program: tgt.id, name: tgt.name, rev: tgt.activeRev, contentId: revCid(ar) });
    planSteps(Object.assign({}, env, { locals: childLocals, prog: tgt, near: tgt, depth: env.depth + 1, chain: env.chain.concat([{ program: tgt.id, rev: tgt.activeRev }]), stateNames: c.stateNames, localNames: c.localNames, cond: env.cond }), c.ast.steps);
  }
  function planSteps(env, list) {
    walkSteps(list, (n) => {
      switch (n.op) {
        case 'SET': case 'CALL': planOp(env, n); break;
        case 'READ': if (n.into) env.locals[n.into] = UNK; break;
        case 'LET': if (!env.stateNames.has(n.name)) env.locals[n.name] = sev(env, n.value); break;
        case 'RUN': planRun(env, n); break;
        case 'IF': {
          const c = sev(env, n.cond);
          if (typeof c === 'boolean') { planSteps(env, c ? n.then : (n.else || [])); return false; }
          env.sh.unknown.push(planPath(env, n) + ' IF ' + exprText(n.cond) + ': resolved when triggered');
          const before = Object.assign({}, env.locals);
          env.cond++;
          planSteps(env, n.then);
          if (n.else) planSteps(env, n.else);
          env.cond--;
          for (const k of Object.keys(env.locals)) if (env.locals[k] !== before[k]) env.locals[k] = UNK;
          return false;
        }
        case 'EACH': {
          const g = sev(env, n.group);
          let gid = null;
          if (g && g !== UNK && typeof g === 'object') gid = g.group !== undefined ? g.group : (g.ref !== undefined && (O.entity.get(g.ref) || {}).family === 'group' ? g.ref : null);
          const items = gid ? O.equip.group(gid) : null;
          if (!items || items.length > LIM.each) {
            env.sh.unknown.push(planPath(env, n) + ' EACH ' + exprText(n.group) + ': ' + (items ? 'group larger than ' + LIM.each : 'group resolved when triggered'));
            env.cond++; env.locals[n.var] = UNK; planSteps(env, n.body); env.cond--; delete env.locals[n.var];
            return false;
          }
          const prev = env.locals[n.var];
          for (const it of items) { env.locals[n.var] = { ref: it, type: null }; planSteps(env, n.body); }
          if (prev === undefined) delete env.locals[n.var]; else env.locals[n.var] = prev;
          return false;
        }
        default: break;
      }
      return true;
    });
  }
  const RESOLVED_LATER = 'Unknown / resolved when triggered';
  function planTrigger(ast, prog, at) {
    const T = ast.trigger;
    const t0 = Number.isFinite(at) ? at : O.clock.t;
    const set = bindSettings(ast);
    if (ast.kind === 'controller') { const per = ratePeriod(ast, set); return { kind: 'controller', next: null, period: per, unknown: per === null, text: ast.rate ? 'RATE ' + exprText(ast.rate.expr) : '' }; }
    if (ast.kind === 'rule' && T) {
      const tail = (T.rearm ? ' REARM ' + (T.rearm.after ? 'AFTER ' + exprText(T.rearm.after) : exprText(T.rearm.cond)) : '') + (T.repeat ? ' REPEAT ' + T.repeat : '');
      if (T.on) return { kind: 'binding', next: null, unknown: true, note: RESOLVED_LATER, source: T.on.source, event: T.on.event, text: 'ON ' + T.on.source + ' ' + T.on.event + tail };
      if (T.when) return { kind: T.mode === 'edge' ? 'edge' : T.mode === 'level' ? 'level' : 'when', next: null, unknown: true, note: RESOLVED_LATER, text: 'WHEN ' + exprText(T.when.cond) + (T.when.for ? ' FOR ' + exprText(T.when.for) : '') + tail };
      if (T.every) {
        const v = litValue({ type: 'DURATION', value: T.every }, set);
        const per = O.isQty(v) && v.v > 0 ? v.v : null;
        return per === null ? { kind: 'every', next: null, unknown: true, note: RESOLVED_LATER, text: 'EVERY ' + exprText(T.every) + tail } : { kind: 'every', next: t0 + per, period: per, unknown: false, text: 'EVERY ' + exprText(T.every) + tail };
      }
      if (T.at) {
        const nowS = O.clock.shipHour() * 3600 + (t0 - O.clock.t);
        let dtS = (((T.at.h * 3600 + T.at.mi * 60 - nowS) % 86400) + 86400) % 86400;
        if (dtS < 1) dtS += 86400;
        return { kind: 'at', next: t0 + dtS, period: 86400, unknown: false, text: 'AT ' + T.at.raw + tail };
      }
    }
    return { kind: 'manual', next: null, unknown: false, text: '' };
  }
  function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k of Object.keys(o)) deepFreeze(o[k]); } return o; }
  // Note: the plan identity covers root, dependencies, trigger form and resolved ops; the next-occurrence time is not part of it.
  function planKey(pl) {
    const tr = (t) => ({ kind: t.kind, text: t.text, period: t.period === undefined ? null : t.period, unknown: t.unknown });
    return { root: pl.root, deps: pl.deps, trigger: tr(pl.trigger), ops: pl.ops, entries: pl.entries.map((e) => ({ trigger: tr(e.trigger), ops: e.ops })), unknown: pl.unknown, limits: pl.limits };
  }
  function resolvePlanText(text, o) {
    o = o || {};
    const c = compileText(text);
    if (!c) return null;
    const ast = c.ast;
    const prog = o.prog || (ast.name ? findProgByName(ast.name) : null);
    const rootId = o.program || (prog ? prog.id : ast.name || null);
    const rev = Number.isFinite(o.rev) ? o.rev : null;
    const sh = { ops: [], unknown: [], deps: new Map(), truncated: false, nth: {} };
    const mkEnv = () => ({ sh, locals: settingsOf(ast), prog, near: prog, depth: 0, chain: [{ program: rootId, rev }], cond: 0, stateNames: c.stateNames, localNames: c.localNames });
    const entries = [];
    const entry = (trigger, fn) => { sh.ops = []; sh.nth = {}; fn(); entries.push({ trigger, ops: sh.ops }); };
    const ons = [];
    if (ast.kind === 'binding' && ast.binding && ast.binding.source) ons.push(ast.binding);
    for (const on of ast.ons || []) ons.push(on);
    const onEntry = (on) => entry({ kind: 'binding', next: null, unknown: true, note: RESOLVED_LATER, source: on.source, event: on.event, target: on.target || null, text: 'ON ' + (on.group ? 'GROUP ' : '') + on.source + ' ' + on.event }, () => { if (on.target) planRun(mkEnv(), { op: 'RUN', name: on.target, args: on.args || [], step: null }); });
    if (ast.kind !== 'binding') entry(planTrigger(ast, prog, o.at), () => planSteps(mkEnv(), ast.steps));
    for (const on of ons) onEntry(on);
    if (!entries.length) entry({ kind: 'manual', next: null, unknown: false, text: '' }, () => {});
    const pl = { planId: null, root: { program: rootId, name: ast.name || null, rev, contentId: O.ident.contentId(text) }, deps: [...sh.deps.values()].filter((d) => d.program !== rootId), trigger: entries[0].trigger, entries: entries.slice(1), ops: entries[0].ops, unknown: sh.unknown.slice(), limits: { depth: LIM.runDepth, truncated: sh.truncated } };
    pl.planId = 'plan-' + O.ident.hash(O.ident.canon(planKey(pl)));
    pl.createdAt = O.clock.t;
    return deepFreeze(JSON.parse(JSON.stringify(pl)));
  }
  P.plan = (id, o) => {
    const p = progs.get(id);
    if (!p) return null;
    const rev = o && Number.isFinite(o.rev) ? o.rev : p.activeRev;
    const r = revOf(p, rev);
    return r ? resolvePlanText(r.text, { prog: p, program: id, rev: r.rev, at: o && o.at }) : null;
  };
  // Note: frozen plans (store key plans): one per Save/apply; never edited, oldest dropped past the cap.
  const planStore = new Map();
  const PLAN_CAP = 200;
  function planFreeze(pl) {
    if (!pl) return null;
    planStore.delete(pl.planId);
    planStore.set(pl.planId, pl);
    while (planStore.size > PLAN_CAP) planStore.delete(planStore.keys().next().value);
    return pl;
  }
  function lineageOf(op) { return (op && op.origin && op.origin.lineage) || null; }
  // Note: run chain, root first, stamped on every operation when it is issued; later reads never consult the (prunable) run register.
  function lineageFor(run) {
    const chain = [];
    for (let r = run, k = 0; r && k < 12; r = r.parent ? runs.get(r.parent) : null, k++) {
      const p = progs.get(r.program);
      chain.unshift({ run: r.id, program: r.program, rev: r.rev, contentId: revCid(revOf(p, r.rev)), args: planArgs(r.args) });
    }
    return chain;
  }
  const canonVal = (v) => O.ident.canon(v && typeof v === 'object' && v.q !== undefined ? { q: v.q, v: v.v } : v);
  // Note: planned ops against actual-like ops {device, member, args:{k: plain value | UNK}}; conditional planned ops may be absent.
  function diffOps(planned, actual, unresolved) {
    const diffs = [];
    let j = 0;
    for (let i = 0; i < planned.length; i++) {
      const po = planned[i];
      const ao = actual[j];
      const same = ao && (po.device === null || po.device === ao.device) && po.member === ao.member;
      if (!ao || (!same && po.conditional)) { if (!po.conditional) diffs.push({ path: 'ops[' + i + ']', planned: po.device + '.' + po.member, actual: null }); continue; }
      j++;
      if (po.device !== null && po.device !== ao.device) diffs.push({ path: 'ops[' + i + '].device', planned: po.device, actual: ao.device });
      if (po.member !== ao.member) diffs.push({ path: 'ops[' + i + '].member', planned: po.member, actual: ao.member });
      for (const k of new Set([...Object.keys(po.args), ...Object.keys(ao.args || {})])) {
        const pa = po.args[k];
        const av = ao.args ? ao.args[k] : undefined;
        const path = 'ops[' + i + '].args.' + k;
        if (pa && pa.unknown) { unresolved.push(path); continue; }
        if (av === UNK) { unresolved.push(path); continue; }
        if (!pa || av === undefined) { diffs.push({ path, planned: pa ? pa.value : null, actual: av === undefined ? null : planVal(av) }); continue; }
        if (canonVal(pa.value) !== canonVal(av)) diffs.push({ path, planned: pa.value, actual: av && typeof av === 'object' && av.q !== undefined ? { q: av.q, v: av.v } : av });
      }
    }
    for (; j < actual.length; j++) diffs.push({ path: 'ops[' + j + ']', planned: null, actual: actual[j].device + '.' + actual[j].member });
    return diffs;
  }
  function planMatch(pl0, actual, opts) {
    const pl = typeof pl0 === 'string' ? planStore.get(pl0) : pl0;
    if (!pl) return { match: false, differences: [{ path: 'plan', planned: null, actual: null }], unresolved: [] };
    const ops = Array.isArray(actual) ? actual : actual ? [actual] : [];
    const src = opts && opts.entry > 0 ? pl.entries[opts.entry - 1] : pl;
    const unresolved = [];
    const diffs = diffOps(src.ops, ops.map((o) => ({ device: o.device, member: o.member, args: o.args || {} })), unresolved);
    const seen = new Set();
    const dep = (path, planned, actualV) => { if (!seen.has(path)) { seen.add(path); diffs.push({ path, planned, actual: actualV }); } };
    for (const o of ops) {
      const lin = lineageOf(o);
      if (!lin) { if (!unresolved.includes('lineage')) unresolved.push('lineage'); continue; }
      for (const e of lin) {
        const isRoot = e.program === pl.root.program;
        const fz = isRoot ? pl.root : pl.deps.find((d) => d.program === e.program);
        const base = isRoot ? 'root' : 'deps.' + e.program;
        if (!fz) { dep(base, null, { rev: e.rev, contentId: e.contentId }); continue; }
        if (fz.contentId !== e.contentId) dep(base + '.contentId', fz.contentId, e.contentId);
        if (fz.rev !== null && fz.rev !== e.rev) dep(base + '.rev', fz.rev, e.rev);
      }
    }
    return { match: diffs.length === 0, differences: diffs, unresolved };
  }
  function planStale(pl0) {
    const pl = typeof pl0 === 'string' ? planStore.get(pl0) : pl0;
    const diffs = [];
    if (!pl) return { stale: true, differences: [{ path: 'plan', planned: null, actual: null }] };
    for (const [base, fz] of [['root', pl.root], ...pl.deps.map((d) => ['deps.' + d.program, d])]) {
      const p = progs.get(fz.program);
      const r = p ? revOf(p, p.activeRev) : null;
      if (!r) { diffs.push({ path: base, planned: fz.contentId, actual: null }); continue; }
      const cid = revCid(r);
      if (cid !== fz.contentId) diffs.push({ path: base + '.contentId', planned: fz.contentId, actual: cid });
      if (fz.rev !== null && fz.rev !== p.activeRev) diffs.push({ path: base + '.rev', planned: fz.rev, actual: p.activeRev });
    }
    return { stale: diffs.length > 0, differences: diffs };
  }
  const planSem = (pl) => pl.ops.map((o) => ({ device: o.device, member: o.member, args: Object.fromEntries(Object.entries(o.args).map(([k, a]) => [k, a.unknown ? UNK : a.value])) }));
  O.plans = {
    resolve: (text, o) => resolvePlanText(String(text), { prog: o && o.near ? progs.get(o.near) || null : null, program: o && o.program, rev: o && o.rev, at: o && o.at }),
    get: (id) => planStore.get(id) || null,
    forProgram: (id) => { let out = null; for (const pl of planStore.values()) if (pl.root.program === id) out = pl; return out; },
    list: () => [...planStore.values()],
    freeze: planFreeze,
    match: planMatch,
    stale: planStale,
    lineageOf,
    equivalent: (a, b) => { const unresolved = []; const diffs = diffOps(a.ops, planSem(b), unresolved); return { match: diffs.length === 0 && a.ops.length === b.ops.length, differences: diffs, unresolved }; },
  };
  O.audit.register('plans', { list: () => [...planStore.values()], required: ['planId', 'ops', 'root'] });
  O.persist.register('plans', {
    save: () => ({ v: 1, plans: [...planStore.values()] }),
    load(d) { planStore.clear(); for (const pl of (d && d.plans) || []) planStore.set(pl.planId, deepFreeze(pl)); },
  });

  // ------------------------------------------------------------ runs and traces
  function trace(run, kind, step, text, detail, extra) {
    const e = Object.assign({ t: O.clock.t, step: step === undefined ? null : step, kind, text: text || '', detail: detail || '', rev: run.rev }, extra || {});
    run.trace.push(e);
    if (run.trace.length > LIM.trace) { run.trace.splice(8, 1); run.dropped = (run.dropped || 0) + 1; }
    return e;
  }
  function setStatus(run, status) { if (run.status !== status) { run.status = status; emit('run', run.id, { status }); } }
  function litValue(d, ctx) {
    const T = typeInfo(d.type);
    const e = d.value;
    if (!e) return null;
    if (T.k === 'ref') return { ref: e.t === 'name' ? e.path : null, type: d.type };
    if (T.k === 'group') return { group: e.t === 'name' ? e.path : null, type: d.type };
    if (T.k === 'handle') return null;
    try { return rtEval({ locals: ctx || {}, prog: null, stateNames: new Set(), localNames: new Set(), run: null }, e); } catch (err) { return null; }
  }
  function bindSettings(ast) { const out = {}; for (const d of ast.settings) out[d.name] = litValue(d, out); return out; }
  // Note: controller period in world seconds from RATE (frequency or period); null when it cannot be evaluated.
  function ratePeriod(ast, locals) {
    if (!ast.rate) return null;
    let v = null;
    try { v = rtEval({ locals: locals || {}, prog: null, stateNames: new Set(), localNames: new Set(), run: null }, ast.rate.expr); } catch (e) { return null; }
    if (!O.isQty(v) || !(v.v > 0)) return null;
    return v.q === 'FREQUENCY' ? 1 / v.v : v.q === 'DURATION' ? v.v : null;
  }
  function nextRunId(p) {
    let id;
    do { id = p.runPrefix ? `${p.runPrefix}-${p.runSeq++}` : `RUN-${S.runSeq++}`; } while (runs.has(id));
    return id;
  }
  function startRun(p, o) {
    const c = compiled(p, p.activeRev);
    if (!c) return { error: 'R-VAL-0001' };
    const id = nextRunId(p);
    // Note: §12 provenance: every run keeps the event, its source and the binding or trigger (with revision) that started it.
    const origin = Object.assign({ event: null, name: null, source: null, binding: null, trigger: null, rev: null, program: null, parent: o.parent || null }, o.origin || { name: 'INTERNAL', source: o.terminal || o.by || 'system' });
    const run = {
      id, program: p.id, name: p.name, kind: p.kind, rev: p.activeRev, host: p.host, terminal: o.terminal || null, by: o.by || null, parent: o.parent || null, depth: o.depth || 0,
      status: 'running', step: null, started: O.clock.t, ended: null, trace: [], diag: null, frames: [{ blk: 'main', i: 0 }], locals: bindSettings(c.ast), settingNames: c.ast.settings.map((d) => d.name), wait: null, count: 0, ops: [],
      origin, args: o.args && Object.keys(o.args).length ? o.args : null,
    };
    if (run.args) Object.assign(run.locals, run.args);
    runs.set(id, run);
    // Note: the terminal is named once even when the starter is that terminal.
    const at = o.terminal ? ((O.term.get(o.terminal) || {}).label || o.terminal) : '';
    trace(run, 'start', null, `Run ${id} · source ${p.name} r${p.activeRev}`, `host ${p.host || '—'} · ${o.by ? 'started by ' + o.by : 'started'}${at && at !== o.by ? ' at ' + at : ''} · ${originText(origin)}${run.args ? ' · operands ' + Object.entries(run.args).map(([k, v]) => k + ' = ' + fmtVal(v)).join(', ') : ''}`, { origin });
    emit('run', id, { status: 'running' });
    pruneRuns();
    save('run started');
    return { run };
  }
  function pruneRuns() {
    const fin = [...runs.values()].filter((r) => r.status !== 'running' && r.status !== 'waiting');
    const keep = new Set();
    for (const r of runs.values()) if ((r.status === 'running' || r.status === 'waiting') && r.wait && r.wait.child) keep.add(r.wait.child);
    let extra = fin.length - LIM.runsKept;
    for (const r of fin) { if (extra <= 0) break; if (keep.has(r.id)) continue; runs.delete(r.id); extra--; }
  }
  function refusal(code, detail, extra) {
    const d = O.diag.raise(Object.assign({ code, detail }, extra || {}));
    return Object.assign({}, d, { msg: detail });
  }
  P.run = (id, terminal, opts = {}) => {
    const p = progs.get(id);
    const t = terminal ? O.term.get(terminal) : null;
    if (!p) return { ok: false, runId: null, diags: [vd('V-RUN-0180', { msg: 'no program ' + id })] };
    const ctx = { terminal, program: id, rev: p.activeRev, device: p.host };
    if (terminal && (!t || !canSee(p, t))) return { ok: false, runId: null, diags: [refusal('R-CAP-0003', `${p.name} is not available at ${t ? t.label || t.id : terminal}`, ctx)] };
    if (p.kind === 'rule' && !opts.force) return { ok: false, runId: null, diags: [refusal('R-RUN-0004', `${p.name} is a rule; it runs when its trigger holds`, ctx)] };
    if (p.kind === 'controller' || p.kind === 'binding') return { ok: false, runId: null, diags: [refusal('R-RUN-0004', `${p.name} is a ${p.kind}; ${p.kind === 'controller' ? 'it executes every period on its host' : 'its events start its receiver'}`, ctx)] };
    if (p.activeRev === null || !compiled(p, p.activeRev)) return { ok: false, runId: null, diags: [refusal('R-VAL-0001', `${p.name} has no valid active revision`, ctx)] };
    if (!hostAlive(p.host)) return { ok: false, runId: null, diags: [refusal('R-HOST-0001', `${p.host} is not operating`, ctx)] };
    if (t && p.host && O.entity.has(p.host) && !O.net.reachable(t.node || t.id, p.host)) return { ok: false, runId: null, diags: [refusal('R-HOST-0002', `no path from ${t.label || t.id} to ${p.host}`, ctx)] };
    let args = null;
    try { args = coerceArgs(p, opts.args || null); } catch (e) { if (!e || !e.rterr) throw e; return { ok: false, runId: null, diags: [refusal(e.code, e.detail, ctx)] }; }
    if (activeRuns(id).some((r) => sameArgs(r.args, args))) return { ok: false, runId: null, diags: [refusal('R-RUN-0002', `${p.name} is already running`, ctx)] };
    const r = startRun(p, { terminal, by: opts.by || (t ? t.label || t.id : 'system'), args, origin: opts.origin || null });
    if (r.error) return { ok: false, runId: null, diags: [refusal(r.error, `${p.name} has no valid active revision`, ctx)] };
    return { ok: true, runId: r.run.id, diags: [] };
  };
  function runView(r) { return r; }
  RU.get = (id) => { const r = runs.get(id); return r ? runView(r) : null; };
  RU.list = (f = {}) => {
    const t = f.terminal ? O.term.get(f.terminal) : null;
    let l = [...runs.values()].filter((r) => (!f.program || r.program === f.program || r.name === f.program) && (!f.status || [].concat(f.status).includes(r.status)) && (!f.terminal || (t && progs.get(r.program) && canSee(progs.get(r.program), t))));
    l = l.reverse();
    if (f.limit) l = l.slice(0, f.limit);
    return l.map(runView);
  };
  RU.stop = (id, terminal) => {
    const r = runs.get(id);
    const p = r && progs.get(r.program);
    const t = terminal ? O.term.get(terminal) : null;
    if (!r || !(r.status === 'running' || r.status === 'waiting')) return { ok: false };
    if (terminal && (!t || !canEdit(p, t))) return { ok: false, diags: [refusal('R-CAP-0003', 'this console cannot stop ' + r.id, { terminal })] };
    const e = O.diag.raise({ code: 'R-RUN-0003', detail: `stopped at ${t ? t.label || t.id : 'system'}`, terminal, program: r.program, rev: r.rev, run: r.id, step: r.wait ? r.wait.step : r.step });
    r.diag = diagSummary(e, {});
    r.wait = null; r.ended = O.clock.t;
    trace(r, 'stop', r.step, 'execution stopped', 'issued operations continue', { diag: r.diag });
    setStatus(r, 'stopped');
    save('run stopped', true);
    return { ok: true };
  };
  // Note: the canonical Ops trace block (spec §5 "inspect an interrupted restoration").
  RU.summary = (id) => {
    const r = runs.get(id);
    if (!r) return [];
    const out = [`Run ${r.id} · source ${r.name} r${r.rev}`, `Status ${r.status.toUpperCase()}`];
    const f = r.trace.slice().reverse().find((x) => x.kind === 'fail' || x.kind === 'stop');
    if (f && f.step !== null) out.push(`Step ${pad3(f.step)}: ${f.text}`);
    if (r.diag) {
      out.push(`${r.diag.code} · ${r.diag.title}`);
      if (r.diag.device) out.push(`Target: ${r.diag.device}`);
      if (r.diag.refs && r.diag.refs.length) out.push(`References: ${r.diag.refs.join(' · ')}`);
      if (r.diag.docTerminal) out.push(`Documentation: ${r.diag.docTerminal}`);
    }
    for (const o of r.trace) if (o.kind === 'observe') out.push(`Observed ${O.clock.fmt ? O.clock.fmt(o.t) : Math.round(o.t) + ' s'}: ${o.text}`);
    return out;
  };
  // Note: §12.2 complete chain of a run: the originating event (with its causes) → binding → run tree with program-state hand-offs → issued operations → controllers driving the same equipment or reading that state.
  function ctlRefs(p) {
    const c = ctlCompiled(p);
    const out = new Set();
    if (c) for (const v of Object.values(c.settings)) if (v && typeof v === 'object' && v.ref !== undefined && v.ref) out.add(v.ref);
    for (const k of Object.keys((p.ctl && p.ctl.out) || {})) out.add(O.splitPath(k).entity || k.split('.').slice(0, -1).join('.'));
    return out;
  }
  RU.chain = (id) => {
    let r = runs.get(id);
    if (!r) return null;
    while (r.parent && runs.get(r.parent)) r = runs.get(r.parent);
    const og = r.origin || {};
    const evs = og.event && O.events && typeof O.events.chain === 'function' ? O.events.chain(og.event).map((e) => ({ id: e.id, t: e.t, source: e.source, event: e.event, status: e.status, payload: e.payload })) : [];
    let binding = null;
    if (og.binding) {
      const bp = progs.get(og.program);
      const b = bp && entriesOf(bp).find((x) => x.id === og.binding);
      binding = b && b.rev === og.rev ? bindingView(bp, b) : { id: og.binding, program: og.program, rev: og.rev, superseded: true };
    }
    const devs = new Set();
    const pst = new Set();
    const node = (run) => {
      const ops = (run.ops || []).map((oid) => { const o = O.op.get(oid); if (o && o.device) devs.add(o.device); return o ? { id: o.id, device: o.device, member: o.member, args: o.args, status: o.status, error: o.error ? o.error.code : null } : { id: oid, pruned: true }; });
      const writes = run.trace.filter((e) => e.pstate).map((e) => { pst.add(e.pstate.split('.')[0]); return { step: e.step, target: e.pstate, detail: e.detail }; });
      const children = [...runs.values()].filter((c) => c.parent === run.id).map(node);
      return { id: run.id, program: run.program, name: run.name, rev: run.rev, host: run.host, status: run.status, started: run.started, ended: run.ended, diag: run.diag ? run.diag.code : null, stoppedAt: run.diag ? run.diag.step : null, ops, writes, children };
    };
    const tree = node(r);
    const controllers = [];
    for (const p of progs.values()) {
      if (p.kind !== 'controller' || p.activeRev === null) continue;
      const refs = ctlRefs(p);
      const reads = [...pst].filter((pid) => { const c = ctlCompiled(p); return c && c.text.includes(progs.get(pid) ? progs.get(pid).name + '.' : '\u0000'); });
      if (!pst.has(p.id) && !reads.length && ![...refs].some((d) => devs.has(d))) continue;
      const v = ctlView(p);
      controllers.push({ id: p.id, name: p.name, rev: p.activeRev, host: p.host, rate: v.rate, status: v.status, diag: v.diag, outputs: v.outputs, via: pst.has(p.id) ? 'program state' : reads.length ? 'reads ' + reads.join(', ') : 'same equipment' });
    }
    const actuators = [];
    const walk = (n) => { for (const o of n.ops) if (!o.pruned) actuators.push({ command: o.device + '.' + o.member, by: n.id, op: o.id, status: o.status }); n.children.forEach(walk); };
    walk(tree);
    for (const c of controllers) for (const [k, o] of Object.entries(c.outputs)) actuators.push({ command: k, by: c.id + ' r' + c.rev, value: fmtVal(o.v), t: o.t });
    return { event: evs.length ? evs[evs.length - 1] : null, causes: evs.slice(0, -1), origin: Object.assign({}, og), binding, run: tree, controllers, actuators };
  };
  // Note: text form of the chain for trace views (no manuals, no suggestions).
  RU.chainLines = (id) => {
    const c = RU.chain(id);
    if (!c) return [];
    const out = [];
    for (const e of c.causes) out.push(`Cause    ${e.id} ${e.event} · ${e.source} · ${O.clock.fmt(e.t)}`);
    if (c.event) out.push(`Event    ${c.event.id} ${c.event.event} · ${c.event.source} · ${O.clock.fmt(c.event.t)} · ${c.event.status}`);
    else out.push(`Origin   ${originText(c.origin)}`);
    if (c.binding) out.push(`Binding  ${c.binding.id} r${c.binding.rev}${c.binding.superseded ? ' (superseded)' : ` · host ${c.binding.host || '—'} · RUN ${c.binding.targetName} · REPEAT ${c.binding.repeat}`}`);
    const walk = (n, ind) => {
      out.push(`${ind}Run      ${n.id} · ${n.name} r${n.rev} · host ${n.host || '—'} · ${n.status.toUpperCase()}${n.diag ? ' · ' + n.diag + ' at step ' + pad3(n.stoppedAt) : ''}`);
      for (const w of n.writes) out.push(`${ind}  State  step ${pad3(w.step)} ${w.detail}`);
      for (const o of n.ops) out.push(`${ind}  Cmd    ${o.pruned ? o.id + ' (pruned)' : `${o.id} ${o.device}.${o.member} · ${o.status}${o.error ? ' · ' + o.error : ''}`}`);
      for (const k of n.children) walk(k, ind + '  ');
    };
    walk(c.run, '');
    for (const k of c.controllers) {
      out.push(`Control  ${k.name} r${k.rev} · ${k.rate || '—'} · host ${k.host || '—'} · ${k.status}${k.diag ? ' · ' + k.diag.code : ''} (${k.via})`);
      for (const [key, o] of Object.entries(k.outputs)) out.push(`  Out    ${key} = ${fmtVal(o.v)} · ${O.clock.fmt(o.t)}`);
    }
    return out;
  };
  // Note: runs started by one event (directly or through RUN).
  L.eventRuns = (evId) => [...runs.values()].filter((r) => r.origin && r.origin.event === evId).map((r) => r.id);
  function memberRefs(dev, member) { const mm = dev && member ? O.memberOf(dev, member) : null; return mm && mm.m.refs ? [].concat(mm.m.refs) : []; }
  function diagSummary(entry, e) {
    const dev = entry.device || e.device || null;
    return { id: entry.id, code: entry.code, title: entry.title, detail: entry.detail || e.detail || '', device: dev, member: entry.member || e.member || null, step: entry.step === undefined ? null : entry.step, refs: (entry.refs || []).slice(), docTerminal: dev ? docTermOfDevice(dev) : null, t: entry.t, op: e.op || null };
  }
  const rtErr = (code, detail, extra) => Object.assign({ rterr: true, code, detail }, extra || {});
  function failRun(run, x, e) {
    const step = run.wait ? run.wait.step : run.step;
    const def = O.diag.get(e.code);
    const refs = uniq([...(def ? def.refs : []), ...(e.refs || []), ...memberRefs(e.device, e.member)]);
    const entry = e.raised || O.diag.raise({ code: e.code, detail: e.detail, device: e.device || null, member: e.member || null, arg: e.arg, terminal: run.terminal, program: run.program, rev: run.rev, run: run.id, step, refs });
    if (e.raised && refs.length) entry.refs = uniq([...(entry.refs || []), ...refs]);
    run.diag = diagSummary(entry, e);
    const node = x && x.comp ? x.comp.byStep[step] : null;
    trace(run, 'fail', step, node ? instrText(node) : run.wait ? run.wait.text : '', `${entry.code} · ${entry.title}${entry.detail ? ' · ' + entry.detail : ''}`, { diag: run.diag, op: e.op || null });
    run.wait = null;
    run.ended = O.clock.t;
    setStatus(run, 'failed');
    save('run failed', true);
    return 'fail';
  }
  function finishRun(run) {
    run.ended = O.clock.t;
    trace(run, 'end', null, 'procedure complete', `${run.count} instruction${run.count === 1 ? '' : 's'}`);
    setStatus(run, 'done');
    save('run done', true);
  }

  // ------------------------------------------------------------ run-time values
  // Note: values: quantity {q,v,u}, number, text, boolean, {ref, type}, {group, type}, {handle, type}, {enum}, reading {sample: true, v, t, src, quality}.
  function fmtVal(v) {
    if (v === null || v === undefined) return '—';
    if (O.isQty(v)) return O.qtyFormat(v);
    if (typeof v === 'number') return O.fmtNum(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'string') return v;
    if (v.sample) return fmtVal(v.v);
    if (v.ref !== undefined) return String(v.ref);
    if (v.group !== undefined) return String(v.group);
    if (v.handle !== undefined) return String(v.handle);
    if (v.enum !== undefined) return String(v.enum);
    if (v.time !== undefined) return String(Math.floor(v.time / 60)).padStart(2, '0') + ':' + String(v.time % 60).padStart(2, '0');
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }
  L.fmtVal = fmtVal;
  function fmtAge(s) { if (!Number.isFinite(s)) return '—'; if (s < 90) return Math.round(s) + ' s'; if (s < 5400) return Math.round(s / 60) + ' min'; return (s / 3600).toFixed(1) + ' h'; }
  function sampleMeta(s) { return `source ${s.src || '—'} · sampled ${s.t === null ? '—' : O.clock.fmt(s.t)} · age ${s.t === null ? '—' : fmtAge(O.clock.t - s.t)} · quality ${s.quality}${s.err ? ' · ' + s.err : ''}${s.note ? ' · ' + s.note : ''}`; }
  function sampleField(s, f) {
    if (f === 'quality') return { enum: s.quality };
    if (f === 'age') return O.qty('DURATION', s.t === null ? 1e9 : O.clock.t - s.t);
    if (f === 'source') return s.src || '';
    if (f === 'time') return s.t === null ? -1 : s.t;
    return s;
  }
  function use(x, v) {
    if (v && v.sample) {
      if (v.v === null || v.v === undefined || !(v.quality === 'good' || v.quality === 'suspect')) {
        throw rtErr(v.quality === 'stale' ? 'R-SMP-0101' : 'R-SMP-0102', `${v.src || 'reading'} ${v.quality}${v.t !== null ? ' · sampled ' + O.clock.fmt(v.t) : ''}${v.err ? ' · ' + v.err : ''}`, { device: (v.src || '').split('.').length > 1 ? O.splitPath(v.src).entity : null });
      }
      return v.v;
    }
    return v;
  }
  function asBool(x, v) { const u = use(x, v); if (typeof u === 'boolean') return u; throw rtErr('R-TYPE-0001', `TRUE/FALSE expected, got ${fmtVal(u)}`); }
  function rtResolve(x, path) {
    const parts = path.split('.');
    const p0 = parts[0];
    let loc;
    if (own(x.locals, p0) || (x.ctlSettings && own(x.ctlSettings, p0))) loc = x.locals[p0];
    else if (x.prog && x.stateNames.has(p0) && own(x.prog.state, p0)) loc = x.prog.state[p0];
    else if (x.localNames.has(p0)) throw rtErr('R-NAME-0001', `${p0} has no value yet`);
    if (loc !== undefined) {
      if (loc && typeof loc === 'object' && loc.ref !== undefined) { if (parts.length === 1) return { val: loc }; return { dev: loc.ref, refType: loc.type && catHas(loc.type) ? loc.type : null, member: parts[1], suffix: parts[2] || null, alias: p0 }; }
      if (loc && loc.sample) return parts.length === 1 ? { val: loc } : { val: sampleField(loc, parts[1]) };
      if (loc && loc.handle !== undefined) return parts.length === 1 ? { val: loc } : { handle: loc.handle, flag: parts[1] };
      if (loc && loc.evt) { if (parts.length === 1) return { val: loc.evt.source }; const f = parts[1]; const ev = loc.evt; return { val: f === 'source' ? ev.source : f === 'name' ? ev.event : f === 'time' ? ev.t : ev.payload && own(ev.payload, f) ? ev.payload[f] : null }; }
      if (parts.length > 1) throw rtErr('R-TYPE-0001', `${p0} has no member ${parts[1]}`);
      return { val: loc };
    }
    const sp = O.splitPath(path);
    if (sp.entity) {
      if (!sp.member) { const e = O.entity.get(sp.entity); return { val: e.family === 'group' ? { group: sp.entity, type: 'GROUP' } : { ref: sp.entity, type: entityTypeStr(sp.entity) } }; }
      const mp = sp.member.split('.');
      return { dev: sp.entity, refType: null, member: mp[0], suffix: mp[1] || null };
    }
    if (parts.length === 1) return { val: { enum: path } };
    if (parts.length === 2) { const tp = progNamed(parts[0], x.prog); if (tp) return { pstate: tp, name: parts[1] }; }
    throw rtErr('R-REF-0001', 'no registered entity for ' + path, { device: path });
  }
  function ctxOf(x) {
    const og = x.origin || (x.run && x.run.origin) || null;
    const c = { terminal: x.terminal || null, host: x.host || null, program: x.prog ? x.prog.id : null, rev: x.rev, run: x.run ? x.run.id : null, step: x.step };
    if (x.run) c.lineage = lineageFor(x.run);
    if (og) { c.event = og.event || null; c.source = og.source || null; c.binding = og.binding || null; c.trigger = og.trigger || null; }
    return c;
  }
  // Note: one-line provenance for traces: "event EV-000012 PRESSED at <control> · binding <id> r2".
  function originText(og) {
    if (!og) return 'origin unknown';
    const parts = [];
    if (og.event) parts.push('event ' + og.event + (og.name ? ' ' + og.name : ''));
    else if (og.name) parts.push(og.name === 'INTERNAL' ? 'internal start (test or event-system API)' : og.name);
    if (og.source) parts.push('at ' + og.source);
    if (og.binding) parts.push('binding ' + og.binding + (og.rev ? ' r' + og.rev : ''));
    if (og.trigger) parts.push('trigger ' + og.trigger + (og.rev ? ' r' + og.rev : ''));
    if (og.parent) parts.push('via ' + og.parent);
    return parts.join(' · ');
  }
  L.originText = originText;
  function rtRead(x, dev, member, refType, quiet) {
    const eq = O.equip.get(dev);
    if (!eq) throw rtErr('R-REF-0001', 'no registered equipment ' + dev, { device: dev });
    if (refType && !O.conforms(dev, refType)) throw rtErr('R-TYPE-0002', `${dev} does not declare ${refType}`, { device: dev, member });
    const mm = O.memberOf(dev, member);
    if (!mm) throw rtErr('R-IF-0002', `${member} is not declared by ${eq.interfaces.map((i) => i.code + ' v' + i.version).join(', ') || dev}`, { device: dev, member });
    const src = dev + '.' + member;
    let pre = false;
    if (x.quietReads && x.host && O.entity.has(x.host)) {
      if (!O.net.reachable(x.host, dev)) return { sample: true, v: null, t: null, src, quality: 'none', err: mm.m.linkError || 'E-LINK-0217', note: 'no response' };
      pre = true;
    }
    // Note: pathChecked tells dispatch the host → device path was just found (nothing changed since), so it does not search it again.
    const r = O.dispatch.read(dev, member, pre ? Object.assign(ctxOf(x), { pathChecked: dev }) : ctxOf(x));
    if (!r.ok) return { sample: true, v: null, t: null, src, quality: 'none', err: r.diag.code, diagId: r.diag.id, note: r.diag.detail || null };
    const s = r.sample || {};
    let v = s.v === undefined ? null : s.v;
    const ty = mm.m.type || mm.m.dim;
    if (typeof v === 'number' && ty && O.DIMS[ty]) v = O.qty(ty, v);
    const out = { sample: true, v, t: Number.isFinite(s.t) ? s.t : null, src: s.src || src, quality: s.quality || 'good', note: s.note || null };
    if (x.run && !quiet) trace(x.run, 'sample', x.step, src, `${fmtVal(out.v)} · ${sampleMeta(out)}`);
    return out;
  }
  function cmpVals(a, b, op) {
    let A = a;
    let B = b;
    if (O.isQty(a) || O.isQty(b)) {
      if (!(O.isQty(a) && O.isQty(b))) throw rtErr('R-DIM-0010', `${fmtVal(a)} compared with ${fmtVal(b)}`);
      if (a.q !== b.q) throw rtErr('R-DIM-0010', `${a.q} compared with ${b.q}`);
      A = a.v; B = b.v;
      if (op === '=' || op === '<>') { const eq = Math.abs(A - B) <= 1e-9 * Math.max(1, Math.abs(A), Math.abs(B)); return op === '=' ? eq : !eq; }
    } else {
      const norm = (v) => (v && typeof v === 'object' ? (v.enum !== undefined ? String(v.enum) : v.ref !== undefined ? 'ref:' + v.ref : v.group !== undefined ? 'ref:' + v.group : v.handle !== undefined ? 'op:' + v.handle : JSON.stringify(v)) : v);
      A = norm(a); B = norm(b);
      if (op === '=' || op === '<>') { if (typeof A !== typeof B && !(A === null || B === null)) throw rtErr('R-TYPE-0001', `${fmtVal(a)} compared with ${fmtVal(b)}`); return op === '=' ? A === B : A !== B; }
      if (typeof A !== 'number' || typeof B !== 'number') throw rtErr('R-TYPE-0001', `${op} needs numbers or quantities`);
    }
    switch (op) { case '<': return A < B; case '>': return A > B; case '<=': return A <= B; case '>=': return A >= B; default: return false; }
  }
  function arith(a, b, op) {
    if (typeof a === 'number' && typeof b === 'number') { if (op === '/' && b === 0) throw rtErr('R-TYPE-0001', 'division by zero'); return op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : a / b; }
    if (O.isQty(a) && O.isQty(b) && (op === '+' || op === '-')) { if (a.q !== b.q) throw rtErr('R-DIM-0010', `${a.q} ${op} ${b.q}`); return { q: a.q, v: op === '+' ? a.v + b.v : a.v - b.v, u: a.u }; }
    if (O.isQty(a) && typeof b === 'number' && (op === '*' || op === '/')) { if (op === '/' && b === 0) throw rtErr('R-TYPE-0001', 'division by zero'); return { q: a.q, v: op === '*' ? a.v * b : a.v / b, u: a.u }; }
    if (typeof a === 'number' && O.isQty(b) && op === '*') return { q: b.q, v: a * b.v, u: b.u };
    if (O.isQty(a) && O.isQty(b) && op === '/' && a.q === b.q) return a.v / b.v;
    throw rtErr('R-TYPE-0001', `${fmtVal(a)} ${op} ${fmtVal(b)} is not defined`);
  }
  const isSmp = (e) => e && e.rterr && /^R-SMP-/.test(e.code);
  function rtEval(x, e) {
    switch (e.t) {
      case 'num': return e.v;
      case 'qty': return O.qty(e.dim, e.num, e.unit);
      case 'str': return e.v;
      case 'bool': return e.v;
      case 'par': return rtEval(x, e.a);
      case 'time': return { time: e.h * 60 + e.mi };
      case 'neg': { const v = use(x, rtEval(x, e.a)); if (O.isQty(v)) return { q: v.q, v: -v.v, u: v.u }; if (typeof v === 'number') return -v; throw rtErr('R-TYPE-0001', 'minus needs a number'); }
      case 'not': return !asBool(x, rtEval(x, e.a));
      case 'name': {
        const r = rtResolve(x, e.path);
        if (r.val !== undefined) return r.val;
        if (r.pstate) return pstateGet(r.pstate, r.name);
        if (r.handle !== undefined) {
          const op = O.op.get(r.handle);
          if (!op) throw rtErr('R-WAIT-0004', `operation ${r.handle} is not in the operation register`);
          if (r.flag === 'status') return op.status;
          if (r.flag === 'progress') return op.progress;
          if (r.flag === 'result') return op.result;
          if (r.flag === 'failed') return O.op.failed(op) || !!op.flags.failed;
          return !!op.flags[r.flag];
        }
        const s = rtRead(x, r.dev, r.member, r.refType, false);
        return r.suffix ? sampleField(s, r.suffix) : s;
      }
      case 'bin': {
        if (e.op === 'AND' || e.op === 'OR') {
          // Note: three-valued logic: an unavailable reading is unknown; a known operand can still decide (never a confident value from a stale one).
          let ea = null;
          let a = null;
          try { a = asBool(x, rtEval(x, e.a)); } catch (err) { if (!isSmp(err)) throw err; ea = err; }
          if (ea === null && e.op === 'AND' && !a) return false;
          if (ea === null && e.op === 'OR' && a) return true;
          const b = asBool(x, rtEval(x, e.b));
          if (ea === null) return b;
          if (e.op === 'AND' && !b) return false;
          if (e.op === 'OR' && b) return true;
          throw ea;
        }
        const a = use(x, rtEval(x, e.a));
        const b = use(x, rtEval(x, e.b));
        if (CMP.has(e.op)) return cmpVals(a, b, e.op);
        return arith(a, b, e.op);
      }
      case 'fn': return callFn(e.name, e.args.map((a) => use(x, rtEval(x, a))));
      default: throw rtErr('R-INT-0001', 'unknown expression');
    }
  }
  // Note: clamp/min/max/abs over numbers or quantities of one dimension (the validator checks this statically too).
  function callFn(name, v) {
    const num = (a) => (O.isQty(a) ? a.v : a);
    for (const a of v) if (!(typeof a === 'number' || O.isQty(a))) throw rtErr('R-TYPE-0001', `${name} needs numbers or quantities, got ${fmtVal(a)}`);
    const q = v.find((a) => O.isQty(a));
    if (q) for (const a of v) if (!O.isQty(a) || a.q !== q.q) throw rtErr('R-DIM-0010', `${name}: ${fmtVal(a)} with ${fmtVal(q)}`);
    let r;
    if (name === 'abs') r = Math.abs(num(v[0]));
    else if (name === 'min') r = Math.min(num(v[0]), num(v[1]));
    else if (name === 'max') r = Math.max(num(v[0]), num(v[1]));
    else if (name === 'clamp') r = Math.min(Math.max(num(v[0]), num(v[1])), num(v[2]));
    else throw rtErr('R-INT-0001', 'unknown function ' + name);
    if (!Number.isFinite(r)) throw rtErr('R-TYPE-0001', `${name} gave no finite value`);
    return q ? { q: q.q, v: r, u: v[0].u || q.u } : r;
  }
  function pstateGet(tp, name) {
    if (!own(tp.state, name)) throw rtErr('R-NAME-0001', `${tp.name}.${name} is not program state of r${tp.activeRev}`);
    return tp.state[name];
  }
  // Note: argument values handed to equipment: refs/groups → id string, handles → op id string, enums → string, readings → their value.
  function argVal(x, v) {
    const u = use(x, v);
    if (u && typeof u === 'object' && !O.isQty(u)) {
      if (u.ref !== undefined) return u.ref;
      if (u.group !== undefined) return u.group;
      if (u.handle !== undefined) return u.handle;
      if (u.enum !== undefined) return u.enum;
    }
    return u;
  }

  // ------------------------------------------------------------ interpreter
  function mkX(run, p, comp) { return { run, prog: p, comp, locals: run.locals, host: run.host, terminal: run.terminal, rev: run.rev, stateNames: comp.stateNames, localNames: comp.localNames, step: run.step }; }
  function issue(run, x, n, kind, r, payload) {
    // Warning: an instruction identity issues at most once per run (and EACH iteration); a revision change never reissues it.
    const ikey = issuedKey(run, x.prog, n);
    const prior = ikey && ensureIssued(run, x.prog)[ikey];
    if (prior) {
      trace(run, kind, n.step, instrText(n), `not reissued · ${prior.op || 'the operation'} was issued by this run at r${prior.rev} step ${pad3(prior.step)}`, { op: prior.op });
      return O.op.get(prior.op) || { id: prior.op, kind: kind === 'set' ? 'SET' : 'OP' };
    }
    const eq = O.equip.get(r.dev);
    if (!eq) throw rtErr('R-REF-0001', 'no registered equipment ' + r.dev, { device: r.dev });
    if (r.refType && !O.conforms(r.dev, r.refType)) throw rtErr('R-TYPE-0002', `${r.dev} does not declare ${r.refType}; ${r.member} was not sent`, { device: r.dev, member: r.member });
    const mm = O.memberOf(r.dev, r.member);
    if (!mm || (kind === 'set' && mm.m.kind !== 'setting') || (kind === 'call' && mm.m.kind !== 'op')) throw rtErr('R-IF-0002', `${r.member} is not a declared ${kind === 'set' ? 'setting' : 'operation'} of ${eq.interfaces.map((i) => i.code + ' v' + i.version).join(', ')}`, { device: r.dev, member: r.member });
    const ctx = ctxOf(x);
    const text = instrText(n);
    if (x.host && O.entity.has(x.host) && !O.net.reachable(x.host, r.dev)) {
      // Note: the request leaves the host, but no acknowledgement path exists; its handle fails when the acknowledgement window closes (no retry).
      const opKind = kind === 'set' ? 'SET' : (O.parseType(mm.m.result) || {}).arg || 'OP';
      const op = O.op.create({ kind: opKind, device: r.dev, member: r.member, args: kind === 'set' ? { value: payload } : Object.assign({}, payload), origin: ctx, status: 'requested', data: { undelivered: true, linkError: mm.m.linkError || 'E-LINK-0217', ackBy: O.clock.t + LIM.linkAck } });
      O.op.update(op, { note: `request sent from ${x.host}; no acknowledgement path` });
      S.pending.push(op.id);
      run.ops.push(op.id);
      if (ikey) run.issued[ikey] = { op: op.id, m: memberKey(n), rev: run.rev, step: n.step };
      trace(run, kind, n.step, text, `${op.id} requested · awaiting acknowledgement from ${r.dev}`, { op: op.id });
      return op;
    }
    const res = kind === 'set' ? O.dispatch.set(r.dev, r.member, payload, ctx) : O.dispatch.call(r.dev, r.member, payload, ctx);
    if (!res.ok) throw rtErr(res.diag.code, res.diag.detail, { device: r.dev, member: r.member, raised: res.diag });
    run.ops.push(res.op.id);
    if (ikey) run.issued[ikey] = { op: res.op.id, m: memberKey(n), rev: run.rev, step: n.step };
    trace(run, kind, n.step, text, `${res.op.id} ${res.op.status}${res.op.error ? ' · ' + res.op.error.code : ''}`, { op: res.op.id });
    return res.op;
  }
  function execNode(run, x, n) {
    x.step = n.step;
    run.step = n.step;
    const text = instrText(n);
    switch (n.op) {
      case 'INSPECT': {
        const v = rtEval(x, n.target);
        const id = v && v.ref;
        if (!id) throw rtErr('R-TYPE-0001', 'INSPECT needs equipment');
        const r = O.dispatch.inspect(id, ctxOf(x));
        if (!r.ok) throw rtErr(r.diag.code, r.diag.detail, { device: id, raised: r.diag });
        trace(run, 'inspect', n.step, text, inspectLines(r.report).join(' · '));
        return 'next';
      }
      case 'READ': {
        const r = rtResolve(x, n.target.path);
        if (r.pstate) { const v = pstateGet(r.pstate, r.name); run.locals[n.into] = v; trace(run, 'read', n.step, text, `${n.into} = ${fmtVal(v)} · program state of ${r.pstate.name} r${r.pstate.activeRev}`); return 'next'; }
        if (!r.dev) throw rtErr('R-TYPE-0001', 'READ needs device.field');
        const s = rtRead(x, r.dev, r.member, r.refType, true);
        run.locals[n.into] = s;
        trace(run, 'read', n.step, text, `${n.into} = ${fmtVal(s.v)} · ${sampleMeta(s)}`, { sample: { v: s.v, t: s.t, src: s.src, quality: s.quality }, diag: s.err ? { code: s.err, id: s.diagId || null } : undefined });
        return 'next';
      }
      case 'SET': {
        const r = rtResolve(x, n.target.path);
        if (r.pstate) { const v = pstateSet(x, r.pstate, r.name, rtEval(x, n.value)); trace(run, 'set', n.step, text, `program state ${r.pstate.name}.${r.name} = ${fmtVal(v)} (${r.pstate.id} r${r.pstate.activeRev})`, { pstate: r.pstate.id + '.' + r.name }); return 'next'; }
        if (!r.dev) throw rtErr('R-TYPE-0001', 'SET needs device.setting');
        const op = issue(run, x, n, 'set', r, argVal(x, rtEval(x, n.value)));
        if (n.result) run.locals[n.result] = { handle: op.id, type: 'OP<SET>' };
        return 'next';
      }
      case 'CALL': {
        const r = rtResolve(x, n.target.path);
        if (!r.dev) throw rtErr('R-TYPE-0001', 'an operation is written alias.operation');
        const args = {};
        for (const a of n.args) args[a.name] = argVal(x, rtEval(x, a.value));
        const op = issue(run, x, n, 'call', r, args);
        if (n.result) run.locals[n.result] = { handle: op.id, type: 'OP<' + op.kind + '>' };
        return 'next';
      }
      case 'WAIT': {
        const w = { step: n.step, since: O.clock.t, text, mode: null };
        if (n.mode === 'until') w.mode = 'until';
        else {
          const e = n.expr;
          if (e.t === 'name') {
            const r = rtResolve(x, e.path);
            if (r.handle !== undefined) { w.mode = 'flag'; w.op = r.handle; w.flag = r.flag; }
            else if (r.val && r.val.handle !== undefined) { w.mode = 'flag'; w.op = r.val.handle; w.flag = 'done'; }
          }
          if (!w.mode) {
            const v = use(x, rtEval(x, e));
            if (O.isQty(v) && v.q === 'DURATION') { w.mode = 'delay'; w.until = O.clock.t + v.v; }
            else throw rtErr('R-TYPE-0001', 'WAIT needs handle.flag, a DURATION or UNTIL condition');
          }
        }
        if (n.timeout) {
          const tv = use(x, rtEval(x, n.timeout));
          if (!O.isQty(tv) || tv.q !== 'DURATION') throw rtErr('R-DIM-0010', 'TIMEOUT needs a DURATION');
          w.timeout = tv.v; w.deadline = O.clock.t + tv.v;
        }
        if (w.mode === 'flag') {
          const op = O.op.get(w.op);
          if (op && op.data && op.data.undelivered && !O.op.finished(op) && w.deadline !== undefined) op.data.ackBy = Math.max(op.data.ackBy, w.deadline);
        }
        run.wait = w;
        setStatus(run, 'waiting');
        trace(run, 'wait', n.step, text, w.mode === 'flag' ? `watching ${w.op} for ${w.flag}${w.deadline !== undefined ? ' until ' + O.clock.fmt(w.deadline) : ''}` : w.mode === 'delay' ? `until ${O.clock.fmt(w.until)}` : 'watching condition', { op: w.op || null });
        return 'wait';
      }
      case 'RUN': {
        const rkey = issuedKey(run, x.prog, n);
        const prior = rkey && ensureIssued(run, x.prog)[rkey];
        if (prior) { trace(run, 'run', n.step, text, `not restarted · ${prior.op || 'the child run'} was started by this run at r${prior.rev} step ${pad3(prior.step)}`, { child: prior.op }); return 'next'; }
        const target = findProgByName(n.name, x.prog);
        if (!target || target.kind !== 'procedure') throw rtErr('R-VAL-0001', `no installed procedure ${n.name}`);
        const rargs = {};
        for (const a of n.args || []) { const v = rtEval(x, a.value); rargs[a.name] = v && v.sample ? use(x, v) : v; }
        const cargs = coerceArgs(target, rargs);
        if (activeRuns(target.id).some((r) => sameArgs(r.args, cargs))) throw rtErr('R-RUN-0002', `${n.name} is already running`);
        if (run.depth + 1 > LIM.runDepth) throw rtErr('R-LIM-0001', `RUN nesting exceeds ${LIM.runDepth}`);
        if (!hostAlive(target.host)) throw rtErr('R-HOST-0001', `${target.host} is not operating`, { device: target.host });
        const c = startRun(target, { parent: run.id, depth: run.depth + 1, terminal: run.terminal, by: run.id, args: cargs, origin: Object.assign({}, run.origin || {}, { parent: run.id }) });
        if (c.error) throw rtErr(c.error, `${n.name} has no valid active revision`);
        if (rkey) run.issued[rkey] = { op: c.run.id, m: memberKey(n), rev: run.rev, step: n.step };
        run.wait = { step: n.step, since: O.clock.t, text, mode: 'run', child: c.run.id };
        setStatus(run, 'waiting');
        trace(run, 'run', n.step, text, `started ${c.run.id} (${target.name} r${target.activeRev})`, { child: c.run.id });
        return 'wait';
      }
      case 'IF': {
        const ok = asBool(x, rtEval(x, n.cond));
        const blk = ok ? n.blkThen : n.else ? n.blkElse : null;
        trace(run, 'if', n.step, text, ok ? 'condition TRUE' : 'condition FALSE' + (n.else ? ' · ELSE' : ''));
        if (blk) run.frames.push({ blk, i: 0 });
        return 'next';
      }
      case 'EACH': {
        const v = rtEval(x, n.group);
        const gid = groupIdOf(x, v);
        if (!gid) throw rtErr('R-TYPE-0001', 'EACH needs a device group');
        const items = O.equip.group(gid);
        if (items.length > LIM.each) throw rtErr('R-LIM-0001', `${gid} has ${items.length} members; EACH accepts ${LIM.each}`);
        const type = v.type && O.parseType(v.type) ? O.parseType(v.type).arg : null;
        trace(run, 'each', n.step, text, `${items.length} member${items.length === 1 ? '' : 's'}: ${items.join(', ') || '—'}`);
        if (items.length) { run.frames.push({ blk: n.blkBody, i: 0, each: { var: n.var, items, idx: 0, type } }); run.locals[n.var] = { ref: items[0], type }; }
        return 'next';
      }
      case 'REPORT': {
        const d = reportDiag(x, n);
        trace(run, 'report', n.step, text, `${d.id} ${d.code} · ${d.title}${d.device ? ' · ' + d.device : ''}${d.detail ? ' · ' + d.detail : ''}`, { diag: { id: d.id, code: d.code } });
        return 'next';
      }
      case 'LOG': {
        const parts = n.parts.map((e) => { try { const v = rtEval(x, e); return typeof v === 'string' ? v : v && v.sample ? fmtVal(v.v) + ' (' + v.quality + ')' : fmtVal(v); } catch (err) { if (err.rterr) return '[' + err.code + ']'; throw err; } });
        trace(run, 'log', n.step, text, parts.join(' '));
        return 'next';
      }
      case 'LET': {
        const v = rtEval(x, n.value);
        if (x.stateNames.has(n.name)) { x.prog.state[n.name] = v && v.sample ? use(x, v) : v; trace(run, 'let', n.step, text, `program state ${n.name} = ${fmtVal(x.prog.state[n.name])}`); }
        else { run.locals[n.name] = v; trace(run, 'let', n.step, text, `${n.name} = ${fmtVal(v)}`); }
        return 'next';
      }
      default: throw rtErr('R-INT-0001', 'unknown instruction ' + n.op);
    }
  }
  // Note: EACH accepts a group value, a group reference or a reading whose value is a registered group id (GROUP<X> observations).
  function groupIdOf(x, v0) {
    const v = v0 && v0.sample ? use(x, v0) : v0;
    if (!v) return null;
    if (typeof v === 'string') return (O.entity.get(v) || {}).family === 'group' ? v : null;
    if (v.group !== undefined) return v.group;
    if (v.ref !== undefined && (O.entity.get(v.ref) || {}).family === 'group') return v.ref;
    return null;
  }
  // Note: REPORT raises one catalogued device diagnostic carrying the run's origin; the program continues.
  function reportDiag(x, n) {
    let device = null, detail = '';
    for (const a of n.args || []) {
      const v = rtEval(x, a.value);
      if (a.name === 'device') { const u = v && v.sample ? use(x, v) : v; device = u && u.ref !== undefined ? u.ref : typeof u === 'string' ? u : null; }
      else if (a.name === 'detail') detail = typeof v === 'string' ? v : v && v.sample ? fmtVal(v.v) : fmtVal(v);
    }
    const c = ctxOf(x);
    return O.diag.raise({ code: n.code, device, detail, program: c.program, rev: c.rev, run: c.run, step: n.step, event: c.event || null, source: c.source || null, binding: c.binding || null, trigger: c.trigger || null, reporter: 'program ' + (x.prog ? x.prog.name : '') });
  }
  function inspectLines(rep) {
    const pad = (k) => k.padEnd(10);
    const out = [];
    const ks = { equipment: 'Equipment', interfaces: 'Interface', manual: 'Manual', location: 'Location', connection: 'Connection', source: 'Source' };
    for (const [k, lab] of Object.entries(ks)) if (rep[k] !== undefined && rep[k] !== null) out.push(pad(lab) + ' ' + (Array.isArray(rep[k]) ? rep[k].join(', ') : rep[k]));
    for (const [k, v] of Object.entries(rep)) if (!own(ks, k) && v !== null && v !== undefined && typeof v !== 'object') out.push(pad(k) + ' ' + v);
    return out;
  }
  function nextNode(run, comp) {
    for (;;) {
      const f = run.frames[run.frames.length - 1];
      if (!f) return null;
      const blk = comp.blocks[f.blk] || [];
      if (f.i < blk.length) { const node = blk[f.i]; f.i++; return node; }
      if (f.each && f.each.idx + 1 < f.each.items.length) { f.each.idx++; f.i = 0; run.locals[f.each.var] = { ref: f.each.items[f.each.idx], type: f.each.type }; continue; }
      if (f.each) delete run.locals[f.each.var];
      run.frames.pop();
    }
  }
  function opFailure(op) {
    const code = op.error && op.error.code;
    const def = code && O.diag.get(code);
    return rtErr(def ? code : 'R-OP-0004', `${op.id} ${op.member || op.kind} ${op.status}${op.error && op.error.detail ? ': ' + op.error.detail : ''}${code && !def ? ' (' + code + ')' : ''}`, { device: op.device, member: op.member, op: op.id, refs: op.error && op.error.refs ? [].concat(op.error.refs) : [] });
  }
  function checkWait(run, x) {
    const w = run.wait;
    const t = O.clock.t;
    const resume = (detail, extra) => { trace(run, 'resume', w.step, w.text, detail, extra); run.wait = null; setStatus(run, 'running'); return 'go'; };
    let op = null;
    if (w.mode === 'flag') {
      op = O.op.get(w.op);
      if (!op) return failRun(run, x, rtErr('R-WAIT-0004', `operation ${w.op} is not in the operation register`));
      if (op.flags && op.flags[w.flag] && !(w.flag === 'done' && O.op.failed(op))) return resume(`${w.flag} reported by ${op.id}`, { op: op.id });
      if (O.op.failed(op) || (op.flags && op.flags.failed && w.flag !== 'failed')) return failRun(run, x, opFailure(op));
      if (op.status === 'done' && w.flag !== 'done') return failRun(run, x, rtErr('R-WAIT-0003', `${op.id} finished without reporting ${w.flag}`, { device: op.device, member: op.member, op: op.id }));
    } else if (w.mode === 'delay') {
      if (t >= w.until - 1e-9) return resume('elapsed');
    } else if (w.mode === 'until') {
      if (!(w.next > t)) {
        w.next = t + LIM.ruleEval;
        const node = x.comp.byStep[w.step];
        const ok = node ? asBool(x, rtEval(x, node.cond)) : false;
        if (ok) return resume('condition TRUE');
      }
    } else if (w.mode === 'run') {
      const c = runs.get(w.child);
      if (!c) return failRun(run, x, rtErr('R-RUN-0001', `${w.child} record unavailable`));
      if (c.status === 'done') return resume(`${c.id} complete`, { child: c.id });
      if (c.status === 'failed' || c.status === 'stopped') return failRun(run, x, rtErr('R-RUN-0001', `${c.id} ${c.status}${c.diag ? ' · ' + c.diag.code + ' at step ' + pad3(c.diag.step) : ''}`, { device: c.diag ? c.diag.device : null, child: c.id }));
    }
    if (w.deadline !== undefined && t >= w.deadline - 1e-9) {
      if (op && op.data && op.data.undelivered && !O.op.finished(op)) { expirePlaceholder(op); return failRun(run, x, opFailure(op)); }
      // Note: the operation keeps running; its later outcome is recorded in this trace as an observation (no retry).
      if (op && !O.op.finished(op)) lateAny = true;
      if (op && !O.op.finished(op)) run.late = { op: op.id, step: w.step, flag: w.flag || null, text: w.text, since: t };
      return failRun(run, x, rtErr('R-WAIT-0001', `no ${w.flag || 'report'} within ${fmtAge(w.timeout)}${op ? `; ${op.id} remains ${op.status}` : ''}`, { device: op ? op.device : null, member: op ? op.member : null, op: op ? op.id : null }));
    }
    return 'pending';
  }
  function expirePlaceholder(op) { O.op.update(op, { status: 'failed', error: { code: op.data.linkError || 'E-LINK-0217', detail: 'no acknowledgement received from ' + op.device }, note: 'acknowledgement window closed' }); }
  // Note: apply boundary: the position maps by instruction identity (never by step number); unissued old instructions retire, handles and locals persist, settings rebind.
  function migrate(run, p) {
    const oldIx = ixOf(p, run.rev);
    const newIx = ixOf(p, p.activeRev);
    if (!newIx) return;
    const newC = newIx.c;
    const from = run.rev;
    ensureIssued(run, p);
    const plan = oldIx ? planContinuation(run, oldIx, newIx) : { ok: false, why: `r${from} is no longer stored` };
    if (!plan.ok) {
      // Attention: apply refuses this case (V-STATE-0196); ending the run is the fail-safe when it still arises.
      trace(run, 'init', run.wait ? run.wait.step : run.step, 'controller continuation cannot be mapped', `r${from} → r${p.activeRev}: ${plan.why}; run ended without continuing · issued operations continue on the equipment`);
      run.wait = null; run.ended = O.clock.t;
      setStatus(run, 'stopped');
      save('run stopped', true);
      return;
    }
    let note;
    const w = run.wait;
    const wn = plan.waitNode;
    if (w && plan.wait === 'keep') {
      const moved = w.step !== wn.step;
      w.step = wn.step;
      w.text = instrText(wn);
      note = `${w.mode === 'run' ? 'RUN' : 'WAIT'} continues as step ${pad3(wn.step)}${moved ? ' (renumbered)' : ''}${w.op ? ' on ' + w.op : w.child ? ' on ' + w.child : ''}`;
    } else if (w && plan.wait === 'rerun') { run.wait = null; note = `WAIT changed; step ${pad3(wn.step)} is evaluated again${w.op ? ' · ' + w.op + ' continues on the equipment' : ''}`; }
    else if (w) { run.wait = null; note = `waiting instruction retired; ${w.op ? w.op + ' continues on the equipment' : w.child ? w.child + ' continues' : 'its work continues'}`; }
    else note = 'next instruction taken from the new revision';
    run.frames = plan.frames;
    // Note: an issued call kept by identity but given another RESULT name hands its operation handle to that name.
    for (const [nid, nn] of newIx.byId) {
      const on = oldIx.byId.get(nid);
      if (on && nn.result && on.result && nn.result !== on.result && run.locals[on.result] && run.locals[on.result].handle !== undefined && !run.locals[nn.result]) run.locals[nn.result] = run.locals[on.result];
    }
    for (const nm of run.settingNames || []) delete run.locals[nm];
    const ns = bindSettings(newC.ast);
    Object.assign(run.locals, ns);
    // Note: operands from the binding or RUN that started this run keep overriding the rebound settings.
    if (run.args) for (const [k, v] of Object.entries(run.args)) if (own(ns, k)) run.locals[k] = v;
    run.settingNames = Object.keys(ns);
    run.rev = p.activeRev;
    if (run.wait && run.wait.mode !== 'run') {
      const nn = wn;
      const x = mkX(run, p, newC);
      try {
        if (nn && nn.timeout) { const tv = use(x, rtEval(x, nn.timeout)); if (O.isQty(tv) && tv.q === 'DURATION') { run.wait.timeout = tv.v; run.wait.deadline = run.wait.since + tv.v; } }
        else if (nn) { delete run.wait.deadline; delete run.wait.timeout; }
        if (run.wait.mode === 'delay' && nn && nn.expr) { const v = use(x, rtEval(x, nn.expr)); if (O.isQty(v) && v.q === 'DURATION') run.wait.until = run.wait.since + v.v; }
      } catch (e) { if (!e.rterr) throw e; }
    }
    if (!run.wait && run.status === 'waiting') setStatus(run, 'running');
    trace(run, 'apply', run.wait ? run.wait.step : null, `revision r${run.rev} active`, `r${from} → r${run.rev} at the interpreter boundary · ${note}`);
  }
  function advanceRun(run, budget) {
    const p = progs.get(run.program);
    if (!p) { run.status = 'stopped'; run.ended = O.clock.t; return 0; }
    const x0 = { run, prog: p, comp: null, locals: run.locals, host: run.host, terminal: run.terminal, rev: run.rev, stateNames: new Set(), localNames: new Set(), step: run.step };
    if (!hostAlive(run.host)) {
      const e = O.diag.raise({ code: 'R-HOST-0001', detail: `${run.host} stopped operating; issued operations and physical effects persist`, device: run.host, program: run.program, rev: run.rev, run: run.id, step: run.wait ? run.wait.step : run.step });
      run.diag = diagSummary(e, {});
      trace(run, 'stop', run.wait ? run.wait.step : run.step, run.wait ? run.wait.text : '', `R-HOST-0001 · ${e.title}`, { diag: run.diag });
      run.wait = null; run.ended = O.clock.t;
      setStatus(run, 'stopped');
      save('run stopped', true);
      return 0;
    }
    if (p.activeRev !== null && run.rev !== p.activeRev && compiled(p, p.activeRev)) migrate(run, p);
    const comp = compiled(p, run.rev);
    if (!comp) { failRun(run, x0, rtErr('R-VAL-0001', `r${run.rev} is not readable`)); return 0; }
    const x = mkX(run, p, comp);
    let n = 0;
    try {
      while (n < budget) {
        if (run.status === 'waiting') { const r = checkWait(run, x); if (r !== 'go') break; }
        if (run.status !== 'running') break;
        const node = nextNode(run, comp);
        if (!node) { finishRun(run); break; }
        n++;
        run.count++;
        if (run.count > LIM.runTotal) { failRun(run, x, rtErr('R-LIM-0001', `more than ${LIM.runTotal} instructions`)); break; }
        const r = execNode(run, x, node);
        if (r === 'fail') break;
      }
    } catch (e) {
      if (e && e.rterr) failRun(run, x, e);
      else { H.warn('ops-lang interpreter fault in ' + run.id + ': ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)); failRun(run, x, rtErr('R-INT-0001', String((e && e.message) || e))); }
    }
    return n;
  }
  // Note: an operation that outlived its WAIT TIMEOUT reports its final status into the failed run's trace once (the timeout diagnostic stays).
  // Note: lateAny is false once no run has an outstanding late observation (skips the scan).
  let lateAny = true;
  function lateTick() {
    if (!lateAny) return;
    lateAny = false;
    for (const r of runs.values()) {
      const L = r.late;
      if (!L) continue;
      lateAny = true;
      const op = O.op.get(L.op);
      if (!op) { delete r.late; continue; }
      if (!O.op.finished(op)) continue;
      const ok = op.status === 'done' && !O.op.failed(op);
      const after = fmtAge(O.clock.t - L.since);
      const code = op.error && op.error.code;
      trace(r, 'observe', L.step, `${op.id} ${op.member || op.kind || 'operation'} ${op.status} ${after} after the timeout`, `${ok ? (L.flag ? L.flag + ' reported' : 'completed') : code ? code + (op.error.detail ? ' · ' + op.error.detail : '') : op.status}${op.note ? ' · ' + op.note : ''} · observation only; the run stays ${r.status}`, { op: op.id, late: true });
      delete r.late;
      emit('run', r.id, { status: r.status, observed: op.id });
      save('late operation outcome');
    }
  }
  function runsTick() {
    const t = O.clock.t;
    queueTick();
    for (let i = S.pending.length - 1; i >= 0; i--) {
      const op = O.op.get(S.pending[i]);
      if (!op || O.op.finished(op)) { S.pending.splice(i, 1); continue; }
      if (op.data && t >= op.data.ackBy - 1e-9) { expirePlaceholder(op); S.pending.splice(i, 1); }
    }
    lateTick();
    let budget = LIM.perTick;
    for (const run of runs.values()) {
      if (budget <= 0) break;
      if (run.status !== 'running' && run.status !== 'waiting') continue;
      budget -= Math.max(1, advanceRun(run, Math.min(LIM.perRunTick, budget)));
    }
  }

  // ------------------------------------------------------------ §12 bindings, event triggers and invocation
  // Note: binding entries of a program's active revision: a BINDING block (id = program id) and top-level ON lines (id = program:source:EVENT).
  const entryCache = new Map();
  function entriesOf(p) {
    const txt = activeText(p);
    if (txt === null) return [];
    const hit = entryCache.get(p.id);
    if (hit && hit.text === txt && hit.rev === p.activeRev) return hit.list;
    const pr = parseCached(txt);
    const list = [];
    if (pr.ok) {
      const ast = pr.ast;
      const r = p.revisions.find((x) => x.rev === p.activeRev) || {};
      const mk = (on, id, kind) => ({ id, kind, prog: p.id, rev: p.activeRev, source: on.source, event: on.event, group: !!on.group, target: on.target, targetId: (r.targets && r.targets[on.target]) || null, args: on.args || [], repeat: on.repeat || 'BUSY', line: on.line, self: ast.kind === 'procedure' && on.target === ast.name });
      if (ast.kind === 'binding' && !ast.list && ast.binding && ast.binding.source) list.push(mk(ast.binding, p.id, 'binding'));
      const seen = {};
      for (const on of ast.ons) { const k = (on.group ? 'GROUP:' : '') + on.source + ':' + on.event; seen[k] = (seen[k] || 0) + 1; list.push(mk(on, p.id + ':' + k + (seen[k] > 1 ? '#' + seen[k] : ''), 'on')); }
      // Note: a RULE with an ON trigger subscribes itself; its STEPS are the receiver.
      if (ast.kind === 'rule' && ast.trigger && ast.trigger.on) { const b = mk(ast.trigger.on, p.id + ':trigger', 'rule'); b.target = p.name; b.targetId = p.id; b.self = true; b.repeat = ast.trigger.repeat || 'IGNORE'; list.push(b); }
    }
    entryCache.set(p.id, { text: txt, rev: p.activeRev, list });
    return list;
  }
  function targetOf(b) {
    const bp = progs.get(b.prog);
    if (b.self) return bp;
    return (b.targetId && progs.get(b.targetId)) || findProgByName(b.target, bp) || null;
  }
  // Note: subscriptions are derived from installed source; reinstalling replaces them by id (never duplicates) and installing fires nothing.
  let watchDirty = true;
  const opWatch = new Set();
  const hostWatch = new Set();
  function resubscribe(p) {
    watchDirty = true;
    if (!O.events || typeof O.events.subscribe !== 'function') return;
    O.events.unsubscribeWhere({ owner: 'lang', program: p.id });
    subscribeEntries(p);
  }
  function subscribeEntries(p) {
    for (const b of entriesOf(p)) {
      const tp = targetOf(b);
      const meta = { id: b.id, kind: b.kind, program: p.id, rev: b.rev, entry: tp ? tp.id : b.target, host: p.host, repeat: b.repeat, owner: 'lang', line: b.line };
      const fn = b.kind === 'rule' ? (ev) => ruleEvent(b, ev) : (ev) => deliver(b, ev);
      if (b.group) for (const m of O.equip.group(b.source)) O.events.subscribe(m, b.event, fn, Object.assign({}, meta, { id: b.id + '@' + m, group: b.source }));
      else O.events.subscribe(b.source, b.event, fn, meta);
    }
  }
  function resubscribeAll() {
    watchDirty = true;
    if (!O.events || typeof O.events.subscribe !== 'function') return;
    O.events.unsubscribeWhere({ owner: 'lang' });
    for (const p of progs.values()) subscribeEntries(p);
  }
  function rebuildWatch() {
    watchDirty = false;
    opWatch.clear(); hostWatch.clear();
    for (const p of progs.values()) for (const b of entriesOf(p)) {
      const srcs = b.group ? O.equip.group(b.source) : [b.source];
      for (const src of srcs) {
        if (b.event === 'DONE' || b.event === 'FAILED') opWatch.add(src);
        else if (b.event === 'STARTUP') hostWatch.add(src);
      }
    }
  }
  function bindHist(p, id) {
    if (!p.bindState) p.bindState = {};
    return p.bindState[id] || (p.bindState[id] = { count: 0, started: 0, ignored: 0, busy: 0, queued: 0, cancelled: 0, refused: 0, last: null, history: [] });
  }
  function histPush(h, rec) { h.last = rec; h.history.push(rec); if (h.history.length > 12) h.history.shift(); }
  const activeRuns = (pid) => [...runs.values()].filter((r) => r.program === pid && (r.status === 'running' || r.status === 'waiting'));
  // Note: a repeated input ends the receiver's active execution (REPEAT CANCEL); issued operations continue, equipment is stopped only by installed logic.
  function cancelRun(r, origin) {
    for (const c of runs.values()) if (c.parent === r.id && (c.status === 'running' || c.status === 'waiting')) cancelRun(c, origin);
    const e = O.diag.raise({ code: 'R-RUN-0005', detail: 'cancelled · ' + originText(origin), program: r.program, rev: r.rev, run: r.id, step: r.wait ? r.wait.step : r.step, event: origin.event || null, source: origin.source || null, binding: origin.binding || null });
    r.diag = diagSummary(e, {});
    trace(r, 'stop', r.wait ? r.wait.step : r.step, 'execution cancelled', 'issued operations continue on the equipment · ' + originText(origin), { diag: r.diag, origin });
    r.wait = null; r.ended = O.clock.t;
    setStatus(r, 'stopped');
    save('run cancelled', true);
  }
  // Note: starts the receiving procedure under its repeat policy; o = {origin, args, policy, hist, by}.
  function invoke(tp, o) {
    const og = o.origin;
    const h = o.hist || null;
    const rec = { t: O.clock.t, event: og.event || null, source: og.source || null, result: null, run: null };
    const done = (result, extra) => { rec.result = result; if (h) { if (h[result] !== undefined) h[result]++; histPush(h, rec); } return Object.assign({ ok: result !== 'refused' && result !== 'busy', note: result }, extra || {}); };
    if (!tp) return done('refused', { code: 'V-RUN-0180', note: 'no receiving procedure' });
    if (tp.kind !== 'procedure') return done('refused', { code: 'R-RUN-0004', note: `${tp.name} is a ${tp.kind}; bindings start procedures` });
    if (tp.activeRev === null || !compiled(tp, tp.activeRev)) return done('refused', { code: 'R-VAL-0001', diag: O.diag.raise({ code: 'R-VAL-0001', detail: `${tp.name} has no valid active revision`, program: tp.id, event: og.event, source: og.source, binding: og.binding }) });
    let args = o.args || null;
    try { args = coerceArgs(tp, args); } catch (e) { if (!e || !e.rterr) throw e; return done('refused', { code: e.code, diag: O.diag.raise({ code: e.code, detail: `${tp.name} operands: ${e.detail}`, program: tp.id, event: og.event, source: og.source, binding: og.binding }) }); }
    // Note: "work is active" means an execution of the receiver with the same operands (two lifts may run one landing-request procedure at once).
    const act = activeRuns(tp.id).filter((r) => sameArgs(r.args, args));
    const policy = o.policy || 'BUSY';
    if (act.length) {
      if (policy === 'IGNORE') { plog(tp, `input ${og.source || ''} ${og.name || ''} ignored: ${act[0].id} active`); return done('ignored', { note: `ignored · ${act[0].id} active` }); }
      if (policy === 'CANCEL') { for (const r of act) cancelRun(r, og); plog(tp, `${act.map((r) => r.id).join(', ')} cancelled by ${originText(og)}`); return done('cancelled', { note: 'cancelled ' + act.map((r) => r.id).join(', ') }); }
      if (policy === 'QUEUE') {
        if (!tp.queue) tp.queue = [];
        if (tp.queue.length < LIM.queue) {
          tp.queue.push({ origin: og, args, by: o.by || null, t: O.clock.t });
          S.queued.add(tp.id);
          plog(tp, `input queued (${tp.queue.length}) · ${originText(og)}`);
          emit('queue', tp.id, { length: tp.queue.length });
          save('input queued', true);
          return done('queued', { queued: true, note: `queued ${tp.queue.length} behind ${act[0].id}` });
        }
      }
      const d = O.diag.raise({ code: 'R-RUN-0006', detail: `${tp.name} is active (${act[0].id})${policy === 'QUEUE' ? '; queue full (' + LIM.queue + ')' : ''}; ${og.source || 'input'} ${og.name || ''} not accepted`, program: tp.id, rev: tp.activeRev, event: og.event || null, source: og.source || null, binding: og.binding || null });
      emit('busy', tp.id, { source: og.source, binding: og.binding, diag: d.id });
      return done('busy', { code: 'R-RUN-0006', diag: d, note: `busy · ${act[0].id} active` });
    }
    if (!hostAlive(tp.host)) return done('refused', { code: 'R-HOST-0001', diag: O.diag.raise({ code: 'R-HOST-0001', detail: `${tp.host} is not operating; ${tp.name} was not started`, device: tp.host, program: tp.id, event: og.event, source: og.source, binding: og.binding }) });
    const r = startRun(tp, { origin: og, args, by: o.by || null });
    if (r.error) return done('refused', { code: r.error });
    rec.run = r.run.id;
    return done('started', { id: r.run.id, run: r.run.id, note: 'started ' + r.run.id });
  }
  function evalArgs(bp, b, ev) {
    const x = { run: null, prog: bp, comp: null, locals: { event: { evt: ev }, EVENT: { evt: ev } }, host: bp.host, terminal: null, rev: bp.activeRev, stateNames: new Set(), localNames: new Set(), step: null, quietReads: true };
    const out = {};
    for (const a of b.args) { const v = rtEval(x, a.value); out[a.name] = v && v.sample ? use(x, v) : v; }
    return out;
  }
  // Note: event → binding → receiving program; depends on the binding's actual host and its path to the receiver's host.
  function deliver(b, ev) {
    const bp = progs.get(b.prog);
    if (!bp || bp.activeRev !== b.rev) return { ok: false, code: 'R-VAL-0001', note: 'binding revision retired' };
    const h = bindHist(bp, b.id);
    h.count++;
    const og = { event: ev.id, name: ev.event, source: ev.source, binding: b.id, trigger: null, rev: b.rev, program: bp.id, parent: null, cause: ev.parent || null };
    const refuse = (code, detail) => { const d = O.diag.raise({ code, detail, device: bp.host || null, program: bp.id, rev: b.rev, event: ev.id, source: ev.source, binding: b.id }); h.refused++; histPush(h, { t: O.clock.t, event: ev.id, source: ev.source, result: 'refused', code }); return { ok: false, code, diag: d, note: 'refused ' + code }; };
    if (!hostAlive(bp.host)) return refuse('R-HOST-0001', `${bp.host} (host of binding ${b.id}) is not operating; ${ev.source} ${ev.event} was not handled`);
    const tp = targetOf(b);
    if (!tp) return refuse('V-RUN-0180', `binding ${b.id}: no installed procedure ${b.target}`);
    if (bp.host && tp.host && bp.host !== tp.host && O.entity.has(bp.host) && O.entity.has(tp.host) && !O.net.reachable(bp.host, tp.host)) return refuse('R-HOST-0002', `no path from ${bp.host} (binding ${b.id}) to ${tp.host} (host of ${tp.name})`);
    let args = null;
    try { args = evalArgs(bp, b, ev); } catch (e) { if (!e || !e.rterr) throw e; return refuse(e.code, `binding ${b.id} operands: ${e.detail}`); }
    return invoke(tp, { origin: og, args, policy: b.repeat, hist: h, by: 'binding ' + b.id });
  }
  const argKey = (a) => { if (!a) return ''; const ks = Object.keys(a).sort(); return ks.length ? JSON.stringify(ks.map((k) => [k, a[k]])) : ''; };
  const sameArgs = (a, b) => argKey(a) === argKey(b);
  // Note: operand values take the receiver's declared setting types: ids become references, op ids become handles; a non-conforming id refuses the start.
  function coerceArgs(tp, args) {
    if (!args || !Object.keys(args).length) return null;
    const txt = activeText(tp);
    const ast = txt !== null ? parseCached(txt).ast : null;
    const out = {};
    for (const [k, v] of Object.entries(args)) {
      const d = ast ? ast.settings.find((x) => x.name === k) : null;
      const T = d ? typeInfo(d.type) : { k: 'any' };
      if (T.k === 'handle' && typeof v === 'string') { if (!O.op.get(v)) throw rtErr('R-WAIT-0004', `${k} = ${v} is not in the operation register`); out[k] = { handle: v, type: d.type }; }
      else if (T.k === 'ref' && typeof v === 'string') { if (!O.entity.has(v)) throw rtErr('R-REF-0001', `${k} = ${v} is not registered aboard`, { device: v }); if (d.type !== 'EQUIP' && !O.conforms(v, d.type)) throw rtErr('R-TYPE-0002', `${v} does not declare ${d.type}`, { device: v }); out[k] = { ref: v, type: d.type }; }
      else if (T.k === 'group' && typeof v === 'string') out[k] = { group: v, type: d.type };
      else if (T.k === 'ref' && v && v.ref !== undefined && d.type !== 'EQUIP' && !O.conforms(v.ref, d.type)) throw rtErr('R-TYPE-0002', `${v.ref} does not declare ${d.type}`, { device: v.ref });
      else out[k] = v;
    }
    return out;
  }
  // Note: event-triggered RULE: REARM gates repeated starts, REPEAT decides what happens while its run is active.
  function ruleEvent(b, ev) {
    const p = progs.get(b.prog);
    if (!p || p.activeRev !== b.rev || !p.rule) return { ok: false, code: 'R-VAL-0001', note: 'trigger revision retired' };
    const comp = compiled(p, p.activeRev);
    const T = comp && comp.ast.trigger;
    if (!T) return { ok: false, code: 'R-VAL-0001' };
    const st = p.rule;
    if (!hostAlive(p.host)) { const d = O.diag.raise({ code: 'R-HOST-0001', detail: `${p.host} is not operating; ${ev.source} ${ev.event} not handled by ${p.name}`, program: p.id, event: ev.id, source: ev.source, trigger: p.id }); return { ok: false, code: 'R-HOST-0001', diag: d }; }
    if (!st.armed && T.rearm) {
      const x = ruleCtx(p, comp);
      const rd = T.rearm.after ? durOf(x, T.rearm.after) : durOf(x, T.rearm.cond);
      if (rd !== null) { if (st.lastFire !== null && O.clock.t - st.lastFire >= rd - 1e-9) st.armed = true; }
      else { const rr = ruleEval(p, x, T.rearm.cond); if (!rr.err && rr.v) st.armed = true; }
      if (st.armed) plog(p, 'rearmed');
    }
    if (!st.armed) { plog(p, `${ev.source} ${ev.event} (${ev.id}) while not rearmed; not started`); return { ok: true, note: 'not rearmed' }; }
    const consumed = fireRule(p, `ON ${ev.source} ${ev.event}`, T, ev);
    if (consumed && T.rearm) st.armed = false;
    const last = st.history && st.history[st.history.length - 1];
    return last && last.run ? { ok: true, id: last.run, run: last.run } : { ok: true, note: last ? last.result : 'handled' };
  }
  // Note: internal entry for equipment operations implemented as programs (the device keeps its op and completes it when the run ends).
  P.invoke = (id, o = {}) => {
    const tp = progs.get(id) || findProgByName(id);
    const ctx = o.ctx || {};
    const og = Object.assign({ event: ctx.event || null, name: o.name || ctx.name || 'REQUEST', source: ctx.source || ctx.device || ctx.terminal || 'system', binding: ctx.binding || null, trigger: ctx.trigger || null, rev: ctx.rev || null, program: ctx.program || null, parent: ctx.run || null }, o.origin || {});
    const r = invoke(tp, { origin: og, args: o.args || null, policy: o.policy || 'BUSY', by: o.by || og.source });
    return { ok: r.ok, runId: r.run || null, note: r.note, code: r.code || null, queued: !!r.queued, diags: r.diag ? [r.diag] : [] };
  };
  // Note: queued inputs start in arrival order once the receiver is idle (accepted work, not a replay).
  function queueTick() {
    if (!S.queued.size) return;
    for (const pid of [...S.queued]) {
      const tp = progs.get(pid);
      if (!tp || !tp.queue || !tp.queue.length) { S.queued.delete(pid); continue; }
      const qi = tp.queue.findIndex((q) => !activeRuns(pid).some((r) => sameArgs(r.args, q.args)));
      if (qi < 0) continue;
      const q = tp.queue.splice(qi, 1)[0];
      if (!tp.queue.length) S.queued.delete(pid);
      const r = invoke(tp, { origin: q.origin, args: q.args, policy: 'BUSY', by: q.by });
      const run = r.run ? runs.get(r.run) : null;
      if (run) trace(run, 'queue', null, 'started from the queue', `accepted ${O.clock.fmt(q.t)} · ${originText(q.origin)}`);
      else plog(tp, `queued input from ${O.clock.fmt(q.t)} not started: ${r.code || r.note}`);
    }
  }
  // Note: operation completion events (<device>.<member> DONE|FAILED, <device> DONE|FAILED), fired once per operation.
  const opFired = new Set();
  const opFiredQ = [];
  function onOpEvent(o) {
    if (!o || !o.id || !O.op.finished(o)) return;
    if (watchDirty) rebuildWatch();
    if (!opWatch.size || opFired.has(o.id)) return;
    const k1 = o.device && o.member ? o.device + '.' + o.member : null;
    const h1 = !!k1 && opWatch.has(k1), h2 = !!o.device && opWatch.has(o.device);
    if (!h1 && !h2) return;
    opFired.add(o.id); opFiredQ.push(o.id);
    if (opFiredQ.length > 600) opFired.delete(opFiredQ.shift());
    const name = O.op.failed(o) ? 'FAILED' : 'DONE';
    const og = o.origin || {};
    const payload = { op: o.id, status: o.status, code: o.error && o.error.code ? o.error.code : '', member: o.member || '' };
    const ctx = { event: og.event || null, program: og.program || null, run: og.run || null, rev: og.rev || null, op: o.id, host: og.host || null };
    if (h1) O.events.fire(k1, name, payload, ctx);
    if (h2) O.events.fire(o.device, name, payload, ctx);
  }
  // Note: STARTUP is the actual start of equipment after a loss of operation; first sight, Save and session resume never fire it.
  function hostTick() {
    if (watchDirty) rebuildWatch();
    if (!hostWatch.size) return;
    for (const h of hostWatch) {
      const up = hostAlive(h);
      const was = S.hostUp[h];
      S.hostUp[h] = up;
      if (was === false && up) O.events.fire(h, 'STARTUP', { reason: 'operation restored' }, { host: h });
    }
  }

  // ------------------------------------------------------------ §12 controllers (cyclic programs; compiled from the installed revision)
  let ctlDirty = true;
  let ctlProgs = [];
  let ruleProgs = [];
  const ctlX = new WeakMap();
  function rebuildCtl() {
    ctlDirty = false;
    ctlProgs = [...progs.values()].filter((p) => p.kind === 'controller' && p.activeRev !== null);
    // Note: this order is the execution order of every tick and the first-cycle stagger rank, so late-installed controllers run after all original ones and displace none.
    ctlProgs.sort((a, b) => ((a.late ? 1 : 0) - (b.late ? 1 : 0)) || (a.id < b.id ? -1 : 1));
    // Note: rule candidates in program insertion order (same order the full scan had).
    ruleProgs = [...progs.values()].filter((p) => p.kind === 'rule');
  }
  function ctlRec(p) { return p.ctl || (p.ctl = { status: 'waiting', cycles: 0, next: 0, last: null, out: {}, diag: null, errors: 0, log: [], rev: null, since: null }); }
  function ctlLog(st, text) { st.log.push({ t: O.clock.t, text }); if (st.log.length > 20) st.log.shift(); }
  // Note: closure compiler for controller revisions; settings are revision constants, every other name resolves like the interpreter.
  function cExpr(e, C) {
    switch (e.t) {
      case 'num': case 'str': case 'bool': { const v = e.v; return () => v; }
      case 'qty': { const v = O.qty(e.dim, e.num, e.unit); return () => v; }
      case 'time': { const v = { time: e.h * 60 + e.mi }; return () => v; }
      case 'par': return cExpr(e.a, C);
      case 'neg': { const a = cExpr(e.a, C); return (x) => { const v = use(x, a(x)); if (O.isQty(v)) return { q: v.q, v: -v.v, u: v.u }; if (typeof v === 'number') return -v; throw rtErr('R-TYPE-0001', 'minus needs a number'); }; }
      case 'not': { const a = cExpr(e.a, C); return (x) => !asBool(x, a(x)); }
      case 'fn': {
        const as = e.args.map((a) => cExpr(a, C)), nm = e.name;
        // Note: numeric fast path (both plain numbers or quantities of one dimension); anything else takes the checked general path.
        const num1 = (a) => (typeof a === 'number' ? a : a && a.v);
        const mk = (a, r) => (typeof a === 'number' ? r : { q: a.q, v: r, u: a.u });
        const same = (a, b) => (typeof a === 'number' ? typeof b === 'number' : typeof b === 'object' && b !== null && typeof b.v === 'number' && b.q === a.q && typeof a.v === 'number');
        if (nm === 'clamp') { const [f0, f1, f2] = as; return (x) => { const a = use(x, f0(x)), lo = use(x, f1(x)), hi = use(x, f2(x)); if (same(a, lo) && same(a, hi) && Number.isFinite(num1(a))) return mk(a, Math.min(Math.max(num1(a), num1(lo)), num1(hi))); return callFn(nm, [a, lo, hi]); }; }
        if (nm === 'min' || nm === 'max') { const [f0, f1] = as, mx = nm === 'max'; return (x) => { const a = use(x, f0(x)), b = use(x, f1(x)); if (same(a, b) && Number.isFinite(num1(a)) && Number.isFinite(num1(b))) return mk(a, mx ? Math.max(num1(a), num1(b)) : Math.min(num1(a), num1(b))); return callFn(nm, [a, b]); }; }
        if (nm === 'abs') { const [f0] = as; return (x) => { const a = use(x, f0(x)); if (typeof a === 'number' || (a && typeof a.v === 'number' && O.DIMS[a.q])) return mk(a, Math.abs(num1(a))); return callFn(nm, [a]); }; }
        return (x) => callFn(nm, as.map((f) => use(x, f(x))));
      }
      case 'name': return cName(e, C);
      case 'bin': {
        const a = cExpr(e.a, C), b = cExpr(e.b, C), op = e.op;
        if (op === 'AND' || op === 'OR') return (x) => logic3(x, op, a, b);
        if (CMP.has(op)) return (x) => cmpVals(use(x, a(x)), use(x, b(x)), op);
        return (x) => arith(use(x, a(x)), use(x, b(x)), op);
      }
      default: return () => { throw rtErr('R-INT-0001', 'unknown expression'); };
    }
  }
  function logic3(x, op, fa, fb) {
    let ea = null, a = null;
    try { a = asBool(x, fa(x)); } catch (err) { if (!isSmp(err)) throw err; ea = err; }
    if (ea === null && op === 'AND' && !a) return false;
    if (ea === null && op === 'OR' && a) return true;
    const b = asBool(x, fb(x));
    if (ea === null) return b;
    if (op === 'AND' && !b) return false;
    if (op === 'OR' && b) return true;
    throw ea;
  }
  function cName(e, C) {
    const parts = e.path.split('.');
    const p0 = parts[0];
    if (own(C.settings, p0) && !C.localNames.has(p0)) {
      const v = C.settings[p0];
      if (parts.length === 1) return () => v;
      if (v && typeof v === 'object' && v.ref !== undefined && parts.length <= 3) {
        const dev = v.ref, member = parts[1], suffix = parts[2] || null, refType = v.type && O.catalog.get(v.type) ? v.type : null;
        const rd = ctlReader(dev, member, refType);
        return (x) => { const s = rd(x); return suffix ? sampleField(s, suffix) : s; };
      }
    }
    // Note: EACH members read through one cached reader per member device.
    if (C.eachVars && C.eachVars.has(p0) && (parts.length === 2 || parts.length === 3)) {
      const member = parts[1], suffix = parts[2] || null, cache = new Map();
      return (x) => {
        const loc = x.locals[p0];
        if (!loc || loc.ref === undefined || !O.equip.get(loc.ref)) return rtEval(x, e);
        let rd = cache.get(loc.ref);
        if (!rd) { rd = ctlReader(loc.ref, member, loc.type && O.catalog.get(loc.type) ? loc.type : null); if (cache.size < 256) cache.set(loc.ref, rd); }
        const s = rd(x);
        return suffix ? sampleField(s, suffix) : s;
      };
    }
    // Note: a field of a local sample (pos.quality) without the generic resolver.
    if (parts.length === 2 && C.localNames.has(p0) && !C.stateNames.has(p0) && !own(C.settings, p0)) { const f = parts[1]; return (x) => { const loc = x.locals[p0]; return loc && loc.sample ? sampleField(loc, f) : rtEval(x, e); }; }
    if (parts.length === 1 && C.stateNames.has(p0) && !C.localNames.has(p0)) return (x) => x.prog.state[p0];
    if (parts.length === 1 && C.localNames.has(p0) && !C.stateNames.has(p0)) return (x) => { const v = x.locals[p0]; if (v === undefined && !own(x.locals, p0)) throw rtErr('R-NAME-0001', `${p0} has no value yet`); return v; };
    // Note: a bare word that names no declaration and no registered entity is an enumeration value.
    if (parts.length === 1 && !own(C.settings, p0) && !C.stateNames.has(p0) && !C.localNames.has(p0) && !O.entity.get(p0)) { const v = { enum: p0 }; return () => v; }
    return (x) => rtEval(x, e);
  }
  // Note: controller fast path: member declaration per catalogue generation, conformance once per second and host → device reachability once per tick, then the device endpoint directly (the same checks dispatch makes).
  const devCache = new Map();
  // Note: catalogue type known (latest version), memoised per catalogue generation; catalog.get without a version scans every declaration.
  const catMemo = new Map();
  let catMemoGen = -1;
  function catHas(t) {
    if (catMemoGen !== O.catalog.gen) { catMemo.clear(); catMemoGen = O.catalog.gen; }
    let r = catMemo.get(t);
    if (r === undefined) { r = !!O.catalog.get(t); if (catMemo.size < 500) catMemo.set(t, r); }
    return r;
  }
  function devEntry(dev) { let d = devCache.get(dev); if (!d) { d = { rTick: -1, rHost: null, reach: false, cTick: -1, cType: null, conf: false }; devCache.set(dev, d); } return d; }
  // Note: a controller notices a lost or restored path within one second (its link watchdog period), not within the same tick.
  function reachOnce(host, dev, d0) {
    const d = d0 || devEntry(dev);
    const tick = O.clock.tick;
    if (d.rHost !== host || tick - d.rTick >= 4 || tick < d.rTick) { d.rTick = tick; d.rHost = host; d.reach = O.net.reachable(host, dev); }
    return d.reach;
  }
  const hostTickCache = new Map();
  function hostAliveTick(h) {
    if (!h) return true;
    const tick = O.clock.tick;
    let e = hostTickCache.get(h);
    if (!e) { e = { tick: -1, up: false }; hostTickCache.set(h, e); }
    if (e.tick !== tick) { e.tick = tick; e.up = hostAlive(h); }
    return e.up;
  }
  function conformsOnce(dev, type, d0) {
    const d = d0 || devEntry(dev);
    const tick = O.clock.tick;
    if (d.cType !== type || tick - d.cTick >= 4 || tick < d.cTick) { d.cTick = tick; d.cType = type; d.conf = O.conforms(dev, type); }
    return d.conf;
  }
  function ctlReader(dev, member, refType) {
    // Note: cTick = -1e9 marks conformance as never checked (cTick holds the entity's type count once checked).
    let gen = -1, eq = null, mm = null, ty = null, cTick = -1e9, cEnt = null, conf = false, qBase = null, qDim = false, fast = false, impl = null;
    const d = devEntry(dev);
    const src = dev + '.' + member;
    return (x) => {
      if (gen !== O.catalog.gen || !eq || O.equip.get(dev) !== eq || eq.impl !== impl) {
        gen = O.catalog.gen; eq = O.equip.get(dev); impl = eq ? eq.impl : null; mm = eq ? O.memberOf(dev, member) : null; ty = mm ? mm.m.type || mm.m.dim : null; cTick = -1e9; qBase = ty && O.DIMS[ty] && !O.DIMS[ty].offset ? O.DIMS[ty].base : null; if (qBase !== null && O.DIMS[ty].units[qBase] !== 1) qBase = null; qDim = !!(ty && O.DIMS[ty]);
        // Note: the endpoint path applies to readable members of equipment with a read endpoint; everything else takes the interpreter read.
        fast = !!(eq && mm && impl && typeof impl.read === 'function' && mm.m.kind !== 'op' && mm.m.kind !== 'event');
      }
      if (!fast) return rtRead(x, dev, member, refType, true);
      // Note: conformance depends only on the entity record and its type list (types are only ever added), so it is re-checked when either changes.
      if (refType) { const en = O.entity.get(dev); const n = en ? en.types.length : -1; if (en !== cEnt || n !== cTick) { cEnt = en; cTick = n; conf = O.conforms(dev, refType); } if (!conf) throw rtErr('R-TYPE-0002', `${dev} does not declare ${refType}`, { device: dev, member }); }
      if (x.hostEnt && !reachOnce(x.host, dev, d)) return { sample: true, v: null, t: null, src, quality: 'none', err: mm.m.linkError || 'E-LINK-0217', note: 'no response' };
      const s = eq.impl.read(member, x.ctx) || null;
      if (!s) return { sample: true, v: null, t: null, src, quality: 'none', note: null };
      let v = s.v === undefined ? null : s.v;
      if (typeof v === 'number' && qDim) v = qBase !== null ? { q: ty, v, u: qBase } : O.qty(ty, v);
      return { sample: true, v, t: Number.isFinite(s.t) ? s.t : null, src: s.src || src, quality: s.quality || 'good', note: s.note || null };
    };
  }
  function cTarget(path, C) {
    const parts = path.split('.');
    const v = own(C.settings, parts[0]) && !C.localNames.has(parts[0]) ? C.settings[parts[0]] : null;
    if (v && typeof v === 'object' && v.ref !== undefined && parts.length >= 2) { const r = { dev: v.ref, refType: v.type && O.catalog.get(v.type) ? v.type : null, member: parts[1], suffix: parts[2] || null }; r.read = ctlReader(r.dev, r.member, r.refType); return () => r; }
    // Note: FINAL-INT: READ/SET on an EACH variable use one cached target (with its fast reader) per member device, like cName's EACH path.
    const p0 = parts[0];
    if (!v && C.eachVars && C.eachVars.has(p0) && (parts.length === 2 || parts.length === 3)) {
      const member = parts[1], suffix = parts[2] || null, cache = new Map();
      return (x) => {
        const loc = x.locals[p0];
        if (!loc || loc.ref === undefined || !O.equip.get(loc.ref)) return rtResolve(x, path);
        const refType = loc.type && catHas(loc.type) ? loc.type : null;
        let r = cache.get(loc.ref);
        if (!r || r.refType !== refType) { r = { dev: loc.ref, refType, member, suffix }; r.read = ctlReader(r.dev, member, refType); if (cache.size < 256) cache.set(loc.ref, r); }
        return r;
      };
    }
    return (x) => rtResolve(x, path);
  }
  const typeArgMemo = new Map();
  function typeArgOf(t) { let r = typeArgMemo.get(t); if (r === undefined) { const pt = O.parseType(t); r = pt ? pt.arg : null; if (typeArgMemo.size < 500) typeArgMemo.set(t, r); } return r; }
  function cBlock(list, C) { const fs = list.map((n) => cStep(n, C)); return (x) => { for (let i = 0; i < fs.length; i++) fs[i](x); }; }
  function cStep(n, C) {
    const step = n.step;
    switch (n.op) {
      case 'READ': {
        const tg = cTarget(n.target.path, C), into = n.into;
        return (x) => { x.step = step; x.ctx.step = step; const r = tg(x); if (r.pstate) { x.locals[into] = pstateGet(r.pstate, r.name); return; } if (!r.dev) throw rtErr('R-TYPE-0001', 'READ needs device.field'); x.locals[into] = r.read ? r.read(x) : rtRead(x, r.dev, r.member, r.refType, true); };
      }
      case 'SET': {
        const tg = cTarget(n.target.path, C), val = cExpr(n.value, C);
        return (x) => { x.step = step; const r = tg(x); const v = val(x); if (r.pstate) { pstateSet(x, r.pstate, r.name, v); return; } if (!r.dev) throw rtErr('R-TYPE-0001', 'SET needs device.setting'); ctlSet(x, r, v, n); };
      }
      case 'LET': {
        const val = cExpr(n.value, C), nm = n.name;
        if (C.stateNames.has(nm)) return (x) => { x.step = step; const v = val(x); x.prog.state[nm] = v && v.sample ? use(x, v) : v; };
        return (x) => { x.step = step; x.locals[nm] = val(x); };
      }
      case 'IF': {
        const c = cExpr(n.cond, C), th = cBlock(n.then, C), el = n.else ? cBlock(n.else, C) : null;
        return (x) => { x.step = step; if (asBool(x, c(x))) th(x); else if (el) el(x); };
      }
      case 'EACH': {
        const g = cExpr(n.group, C), body = cBlock(n.body, C), vr = n.var;
        return (x) => {
          x.step = step;
          const v = g(x);
          const gid = groupIdOf(x, v);
          if (!gid) throw rtErr('R-TYPE-0001', 'EACH needs a device group');
          const items = O.equip.group(gid);
          if (items.length > LIM.each) throw rtErr('R-LIM-0001', `${gid} has ${items.length} members; EACH accepts ${LIM.each}`);
          const type = v && v.type ? typeArgOf(v.type) : null;
          for (const it of items) { x.locals[vr] = { ref: it, type }; body(x); }
          delete x.locals[vr];
        };
      }
      case 'CALL': {
        const tg = cTarget(n.target.path, C), args = n.args.map((a) => [a.name, cExpr(a.value, C)]), res = n.result || null;
        return (x) => {
          x.step = step;
          const r = tg(x);
          if (!r.dev) throw rtErr('R-TYPE-0001', 'an operation is written alias.operation');
          if (r.refType && !O.conforms(r.dev, r.refType)) throw rtErr('R-TYPE-0002', `${r.dev} does not declare ${r.refType}; ${r.member} was not sent`, { device: r.dev, member: r.member });
          const a = {};
          for (const [k, f] of args) a[k] = argVal(x, f(x));
          const out = O.dispatch.call(r.dev, r.member, a, ctxOf(x));
          if (!out.ok) throw rtErr(out.diag.code, out.diag.detail, { device: r.dev, member: r.member, raised: out.diag });
          if (res) x.locals[res] = { handle: out.op.id, type: 'OP<' + out.op.kind + '>' };
          // Note: controller-issued operations leave the register shortly after they finish (their outcome stays in the controller log).
          if (out.op && out.op.data && !out.op.keep) out.op.data.transient = true;
          ctlLog(x.ctl, `${pad3(step)} ${r.dev}.${r.member} → ${out.op.id} ${out.op.status}`);
        };
      }
      case 'REPORT': {
        // Note: a controller reports a condition once while it persists (a key not reported in the previous cycle is new).
        return (x) => {
          x.step = step;
          const st = x.ctl;
          let dev = '';
          for (const a of n.args || []) if (a.name === 'device') { try { const v = rtEval(x, a.value); const u = v && v.sample ? use(x, v) : v; dev = u && u.ref !== undefined ? u.ref : String(u); } catch (e) { if (!e.rterr) throw e; } }
          const key = n.code + '|' + dev + '|' + step;
          st.rep = st.rep || {};
          const was = st.rep[key];
          st.rep[key] = st.cycles + 1;
          if (was === st.cycles) return;
          const d = reportDiag(x, n);
          ctlLog(st, `${pad3(step)} REPORT ${d.id} ${d.code}${d.device ? ' · ' + d.device : ''}`);
        };
      }
      case 'LOG': {
        const parts = n.parts.map((e) => cExpr(e, C));
        return (x) => { x.step = step; x.ctl.lastLog = { t: O.clock.t, step, text: parts.map((f) => { try { const v = f(x); return typeof v === 'string' ? v : v && v.sample ? fmtVal(v.v) + ' (' + v.quality + ')' : fmtVal(v); } catch (err) { if (err.rterr) return '[' + err.code + ']'; throw err; } }).join(' ') }; };
      }
      default: return () => { throw rtErr('R-INT-0001', n.op + ' is not executed by a controller'); };
    }
  }
  const valEq = (a, b) => (O.isQty(a) && O.isQty(b) ? a.q === b.q && Math.abs(a.v - b.v) <= 1e-9 * Math.max(1, Math.abs(a.v), Math.abs(b.v)) : a === b);
  // Note: a controller output: written through dispatch.write (no op record) when it changes, else as a SET; unchanged values are reasserted every 5 s.
  function ctlSet(x, r, val, n) {
    const st = x.ctl;
    const v = argVal(x, val);
    if (r.refType && !conformsOnce(r.dev, r.refType)) throw rtErr('R-TYPE-0002', `${r.dev} does not declare ${r.refType}; ${r.member} was not sent`, { device: r.dev, member: r.member });
    const key = r.key || (r.key = r.dev + '.' + r.member);
    const prev = st.out[key];
    const same = !!prev && prev.ok && valEq(prev.v, v);
    const t = O.clock.t;
    // Note: an unchanged register value is not rewritten each period; it is reasserted after max(5 s, 2 periods) (a rejected write is retried next cycle).
    if (same && t - prev.t < Math.max(5, 2 * (x.period || 0)) - 1e-6) return;
    if (typeof O.dispatch.write === 'function') {
      // Note: the path found this tick is handed to dispatch (pathChecked), which then skips its own search.
      const cx = x.ctx;
      cx.step = n.step;
      cx.pathChecked = x.hostEnt && reachOnce(x.host, r.dev) ? r.dev : null;
      const w = O.dispatch.write(r.dev, r.member, v, cx);
      if (!w || !w.ok) throw rtErr(w && w.diag ? w.diag.code : 'R-DEV-0009', w && w.diag ? w.diag.detail : 'write refused', { device: r.dev, member: r.member, raised: w && w.diag });
    } else {
      const w = O.dispatch.set(r.dev, r.member, v, ctxOf(x));
      if (!w.ok) throw rtErr(w.diag.code, w.diag.detail, { device: r.dev, member: r.member, raised: w.diag });
      if (w.op && O.op.failed(w.op)) throw rtErr(w.op.error && w.op.error.code ? w.op.error.code : 'R-OP-0004', `${key} ${w.op.status}${w.op.error && w.op.error.detail ? ': ' + w.op.error.detail : ''}`, { device: r.dev, member: r.member });
    }
    if (!same) {
      // Note: the output log keeps discrete changes and at most one entry per 10 s for a continuously regulated value.
      const cont = !!prev && O.isQty(v) && O.isQty(prev.v);
      const logged = prev && prev.logged !== undefined ? prev.logged : -1e9;
      if (!cont || t - logged >= 10) { ctlLog(st, `${pad3(n.step)} ${key} = ${fmtVal(v)}`); st.out[key] = { v, t, changed: t, ok: true, step: n.step, logged: t }; }
      else st.out[key] = { v, t, changed: t, ok: true, step: n.step, logged };
    } else { prev.t = t; }
  }
  const ctlComp = new Map();
  const ctlOf = new WeakMap();
  function ctlCompiled(p) {
    const hit = ctlOf.get(p);
    if (hit && hit.rev === p.activeRev && hit.gen === O.catalog.gen) return hit.c;
    const txt = activeText(p);
    if (txt === null) return null;
    let c = ctlComp.get(txt);
    if (c) { ctlOf.set(p, { rev: p.activeRev, gen: O.catalog.gen, c }); return c; }
    const base = compileText(txt);
    if (!base || base.ast.kind !== 'controller') return null;
    const settings = bindSettings(base.ast);
    const per = ratePeriod(base.ast, settings);
    const eachVars = new Set();
    for (const n of base.flat) if (n.op === 'EACH') eachVars.add(n.var);
    const C = { settings, stateNames: base.stateNames, localNames: base.localNames, eachVars };
    // Note: cycle locals inherit the settings from a null-prototype object (no per-cycle copy); rtResolve checks it via x.ctlSettings.
    c = { text: txt, base, settings, proto: Object.assign(Object.create(null), settings), period: per || 1, ticks: Math.max(1, Math.round((per || 1) / O.clock.DT)), exec: cBlock(base.ast.steps, C) };
    if (ctlComp.size > 400) ctlComp.clear();
    ctlComp.set(txt, c);
    ctlOf.set(p, { rev: p.activeRev, gen: O.catalog.gen, c });
    return c;
  }
  // Note: debug benchmark (tests): best-of-5 microseconds per cycle of one controller's compiled revision; state and outputs are restored afterwards.
  L.benchController = (id, n = 100) => {
    const p = progs.get(id);
    const c = p && ctlCompiled(p);
    if (!c) return null;
    const st = JSON.parse(JSON.stringify(ctlRec(p)));
    const state = JSON.parse(JSON.stringify(p.state));
    const x = { run: null, prog: p, comp: c.base, locals: null, host: p.host, terminal: null, rev: p.activeRev, stateNames: c.base.stateNames, localNames: c.base.localNames, step: null, quietReads: true, ctl: st, hostEnt: !!p.host && O.entity.has(p.host), origin: { name: 'RATE', trigger: p.id, rev: p.activeRev, program: p.id } };
    x.ctx = { terminal: null, host: p.host, program: p.id, rev: p.activeRev, run: null, step: null, event: null, source: p.host, binding: null, trigger: p.id, pathChecked: null };
    let best = Infinity;
    for (let b = 0; b < 5; b++) {
      const t0 = performance.now();
      x.ctlSettings = c.proto;
      for (let i = 0; i < n; i++) { x.locals = Object.create(c.proto); try { c.exec(x); } catch (e) { if (!e || !e.rterr) throw e; } }
      best = Math.min(best, ((performance.now() - t0) * 1000) / n);
    }
    p.state = state;
    return best;
  };
  function ctlTick() {
    if (S.lateCheck) checkInstalled();
    if (ctlDirty) rebuildCtl();
    const tick = O.clock.tick;
    const t = O.clock.t;
    for (let k = 0; k < ctlProgs.length; k++) {
      const p = ctlProgs[k];
      const st = ctlRec(p);
      if (tick < st.next) continue;
      const c = ctlCompiled(p);
      if (!c) { if (st.status !== 'invalid') { st.status = 'invalid'; plog(p, `r${p.activeRev} is not a valid CONTROLLER; nothing executes`); } st.next = tick + 4; continue; }
      // Note: the first cycle is staggered by position so equal rates do not share one tick.
      st.next = st.next === 0 ? tick + 1 + (k % c.ticks) : tick + c.ticks;
      if (!hostAliveTick(p.host)) { if (st.status !== 'host down') { st.status = 'host down'; st.since = t; plog(p, `host ${p.host} not operating; controller stopped (outputs hold at the equipment)`); } continue; }
      if (st.status === 'host down') plog(p, `host ${p.host} operating again; controller resumes r${p.activeRev}`);
      if (st.rev !== p.activeRev) { if (st.rev !== null) plog(p, `controller executes r${p.activeRev} (was r${st.rev})`); st.rev = p.activeRev; }
      if (st.status !== 'running') { st.status = 'running'; st.since = t; }
      // Note: one execution context per controller and revision, reused every cycle; cycle locals start fresh from the settings.
      let x = ctlX.get(p);
      if (!x || x.rev !== p.activeRev || x.comp !== c.base || x.ctl !== st) {
        x = { run: null, prog: p, comp: c.base, locals: null, host: p.host, terminal: null, rev: p.activeRev, stateNames: c.base.stateNames, localNames: c.base.localNames, step: null, quietReads: true, ctl: st, origin: { event: null, name: 'RATE', source: p.host, binding: null, trigger: p.id, rev: p.activeRev, program: p.id } };
        x.hostEnt = !!p.host && O.entity.has(p.host);
        x.ctx = { terminal: null, host: p.host, program: p.id, rev: p.activeRev, run: null, step: null, event: null, source: p.host, binding: null, trigger: p.id, pathChecked: null };
        ctlX.set(p, x);
      }
      x.ctlSettings = c.proto;
      x.period = c.period;
      x.locals = Object.create(c.proto);
      x.step = null;
      const prof = O.profile && O.profile.on ? O.profile.data : null;
      const t0 = prof ? performance.now() : 0;
      try {
        c.exec(x);
        if (prof) { const k = 'ctl:' + p.id; const rr = prof[k] || (prof[k] = { ms: 0, n: 0 }); rr.ms += performance.now() - t0; rr.n++; }
        st.cycles++; st.last = t;
        if (st.diag) { plog(p, `cycle complete again after ${st.diag.code}`); st.diag = null; }
      } catch (e0) {
        let e = e0;
        if (!e || !e.rterr) { H.warn('ops-lang controller fault in ' + p.id + ': ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)); e = rtErr('R-INT-0001', String((e0 && e0.message) || e0)); }
        st.errors++;
        if (!st.diag || st.diag.code !== e.code) {
          const d = e.raised || O.diag.raise({ code: e.code, detail: `${p.name} step ${pad3(x.step)}: ${e.detail}`, device: e.device || null, member: e.member || null, program: p.id, rev: p.activeRev, step: x.step, trigger: p.id });
          st.diag = { code: e.code, id: d.id, t, step: x.step, detail: e.detail };
          plog(p, `cycle stopped at step ${pad3(x.step)}: ${e.code} ${e.detail || ''}; outputs hold`);
        }
      }
    }
  }

  // ------------------------------------------------------------ rules (installed normal controllers)
  // Note: rule settings are revision constants; one evaluation context per rule revision is reused (conditions never assign).
  const ruleX = new WeakMap();
  function ruleCtx(p, comp) {
    const h = ruleX.get(p);
    if (h && h.comp === comp && h.rev === p.activeRev && h.host === p.host && h.gen === O.catalog.gen) { h.x.step = null; return h.x; }
    const x = { run: null, prog: p, comp, locals: bindSettings(comp.ast), host: p.host, terminal: null, rev: p.activeRev, stateNames: comp.stateNames, localNames: new Set(), step: null, quietReads: true };
    // Note: trigger expressions run as closures (the controller fast path: settings constant, device reads after the same checks).
    x.hostEnt = !!p.host && O.entity.has(p.host);
    x.ctx = { terminal: null, host: p.host, program: p.id, rev: p.activeRev, run: null, step: null, event: null, source: p.host, binding: null, trigger: p.id, pathChecked: null };
    x.C = { settings: x.locals, stateNames: comp.stateNames, localNames: x.localNames, eachVars: null };
    x.fns = new Map();
    ruleX.set(p, { comp, rev: p.activeRev, host: p.host, gen: O.catalog.gen, x });
    return x;
  }
  function ruleExpr(x, e) {
    if (!x.fns) return rtEval(x, e);
    let f = x.fns.get(e);
    if (!f) { f = cExpr(e, x.C); x.fns.set(e, f); }
    return f(x);
  }
  function ruleEval(p, x, e) {
    try { return { v: asBool(x, ruleExpr(x, e)) }; } catch (err) { if (err && err.rterr) return { err }; throw err; }
  }
  function ruleDiag(p, st, err) {
    if (st.diag && st.diag.code === err.code) return;
    const e = O.diag.raise({ code: err.code, detail: err.detail, device: err.device || null, program: p.id, rev: p.activeRev, step: null });
    st.diag = { code: e.code, id: e.id, t: e.t, detail: e.detail };
    plog(p, `trigger condition not evaluated: ${e.code} ${e.detail || ''}`);
  }
  // Note: a rule start goes through the same repeat policy as a binding; returns true when the trigger occurrence was consumed.
  function fireRule(p, why, T, ev) {
    const st = p.rule;
    const origin = ev ? { event: ev.id, name: ev.event, source: ev.source, binding: null, trigger: p.id, rev: p.activeRev, program: p.id, parent: null, cause: ev.parent || null } : { event: null, name: why, source: p.host || p.id, binding: null, trigger: p.id, rev: p.activeRev, program: p.id, parent: null };
    const active = isRunning(p.id);
    const policy = T.repeat || 'IGNORE';
    const level = !ev && !!T.when && (T.mode || 'level') === 'level';
    if (active && policy === 'IGNORE' && level) return false;
    if (active && policy === 'BUSY' && level) { if (!st.busyNoted) { st.busyNoted = true; O.diag.raise({ code: 'R-RUN-0006', detail: `${p.name}: ${why} while its run is active; waits until it ends`, program: p.id, rev: p.activeRev, trigger: p.id }); } return false; }
    st.busyNoted = false;
    const rec = { t: O.clock.t, why, result: null, run: null };
    if (active && policy !== 'CANCEL') {
      if (policy === 'QUEUE' && !(p.queue || []).some((q) => q.origin && q.origin.trigger === p.id)) {
        if (!p.queue) p.queue = [];
        p.queue.push({ origin, args: null, by: 'rule ' + p.name, t: O.clock.t });
        S.queued.add(p.id);
        rec.result = 'queued';
      } else if (policy === 'BUSY') { O.diag.raise({ code: 'R-RUN-0006', detail: `${p.name}: ${why} while its run is active; not started`, program: p.id, rev: p.activeRev, trigger: p.id }); rec.result = 'busy'; }
      else rec.result = 'ignored';
      plog(p, `triggered while active (${why}): ${rec.result}`);
    } else {
      if (active) for (const r of activeRuns(p.id)) cancelRun(r, origin);
      st.fired++;
      st.lastFire = O.clock.t;
      const r = startRun(p, { by: 'rule ' + p.name, terminal: null, origin });
      if (r.run) trace(r.run, 'trigger', null, why, `rule ${p.name} r${p.activeRev} on ${p.host || '—'}`);
      rec.result = r.run ? 'started' : 'refused'; rec.run = r.run ? r.run.id : null;
      plog(p, 'triggered: ' + why + (r.run ? ' → ' + r.run.id : ''));
    }
    if (!st.history) st.history = [];
    st.history.push(rec);
    if (st.history.length > 12) st.history.shift();
    return true;
  }
  function durOf(x, e) { try { const v = use(x, ruleExpr(x, e)); return O.isQty(v) && v.q === 'DURATION' ? v.v : null; } catch (err) { return null; } }
  function rulesTick() {
    if (O.clock.tick % Math.max(1, Math.round(LIM.ruleEval / O.clock.DT)) !== 0) return;
    const t = O.clock.t;
    if (ctlDirty) rebuildCtl();
    for (let k = 0; k < ruleProgs.length; k++) {
      const p = ruleProgs[k];
      if (p.kind !== 'rule' || p.activeRev === null || !p.rule) continue;
      const comp = compiled(p, p.activeRev);
      if (!comp || !comp.ast.trigger) continue;
      const st = p.rule;
      if (!hostAlive(p.host)) { if (st.host !== 'down') plog(p, `host ${p.host} not operating; rule inactive`); st.host = 'down'; st.heldSince = null; st.prev = null; st.edgeAt = null; continue; }
      if (st.host === 'down') plog(p, `host ${p.host} operating again`);
      st.host = 'operating';
      const T = comp.ast.trigger;
      const edge = (T.mode || 'level') === 'edge';
      // Note: a rule without REPEAT is not evaluated while its own run is active (as before); EDGE triggers and explicit REPEAT policies keep evaluating.
      if (isRunning(p.id) && !T.repeat && !edge) continue;
      const x = ruleCtx(p, comp);
      st.lastEval = t;
      if (T.when && T.when.cond) {
        const r = ruleEval(p, x, T.when.cond);
        if (r.err) { ruleDiag(p, st, r.err); st.heldSince = null; st.cond = null; st.prev = null; st.edgeAt = null; }
        else {
          st.diag = null;
          const was = st.prev === undefined ? null : st.prev;
          st.prev = r.v; st.cond = r.v;
          const need = T.when.for ? durOf(x, T.when.for) || 0 : 0;
          if (T.rearm && !st.armed) {
            // Note: REARM AFTER d (or a DURATION-typed REARM) counts from the last start; REARM cond rearms when it holds.
            const rd = T.rearm.after ? durOf(x, T.rearm.after) : durOf(x, T.rearm.cond);
            if (rd !== null) { if (st.lastFire !== null && t - st.lastFire >= rd - 1e-9) { st.armed = true; plog(p, 'rearmed after ' + exprText(T.rearm.after || T.rearm.cond)); } }
            else { const rr = ruleEval(p, x, T.rearm.cond); if (rr.err) ruleDiag(p, st, rr.err); else if (rr.v) { st.armed = true; plog(p, 'rearmed: ' + exprText(T.rearm.cond)); } }
          }
          if (edge) {
            // Note: EDGE needs a seen false → true transition (an unknown previous value is no transition), then FOR.
            if (r.v && was === false) st.edgeAt = t;
            if (!r.v) st.edgeAt = null;
            if (st.edgeAt !== null && st.armed && t - st.edgeAt >= need - 1e-9) {
              st.edgeAt = null;
              if (fireRule(p, `EDGE ${exprText(T.when.cond)}${T.when.for ? ' held ' + exprText(T.when.for) : ''}`, T) && T.rearm) st.armed = false;
            }
          } else if (st.armed) {
            if (!r.v) st.heldSince = null;
            else {
              if (st.heldSince === null) st.heldSince = t;
              if (t - st.heldSince >= need - 1e-9 && fireRule(p, `WHEN ${exprText(T.when.cond)}${T.when.for ? ' held ' + exprText(T.when.for) : ''}`, T)) { st.armed = false; st.heldSince = null; }
            }
          } else if (!T.rearm && !r.v) { st.armed = true; plog(p, 'rearmed: condition cleared'); }
        }
      }
      if (T.every) {
        if (st.nextDue === null) scheduleRule(p, comp.ast);
        if (t >= st.nextDue - 1e-9) {
          const v = durOf(x, T.every);
          const per = v !== null && v >= 1 ? v : 60;
          st.nextDue += per;
          if (st.nextDue <= t) st.nextDue = t + per;
          fireRule(p, 'EVERY ' + exprText(T.every), T);
        }
      }
      if (T.at) {
        if (st.nextAt === null) scheduleRule(p, comp.ast);
        if (t >= st.nextAt - 1e-9) { st.nextAt += 86400; if (st.nextAt <= t) scheduleRule(p, comp.ast); fireRule(p, 'AT ' + T.at.raw + ' ship time', T); }
      }
    }
  }

  // ------------------------------------------------------------ one-shot command prompt
  const scratch = new Map();
  function fmtDiagLine(d) { return `${d.code} · ${d.title || ''}${d.msg ? ': ' + d.msg : d.detail ? ': ' + d.detail : ''}${d.manual && !/^OPS-LANG/.test(d.manual) ? ' · ' + d.manual : ''}`; }
  // Note: internal test/event-system prompt (the pre-§12 command language); no terminal calls it.
  L.exec = (line, opts = {}) => {
    const tid = opts.terminal || null;
    const term = tid ? O.term.get(tid) : null;
    const out = { ok: false, lines: [], diags: [] };
    const text = stripComment(String(line === null || line === undefined ? '' : line)).trim();
    if (!text) { out.ok = true; return out; }
    const refuse = (code, msg, extra) => { const d = code[0] === 'R' ? Object.assign(O.diag.raise(Object.assign({ code, detail: msg, terminal: tid }, extra || {})), { msg }) : vd(code, Object.assign({ msg }, extra || {})); out.diags.push(d); return out; };
    if (tid && !term) return refuse('R-CAP-0003', 'unknown console ' + tid);
    if (term && !['prog', 'ops', 'altops', 'panel', 'lobby'].includes(term.role)) return refuse('R-CAP-0003', `${term.label || tid} has no command prompt`);
    const sc = scratch.get(tid) || {};
    scratch.set(tid, sc);
    let m = /^INSPECT\s+(OP-\d+)$/i.exec(text);
    if (m) {
      const op = O.op.get(m[1].toUpperCase());
      if (!op) return refuse('R-WAIT-0004', `${m[1]} is not in the operation register`);
      const og = op.origin || {};
      out.lines.push(`Operation  ${op.id} · ${op.kind}`, `Target     ${op.device}.${op.member}`, `Status     ${op.status}${op.error ? ' · ' + op.error.code + (op.error.detail ? ' ' + op.error.detail : '') : ''}`, `Progress   ${Number.isFinite(op.progress) ? Math.round(op.progress * 100) + ' %' : '—'}`, `Origin     ${[og.program ? og.program + ' r' + og.rev : null, og.run, og.step !== undefined && og.step !== null ? 'step ' + pad3(og.step) : null, og.terminal].filter(Boolean).join(' · ') || '—'}`, `Updated    ${O.clock.fmt(op.updated)}`);
      out.ok = true; out.op = op.id; return out;
    }
    m = /^INSPECT\s+([A-Z][A-Z0-9]*-\d+)$/.exec(text);
    if (m && runs.has(m[1])) { out.lines.push(...RU.summary(m[1])); out.ok = true; return out; }
    const node = { op: null, step: null, line: 1, lines: [1] };
    try { parseInstr(tokenize(text), 1, node); } catch (e) { if (!e.perr) throw e; out.diags.push(vd(e.code || 'V-SYN-0001', { line: 1, col: e.col === null ? null : e.col + 1, msg: e.msg })); return out; }
    if (!['INSPECT', 'READ', 'SET', 'CALL', 'RUN'].includes(node.op)) return refuse('V-SYN-0006', `${node.op} is not available at the prompt (INSPECT, READ, SET, operations, RUN)`);
    const V = mkV({ terminal: tid, mode: 'command' });
    const vsc = new Map();
    for (const [k, v] of Object.entries(sc)) vsc.set(k, { kind: 'local', T: v && v.sample ? { k: 'sample', of: { k: 'any' } } : v && v.handle !== undefined ? { k: 'handle', type: v.type } : { k: 'any' } });
    if (node.op === 'READ' && !node.into) node.into = '_';
    vSteps(V, vsc, [node], null);
    const errs = V.diags.filter((d) => d.severity === 'error');
    if (errs.length) {
      for (const d of errs) if (d.code === 'R-CAP-0003') O.diag.raise({ code: 'R-CAP-0003', detail: d.msg, terminal: tid, member: d.member || null });
      out.diags = errs;
      return out;
    }
    const x = { run: null, prog: null, comp: null, locals: sc, host: null, terminal: tid, rev: null, stateNames: new Set(), localNames: new Set(), step: null };
    try {
      if (node.op === 'INSPECT') {
        const v = rtEval(x, node.target);
        const r = O.dispatch.inspect(v && v.ref, { terminal: tid });
        if (!r.ok) { out.diags.push(Object.assign({}, r.diag, { msg: r.diag.detail })); return out; }
        out.lines.push(...inspectLines(r.report));
      } else if (node.op === 'READ') {
        const r = rtResolve(x, node.target.path);
        const s = rtRead(x, r.dev, r.member, r.refType, true);
        if (node.into && node.into !== '_') sc[node.into] = s;
        out.lines.push(`${node.target.path} = ${fmtVal(s.v)}`, '  ' + sampleMeta(s));
        if (s.err) { out.lines.push('  ' + s.err + ' · ' + ((O.diag.get(s.err) || {}).title || '')); out.ok = false; return out; }
      } else if (node.op === 'SET' || node.op === 'CALL') {
        const r = rtResolve(x, node.target.path);
        let res;
        if (node.op === 'SET') res = O.dispatch.set(r.dev, r.member, argVal(x, rtEval(x, node.value)), { terminal: tid });
        else { const args = {}; for (const a of node.args) args[a.name] = argVal(x, rtEval(x, a.value)); res = O.dispatch.call(r.dev, r.member, args, { terminal: tid }); }
        if (!res.ok) { out.diags.push(Object.assign({}, res.diag, { msg: res.diag.detail })); return out; }
        if (node.result) sc[node.result] = { handle: res.op.id, type: 'OP<' + res.op.kind + '>' };
        out.lines.push(`${res.op.id} ${res.op.kind} · ${r.dev}.${r.member} · ${res.op.status}${res.op.error ? ' · ' + res.op.error.code : ''}`);
        out.op = res.op;
      } else if (node.op === 'RUN') {
        const p = [...progs.values()].find((q) => q.name === node.name && canSee(q, term)) || findProgByName(node.name);
        const r = P.run(p.id, tid);
        if (!r.ok) { out.diags.push(...r.diags); return out; }
        out.lines.push(`Started ${r.runId} · ${p.name} r${p.activeRev} on ${p.host || 'host controller'}`);
      }
    } catch (e) {
      if (!e || !e.rterr) throw e;
      out.diags.push(e.raised ? Object.assign({}, e.raised, { msg: e.detail }) : refuse(e.code, e.detail, { device: e.device }).diags.pop());
      return out;
    }
    out.ok = true;
    return out;
  };

  // Note: §12.3 terminals keep only read-only consultation: INSPECT <id | OP-… | run> and READ <device.field>; SET, operations and RUN are not executable from a console.
  L.query = (line, opts = {}) => {
    const text = stripComment(String(line === null || line === undefined ? '' : line)).trim();
    const w = (text.split(/\s+/)[0] || '').toUpperCase();
    if (text && w !== 'INSPECT' && w !== 'READ') {
      const d = vd('V-SYN-0006', { line: 1, msg: `${text.split(/\s+/)[0]} is not available here: consoles consult (INSPECT, READ); the station is operated through its physical controls and installed programs` });
      return { ok: false, lines: [], diags: [d] };
    }
    return L.exec(text, opts);
  };
  L.command = L.query;

  // ------------------------------------------------------------ persistence
  // Note: C12-CORE (for C12-LANG, 09-29): a pre-§12 save (lang part v1) has none of the §12 station programs; the boot-installed programs stay the station software, the saved revisions survive as drafts, and runs of the old software end honestly.
  function migratePre12(boot) {
    const now = O.clock.t, TERMINAL_RUN = { done: 1, failed: 1, stopped: 1 };
    const saved = new Map(progs);
    for (const [id, b] of boot) {
      const sp = saved.get(id);
      if (sp) {
        const st = activeText(sp);
        if (st !== null && st !== activeText(b)) { b.draft = { text: st, savedAt: now, by: 'pre-§12 save r' + sp.activeRev }; plog(b, 'saved pre-§12 revision r' + sp.activeRev + ' kept as a draft; the §12 revision stays installed'); }
        else if (sp.draft && !b.draft) b.draft = sp.draft;
        // Note: trigger history and program state of the same program carry over (restoring is not a power cycle); only same-typed state values.
        if (sp.rule && b.kind === sp.kind) b.rule = sp.rule;
        for (const k of Object.keys(b.state || {})) if (sp.state && own(sp.state, k) && sp.stateTypes && b.stateTypes && sp.stateTypes[k] === b.stateTypes[k]) b.state[k] = sp.state[k];
        b.runSeq = Math.max(b.runSeq || 1, sp.runSeq || 1);
      }
      progs.set(id, b); nameAll = null;
    }
    for (const [id, sp] of saved) {
      if (boot.has(id) || sp.activeRev === null) continue;
      const st = activeText(sp);
      if (!sp.draft && st !== null) sp.draft = { text: st, savedAt: now, by: 'pre-§12 save r' + sp.activeRev };
      plog(sp, 'r' + sp.activeRev + ' not installed: superseded by the §12 station programs (kept as a draft)');
      sp.activeRev = null;
    }
    // Note: run numbers continue past the saved runs of the same prefix (e.g. RESTORE-185 after a saved RESTORE-184).
    const top = {};
    for (const id of runs.keys()) { const m = /^(.*)-(\d+)$/.exec(id); if (m) top[m[1]] = Math.max(top[m[1]] || 0, +m[2]); }
    for (const p of progs.values()) if (p.runPrefix && top[p.runPrefix] >= (p.runSeq || 1)) p.runSeq = top[p.runPrefix] + 1;
    for (const r of runs.values()) {
      if (TERMINAL_RUN[r.status]) continue;
      trace(r, 'init', r.wait ? r.wait.step : r.step, 'run ended at the §12 station software upgrade', 'saved by the pre-§12 software; issued operations continue on the equipment · equipment untouched');
      r.wait = null; r.ended = now;
      setStatus(r, 'stopped');
    }
  }
  O.persist.register('lang', {
    // Note: §12.4 installed revisions, drafts, program state, trigger history, binding history, queues and controller records persist; subscriptions are re-derived from installed source and nothing is replayed.
    save: () => ({ v: 2, programs: [...progs.values()].map((p) => JSON.parse(JSON.stringify(p))), runs: [...runs.values()].map((r) => JSON.parse(JSON.stringify(r))), seq: { run: S.runSeq }, pending: S.pending.slice(), hostUp: Object.assign({}, S.hostUp), opFired: opFiredQ.slice(-200) }),
    load(d) {
      if (!d || !Array.isArray(d.programs)) return;
      const boot = new Map(progs);
      progs.clear();
      // Note: late is a boot-install property (sort order of equipment added after the reference plant), not player state; a save written before the flag existed takes it from the boot program.
      for (const p of d.programs) { const bp = boot.get(p.id); if (bp && bp.late && p.late === undefined) p.late = true; progs.set(p.id, p); }
      nameAll = null;
      runs.clear();
      for (const r of d.runs || []) runs.set(r.id, r);
      if (!(d.v >= 2)) migratePre12(boot);
      lateAny = true;
      S.runSeq = (d.seq && d.seq.run) || 1;
      S.pending = (d.pending || []).slice();
      S.hostUp = Object.assign({}, d.hostUp || {});
      S.queued = new Set([...progs.values()].filter((p) => p.queue && p.queue.length).map((p) => p.id));
      opFired.clear(); opFiredQ.length = 0;
      for (const id of d.opFired || []) { opFired.add(id); opFiredQ.push(id); }
      scratch.clear();
      nameIx = nameAll = null;
      entryCache.clear();
      ctlDirty = true;
      resubscribeAll();
      emit('restored', null);
    },
  });

  H.addModule({
    name: 'ops-lang',
    order: 94,
    headless: true,
    label: 'Loading controller programs',
    init() {
      O.onTick('control', hostTick, 38, 'ops-lang-hosts');
      O.onTick('control', rulesTick, 40, 'ops-lang-rules');
      O.onTick('control', ctlTick, 44, 'ops-lang-ctl');
      O.onTick('command', runsTick, 40, 'ops-lang-runs');
      H.events.on('ops-op', onOpEvent);
      // Note: a save made by an older build lacks the programs added since; reinstall exactly the missing ones once every part is restored.
      H.events.on('ops-restored', () => P.reinstallMissing());
      if (O.native && typeof O.native.declare === 'function') {
        O.native.declare('control:ops-lang-hosts', 'interpreter', 'Observes host controllers starting after a loss of operation and fires their STARTUP event; no decisions.', 'lang');
        O.native.declare('control:ops-lang-rules', 'interpreter', 'Evaluates installed RULE triggers (WHEN/EDGE/LEVEL/REARM/EVERY/AT) and starts their installed STEPS; the policy is the rule source.', 'lang');
        O.native.declare('control:ops-lang-ctl', 'interpreter', 'Executes installed CONTROLLER revisions at their RATE on their hosts (compiled from the installed source).', 'lang');
        O.native.declare('command:ops-lang-runs', 'interpreter', 'Advances procedure runs, waits, acknowledgement windows and queued inputs of installed programs.', 'lang');
      }
    },
    lateInit() {
      // Note: bindings installed before their receivers resolve now; subscriptions follow the installed source.
      nameIx = nameAll = null;
      resubscribeAll();
      S.lateCheck = true;
    },
  });
  // Note: installed programs are checked at the first world tick, once every owner (including late control registrations) has registered.
  function checkInstalled() {
    S.lateCheck = false;
    nameIx = nameAll = null;
    entryCache.clear();
    resubscribeAll();
    {
      // Note: installed programs are checked once every owner has registered; problems are reported as warnings (the installed revision stays as recorded).
      for (const p of progs.values()) {
        const txt = activeText(p);
        if (txt === null) continue;
        const r = L.validate(txt, { program: p.id });
        if (!r.ok) H.warn(`ops-lang: installed ${p.id} r${p.activeRev} does not validate: ` + r.diags.filter((x) => x.severity === 'error').map((x) => `${x.code} line ${x.line} ${x.msg}`).join('; '));
      }
    }
  }
})();
} catch (e) { __halcyonFileError("82-ops-lang.js", e); } }
