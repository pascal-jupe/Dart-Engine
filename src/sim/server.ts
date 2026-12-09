import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import type { Config } from "../types.js";
import { handleCommand } from "./commands.js";
import { Game } from "./game.js";
import { SimulatorSource } from "./source.js";

const HTML_PATH = fileURLToPath(new URL("./index.html", import.meta.url));

export const DEFAULT_CONFIG: Config = {
  startScore: 501,
  doubleOut: true,
  players: ["Spieler 1", "Spieler 2"],
};

export type SimServer = { port: number; game: Game; source: SimulatorSource; close(): Promise<void> };

export async function startServer(
  opts: { port?: number; host?: string; config?: Config } = {},
): Promise<SimServer> {
  const { port = 3000, host = "127.0.0.1", config = DEFAULT_CONFIG } = opts;
  const game = new Game(config);
  const source = new SimulatorSource();
  game.attach(source);

  const http = createServer(async (req, res) => {
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      // Bei jedem Request neu lesen: Änderungen am HTML ohne Neustart sichtbar
      const html = await readFile(HTML_PATH, "utf8");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });

  const wss = new WebSocketServer({ server: http });
  const stateMessage = () => JSON.stringify({ type: "state", ...game.snapshot() });

  game.onChange(() => {
    const msg = stateMessage();
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(msg);
    }
  });

  wss.on("connection", (ws) => {
    ws.send(stateMessage());
    ws.on("message", (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString());
      } catch {
        ws.send(JSON.stringify({ type: "error", message: "invalid JSON" }));
        return;
      }
      const reply = handleCommand(parsed, { game, source });
      if (reply) ws.send(JSON.stringify(reply));
    });
  });

  await new Promise<void>((resolve) => http.listen(port, host, resolve));

  return {
    port: (http.address() as AddressInfo).port,
    game,
    source,
    close: () =>
      new Promise<void>((resolve, reject) => {
        for (const client of wss.clients) client.terminate();
        wss.close();
        http.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const server = await startServer();
  console.log(`Darts-Simulator läuft auf http://localhost:${server.port}`);
}
