/** A model an agent can answer with, as the agent itself lists it. */
export interface AgentModel {
  /** What the agent takes to switch to it. */
  id: string;
  name: string;
  /** What the agent says of it. */
  about?: string;
}

export interface AgentModels {
  models: AgentModel[];
  /** The one it answers with when nobody chose here: the person's own setting for it, or its maker's. */
  standard: string | null;
}

/** The person's setting can name a model that the agent does not list. */
export function modelsWith(models: AgentModel[], standard: string | null): AgentModels {
  const listed = standard === null || models.some((m) => m.id === standard);
  return { models: listed ? models : [{ id: standard, name: standard }, ...models], standard };
}

const WAIT_MS = 20_000;

/** An agent that never answers is a list that could not be read, and its program is let go. */
export function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("The agent did not list its models in time.")), WAIT_MS)));
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}
