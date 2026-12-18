import { describe, it, expect } from "vitest";

import { mergeDescriptions } from "../descriptions";

describe("mergeDescriptions", () => {
  it("adds a new line in bullet format", () => {
    expect(mergeDescriptions("- Release planning", "Weekly sync")).toBe(
      "- Release planning\n- Weekly sync"
    );
  });

  it("starts a bullet list from an empty description", () => {
    expect(mergeDescriptions("", "Weekly sync")).toBe("- Weekly sync");
  });

  it("bullets plain existing lines", () => {
    expect(mergeDescriptions("Release planning", "Weekly sync")).toBe(
      "- Release planning\n- Weekly sync"
    );
  });

  it("leaves the description unchanged for a line that is already there", () => {
    expect(mergeDescriptions("- Weekly sync", "- Weekly sync")).toBe("- Weekly sync");
    expect(mergeDescriptions("Weekly sync", "Weekly sync")).toBe("Weekly sync");
  });

  it("ignores an empty incoming line", () => {
    expect(mergeDescriptions("- Keep", "")).toBe("- Keep");
  });
});
