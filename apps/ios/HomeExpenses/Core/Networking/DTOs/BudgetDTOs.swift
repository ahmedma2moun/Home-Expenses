import Foundation

/// Mirrors the `budget` object embedded in `GET /api/v1/analytics/month/:month` and returned
/// verbatim by `GET`/`PUT /api/v1/budgets/:month` (lib/services/budgets.ts).

struct WeekBudgetDTO: Decodable, Identifiable, Sendable {
    var id: Int { week }
    let week: Int
    /// `nil` when no budget is set for this week — nothing to compare `spentAmount` against.
    let budgetAmount: MoneyString?
    /// Actual cash out for the week: `Σ(order.actualPaid ?? order.total)`, **excluding protein
    /// spend** — protein has its own separate target (`ProteinBudgetDTO`), so a protein purchase
    /// counts there, not here, regardless of which week it fell in. Not the item-based
    /// `WeekTotalDTO.totalAmount` shown in the by-week breakdown either, which excludes
    /// tax/discount/tips on top of protein.
    let spentAmount: MoneyString
    /// Leftover received from the previous period once it ended, and leftover handed to the next one.
    /// Absent from older servers, which never rolled anything over.
    var rolledOverIn: MoneyString?
    var rolledOverOut: MoneyString?
    /// `nil` when `budgetAmount` is `nil`; otherwise
    /// `budgetAmount + rolledOverIn - spentAmount - rolledOverOut` (can be negative).
    let remaining: MoneyString?
}

struct ProteinBudgetDTO: Decodable, Sendable {
    let budgetAmount: MoneyString?
    /// Reuses the item-based protein total (`ProteinTotalDTO.totalAmount`) — protein items don't
    /// carry their own `actualPaid`, so there's no order-level override to apply here.
    let spentAmount: MoneyString
    let remaining: MoneyString?
}

struct MonthBudgetDTO: Decodable, Sendable {
    /// Σ(week budgetAmount) + `protein.budgetAmount`. Safe to add protein in on top of the weeks
    /// because `WeekBudgetDTO.spentAmount` excludes protein cash — a protein purchase is never
    /// counted twice between a week's target and protein's own. `nil` unless every configured period has
    /// a budget set — a partial target compared against the whole month's spend would be
    /// misleading; protein has no such gate, an unset protein budget just contributes 0. Derived
    /// server-side on every read, never stored.
    let budgetAmount: MoneyString?
    /// Σ(weeks[].spentAmount) + `protein.spentAmount` — actual cash out for the whole month. Adding
    /// the two doesn't double-count protein, since `weeks[].spentAmount` already excludes it.
    let spentAmount: MoneyString
    let remaining: MoneyString?
}

struct BudgetSummaryDTO: Decodable, Sendable {
    /// Configured periods; legacy JSON keys preserve compatibility.
    var periodCount: Int?
    /// False until the user creates periods for the month. Absent from older servers, which
    /// always treated a month as having periods.
    var periodsCreated: Bool?
    /// True once periods exist and every one has a budget — expenses can't be added before that.
    var readyForExpenses: Bool?
    let weeks: [WeekBudgetDTO]
    let protein: ProteinBudgetDTO
    let month: MonthBudgetDTO

    var canAddExpenses: Bool { readyForExpenses ?? periodsCreated ?? true }

    /// The periods worth showing. A month whose periods were never created has none of its own — the
    /// server's default five are only a legacy shape — except those that already hold a budget or
    /// spending from before periods were configurable.
    var visibleWeeks: [WeekBudgetDTO] {
        guard periodsCreated == false else { return weeks }
        let lastUsed = weeks.last { $0.budgetAmount != nil || $0.spentAmount.value != 0 }?.week ?? 0
        return weeks.filter { $0.week <= lastUsed }
    }
}

/// Body of `PUT /api/v1/budgets/:month`. A partial update: an omitted `weeks`/`protein` leaves that
/// budget untouched server-side. The Budgets screen always sends both, since it loads the full
/// current state first — see `BudgetsViewModel`.
struct BudgetUpdateRequest: Encodable, Sendable {
    var periodCount: Int? = nil
    var weeks: [WeekBudgetInput]?
    /// `nil` omits the key (leave untouched); `.cleared` sends `null` (unset the protein budget);
    /// `.value` sets it. See `ClearableMoney`.
    var protein: ClearableMoney?
}

/// One week's target. `amount` is always sent, never omitted — `BudgetUpdateRequestSchema` requires
/// the key present for every entry in `weeks`, unlike `protein` at the request's top level; only
/// its *value* is clearable (`.cleared` sends `null`, deleting that week's budget).
struct WeekBudgetInput: Encodable, Sendable {
    let week: Int
    let amount: ClearableMoney
}
