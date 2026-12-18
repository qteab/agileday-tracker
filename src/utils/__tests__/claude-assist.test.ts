import { describe, it, expect } from "vitest";

import type { Project, TimeEntry } from "../../api/types";
import {
  DEFAULT_ASSIST_SETTINGS,
  ENTRIES_SCHEMA,
  TIMER_SCHEMA,
  allowedTools,
  applyAdditions,
  buildEntriesPrompt,
  descriptionItems,
  draftAdditions,
  draftsFromSuggestions,
  pendingChanges,
  buildTimerPrompt,
  defaultAllowedTools,
  isReadOnlyTool,
  nextTimerRunAt,
  parseEntriesResult,
  parseRunOutput,
  parseTimerResult,
  formatLocalWork,
  type LocalWork,
  applyTimerSuggestion,
  mergeTimerResult,
  emptyTimerReason,
  selectEditableEntries,
  type Drafts,
  type EntryDraft,
  type PromptEntry,
  type TimerPromptInput,
} from "../claude-assist";

const timerInput: TimerPromptInput = {
  customerName: "DHL",
  projectName: "DHL - PIL",
  taskName: "Development",
  description: "Release planning",
  startTime: "2026-12-14T08:00:00.000Z",
  startTimeLocal: "09:00",
  nowLocal: "2026-12-14 10:30",
  previousRunLocal: null,
  pastDate: null,
  waitingLines: [],
};

function entry(overrides: Partial<TimeEntry> = {}): TimeEntry {
  return {
    id: "e1",
    description: "- Release planning",
    projectId: "p1",
    date: "2026-12-14",
    startTime: "2026-12-14T08:00:00Z",
    minutes: 90,
    status: "SAVED",
    syncStatus: "synced",
    ...overrides,
  };
}

describe("allowlist", () => {
  it("covers read tools of each connector under claude.ai naming", () => {
    const tools = defaultAllowedTools();
    expect(tools).toContain("mcp__claude_ai_Granola__search_meetings");
    expect(tools).toContain("mcp__claude_ai_Google_Calendar__list_events");
    expect(tools).toContain("mcp__claude_ai_Linear__list_issues");
    expect(tools).toContain("mcp__claude_ai_ClickUp__clickup_filter_tasks");
  });

  it("contains only read-only tools", () => {
    const notReadOnly = defaultAllowedTools().filter((tool) => !isReadOnlyTool(tool));
    expect(notReadOnly).toEqual([]);
  });

  it("adds the user's extra tools without duplicates", () => {
    const tools = allowedTools({
      ...DEFAULT_ASSIST_SETTINGS,
      extraAllowedTools: ["mcp__x__get_thing", "mcp__claude_ai_Linear__list_issues"],
    });
    expect(tools).toContain("mcp__x__get_thing");
    expect(tools.filter((t) => t === "mcp__claude_ai_Linear__list_issues")).toHaveLength(1);
  });

  it("classifies tools by verb", () => {
    expect(isReadOnlyTool("mcp__claude_ai_Linear__get_issue")).toBe(true);
    expect(isReadOnlyTool("mcp__claude_ai_ClickUp__clickup_search")).toBe(true);
    expect(isReadOnlyTool("mcp__claude_ai_Linear__save_issue")).toBe(false);
    expect(isReadOnlyTool("mcp__claude_ai_ClickUp__clickup_create_task")).toBe(false);
    expect(isReadOnlyTool("mcp__claude_ai_Granola__update_private_notes")).toBe(false);
    expect(isReadOnlyTool("Bash")).toBe(false);
  });
});

describe("buildTimerPrompt", () => {
  it("scopes the search to the customer and today", () => {
    const p = buildTimerPrompt(timerInput, "");
    expect(p).toContain('customer "DHL"');
    expect(p).toContain("Find what I did for DHL today, from the start of the day until now");
    expect(p).not.toContain("from 09:00");
    expect(p).toContain("Meetings with DHL");
    expect(p).toContain("Linear and ClickUp tasks belonging to DHL");
    expect(p).toContain('Current description: "Release planning"');
    expect(p).toContain("Never create, change or comment on anything");
    expect(p).toContain("one entry per customer per day");
    expect(p).toContain("update that line instead of adding a new one");
    expect(p).not.toContain("My own instructions");
  });

  it("includes custom instructions and the previous run", () => {
    const p = buildTimerPrompt(
      { ...timerInput, previousRunLocal: "10:00" },
      "  Write in Swedish.\nDHL = Linear team PIL  "
    );
    expect(p).toContain(
      "My own instructions (follow them):\nWrite in Swedish.\nDHL = Linear team PIL"
    );
    expect(p).toContain("last checked at 10:00; only look for what happened after that");
  });

  it("asks for brief items that keep the ticket ID", () => {
    const p = buildTimerPrompt(timerInput, "");
    expect(p).toContain("at most 8 words after the ticket ID");
    expect(p).toContain("Start with the ticket ID");
  });

  it("adds local work as a source only when there is some", () => {
    const p = buildTimerPrompt(timerInput, "", "Git commits:\n- repo 10:00: ENG-1 fix");
    expect(p).toContain("3. My local work below");
    expect(p).toContain("My local work today:\nGit commits:\n- repo 10:00: ENG-1 fix");
    expect(buildTimerPrompt(timerInput, "")).not.toContain("local work");
  });

  it("falls back to the project when the customer is unknown", () => {
    expect(buildTimerPrompt({ ...timerInput, customerName: null }, "")).toContain(
      'customer "project DHL - PIL"'
    );
  });

  it("lists suggestions still waiting so Claude updates them instead of repeating them", () => {
    const p = buildTimerPrompt(
      { ...timerInput, waitingLines: ["PIL-9 alert thresholds", "PIL-7 import retry merged"] },
      ""
    );
    expect(p).toContain(
      "Suggested earlier, not applied yet (treat these like lines of the description):\n- PIL-9 alert thresholds\n- PIL-7 import retry merged"
    );
    expect(buildTimerPrompt(timerInput, "")).not.toContain("Suggested earlier");
  });

  it("describes a stopped entry from today without a timer", () => {
    const p = buildTimerPrompt({ ...timerInput, startTime: null, startTimeLocal: null }, "");
    expect(p).toContain("You add to the description of today's entry in my time tracker");
    expect(p).not.toContain("timer is running");
    expect(p).toContain('Entry: customer "DHL", project "DHL - PIL", task "Development".');
    expect(p).toContain("Find what I did for DHL today, from the start of the day until now");
  });

  it("looks at the entry's own day for a past entry", () => {
    const p = buildTimerPrompt(
      { ...timerInput, startTime: null, startTimeLocal: null, pastDate: "2026-12-11" },
      "",
      "Git commits:\n- repo 10:00: ENG-1 fix"
    );
    expect(p).toContain("You add to the description of my entry for 2026-12-11");
    expect(p).toContain("Find what I did for DHL on 2026-12-11.");
    expect(p).toContain("Meetings with DHL on 2026-12-11");
    expect(p).toContain("commented on or moved on 2026-12-11");
    expect(p).toContain("My local work on 2026-12-11:\nGit commits:");
    expect(p).not.toContain("today");
  });
});

describe("formatLocalWork", () => {
  const work: LocalWork = {
    home: "/Users/me",
    sessions: [
      {
        title: "ENG-117 Assessment revision inactive dates",
        cwd: "/Users/me/work/bvb-phoenix",
        branch: "main",
        lastPrompt: "Shorten   the PR\ndescription",
        lastActiveMs: 2,
      },
      { title: null, cwd: null, branch: null, lastPrompt: null, lastActiveMs: 1 },
    ],
    commits: [
      { repo: "bvb-phoenix", commits: [{ atMs: 3, subject: "ENG-117 keep inactive dates" }] },
    ],
  };
  const time = (ms: number) => `t${ms}`;

  it("lists sessions and commits briefly", () => {
    expect(formatLocalWork(work, time)).toBe(
      [
        "Claude Code sessions:",
        '- "ENG-117 Assessment revision inactive dates" in ~/work/bvb-phoenix, last active t2. Last ask: "Shorten the PR description"',
        "Git commits:",
        "- bvb-phoenix t3: ENG-117 keep inactive dates",
      ].join("\n")
    );
  });

  it("is empty without any local work", () => {
    expect(formatLocalWork(null, time)).toBe("");
    expect(formatLocalWork({ home: "", sessions: [], commits: [] }, time)).toBe("");
  });
});

describe("buildEntriesPrompt", () => {
  const entries: PromptEntry[] = [
    {
      id: "a",
      date: "2026-12-14",
      customerName: "DHL",
      projectName: "DHL - PIL",
      taskName: "Development",
      minutes: 150,
      description: "- Release planning\n- Bug fixes",
    },
    {
      id: "b",
      date: "2026-12-15",
      customerName: "Acme",
      projectName: "Acme Web",
      taskName: null,
      minutes: 60,
      description: "",
    },
  ];

  it("lists entries with ids, customers and current descriptions", () => {
    const p = buildEntriesPrompt(entries, "this week", "Use ticket IDs");
    expect(p).toContain(
      'id a | 2026-12-14 | customer "DHL" | project "DHL - PIL" | task "Development" | 2.5h | description: - Release planning / - Bug fixes'
    );
    expect(p).toContain('id b | 2026-12-15 | customer "Acme"');
    expect(p).toContain("description: (empty)");
    expect(p).toContain("Search once for the whole range (2026-12-14 to 2026-12-15)");
    expect(p).toContain("Use ticket IDs");
    expect(p).toContain("one entry per customer per day");
    expect(p).toContain("Only add. Never repeat, reword or replace");
  });

  it("adds local work as a source only when there is some", () => {
    const p = buildEntriesPrompt(
      entries,
      "this week",
      "",
      "Git commits:\n- repo 2026-12-14 10:00: ENG-1 fix"
    );
    expect(p).toContain("3. My local work below");
    expect(p).toContain("My local work in that period:\nGit commits:");
    expect(buildEntriesPrompt(entries, "this week", "")).not.toContain("local work");
  });

  it("asks for brief items that keep the ticket ID", () => {
    const p = buildEntriesPrompt(entries, "this week", "");
    expect(p).toContain("at most 8 words after the ticket ID");
    expect(p).toContain("Start with the ticket ID");
  });
});

describe("selectEditableEntries", () => {
  const projects: Project[] = [
    { id: "p1", name: "DHL", color: "#000", projectType: "EXTERNAL" },
    { id: "vac", name: "Vacation", color: "#000", projectType: "ABSENCE" },
  ];

  it("keeps editable work entries in range", () => {
    const list = [
      entry({ id: "ok" }),
      entry({ id: "old", date: "2026-12-01" }),
      entry({ id: "submitted", status: "SUBMITTED" }),
      entry({ id: "approved", status: "APPROVED" }),
      entry({ id: "summary-p1-2026-12-14" }),
      entry({ id: "vacation", projectId: "vac" }),
      entry({ id: "idle", projectType: "IDLE" }),
      entry({ id: "change", status: "CHANGE_REQUESTED" }),
    ];
    const lock = { autoSubmit: false, now: new Date("2026-12-14T12:00:00") };
    expect(
      selectEditableEntries(list, projects, "2026-12-14", "2026-12-20", lock).map((e) => e.id)
    ).toEqual(["ok", "change"]);
  });

  it("keeps this week's submitted entries when auto-submit is on", () => {
    const list = [
      entry({ id: "submitted", status: "SUBMITTED" }),
      entry({ id: "approved", status: "APPROVED" }),
    ];
    const lock = { autoSubmit: true, now: new Date("2026-12-14T12:00:00") };
    expect(
      selectEditableEntries(list, projects, "2026-12-14", "2026-12-20", lock).map((e) => e.id)
    ).toEqual(["submitted"]);
  });
});

describe("parseRunOutput", () => {
  it("reads structured output, cost and blocked tools", () => {
    const out = parseRunOutput(
      JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "{}",
        structured_output: { changed: false },
        total_cost_usd: 0.042,
        permission_denials: [
          { tool_name: "mcp__claude_ai_Linear__list_issues", tool_use_id: "1", tool_input: {} },
          { tool_name: "mcp__claude_ai_Linear__list_issues", tool_use_id: "2", tool_input: {} },
        ],
      })
    );
    expect(out.isError).toBe(false);
    expect(out.structured).toEqual({ changed: false });
    expect(out.costUsd).toBe(0.042);
    expect(out.deniedTools).toEqual(["mcp__claude_ai_Linear__list_issues"]);
  });

  it("explains budget stops and other errors", () => {
    const budget = parseRunOutput(
      JSON.stringify({ subtype: "error_max_budget_usd", is_error: true, total_cost_usd: 0.51 })
    );
    expect(budget.isError).toBe(true);
    expect(budget.error).toContain("spending cap");
    expect(parseRunOutput("not json").error).toContain("isn't JSON");
    const noStructured = parseRunOutput(JSON.stringify({ subtype: "success", is_error: false }));
    expect(noStructured.isError).toBe(true);
  });
});

describe("emptyTimerReason", () => {
  it("says when everything Claude found is already in the description", () => {
    expect(
      emptyTimerReason({ add: ["Weekly sync"], note: "", sources: [] }, "- Weekly sync", [])
    ).toBe("Already in the description: Weekly sync");
  });

  it("uses Claude's note when it found nothing", () => {
    expect(
      emptyTimerReason(
        { add: [], note: "  No DHL meetings or tasks since 09:12. ", sources: [] },
        "",
        []
      )
    ).toBe("No DHL meetings or tasks since 09:12.");
  });

  it("points to blocked tools when there's no note", () => {
    expect(
      emptyTimerReason({ add: [], note: "", sources: [] }, "", ["mcp__linear__list_issues"])
    ).toBe("Claude was blocked from mcp__linear__list_issues. Allow it in Settings → Claude.");
  });

  it("falls back to a plain message", () => {
    expect(emptyTimerReason({ add: [], sources: [] }, "", [])).toBe(
      "Claude found nothing new to add."
    );
    expect(emptyTimerReason(null, "", [])).toBe("Claude found nothing new to add.");
  });
});

describe("parseTimerResult", () => {
  it("keeps new, cleaned items as separate lines", () => {
    expect(
      parseTimerResult(
        {
          add: [" - Weekly sync with DHL. ", "release planning", "LIN-123  checkout fix", 3],
          sources: ["Meeting: DHL sync", 3],
        },
        "Release planning"
      )
    ).toEqual({
      lines: ["Weekly sync with DHL", "LIN-123 checkout fix"],
      updates: [],
      sources: ["Meeting: DHL sync"],
    });
  });

  it("turns Claude's updates into edits of existing lines", () => {
    expect(
      parseTimerResult(
        {
          add: [],
          update: [
            { line: "eng-1050 reminder fix ready to merge", to: "ENG-1050 reminder fix merged" },
          ],
          sources: [],
        },
        "- ENG-1050 reminder fix ready to merge\n- ENG-1142 lost access"
      )
    ).toEqual({
      lines: [],
      updates: [
        { from: "ENG-1050 reminder fix ready to merge", to: "ENG-1050 reminder fix merged" },
      ],
      sources: [],
    });
  });

  it("edits the line with the same ticket ID instead of adding another", () => {
    expect(
      parseTimerResult(
        {
          add: ["ENG-1050 invitation reminder fix completed", "ENG-601 batch export fix"],
          sources: [],
        },
        "- ENG-1050 reminder fix ready to merge"
      )
    ).toEqual({
      lines: ["ENG-601 batch export fix"],
      updates: [
        {
          from: "ENG-1050 reminder fix ready to merge",
          to: "ENG-1050 invitation reminder fix completed",
        },
      ],
      sources: [],
    });
  });

  it("adds an update whose line no longer exists, and drops no-op updates", () => {
    expect(
      parseTimerResult(
        {
          add: [],
          update: [
            { line: "Gone line", to: "Weekly sync" },
            { line: "Release planning", to: "release planning" },
          ],
          sources: [],
        },
        "Release planning"
      )
    ).toEqual({ lines: ["Weekly sync"], updates: [], sources: [] });
  });

  it("returns null when nothing new is found", () => {
    expect(parseTimerResult({ add: [], sources: [] }, "")).toBeNull();
    expect(parseTimerResult({ add: ["Same thing"], sources: [] }, "did same  THING")).toBeNull();
    expect(parseTimerResult({ add: ["  ", "a".repeat(201)], sources: [] }, "")).toBeNull();
    expect(parseTimerResult({ changed: true, description: "old shape" }, "")).toBeNull();
    expect(parseTimerResult(null, "")).toBeNull();
  });

  it("caps the number of items", () => {
    const r = parseTimerResult({ add: ["a", "b", "c", "d"], sources: [] }, "");
    expect(r?.lines).toEqual(["a", "b", "c"]);
  });
});

describe("parseEntriesResult", () => {
  const entries = [
    { id: "a", description: "- Release planning\n- Bug fixes" },
    { id: "b", description: "" },
  ];

  it("keeps new items for known entries only", () => {
    const result = parseEntriesResult(
      {
        suggestions: [
          {
            entryId: "a",
            add: ["- Weekly sync with DHL", "release planning", "  "],
            sources: ["Meeting"],
          },
          { entryId: "b", add: ["Checkout redesign (ACME-12)"], sources: ["ACME-12"] },
          { entryId: "unknown", add: ["Something"], sources: [] },
          { entryId: "b", add: ["Checkout redesign (ACME-12)", "Deploy"], sources: ["ACME-13"] },
        ],
      },
      entries
    );
    expect(result).toEqual([
      { entryId: "a", add: ["Weekly sync with DHL"], sources: ["Meeting"] },
      {
        entryId: "b",
        add: ["Checkout redesign (ACME-12)", "Deploy"],
        sources: ["ACME-12", "ACME-13"],
      },
    ]);
  });

  it("drops suggestions with nothing new and caps items", () => {
    const result = parseEntriesResult(
      {
        suggestions: [
          { entryId: "a", add: ["Bug fixes"], sources: [] },
          { entryId: "b", add: ["1", "2", "3", "4", "5", "6", "x".repeat(201)], sources: [] },
        ],
      },
      entries
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.add).toEqual(["1", "2", "3", "4", "5"]);
  });
});

describe("mergeTimerResult", () => {
  const description = "- Release planning\n- PIL-7 import retry in review";
  const waiting = {
    lines: ["PIL-9 alert thresholds"],
    updates: [{ from: "PIL-7 import retry in review", to: "PIL-7 import retry merged" }],
    sources: ["PIL-9"],
  };

  it("adds a new line to the waiting suggestion and keeps what was there", () => {
    const merged = mergeTimerResult(
      { add: ["Weekly sync with DHL"], update: [], sources: ["Meeting: DHL weekly sync"] },
      description,
      waiting
    );
    expect(merged).toEqual({
      lines: ["PIL-9 alert thresholds", "Weekly sync with DHL"],
      updates: waiting.updates,
      sources: ["PIL-9", "Meeting: DHL weekly sync"],
    });
  });

  it("brings nothing new when Claude repeats what is already waiting", () => {
    expect(
      mergeTimerResult(
        { add: ["PIL-9 alert thresholds", "PIL-7 import retry merged"], update: [], sources: [] },
        description,
        waiting
      )
    ).toBeNull();
  });

  it("rewords a waiting line in place when there is news on its ticket", () => {
    const merged = mergeTimerResult(
      { add: ["PIL-9 alert thresholds deployed"], update: [], sources: [] },
      description,
      waiting
    );
    expect(merged?.lines).toEqual(["PIL-9 alert thresholds deployed"]);
    expect(merged?.updates).toEqual(waiting.updates);
  });

  it("replaces a waiting rewording of a description line with the newer one", () => {
    const merged = mergeTimerResult(
      {
        add: [],
        update: [{ line: "PIL-7 import retry merged", to: "PIL-7 import retry released" }],
        sources: [],
      },
      description,
      waiting
    );
    expect(merged?.updates).toEqual([
      { from: "PIL-7 import retry in review", to: "PIL-7 import retry released" },
    ]);
    expect(merged?.lines).toEqual(waiting.lines);
  });
});

describe("applyTimerSuggestion", () => {
  it("rewrites updated lines in place and appends new ones", () => {
    expect(
      applyTimerSuggestion("- ENG-1050 ready to merge\n- ENG-1142 lost access", {
        updates: [{ from: "ENG-1050 ready to merge", to: "ENG-1050 merged" }],
        lines: ["ENG-601 batch export fix"],
      })
    ).toBe("- ENG-1050 merged\n- ENG-1142 lost access\n- ENG-601 batch export fix");
  });

  it("appends an update whose line was changed meanwhile", () => {
    expect(
      applyTimerSuggestion("- Something else", {
        updates: [{ from: "ENG-1050 ready to merge", to: "ENG-1050 merged" }],
        lines: [],
      })
    ).toBe("- Something else\n- ENG-1050 merged");
  });
});

describe("applyAdditions", () => {
  it("adds items in the app's bullet format", () => {
    expect(applyAdditions("Release planning", ["Weekly sync"])).toBe(
      "- Release planning\n- Weekly sync"
    );
    expect(applyAdditions("", ["A", "B"])).toBe("- A\n- B");
  });
});

function draftFor(drafts: Drafts, entryId: string): EntryDraft {
  const draft = drafts[entryId];
  if (!draft) throw new Error(`No draft for ${entryId}`);
  return draft;
}

describe("drafts", () => {
  const suggestions = [
    { entryId: "a", add: ["Weekly sync", "Deploy"], sources: ["Meeting"] },
    { entryId: "b", add: ["Checkout"], sources: [] },
  ];

  it("start selected with Claude's lines", () => {
    const drafts = draftsFromSuggestions(suggestions);
    expect(drafts["a"]).toEqual({
      entryId: "a",
      lines: ["Weekly sync", "Deploy"],
      selected: true,
      sources: ["Meeting"],
    });
    // Editing a draft doesn't touch the suggestion
    draftFor(drafts, "a").lines[0] = "Edited";
    expect(suggestions[0]?.add[0]).toBe("Weekly sync");
  });

  it("add only edited, non-empty lines that aren't there yet", () => {
    const draft = {
      entryId: "a",
      lines: ["- Weekly sync with DHL ", "", "Release planning", "weekly sync with dhl", "New"],
      selected: true,
      sources: [],
    };
    expect(draftAdditions("- Release planning\n- Bug fixes", draft)).toEqual([
      "Weekly sync with DHL",
      "New",
    ]);
  });

  it("collect changes for selected drafts only", () => {
    const drafts = draftsFromSuggestions(suggestions);
    draftFor(drafts, "b").selected = false;
    draftFor(drafts, "a").lines = ["Weekly sync", ""];
    const entries = [
      { id: "a", description: "- Release planning" },
      { id: "b", description: "" },
      { id: "c", description: "" },
    ];
    expect(pendingChanges(drafts, entries)).toEqual([{ entryId: "a", add: ["Weekly sync"] }]);
    draftFor(drafts, "a").lines = ["release planning"];
    expect(pendingChanges(drafts, entries)).toEqual([]);
  });

  it("split descriptions into items for display", () => {
    expect(descriptionItems("- A\n\n  - B  \nC")).toEqual(["A", "B", "C"]);
    expect(descriptionItems("")).toEqual([]);
  });
});

describe("nextTimerRunAt", () => {
  const start = 1_000_000;
  const min = 60_000;
  it("runs one interval after start, then after each run", () => {
    expect(nextTimerRunAt(start, 30, null, 0)).toBe(start + 30 * min);
    expect(nextTimerRunAt(start, 30, start + 31 * min, 0)).toBe(start + 61 * min);
  });

  it("backs off after empty runs, up to 4x", () => {
    const last = start + 30 * min;
    expect(nextTimerRunAt(start, 30, last, 1)).toBe(last + 60 * min);
    expect(nextTimerRunAt(start, 30, last, 2)).toBe(last + 120 * min);
    expect(nextTimerRunAt(start, 30, last, 7)).toBe(last + 120 * min);
  });
});

describe("schemas", () => {
  it("require the fields the parsers read", () => {
    expect(TIMER_SCHEMA.required).toEqual(["add", "update", "sources", "note"]);
    expect(ENTRIES_SCHEMA.properties.suggestions.items.required).toEqual([
      "entryId",
      "add",
      "sources",
    ]);
  });
});
