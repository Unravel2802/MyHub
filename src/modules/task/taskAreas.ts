import type { HueName } from "@/src/components/moduleHues";

// The areas of life a task can belong to (migration 0051). Adding one is a line
// here, no migration: the column is plain text holding one of these ids.
//
// Colour means AREA and nothing else. blue, amber and teal are off limits
// because they already mean Inbox, Todo and In Progress (taskBoardConfig.ts),
// and rose because it reads as the red that means overdue.

export interface TaskArea {
  id: string;
  label: string;
  hue: HueName;
}

export const TASK_AREAS = [
  { id: "learning", label: "Learning", hue: "violet" },
  { id: "coursework", label: "Coursework", hue: "cyan" },
  { id: "job-search", label: "Job search", hue: "lime" },
  { id: "personal", label: "Personal", hue: "fuchsia" },
] as const satisfies readonly TaskArea[];

export type TaskAreaId = (typeof TASK_AREAS)[number]["id"];

// Null for an untagged task AND for an id that has since left the catalog: a
// stale tag must read as "No area", never crash a row.
export function taskArea(id: string | null | undefined): TaskArea | null {
  return TASK_AREAS.find((area) => area.id === id) ?? null;
}
