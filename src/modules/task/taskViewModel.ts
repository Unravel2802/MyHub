import { addDays, format, parseISO, startOfWeek } from "date-fns";
import {
  archivedTasks,
  isArchived,
  weekStartKey,
} from "@/src/modules/task/taskArchive";
import {
  taskArea,
  type TaskArea,
  type TaskAreaId,
} from "@/src/modules/task/taskAreas";
import type { Task, TaskStatus } from "@/src/modules/task/types";

// The shared core behind the Board and Week views (docs/handoff/task-views.md).
// Pure: no React, no Supabase. Views group and lay out what this returns; they
// do not filter, count or nest tasks themselves, or the two would drift apart.
//
// Always build the index from the store's FULL task list, never from
// taskArchive's boardTasks(). Finished subtasks age off the board on Monday, so
// an index built from the filtered list would take a parent from 2/7 to 0/5.

export interface TaskIndex {
  byId: ReadonlyMap<string, Task>;
  // Null for a top-level task, and for one whose parent is not in the list.
  parentOf(id: string): Task | null;
  // Direct children, by position.
  childrenOf(id: string): readonly Task[];
  // Root = 1. 0 for an unknown id.
  depthOf(id: string): number;
  rootOf(id: string): Task | null;
  // The nearest of the task itself and its ancestors that has a known area.
  areaOf(id: string): TaskArea | null;
  // Direct children only. Null when there are none.
  progressOf(id: string): { done: number; total: number } | null;
}

export interface TaskFilter {
  search: string;
  // "none" = only untagged tasks; null = every area.
  area: TaskAreaId | "none" | null;
}

export interface BoardItem {
  task: Task;
  // Set when only a descendant matched the search, so the card can say why it
  // is there.
  matchedSubtask: Task | null;
}

export interface WeekDay {
  date: string;
  tasks: Task[];
  openCount: number;
}

export interface WeekPlan {
  days: WeekDay[];
  overdue: Task[];
  unscheduled: Task[];
}

const NO_TASKS: readonly Task[] = [];

function byPosition(left: Task, right: Task): number {
  return left.position - right.position || left.id.localeCompare(right.id);
}

// One pass for the links and one for depth, so this stays linear. Calling
// taskTree's taskDepth per task rebuilds a Map of every task each time.
export function buildTaskIndex(tasks: Task[]): TaskIndex {
  const live = tasks.filter((task) => !task.deletedAt);
  const byId = new Map(live.map((task) => [task.id, task]));
  const parentId = new Map<string, string>();
  for (const task of live) {
    if (task.parentTaskId && byId.has(task.parentTaskId)) {
      parentId.set(task.id, task.parentTaskId);
    }
  }

  // Walk up from each task to the first ancestor already measured, then unwind.
  // Meeting a task already on the current path means the parents form a loop;
  // cutting that link turns the loop into a normal tree, so every later walk
  // terminates and no task disappears.
  const depths = new Map<string, number>();
  for (const task of live) {
    const path: string[] = [];
    const onPath = new Set<string>();
    let current: string | undefined = task.id;
    while (current !== undefined && !depths.has(current)) {
      path.push(current);
      onPath.add(current);
      const next = parentId.get(current);
      if (next !== undefined && onPath.has(next)) {
        parentId.delete(current);
        break;
      }
      current = next;
    }
    for (const id of path.reverse()) {
      const parent = parentId.get(id);
      depths.set(id, parent === undefined ? 1 : (depths.get(parent) ?? 0) + 1);
    }
  }

  const children = new Map<string, Task[]>();
  for (const task of live) {
    const parent = parentId.get(task.id);
    if (parent === undefined) continue;
    const siblings = children.get(parent);
    if (siblings) siblings.push(task);
    else children.set(parent, [task]);
  }
  for (const siblings of children.values()) siblings.sort(byPosition);

  const parentOf = (id: string): Task | null => {
    const parent = parentId.get(id);
    return parent === undefined ? null : (byId.get(parent) ?? null);
  };

  return {
    byId,
    parentOf,
    childrenOf: (id) => children.get(id) ?? NO_TASKS,
    depthOf: (id) => depths.get(id) ?? 0,
    rootOf: (id) => {
      let current = byId.get(id) ?? null;
      while (current) {
        const parent = parentOf(current.id);
        if (!parent) break;
        current = parent;
      }
      return current;
    },
    areaOf: (id) => {
      let current = byId.get(id) ?? null;
      while (current) {
        const area = taskArea(current.area);
        if (area) return area;
        current = parentOf(current.id);
      }
      return null;
    },
    progressOf: (id) => {
      const direct = children.get(id);
      if (!direct) return null;
      return {
        done: direct.filter((task) => task.status === "done").length,
        total: direct.length,
      };
    },
  };
}

function matchesTitle(task: Task, search: string): boolean {
  return task.title.toLowerCase().includes(search);
}

function matchesArea(
  index: TaskIndex,
  id: string,
  area: TaskFilter["area"],
): boolean {
  if (area === null) return true;
  const own = index.areaOf(id);
  return area === "none" ? own === null : own?.id === area;
}

function firstMatchingDescendant(
  index: TaskIndex,
  id: string,
  search: string,
): Task | null {
  for (const child of index.childrenOf(id)) {
    if (matchesTitle(child, search)) return child;
    const deeper = firstMatchingDescendant(index, child.id, search);
    if (deeper) return deeper;
  }
  return null;
}

// Which tasks get a card of their own, and which are covered by an ancestor's.
//
// A finished subtask of an archived parent is neither: archiveTask writes one
// row, so treating "my parent isn't on the board" as "I'm top-level" would throw
// every finished subtask back onto the board after "Archive all". An OPEN one
// does get a card, because hiding unfinished work loses it.
function boardPlacement(index: TaskIndex, today: Date) {
  const represented = new Map<string, boolean>();

  const isRepresented = (task: Task): boolean => {
    const known = represented.get(task.id);
    if (known !== undefined) return known;
    const parent = index.parentOf(task.id);
    const result =
      (parent !== null && isRepresented(parent)) || isTopLevel(task);
    represented.set(task.id, result);
    return result;
  };

  const isTopLevel = (task: Task): boolean => {
    if (isArchived(task, today)) return false;
    const parent = index.parentOf(task.id);
    if (!parent) return true;
    return task.status !== "done" && !isRepresented(parent);
  };

  return { isRepresented, isTopLevel };
}

export function boardColumns(
  index: TaskIndex,
  filter: TaskFilter,
  today: Date,
): Record<TaskStatus, BoardItem[]> {
  const search = filter.search.trim().toLowerCase();
  const { isTopLevel } = boardPlacement(index, today);
  const columns: Record<TaskStatus, BoardItem[]> = {
    inbox: [],
    todo: [],
    in_progress: [],
    done: [],
  };

  for (const task of index.byId.values()) {
    if (!isTopLevel(task) || !matchesArea(index, task.id, filter.area)) {
      continue;
    }
    if (matchesTitle(task, search)) {
      columns[task.status].push({ task, matchedSubtask: null });
      continue;
    }
    const matchedSubtask = firstMatchingDescendant(index, task.id, search);
    if (matchedSubtask) columns[task.status].push({ task, matchedSubtask });
  }

  for (const items of Object.values(columns)) {
    items.sort((left, right) => byPosition(left.task, right.task));
  }
  return columns;
}

// A task is COVERED when showing it would only repeat a subtask: something below
// it is due the same day or later. A subtask due EARLIER does not cover it, or a
// Friday deadline would vanish behind a Wednesday to-do.
//
// Finished subtasks count, so ticking one never makes its parent pop into view.
// But an open task needs at least one OPEN subtask to stand in for it, otherwise
// a parent reopened after all its to-dos were done would be shown nowhere.
function coverage(index: TaskIndex) {
  interface Below {
    latestDue: string | null;
    hasOpen: boolean;
  }
  const memo = new Map<string, Below>();

  const below = (id: string): Below => {
    const known = memo.get(id);
    if (known) return known;
    const result: Below = { latestDue: null, hasOpen: false };
    for (const child of index.childrenOf(id)) {
      const deeper = below(child.id);
      // Loose `!= null`, matching taskArchive: the column can be missing.
      const own = child.archivedAt != null ? null : child.dueDate;
      for (const due of [own, deeper.latestDue]) {
        if (due && (!result.latestDue || due > result.latestDue)) {
          result.latestDue = due;
        }
      }
      result.hasOpen ||=
        deeper.hasOpen || (child.archivedAt == null && child.status !== "done");
    }
    memo.set(id, result);
    return result;
  };

  return (task: Task): boolean => {
    const { latestDue, hasOpen } = below(task.id);
    if (!latestDue || (task.status !== "done" && !hasOpen)) return false;
    return !task.dueDate || latestDue >= task.dueDate;
  };
}

export function weekPlan(
  index: TaskIndex,
  filter: TaskFilter,
  weekStart: string,
  today: Date,
): WeekPlan {
  const search = filter.search.trim().toLowerCase();
  const isCovered = coverage(index);
  const monday = startOfWeek(parseISO(weekStart), { weekStartsOn: 1 });
  const dates = Array.from({ length: 7 }, (_, offset) =>
    format(addDays(monday, offset), "yyyy-MM-dd"),
  );
  const tasksByDate = new Map<string, Task[]>(dates.map((date) => [date, []]));
  const showOverdue = dates[0] === weekStartKey(today);
  const overdue: Task[] = [];
  const unscheduled: Task[] = [];

  const matchesSearch = (task: Task): boolean => {
    let current: Task | null = task;
    while (current) {
      if (matchesTitle(current, search)) return true;
      current = index.parentOf(current.id);
    }
    return false;
  };

  // Whether an undated subtask's parent already stands in for it. Not when the
  // parent is itself hidden, or is filtered out by the search.
  const parentStandsIn = (task: Task): boolean => {
    const parent = index.parentOf(task.id);
    return (
      parent !== null &&
      parent.archivedAt == null &&
      parent.status !== "done" &&
      !isCovered(parent) &&
      matchesSearch(parent)
    );
  };

  for (const task of index.byId.values()) {
    if (
      task.archivedAt != null ||
      isCovered(task) ||
      !matchesArea(index, task.id, filter.area) ||
      !matchesSearch(task)
    ) {
      continue;
    }

    if (!task.dueDate) {
      if (task.status !== "done" && !parentStandsIn(task)) {
        unscheduled.push(task);
      }
      continue;
    }

    const day = tasksByDate.get(task.dueDate);
    if (day) day.push(task);
    else if (showOverdue && task.status !== "done" && task.dueDate < dates[0]) {
      overdue.push(task);
    }
  }

  // Open work first, then each parent's to-dos together.
  const byPlan = (left: Task, right: Task): number => {
    const doneOrder =
      Number(left.status === "done") - Number(right.status === "done");
    if (doneOrder !== 0) return doneOrder;
    const leftParent = index.parentOf(left.id);
    const rightParent = index.parentOf(right.id);
    if (leftParent?.id !== rightParent?.id) {
      if (!leftParent) return -1;
      if (!rightParent) return 1;
      return byPosition(leftParent, rightParent);
    }
    return byPosition(left, right);
  };

  return {
    days: dates.map((date) => {
      const tasks = (tasksByDate.get(date) ?? []).sort(byPlan);
      return {
        date,
        tasks,
        openCount: tasks.filter((task) => task.status !== "done").length,
      };
    }),
    overdue: overdue.sort(
      (left, right) =>
        (left.dueDate ?? "").localeCompare(right.dueDate ?? "") ||
        byPlan(left, right),
    ),
    unscheduled: unscheduled.sort(byPlan),
  };
}

// Today when it's in the week, else the first day with open work, else Monday.
export function defaultOpenDay(plan: WeekPlan, today: Date): string {
  const todayKey = format(today, "yyyy-MM-dd");
  const day =
    plan.days.find((candidate) => candidate.date === todayKey) ??
    plan.days.find((candidate) => candidate.openCount > 0) ??
    plan.days[0];
  return day.date;
}

// The archive list, minus finished subtasks that merely aged out while their
// parent is still on the board: they're in that parent's checklist. One you
// archived by hand stays listed, so it can still be reopened.
export function archiveItems(index: TaskIndex, today: Date): Task[] {
  const { isRepresented } = boardPlacement(index, today);
  return archivedTasks([...index.byId.values()], today).filter((task) => {
    if (task.archivedAt != null) return true;
    const parent = index.parentOf(task.id);
    return parent === null || !isRepresented(parent);
  });
}
