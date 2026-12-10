import XCTest
@testable import HomeExpenses

final class PeriodCalendarTests: XCTestCase {
    func testThreePeriodsInThirtyOneDayMonth() {
        let periods = [1, 10, 11, 12, 20, 21, 30, 31].map {
            PeriodCalendar.period(day: $0, daysInMonth: 31, periodCount: 3)
        }
        XCTAssertEqual(periods, [1, 1, 2, 2, 2, 3, 3, 3])
    }

    func testLastPeriodAbsorbsExtraDays() {
        for day in [28, 29, 30, 31] {
            XCTAssertEqual(PeriodCalendar.period(day: day, daysInMonth: 31, periodCount: 4), 4)
        }
        XCTAssertEqual(PeriodCalendar.period(day: 28, daysInMonth: 31, periodCount: 4), 4)
        XCTAssertEqual(PeriodCalendar.period(day: 21, daysInMonth: 31, periodCount: 4), 3)
    }

    func testSinglePeriodAndOversizedCount() {
        XCTAssertEqual(PeriodCalendar.period(day: 15, daysInMonth: 30, periodCount: 1), 1)
        XCTAssertEqual(PeriodCalendar.period(day: 31, daysInMonth: 31, periodCount: 31), 31)
        XCTAssertEqual(PeriodCalendar.period(day: 5, daysInMonth: 28, periodCount: 31), 5)
    }

    func testDefaultPeriodUsesTodayOnlyForTheCurrentMonth() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
        let today = calendar.date(from: DateComponents(year: 2026, month: 12, day: 12)) ?? Date()
        let december = calendar.date(from: DateComponents(year: 2026, month: 12, day: 1)) ?? Date()
        let november = calendar.date(from: DateComponents(year: 2026, month: 11, day: 1)) ?? Date()
        XCTAssertEqual(
            PeriodCalendar.defaultPeriod(inMonth: december, periodCount: 3, today: today, calendar: calendar), 2
        )
        XCTAssertEqual(
            PeriodCalendar.defaultPeriod(inMonth: november, periodCount: 3, today: today, calendar: calendar), 1
        )
    }
}
