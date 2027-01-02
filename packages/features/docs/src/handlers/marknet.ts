import { createRouter } from "marknet";
import { callerFromHeaders } from "@markbase/shared/auth";
import { answerFailure } from "@markbase/shared/failure";
import { instanceUrlOf } from "@markbase/server/instance-url";
import { callWaiting } from "../server/agent-hooks";
import { accountAgents, networkCaller, taskTable } from "../server/marknet";

// Marknet's router, at /api/v1/network. It is one handler for all of its paths
// and not a set of endpoints: most of what comes here is A2A, whose calls are in
// the body, and the package answers it the same way everywhere.

const router = createRouter({
  signIn: (req) => networkCaller(callerFromHeaders(req.headers)),
  organization: accountAgents,
  storage: taskTable,
  waits: callWaiting,
  base: (req) => `${instanceUrlOf(req.headers)}/api/v1/network`,
});

export async function marknetRoute(req: Request): Promise<Response> {
  try {
    return await router(req);
  } catch (e) {
    return answerFailure("marknet", e, { kind: "unexpected" });
  }
}
