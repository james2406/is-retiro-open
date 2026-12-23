import type { IncomingMessage, ServerResponse } from "node:http";

// Some clients still remember the permanent redirect from /status.json.
export default function retiredStatus(_req: IncomingMessage, res: ServerResponse) {
  res.writeHead(410, { "Cache-Control": "no-store" });
  res.end();
}
