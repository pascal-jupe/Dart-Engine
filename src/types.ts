export type DartEvent =
  | { type: "throw"; id: string; segment: number; multiplier: 1 | 2 | 3; ts: number }
  | { type: "correction"; id: string; segment: number; multiplier: 0 | 1 | 2 | 3; ts: number }
  | { type: "takeout_start"; ts: number }
  | { type: "takeout_end"; ts: number };

/** Ein aufgelöster Dart (nach Anwendung aller Korrekturen). Fehlwurf: segment 0. */
export type Dart = { id: string; segment: number; multiplier: 0 | 1 | 2 | 3 };

export type Config = { startScore: number; doubleOut: boolean; players: string[] };

export type TurnStatus = "open" | "bust" | "checkout" | "done";

export type Turn = {
  /** Index in config.players */
  player: number;
  /** Score des Spielers zu Beginn der Aufnahme */
  startScore: number;
  darts: Dart[];
  status: TurnStatus;
};

export type GameState = {
  scores: number[];
  current: number;
  turn: Turn;
  winner: number | null;
  history: Turn[];
};
