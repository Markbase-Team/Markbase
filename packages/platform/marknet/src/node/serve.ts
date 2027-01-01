import { createServer, type Server } from "node:http";

/** Answer HTTP with a function of `Request`, such as the router's. */
export function serve(route: (req: Request) => Promise<Response>, { port, host = "127.0.0.1" }: { port: number; host?: string }): Promise<Server> {
  const server = createServer((req, res) => {
    void (async () => {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part as Buffer);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(parts);
      const answer = await route(new Request(`http://${req.headers.host ?? host}${req.url ?? "/"}`, { method: req.method, headers, body }));
      res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
    })().catch((e: unknown) => {
      console.error(e);
      res.writeHead(500, { "content-type": "application/json" }).end('{"error":"Something went wrong."}');
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}
