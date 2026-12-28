import { expect, it } from "vitest";
import { planMonth } from "../src/plans";
import { DREAMED_A_MONTH, dreamedAMonth, TEAM_MIN_PEOPLE } from "../src/pricing";

const month = (since: string, now: string) => {
  const { from, until } = planMonth(new Date(since), new Date(now));
  return [from.toISOString(), until.toISOString()].map((d) => d.replace(":00.000Z", ""));
};

it("counts a plan's months from the day and hour it began", () => {
  expect(month("2027-01-15T09:00Z", "2027-01-15T09:00Z")).toEqual(["2027-01-15T09:00", "2027-02-15T09:00"]);
  expect(month("2027-01-15T09:00Z", "2027-03-15T08:59Z")).toEqual(["2027-02-15T09:00", "2027-03-15T09:00"]);
  expect(month("2026-12-28T09:00Z", "2028-01-02T00:00Z")).toEqual(["2027-12-28T09:00", "2028-01-28T09:00"]);
});

it("ends a shorter month on its last day, and goes back to the plan's day after it", () => {
  expect(month("2027-01-31T09:00Z", "2027-02-10T00:00Z")).toEqual(["2027-01-31T09:00", "2027-02-28T09:00"]);
  expect(month("2027-01-31T09:00Z", "2027-02-28T09:00Z")).toEqual(["2027-02-28T09:00", "2027-03-31T09:00"]);
  expect(month("2028-01-31T09:00Z", "2028-03-30T00:00Z")).toEqual(["2028-02-29T09:00", "2028-03-31T09:00"]);
});

it("gives each plan the documents the pricing page shows", () => {
  expect(dreamedAMonth({ plan: "free", people: 3 })).toBe(0);
  expect(dreamedAMonth({ plan: "pro", people: 3 })).toBe(DREAMED_A_MONTH.pro);
  expect(dreamedAMonth({ plan: "team", people: 1 })).toBe(TEAM_MIN_PEOPLE * DREAMED_A_MONTH.team);
  expect(dreamedAMonth({ plan: "team", people: 4 })).toBe(4 * DREAMED_A_MONTH.team);
});
