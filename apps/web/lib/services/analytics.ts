import { prisma, Prisma } from "@/lib/db/prisma";
import { formatMonthLabel, monthRange, toPeriodMonth } from "@/lib/services/period";
import { CATEGORIES } from "@/lib/services/categoryTaxonomy";
import { getUserCurrency } from "@/lib/services/users";
import { getBudgetSummary, type BudgetSummary } from "@/lib/services/budgets";

const CATEGORY_LOOKUP = new Map<string, (typeof CATEGORIES)[number]>(
  CATEGORIES.map((category) => [category.id, category]),
);

function categoryMeta(categoryId: string): { name: string; emoji: string } {
  const meta = CATEGORY_LOOKUP.get(categoryId);
  return { name: meta?.name ?? categoryId, emoji: meta?.emoji ?? "💼" };
}

export interface MonthCategoryTotal {
  categoryId: string;
  name: string;
  emoji: string;
  totalAmount: string;
  itemCount: number;
  orderCount: number;
}

export interface WeekTotal {
  week: number;
  totalAmount: string;
  itemCount: number;
  orderCount: number;
}

export interface ProteinTotal {
  totalAmount: string;
  itemCount: number;
  orderCount: number;
}

export interface MonthSummary {
  month: string;
  /** The account's one configured currency (`User.currency`) — see `lib/services/users.ts`. Every
   *  amount in this response is in this currency; there is no per-order breakdown here to mix. */
  currency: string;
  /** Includes items flagged `OrderItem.isProtein` normally, same as any other item — see `protein`
   *  below for that same spend broken out on its own (not a subtraction from this total). */
  totalAmount: string;
  orderCount: number;
  itemCount: number;
  /** Includes protein items normally — see `totalAmount`. */
  categories: MonthCategoryTotal[];
  /** One entry per configured period (default five), zero-filled for any week with no (non-protein) spending —
   *  total-only, no per-category split (see `WeeklySummary`). **Excludes** protein items — they
   *  count toward `totalAmount`/`categories` but are never split across weeks. */
  weeks: WeekTotal[];
  /** The month's protein spend, broken out for its own visibility — items flagged
   *  `OrderItem.isProtein`, always at month granularity regardless of their category or the order's
   *  week. Already included in `totalAmount`/`categories` above; only absent from `weeks`.
   *  Zero-filled when no protein items exist this month (`ProteinMonthlySummary`). */
  protein: ProteinTotal;
  /** Weekly + protein budget targets, actual spend, and remaining — see `budgets.ts`. Weekly
   *  spend/budgets exclude protein (it has its own line, `budget.protein`); the consolidated
   *  `budget.month` sums both, since they're non-overlapping — computed on every read, never
   *  stored. */
  budget: BudgetSummary;
}

/** Reads the materialized MonthlySummary/WeeklySummary/ProteinMonthlySummary rows for one month —
 *  never scans OrderItem (§12). `today` is the user's calendar date, for period rollover. */
export async function getMonthSummary(
  userId: string,
  periodMonth: Date,
  today: Date = new Date(),
): Promise<MonthSummary> {
  // Read once, reused for both `protein` below and `getBudgetSummary`'s own protein figure — this
  // is the hottest read in the app, so the two don't each pay for the same PK lookup. Kept in the
  // same `Promise.all` as everything else (chained via `.then`, not `await`ed separately) so
  // `getBudgetSummary`'s own queries still run concurrently with the rest instead of only starting
  // once every other read has finished.
  const proteinRowPromise = prisma.proteinMonthlySummary.findUnique({
    where: { userId_periodMonth: { userId, periodMonth } },
  });

  const [rows, weekRows, proteinRow, orderCount, currency, budget] = await Promise.all([
    prisma.monthlySummary.findMany({
      where: { userId, periodMonth },
      orderBy: { totalAmount: "desc" },
    }),
    prisma.weeklySummary.findMany({ where: { userId, periodMonth } }),
    proteinRowPromise,
    prisma.order.count({ where: { userId, periodMonth } }),
    getUserCurrency(userId),
    proteinRowPromise.then((row) =>
      getBudgetSummary(userId, periodMonth, {
        proteinSpentAmount: row?.totalAmount ?? new Prisma.Decimal(0),
        today,
      }),
    ),
  ]);

  const categories = rows.map((row) => ({
    categoryId: row.categoryId,
    ...categoryMeta(row.categoryId),
    totalAmount: row.totalAmount.toFixed(2),
    itemCount: row.itemCount,
    orderCount: row.orderCount,
  }));

  const totalAmount = rows.reduce((sum, row) => sum.add(row.totalAmount), new Prisma.Decimal(0));
  const itemCount = categories.reduce((sum, category) => sum + category.itemCount, 0);

  const weeksByNumber = new Map(weekRows.map((row) => [row.periodWeek, row]));
  const weeks: WeekTotal[] = Array.from({ length: budget.periodCount }, (_, index) => {
    const week = index + 1;
    const row = weeksByNumber.get(week);
    return {
      week,
      totalAmount: (row?.totalAmount ?? new Prisma.Decimal(0)).toFixed(2),
      itemCount: row?.itemCount ?? 0,
      orderCount: row?.orderCount ?? 0,
    };
  });

  return {
    month: formatMonthLabel(periodMonth),
    currency,
    totalAmount: totalAmount.toFixed(2),
    orderCount,
    itemCount,
    categories,
    weeks,
    protein: {
      totalAmount: (proteinRow?.totalAmount ?? new Prisma.Decimal(0)).toFixed(2),
      itemCount: proteinRow?.itemCount ?? 0,
      orderCount: proteinRow?.orderCount ?? 0,
    },
    budget,
  };
}

export interface TrendPoint {
  month: string;
  totalAmount: string;
}

export interface TrendCategorySeries {
  categoryId: string;
  name: string;
  emoji: string;
  /** Sum across the whole window — lets a client rank/color categories consistently. */
  totalAmount: string;
  series: TrendPoint[];
}

export interface Trends {
  months: string[];
  /** The account's one configured currency — see `MonthSummary.currency`. */
  currency: string;
  totals: TrendPoint[];
  categories: TrendCategorySeries[];
}

/**
 * Reads materialized `MonthlySummary` rows across a rolling window ending at the current month
 * (BR-5's "last 6/12 months" trend view). Every month in the window is present in the response
 * even if it has no spending, so a client can plot a continuous x-axis without filling gaps itself.
 * `now` is injectable so the window boundary is deterministic under test.
 */
export async function getTrends(
  userId: string,
  months: number,
  now: Date = new Date(),
): Promise<Trends> {
  const end = toPeriodMonth(now);
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - (months - 1), 1));
  const monthLabels = monthRange(start, end);

  const [rows, currency] = await Promise.all([
    prisma.monthlySummary.findMany({
      where: { userId, periodMonth: { gte: start, lte: end } },
      select: { periodMonth: true, categoryId: true, totalAmount: true },
    }),
    getUserCurrency(userId),
  ]);

  const totalsByMonth = new Map<string, Prisma.Decimal>(
    monthLabels.map((label) => [label, new Prisma.Decimal(0)]),
  );
  const byCategory = new Map<string, Map<string, Prisma.Decimal>>();

  for (const row of rows) {
    const label = formatMonthLabel(row.periodMonth);
    totalsByMonth.set(
      label,
      (totalsByMonth.get(label) ?? new Prisma.Decimal(0)).add(row.totalAmount),
    );

    const monthMap =
      byCategory.get(row.categoryId) ?? new Map(monthLabels.map((m) => [m, new Prisma.Decimal(0)]));
    monthMap.set(label, (monthMap.get(label) ?? new Prisma.Decimal(0)).add(row.totalAmount));
    byCategory.set(row.categoryId, monthMap);
  }

  return {
    months: monthLabels,
    currency,
    totals: monthLabels.map((month) => ({
      month,
      totalAmount: (totalsByMonth.get(month) ?? new Prisma.Decimal(0)).toFixed(2),
    })),
    categories: buildCategorySeries(byCategory, monthLabels),
  };
}

/**
 * Sorted by each category's total across the window, descending — a tiebreak on `categoryId`
 * keeps that order deterministic even when Postgres returns rows in an arbitrary sequence (`§1`:
 * comparing on `Prisma.Decimal`, never a parsed float).
 */
function buildCategorySeries(
  byCategory: Map<string, Map<string, Prisma.Decimal>>,
  monthLabels: string[],
): TrendCategorySeries[] {
  return Array.from(byCategory.entries())
    .map(([categoryId, monthMap]) => {
      const series = monthLabels.map((month) => ({
        month,
        totalAmount: (monthMap.get(month) ?? new Prisma.Decimal(0)).toFixed(2),
      }));
      const totalDecimal = monthLabels.reduce(
        (sum, month) => sum.add(monthMap.get(month) ?? new Prisma.Decimal(0)),
        new Prisma.Decimal(0),
      );
      return { categoryId, ...categoryMeta(categoryId), totalDecimal, series };
    })
    .sort(
      (a, b) =>
        b.totalDecimal.comparedTo(a.totalDecimal) || a.categoryId.localeCompare(b.categoryId),
    )
    .map(({ totalDecimal, ...rest }) => ({ ...rest, totalAmount: totalDecimal.toFixed(2) }));
}
