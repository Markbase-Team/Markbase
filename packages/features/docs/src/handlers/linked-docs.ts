import { linkedDocs } from "../server/linked-docs";
import { endpoint } from "./define";
import { json } from "./respond";

const MOST = 1000;

// GET — the files of the vault this document links to, and the ones that link to it.
export const linkedDocsEndpoint = endpoint({
  id: "docs_linkedDocs",
  method: "GET",
  path: "/docs/:id/linked",
  capability: "viewer",
  scope: "read",
  params: [
    { name: "side", type: "string", description: "`to`: only what it links to. `from`: only what links to it." },
    { name: "search", type: "string", description: "Only files with this in their name or folder." },
    { name: "skip", type: "number", description: "How many to pass over." },
    { name: "most", type: "number", description: "How many to answer with." },
  ],
  summary: "The files a document links to, and the ones that link to it",
  humanOnly: true,
  why: "The sidebar's list. An agent reads a document's links in its text.",
}, async (req, _params, auth) => {
  const query = new URL(req.url).searchParams;
  const count = (name: string, otherwise: number) => {
    const n = Number(query.get(name) ?? otherwise);
    return Number.isInteger(n) && n >= 0 ? Math.min(n, MOST * 100) : otherwise;
  };
  const side = query.get("side");
  // A guest on a share link sees one document, not its vault.
  if (auth.actor.kind === "guest") return json({ total: 0, to: 0, from: 0, found: 0, docs: [] });
  return json(
    await linkedDocs(auth.doc, auth.actor.userId, {
      side: side === "to" || side === "from" ? side : null,
      search: query.get("search") ?? "",
      skip: count("skip", 0),
      most: Math.min(count("most", 50), MOST),
    }),
  );
});
