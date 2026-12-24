// Editing aids only. All answers still come from SWI-Prolog.
export function assist(input, facts, change, cue, program = false) {
  const node = (parent, tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    parent.append(el);
    return el;
  };
  const root = node(input.parentNode, "div", "", "assist");
  const toolbar = node(root, "div", "", "tools");
  const preview = node(root, "div", "", "preview");

  const hint = node(root, "div", "", "hint");
  hint.setAttribute("aria-live", "polite");
  const action = (parent, text, fn, cls = "") => {
    let b = node(parent, "button", text, cls);
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => {
      cue();
      fn();
    };
    return b;
  };
  const edits = [];
  function edit(text, start = text.length, end = start, remember = true) {
    if (remember) edits.push(input.value);
    input.value = text;
    input.focus();
    input.setSelectionRange(start, end);
    input.dispatchEvent(new Event("input"));
  }
  const controls = node(root, "div", "", "tools");
  root.insertBefore(controls, preview);
  const groups = new Map();
  for (const fact of facts.split(/\.\s*/).filter(Boolean)) {
    const [, name, args] = fact.match(/^(\w+)\((.*)\)$/);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(args);
  }
  const schemas = {
    badge: "person, number",
    duty: "number, shift",
    missing: "person",
    staff: "person, team",
    grade: "person, level",
    signed: "person",
    sample: "id, reading",
    burnt: "id",
    strip: "name, sequence",
    sent: "name, hour",
    wire: "from, to",
    broken: "node",
    log: "person, hour, event",
    copy: "source, copy",
  };
  function insert(text) {
    const start = input.selectionStart;
    edit(
      input.value.slice(0, start) +
        text +
        input.value.slice(input.selectionEnd),
      start + text.length,
    );
  }
  for (const [name, args] of groups) {
    const row = node(toolbar, "div");
    node(row, "strong", name + "(" + schemas[name] + ")");
    node(row, "span", args.join("   ·   "));
  }
  if (program) action(controls, ":-  if", () => insert(" :- "));
  action(controls, ",  and", () => insert(", "));
  action(controls, ";  or", () => insert("; "));
  action(controls, "Undo edit", () => {
    if (edits.length) {
      const v = edits.pop();
      edit(v, v.length, v.length, false);
    }
  });
  action(controls, "Clear", () => edit(""));
  let fix = null;
  function update() {
    const s = input.value;

    preview.replaceChildren();
    hint.replaceChildren();
    fix = null;
    const names = s.match(/\b[A-Z]\w*/g) || [];
    let last = 0;
    for (const m of s.matchAll(
      /\b(?:[A-Z]\w*|and|or|\d+|[a-z]\w*\b(?!\s*\())/g,
    )) {
      preview.append(s.slice(last, m.index));
      const word = m[0];
      let b = action(
        preview,
        word,
        () => {
          input.focus();
          input.setSelectionRange(m.index, m.index + word.length);

          node(picker, "span", "Replace " + word + " with ");
        },
        names.includes(word) ? "variable" : "literal",
      );
      b.title = "Select " + word + " to replace it";
      last = m.index + word.length;
    }
    preview.append(s.slice(last));
    const repeated = [
      ...new Set(names.filter((n, i) => names.indexOf(n) !== i)),
    ];
    if (/\s+(and|or)\s+/i.test(s)) {
      const corrected = s.replace(/\s+(and|or)\s+/gi, (_, op) =>
        op.toLowerCase() === "and" ? ", " : "; ",
      );
      fix = () => edit(corrected);
      node(
        hint,
        "div",
        "Prolog uses a comma for “and” and a semicolon for “or”.",
      );
      action(hint, "Use " + corrected, fix, "fix");
    } else if (/^\s*\?-/.test(s)) {
      fix = () => edit(s.replace(/^\s*\?-\s*/, ""));
      action(hint, "Remove ?- (already shown)", fix, "fix");
    } else if (s.includes("(") && s.split("(").length !== s.split(")").length)
      node(hint, "div", "Check your parentheses. Every ( needs a matching ).");
    else if (program)
      node(
        hint,
        "div",
        "End each rule with a period. Return to Console to test it.",
      );
    else if (!s.trim())
      node(
        hint,
        "div",
        "Type a query using the records above. Start variable names with a capital letter.",
      );
    else
      node(
        hint,
        "div",
        "Run shows all variables. Prove checks only the selected answer.",
      );
    if (repeated.length)
      node(
        hint,
        "div",
        repeated
          .map((n) => n + " must have the same value wherever it appears.")
          .join(" "),
        "join",
      );
  }
  input.addEventListener("input", () => {
    change(input.value);
    update();
  });
  update();
  return {
    update,
    fix: () => {
      if (!fix) return false;
      fix();
      return true;
    },
  };
}
