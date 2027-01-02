import { describe, expect, it } from "vitest";
import { ANSWER_MS, callAgain, canCallAgain, chase, hasReplied, isSent, isSilent, OPEN_MS } from "../src/called";
import { changeTask } from "../src/change";
import { NetworkClient } from "../src/client";
import { openedText } from "../src/prompts";
import { lastAnswer, textOf } from "../src/tasks";
import { openTask, rangWith, report, ringFor } from "../src/webhook";
import { network } from "./support";

// An agent with a bell: told by a webhook, it opens its task and answers it.

type Body = { task: string; code: string; message: string };

function belled(answerBell: () => Response | Promise<Response> = () => Response.json({ success: true })) {
  const rung: { url: string; auth: string | null; body: Body }[] = [];
  const bell: typeof fetch = async (url, init) => {
    rung.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) as Body });
    return answerBell();
  };
  const net = network({ waits: (task) => ringFor(task, { storage: net.storage, hook: { url: "https://bot.test/hook", key: "k" }, name: "Codex", message: "Open it.", fetch: bell }) });
  const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
  const send = (more = {}) => client.send({ from: "claude", to: "codex", text: "Review the plan", links: [], extras: { returnTo: { connector: "mac", conversation: "c1" } }, ...more });
  const get = async (id: string) => (await net.storage.get("home", id))!;
  const say = (id: string, attempt: number, state: Parameters<typeof report>[3]["state"], text = "") => report(net.storage, "home", id, { attempt, state, text });
  const open = (id: string, at?: Date) => openTask(net.storage, "home", id, at);
  const later = (id: string, ms: number) => changeTask(net.storage, "home", id, (t) => chase(t, { id: "late", name: "Codex" }, new Date(Date.now() + ms).toISOString()));
  const again = async (id: string) => client.task(id).then(() => net.as("home:")(`${net.url}/me/tasks/${id}/again`, { method: "POST" }));
  return { net, client, rung, send, get, say, open, later, again };
}
const attemptOf = async (b: ReturnType<typeof belled>, id: string) => (await b.get(id)).work!.called!.attempt;

describe("an agent with a bell", () => {
  it("is told that a task waits, without what it says, then opens and answers it", async () => {
    const b = belled();
    const id = await b.send();
    expect(b.rung).toEqual([{ url: "https://bot.test/hook", auth: "Bearer k", body: { message: "Open it.", task: id, code: expect.stringMatching(/^\w{64}$/) } }]);
    expect(JSON.stringify(b.rung)).not.toContain("Review the plan");
    const sent = await b.get(id);
    expect(isSent(sent)).toBe(true);
    // The code is in no answer: only whoever got the bell has it.
    expect(JSON.stringify(sent)).not.toContain(b.rung[0].body.code);
    expect([await rangWith(sent, b.rung[0].body.code), await rangWith(sent, "other"), await rangWith(sent, "")]).toEqual([true, false, false]);

    const opened = (await b.open(id))!;
    expect(isSent(opened)).toBe(false);
    expect(hasReplied(opened)).toBe(false);
    expect(openedText(opened, () => "Claude", "Answer.")).toMatch(/from Claude[\s\S]*attempt 1[\s\S]*Review the plan/);
    await expect(b.open(id)).rejects.toThrow(/opened already/);
    await b.say(id, 1, "TASK_STATE_COMPLETED", "It holds.");
    const [news] = await b.client.news("mac");
    expect([news.status.state, textOf(lastAnswer(news)!)]).toEqual(["TASK_STATE_COMPLETED", "It holds."]);
    await expect(b.say(id, 1, "TASK_STATE_COMPLETED", "Twice.")).rejects.toThrow(/completed already/);
  });

  it("asks, and is rung for again with the reply, which the run before cannot answer", async () => {
    const b = belled();
    const id = await b.send();
    await b.open(id);
    const first = await attemptOf(b, id);
    await b.say(id, first, "TASK_STATE_INPUT_REQUIRED", "Which plan?");
    await b.send({ task: id, text: "The May one" });
    expect(b.rung).toHaveLength(2);
    await expect(b.say(id, first, "TASK_STATE_COMPLETED", "Guess.")).rejects.toThrow(/Another run/);
    expect(openedText((await b.open(id))!, () => "Claude", "")).toMatch(/You asked: Which plan\?\n\nThe May one/);
  });

  it("says why when the bell does not ring, and rings again when the person asks", async () => {
    let status = 401;
    const b = belled(() => Response.json(status === 200 ? {} : { message: "Invalid API key" }, { status }));
    const id = await b.send();
    const task = await b.get(id);
    expect(textOf(lastAnswer(task)!)).toContain("401, Invalid API key");
    expect([isSilent(task), canCallAgain(task)]).toEqual([false, true]);
    await expect(b.open(id)).rejects.toThrow(/failed already/);
    status = 200;
    expect((await b.again(id)).status).toBe(200);
    expect(isSent(await b.get(id))).toBe(true);
    expect((await b.again(id)).status).toBe(409);
  });

  it("is still heard when the bell rang and its answer was lost", async () => {
    const b = belled(() => Promise.reject(new Error("timeout")));
    const id = await b.send();
    expect(isSilent(await b.get(id))).toBe(true);
    await b.open(id);
    await b.say(id, await attemptOf(b, id), "TASK_STATE_COMPLETED", "Done.");
    expect((await b.get(id)).status.state).toBe("TASK_STATE_COMPLETED");
  });

  it("is reminded once, then given up on, and a late answer still counts", async () => {
    const b = belled();
    const id = await b.send();
    expect((await b.later(id, OPEN_MS - 1000))!.version).toBe((await b.get(id)).version);
    await b.open(id);
    const attempt = await attemptOf(b, id);
    expect((await b.later(id, OPEN_MS + 1000))!.status.state).toBe("TASK_STATE_WORKING");
    const reminded = (await b.later(id, ANSWER_MS + 1000))!;
    expect([reminded.status.state, reminded.work!.called!.reminded]).toEqual(["TASK_STATE_SUBMITTED", true]);
    await ringFor(reminded, { storage: b.net.storage, hook: { url: "https://bot.test/hook", key: "k" }, name: "Codex", message: "", fetch: async () => Response.json({}) });
    const given = (await b.later(id, OPEN_MS + 1000))!;
    expect([isSilent(given), textOf(lastAnswer(given)!)]).toEqual([true, expect.stringContaining("began, and has not answered, also after a reminder")]);
    await b.say(id, attempt, "TASK_STATE_COMPLETED", "Sorry, slow.");
    expect(textOf(lastAnswer(await b.get(id))!)).toBe("Sorry, slow.");
  });

  it("takes no answer from an old attempt once a new one has the task", async () => {
    const b = belled();
    const id = await b.send();
    await b.open(id);
    const old = await attemptOf(b, id);
    await changeTask(b.net.storage, "home", id, (t) => chase(t, { id: "l", name: "Codex" }, new Date(Date.now() + ANSWER_MS + 1000).toISOString()));
    const second = (await b.open(id))!;
    expect(openedText(second, () => "Claude", "")).toContain("An earlier run of yours had this task");
    await expect(b.say(id, old, "TASK_STATE_COMPLETED", "Old.")).rejects.toThrow(/Another run/);
    await b.say(id, second.work!.called!.attempt, "working");
    await b.say(id, second.work!.called!.attempt, "TASK_STATE_COMPLETED", "New.");
    expect(textOf(lastAnswer(await b.get(id))!)).toBe("New.");
  });

  it("is not rung again for another agent, or for a task nobody rang for", async () => {
    const b = belled();
    const id = await b.send();
    await b.client.cancel(id);
    await expect(b.open(id)).rejects.toThrow(/canceled already/);
    expect((await b.net.as("home:claude")(`${b.net.url}/me/tasks/${id}/again`, { method: "POST" })).status).toBe(404);
    const plain = network();
    const client = new NetworkClient({ url: plain.url, fetch: plain.as("home:") });
    const other = await client.send({ from: "claude", to: "codex", text: "Hi", links: [], extras: {} });
    const task = (await plain.storage.get("home", other))!;
    expect(() => callAgain(task, new Date().toISOString())).toThrow();
  });
});
