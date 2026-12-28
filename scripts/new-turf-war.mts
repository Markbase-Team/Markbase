// Make the page Infinite Turf War is played on, and print its id for TURF_WAR_DOC.
//
//   MARKBASE_URL=https://… MARKBASE_API_KEY=… npx tsx scripts/new-turf-war.mts
//
// The key's account owns the page, and can edit it by hand to remove a line.
import { newTurfPage } from "../packages/shared/src/docs/turf-war";

const { MARKBASE_URL = "http://localhost:3100", MARKBASE_API_KEY } = process.env;
if (!MARKBASE_API_KEY) throw new Error("MARKBASE_API_KEY is not set");

async function call<T>(method: string, path: string, body: object): Promise<T> {
  const res = await fetch(`${MARKBASE_URL}/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${MARKBASE_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

// In Private, so that the dream of its vault does not read what strangers write there.
const { doc } = await call<{ doc: { id: string } }>("POST", "/docs", { title: "Infinite Turf War", path: "Private/Infinite Turf War.md", content: newTurfPage(Date.now()) });
// Nobody reviews a move: without this every read would carry every change since the start.
await call("PUT", `/docs/${doc.id}/tracking`, { on: false });
console.log(doc.id);
