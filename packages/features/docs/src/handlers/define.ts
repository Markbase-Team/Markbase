import {
  endpointSet,
  type Access,
  type Endpoint as DefinedEndpoint,
  type RouteParams,
} from "@markbase/shared/endpoint";
import type { DocEndpoint } from "@markbase/shared/docs/endpoints";
import { LIMIT_STATUS, LimitReached } from "@markbase/shared/limits";
import { atLeast, type Capability, type DocAuth, type SignedInActor } from "../server";
import { accountActor, requireDocCapability } from "./actor";
import { json } from "./respond";
import { withVaultId } from "./vault-named";

// The documents feature's endpoints.
//
// An endpoint is written once — what it is, who may call it, and its code —
// with the machinery every feature shares (@markbase/shared/endpoint). What
// is the documents feature's own is here: the two ways a caller is checked.
//
//   - `capability` is a role: the caller must hold it on the document the
//     path's `:id` names, and the code is handed who they are and the document.
//   - `capability` is null: the caller must be signed in, and the code is
//     handed their user id. `connectionAccess` adds the least access an API
//     key must have been given: with no document, nothing else applies its
//     ceiling.
//
// `endpoint(def, run)` picks the check from `def.capability`, so the rule an
// endpoint advertises is the rule it enforces. The route files and the plain
// description the CLI, the MCP server and the skill read are generated from
// these definitions (see docs/adding-an-endpoint.md).

export type { RouteParams };
export type Endpoint = DefinedEndpoint<DocEndpoint>;

/** What a per-document endpoint is handed once the caller is allowed in. */
export type AllowedOnDoc = Extract<DocAuth, { ok: true }>;

/** What an account-level endpoint is handed: who is asking, with the account to scope by. */
export interface AccountCaller {
  actor: SignedInActor;
}

/** An endpoint about one document: `capability` is what the caller must hold on it. */
export type DocEndpointDef = DocEndpoint & { capability: Capability; connectionAccess?: undefined };
/** An endpoint about the account: a signed-in caller, whose connection has `connectionAccess` when that is set. */
export type AccountEndpointDef = DocEndpoint & { capability: null };

const docsEndpoints = endpointSet<DocEndpoint>("docs");

/**
 * A document that lets in callers with less than an endpoint's role, because
 * its own rules decide what each may do. The endpoint's code must apply them.
 */
export interface OwnRules {
  has: (docId: string) => boolean;
  need: Capability;
}

/** The caller holds at least `need` on the document `:id` names. */
function roleOnDoc(need: Capability, rules?: OwnRules): Access<AllowedOnDoc> {
  return async (req, params) => {
    const auth = await requireDocCapability(req, params.id, rules?.has(params.id) ? rules.need : need);
    return auth.ok ? { ok: true, ctx: auth } : { ok: false, response: json({ error: auth.error }, auth.status) };
  };
}

/** The caller is signed in to an account and, when it is a connection, was given at least `need`. */
function accountWith(need: Capability | undefined): Access<AccountCaller> {
  return async (req) => {
    const a = await accountActor(req);
    if ("error" in a) return { ok: false, response: a.error };
    const given = a.actor.capabilityCap;
    if (need && given && !atLeast(given, need)) {
      const error = `This connection has ${given} access, and this needs ${need}. Its access can be changed under API keys in Markbase.`;
      return { ok: false, response: json({ error }, 403) };
    }
    return { ok: true, ctx: a };
  };
}

/** `run`, with a free limit it met (server/free-limits.ts) told to the caller. */
function answeringLimits<C>(run: (req: Request, params: RouteParams, ctx: C) => Promise<Response>): typeof run {
  return async (req, params, ctx) => {
    try {
      return await run(req, params, ctx);
    } catch (e) {
      if (e instanceof LimitReached) return json(e.refusal, LIMIT_STATUS[e.refusal.limit]);
      throw e;
    }
  };
}

/** `run`, with a vault the caller gave by its name told to it by its id. */
function givenVaultIds(path: string, run: (req: Request, params: RouteParams, caller: AccountCaller) => Promise<Response>): typeof run {
  return async (req, params, caller) => {
    const named = await withVaultId(path, { req, params }, caller.actor.userId);
    return "error" in named ? named.error : run(named.req, named.params, caller);
  };
}

/**
 * Define a documents endpoint. The access check comes from `def.capability`
 * and runs before `run`: a role on the document, or a signed-in caller.
 */
export function endpoint(
  def: DocEndpointDef,
  run: (req: Request, params: RouteParams, auth: AllowedOnDoc) => Promise<Response>,
  rules?: OwnRules
): Endpoint;
export function endpoint(
  def: AccountEndpointDef,
  run: (req: Request, params: RouteParams, caller: AccountCaller) => Promise<Response>
): Endpoint;
export function endpoint(
  def: DocEndpoint,
  run:
    | ((req: Request, params: RouteParams, auth: AllowedOnDoc) => Promise<Response>)
    | ((req: Request, params: RouteParams, caller: AccountCaller) => Promise<Response>),
  rules?: OwnRules
): Endpoint {
  if (def.capability === null) {
    return docsEndpoints.define(
      def,
      accountWith(def.connectionAccess),
      answeringLimits(givenVaultIds(def.path, run as (req: Request, params: RouteParams, caller: AccountCaller) => Promise<Response>))
    );
  }
  if (!def.path.includes(":id")) {
    throw new Error(`Endpoint ${def.id} needs a role on a document but its path names none (:id)`);
  }
  return docsEndpoints.define(
    def,
    roleOnDoc(def.capability, rules),
    answeringLimits(run as (req: Request, params: RouteParams, auth: AllowedOnDoc) => Promise<Response>)
  );
}

/**
 * Define an account-level endpoint that decides for itself who may call it —
 * for the rare one whose rule depends on what is asked for. `because` says
 * why the usual check does not fit, so the exception is written down.
 */
export function selfCheckedEndpoint(
  def: AccountEndpointDef,
  because: string,
  run: (req: Request, params: RouteParams) => Promise<Response>
): Endpoint {
  return docsEndpoints.selfChecked(def, because, run);
}

/** Every documents endpoint defined so far, in the order they were defined. */
export const definedEndpoints = docsEndpoints.defined;

/** The route handler for one documents endpoint, as a route file exports it. */
export const endpointRoute = docsEndpoints.route;
