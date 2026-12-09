import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { parseJsonl } from "../src/replay.js";
import { handleCommand } from "../src/sim/commands.js";
import { Game } from "../src/sim/game.js";
import { startServer, type SimServer } from "../src/sim/server.js";
import { SimulatorSource } from "../src/sim/source.js";
import type { Config } from "../src/types.js";

const config: Config = { startScore: 501, doubleOut: true, players: ["Anna", "Ben"] };

function setup(cfg: Config = config) {
  let t = 1000;
  const source = new SimulatorSource(() => (t += 100));
  const game = new Game(cfg);
  game.attach(source);
  const run = (cmd: unknown) => handleCommand(cmd, { game, source });
  return { game, source, run };
}

describe("Simulator-Logik (Befehl rein, State raus)", () => {
  it("throw erzeugt fortlaufende ids, takeout erzeugt start+end und wechselt den Spieler", () => {
    const { game, run } = setup();
    for (let i = 0; i < 3; i++) expect(run({ cmd: "throw", segment: 20, multiplier: 3 })).toBeUndefined();
    run({ cmd: "takeout" });

    const snap = game.snapshot();
    expect(snap.events.map((e) => ("id" in e ? e.id : e.type))).toEqual([
      "t1", "t2", "t3", "takeout_start", "takeout_end",
    ]);
    expect(snap.events.map((e) => e.ts)).toEqual([1100, 1200, 1300, 1400, 1500]);
    expect(snap.state.scores).toEqual([321, 501]);
    expect(snap.state.current).toBe(1);
    expect(snap.warnings).toEqual([]);
  });

  it("correction ändert einen Dart der letzten Aufnahme, unbekannte id erscheint als Warnung", () => {
    const { game, run } = setup();
    run({ cmd: "throw", segment: 20, multiplier: 1 });
    run({ cmd: "takeout" });
    run({ cmd: "correction", id: "t1", segment: 20, multiplier: 3 });
    run({ cmd: "correction", id: "t99", segment: 1, multiplier: 1 });

    const snap = game.snapshot();
    expect(snap.state.scores).toEqual([441, 501]);
    expect(snap.warnings).toHaveLength(1);
    expect(snap.warnings[0]).toMatch(/unknown id "t99"/);
  });

  it("undo entfernt genau das letzte Event (nach takeout also nur takeout_end)", () => {
    const { game, run } = setup();
    run({ cmd: "throw", segment: 5, multiplier: 1 });
    run({ cmd: "takeout" });
    expect(game.snapshot().state.current).toBe(1);

    run({ cmd: "undo" });
    const snap = game.snapshot();
    expect(snap.state.current).toBe(0);
    expect(snap.events.at(-1)?.type).toBe("takeout_start");

    run({ cmd: "undo" });
    run({ cmd: "undo" });
    expect(game.snapshot().events).toEqual([]);
    expect(run({ cmd: "undo" })).toEqual({ type: "error", message: "nothing to undo" });
  });

  it("ungültige Eingaben werden abgelehnt, ohne den Zustand zu ändern", () => {
    const { game, run } = setup();
    expect(run({ cmd: "throw", segment: 25, multiplier: 3 })).toMatchObject({ type: "error" });
    expect(run({ cmd: "throw", segment: 21, multiplier: 1 })).toMatchObject({ type: "error" });
    expect(run({ cmd: "throw", segment: 20, multiplier: 0 })).toMatchObject({ type: "error" });
    expect(run({ cmd: "correction", id: "", segment: 1, multiplier: 1 })).toMatchObject({ type: "error" });
    expect(run({ cmd: "newGame", config: { startScore: 501, doubleOut: true, players: [] } }))
      .toMatchObject({ type: "error" });
    expect(run({ cmd: "bogus" })).toMatchObject({ type: "error" });
    expect(run(null)).toMatchObject({ type: "error" });
    expect(game.snapshot().events).toEqual([]);

    // Ein abgelehnter Wurf verbraucht keine id
    run({ cmd: "throw", segment: 1, multiplier: 1 });
    expect(game.snapshot().events[0]).toMatchObject({ id: "t1" });
  });

  it("newGame setzt Events, Config und id-Zähler zurück", () => {
    const { game, run } = setup();
    run({ cmd: "throw", segment: 20, multiplier: 1 });
    run({ cmd: "newGame", config: { startScore: 40, doubleOut: false, players: [" Cara ", "Dan", "Eve"] } });
    run({ cmd: "throw", segment: 20, multiplier: 2 });

    const snap = game.snapshot();
    expect(snap.config).toEqual({ startScore: 40, doubleOut: false, players: ["Cara", "Dan", "Eve"] });
    expect(snap.events).toHaveLength(1);
    expect(snap.events[0]).toMatchObject({ id: "t1" });
    expect(snap.state.winner).toBe(0);
    expect(snap.state.scores).toEqual([0, 40, 40]);
  });

  it("export liefert JSONL, das parseJsonl wieder einliest", () => {
    const { game, run } = setup();
    run({ cmd: "throw", segment: 25, multiplier: 2 });
    run({ cmd: "takeout" });
    const reply = run({ cmd: "export" });
    expect(reply?.type).toBe("export");
    const jsonl = (reply as { jsonl: string }).jsonl;
    expect(jsonl.endsWith("\n")).toBe(true);
    expect(parseJsonl(jsonl)).toEqual(game.snapshot().events);
  });
});

describe("Simulator-Server (WebSocket, ohne Browser)", () => {
  let server: SimServer;
  beforeEach(async () => {
    server = await startServer({ port: 0, config });
  });
  afterEach(async () => {
    await server.close();
  });

  /** Verbindet sich und sammelt eingehende Nachrichten. */
  async function client() {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    const inbox: any[] = [];
    const waiters: Array<() => void> = [];
    ws.on("message", (data) => {
      inbox.push(JSON.parse(data.toString()));
      waiters.splice(0).forEach((w) => w());
    });
    await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
    const next = async (pred: (m: any) => boolean) => {
      for (;;) {
        const i = inbox.findIndex(pred);
        if (i >= 0) return inbox.splice(i, 1)[0];
        await new Promise<void>((r) => waiters.push(r));
      }
    };
    return { ws, next, send: (m: unknown) => ws.send(JSON.stringify(m)) };
  }

  it("liefert die HTML-Seite aus", async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    expect(await res.text()).toContain("Darts-Simulator");
  });

  it("sendet State beim Verbinden und nach jedem Event an alle Clients", async () => {
    const a = await client();
    const b = await client();
    expect((await a.next((m) => m.type === "state")).events).toEqual([]);
    await b.next((m) => m.type === "state");

    a.send({ cmd: "throw", segment: 20, multiplier: 3 });
    const fromB = await b.next((m) => m.type === "state");
    expect(fromB.state.scores).toEqual([441, 501]);
    expect(fromB.events[0]).toMatchObject({ type: "throw", id: "t1" });
    expect(fromB.warnings).toEqual([]);
    expect(fromB.config).toEqual(config);

    a.send({ cmd: "export" });
    const exp = await a.next((m) => m.type === "export");
    expect(exp.jsonl).toContain('"id":"t1"');

    b.send("kein json");
    b.ws.send("{not json");
    expect(await b.next((m) => m.type === "error")).toMatchObject({ type: "error" });

    a.ws.close();
    b.ws.close();
  });
});
