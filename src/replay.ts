import { readFile } from "node:fs/promises";
import type { DartEvent } from "./types.js";

export type EventHandler = (event: DartEvent) => void;

export interface EventSource {
  /** Registriert einen Handler, gibt eine Unsubscribe-Funktion zurück. */
  subscribe(handler: EventHandler): () => void;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isValidSegment = (s: unknown): s is number =>
  Number.isInteger(s) && (((s as number) >= 0 && (s as number) <= 20) || s === 25);

/** Prüft ein geparstes Objekt; gibt eine Fehlermeldung zurück oder null, wenn gültig. */
export function validateEvent(v: unknown): string | null {
  if (!isObject(v)) return "event must be an object";
  if (typeof v.ts !== "number" || !Number.isFinite(v.ts)) return "ts must be a finite number";

  switch (v.type) {
    case "takeout_start":
    case "takeout_end":
      return null;
    case "throw":
    case "correction": {
      if (typeof v.id !== "string" || v.id === "") return "id must be a non-empty string";
      if (!isValidSegment(v.segment)) {
        return `segment must be an integer 0-20 or 25, got ${JSON.stringify(v.segment)}`;
      }
      const allowed = v.type === "throw" ? [1, 2, 3] : [0, 1, 2, 3];
      if (!allowed.includes(v.multiplier as number)) {
        return `multiplier for ${v.type} must be one of ${allowed.join("/")}, got ${JSON.stringify(v.multiplier)}`;
      }
      if (v.segment === 25 && v.multiplier !== 1 && v.multiplier !== 2) {
        return `bull (segment 25) allows only multiplier 1 or 2, got ${JSON.stringify(v.multiplier)}`;
      }
      return null;
    }
    default:
      return `unknown event type ${JSON.stringify(v.type)}`;
  }
}

/**
 * Parst JSONL-Text (ein DartEvent pro Zeile, Leerzeilen erlaubt).
 * Wirft einen Fehler, der alle fehlerhaften Zeilen mit Zeilennummer auflistet.
 */
export function parseJsonl(text: string): DartEvent[] {
  const events: DartEvent[] = [];
  const errors: string[] = [];

  text.split(/\r?\n/).forEach((line, i) => {
    if (line.trim() === "") return;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch (err) {
      errors.push(`line ${i + 1}: invalid JSON (${(err as Error).message})`);
      return;
    }
    const problem = validateEvent(value);
    if (problem) errors.push(`line ${i + 1}: ${problem}`);
    else events.push(value as DartEvent);
  });

  if (errors.length > 0) {
    throw new Error(`Invalid JSONL (${errors.length} line(s)):\n${errors.join("\n")}`);
  }
  return events;
}

export async function readJsonl(path: string): Promise<DartEvent[]> {
  return parseJsonl(await readFile(path, "utf8"));
}

export type ReplayOptions = {
  /** "original": Abstände aus `ts` (Millisekunden) einhalten; "instant": sofort abspielen. */
  timing: "original" | "instant";
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Spielt eine aufgezeichnete JSONL-Datei als Eventstrom ab. */
export class ReplaySource implements EventSource {
  private readonly handlers = new Set<EventHandler>();

  constructor(
    private readonly path: string,
    private readonly options: ReplayOptions = { timing: "instant" },
  ) {}

  subscribe(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** Startet das Abspielen; resolved, wenn alle Events ausgeliefert wurden. */
  async start(): Promise<void> {
    const events = await readJsonl(this.path);
    let prevTs: number | undefined;
    for (const event of events) {
      if (this.options.timing === "original" && prevTs !== undefined) {
        await sleep(Math.max(0, event.ts - prevTs));
      }
      prevTs = event.ts;
      for (const handler of this.handlers) handler(event);
    }
  }
}
