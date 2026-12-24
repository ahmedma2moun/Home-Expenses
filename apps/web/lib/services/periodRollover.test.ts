import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/db/prisma";
import { rollOverLeftovers } from "./periodRollover";

function balances(rows: [budget: string | null, spent: string][], ended: number) {
  const periods = rows.map(([budget, spent]) => ({
    budgetAmount: budget === null ? null : new Prisma.Decimal(budget),
    spentAmount: new Prisma.Decimal(spent),
  }));
  return rollOverLeftovers(periods, ended).map((period) => [
    period.rolledOverIn.toFixed(2),
    period.rolledOverOut.toFixed(2),
    period.remaining?.toFixed(2) ?? null,
  ]);
}

describe("rollOverLeftovers", () => {
  it("keeps leftovers in place while no period is over", () => {
    expect(
      balances(
        [
          ["100.00", "60.00"],
          ["100.00", "0.00"],
        ],
        0,
      ),
    ).toEqual([
      ["0.00", "0.00", "40.00"],
      ["0.00", "0.00", "100.00"],
    ]);
  });

  it("cascades through every ended period into the open one", () => {
    expect(
      balances(
        [
          ["100.00", "60.10"],
          ["100.00", "20.20"],
          ["100.00", "10.00"],
        ],
        2,
      ),
    ).toEqual([
      ["0.00", "39.90", "0.00"],
      ["39.90", "119.70", "0.00"],
      ["119.70", "0.00", "209.70"],
    ]);
  });

  it("leaves the last period's leftover in the month once it is over", () => {
    expect(
      balances(
        [
          ["100.00", "50.00"],
          ["100.00", "50.00"],
        ],
        2,
      ),
    ).toEqual([
      ["0.00", "50.00", "0.00"],
      ["50.00", "0.00", "100.00"],
    ]);
  });

  it("does not pass an overspend on", () => {
    expect(
      balances(
        [
          ["100.00", "130.00"],
          ["100.00", "0.00"],
        ],
        1,
      ),
    ).toEqual([
      ["0.00", "0.00", "-30.00"],
      ["0.00", "0.00", "100.00"],
    ]);
  });

  it("holds the leftover when the next period has no budget to add it to", () => {
    expect(
      balances(
        [
          ["100.00", "60.00"],
          [null, "5.00"],
          ["100.00", "0.00"],
        ],
        2,
      ),
    ).toEqual([
      ["0.00", "0.00", "40.00"],
      ["0.00", "0.00", null],
      ["0.00", "0.00", "100.00"],
    ]);
  });
});
