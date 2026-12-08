/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/router/server/node.ts (node:http bridge for runtimes without Bun.serve) */

import { createServer, type ServerResponse } from "node:http";
import { Readable } from "node:stream";

type Fetch = (req: Request) => Promise<Response>;

export function listenNode(port: number, fetchHandler: Fetch) {
  const server = createServer((msg, res) => {
    res.setTimeout(0);

    const ac = new AbortController();
    const abort = () => { if (!ac.signal.aborted) ac.abort(); };
    msg.on("aborted", abort);
    // the RESPONSE's close: IncomingMessage's own "close" fires as soon as the request body is read
    // (Node 16+), which flagged every request as cancelled before the handler could listen
    res.on("close", () => { if (!res.writableEnded) abort(); });

    const method = msg.method ?? "GET";
    const url = `http://127.0.0.1:${port}${msg.url ?? "/"}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(msg.headers)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) for (const item of v) headers.append(k, item);
      else headers.set(k, v);
    }

    const hasBody = method !== "GET" && method !== "HEAD";
    const init: RequestInit & { duplex?: "half" | "full" } = {
      method,
      headers,
      body: hasBody ? (Readable.toWeb(msg) as unknown as BodyInit) : undefined,
      signal: ac.signal,
      duplex: "half",
    };
    const req = new Request(url, init);

    fetchHandler(req)
      .then((resp) => respond(res, resp))
      .catch((e) => {
        try {
          if (!res.headersSent) res.statusCode = 500;
          res.end(`Router error: ${(e as Error).message}`);
        } catch {}
      });
  });

  (server as { requestTimeout?: number }).requestTimeout = 0;
  return server;
}

function respond(res: ServerResponse, resp: Response) {
  res.statusCode = resp.status;
  for (const [k, v] of resp.headers.entries()) {
    if (k === "transfer-encoding" || k === "connection" || k === "content-length") continue;
    try { res.setHeader(k, v); } catch {}
  }
  if (!resp.body) { res.end(); return; }

  const reader = resp.body.getReader();
  (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        await new Promise<void>((resolve, reject) =>
          res.write(value, (err) => (err ? reject(err) : resolve())));
      }
      res.end();
    } catch {
      try { await reader.cancel(); } catch {}
      if (!res.writableEnded) res.end();
    }
  })();
}
