import { isUuid, listTeamVaultsOfOthers, listVaultsForUser } from "../server";
import { json } from "./respond";

// People and their agents call a vault by its name, and the database knows it
// by its id: a name sent there is an error of the database's, which the caller
// reads as Markbase being broken.

/** The id of the vault a caller means, given its id or its name, or the refusal to send. */
export async function vaultNamed(given: string, userId: string): Promise<{ id: string } | { error: Response }> {
  if (isUuid(given)) return { id: given };
  const name = given.trim().toLowerCase();
  const theirs = [...(await listVaultsForUser(userId)), ...(await listTeamVaultsOfOthers(userId))];
  const called = theirs.filter((v) => v.name.trim().toLowerCase() === name);
  if (called.length === 1) return { id: called[0].id };
  if (called.length === 0) return { error: json({ error: `You have no vault called "${given}". docs_listVaults lists the ones you have.` }, 404) };
  return { error: json({ error: `You have ${called.length} vaults called "${given}". Give the id of the one you mean: ${called.map((v) => v.id).join(", ")}.` }, 409) };
}

type Named = { req: Request; params: { [name: string]: string } };

/** A request with the vault it names, in its path or as `?vault=`, given by its id. */
export async function withVaultId(path: string, { req, params }: Named, userId: string): Promise<Named | { error: Response }> {
  const url = new URL(req.url);
  const asked = url.searchParams.get("vault");
  if (path.startsWith("/vaults/:id") && !isUuid(params.id)) {
    const vault = await vaultNamed(params.id, userId);
    return "error" in vault ? vault : { req, params: { ...params, id: vault.id } };
  }
  if (!asked || isUuid(asked)) return { req, params };
  const vault = await vaultNamed(asked, userId);
  if ("error" in vault) return vault;
  url.searchParams.set("vault", vault.id);
  return { req: new Request(url, req), params };
}
