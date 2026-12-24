if (typeof importScripts === "function")
  importScripts("vendor/swipl-bundle.js", "cases.js");
const ready = SWIPL({ arguments: ["-q"] });
const codes = (s) => "[" + Array.from(s, (c) => c.codePointAt(0)) + "]";
let detail = "";
async function evaluate({
  program = "",
  query = "",
  seen,
  id,
  check,
  answer = "X",
}) {
  if (!/^[A-Z]\w*$/.test(answer))
    throw Error("Choose a variable for your answer.");
  const db = (await ready).prolog;
  const run = (q) => db.query(q).once();
  const facts = seen.map((i) => files[i][0]).join(" ");
  const names = (s) =>
    Array.from(s.matchAll(/(?:^|\.\s*)([a-z]\w*)\s*\(/g), (m) => m[1]);
  const allowed = names(files.map((f) => f[0]).join(" "));
  const userNames = names(program.trim());
  const qualify = (text) =>
    text.replace(/\b[a-z]\w*\b(?=\s*\()/g, (n) =>
      userNames.includes(n) ? "player_" + n : n,
    );
  const custom = userNames.map((n) => "player_" + n);
  if (
    userNames.some(
      (n) => allowed.includes(n) || ["route_ref", "ancestor_ref"].includes(n),
    )
  )
    throw Error(
      "Program tries to redefine archive facts. Give your rule a new name.",
    );
  const safe = [
    ...allowed,
    ...custom,
    "member",
    "append",
    "reverse",
    "length",
    "sort",
    "msort",
    "last",
    "between",
    "max_list",
    "min_list",
    "sum_list",
    "select",
    "true",
    "fail",
    "nth0",
    "nth1",
    "abs",
    "mod",
    "is",
  ];
  if (
    /[^a-zA-Z0-9_\s.,;():+*/<>=!^|\[\]\\-]/.test(program + query) ||
    /(?:\/\*|:\s*(?!-)|\b(?:system|user)\s*:)/.test(program + query)
  )
    throw Error("Use plain terms and clauses only");
  const guard = `rzsafe(G):-nonvar(G),(G=(A,B);G=(A;B)),!,rzsafe(A),rzsafe(B).
rzsafe(G):-nonvar(G),G=(\\+ A),!,rzsafe(A).
rzsafe(G):-nonvar(G),G=(_^A),!,rzsafe(A).
rzsafe(G):-nonvar(G),G=..[F,_,A,_],member(F,[setof,bagof,findall]),!,rzsafe(A).
rzsafe(G):-nonvar(G),functor(G,F,_),member(F,[${safe},'=','>','<','>=','=<','=:=','==','\\\\=','=\\\\=']),!.
rzload(S):-read_term(S,T,[module(user)]),(T==end_of_file->true;nonvar(T),(T=(H:-B)->rzsafe(B);H=T),nonvar(H),functor(H,N,_),member(N,[${custom}]),\\+predicate_property(H,built_in),assertz(T),rzload(S)).
`;
  function load(s, player = false) {
    if (
      !run(
        `atom_codes(A,${codes(s)}),open_string(A,S),${player ? "rzload(S)" : "repeat,read(S,T),(T==end_of_file->!;assertz(T),fail)"},close(S),Ok=ok`,
      )?.Ok
    )
      throw Error(
        "Check Program. End each rule with a period and use only known facts or rules you defined.",
      );
  }
  load(guard);
  load(
    helpers
      .replaceAll("route", "route_ref")
      .replaceAll("ancestor", "ancestor_ref"),
  );
  load(qualify(program), true);
  const [title, ref] = files[Math.floor(id / 4)][(id % 4) + 1].split("|");
  const goal =
    check && title.startsWith("Define")
      ? title.split(" ")[1]
      : query.trim().replace(/\.$/, "");
  if (!goal) throw Error("Enter a goal binding X");
  function answers(g, proof, trusted = false) {
    const selected = trusted || title.startsWith("Define") ? "X" : answer;
    const q = `atom_codes(A,${codes(trusted ? g : qualify(g))}),read_term_from_atom(A,G,[variable_names(V)]),${trusted ? "" : "rzsafe(G),"}${proof ? "member('" + selected + "'=X,V),findall(X,call(G),L),ground(L),sort(L,R),term_string(R,Text)" : "findnsols(101,V,call(G),L),maplist(term_string,L,Text)"}`;
    const r = run(q);
    if (!r || r.Text === undefined) {
      const calls = Array.from(g.matchAll(/\b([a-z]\w*)\s*\(/g), (m) => m[1]);
      const unknown = calls.find(
        (n) =>
          !safe.includes(n) &&
          !userNames.includes(n) &&
          !["setof", "bagof", "findall", "tone"].includes(n),
      );
      if (unknown)
        throw Error(
          "I don’t recognize " +
            unknown +
            ". Check the fact names or define it in Program.",
        );
      if (proof)
        throw Error(
          "Give " +
            selected +
            " a concrete value in every match. Use Run to check the query before proving it.",
        );
      throw Error(
        "Could not run this query. Try one fact at a time. Use commas between conditions and uppercase names for variables.",
      );
    }
    return proof ? r.Text.v : r.Text.map((t) => t.v);
  }
  function match() {
    return (
      answers(goal, true) ===
      answers(
        ref
          .replaceAll("route(", "route_ref(")
          .replaceAll("ancestor(", "ancestor_ref("),
        true,
        true,
      )
    );
  }
  load(facts);
  if (!check) return answers(goal, false);
  if (!match()) {
    const results = answers(goal, false);
    const example = results[0]?.slice(1, -1).replaceAll("'", "");
    detail = results.length
      ? "First match · " +
        example +
        "\n" +
        (title.startsWith("Define")
          ? "The rule returned the wrong set. Check its conditions."
          : "You submitted " +
            answer +
            ". Choose the variable the question asks for under Answer. If it’s already selected, check for extra or missing matches.")
      : "No matches. Run one condition at a time to see where the records stop matching.";
    return false;
  }
  detail =
    "This works on the current records but fails when the facts change. Check for fixed values or missing conditions.";
  const variant = facts.replace(/\b[a-z]\w*\b(?!\s*\()/g, (n) =>
    ["night", "sound", "in", "out", "cell", "red", "echo"].includes(n)
      ? n
      : "v_" + n,
  );
  for (const f of facts.split(".").filter((s) => s.trim()))
    run("retract(" + f + ")");
  load(
    variant
      .replace("badge(v_leo,9)", "badge(v_leo,11)")
      .replace("duty(9,day)", "duty(11,day)")
      .replace("tone(80,2)", "tone(90,2)")
      .replace("sent(red,7)", "sent(red,8)") +
      " " +
      (seen.includes(4) ? "wire(v_d,v_new). wire(v_new,v_far)." : "") +
      " " +
      (seen.includes(1) ? "staff(v_guest,sound). grade(v_guest,5)." : ""),
  );
  return match();
}
globalThis.onmessage = async (e) => {
  try {
    const result = await evaluate(e.data);
    postMessage({ result, detail: result === false ? detail : "" });
  } catch (err) {
    postMessage({ error: String(err) });
  }
};
