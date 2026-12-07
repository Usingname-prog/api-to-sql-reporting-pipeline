import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";

export async function withLocalServer<T>(handler: RequestListener, run: (url: URL) => Promise<T>): Promise<T> {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const { port } = server.address() as AddressInfo;
    return await run(new URL(`http://127.0.0.1:${port}/catalog`));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

export async function withDemoCatalog<T>(run: (url: URL) => Promise<T>): Promise<T> {
  const fixture = await readFile(new URL("../../fixtures/demo-catalog.geojson", import.meta.url));
  return withLocalServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/catalog") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/geo+json" }).end(fixture);
  }, run);
}
