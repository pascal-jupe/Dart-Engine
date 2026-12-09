import type { Config, Dart, DartEvent, GameState, Turn } from "./types.js";

export type { Config, Dart, DartEvent, GameState, Turn } from "./types.js";

export type ResolvedItem = Dart | "takeout_end";

/**
 * Wandelt die rohe Eventliste in eine Folge von Darts und Aufnahme-Enden um.
 * - throw: wird angehängt
 * - correction: ersetzt den Dart mit gleicher id an dessen Position
 *   (unbekannte id → wird ignoriert, onWarning wird aufgerufen)
 * - doppelte throw-id: beide Darts zählen, Korrekturen treffen den letzten; onWarning wird aufgerufen
 * - takeout_start: ignoriert
 */
export function resolveEvents(
  events: readonly DartEvent[],
  onWarning?: (msg: string) => void,
): ResolvedItem[] {
  const out: ResolvedItem[] = [];
  const indexById = new Map<string, number>();

  for (const ev of events) {
    switch (ev.type) {
      case "throw":
        if (indexById.has(ev.id)) {
          onWarning?.(`duplicate throw id "${ev.id}" (ts ${ev.ts})`);
        }
        indexById.set(ev.id, out.length);
        out.push({ id: ev.id, segment: ev.segment, multiplier: ev.multiplier });
        break;
      case "correction": {
        const idx = indexById.get(ev.id);
        if (idx === undefined) {
          onWarning?.(`correction for unknown id "${ev.id}" (ts ${ev.ts}) ignored`);
        } else {
          out[idx] = { id: ev.id, segment: ev.segment, multiplier: ev.multiplier };
        }
        break;
      }
      case "takeout_end":
        out.push("takeout_end");
        break;
      case "takeout_start":
        break;
    }
  }
  return out;
}

export function dartScore(d: Dart): number {
  return d.segment * d.multiplier;
}

export function initialState(config: Config): GameState {
  if (config.players.length === 0) throw new Error("config.players must not be empty");
  return {
    scores: config.players.map(() => config.startScore),
    current: 0,
    turn: newTurn(0, config.startScore),
    winner: null,
    history: [],
  };
}

function newTurn(player: number, startScore: number): Turn {
  return { player, startScore, darts: [], status: "open" };
}

function withScore(scores: readonly number[], player: number, value: number): number[] {
  const next = scores.slice();
  next[player] = value;
  return next;
}

const DARTS_PER_TURN = 3;

export function applyDart(state: GameState, dart: Dart, config: Config): GameState {
  if (state.winner !== null || state.turn.status !== "open") return state;

  const player = state.current;
  const before = state.scores[player]!;
  const remaining = before - dartScore(dart);
  const isDouble = dart.multiplier === 2;
  const darts = [...state.turn.darts, dart];

  const bust =
    remaining < 0 ||
    (config.doubleOut && remaining === 1) ||
    (remaining === 0 && config.doubleOut && !isDouble);

  if (bust) {
    return {
      ...state,
      scores: withScore(state.scores, player, state.turn.startScore),
      turn: { ...state.turn, darts, status: "bust" },
    };
  }

  if (remaining === 0) {
    const turn: Turn = { ...state.turn, darts, status: "checkout" };
    return {
      ...state,
      scores: withScore(state.scores, player, 0),
      turn,
      winner: player,
      // Gewinn-Aufnahme sofort archivieren; sie bleibt zusätzlich in `turn` sichtbar.
      history: [...state.history, turn],
    };
  }

  return {
    ...state,
    scores: withScore(state.scores, player, remaining),
    turn: {
      ...state.turn,
      darts,
      // Nach dem dritten Dart ist die Aufnahme voll; Spielerwechsel erst mit takeout_end.
      status: darts.length >= DARTS_PER_TURN ? "done" : "open",
    },
  };
}

/**
 * Schließt die aktuelle Aufnahme ab (unabhängig von der Dart-Anzahl) und wechselt den Spieler.
 * Ist bereits ein Sieger gesetzt, passiert nichts (die Gewinn-Aufnahme liegt schon in `history`).
 */
export function endTurn(state: GameState): GameState {
  if (state.winner !== null) return state;

  const finished: Turn =
    state.turn.status === "open" ? { ...state.turn, status: "done" } : state.turn;
  const next = (state.current + 1) % state.scores.length;

  return {
    ...state,
    current: next,
    turn: newTurn(next, state.scores[next]!),
    history: [...state.history, finished],
  };
}

export function reduce(events: readonly DartEvent[], config: Config): GameState {
  return resolveEvents(events).reduce<GameState>(
    (state, item) => (item === "takeout_end" ? endTurn(state) : applyDart(state, item, config)),
    initialState(config),
  );
}
