// Tiny OpenRouter client (no SDK). OpenRouter is OpenAI-compatible, so this is
// a single chat-completions call.
// Server-only: reads OPENROUTER_API_KEY (and optional OPENROUTER_MODEL).
//
// This lived in @markbase/attention, which made attention a dependency of every
// feature that wanted a model: terms, reader, taskify and summary all imported
// it from there. That is how a feature package stops being a leaf — and a
// feature no one can remove is not a plugin. It is a shared capability, so it
// lives in a package of its own.

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "google/gemini-2.5-flash-lite";

// A message part: plain text, or an image (by URL) for vision-capable models.
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

// Content is either a plain string or an array of parts (text + images).
export type ChatMessage = {
  role: "system" | "user";
  content: string | ContentPart[];
};

type OpenRouterResponse = {
  choices?: { message?: { content?: string } }[];
  error?: { message?: string };
};

// Parse JSON, tolerating a model that wraps it in ```json fences or prose.
function parseLoose<T>(content: string): T | null {
  try {
    return JSON.parse(content) as T;
  } catch {
    // fall through
  }
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(content.slice(start, end + 1)) as T;
    } catch {
      // fall through
    }
  }
  return null;
}

/** What the provider said was wrong, in its own words, for the log. */
async function saidWrong(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  return `${res.status} ${parseLoose<OpenRouterResponse>(body)?.error?.message ?? ""}`.trim().slice(0, 300);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * What the model answered, or why there is no answer. "refused": the key is
 * missing or the provider will not take it (or the account is out of credit),
 * so asking again changes nothing until someone fixes it. "unreachable": the
 * provider could not be reached or kept failing. "no_answer": it was reached
 * and this question got nothing usable back. `detail` is the status and the
 * provider's own words, for the caller's log.
 */
export type ModelAnswer<T> = { ok: true; value: T } | { ok: false; why: "refused" | "unreachable" | "no_answer"; detail: string };

/** The statuses that are about the key or the account, not about the question. */
const REFUSED = new Set([401, 402, 403]);

// Ask the model for JSON and parse it. Retries transient failures (network,
// 429, 5xx, or unparseable output) with a short backoff, and says why when
// there is no answer, so a caller with a queue can tell "the model is down"
// (stop, try later) from "this question failed" (count it against the item).
//
// `model` asks a model other than the instance's own, at that model's own
// temperature: some take no other. `atMost` is for a short answer: the model
// writes no more tokens than that, and does not think first, which is paid for
// as output and would use them up.
export async function askJson<T>(messages: ChatMessage[], asked: { model?: string; atMost?: number } = {}): Promise<ModelAnswer<T>> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return { ok: false, why: "refused", detail: "OPENROUTER_API_KEY is not set" };
  const model = asked.model || process.env.OPENROUTER_MODEL || DEFAULT_MODEL;

  let why: "unreachable" | "no_answer" = "unreachable";
  let detail = "";
  const ATTEMPTS = 3;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(300 * attempt);

    let res: Response;
    try {
      res = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          ...(asked.model ? {} : { temperature: 0 }),
          ...(asked.atMost ? { max_tokens: asked.atMost, reasoning: { enabled: false } } : {}),
          response_format: { type: "json_object" },
        }),
      });
    } catch (e) {
      why = "unreachable";
      detail = e instanceof Error ? e.message : "network error";
      continue; // network error — retry
    }

    if (res.status === 429 || res.status >= 500) {
      why = "unreachable";
      detail = await saidWrong(res);
      continue; // transient — retry
    }
    if (REFUSED.has(res.status)) return { ok: false, why: "refused", detail: await saidWrong(res) };
    if (!res.ok) return { ok: false, why: "no_answer", detail: await saidWrong(res) }; // a bad request won't improve on retry

    // `res.json()` is typed as unknown; name the shape we expect rather than
    // letting it spread. This was a latent error in the old home — attention has
    // no tsconfig, so nothing ever checked this file.
    const data = (await res.json()) as OpenRouterResponse;
    const content = data.choices?.[0]?.message?.content;
    why = "no_answer";
    detail = data.error?.message ?? (content ? "its answer was not JSON" : "its answer was empty");
    if (!content) continue;

    const value = parseLoose<T>(content);
    if (value) return { ok: true, value };
    // unparseable — retry once more before giving up
  }
  return { ok: false, why, detail };
}

// The answer, or null when there is none for any reason. Throws when no key is
// configured. For callers that ask one question and show its answer.
export async function chatJson<T>(messages: ChatMessage[]): Promise<T | null> {
  if (!process.env.OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY not configured");
  const answer = await askJson<T>(messages);
  return answer.ok ? answer.value : null;
}
