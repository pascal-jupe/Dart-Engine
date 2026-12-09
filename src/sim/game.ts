import { reduce, resolveEvents } from "../engine.js";
import type { EventSource } from "../replay.js";
import type { Config, DartEvent, GameState } from "../types.js";

export type Snapshot = {
  config: Config;
  state: GameState;
  events: DartEvent[];
  warnings: string[];
};

export function validateConfig(value: unknown): Config {
  const c = value as Partial<Config> | null;
  if (typeof c !== "object" || c === null) throw new Error("config must be an object");
  if (!Number.isInteger(c.startScore) || (c.startScore as number) < 2) {
    throw new Error("config.startScore must be an integer >= 2");
  }
  if (typeof c.doubleOut !== "boolean") throw new Error("config.doubleOut must be a boolean");
  if (
    !Array.isArray(c.players) ||
    c.players.length === 0 ||
    !c.players.every((p) => typeof p === "string" && p.trim() !== "")
  ) {
    throw new Error("config.players must be a non-empty list of non-empty names");
  }
  return {
    startScore: c.startScore as number,
    doubleOut: c.doubleOut,
    players: c.players.map((p) => p.trim()),
  };
}

/**
 * Hält Eventliste und Config. Der Spielzustand wird nie gespeichert,
 * sondern bei jedem snapshot() per reduce() neu berechnet.
 */
export class Game {
  private events: DartEvent[] = [];
  private config: Config;
  private readonly listeners = new Set<() => void>();

  constructor(config: Config) {
    this.config = validateConfig(config);
  }

  /** Hängt eine Eventquelle an (Simulator, Replay, später Autodarts). */
  attach(source: EventSource): () => void {
    return source.subscribe((event) => {
      this.events.push(event);
      this.changed();
    });
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Entfernt das letzte Event. Gibt false zurück, wenn die Liste leer war. */
  undo(): boolean {
    if (this.events.length === 0) return false;
    this.events.pop();
    this.changed();
    return true;
  }

  newGame(config: unknown): void {
    this.config = validateConfig(config);
    this.events = [];
    this.changed();
  }

  snapshot(): Snapshot {
    const warnings: string[] = [];
    resolveEvents(this.events, (msg) => warnings.push(msg));
    return {
      config: this.config,
      state: reduce(this.events, this.config),
      events: [...this.events],
      warnings,
    };
  }

  exportJsonl(): string {
    return this.events.map((e) => JSON.stringify(e)).join("\n") + (this.events.length ? "\n" : "");
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
