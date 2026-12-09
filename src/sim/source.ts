import type { EventHandler, EventSource } from "../replay.js";
import { validateEvent } from "../replay.js";
import type { DartEvent } from "../types.js";

/**
 * Erzeugt DartEvents aus Simulator-Eingaben (statt aus der Kamera).
 * Implementiert dasselbe EventSource-Interface wie später eine AutodartsSource.
 */
export class SimulatorSource implements EventSource {
  private readonly handlers = new Set<EventHandler>();
  private counter = 0;

  constructor(private readonly now: () => number = Date.now) {}

  subscribe(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** Gibt die erzeugte id zurück ("t1", "t2", …). */
  throw(segment: number, multiplier: number): string {
    const id = `t${this.counter + 1}`;
    this.emit({ type: "throw", id, segment, multiplier, ts: this.now() });
    this.counter++;
    return id;
  }

  correct(id: string, segment: number, multiplier: number): void {
    this.emit({ type: "correction", id, segment, multiplier, ts: this.now() });
  }

  /** Simuliert das Herausziehen der Darts: takeout_start, dann takeout_end. */
  takeout(): void {
    this.emit({ type: "takeout_start", ts: this.now() });
    this.emit({ type: "takeout_end", ts: this.now() });
  }

  /** Setzt den id-Zähler zurück (bei neuem Spiel). */
  reset(): void {
    this.counter = 0;
  }

  /** Validiert wie beim JSONL-Import; wirft bei ungültigen Werten, ohne etwas zu senden. */
  private emit(candidate: unknown): void {
    const problem = validateEvent(candidate);
    if (problem) throw new Error(problem);
    const event = candidate as DartEvent;
    for (const handler of this.handlers) handler(event);
  }
}
