// JSON-RPC over a program's stdin and stdout, a message a line: how Codex
// (`codex app-server`) and Grok (`grok agent stdio`) let another app run them.

import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { ChildExit } from "../providers/claude/runtime/cliExitWatch";

/** The part of a child process this needs, so that a test can stand in for one. */
export interface RpcProcess {
  stdin: Writable;
  stdout: Readable;
  onExit(cb: (info: ChildExit) => void): void;
  kill(): void;
}

export interface RpcMessage {
  id?: number | string;
  method?: string;
  params?: Json;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

/** What came over the wire, not checked: read it with the helpers below. */
export type Json = Record<string, unknown>;

export const obj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
export const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
export const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The agent answered a request with an error. */
export class RpcError extends Error {}

const ENDED = "The agent's process ended.";
const NOT_SUPPORTED = { code: -32601, message: "Not supported by Markbase" };
/** Closing stdin ends both programs; one that hangs on is made to. */
const CLOSE_GRACE_MS = 3_000;

export class JsonRpc {
  private nextId = 0;
  private readonly waiting = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  private exited: ChildExit | null = null;
  private closing = false;
  private readonly exitListeners: ((info: ChildExit) => void)[] = [];
  onNotify: (method: string, params: Json) => void = () => {};
  /** Something it asks of us. Undefined is "we cannot". */
  onRequest: (method: string, params: Json) => Json | undefined = () => undefined;

  /** Rejects when the program ends, for what waits on something other than an answer. */
  readonly died = new Promise<never>((_, reject) => this.onExit(() => reject(new RpcError(ENDED))));

  constructor(private readonly process: RpcProcess) {
    // A write to a program that has just died: its exit says so.
    process.stdin.on("error", () => {});
    createInterface({ input: process.stdout }).on("line", (line) => this.read(line));
    // Not every reader is waiting for the end.
    this.died.catch(() => {});
    process.onExit((info) => {
      this.exited = info;
      for (const { reject } of this.waiting.values()) reject(new RpcError(ENDED));
      this.waiting.clear();
      for (const heard of this.exitListeners) heard(info);
    });
  }

  get ended(): boolean {
    return this.exited !== null;
  }

  /** Called when the program ends, which includes having been closed. */
  onExit(cb: (info: ChildExit) => void): void {
    if (this.exited) cb(this.exited);
    else this.exitListeners.push(cb);
  }

  request(method: string, params: Json = {}): Promise<Json> {
    if (this.exited || this.closing) return Promise.reject(new RpcError(ENDED));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: Json = {}): void {
    this.write({ method, params });
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    if (this.exited) return;
    this.process.stdin.end();
    const timer = setTimeout(() => this.process.kill(), CLOSE_GRACE_MS);
    timer.unref?.();
    this.onExit(() => clearTimeout(timer));
  }

  private write(message: RpcMessage): void {
    if (this.exited || !this.process.stdin.writable) return;
    this.process.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  private read(line: string): void {
    let message: RpcMessage;
    try {
      message = obj(JSON.parse(line)) as RpcMessage;
    } catch {
      return; // A line printed for a person.
    }
    const { id, method } = message;
    if (method !== undefined) {
      if (id === undefined) return this.onNotify(method, obj(message.params));
      const result = this.onRequest(method, obj(message.params));
      return this.write(result ? { id, result } : { id, error: NOT_SUPPORTED });
    }
    const asked = typeof id === "number" ? this.waiting.get(id) : undefined;
    if (!asked) return;
    this.waiting.delete(id as number);
    if (!message.error) return asked.resolve(obj(message.result));
    const { message: said, data } = message.error;
    asked.reject(new RpcError([said, typeof data === "string" ? data : ""].filter(Boolean).join(": ") || "The agent refused the request."));
  }
}
