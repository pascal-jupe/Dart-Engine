import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { reduce, resolveEvents, type Config } from "../src/engine.js";
import { ReplaySource, parseJsonl, readJsonl } from "../src/replay.js";
import type { DartEvent } from "../src/types.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const load = (name: string) => readJsonl(fixture(name));

/** "Rest X" wird über config.startScore hergestellt, statt die Partie herunterzuspielen. */
const cfg = (startScore: number, doubleOut = true): Config => ({
  startScore,
  doubleOut,
  players: ["Anna", "Ben"],
});

describe("501 / Double-Out", () => {
  it("501 mit 60-60-60 ergibt Rest 321", async () => {
    const s = reduce(await load("501-three-sixties.jsonl"), cfg(501));
    expect(s.scores).toEqual([321, 501]);
    expect(s.history).toHaveLength(1);
    expect(s.history[0]).toMatchObject({ player: 0, startScore: 501, status: "done" });
  });

  it("Rest 20 und T20 ergibt Bust", async () => {
    const events = await load("rest20-t20-bust.jsonl");

    const during = reduce(events.slice(0, 1), cfg(20));
    expect(during.turn.status).toBe("bust");
    expect(during.scores[0]).toBe(20);

    const after = reduce(events, cfg(20));
    expect(after.history[0]?.status).toBe("bust");
    expect(after.scores).toEqual([20, 20]);
    expect(after.current).toBe(1);
  });

  it("Rest 40 und D20 ergibt Checkout", async () => {
    const s = reduce(await load("rest40-d20-checkout.jsonl"), cfg(40));
    expect(s.turn.status).toBe("checkout");
    expect(s.scores[0]).toBe(0);
    expect(s.winner).toBe(0);
  });

  it("Rest 50: Single-Bull ergibt Rest 25", async () => {
    const s = reduce(await load("rest50-single-bull.jsonl"), cfg(50));
    expect(s.scores[0]).toBe(25);
    expect(s.turn.status).toBe("open");
    expect(s.winner).toBeNull();
  });

  it("Rest 50: Double-Bull ergibt Checkout", async () => {
    const s = reduce(await load("rest50-double-bull.jsonl"), cfg(50));
    expect(s.turn.status).toBe("checkout");
    expect(s.winner).toBe(0);
  });

  it("Rest 2 und Single 1 ergibt Bust bei Double-Out", async () => {
    const events = await load("rest2-single1-bust.jsonl");

    const dOut = reduce(events, cfg(2, true));
    expect(dOut.turn.status).toBe("bust");
    expect(dOut.scores[0]).toBe(2);

    // Gegenprobe ohne Double-Out: Rest 1 ist dann legitim
    const sOut = reduce(events, cfg(2, false));
    expect(sOut.turn.status).toBe("open");
    expect(sOut.scores[0]).toBe(1);
  });

  it("Aufnahme mit 2 Darts, dann takeout_end ergibt Spielerwechsel", async () => {
    const s = reduce(await load("two-darts-takeout.jsonl"), cfg(501));
    expect(s.current).toBe(1);
    expect(s.turn).toEqual({ player: 1, startScore: 501, darts: [], status: "open" });
    expect(s.history[0]?.darts).toHaveLength(2);
    expect(s.scores).toEqual([476, 501]);
  });

  it("correction nach Aufnahmenende: Bust wird zu gültigem Wurf", async () => {
    const events = await load("correction-after-turn.jsonl");
    const withoutCorrection = events.filter((e) => e.type !== "correction");

    // Ohne Korrektur: T20 bei Rest 40 → Bust, a2/a3 werden ignoriert
    const before = reduce(withoutCorrection, cfg(40));
    expect(before.history[0]?.status).toBe("bust");
    expect(before.history[0]?.darts.map((d) => d.id)).toEqual(["a1"]);
    expect(before.scores).toEqual([40, 37]);

    // Mit Korrektur a1 → S20: 40 - 20 - 5 - 5 = 10, vorher ignorierte Darts zählen jetzt
    const after = reduce(events, cfg(40));
    expect(after.history[0]?.status).toBe("done");
    expect(after.history[0]?.darts.map((d) => d.id)).toEqual(["a1", "a2", "a3"]);
    expect(after.scores).toEqual([10, 37]);
    expect(after.current).toBe(0);
    expect(after.turn.startScore).toBe(10);
  });

  it("Würfe nach Checkout werden ignoriert", async () => {
    const s = reduce(await load("throws-after-checkout.jsonl"), cfg(40));
    expect(s.winner).toBe(0);
    expect(s.scores).toEqual([0, 40]);
    expect(s.turn.darts.map((d) => d.id)).toEqual(["d1"]);
    expect(s.turn.status).toBe("checkout");
    // endTurn ist nach Sieg ein No-op → kein Spielerwechsel; Gewinn-Aufnahme liegt genau einmal in history
    expect(s.current).toBe(0);
    expect(s.history).toHaveLength(1);
    expect(s.history[0]?.status).toBe("checkout");
  });

  it("nach dem dritten Dart: status done, 4. Dart ignoriert, Wechsel erst bei takeout_end", async () => {
    const events = await load("fourth-dart-ignored.jsonl");

    const afterThree = reduce(events.slice(0, 3), cfg(501));
    expect(afterThree.turn.status).toBe("done");
    expect(afterThree.current).toBe(0);
    expect(afterThree.history).toEqual([]);

    const afterFour = reduce(events.slice(0, 4), cfg(501));
    expect(afterFour.turn.darts.map((d) => d.id)).toEqual(["d1", "d2", "d3"]);
    expect(afterFour.scores).toEqual([441, 501]);
    expect(afterFour.current).toBe(0);

    const all = reduce(events, cfg(501));
    expect(all.history[0]).toMatchObject({ player: 0, status: "done" });
    expect(all.history[0]?.darts).toHaveLength(3);
    expect(all.current).toBe(1);
    expect(all.scores).toEqual([441, 500]);
  });

  it("Checkout mit drittem Dart landet sofort in history, takeout_end danach ist No-op", async () => {
    const events = await load("checkout-on-third-dart.jsonl");

    const atCheckout = reduce(events.slice(0, 3), cfg(40));
    expect(atCheckout.turn.status).toBe("checkout"); // nicht "done", obwohl 3 Darts
    expect(atCheckout.winner).toBe(0);
    expect(atCheckout.history).toHaveLength(1);
    expect(atCheckout.history[0]).toEqual(atCheckout.turn);

    const all = reduce(events, cfg(40));
    expect(all).toEqual(atCheckout);
  });
});

describe("resolveEvents", () => {
  it("ersetzt Darts per correction an Ort und Stelle, ignoriert takeout_start", () => {
    const events: DartEvent[] = [
      { type: "throw", id: "x", segment: 20, multiplier: 3, ts: 1 },
      { type: "takeout_start", ts: 2 },
      { type: "takeout_end", ts: 3 },
      { type: "correction", id: "x", segment: 0, multiplier: 0, ts: 4 },
      { type: "correction", id: "unknown", segment: 1, multiplier: 1, ts: 5 },
    ];
    expect(resolveEvents(events)).toEqual([
      { id: "x", segment: 0, multiplier: 0 },
      "takeout_end",
    ]);
  });
});

describe("resolveEvents onWarning", () => {
  it("warnt bei doppelter throw-id und correction mit unbekannter id", async () => {
    const warnings: string[] = [];
    const resolved = resolveEvents(await load("warnings.jsonl"), (m) => warnings.push(m));

    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/duplicate throw id "d1"/);
    expect(warnings[1]).toMatch(/unknown id "zz"/);
    // Beide d1 zählen, die Korrektur trifft den letzten
    expect(resolved).toEqual([
      { id: "d1", segment: 20, multiplier: 1 },
      { id: "d1", segment: 20, multiplier: 3 },
    ]);
  });

  it("funktioniert ohne Callback wie bisher", async () => {
    expect(resolveEvents(await load("warnings.jsonl"))).toHaveLength(2);
  });
});

describe("parseJsonl Validierung", () => {
  it("meldet alle fehlerhaften Zeilen mit Zeilennummer", async () => {
    const err = await readJsonl(fixture("invalid-events.jsonl")).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err).toBeInstanceOf(Error);
    const lines = err!.message.split("\n").slice(1);
    expect(lines.map((l) => l.match(/^line (\d+):/)?.[1])).toEqual(["2", "3", "4", "6", "7"]);
    expect(err!.message).toMatch(/line 2: segment must be an integer 0-20 or 25, got 21/);
    expect(err!.message).toMatch(/line 3: bull .* got 3/);
    expect(err!.message).toMatch(/line 4: invalid JSON/);
    expect(err!.message).toMatch(/line 6: multiplier for throw must be one of 1\/2\/3, got 0/);
    expect(err!.message).toMatch(/line 7: bull .* got 0/);
  });

  it("akzeptiert gültige Grenzfälle", () => {
    const text = [
      '{"type":"throw","id":"a","segment":0,"multiplier":1,"ts":1}',
      '{"type":"throw","id":"b","segment":25,"multiplier":1,"ts":2}',
      '{"type":"throw","id":"c","segment":25,"multiplier":2,"ts":3}',
      '{"type":"correction","id":"a","segment":0,"multiplier":0,"ts":4}',
      "",
      '{"type":"takeout_end","ts":5}',
    ].join("\n");
    expect(parseJsonl(text)).toHaveLength(5);
  });
});

describe("ReplaySource", () => {
  it("liefert alle Events der Datei in Reihenfolge an Subscriber", async () => {
    const src = new ReplaySource(fixture("501-three-sixties.jsonl"), { timing: "instant" });
    const received: DartEvent[] = [];
    src.subscribe((e) => received.push(e));
    await src.start();
    expect(received.map((e) => e.type)).toEqual([
      "throw",
      "throw",
      "throw",
      "takeout_start",
      "takeout_end",
    ]);
    expect(reduce(received, cfg(501)).scores[0]).toBe(321);
  });
});
