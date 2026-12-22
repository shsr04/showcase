// Adapted from A320-family QRH, C3, 23 Nov 2021 (training copy).
export function checklist(f) {
  const engines = f.engines.every((e) => e.running);
  const flaps = ["0", "1", "2", "3", "FULL"][f.FLAP];
  const toggle = (label, key, want = true) => [
    label,
    key,
    f[key] ? "ON" : "OFF",
    !!f[key] === want,
  ];
  const landing = f.FLAP >= 3;
  return {
    "Cockpit preparation": [
      toggle("Battery 1", "ELEC BAT1"),
      toggle("Battery 2", "ELEC BAT2"),
      [
        "External power or APU",
        f.sys.extAvail ? "ELEC EXT" : "APU MASTER",
        f.sys.ac1 ?? "NO AC",
        !!f.sys.ac1,
      ],
      ...["L1", "L2", "CTR1", "CTR2", "R1", "R2"].map((k) =>
        toggle("Fuel pump " + k, "FUEL " + k),
      ),
      ["Fuel on board", "ECAM", Math.round(f.fuel) + " kg"],
      toggle("Seat belts", "SIGNS BELTS"),
      [
        "Inertial references",
        "ADIRS IR1",
        f.sys.ir.every((v) => v >= 1)
          ? "ALIGNED"
          : Math.round(Math.min(...f.sys.ir) * 100) + "%",
        f.sys.ir.every((v) => v >= 1),
      ],
    ],
    "Before start": [
      ["APU master", "APU MASTER", f["APU MASTER"] ? "ON" : "OFF", f["APU MASTER"] || engines],
      [
        "APU start",
        "APU START",
        f.sys.apu.avail ? "AVAIL" : Math.round(f.sys.apu.n) + "%",
        f.sys.apu.avail || engines,
      ],
      [
        "APU bleed",
        "AIR COND APU",
        f.sys.bleed[0] ? "PRESS" : "OFF",
        f.sys.bleed[0],
      ],
      toggle("Parking brake", "PARK"),
      ["Thrust levers · idle", "THR", f.THR + "%", !f.THR],
      toggle("Beacon", "EXT LT BEACON"),
    ],
    "Engine start": [
      [
        "Mode · IGN/START",
        "IGN/START",
        f["IGN/START"] ? "START" : "NORM",
        f["IGN/START"] || engines,
      ],
      ...[2, 1].map((n) => [
        "Master " + n,
        "ENG " + n,
        f.engines[n - 1].running ? "RUN" : f["ENG " + n] ? "START" : "OFF",
        f.engines[n - 1].running,
      ]),
    ],
    "After start": [
      toggle("APU bleed off", "AIR COND APU", false),
      toggle("APU master off", "APU MASTER", false),
      toggle("External power off", "ELEC EXT", false),
      [
        "Mode · normal",
        "IGN/START",
        f["IGN/START"] ? "START" : "NORM",
        engines && !f["IGN/START"],
      ],
      [
        "Engine 1 anti-ice as needed",
        "ANTI ICE ENG1",
        f["ANTI ICE ENG1"] ? "ON" : "OFF",
      ],
      [
        "Engine 2 anti-ice as needed",
        "ANTI ICE ENG2",
        f["ANTI ICE ENG2"] ? "ON" : "OFF",
      ],
    ],
    "Before takeoff": [
      ["Flaps · CONF 1", "FLAP", flaps, f.FLAP === 1],
      ["Ground spoilers · arm", "ARM", f.ARM ? "ARM" : "OFF", f.ARM],
      ["Selected altitude", "ALT", f.ALT + " ft"],
      toggle("Pack 1", "AIR COND PACK1"),
      toggle("Pack 2", "AIR COND PACK2"),
      toggle("Landing lights", "EXT LT LAND"),
      toggle("Release parking brake", "PARK", false),
    ],
    "After takeoff": [
      ["Landing gear · up", "GEAR", f.GEAR ? "DOWN" : "UP", !f.GEAR],
      ["Flaps · retract", "FLAP", flaps, !f.FLAP],
      toggle("Disarm spoilers", "ARM", false),
    ],
    "Approach & landing": [
      ["Arrival runway", "KEY DIR", f.to + " " + f.target.id],
      toggle("Seat belts", "SIGNS BELTS"),
      ["Landing gear · down", "GEAR", f.GEAR ? "DOWN" : "UP", f.GEAR],
      ["Ground spoilers · arm", "ARM", f.ARM ? "ARM" : "OFF", f.ARM],
      ["Flaps · 3 or FULL", "FLAP", flaps, landing],
      toggle("Landing lights", "EXT LT LAND"),
    ],
    "Rollout & after landing": [
      toggle("Reverse thrust on rollout", "REV"),
      toggle("Wheel brakes", "BRK"),
      ["Flaps · retract", "FLAP", flaps, !f.FLAP],
      toggle("Disarm spoilers", "ARM", false),
      toggle("Landing lights off", "EXT LT LAND", false),
    ],
    Parking: [
      toggle("Parking brake", "PARK"),
      toggle("Master 1 off", "ENG 1", false),
      toggle("Master 2 off", "ENG 2", false),
      toggle("Beacon off", "EXT LT BEACON", false),
      ...["L1", "L2", "CTR1", "CTR2", "R1", "R2"].map((k) =>
        toggle("Pump " + k + " off", "FUEL " + k, false),
      ),
    ],
  };
}
