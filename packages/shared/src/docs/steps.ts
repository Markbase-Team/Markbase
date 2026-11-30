import { Node } from "prosemirror-model";
import { Step } from "prosemirror-transform";
import { docSchema } from "./schema";
import type { DocJSON, StepJSON } from "./types";

// The transform core. Pure, headless (no DOM) — runs the same in the browser
// and on the server. An anchored edit (agent.ts) is computed as steps and
// applied with applySteps before it lands in the CRDT.

/** Apply an ordered list of steps to a document, returning the new doc JSON. */
export function applySteps(docJson: DocJSON, steps: StepJSON[]): DocJSON {
  let doc = Node.fromJSON(docSchema, docJson);
  for (const stepJson of steps) {
    const step = Step.fromJSON(docSchema, stepJson);
    const result = step.apply(doc);
    if (result.failed !== null || !result.doc) {
      throw new Error(`Step failed: ${result.failed ?? "no document produced"}`);
    }
    doc = result.doc;
  }
  return doc.toJSON() as DocJSON;
}

