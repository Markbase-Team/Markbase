import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Do something in a new folder that holds only `files`, gone afterwards. An agent run in it finds nothing of the person's beside it. */
export async function inEmptyFolder<T>(files: { [path: string]: string }, work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "markbase-agent-"));
  try {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const signInWith = (command: string): string => `Not signed in. Run ${command}`;
export const API_KEY_PROBLEM = "Signed in with an API key, not a plan";
