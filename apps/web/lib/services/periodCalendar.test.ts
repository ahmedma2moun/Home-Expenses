import { describe, expect, it } from "vitest";
import { countEndedPeriods, periodOfDay } from "./periodCalendar";

const december = new Date("2026-12-01T00:00:00Z");
const day = (label: string) => new Date(`${label}T00:00:00Z`);

describe("periodOfDay", () => {
  // Same cases as PeriodCalendarTests.swift — the two implementations must agree.
  it("splits evenly and gives the extra days to the last period", () => {
    expect([1, 10, 11, 12, 20, 21, 30, 31].map((d) => periodOfDay(d, 31, 3))).toEqual([
      1, 1, 2, 2, 2, 3, 3, 3,
    ]);
    expect([21, 28, 29, 31].map((d) => periodOfDay(d, 31, 4))).toEqual([3, 4, 4, 4]);
    expect(periodOfDay(15, 30, 1)).toBe(1);
    expect(periodOfDay(5, 28, 31)).toBe(5);
  });
});

describe("countEndedPeriods", () => {
  it.each([
    ["2026-11-30", 0],
    ["2026-12-01", 0],
    ["2026-12-10", 0],
    ["2026-12-11", 1],
    ["2026-12-21", 2],
    ["2026-12-31", 2],
    ["2027-01-01", 3],
  ])("on %s, %i of December's three periods are over", (today, ended) => {
    expect(countEndedPeriods(december, 3, day(today))).toBe(ended);
  });
});
