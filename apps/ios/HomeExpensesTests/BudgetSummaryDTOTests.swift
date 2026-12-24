import XCTest
@testable import HomeExpenses

final class BudgetSummaryDTOTests: XCTestCase {
    private func decode(_ flags: String, weeks: String) throws -> BudgetSummaryDTO {
        let totals = #"{"budgetAmount":null,"spentAmount":"0.00","remaining":null}"#
        let json = #"{\#(flags)"weeks":[\#(weeks)],"protein":\#(totals),"month":\#(totals)}"#
        return try JSONDecoder().decode(BudgetSummaryDTO.self, from: Data(json.utf8))
    }

    private func week(_ number: Int, budget: String = "null", spent: String = "0.00") -> String {
        #"{"week":\#(number),"budgetAmount":\#(budget),"spentAmount":"\#(spent)","rolledOverIn":"5.50","rolledOverOut":"0.00","remaining":null}"#
    }

    func testMonthWithoutPeriodsShowsNoneAndBlocksExpenses() throws {
        let summary = try decode(
            #""periodCount":5,"periodsCreated":false,"readyForExpenses":false,"#,
            weeks: "\(week(1)),\(week(2))"
        )
        XCTAssertTrue(summary.visibleWeeks.isEmpty)
        XCTAssertFalse(summary.canAddExpenses)
    }

    func testLegacyMonthKeepsPeriodsUpToTheLastUsedOne() throws {
        let summary = try decode(
            #""periodCount":5,"periodsCreated":false,"readyForExpenses":false,"#,
            weeks: "\(week(1)),\(week(2, spent: "12.00")),\(week(3))"
        )
        XCTAssertEqual(summary.visibleWeeks.map(\.week), [1, 2])
    }

    func testCreatedMonthShowsEveryPeriodButWaitsForBudgets() throws {
        let summary = try decode(
            #""periodCount":2,"periodsCreated":true,"readyForExpenses":false,"#,
            weeks: "\(week(1, budget: #""100.00""#)),\(week(2))"
        )
        XCTAssertEqual(summary.visibleWeeks.count, 2)
        XCTAssertFalse(summary.canAddExpenses)
        XCTAssertEqual(summary.weeks.first?.rolledOverIn?.value, Decimal(string: "5.50"))
    }

    func testOlderServerWithoutFlagsStaysUsable() throws {
        XCTAssertTrue(try decode("", weeks: week(1)).canAddExpenses)
    }

    func testTodayQueryIsAnISODate() {
        let date = Calendar.current.date(from: DateComponents(year: 2026, month: 7, day: 5)) ?? Date()
        XCTAssertEqual(MonthLabel.todayQuery(date).first?.value, "2026-07-05")
    }
}
