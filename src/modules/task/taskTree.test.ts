import { describe, it, expect } from "vitest";
import {
  taskDepth,
  canAddSubtask,
  descendantIds,
  positionBetween,
  MAX_TASK_DEPTH,
} from "@/src/modules/task/taskTree";
import type { Task } from "@/src/modules/task/types";

function task(id: string, parentTaskId: string | null = null): Task {
  return {
    id,
    title: id,
    description: null,
    status: "inbox",
    position: 0,
    dueDate: null,
    parentTaskId,
    recursWeekly: false,
    weekday: null,
    recurrenceTemplateId: null,
    occurrenceDate: null,
    completedAt: null,
    archivedAt: null,
    area: null,
    deletedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const tree: Task[] = [
  task("root"),
  task("child", "root"),
  task("grandchild", "child"),
];

describe("taskDepth", () => {
  it("counts the task itself and its ancestors (root = 1)", () => {
    expect(taskDepth(tree, "root")).toBe(1);
    expect(taskDepth(tree, "child")).toBe(2);
    expect(taskDepth(tree, "grandchild")).toBe(3);
  });

  it("returns 0 for an unknown id", () => {
    expect(taskDepth(tree, "missing")).toBe(0);
  });
});

describe("canAddSubtask", () => {
  it("permits subtasks until the max depth is reached", () => {
    expect(canAddSubtask(tree, "root")).toBe(true); // child would be level 2
    expect(canAddSubtask(tree, "child")).toBe(true); // grandchild would be level 3
    expect(canAddSubtask(tree, "grandchild")).toBe(false); // would be level 4
  });

  it("uses MAX_TASK_DEPTH as the boundary", () => {
    expect(MAX_TASK_DEPTH).toBe(3);
  });
});

describe("descendantIds", () => {
  it("returns the full subtree (children and grandchildren), excluding the task itself", () => {
    expect(descendantIds(tree, "root").sort()).toEqual(["child", "grandchild"]);
  });

  it("returns direct children only when there are no deeper descendants", () => {
    expect(descendantIds(tree, "child")).toEqual(["grandchild"]);
  });

  it("returns an empty array for a leaf", () => {
    expect(descendantIds(tree, "grandchild")).toEqual([]);
  });

  it("does not include siblings or unrelated tasks", () => {
    const forest: Task[] = [
      task("a"),
      task("a-child", "a"),
      task("b"),
      task("b-child", "b"),
    ];
    expect(descendantIds(forest, "a")).toEqual(["a-child"]);
  });
});

describe("positionBetween", () => {
  it("returns the midpoint between two neighbors", () => {
    expect(positionBetween(2, 4)).toBe(3);
  });

  it("drops before the first card when there is no card above", () => {
    expect(positionBetween(null, 4)).toBe(3);
  });

  it("drops after the last card when there is no card below", () => {
    expect(positionBetween(2, null)).toBe(3);
  });

  it("returns 0 for an empty column", () => {
    expect(positionBetween(null, null)).toBe(0);
  });
});
