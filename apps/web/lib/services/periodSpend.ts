import { prisma, Prisma } from "@/lib/db/prisma";

interface WeekActualRow {
  periodWeek: number;
  // Not guaranteed to already be a `Prisma.Decimal` instance off the wire — normalized through
  // `new Prisma.Decimal(...)` below rather than trusted as one (CLAUDE.md rule 1: a driver/adapter
  // change that started returning a plain `number` here must not quietly ship float-rounded money).
  total: Prisma.Decimal | string | number;
}

/**
 * Live query over `Order`/`OrderItem`, not a materialized summary — mirrors how `getMonthSummary`
 * already counts orders live (PROJECT_SPEC.md §12 only forbids scanning `OrderItem` at request
 * time). **Excludes protein spend**, same rule as `WeeklySummary` (`monthlySummary.ts`'s
 * `recomputeWeeklySummary`): protein has its own separate budget (`ProteinBudgetDto`), so a
 * protein purchase counts toward that and *not* toward the week it happened to fall in.
 *
 * The exclusion is applied per order — `SUM(COALESCE(actualPaid, total)) - (that order's protein
 * item total)` — then summed by week, rather than filtering `OrderItem` rows directly: `actualPaid`
 * is an order-level fact (tip, rounding, a register discount), so there's no principled per-item
 * price to sum in the first place. An order that's *entirely* protein still leaves a small residual
 * here equal to its tax/discount/tip — the same limitation `ProteinBudgetDto.spentAmount`'s own doc
 * comment already calls out for the reverse direction.
 *
 * Not filtered to the configured period count: the column carries no DB check constraint, so an out-of-range
 * row (there shouldn't be one — `periodWeekSchema` guards every write path) still counts toward the
 * month total rather than silently vanishing from it.
 */
export async function getWeeklyActualSpend(
  userId: string,
  periodMonth: Date,
): Promise<Map<number, Prisma.Decimal>> {
  const rows = await prisma.$queryRaw<WeekActualRow[]>`
    SELECT o."periodWeek" AS "periodWeek",
           SUM(COALESCE(o."actualPaid", o."total") - COALESCE(protein."proteinTotal", 0)) AS "total"
    FROM "Order" o
    LEFT JOIN (
      SELECT oi."orderId" AS "orderId", SUM(oi."lineTotal") AS "proteinTotal"
      FROM "OrderItem" oi
      WHERE oi."isProtein" = true
      GROUP BY oi."orderId"
    ) protein ON protein."orderId" = o.id
    WHERE o."userId" = ${userId} AND o."periodMonth" = ${periodMonth}
    GROUP BY o."periodWeek"
  `;
  return new Map(rows.map((row) => [row.periodWeek, new Prisma.Decimal(row.total)]));
}
