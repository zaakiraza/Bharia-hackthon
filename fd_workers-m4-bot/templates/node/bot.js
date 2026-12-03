// Drone Yard starter bot (Node 20, no dependencies).
// The engine POSTs the game state to /tick every tick and needs a reply within 100 ms.
// Full rules and schema: our MCP docs server, tools arena_rules() and docs_read("m4-fine-rules").
import http from "node:http";

const MOVES = ["N", "S", "E", "W"];

// Called every tick. Return a move and an action. This starter only walks; it never fights.
function decide(state) {
  const me = state.self;
  // TODO: fight. state.visible.bots lists the enemies you can see; the rules for shooting,
  // dashing and pickups are on the SuperComp docs server (arena_rules, m4-fine-rules).

  // Wander towards the zone centre so the shrinking zone does not catch us.
  const dx = state.zone.cx - me.x, dy = state.zone.cy - me.y;
  let move = MOVES[Math.floor(Math.random() * 4)];
  if (Math.abs(dx) + Math.abs(dy) > 2 && Math.random() < 0.7)
    move = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? "E" : "W") : dy > 0 ? "S" : "N";
  return { move, action: "none" };
}

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

http
  .createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true });
    if (req.method !== "POST" || req.url !== "/tick") return send(res, 404, { error: "not found" });
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => send(res, 200, decide(JSON.parse(body))));
  })
  .listen(Number(process.env.PORT ?? 8080), "0.0.0.0");
