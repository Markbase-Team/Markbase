import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dreamChangesEndpoint, dreamDoneEndpoint, dreamFileEndpoint, dreamFileHistoryEndpoint, dreamFilesEndpoint, dreamPagesEndpoint, dreamResultEndpoint, dreamSearchEndpoint, dreamSearchedEndpoint, dreamTemplatesEndpoint, dreamUsedEndpoint } from "../src/handlers/dream";
import type { Endpoint } from "../src/handlers/define";

/** The endpoints a run of the dream reads a vault with, on a port of this machine: Markdream calls back. */
export async function serveSource(): Promise<{ url: string; close: () => void }> {
  const route = (path: string): [Endpoint, { id: string }] => {
    const [, id = "", more] = /^\/files\/([^/]+)(\/history)?$/.exec(path) ?? [];
    if (id) return [more ? dreamFileHistoryEndpoint : dreamFileEndpoint, { id }];
    return [path === "/changes" ? dreamChangesEndpoint : path === "/done" ? dreamDoneEndpoint : path === "/result" ? dreamResultEndpoint : path === "/pages" ? dreamPagesEndpoint : path === "/used" ? dreamUsedEndpoint : path === "/searched" ? dreamSearchedEndpoint : path === "/templates" ? dreamTemplatesEndpoint : path === "/search" ? dreamSearchEndpoint : dreamFilesEndpoint, { id }];
  };
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const { pathname, href } = new URL(request.url!, "http://source");
      const [endpoint, params] = route(pathname);
      const answer = await endpoint.handle(
        new Request(href, { method: request.method!, headers: { authorization: request.headers.authorization ?? "" }, ...(chunks.length > 0 && { body: Buffer.concat(chunks) }) }),
        params,
      );
      response.writeHead(answer.status, { "content-type": "application/json" }).end(await answer.text());
    })();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}
