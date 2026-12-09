import { DEFAULT_APP_URL } from "@markbase/shared/instance";

// The proof that markbase.so is ours, for the ChatGPT plugin directory: the
// Markbase plugin (chatgpt-plugin/) is submitted from OpenAI's dashboard, which
// reads this token at /.well-known/openai-apps-challenge, by the rewrite in
// next.config.ts. The token is public; it only says this domain agreed.
//
// Answered on markbase.so only: a self-hosted copy serving it would vouch for
// that copy's domain.
const TOKEN = "nOc_mMMxrGTA3gMWC8Eypjk6tCbSG7-Z3ARrMry43RI";

export function GET(req: Request): Response {
  if (new URL(req.url).hostname !== new URL(DEFAULT_APP_URL).hostname) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(TOKEN, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
