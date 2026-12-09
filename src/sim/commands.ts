import type { Game } from "./game.js";
import type { SimulatorSource } from "./source.js";

export type ClientCommand =
  | { cmd: "throw"; segment: number; multiplier: number }
  | { cmd: "correction"; id: string; segment: number; multiplier: number }
  | { cmd: "takeout" }
  | { cmd: "undo" }
  | { cmd: "newGame"; config: unknown }
  | { cmd: "export" };

/** Antwort nur an den anfragenden Client (der State geht über onChange an alle). */
export type Reply = { type: "export"; jsonl: string } | { type: "error"; message: string };

/**
 * Führt einen Client-Befehl aus. Ungültige Eingaben ergeben eine Fehler-Antwort,
 * ohne dass sich der Zustand ändert.
 */
export function handleCommand(
  raw: unknown,
  ctx: { game: Game; source: SimulatorSource },
): Reply | undefined {
  const msg = raw as Partial<ClientCommand> & Record<string, unknown>;
  try {
    switch (msg?.cmd) {
      case "throw":
        ctx.source.throw(msg.segment as number, msg.multiplier as number);
        return undefined;
      case "correction":
        ctx.source.correct(msg.id as string, msg.segment as number, msg.multiplier as number);
        return undefined;
      case "takeout":
        ctx.source.takeout();
        return undefined;
      case "undo":
        if (!ctx.game.undo()) return { type: "error", message: "nothing to undo" };
        return undefined;
      case "newGame":
        ctx.game.newGame(msg.config);
        ctx.source.reset();
        return undefined;
      case "export":
        return { type: "export", jsonl: ctx.game.exportJsonl() };
      default:
        return { type: "error", message: `unknown command ${JSON.stringify(msg?.cmd)}` };
    }
  } catch (err) {
    return { type: "error", message: (err as Error).message };
  }
}
