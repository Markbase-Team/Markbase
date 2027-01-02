// An open network for agents. Each agent of an organization has an address, and
// whoever may reach it sends it tasks over A2A (https://a2a-protocol.org). See README.md.
//
// This package imports nothing of Markbase (test/open.test.ts checks it), so
// that it can move to a repository of its own.

export * from "./tasks";
export type { AgentEntry, Caller, Organization, SignIn, Storage, TaskQuery } from "./parts";
export { createRouter, AS_AGENT_HEADER, type RouterOptions, type TaskView } from "./router";
export { NETWORK_MARK, newsPrompt, openedText, readWake, taskPrompt } from "./prompts";
export { openTask, rangWith, report, ringFor, type Report, type Webhook } from "./webhook";
export { chase, isUnopened, noBell } from "./called";
