import Foundation

/// Editable state for one week's budget — `hasBudget` is separate from `amount` so the form can
/// tell "no budget set" from "budget of zero," and so turning it off sends an explicit clear
/// (`ClearableMoney.cleared`) rather than silently leaving the old value in place. Same pattern as
/// `OrderEditViewModel.hasActualPaid`.
struct EditableWeekBudget: Identifiable {
    let week: Int
    var hasBudget: Bool
    var amount: Decimal
    /// Read-only, from the server — the form never edits these, only displays them alongside the
    /// field being edited.
    let spentAmount: Decimal
    let remaining: Decimal?
    var rolledOverIn: Decimal = 0
    var rolledOverOut: Decimal = 0

    var id: Int { week }
}

/// Backs the Budgets screen: view and edit one month's weekly + protein budgets
/// (`GET`/`PUT /api/v1/budgets/:month`). A separate screen from Home/Summary rather than inline
/// editing there, since setting five week targets plus a protein target is enough fields to want
/// its own form and an explicit Save, not live-as-you-type.
@MainActor
final class BudgetsViewModel: ObservableObject {
    @Published var selectedMonth: Date
    @Published private(set) var weeks: [EditableWeekBudget] = []
    @Published var hasProteinBudget = false
    @Published var proteinAmount: Decimal = 0
    @Published private(set) var proteinSpent: Decimal = 0
    @Published private(set) var proteinRemaining: Decimal?
    @Published private(set) var monthBudget: Decimal?
    @Published private(set) var monthSpent: Decimal = 0
    @Published private(set) var monthRemaining: Decimal?
    /// False until the user has created periods for this month; the form then starts with none.
    @Published private(set) var periodsCreated = false
    @Published private(set) var isLoading = false
    @Published private(set) var isSaving = false
    /// Set only when the initial load fails — the form stays hidden until it clears, same as
    /// `OrderEditViewModel.loadError`, since editing defaults over budgets we never actually read
    /// would risk saving `weeks: []` over real data (see the guard in `save()`).
    @Published private(set) var loadError: String?
    @Published private(set) var isLoaded = false
    /// A save that failed, shown alongside the form the user is still editing — distinct from
    /// `loadError`, which hides the form entirely.
    @Published var errorMessage: String?
    @Published private(set) var didSave = false

    private let client = APIClient.shared

    init(month: Date) {
        selectedMonth = month
    }

    func load() async {
        isLoading = true
        loadError = nil
        defer { isLoading = false }

        do {
            let label = MonthLabel.format(selectedMonth)
            let summary: BudgetSummaryDTO = try await client.get(
                "/api/v1/budgets/\(label)",
                query: MonthLabel.todayQuery()
            )
            apply(summary)
            isLoaded = true
        } catch {
            guard !error.isTaskCancellation else { return }
            loadError = (error as? LocalizedError)?.errorDescription ?? "Couldn't load budgets."
        }
    }

    /// A month can go without periods until they're created, but can't lose them all afterwards.
    var periodCountRange: ClosedRange<Int> { (periodsCreated ? 1 : 0)...31 }

    var needsBudgets: Bool { weeks.isEmpty || weeks.contains { !$0.hasBudget } }

    func setPeriodCount(_ count: Int) {
        guard periodCountRange.contains(count) else { return }
        if count < weeks.count {
            weeks = Array(weeks.prefix(count))
        } else if count > weeks.count {
            for period in (weeks.count + 1)...count {
                weeks.append(EditableWeekBudget(
                    week: period, hasBudget: false, amount: 0, spentAmount: 0, remaining: nil
                ))
            }
        }
    }

    func setWeek(_ week: Int, hasBudget: Bool) {
        guard let index = weeks.firstIndex(where: { $0.week == week }) else { return }
        weeks[index].hasBudget = hasBudget
    }

    func setWeekAmount(_ week: Int, amount: Decimal) {
        guard let index = weeks.firstIndex(where: { $0.week == week }) else { return }
        weeks[index].amount = amount
    }

    func save() async {
        // Saving before `load()` succeeds would send defaults over real budgets. The UI disables
        // Save until `isLoaded`, so this is a defensive backstop, not the primary guard.
        guard isLoaded else {
            errorMessage = "Couldn't save budgets — try reloading first."
            return
        }
        isSaving = true
        errorMessage = nil
        // Cleared up front, not just left over from a previous successful save: a save that goes
        // on to fail below must not leave the caller thinking the *new* save succeeded.
        didSave = false
        defer { isSaving = false }

        let request = BudgetUpdateRequest(
            // With no periods chosen there are none to create — only the protein budget is saved.
            periodCount: weeks.isEmpty ? nil : weeks.count,
            weeks: weeks.isEmpty ? nil : weeks.map { week in
                WeekBudgetInput(
                    week: week.week,
                    amount: week.hasBudget ? .value(week.amount.wireString) : .cleared
                )
            },
            protein: hasProteinBudget ? .value(proteinAmount.wireString) : .cleared
        )

        do {
            let label = MonthLabel.format(selectedMonth)
            let summary: BudgetSummaryDTO = try await client.put(
                "/api/v1/budgets/\(label)",
                query: MonthLabel.todayQuery(),
                body: request
            )
            apply(summary)
            didSave = true
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? "Couldn't save budgets."
        }
    }

    private func apply(_ summary: BudgetSummaryDTO) {
        periodsCreated = summary.periodsCreated ?? true
        weeks = summary.visibleWeeks.map { week in
            EditableWeekBudget(
                week: week.week,
                hasBudget: week.budgetAmount != nil,
                amount: week.budgetAmount?.value ?? 0,
                spentAmount: week.spentAmount.value,
                remaining: week.remaining?.value,
                rolledOverIn: week.rolledOverIn?.value ?? 0,
                rolledOverOut: week.rolledOverOut?.value ?? 0
            )
        }
        hasProteinBudget = summary.protein.budgetAmount != nil
        proteinAmount = summary.protein.budgetAmount?.value ?? 0
        proteinSpent = summary.protein.spentAmount.value
        proteinRemaining = summary.protein.remaining?.value
        monthBudget = summary.month.budgetAmount?.value
        monthSpent = summary.month.spentAmount.value
        monthRemaining = summary.month.remaining?.value
    }
}
