import { afterEach, describe, expect, it, vi } from "vitest";
import { DEV_USER_ID } from "@/lib/api/devUser";
import { GET, PUT } from "./route";

const getBudgetSummary = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const upsertBudgets = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock("@/lib/services/budgets", () => ({
  getBudgetSummary: (...args: unknown[]) => getBudgetSummary(...args),
  upsertBudgets: (...args: unknown[]) => upsertBudgets(...args),
}));

const routeParams = { params: Promise.resolve({ month: "2026-07" }) };
const JULY = new Date(Date.UTC(2026, 6, 1));
const UTC_TODAY = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
const emptyBudget = {
  weeks: [],
  protein: { budgetAmount: null, spentAmount: "0.00", remaining: null },
  month: { budgetAmount: null, spentAmount: "0.00", remaining: null },
};

function plainRequest(): Request {
  return new Request("https://example.com/api/v1/budgets/2026-07", { method: "GET" });
}

function putRequest(body: unknown): Request {
  return new Request("https://example.com/api/v1/budgets/2026-07", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/budgets/:month", () => {
  it("envelopes the budget summary for the parsed month", async () => {
    getBudgetSummary.mockResolvedValue(emptyBudget);

    const res = await GET(plainRequest(), routeParams);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ data: emptyBudget });
    expect(getBudgetSummary).toHaveBeenCalledWith(DEV_USER_ID, JULY, { today: UTC_TODAY });
  });

  it("rejects a malformed month with a 400 rather than querying", async () => {
    const res = await GET(plainRequest(), { params: Promise.resolve({ month: "july" }) });

    expect(res.status).toBe(400);
    expect(getBudgetSummary).not.toHaveBeenCalled();
  });
});

describe("the user's own date", () => {
  const url = "https://example.com/api/v1/budgets/2026-07?today=";

  it("is passed through so rollover follows their calendar", async () => {
    getBudgetSummary.mockResolvedValue(emptyBudget);
    const res = await GET(new Request(`${url}2026-07-11`), routeParams);
    expect(res.status).toBe(200);
    expect(getBudgetSummary).toHaveBeenCalledWith(DEV_USER_ID, JULY, {
      today: new Date("2026-07-11T00:00:00Z"),
    });
  });

  it.each(["2026-02-30", "11/07/2026"])("rejects %s", async (today) => {
    const res = await GET(new Request(`${url}${today}`), routeParams);
    expect(res.status).toBe(400);
    expect(getBudgetSummary).not.toHaveBeenCalled();
  });
});

describe("PUT /api/v1/budgets/:month", () => {
  it("hands the validated body to the service and returns the refreshed summary", async () => {
    upsertBudgets.mockResolvedValue(undefined);
    getBudgetSummary.mockResolvedValue(emptyBudget);

    const body = { weeks: [{ week: 1, amount: "600.00" }], protein: "350.00" };
    const res = await PUT(putRequest(body), routeParams);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ data: emptyBudget });
    expect(upsertBudgets).toHaveBeenCalledWith(DEV_USER_ID, JULY, body);
    expect(getBudgetSummary).toHaveBeenCalledWith(DEV_USER_ID, JULY, { today: UTC_TODAY });
  });

  it.each([1, 6, 31])("accepts a period-count-only update of %i", async (periodCount) => {
    upsertBudgets.mockResolvedValue(undefined);
    getBudgetSummary.mockResolvedValue(emptyBudget);

    const res = await PUT(putRequest({ periodCount }), routeParams);

    expect(res.status).toBe(200);
    expect(upsertBudgets).toHaveBeenCalledWith(DEV_USER_ID, JULY, { periodCount });
  });

  it("passes an expanded period count and its budgets to the service together", async () => {
    upsertBudgets.mockResolvedValue(undefined);
    getBudgetSummary.mockResolvedValue(emptyBudget);
    const body = { periodCount: 6, weeks: [{ week: 6, amount: "100.00" }] };

    const res = await PUT(putRequest(body), routeParams);

    expect(res.status).toBe(200);
    expect(upsertBudgets).toHaveBeenCalledWith(DEV_USER_ID, JULY, body);
  });

  it.each([0, 32, 1.5, "6", null])("rejects an invalid period count %s", async (periodCount) => {
    const res = await PUT(putRequest({ periodCount }), routeParams);

    expect(res.status).toBe(400);
    expect(upsertBudgets).not.toHaveBeenCalled();
  });

  it("rejects a body with neither periods, protein nor period count", async () => {
    const res = await PUT(putRequest({}), routeParams);

    expect(res.status).toBe(400);
    expect(upsertBudgets).not.toHaveBeenCalled();
  });

  it("rejects a period number outside 1-31", async () => {
    const res = await PUT(putRequest({ weeks: [{ week: 32, amount: "100.00" }] }), routeParams);

    expect(res.status).toBe(400);
    expect(upsertBudgets).not.toHaveBeenCalled();
  });
});
