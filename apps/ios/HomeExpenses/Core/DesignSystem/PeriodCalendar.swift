import Foundation

/// Maps a calendar day to the period it falls in. The month is split into `periodCount` equal
/// blocks of `daysInMonth / periodCount` days (rounded down); the leftover days at the end of the
/// month belong to the last period. E.g. 3 periods in a 31-day month: days 1–10, 11–20, 21–31.
enum PeriodCalendar {
    static func period(day: Int, daysInMonth: Int, periodCount: Int) -> Int {
        guard periodCount > 1, daysInMonth > 0 else { return 1 }
        let blockSize = max(1, daysInMonth / periodCount)
        let clampedDay = min(max(day, 1), daysInMonth)
        return min(periodCount, (clampedDay - 1) / blockSize + 1)
    }

    /// The period `date` falls in within its own month.
    static func period(for date: Date, periodCount: Int, calendar: Calendar = .current) -> Int {
        let day = calendar.component(.day, from: date)
        let daysInMonth = calendar.range(of: .day, in: .month, for: date)?.count ?? 30
        return period(day: day, daysInMonth: daysInMonth, periodCount: periodCount)
    }

    /// Default period for a new expense in `month`: today's period when `month` is the current
    /// month, otherwise the first period.
    static func defaultPeriod(
        inMonth month: Date,
        periodCount: Int,
        today: Date = Date(),
        calendar: Calendar = .current
    ) -> Int {
        guard calendar.isDate(month, equalTo: today, toGranularity: .month) else { return 1 }
        return period(for: today, periodCount: periodCount, calendar: calendar)
    }
}
