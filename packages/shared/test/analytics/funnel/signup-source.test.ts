import { describe, expect, it } from "vitest";
import { SIGNUP_SOURCE_COOKIE, serializeSource, shouldReplace, sourceOfSignup, type SignupSource } from "../../../src/analytics/funnel/signup-source";

// First touch wins, with two exceptions: a tagged link beats an untagged
// visit, and a partner's link beats any other tag, since it carries a perk.
// (The rest of the sign-up source is tested with its store, in the server.)

function source(utm_source = ""): SignupSource {
  return {
    referrer: "",
    landing_path: "/",
    utm_source,
    utm_medium: "",
    utm_campaign: "",
    utm_term: "",
    utm_content: "",
    first_seen_at: "2026-12-16T00:00:00.000Z",
  };
}

describe("shouldReplace", () => {
  it("writes the first visit, and keeps it over a later untagged one", () => {
    expect(shouldReplace(null, source())).toBe(true);
    expect(shouldReplace(source(), source())).toBe(false);
  });

  it("lets a tagged link replace an untagged visit, but not another tag", () => {
    expect(shouldReplace(source(), source("newsletter"))).toBe(true);
    expect(shouldReplace(source("reddit"), source("newsletter"))).toBe(false);
  });

  it("lets a partner's link replace another campaign", () => {
    expect(shouldReplace(source("reddit"), source("hirey"))).toBe(true);
  });

  it("does not let a campaign, or the partner's link again, replace a partner's", () => {
    expect(shouldReplace(source("hirey"), source("newsletter"))).toBe(false);
    expect(shouldReplace(source("hirey"), source("Hirey"))).toBe(false);
  });
});

describe("sourceOfSignup", () => {
  const kept = serializeSource(source("hirey"));
  const cookie = serializeSource(source("reddit"));

  it("reads what the account kept, whatever this browser's cookie says", () => {
    const user = { user_metadata: { [SIGNUP_SOURCE_COOKIE]: kept } };
    expect(sourceOfSignup(user, undefined)).toBe(kept);
    expect(sourceOfSignup(user, cookie)).toBe(kept);
  });

  it("reads a tag in this browser when the account kept none: the link was opened here, and the sign-up was in the Mac app", () => {
    const user = { user_metadata: { [SIGNUP_SOURCE_COOKIE]: serializeSource(source()) } };
    expect(sourceOfSignup(user, serializeSource(source("hirey_x")))).toBe(serializeSource(source("hirey_x")));
    expect(sourceOfSignup(user, undefined)).toBe(serializeSource(source()));
  });

  it("reads the cookie when the account kept nothing, or nothing readable", () => {
    expect(sourceOfSignup({}, cookie)).toBe(cookie);
    expect(sourceOfSignup({ user_metadata: {} }, cookie)).toBe(cookie);
    expect(sourceOfSignup({ user_metadata: { [SIGNUP_SOURCE_COOKIE]: "not json" } }, cookie)).toBe(cookie);
    expect(sourceOfSignup({}, undefined)).toBeUndefined();
  });
});
