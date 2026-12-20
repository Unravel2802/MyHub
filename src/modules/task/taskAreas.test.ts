import { describe, expect, it } from "vitest";
import { TASK_AREAS, taskArea } from "@/src/modules/task/taskAreas";
import { columns } from "@/src/modules/task/taskBoardConfig";

describe("TASK_AREAS", () => {
  it("has unique ids and hues", () => {
    expect(new Set(TASK_AREAS.map((area) => area.id)).size).toBe(
      TASK_AREAS.length,
    );
    expect(new Set(TASK_AREAS.map((area) => area.hue)).size).toBe(
      TASK_AREAS.length,
    );
  });

  // Colour means area. A hue that also named a column would mean two things.
  it("never reuses a status column's hue, or the overdue red", () => {
    const taken: (string | null)[] = columns.map((column) => column.accent);

    for (const area of TASK_AREAS) {
      expect(taken).not.toContain(area.hue);
      expect(area.hue).not.toBe("rose");
    }
  });
});

describe("taskArea", () => {
  it("resolves a known id and treats anything else as no area", () => {
    expect(taskArea("coursework")?.label).toBe("Coursework");
    expect(taskArea("retired")).toBeNull();
    expect(taskArea(null)).toBeNull();
    expect(taskArea(undefined)).toBeNull();
  });
});
