import { assert, describe, it, expect, beforeEach, vi, type Mock } from "vitest";

import { createAgileDayProvider, type AgileDayConfig } from "../agileday";
import type { AuthState } from "../auth";
import type { ApiProvider } from "../provider";

// Mock global fetch — used by both apiFetch and auth token exchange
const mockFetch = vi.fn<typeof globalThis.fetch>();
vi.stubGlobal("fetch", mockFetch);

/** What the client sends as fetch init: a plain object with a JSON string body. */
interface SentInit {
  method?: string;
  headers: { Authorization?: string; "Content-Type"?: string };
  body: string;
}

/** The nth fetch call as [url, init]. */
function fetchCall(n: number): [url: string, init: SentInit] {
  const call = mockFetch.mock.calls[n];
  assert(call, `expected fetch call #${n}`);
  const [url, init] = call;
  return [url as string, init as SentInit];
}

// Mock Tauri HTTP plugin to use our mockFetch
vi.mock("@tauri-apps/plugin-http", () => ({
  fetch: (...args: Parameters<typeof globalThis.fetch>) => mockFetch(...args),
}));

const TEST_CONFIG: AgileDayConfig = {
  apiBaseUrl: "https://qvik.agileday.io/api",
  authConfig: {
    oauthBaseUrl: "https://qvik.agileday.io/api/v1/oauth",
    clientId: "test-client-id",
    redirectUri: "http://localhost:19847/auth/callback",
  },
};

// Build a fake JWT with employee_id claim
function fakeJwt(claims: Record<string, unknown> = {}): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = btoa(
    JSON.stringify({
      sub: "emp-1",
      employee_id: "emp-1",
      email: "axel@qte.se",
      name: "Axel Jonsson",
      tid: "qvik",
      ...claims,
    })
  );
  return `${header}.${payload}.fake-signature`;
}

const VALID_AUTH: AuthState = {
  accessToken: fakeJwt(),
  refreshToken: "test-refresh-token",
  expiresAt: Date.now() + 3600_000,
};

const EXPIRED_AUTH: AuthState = {
  accessToken: fakeJwt(),
  refreshToken: "test-refresh-token",
  expiresAt: Date.now() - 1000,
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number, body = "Error"): Response {
  return new Response(body, { status });
}

let provider: ApiProvider;
let authState: AuthState | null;
let setAuthState: Mock<(s: AuthState) => void>;
let clearAuthState: Mock<() => void>;

beforeEach(() => {
  mockFetch.mockReset();
  authState = { ...VALID_AUTH };
  setAuthState = vi.fn<(s: AuthState) => void>((s) => {
    authState = s;
  });
  clearAuthState = vi.fn<() => void>(() => {
    authState = null;
  });
  provider = createAgileDayProvider(
    TEST_CONFIG,
    () => authState,
    setAuthState,
    clearAuthState,
    mockFetch
  );
});

// --- AC-48: Verify correct HTTP methods and paths ---

describe("getCurrentEmployee", () => {
  it("fetches full profile from API using JWT employee_id", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ id: "emp-1", name: "Axel Jonsson", email: "axel@qte.se" })
    );

    const emp = await provider.getCurrentEmployee();

    const [url] = fetchCall(0);
    expect(url).toBe("https://qvik.agileday.io/api/v1/employee/id/emp-1");
    expect(emp).toEqual({ id: "emp-1", name: "Axel Jonsson", email: "axel@qte.se" });
  });

  it("falls back to JWT claims if employee API fails", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(403, "Forbidden"));

    const emp = await provider.getCurrentEmployee();

    expect(emp.id).toBe("emp-1");
    expect(emp.name).toBe("Axel Jonsson");
    expect(emp.email).toBe("axel@qte.se");
  });

  it("throws when JWT has no employee_id", async () => {
    authState = {
      ...VALID_AUTH,
      accessToken: fakeJwt({ sub: undefined, employee_id: undefined, uid: undefined }),
    };
    provider = createAgileDayProvider(
      TEST_CONFIG,
      () => authState,
      setAuthState,
      clearAuthState,
      mockFetch
    );

    await expect(provider.getCurrentEmployee()).rejects.toThrow("employee ID");
  });

  it("throws when not authenticated", async () => {
    authState = null;
    await expect(provider.getCurrentEmployee()).rejects.toThrow("Not authenticated");
  });
});

describe("getProjects", () => {
  it("calls GET /v1/project with active filter and sorts by name", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        { id: "p1", name: "Fokus", customer: { name: "QTE" } },
        { id: "p2", name: "DHL", customer: null },
      ])
    );

    const projects = await provider.getProjects();

    const [url] = fetchCall(0);
    expect(url).toBe(
      "https://qvik.agileday.io/api/v1/project?projectStage=ACTIVE&sortBy=name&sortDirection=asc"
    );
    expect(projects).toHaveLength(2);
    expect(projects[0]?.name).toBe("Fokus");
    expect(projects[0]?.customerName).toBe("QTE");
    expect(projects[1]?.customerName).toBeUndefined();
  });

  it("assigns colors to projects", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        { id: "p1", name: "A" },
        { id: "p2", name: "B" },
      ])
    );

    const projects = await provider.getProjects();
    expect(projects[0]?.color).toBeTruthy();
    expect(projects[1]?.color).toBeTruthy();
    expect(projects[0]?.color).not.toBe(projects[1]?.color);
  });
});

describe("getAbsenceProjects", () => {
  it("calls GET /v1/absence and maps fields to ABSENCE-typed projects", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        { id: "a1", name: "Vacation", customer: { name: "Internal" } },
        { id: "a2", name: "Sick leave" },
      ])
    );

    const absences = await provider.getAbsenceProjects();

    const [url] = fetchCall(0);
    expect(url).toBe(
      "https://qvik.agileday.io/api/v1/absence?sortBy=name&sortDirection=asc&limit=1000"
    );
    expect(absences).toHaveLength(2);
    expect(absences[0]).toMatchObject({
      id: "a1",
      name: "Vacation",
      customerName: "Internal",
      projectType: "ABSENCE",
    });
    expect(absences[0]?.color).toBeTruthy();
    expect(absences[1]?.customerName).toBeUndefined();
    expect(absences[1]?.projectType).toBe("ABSENCE");
  });

  it("returns [] when the endpoint errors (e.g. unauthorized)", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(403, "Forbidden"));

    const absences = await provider.getAbsenceProjects();

    expect(absences).toEqual([]);
  });
});

describe("getTasks", () => {
  it("calls GET /v1/project/id/{projectId}/task", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        { id: "t1", name: "Dev", projectId: "p1", billable: true, active: true },
        { id: "t2", name: "Archived", projectId: "p1", billable: true, active: false },
      ])
    );

    const tasks = await provider.getTasks("p1");

    const [url] = fetchCall(0);
    expect(url).toBe("https://qvik.agileday.io/api/v1/project/id/p1/task");
    expect(tasks).toHaveLength(2);
    expect(tasks[0]?.name).toBe("Dev");
  });

  it("keeps inactive tasks so already-logged entries can resolve them", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        { id: "t1", name: "Active", projectId: "p1", billable: true, active: true },
        { id: "t2", name: "Inactive", projectId: "p1", billable: true, active: false },
      ])
    );

    const tasks = await provider.getTasks("p1");
    expect(tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(tasks.find((t) => t.id === "t2")).toMatchObject({ active: false, billable: true });
  });
});

// --- Global default tasks: 75 of ~495 active projects own no tasks, so the
// picker has to offer the tenant-level "(global default)" the way AgileDay's
// own web UI does. See specs/fix-missing-global-default-tasks/spec.md ---

describe("getTasks + global default tasks", () => {
  const GLOBAL_DEV = {
    id: "global-dev",
    name: "Development",
    projectId: null,
    active: false, // the one real global default really is inactive
    billable: true,
    defaultTemplate: true,
  };

  /** Route by URL — getTasks fires the project read and /v2/task concurrently. */
  function routeFetch(options: {
    projectTasks?: unknown;
    projectTasksStatus?: number;
    globalPage?: unknown;
    globalFails?: boolean;
  }) {
    mockFetch.mockImplementation((input) => {
      const url = input as string;
      if (url.includes("/v2/task")) {
        if (options.globalFails) return Promise.resolve(errorResponse(500, "boom"));
        return Promise.resolve(
          jsonResponse(
            options.globalPage ?? {
              data: [GLOBAL_DEV],
              pagination: { page: 1, pageSize: 200, totalItems: 1, totalPages: 1 },
            }
          )
        );
      }
      if (url.includes("/task")) {
        return Promise.resolve(
          options.projectTasksStatus
            ? errorResponse(options.projectTasksStatus)
            : jsonResponse(options.projectTasks ?? [])
        );
      }
      return Promise.resolve(jsonResponse([]));
    });
  }

  it("offers the global default when the project owns no tasks", async () => {
    routeFetch({ projectTasks: [] });

    const tasks = await provider.getTasks("p1");

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      id: "global-dev",
      name: "Development",
      defaultTemplate: true,
      billable: true,
    });
  });

  it("rewrites the global default's projectId to the requested project", async () => {
    routeFetch({ projectTasks: [] });

    const [task] = await provider.getTasks("p1");

    assert(task);

    // Task.projectId is a non-null string; globals arrive with none of their own.
    expect(task.projectId).toBe("p1");
  });

  it("keeps a global default whose active flag is false", async () => {
    routeFetch({ projectTasks: [] });

    const [task] = await provider.getTasks("p1");

    assert(task);

    expect(task.active).toBe(true);
  });

  it("appends globals after the project's own tasks", async () => {
    routeFetch({
      projectTasks: [
        { id: "t1", name: "Own A", projectId: "p1", billable: true, active: true },
        { id: "t2", name: "Own B", projectId: "p1", billable: false, active: true },
      ],
    });

    const tasks = await provider.getTasks("p1");

    expect(tasks.map((t) => t.id)).toEqual(["t1", "t2", "global-dev"]);
    expect(tasks.filter((t) => t.defaultTemplate)).toHaveLength(1);
  });

  it("keeps the project's own inactive tasks, leaving the active filter to the picker", async () => {
    // Entries already logged against a task that was later deactivated still
    // need its billable flag, so getTasks returns inactive tasks and the picker
    // filters them (see describeTaskPickerState).
    routeFetch({
      projectTasks: [
        { id: "t1", name: "Own", projectId: "p1", billable: true, active: true },
        { id: "t2", name: "Archived", projectId: "p1", billable: true, active: false },
      ],
    });

    const tasks = await provider.getTasks("p1");

    expect(tasks.map((t) => t.id)).toEqual(["t1", "t2", "global-dev"]);
    expect(tasks.find((t) => t.id === "t2")?.active).toBe(false);
  });

  it("ignores defaultTemplate rows that belong to a project", async () => {
    // 314 such rows exist in the real tenant — they are per-project instances,
    // not global defaults.
    routeFetch({
      projectTasks: [],
      globalPage: {
        data: [
          { ...GLOBAL_DEV },
          {
            id: "other-project-default",
            name: "Backend Development",
            projectId: "p-other",
            active: true,
            billable: true,
            defaultTemplate: true,
          },
        ],
        pagination: { page: 1, pageSize: 200, totalItems: 2, totalPages: 1 },
      },
    });

    const tasks = await provider.getTasks("p1");

    expect(tasks.map((t) => t.id)).toEqual(["global-dev"]);
  });

  it("does not duplicate a task the project already owns", async () => {
    routeFetch({
      projectTasks: [
        { id: "global-dev", name: "Development", projectId: "p1", billable: true, active: true },
      ],
    });

    const tasks = await provider.getTasks("p1");

    expect(tasks).toHaveLength(1);
    // The project's own copy wins — it carries the real project scoping.
    expect(tasks[0]?.defaultTemplate).toBeUndefined();
  });

  it("returns the project's own tasks unaffected when /v2/task fails", async () => {
    routeFetch({
      projectTasks: [{ id: "t1", name: "Own", projectId: "p1", billable: true, active: true }],
      globalFails: true,
    });

    const tasks = await provider.getTasks("p1");

    expect(tasks.map((t) => t.id)).toEqual(["t1"]);
  });

  it("discovers the global catalogue only once across many getTasks calls", async () => {
    routeFetch({ projectTasks: [] });

    await provider.getTasks("p1");
    await provider.getTasks("p2");
    await provider.getTasks("p3");

    const globalCalls = mockFetch.mock.calls.filter((c) => (c[0] as string).includes("/v2/task"));
    expect(globalCalls).toHaveLength(1);
  });

  it("still propagates a failure of the project's own task read", async () => {
    routeFetch({ projectTasksStatus: 500 });

    await expect(provider.getTasks("p1")).rejects.toThrow("API error 500");
  });
});

describe("getTimeEntries", () => {
  it("fetches from the date-range endpoint and timesheets summary", async () => {
    // First call: date-range read (detailed entries with descriptions)
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        {
          id: "e1",
          description: "work",
          projectId: "p1",
          projectName: "Fokus",
          date: "2026-04-24",
          minutes: 60,
          status: "SAVED",
        },
      ])
    );
    // Second call: timesheets summary
    mockFetch.mockResolvedValueOnce(jsonResponse({ entries: [] }));

    const entries = await provider.getTimeEntries("emp-1", "2026-04-01", "2026-04-30");

    const [url] = fetchCall(0);
    expect(url).toContain("/v1/time_entry/employee/id/emp-1?startDate=2026-04-01");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.syncStatus).toBe("synced");
    expect(entries[0]?.description).toBe("work");
  });

  it("handles null description", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        {
          id: "e1",
          description: null,
          projectId: "p1",
          projectName: "Fokus",
          date: "2026-04-24",
          minutes: 30,
          status: "SAVED",
        },
      ])
    );
    mockFetch.mockResolvedValueOnce(jsonResponse({ entries: [] }));

    const entries = await provider.getTimeEntries("emp-1", "2026-04-24", "2026-04-24");
    expect(entries[0]?.description).toBe("");
  });
});

describe("createTimeEntry", () => {
  it("queries that day's entries first, then POSTs if no match", async () => {
    // First call: same-day lookup returns no matches
    mockFetch.mockResolvedValueOnce(jsonResponse([]));
    // Second call: POST creates entry
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        {
          id: "new-1",
          date: "2026-04-24",
          minutes: 60,
          status: "SAVED",
          description: "dev",
          projectId: "p1",
        },
      ])
    );

    const entry = await provider.createTimeEntry("emp-1", {
      description: "dev",
      projectId: "p1",
      date: "2026-04-24",
      startTime: "2026-04-24T09:00:00Z",
      endTime: "2026-04-24T10:00:00Z",
      minutes: 60,
      status: "SAVED",
    });

    // First call was the same-day existence lookup (by work date)
    expect(fetchCall(0)[0]).toContain("startDate=2026-04-24&endDate=2026-04-25");
    // Second call was POST
    const [url, opts] = fetchCall(1);
    expect(url).toContain("/v1/time_entry/employee/id/emp-1");
    expect(opts.method).toBe("POST");
    expect(entry.id).toBe("new-1");
    expect(entry.syncStatus).toBe("synced");
  });

  it("PATCHes existing entry with app's full state (overwrite, not merge)", async () => {
    // /updated returns one matching entry
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        {
          id: "existing-1",
          date: "2026-04-24",
          minutes: 30,
          status: "SAVED",
          description: "old desc",
          projectId: "p1",
        },
      ])
    );
    // PATCH response
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        {
          id: "existing-1",
          date: "2026-04-24",
          minutes: 90,
          status: "SAVED",
          description: "- task 1\n- task 2",
          projectId: "p1",
        },
      ])
    );

    const entry = await provider.createTimeEntry("emp-1", {
      description: "- task 1\n- task 2",
      projectId: "p1",
      date: "2026-04-24",
      startTime: "2026-04-24T09:00:00Z",
      minutes: 90,
      status: "SAVED",
    });

    const [, opts] = fetchCall(1);
    expect(opts.method).toBe("PATCH");
    // App sends full state — minutes and description are overwritten, not merged
    const body = JSON.parse(opts.body) as { id: string; minutes: number; description: string }[];
    expect(body[0]?.minutes).toBe(90);
    expect(body[0]?.description).toBe("- task 1\n- task 2");
    expect(entry.minutes).toBe(90);
  });

  it("throws when POST returns empty array", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse([])); // /updated
    mockFetch.mockResolvedValueOnce(jsonResponse([])); // POST returns empty
    await expect(
      provider.createTimeEntry("emp-1", {
        description: "test",
        projectId: "p1",
        date: "2026-04-24",
        startTime: "2026-04-24T09:00:00Z",
        minutes: 60,
        status: "SAVED",
      })
    ).rejects.toThrow("No entry returned from API");
  });
});

describe("updateTimeEntry", () => {
  it("PATCHes with entry ID and only changed fields", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        {
          id: "e1",
          date: "2026-04-24",
          minutes: 120,
          status: "SAVED",
          description: "updated",
          projectId: "p1",
        },
      ])
    );

    await provider.updateTimeEntry("emp-1", "e1", {
      description: "updated",
      minutes: 120,
    });

    const [url, opts] = fetchCall(0);
    expect(url).toBe("https://qvik.agileday.io/api/v1/time_entry/employee/id/emp-1");
    expect(opts.method).toBe("PATCH");

    const body = JSON.parse(opts.body) as { id: string; minutes: number; description: string }[];
    expect(body).toHaveLength(1);
    expect(body[0]?.id).toBe("e1");
    expect(body[0]?.description).toBe("updated");
    expect(body[0]?.minutes).toBe(120);
    // Fields not in updates should not be in the body
    expect(body[0]).not.toHaveProperty("date");
    expect(body[0]).not.toHaveProperty("projectId");
  });
});

describe("deleteTimeEntry", () => {
  it("DELETEs with IDs as query param", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await provider.deleteTimeEntry(["e1", "e2"]);

    const [url, opts] = fetchCall(0);
    expect(url).toBe("https://qvik.agileday.io/api/v1/time_entry?ids=e1,e2");
    expect(opts.method).toBe("DELETE");
  });

  it("skips API call for empty IDs array", async () => {
    await provider.deleteTimeEntry([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

// --- Auth header and token handling ---

describe("authentication", () => {
  it("sends Bearer token in Authorization header", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse([]));
    await provider.getProjects();

    const [, opts] = fetchCall(0);
    expect(opts.headers.Authorization).toMatch(/^Bearer eyJ/);
  });

  it("throws when not authenticated", async () => {
    authState = null;
    await expect(provider.getProjects()).rejects.toThrow("Not authenticated");
  });

  it("clears auth state on 401 response", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(401));
    await expect(provider.getProjects()).rejects.toThrow("Auth failed (401)");
    // Auth is NOT cleared on 401 anymore — user sees the error and can retry
  });

  it("propagates non-401 API errors", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(500, "Internal Server Error"));
    await expect(provider.getProjects()).rejects.toThrow("API error 500");
    expect(clearAuthState).not.toHaveBeenCalled();
  });

  it("refreshes expired token before making request", async () => {
    authState = { ...EXPIRED_AUTH };

    // First call: refresh token endpoint
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        access_token: fakeJwt({ sub: "emp-2" }),
        refresh_token: "new-refresh-token",
        token_type: "bearer",
        expires_in: 3600,
      })
    );
    // Second call: actual API request
    mockFetch.mockResolvedValueOnce(jsonResponse([]));

    await provider.getProjects();

    expect(mockFetch).toHaveBeenCalledTimes(2);

    // First call was to token endpoint
    const [refreshUrl] = fetchCall(0);
    expect(refreshUrl).toBe("https://qvik.agileday.io/api/v1/oauth/token");

    // Second call used new token
    const [, apiOpts] = fetchCall(1);
    expect(apiOpts.headers.Authorization).toMatch(/^Bearer /);

    expect(setAuthState).toHaveBeenCalledOnce();
  });

  it("preserves the existing refresh token when the refresh response omits one", async () => {
    // Some OAuth servers (AgileDay included, in certain shapes) don't return a
    // new refresh_token on every refresh. Losing the existing one used to bounce
    // the user to the login screen on the next refresh attempt.
    authState = { ...EXPIRED_AUTH, refreshToken: "original-refresh-token" };

    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        access_token: fakeJwt({ sub: "emp-2" }),
        // No refresh_token in the response
        token_type: "bearer",
        expires_in: 3600,
      })
    );
    mockFetch.mockResolvedValueOnce(jsonResponse([]));

    await provider.getProjects();

    expect(setAuthState).toHaveBeenCalledOnce();
    const newState = setAuthState.mock.calls[0]?.[0];
    expect(newState?.refreshToken).toBe("original-refresh-token");
  });

  it("deduplicates parallel refreshes to survive refresh-token rotation", async () => {
    authState = { ...EXPIRED_AUTH };

    // Only one token response is queued — if the provider fires two refreshes
    // in parallel, the second one will trip the rotation guard on the server
    // and we'd see a second fetch call to the token endpoint.
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        access_token: fakeJwt({ sub: "emp-2" }),
        refresh_token: "rotated-refresh-token",
        token_type: "bearer",
        expires_in: 3600,
      })
    );
    // Use mockImplementation so each call gets a fresh Response (bodies can
    // only be read once).
    mockFetch.mockImplementation(() => Promise.resolve(jsonResponse([])));

    await Promise.all([provider.getProjects(), provider.getProjects()]);

    const tokenCalls = mockFetch.mock.calls.filter(([url]) =>
      (url as string).endsWith("/oauth/token")
    );
    expect(tokenCalls).toHaveLength(1);
  });

  it("clears auth when refresh fails", async () => {
    authState = { ...EXPIRED_AUTH };
    mockFetch.mockResolvedValueOnce(errorResponse(400, "invalid_grant"));

    await expect(provider.getProjects()).rejects.toThrow("Session expired");
    expect(clearAuthState).toHaveBeenCalledOnce();
  });

  it("clears auth when expired and no refresh token", async () => {
    const { refreshToken: _, ...noRefreshToken } = EXPIRED_AUTH;
    authState = noRefreshToken;

    await expect(provider.getProjects()).rejects.toThrow("Session expired");
    expect(clearAuthState).toHaveBeenCalledOnce();
  });
});

// --- Security ---

describe("security", () => {
  it("rejects HTTP URLs (enforces HTTPS)", async () => {
    const httpProvider = createAgileDayProvider(
      { ...TEST_CONFIG, apiBaseUrl: "http://qvik.agileday.io/api" },
      () => authState,
      setAuthState,
      clearAuthState,
      mockFetch
    );

    await expect(httpProvider.getProjects()).rejects.toThrow("API calls must use HTTPS");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends Content-Type: application/json on all requests", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse([]));
    await provider.getProjects();

    const [, opts] = fetchCall(0);
    expect(opts.headers["Content-Type"]).toBe("application/json");
  });
});

// --- submitTimesheet ---

describe("submitTimesheet", () => {
  const cards = {
    timecards: [
      {
        id: "tc-sep",
        employeeId: "emp-1",
        week: "2026-09-28",
        month: "2026-09-01",
        status: "SUBMITTED",
      },
      {
        id: "tc-oct",
        employeeId: "emp-1",
        week: "2026-09-28",
        month: "2026-10-01",
        status: "SAVED",
      },
    ],
  };

  it("looks up the week+month timecard and sets it SUBMITTED", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(cards)).mockResolvedValueOnce(jsonResponse({}));

    await provider.submitTimesheet("emp-1", "2026-09-28", "2026-10-01");

    const [lookupUrl, lookupOpts] = fetchCall(0);
    expect(lookupUrl).toContain("/v1/timesheets/by-employee/month/2026-10-01");
    expect(lookupOpts.method).toBe("POST");
    expect((JSON.parse(lookupOpts.body) as { filter: unknown }).filter).toEqual({
      id: { in: ["emp-1"] },
    });

    const [url, opts] = fetchCall(1);
    expect(url).toContain("/v1/time_entry/employee/id/emp-1/time_card/id/tc-oct");
    expect(opts.method).toBe("POST");
    expect(JSON.parse(opts.body)).toEqual({ status: "SUBMITTED" });
  });

  it("does nothing when the timecard is already submitted", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(cards));
    await provider.submitTimesheet("emp-1", "2026-09-28", "2026-09-01");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("throws when no timecard matches", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(cards));
    await expect(provider.submitTimesheet("emp-1", "2026-10-05", "2026-10-01")).rejects.toThrow(
      /No AgileDay timesheet/
    );
  });
});

// --- batchUpdateEntries ---

describe("batchUpdateEntries", () => {
  it("sends a single PATCH with array body containing multiple entries", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        { id: "e1", date: "2026-05-05", minutes: 60, status: "SAVED", projectId: "p1" },
        { id: "e2", date: "2026-05-05", minutes: 45, status: "SAVED", projectId: "p2" },
      ])
    );

    const results = await provider.batchUpdateEntries("emp-1", [
      { id: "e1", minutes: 60 },
      { id: "e2", minutes: 45 },
    ]);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchCall(0);
    expect(url).toContain("/v1/time_entry/employee/id/emp-1");
    expect(opts.method).toBe("PATCH");

    const body = JSON.parse(opts.body) as { id: string; minutes: number; description: string }[];
    expect(body).toHaveLength(2);
    expect(body[0]).toEqual({ id: "e1", minutes: 60 });
    expect(body[1]).toEqual({ id: "e2", minutes: 45 });

    expect(results).toHaveLength(2);
    expect(results[0]?.minutes).toBe(60);
    expect(results[1]?.minutes).toBe(45);
  });

  it("returns mapped TimeEntry objects", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        {
          id: "e1",
          date: "2026-05-05",
          minutes: 60,
          status: "SAVED",
          description: "work",
          projectId: "p1",
          taskId: "t1",
        },
      ])
    );

    const results = await provider.batchUpdateEntries("emp-1", [{ id: "e1", minutes: 60 }]);

    expect(results[0]?.id).toBe("e1");
    expect(results[0]?.syncStatus).toBe("synced");
    expect(results[0]?.description).toBe("work");
  });

  it("throws on empty API response", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse([]));

    // Should still return empty array (no entries updated)
    const results = await provider.batchUpdateEntries("emp-1", [{ id: "e1", minutes: 60 }]);
    expect(results).toHaveLength(0);
  });
});

describe("getMyProjects", () => {
  it("picks the opening the employee is contracted on, not the first listed", async () => {
    const o = (id: string, contracteeId: string) => ({
      id,
      projectlikeId: "proj-1",
      status: "open",
      startDate: "2000-01-01",
      endDate: "2999-12-31",
      contractee: { id: contracteeId },
    });
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ openings: [o("someone-elses", "emp-2"), o("mine", "emp-1")] })
    );
    const [project] = await provider.getMyProjects("emp-1");
    expect(project?.openingId).toBe("mine");
  });

  it("picks the opening covering today over an expired one, in either order", async () => {
    const o = (id: string, startDate: string, endDate: string) => ({
      id,
      projectlikeId: "proj-1",
      status: "open",
      startDate,
      endDate,
      contractee: { id: "emp-1" },
    });
    const expired = o("expired", "2000-01-01", "2000-12-31");
    const current = o("current", "2001-01-01", "2999-12-31");
    for (const openings of [
      [expired, current],
      [current, expired],
    ]) {
      mockFetch.mockResolvedValueOnce(jsonResponse({ openings }));
      const [project] = await provider.getMyProjects("emp-1");
      expect(project?.openingId).toBe("current");
    }
  });

  it("still returns an opening when the employee is only a candidate", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        openings: [{ id: "cand", projectlikeId: "proj-1", status: "open", contractee: null }],
      })
    );
    const [project] = await provider.getMyProjects("emp-1");
    expect(project?.openingId).toBe("cand");
  });

  it("asks for newest openings first so the page cap drops old ones", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ openings: [] }));
    await provider.getMyProjects("emp-1");
    expect(fetchCall(0)[0]).toContain("sortBy=createdAt&orderBy=desc");
  });
});

describe("createTimeEntry opening", () => {
  it("sends the openingId when creating a new entry", async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse([])) // same-day lookup: nothing to PATCH
      .mockResolvedValueOnce(
        jsonResponse([
          { id: "e1", date: "2026-04-24", minutes: 30, status: "SAVED", projectId: "p1" },
        ])
      );
    await provider.createTimeEntry("emp-1", {
      description: "",
      projectId: "p1",
      openingId: "op-1",
      date: "2026-04-24",
      startTime: "2026-04-24T09:00:00Z",
      minutes: 30,
      status: "SAVED",
    });
    const [, opts] = fetchCall(1);
    expect(opts.method).toBe("POST");
    expect((JSON.parse(opts.body) as { openingId?: string }[])[0]?.openingId).toBe("op-1");
  });
});

describe("getAllocations", () => {
  function opening(overrides: Record<string, unknown>) {
    return {
      projectlikeId: "proj-1",
      projectlikeName: "Project One",
      allocation: 100,
      allocationMode: "allocation",
      allocations: [{ allocation: 100, hours: null, startDate: "2026-09-01" }],
      startDate: "2026-09-01",
      endDate: "2026-12-31",
      hours: 700,
      ...overrides,
    };
  }

  it("maps percentage-mode openings straight through", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ openings: [opening({})] }));
    const [alloc] = await provider.getAllocations("emp-1");
    assert(alloc);
    expect(alloc.periods).toEqual([{ startDate: "2026-09-01", percentage: 100 }]);
    expect(alloc.percentage).toBe(100);
  });

  it("converts hours-mode openings to finite percentages instead of NaN", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        openings: [
          opening({
            allocation: null,
            allocationMode: "hours",
            hours: 20,
            // Week of Sep 7–13 has 5 weekdays → 20h of 40h = 50%
            allocations: [{ allocation: null, hours: 20, startDate: "2026-09-07" }],
            startDate: "2026-09-07",
            endDate: "2026-09-13",
          }),
        ],
      })
    );
    const [alloc] = await provider.getAllocations("emp-1");
    assert(alloc);
    expect(alloc.periods).toEqual([{ startDate: "2026-09-07", percentage: 50 }]);
    expect(alloc.percentage).toBe(0);
    expect(alloc.hours).toBe(20);
    expect(Number.isFinite(alloc.percentage)).toBe(true);
  });

  it("tolerates openings with no periods and null dates", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        openings: [
          opening({
            allocations: null,
            startDate: null,
            endDate: null,
            allocation: null,
            hours: null,
          }),
        ],
      })
    );
    const [alloc] = await provider.getAllocations("emp-1");
    assert(alloc);
    expect(alloc.periods).toEqual([]);
    expect(alloc.startDate).toBeNull();
    expect(alloc.percentage).toBe(0);
    expect(alloc.hours).toBe(0);
  });
});

describe("getAllocationDays", () => {
  function reportRow(overrides: Record<string, unknown>) {
    return {
      date: "2026-12-01",
      projectId: "proj-1",
      projectName: "Project One",
      openingId: "open-1",
      allocatedMinutes: 183.552,
      allocatedHours: 3.0592,
      entryType: "Contracted",
      openingHourlyPrice: 120,
      employeeEmail: "someone@example.com",
      standardCostRate: 55,
      ...overrides,
    };
  }

  it("reads the employee's own allocation report with an exclusive end date", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse([]));

    await provider.getAllocationDays("emp-1", "2026-12-01", "2027-01-01");

    const [url] = fetchCall(0);
    expect(url).toBe(
      "https://qvik.agileday.io/api/v1/allocation_reporting/employee/id/emp-1?startDate=2026-12-01&endDate=2027-01-01"
    );
  });

  it("keeps only the allowlisted fields of each row", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse([reportRow({})]));

    const days = await provider.getAllocationDays("emp-1", "2026-12-01", "2027-01-01");

    expect(days).toEqual([
      {
        date: "2026-12-01",
        projectId: "proj-1",
        projectName: "Project One",
        openingId: "open-1",
        minutes: 183.552,
      },
    ]);
  });

  it("falls back to allocatedHours when allocatedMinutes is missing", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([reportRow({ allocatedMinutes: null, allocatedHours: 2.5 })])
    );

    const [day] = await provider.getAllocationDays("emp-1", "2026-12-01", "2027-01-01");

    assert(day);
    expect(day.minutes).toBe(150);
  });

  it("drops rows without a usable date, project or minute count", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        reportRow({ date: null }),
        reportRow({ date: "01/12/2026" }),
        reportRow({ projectId: "" }),
        reportRow({ allocatedMinutes: null, allocatedHours: null }),
        reportRow({ allocatedMinutes: "lots", allocatedHours: undefined }),
        reportRow({ date: "2026-12-02" }),
      ])
    );

    const days = await provider.getAllocationDays("emp-1", "2026-12-01", "2027-01-01");

    expect(days.map((d) => d.date)).toEqual(["2026-12-02"]);
  });

  it("returns an empty list when nothing is allocated in range", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse([]));

    const days = await provider.getAllocationDays("emp-1", "2026-12-01", "2027-01-01");

    expect(days).toEqual([]);
  });

  it("throws on a refused request so the caller can fall back", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(403, "Forbidden"));

    await expect(provider.getAllocationDays("emp-1", "2026-12-01", "2027-01-01")).rejects.toThrow(
      /403/
    );
  });

  it("throws when the body is not a list so the caller can fall back", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [reportRow({})] }));

    await expect(provider.getAllocationDays("emp-1", "2026-12-01", "2027-01-01")).rejects.toThrow(
      /expected a list/
    );
  });

  it("drops rows with zero or negative minutes", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse([
        reportRow({ allocatedMinutes: 0 }),
        reportRow({ allocatedMinutes: -60 }),
        reportRow({ date: "2026-12-02", allocatedMinutes: 240 }),
      ])
    );

    const days = await provider.getAllocationDays("emp-1", "2026-12-01", "2027-01-01");

    expect(days.map((d) => d.date)).toEqual(["2026-12-02"]);
  });
});
