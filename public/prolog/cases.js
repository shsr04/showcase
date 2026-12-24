globalThis.rooms = [
  "Reception",
  "Personnel",
  "Laboratory",
  "Communications",
  "Infrastructure",
  "Archive",
  "Room Zero",
];
globalThis.files = [
  [
    "badge(iva,17). badge(leo,9). duty(17,night). duty(9,day). missing(leo).",
    "Who wears badge 17?|badge(X,17)|Iva Serra. Night operator. Returned her keys three days before the incident.",
    "Who worked nights? Join badges with duty.|badge(X,N),duty(N,night)|The night desk kept printing passes for an empty building.",
    "Which badge number belonged to a missing person?|missing(P),badge(P,X)|Nine was punched in from inside a locked lift. Both research wings released.",
    "Whose badge is absent from the missing list?|badge(X,_),\\+missing(X)|A pencil note in Iva’s hand. “I still hear him answering roll call.”",
  ],
  [
    "staff(iva,sound). staff(leo,sound). staff(ada,light). grade(iva,4). grade(leo,2). grade(ada,5). signed(ada). signed(iva).",
    "Find all sound staff.|staff(X,sound)|Two voices on one salary. Leo appears only on carbon copies.",
    "Find everyone with grade above 3.|grade(X,G),G>3|Grades indicate fidelity of reconstruction, not seniority.",
    "Define cleared(X) for sound staff with grade at least 4.|staff(X,sound),grade(X,G),G>=4|Iva approved the playback of her own interview before it took place.",
    "Find staff who never signed.|staff(X,_),\\+signed(X)|Leo’s employment began the day after his funeral.",
  ],
  [
    "sample(a,tone(40,3)). sample(b,tone(80,2)). sample(c,tone(40,5)). burnt(b).",
    "Which samples have frequency 40?|sample(X,tone(40,_))|The lower frequency makes the glass sweat.",
    "Find samples whose frequency times duration exceeds 150.|sample(X,tone(F,D)),F*D>150|Persistence exceeds the duration of the original signal.",
    "Define stable(X) for unburnt samples lasting over 3.|sample(X,tone(_,D)),D>3,\\+burnt(X)|A coherent silhouette stood up inside the chamber. It asked for its keys.",
    "Find the burnt frequency.|burnt(S),sample(S,tone(X,_))|The scorched tape plays a warning in your voice.",
  ],
  [
    "strip(red,[3,1]). strip(blue,[1,2]). strip(gold,[2,3]). sent(red,7). sent(blue,4). sent(gold,6).",
    "Find strips beginning with 1.|strip(X,[1,_])|“To the next operator. Don’t trust the clock.”",
    "Return the sorted list of all transmission times.|setof(T,S^sent(S,T),X)|The carrier is a human pulse slowed down sixty times.",
    "Define follows(X) for strips beginning with the last digit of red.|strip(red,[_,D]),strip(X,[D,_])|“Cut the mains. The copy keeps going on reserve.”",
    "Which strip was transmitted before hour 5?|sent(X,T),T<5|The transmitter was assembled at six.",
  ],
  [
    "wire(cell,a). wire(a,b). wire(b,c). wire(c,d). wire(d,lift). wire(b,fan). broken(fan).",
    "Find junctions with two distinct outgoing wires.|wire(X,A),wire(X,B),A\\=B|One branch feeds a fan behind a solid wall.",
    "Find all sources feeding broken equipment.|wire(X,Y),broken(Y)|A ventilation shaft carries warm air from below the foundations.",
    "Define live(X) for every node downstream of cell, excluding broken branches. Use recursion.|route(cell,X),\\+broken(X)|Reserve restored. A second lift counterweight begins to descend.",
    "Find the node exactly three hops from cell.|wire(cell,A),wire(A,B),wire(B,X)|The return cable is marked FLOOR 0.",
  ],
  [
    "log(iva,2,in). log(leo,3,in). log(iva,5,out). log(ada,6,in). copy(leo,iva). copy(iva,ada). copy(ada,echo).",
    "Find those who entered but never exited.|log(X,_,in),\\+log(X,_,out)|Evacuation totals include the originals only.",
    "Find everyone inside at hour 4 using entry and exit times.|log(X,T,in),T=<4,\\+ (log(X,U,out),U=<4)|The experiment did not record sound. It inferred the speaker.",
    "Define origin(X) for entrants without an exit who lead to echo via one or more copy links. Use recursion.|log(X,_,in),\\+log(X,_,out),ancestor(X,echo)|ECHO is your operator designation. Room Zero is ready to receive you.",
    "Return the sorted list of all predecessors of echo, direct or indirect.|setof(P,ancestor(P,echo),X)|An independent carrier exists. All six fragments together can broadcast us.",
  ],
];
globalThis.helpers =
  "route(A,B):-wire(A,B). route(A,B):-wire(A,C),route(C,B). ancestor(A,B):-copy(A,B). ancestor(A,B):-copy(A,C),ancestor(C,B).";
globalThis.notes = [
  [
    "Shift ledger · 18 November",
    "03:12. The night operator is listed twice. One signature presses through three sheets. The other leaves no indentation.",
  ],
  [
    "Lost property",
    "Brass key, stamped 09. Found in the lift after the doors were welded shut.",
  ],
  [
    "Payroll correction",
    "Please stop sending wages to Serra’s flat. It was demolished last winter. Keep her on the roster.",
  ],
  [
    "Staff photograph",
    "Three coats, two faces. A thumb has rubbed the emulsion away where the third face should be.",
  ],
  [
    "Calibration card",
    "Duration is in seconds. Use the product of frequency and duration to count cycles.",
  ],
  [
    "Glass plate",
    "On the inside of the sealed plate a hand has written CASA in condensation.",
  ],
  [
    "Splicing block",
    "When two strips share an endpoint, overlap one frame. Do not play the common number twice.",
  ],
  [
    "Transcript B",
    "“Do you remember the beach?” A pause. “I remember what you told me about it.”",
  ],
  [
    "Relay tag",
    "Power travels from the first terminal of each wire to the second. The isolated fan has no output.",
  ],
  [
    "Inspection slip",
    "The lift motor turns even when the cage stays here. Its other destination has no call button.",
  ],
  [
    "Catalogue legend",
    "copy(A,B) means B inherited memories from A. Copies can become sources themselves.",
  ],
  [
    "Index card 000",
    "A reconstruction knows everything the evidence implies. Ask it what happened on a day nobody wrote down.",
  ],
];
