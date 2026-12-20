import { describe, expect, it } from "vitest";
import {
  archiveItems,
  boardColumns,
  buildTaskIndex,
  defaultOpenDay,
  weekPlan,
  type TaskFilter,
} from "@/src/modules/task/taskViewModel";
import type { Task, TaskStatus } from "@/src/modules/task/types";

// Wed 2026-12-23. Its Monday-start week is 2026-12-21 .. 2026-12-27.
const TODAY = new Date("2026-12-23T09:00:00");
const WEEK = "2026-12-21";
const ALL: TaskFilter = { search: "", area: null };
const LAST_WEEK = new Date("2026-12-16T12:00:00").toISOString();
const THIS_WEEK = new Date("2026-12-22T12:00:00").toISOString();

function task(overrides: Partial<Task> & { id: string }): Task {
  return {
    title: overrides.id,
    description: null,
    status: "todo",
    area: null,
    position: 0,
    dueDate: null,
    parentTaskId: null,
    recursWeekly: false,
    weekday: null,
    recurrenceTemplateId: null,
    occurrenceDate: null,
    completedAt: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

const ids = (tasks: readonly Task[]) => tasks.map((item) => item.id);

function boardIds(tasks: Task[], filter: TaskFilter = ALL) {
  const columns = boardColumns(buildTaskIndex(tasks), filter, TODAY);
  return Object.fromEntries(
    Object.entries(columns).map(([status, items]) => [
      status,
      items.map((item) => item.task.id),
    ]),
  ) as Record<TaskStatus, string[]>;
}

function plan(tasks: Task[], filter: TaskFilter = ALL, week = WEEK) {
  return weekPlan(buildTaskIndex(tasks), filter, week, TODAY);
}

// { "2026-12-23": ["a"] }, leaving out empty days.
function dayIds(tasks: Task[], filter: TaskFilter = ALL, week = WEEK) {
  return Object.fromEntries(
    plan(tasks, filter, week)
      .days.filter((day) => day.tasks.length > 0)
      .map((day) => [day.date, ids(day.tasks)]),
  );
}

describe("buildTaskIndex", () => {
  it("links parents, orders children by position and measures depth", () => {
    const index = buildTaskIndex([
      task({ id: "leaf", parentTaskId: "late" }),
      task({ id: "late", parentTaskId: "root", position: 2 }),
      task({ id: "early", parentTaskId: "root", position: 1 }),
      task({ id: "root" }),
    ]);

    expect(ids(index.childrenOf("root"))).toEqual(["early", "late"]);
    expect(index.depthOf("root")).toBe(1);
    expect(index.depthOf("leaf")).toBe(3);
    expect(index.rootOf("leaf")?.id).toBe("root");
    expect(index.parentOf("leaf")?.id).toBe("late");
  });

  it("gives harmless answers for an unknown id", () => {
    const index = buildTaskIndex([]);

    expect(index.parentOf("gone")).toBeNull();
    expect(index.rootOf("gone")).toBeNull();
    expect(index.childrenOf("gone")).toEqual([]);
    expect(index.depthOf("gone")).toBe(0);
    expect(index.areaOf("gone")).toBeNull();
    expect(index.progressOf("gone")).toBeNull();
  });

  it("leaves deleted tasks out entirely", () => {
    const index = buildTaskIndex([
      task({ id: "root" }),
      task({ id: "gone", parentTaskId: "root", deletedAt: LAST_WEEK }),
    ]);

    expect(index.byId.has("gone")).toBe(false);
    expect(index.progressOf("root")).toBeNull();
  });

  it("inherits the area from the nearest ancestor that has one", () => {
    const index = buildTaskIndex([
      task({ id: "root", area: "coursework" }),
      task({ id: "child", parentTaskId: "root" }),
      task({ id: "grandchild", parentTaskId: "child" }),
    ]);

    expect(index.areaOf("grandchild")?.label).toBe("Coursework");
  });

  it("treats an area that left the catalog as no area", () => {
    const tasks = [task({ id: "root", area: "retired" })];

    expect(buildTaskIndex(tasks).areaOf("root")).toBeNull();
    expect(boardIds(tasks, { search: "", area: "none" }).todo).toEqual([
      "root",
    ]);
  });

  it("survives a parent cycle without losing a task", () => {
    const tasks = [
      task({ id: "a", parentTaskId: "b" }),
      task({ id: "b", parentTaskId: "a" }),
      task({ id: "self", parentTaskId: "self" }),
    ];
    const index = buildTaskIndex(tasks);

    expect(index.rootOf("a")?.id).toBe(index.rootOf("b")?.id);
    // One of a/b becomes the parent of the other; neither vanishes.
    expect(boardIds(tasks).todo).toHaveLength(2);
    expect(boardIds(tasks).todo).toContain("self");
  });

  it("handles thousands of tasks", () => {
    const tasks = Array.from({ length: 5000 }, (_, i) =>
      task({
        id: `t${i}`,
        parentTaskId: i % 5 === 0 ? null : `t${i - (i % 5)}`,
      }),
    );
    const index = buildTaskIndex(tasks);

    expect(index.byId.size).toBe(5000);
    expect(index.depthOf("t4999")).toBe(2);
    expect(index.progressOf("t4995")).toEqual({ done: 0, total: 4 });
    expect(boardIds(tasks).todo).toHaveLength(1000);
  });
});

describe("boardColumns", () => {
  it("shows one card per top-level task, in its own column", () => {
    const columns = boardIds([
      task({ id: "second", status: "inbox", position: 2 }),
      task({ id: "first", status: "inbox", position: 1 }),
      task({ id: "talk", status: "in_progress" }),
      task({ id: "todo", status: "todo", parentTaskId: "talk" }),
    ]);

    expect(columns).toEqual({
      inbox: ["first", "second"],
      todo: [],
      in_progress: ["talk"],
      done: [],
    });
  });

  it("keeps progress at 2/7 after the finished to-dos age out", () => {
    const tasks = [
      task({ id: "talk", status: "in_progress" }),
      ...Array.from({ length: 7 }, (_, i) =>
        task({
          id: `step-${i}`,
          parentTaskId: "talk",
          status: i < 2 ? "done" : "todo",
          completedAt: i < 2 ? LAST_WEEK : null,
        }),
      ),
    ];

    expect(buildTaskIndex(tasks).progressOf("talk")).toEqual({
      done: 2,
      total: 7,
    });
  });

  it("promotes a task whose parent is missing", () => {
    expect(
      boardIds([task({ id: "orphan", parentTaskId: "gone" })]).todo,
    ).toEqual(["orphan"]);
  });

  it("keeps finished subtasks hidden when their parent is archived", () => {
    const columns = boardIds([
      task({
        id: "talk",
        status: "done",
        completedAt: THIS_WEEK,
        archivedAt: THIS_WEEK,
      }),
      task({
        id: "step",
        parentTaskId: "talk",
        status: "done",
        completedAt: THIS_WEEK,
      }),
      task({
        id: "deep",
        parentTaskId: "step",
        status: "done",
        completedAt: THIS_WEEK,
      }),
    ]);

    expect(columns.done).toEqual([]);
  });

  it("still shows open work under an archived parent", () => {
    expect(
      boardIds([
        task({ id: "talk", status: "done", archivedAt: THIS_WEEK }),
        task({ id: "step", parentTaskId: "talk" }),
      ]).todo,
    ).toEqual(["step"]);
  });

  it("finds a card by a subtask's title and says which one", () => {
    const index = buildTaskIndex([
      task({ id: "talk", title: "Retrieval talk" }),
      task({ id: "step", title: "Study", parentTaskId: "talk" }),
      task({ id: "deep", title: "Finish BM25", parentTaskId: "step" }),
      task({ id: "other", title: "Laundry" }),
    ]);
    const search = (text: string) =>
      boardColumns(index, { search: text, area: null }, TODAY).todo;

    expect(search(" bm25 ")).toEqual([
      { task: index.byId.get("talk"), matchedSubtask: index.byId.get("deep") },
    ]);
    expect(search("retrieval")[0].matchedSubtask).toBeNull();
  });

  it("filters by area, including untagged", () => {
    const tasks = [
      task({ id: "course", area: "coursework" }),
      task({ id: "job", area: "job-search" }),
      task({ id: "plain" }),
    ];

    expect(boardIds(tasks, { search: "", area: "coursework" }).todo).toEqual([
      "course",
    ]);
    expect(boardIds(tasks, { search: "", area: "none" }).todo).toEqual([
      "plain",
    ]);
  });
});

describe("weekPlan", () => {
  it("covers Monday to Sunday and nothing outside", () => {
    const tasks = [
      task({ id: "before", dueDate: "2026-12-20" }),
      task({ id: "monday", dueDate: "2026-12-21" }),
      task({ id: "sunday", dueDate: "2026-12-27" }),
      task({ id: "after", dueDate: "2026-12-28" }),
    ];

    expect(dayIds(tasks)).toEqual({
      "2026-12-21": ["monday"],
      "2026-12-27": ["sunday"],
    });
    // Any day of the week resolves to the same Monday, Sunday included.
    expect(plan(tasks, ALL, "2026-12-27").days[0].date).toBe("2026-12-21");
  });

  it.each([
    {
      name: "hides a parent due the same day as a subtask",
      parentDue: "2026-12-27",
      childDue: "2026-12-27",
      expected: { "2026-12-27": ["child"] },
    },
    {
      name: "keeps a parent whose deadline is later than its subtasks",
      parentDue: "2026-12-25",
      childDue: "2026-12-23",
      expected: { "2026-12-23": ["child"], "2026-12-25": ["parent"] },
    },
    {
      name: "hides an undated parent with a dated subtask",
      parentDue: null,
      childDue: "2026-12-23",
      expected: { "2026-12-23": ["child"] },
    },
    {
      name: "shows a dated parent for its undated subtask",
      parentDue: "2026-12-25",
      childDue: null,
      expected: { "2026-12-25": ["parent"] },
    },
  ])("$name", ({ parentDue, childDue, expected }) => {
    const tasks = [
      task({ id: "parent", dueDate: parentDue }),
      task({ id: "child", parentTaskId: "parent", dueDate: childDue }),
    ];

    expect(dayIds(tasks)).toEqual(expected);
    expect(plan(tasks).unscheduled).toEqual([]);
  });

  it("doesn't pop a parent into view when its covering subtask is ticked", () => {
    const tasks = [
      task({ id: "talk", dueDate: "2026-12-27" }),
      task({ id: "early", parentTaskId: "talk", dueDate: "2026-12-24" }),
      task({
        id: "last",
        parentTaskId: "talk",
        dueDate: "2026-12-27",
        status: "done",
        completedAt: THIS_WEEK,
      }),
    ];

    expect(dayIds(tasks)).toEqual({
      "2026-12-24": ["early"],
      "2026-12-27": ["last"],
    });
  });

  it("shows a parent reopened after every subtask was finished", () => {
    const tasks = [
      task({ id: "talk", dueDate: "2026-12-27" }),
      task({
        id: "only",
        parentTaskId: "talk",
        dueDate: "2026-12-27",
        status: "done",
        completedAt: THIS_WEEK,
      }),
    ];

    expect(dayIds(tasks)).toEqual({ "2026-12-27": ["talk", "only"] });
  });

  it("keeps finished tasks on their day in past weeks", () => {
    const tasks = [
      task({
        id: "done",
        dueDate: "2026-12-15",
        status: "done",
        completedAt: LAST_WEEK,
      }),
    ];

    expect(dayIds(tasks, ALL, "2026-12-14")).toEqual({
      "2026-12-15": ["done"],
    });
  });

  it("leaves out manually archived tasks, which can't cover a parent either", () => {
    const tasks = [
      task({ id: "parent", dueDate: "2026-12-23" }),
      task({
        id: "child",
        parentTaskId: "parent",
        dueDate: "2026-12-24",
        archivedAt: THIS_WEEK,
      }),
      task({ id: "open-step", parentTaskId: "parent" }),
    ];

    expect(dayIds(tasks)).toEqual({ "2026-12-23": ["parent"] });
  });

  it("lists overdue work oldest first, in the current week only", () => {
    const tasks = [
      task({ id: "newer", dueDate: "2026-12-18" }),
      task({ id: "older", dueDate: "2026-12-10" }),
      task({ id: "finished", dueDate: "2026-12-11", status: "done" }),
      task({ id: "next-week", dueDate: "2026-12-29" }),
    ];

    expect(ids(plan(tasks).overdue)).toEqual(["older", "newer"]);
    expect(plan(tasks, ALL, "2026-12-28").overdue).toEqual([]);
  });

  it("lists each piece of undated work once", () => {
    const tasks = [
      task({ id: "loose", position: 1 }),
      task({ id: "finished", status: "done" }),
      // Represented by "loose".
      task({ id: "loose-step", parentTaskId: "loose" }),
      // Its parent is covered by "dated", so nothing else would show it.
      task({ id: "covered", position: 2 }),
      task({ id: "dated", parentTaskId: "covered", dueDate: "2026-12-23" }),
      task({ id: "undated", parentTaskId: "covered" }),
    ];

    expect(ids(plan(tasks).unscheduled)).toEqual(["loose", "undated"]);
  });

  it("orders a day by open first, then parent, then position", () => {
    const dueDate = "2026-12-23";
    const done = { status: "done", completedAt: THIS_WEEK } as const;
    const tasks = [
      task({ id: "finished", dueDate, position: 0, ...done }),
      task({ id: "b", position: 2, dueDate: "2026-12-30" }),
      task({ id: "a", position: 1, dueDate: "2026-12-30" }),
      task({ id: "b1", parentTaskId: "b", dueDate, position: 1 }),
      task({ id: "a2", parentTaskId: "a", dueDate, position: 9 }),
      task({ id: "a1", parentTaskId: "a", dueDate, position: 5 }),
      task({ id: "alone", dueDate, position: 99 }),
    ];
    const day = plan(tasks).days[2];

    expect(ids(day.tasks)).toEqual(["alone", "a1", "a2", "b1", "finished"]);
    expect(day.openCount).toBe(4);
  });

  it("searches by a parent's title as well as the task's own", () => {
    const tasks = [
      task({ id: "talk", title: "Retrieval talk" }),
      task({ id: "step", parentTaskId: "talk", dueDate: "2026-12-23" }),
      task({ id: "other", dueDate: "2026-12-23" }),
    ];

    expect(dayIds(tasks, { search: "RETRIEVAL", area: null })).toEqual({
      "2026-12-23": ["step"],
    });
  });

  it("finds an undated subtask whose parent the search filters out", () => {
    const tasks = [
      task({ id: "talk", title: "Talk" }),
      task({ id: "step", title: "Read slab.hpp", parentTaskId: "talk" }),
    ];

    expect(
      ids(plan(tasks, { search: "slab", area: null }).unscheduled),
    ).toEqual(["step"]);
  });

  it("filters subtasks by the area they inherit", () => {
    const tasks = [
      task({ id: "talk", area: "learning" }),
      task({ id: "step", parentTaskId: "talk", dueDate: "2026-12-23" }),
      task({ id: "chore", area: "personal", dueDate: "2026-12-23" }),
    ];

    expect(dayIds(tasks, { search: "", area: "learning" })).toEqual({
      "2026-12-23": ["step"],
    });
  });
});

describe("defaultOpenDay", () => {
  it("opens today in the current week, even when it's empty", () => {
    const tasks = [task({ id: "monday", dueDate: "2026-12-21" })];

    expect(defaultOpenDay(plan(tasks), TODAY)).toBe("2026-12-23");
  });

  it("opens the first day with open work in another week, else Monday", () => {
    const tasks = [
      task({ id: "done", dueDate: "2026-12-28", status: "done" }),
      task({ id: "open", dueDate: "2026-12-31" }),
    ];

    expect(defaultOpenDay(plan(tasks, ALL, "2026-12-28"), TODAY)).toBe(
      "2026-12-31",
    );
    expect(defaultOpenDay(plan([], ALL, "2026-12-28"), TODAY)).toBe(
      "2026-12-28",
    );
  });
});

describe("archiveItems", () => {
  const aged = { status: "done", completedAt: LAST_WEEK } as const;

  it("leaves out aged subtasks while their parent is on the board", () => {
    const tasks = [
      task({ id: "talk", status: "in_progress" }),
      task({ id: "step", parentTaskId: "talk", ...aged }),
      task({ id: "standalone", ...aged }),
    ];

    expect(ids(archiveItems(buildTaskIndex(tasks), TODAY))).toEqual([
      "standalone",
    ]);
  });

  it("keeps a subtask you archived by hand, so it can be reopened", () => {
    const tasks = [
      task({ id: "talk", status: "in_progress" }),
      task({
        id: "step",
        parentTaskId: "talk",
        archivedAt: THIS_WEEK,
        ...aged,
      }),
    ];

    expect(ids(archiveItems(buildTaskIndex(tasks), TODAY))).toEqual(["step"]);
  });

  it("lists subtasks once their parent has aged out too", () => {
    const tasks = [
      task({ id: "talk", ...aged }),
      task({ id: "step", parentTaskId: "talk", ...aged }),
    ];

    expect(ids(archiveItems(buildTaskIndex(tasks), TODAY)).sort()).toEqual([
      "step",
      "talk",
    ]);
  });
});
