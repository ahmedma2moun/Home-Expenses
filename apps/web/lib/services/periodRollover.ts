import { Prisma } from "@/lib/db/prisma";

const ZERO = new Prisma.Decimal(0);

export interface PeriodBalanceInput {
  budgetAmount: Prisma.Decimal | null;
  spentAmount: Prisma.Decimal;
}

export interface PeriodBalance extends PeriodBalanceInput {
  /** Leftover received from the previous period. */
  rolledOverIn: Prisma.Decimal;
  /** Leftover handed to the next period. */
  rolledOverOut: Prisma.Decimal;
  /** `budget + in − spent − out`; `null` when the period has no budget. */
  remaining: Prisma.Decimal | null;
}

/**
 * Moves each ended period's leftover into the next period of the same month, in order, so it keeps
 * cascading until it reaches a period that is still open. The last period has no next one, so its
 * leftover stays put — nothing crosses into another month. Only a surplus moves: an overspent period
 * keeps its negative `remaining`. A next period without a budget can't receive money, so the leftover
 * stays where it is.
 *
 * Leftover is moved, not copied, so the periods' `remaining` figures still sum to the month's.
 * Derived on every read rather than stored: a purchase logged late into an ended period corrects
 * the rollover by itself.
 */
export function rollOverLeftovers(
  periods: PeriodBalanceInput[],
  endedPeriods: number,
): PeriodBalance[] {
  let rolledOverIn = ZERO;
  return periods.map((period, index) => {
    const received = rolledOverIn;
    rolledOverIn = ZERO;
    if (period.budgetAmount === null) {
      return { ...period, rolledOverIn: received, rolledOverOut: ZERO, remaining: null };
    }

    const leftover = period.budgetAmount.add(received).sub(period.spentAmount);
    const next = periods[index + 1];
    const canRoll = index < endedPeriods && next !== undefined && next.budgetAmount !== null;
    if (canRoll && leftover.gt(ZERO)) {
      rolledOverIn = leftover;
    }
    return {
      ...period,
      rolledOverIn: received,
      rolledOverOut: rolledOverIn,
      remaining: leftover.sub(rolledOverIn),
    };
  });
}
