import { prisma, Prisma } from "@/lib/db/prisma";
import { AppError } from "@/lib/api/envelope";
import type { BudgetUpdateRequest } from "@/lib/api/schemas/budgets";
import { countEndedPeriods } from "@/lib/services/periodCalendar";
import { rollOverLeftovers } from "@/lib/services/periodRollover";
import { getWeeklyActualSpend } from "@/lib/services/periodSpend";
import {
  getMonthPeriodState,
  lockMonthPeriodState,
  assertPeriodInMonth,
  resizeMonthPeriods,
} from "@/lib/services/monthPeriods";

const ZERO = new Prisma.Decimal(0);
/** A 5-week upsert/delete plus a protein upsert/delete outruns Prisma's 5s interactive default. */
const WRITE_TRANSACTION_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

export interface WeekBudgetDto {
  week: number;
  budgetAmount: string | null;
  /** Actual cash out for the week — `Σ(order.actualPaid ?? order.total)`, **excluding protein
   *  spend** (see `getWeeklyActualSpend`). Protein has its own separate budget/spend (`protein`
   *  below); a protein purchase counts there, not here, regardless of which week it fell in. */
  spentAmount: string;
  /** Leftover received from the previous period once it ended — see `rollOverLeftovers`. Kept apart
   *  from `budgetAmount`, which stays the user's own target so editing it never bakes a rollover in. */
  rolledOverIn: string;
  /** Leftover this period handed to the next one when it ended. */
  rolledOverOut: string;
  /** `budgetAmount + rolledOverIn − spentAmount − rolledOverOut`. `null` when no budget is set for
   *  this week — there's nothing to be "remaining" against. */
  remaining: string | null;
}

export interface ProteinBudgetDto {
  budgetAmount: string | null;
  spentAmount: string;
  remaining: string | null;
}

export interface MonthBudgetDto {
  /** Σ(week budgetAmount) + protein budgetAmount, but the week sum only counts **once every week
   *  in the configured count has one set** — see the note on `consolidateMonthBudget`. `null` when that condition
   *  isn't met, including when nothing at all is budgeted. */
  budgetAmount: string | null;
  /** Σ(weeks[].spentAmount) + protein.spentAmount — actual cash out for the whole month. Adding
   *  the two is safe because they're now non-overlapping: `weeks[].spentAmount` excludes protein
   *  cash (see its own doc comment), so a protein purchase is counted here exactly once, via
   *  `protein.spentAmount`. Not the item-based `MonthSummary.totalAmount` shown elsewhere on the
   *  page, which excludes tax/discount and can't reflect `actualPaid` (an order-level fact, not
   *  distributable to individual items). */
  spentAmount: string;
  remaining: string | null;
}

export interface BudgetSummary {
  periodCount: number;
  /** False until the user creates periods for the month. Until then `periodCount`/`weeks` are only a
   *  legacy display shape, not periods the user chose. */
  periodsCreated: boolean;
  /** True once periods exist **and** every one has a budget — the condition for adding expenses to
   *  the month (`lockReadyMonthPeriods`). */
  readyForExpenses: boolean;
  weeks: WeekBudgetDto[];
  protein: ProteinBudgetDto;
  month: MonthBudgetDto;
}

function remainingOf(
  budgetAmount: Prisma.Decimal | null,
  spentAmount: Prisma.Decimal,
): string | null {
  return budgetAmount === null ? null : budgetAmount.sub(spentAmount).toFixed(2);
}

export interface BudgetSummaryOptions {
  /** `ProteinMonthlySummary.totalAmount`, when the caller already has it (`getMonthSummary` reads
   *  that row for its own `protein` field) — skips a second lookup of the same row. */
  proteinSpentAmount?: Prisma.Decimal;
  /** The user's calendar date, which decides which periods are over. Defaults to the UTC date. */
  today?: Date;
}

/** Only configured periods contribute targets; all spending still counts toward the month. */
function buildWeeks(
  budgetByWeek: Map<number, Prisma.Decimal>,
  weeklyActualSpend: Map<number, Prisma.Decimal>,
  periodCount: number,
  endedPeriods: number,
): WeekBudgetDto[] {
  const periods = Array.from({ length: periodCount }, (_, index) => ({
    budgetAmount: budgetByWeek.get(index + 1) ?? null,
    spentAmount: weeklyActualSpend.get(index + 1) ?? ZERO,
  }));
  return rollOverLeftovers(periods, endedPeriods).map((period, index) => ({
    week: index + 1,
    budgetAmount: period.budgetAmount?.toFixed(2) ?? null,
    spentAmount: period.spentAmount.toFixed(2),
    rolledOverIn: period.rolledOverIn.toFixed(2),
    rolledOverOut: period.rolledOverOut.toFixed(2),
    remaining: period.remaining?.toFixed(2) ?? null,
  }));
}

/**
 * Reads the user's budget targets for one month plus what's actually been spent against them —
 * embedded into `GET /analytics/month/:month` (see `analytics.ts`) alongside the existing
 * category/week/protein breakdown. Protein's `spentAmount` reuses `ProteinMonthlySummary` (the
 * same item-based figure shown in `MonthSummary.protein`) — protein items don't carry their own
 * `actualPaid`, so there's no principled way to apply an order-level override to just the protein
 * slice of an order.
 */
export async function getBudgetSummary(
  userId: string,
  periodMonth: Date,
  { proteinSpentAmount, today = new Date() }: BudgetSummaryOptions = {},
): Promise<BudgetSummary> {
  const { periodCount, created: periodsCreated } = await getMonthPeriodState({
    userId,
    periodMonth,
  });
  const [weekBudgetRows, proteinBudgetRow, proteinSpentRow, weeklyActualSpend] = await Promise.all([
    prisma.weeklyBudget.findMany({ where: { userId, periodMonth } }),
    prisma.proteinBudget.findUnique({ where: { userId_periodMonth: { userId, periodMonth } } }),
    proteinSpentAmount !== undefined
      ? Promise.resolve(null)
      : prisma.proteinMonthlySummary.findUnique({
          where: { userId_periodMonth: { userId, periodMonth } },
        }),
    getWeeklyActualSpend(userId, periodMonth),
  ]);

  const budgetByWeek = new Map(
    weekBudgetRows
      .filter((row) => row.periodWeek >= 1 && row.periodWeek <= periodCount)
      .map((row) => [row.periodWeek, row.amount]),
  );
  const endedPeriods = periodsCreated ? countEndedPeriods(periodMonth, periodCount, today) : 0;
  const weeks = buildWeeks(budgetByWeek, weeklyActualSpend, periodCount, endedPeriods);

  const proteinBudgetAmount = proteinBudgetRow?.amount ?? null;
  const proteinSpent = proteinSpentAmount ?? proteinSpentRow?.totalAmount ?? ZERO;
  const protein: ProteinBudgetDto = {
    budgetAmount: proteinBudgetAmount?.toFixed(2) ?? null,
    spentAmount: proteinSpent.toFixed(2),
    remaining: remainingOf(proteinBudgetAmount, proteinSpent),
  };

  const monthBudgetAmount = consolidateMonthBudget(weeks, budgetByWeek, proteinBudgetAmount);
  const monthSpentAmount = Array.from(weeklyActualSpend.values())
    .reduce((sum, amount) => sum.add(amount), ZERO)
    .add(proteinSpent);
  const month: MonthBudgetDto = {
    budgetAmount: monthBudgetAmount?.toFixed(2) ?? null,
    spentAmount: monthSpentAmount.toFixed(2),
    remaining: remainingOf(monthBudgetAmount, monthSpentAmount),
  };

  const readyForExpenses = periodsCreated && weeks.every((week) => week.budgetAmount !== null);
  return { periodCount, periodsCreated, readyForExpenses, weeks, protein, month };
}

/**
 * Σ(week budgets) + protein budget — safe to add the two because `getWeeklyActualSpend` excludes
 * protein cash from `weeks[].spentAmount`, so `month.spentAmount` never double-counts a protein
 * purchase either; budget and spend stay on the same footing. (An earlier version of this function
 * excluded the protein budget here specifically because weekly spend *did* include protein cash
 * back then — that's no longer true, so the exclusion would now just be wrong in the other
 * direction: real protein spend with a real protein budget, silently missing from the total.)
 *
 * Still `null` unless **every** configured period has a budget set: a partial target (say, only week 1)
 * compared against the whole month's spend would read as "over/under budget" against money three
 * other weeks never had a target for — not a number worth showing at all. Protein has no such gate
 * of its own: an unset protein budget just contributes `0` to the total, which is correct — money
 * spent on protein with no target for it still reduces `remaining` against the weeks' targets.
 */
function consolidateMonthBudget(
  weeks: WeekBudgetDto[],
  budgetByWeek: Map<number, Prisma.Decimal>,
  proteinBudgetAmount: Prisma.Decimal | null,
): Prisma.Decimal | null {
  if (!weeks.every((week) => week.budgetAmount !== null)) {
    return null;
  }
  const weekTotal = Array.from(budgetByWeek.values()).reduce(
    (sum, amount) => sum.add(amount),
    ZERO,
  );
  return weekTotal.add(proteinBudgetAmount ?? ZERO);
}

/**
 * Upserts the given weeks' budgets and/or sets/clears the protein budget for one month — a partial
 * update by design (`BudgetUpdateRequestSchema`): the Budgets screen can save one week or the
 * protein figure without restating the rest. A week's own `amount: null` deletes that week's
 * budget (back to unset), same convention as `protein: null`.
 */
export async function upsertBudgets(
  userId: string,
  periodMonth: Date,
  input: BudgetUpdateRequest,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const scope = { userId, periodMonth };
    const { periodCount: currentCount, created } = await lockMonthPeriodState(tx, scope);
    const periodCount = input.periodCount ?? currentCount;
    for (const week of input.weeks ?? []) assertPeriodInMonth(week.week, periodCount);
    // An explicit count is what creates a month's periods — never a default one.
    if (!created && input.weeks !== undefined && input.periodCount === undefined) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Choose how many periods this month has before setting their budgets.",
        400,
      );
    }
    if (input.periodCount !== undefined && (!created || periodCount !== currentCount)) {
      await resizeMonthPeriods(tx, scope, periodCount);
    }
    for (const week of input.weeks ?? []) {
      if (week.amount === null) {
        await tx.weeklyBudget.deleteMany({
          where: { userId, periodMonth, periodWeek: week.week },
        });
        continue;
      }
      await tx.weeklyBudget.upsert({
        where: { userId_periodMonth_periodWeek: { userId, periodMonth, periodWeek: week.week } },
        create: { userId, periodMonth, periodWeek: week.week, amount: week.amount },
        update: { amount: week.amount },
      });
    }

    if (input.protein === null) {
      await tx.proteinBudget.deleteMany({ where: { userId, periodMonth } });
    } else if (input.protein !== undefined) {
      await tx.proteinBudget.upsert({
        where: { userId_periodMonth: { userId, periodMonth } },
        create: { userId, periodMonth, amount: input.protein },
        update: { amount: input.protein },
      });
    }
  }, WRITE_TRANSACTION_OPTIONS);
}
