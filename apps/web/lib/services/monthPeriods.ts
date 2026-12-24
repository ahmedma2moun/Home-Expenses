import { prisma, Prisma } from "@/lib/db/prisma";
import { AppError } from "@/lib/api/envelope";
import { recomputeMonthlySummary, invalidateMonthComparisons } from "@/lib/services/monthlySummary";

interface MonthScope {
  userId: string;
  periodMonth: Date;
}

/** Reported for months without a settings row only so orders saved before periods were configurable
 *  stay readable, and so older apps (which render `1...periodCount`) don't crash on a zero. It is
 *  never written: `upsertBudgets` requires an explicit count to create a month's periods. */
const LEGACY_PERIOD_COUNT = 5;

export interface MonthPeriodState {
  periodCount: number;
  /** True once the user has created periods for the month (a settings row exists). */
  created: boolean;
}

export async function getMonthPeriodState(scope: MonthScope): Promise<MonthPeriodState> {
  const settings = await prisma.monthPeriodSettings.findUnique({
    where: { userId_periodMonth: scope },
  });
  return { periodCount: settings?.periodCount ?? LEGACY_PERIOD_COUNT, created: Boolean(settings) };
}

export async function getPeriodCount(scope: MonthScope): Promise<number> {
  return (await getMonthPeriodState(scope)).periodCount;
}

// Serialize all period-affecting writes for a user before reading order state. A user lock
// also covers moves between months without lock-order inversions or stale source months.
export async function lockPeriodWrites(tx: Prisma.TransactionClient, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"periods:" + userId}, 0))`;
}

export async function lockMonthPeriodState(
  tx: Prisma.TransactionClient,
  scope: MonthScope,
): Promise<MonthPeriodState> {
  await lockPeriodWrites(tx, scope.userId);
  const settings = await tx.monthPeriodSettings.findUnique({
    where: { userId_periodMonth: scope },
  });
  return { periodCount: settings?.periodCount ?? LEGACY_PERIOD_COUNT, created: Boolean(settings) };
}

export async function lockMonthPeriods(tx: Prisma.TransactionClient, scope: MonthScope) {
  return (await lockMonthPeriodState(tx, scope)).periodCount;
}

/**
 * Same as `lockMonthPeriods`, but refuses a month that can't take expenses yet: the user must have
 * created its periods and given every one of them a budget.
 */
export async function lockReadyMonthPeriods(tx: Prisma.TransactionClient, scope: MonthScope) {
  const state = await lockMonthPeriodState(tx, scope);
  if (!state.created) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Create periods for this month before adding expenses to it.",
      400,
    );
  }
  const budgetedPeriods = await tx.weeklyBudget.count({
    where: { ...scope, periodWeek: { gte: 1, lte: state.periodCount } },
  });
  if (budgetedPeriods < state.periodCount) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Set a budget for every period in this month before adding expenses to it.",
      400,
    );
  }
  return state.periodCount;
}

export function assertPeriodInMonth(period: number, periodCount: number) {
  if (period > periodCount) {
    throw new AppError("VALIDATION_ERROR", `Choose a period between 1 and ${periodCount}.`, 400);
  }
}

export async function resizeMonthPeriods(
  tx: Prisma.TransactionClient,
  scope: MonthScope,
  periodCount: number,
) {
  await tx.monthPeriodSettings.upsert({
    where: { userId_periodMonth: scope },
    create: { ...scope, periodCount },
    update: { periodCount },
  });
  await tx.order.updateMany({
    where: { ...scope, periodWeek: { gt: periodCount } },
    data: { periodWeek: periodCount },
  });
  await tx.weeklyBudget.deleteMany({
    where: { ...scope, periodWeek: { gt: periodCount } },
  });
  await recomputeMonthlySummary(tx, scope.userId, scope.periodMonth);
  await invalidateMonthComparisons(tx, scope.userId, [scope.periodMonth]);
}
