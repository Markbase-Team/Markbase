import { beforeEach, expect, it, vi } from "vitest";

// The weekly copy of the public list of throwaway domains: what is taken from
// it, and that a bad download leaves the database's list alone.

const rpc = vi.fn();
vi.mock("../src/supabase", () => ({ supabase: { rpc: (name: string, args: object) => rpc(name, args) } }));

const { DOMAIN_LIST_URL, isRefusedEmail, parseDomainList, refreshSignupDomains } = await import("../src/signup-domains");

const many = Array.from({ length: 5_000 }, (_, i) => `throwaway${i}.test`);
const download = vi.fn();

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: 5_000, error: null });
  download.mockReset().mockImplementation(async () => new Response(many.join("\n")));
  vi.stubGlobal("fetch", download);
});

it("takes each domain once, in lower case, and no line that is not one", () => {
  const domains = parseDomainList(["# comment", "", "Throwaway0.TEST", "not a domain", "a@b.test", "nodot", ...many].join("\r\n"));
  expect(domains).toEqual(many);
});

it("refuses a list that is too short, or names a provider people use", () => {
  expect(() => parseDomainList("mailinator.com")).toThrow("has only 1");
  expect(() => parseDomainList([...many, "gmail.com"].join("\n"))).toThrow("names gmail.com");
});

it("replaces the list with the download", async () => {
  expect(await refreshSignupDomains()).toBe(5_000);
  expect(download.mock.calls[0][0]).toBe(DOMAIN_LIST_URL);
  expect(rpc).toHaveBeenCalledWith("replace_listed_signup_domains", { domains: many });
});

it("leaves the database alone when the download fails", async () => {
  download.mockResolvedValue(new Response("gone", { status: 404 }));
  await expect(refreshSignupDomains()).rejects.toThrow("answered 404");
  expect(rpc).not.toHaveBeenCalled();
});

it("says so when the database refuses", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "no such function" } });
  await expect(refreshSignupDomains()).rejects.toThrow("signup_domains: no such function");
});

it("asks the database's list about an address", async () => {
  rpc.mockResolvedValue({ data: { error: { http_code: 403 } }, error: null });
  expect(await isRefusedEmail("a@mailinator.com")).toBe(true);
  expect(rpc).toHaveBeenCalledWith("refuse_disposable_signup", { event: { user: { email: "a@mailinator.com" } } });
  rpc.mockResolvedValue({ data: {}, error: null });
  expect(await isRefusedEmail("a@gmail.com")).toBe(false);
});

it("does not take silence for a yes", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "no database" } });
  await expect(isRefusedEmail("a@gmail.com")).rejects.toThrow("signup_domains: no database");
});
