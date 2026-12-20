# Task Engine: one task core, two views (Board + Week)

Replace the one-card-per-task Kanban board with two views over the same tasks:
a **compact board** grouped by status, and a **week planner** grouped by due
date. Editing moves off the cards into one detail panel, and tasks gain an
**area** (Coursework, Job search, …) that supplies the colour.

**Status:** PR A is built. PRs B and C are ready for Codex.

## Why

`TaskCard` renders a status select, three buttons and a subtask form on every
card, and every subtask is its own card. One 14-item plan with to-dos puts 86
full-size cards on the board. The fix is structural, not cosmetic: subtasks roll
up into their parent, and controls live in one place.

## PRs, in order

| PR  | Owner  | What                                                                              |
| --- | ------ | --------------------------------------------------------------------------------- |
| A   | Claude | Migration `0051`, types, repository/store surface, areas, view model + unit tests |
| B   | Codex  | Compact board, detail panel, filters, area colour                                 |
| C   | Codex  | Week planner, view switcher                                                       |

Each leaves `main` green and the app usable. **Apply migration 0051 to the live
database before deploying PR A.** Adding a nullable column is safe for the old
code; new code writing a missing column is not.

No new dependencies. Drag-and-drop stays on `@dnd-kit`.

---

## PR A: the contract

### A1. Area

```sql
-- 0051_task_area.sql
alter table tasks add column area text;
```

Nullable, with no check constraint and no new table. The **catalog is code**, as
with the Curriculum and Roadmap: adding an area is one line and no migration.

```ts
// src/modules/task/taskAreas.ts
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
export function taskArea(id: string | null): TaskArea | null; // unknown id -> null
```

- **Hues to avoid:** blue, amber and teal already mean Inbox, Todo and In
  Progress. Red means overdue or destructive, and rose reads as red.
- **Area is stored on top-level tasks only.** Subtasks inherit it through
  `areaOf`, so tagging a parent colours its whole tree without a backfill. The UI
  never offers the field on a subtask.
- An id that has left the catalog renders as "No area". It must not crash.

### A2. Types, repository, store

- `Task.area: string | null`; `fromRow` maps `row.area ?? null`.
- `updateTask` (repository **and** store) accepts
  `Partial<Pick<Task, "title" | "dueDate" | "area">>`.
- `createTask` input (repository **and** store) gains `area?: string | null` and
  `status?: Exclude<TaskStatus, "done">`, defaulting to `"inbox"`. `position` comes
  from `nextPosition(status)`, and the store's optimistic task sets both fields.
- Update the `Task` factories in the dashboard, momentum and task unit tests, and
  `TaskRow` / `row()` in `tests/ui/supabaseTasksMock.ts`. A column missing from
  that mock stringifies to `"undefined"` and silently matches nothing.

`regenerateWeeklyInstances` copies a rule's area onto each instance. Writes send `area`
and `status` only when given, so existing screens keep working on a database that
doesn't have 0051 yet.

No new store state and no new events. An area or date change is a `task.updated`.

### A3. View model

`src/modules/task/taskViewModel.ts`: pure, no React and no Supabase. **Views do
not filter, group or count tasks themselves.**

```ts
export interface TaskIndex {
  byId: ReadonlyMap<string, Task>;
  parentOf(id: string): Task | null;
  childrenOf(id: string): readonly Task[]; // direct, by position
  depthOf(id: string): number; // root = 1
  rootOf(id: string): Task | null; // null = unknown id
  areaOf(id: string): TaskArea | null; // nearest ancestor-or-self with one
  progressOf(id: string): { done: number; total: number } | null; // null = no children
}
export function buildTaskIndex(tasks: Task[]): TaskIndex;

export interface TaskFilter {
  search: string;
  area: TaskAreaId | "none" | null;
}

export interface BoardItem {
  task: Task;
  matchedSubtask: Task | null;
}
export function boardColumns(
  index: TaskIndex,
  filter: TaskFilter,
  today: Date,
): Record<TaskStatus, BoardItem[]>;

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
export function weekPlan(
  index: TaskIndex,
  filter: TaskFilter,
  weekStart: string,
  today: Date,
): WeekPlan;
export function defaultOpenDay(plan: WeekPlan, today: Date): string;

// Archive rows, minus finished subtasks whose parent is still on the board.
export function archiveItems(index: TaskIndex, today: Date): Task[];
```

`buildTaskIndex` makes one pass and memoises depth. Today `TaskBoard` calls
`taskDepth(tasks, id)` once per task, and each call rebuilds a `Map` of every
task, which is quadratic. The index must also survive a parent cycle.

### A4. Rules

**Board membership.** Top-level tasks that are not archived (`isArchived`). Also:

| Case                                | Result                    |
| ----------------------------------- | ------------------------- |
| Parent id not in the list (deleted) | Shown as a top-level card |
| Parent archived, child done         | Hidden with the parent    |
| Parent archived, child open         | Shown as a top-level card |

**Progress** counts direct children from the **full** task list, not from
`boardTasks()`. See trap 1.

**Week membership.** A task sits on its `dueDate`, at any depth, unless it is
_covered_: some descendant is due on the same day or later. (An undated task is
covered if any descendant has a date.)

| Parent due | Child due | Parent shown?                                 |
| ---------- | --------- | --------------------------------------------- |
| Sunday     | Sunday    | No, the child already marks the day           |
| Friday     | Wednesday | **Yes**, otherwise a real deadline disappears |
| none       | Wednesday | No                                            |
| Friday     | none      | Yes, and the child is represented by it       |

Done descendants count towards covering, so ticking one never makes its parent
pop into view. An open parent still needs at least one **open** descendant to be
covered; otherwise one reopened after all its to-dos were done would show nowhere.
Manually archived descendants never cover. Done tasks stay on their day, including in past weeks. Manually
archived tasks don't appear.

**Unscheduled** lists open, undated, uncovered tasks that are top-level, plus open
undated subtasks whose parent is covered. Any other undated subtask is represented
by its parent.

**Overdue** lists open, uncovered tasks due before the displayed week, oldest
first. It is filled only when displaying the current week.

**Order within a day:** open before done, then grouped by parent, then `position`.
Week never writes `position`; that belongs to the board.

**Search** is case-insensitive. A board card matches on its own title or any
descendant's; when only a descendant matches, `matchedSubtask` is the first one.
In Week, a task matches on its own title or any ancestor's. If the search
filters out the parent that represents an undated subtask, the subtask is listed itself.

**Dates** are local `yyyy-MM-dd` strings with a Monday week start, via `format()`
and `weekStartsOn: 1`. Never use `toISOString()`.

### A5. Unit tests (the gate for PR A)

Every row in the tables above, plus: progress stays 2/7 when the two finished
children were completed last week; area inheritance at depth 3; unknown area id; a
parent cycle terminates; a Sunday and a Monday boundary; search by subtask title;
and a 5,000-task build that checks `byId` and depth are right without asserting on
timing.

---

## PR B: compact board

### B1. Card (`CompactTaskCard.tsx`)

Title (two-line clamp), due date, and a progress bar with `2/7` when it has
children. Overdue dates use the danger text colour. The area is a 3px left edge in
its hue; the card itself stays neutral. No form controls on the card.

Keep `<article aria-label="Task: {title}">`. The title is a `<button>` that opens
the detail panel.

**Dragging.** Pointer listeners go on the article, with the existing 6px
activation distance so clicks still work. dnd-kit's `attributes` and keyboard
listener go on a separate grip button labelled `Move {title}`: putting them on the
wrapper nests a button inside a `role="button"`. Put `touch-action: none` on the
grip only, so a phone can still scroll by swiping over a card.

### B2. Columns

Keep the four statuses, column filters, descriptions, "Archive all" and
`TaskArchive` (fed by `archiveItems`). Each column shows 10 cards, then
"Show N more", which expands that column until the page is left. The header count
is always the full total.

"Archive all" archives every top-level card matching the current filter,
**including ones behind "Show more"**. Its confirm dialog already states the count.

### B3. Detail panel (`TaskDetail.tsx`)

The only place a task is edited, used by both views.

- **Wide screens (`lg` and up):** a sticky column on the right. It is not modal.
- **Smaller screens:** the same content inside the existing `ui/dialog.tsx`.

From top to bottom: "Part of {parent}" link for subtasks; title; status; due date;
area (top-level only); `description` as read-only plain text with line breaks; a
checklist of direct children; add-subtask field; Archive (done only); Delete.

- Checking a child calls `updateStatus(id, "done")`; unchecking sets `"todo"`.
  Cascades stay in the repository. The UI does not reimplement them.
- Clicking a child's title selects it, so depth 3 stays reachable.
- At the depth limit, hide the add field and say "Subtasks can't go deeper."
- Delete keeps its confirm. When a task has descendants, state how many go too.
- Disable controls while the task is in `pendingIds`.
- Opening moves focus to the panel heading. Escape closes it and returns focus to
  the card. If the selected task disappears, close the panel.

### B4. Filters

Area chips sit above the views and apply to both: All, each area, and No area.
Each chip has a dot **and** its label, so the row doubles as the colour legend.
Anywhere colour appears, the area's name is also in the accessible text.

### B5. Adding tasks

This replaces the always-visible title box in `BoardActions`. There are two ways in.

**Inline, where the task belongs.** "+ Add task" sits at the bottom of every board
column except Done, and in PR C at the bottom of every day and of Unscheduled. It
turns into a title field:

- Enter adds the task and leaves an empty field focused, so several can be typed in a
  row. Escape, or Enter on an empty field, closes it and refocuses the button.
- The new task must be visible, so expand that list past its "Show more" limit.
- On a failed create, put the typed title back in the field.

**"+ New task" button**, directly to the right of the search box, opening a `ui/dialog.tsx` form: title, quick dates
(Today, Tomorrow, Next Monday, No date), due date, area, and "Repeats weekly" with a
weekday. Turning on repeat hides the date, because a rule has a weekday instead. An
empty title shows an inline error. In Week, saving a dated task jumps to its day.

| Added from        | Status      | Due date    |
| ----------------- | ----------- | ----------- |
| A board column    | That column | none        |
| A day             | `todo`      | That day    |
| Unscheduled       | `inbox`     | none        |
| Dialog, with date | `todo`      | Chosen date |
| Dialog, no date   | `inbox`     | none        |

The view switcher, search box and button share one row above both views, so the button
doesn't move when you switch view or open the detail panel. On a phone they stay on that
row and the search box shrinks to fit.

The area defaults to the selected area chip; otherwise the new task would vanish
behind the filter. In Week, the dialog's date defaults to the open day.

The `task-engine.new-task` command and its `n t` shortcut open the dialog. Both now
focus `#new-task-title`, which is going away.

### B6. Stats

Pass `getTaskStats` only tasks with no children, so a parent and its to-dos aren't
counted twice. Its signature doesn't change.

---

## PR C: week planner

### C1. Switching views

**Week is the default view.** `/tasks` opens the current week, and an invalid `view`
does too. `?week=2026-12-21` opens another week, normalised to its Monday. The board
is `/tasks?view=board`. Week comes first in the switcher.

The default flips in this PR, because PR B ships the board alone. The inline
add from B5 goes on each day and on Unscheduled here; adding to a closed day opens it.

Use `window.history.pushState` for a view change and `replaceState` for paging
weeks; both sync with `useSearchParams` in this version of Next. **Wrap
`TaskBoard` in `<Suspense>` in `app/tasks/page.tsx`**: `/tasks` is prerendered and
now reads `useSearchParams`. Read the bundled docs in `node_modules/next/dist/docs`
before writing this.

Search, the area filter and the selected task survive a view switch. Column
filters and recurring rules show on the board only.

### C2. Layout (`WeekPlanner.tsx`, `WeekDayColumn.tsx`)

Top to bottom: previous / Today / next with the date range; the Overdue strip when
it isn't empty; seven day columns; Unscheduled.

- **Today** returns to the current week and opens today, from any week or day. When
  already there, show it as pressed so the click doesn't look broken.
- **One day is open**, at `minmax(0, 2.5fr)` against `minmax(0, 1fr)` for the
  others. Clicking another day's header opens it. The header is a button with
  `aria-expanded`, and today is marked with text as well as colour.
- **Open day:** first 6 tasks, then "Show N more".
- **Closed days:** the first 3 titles, each clamped to two lines, then "+N". Not
  dots alone: on a normal week with one task per day, dots would hide everything.
- **Day header:** the open-task count.
- **Row:** checkbox, area dot, title, and the parent's title in muted text on the
  open day only. An open task on a past day is marked overdue.
- **Unscheduled:** first 10, then "Show N more".
- **Below `lg`:** a seven-button day strip with the selected day listed
  underneath. No horizontal scrolling at 390px.

### C3. Dragging

Dropping on a day calls `updateTask(id, { dueDate })`. Dropping on Unscheduled sets
it to `null`. Dropping on the same day does nothing. Give day and tray droppables
prefixed ids (`day:2026-12-21`, `tray:unscheduled`) so they can't collide with task
ids. The detail panel's date field is the keyboard route to the same change.

Reuse the `DragOverlay` portal to `<body>` from `TaskBoardCanvas`. Its comment
explains the offset bug it prevents.

---

## Traps, in the order they will bite

1. **Finished subtasks age out after a week.** `isArchived` hides anything
   completed before this Monday. Compute progress from `boardTasks()` and a
   parent drops from 2/7 to 0/5 on Monday morning. Index the full list.
2. **Archiving a parent doesn't archive its children.** `archiveTask` writes one
   row. With a naive "no visible parent means top-level" rule, "Archive all"
   would throw every finished subtask back onto the board as its own card.
3. **"Show more" changes where a drop lands.** `getDropPosition` with no `overId`
   appends to the end, below the hidden cards, so the dropped card vanishes. When
   cards are hidden, pass the first hidden card's id as `overId`.
4. **Drop positions must ignore filters.** Compute them from the unfiltered
   column, as `allTasksByStatus` does today, but with top-level tasks only.
5. **A weekly instance has two dates.** Dragging it in Week changes `dueDate`
   only. `occurrenceDate` is its regeneration key; change it and the block is
   generated again.
6. **Rollback restores a snapshot.** Store actions set `tasks: previousTasks` on
   failure, so keep the existing `pendingIds` disabling and don't allow two
   overlapping edits to one task.

## E2E

`task-board-flows`, `task-cascade`, `a11y`, `theme` and `responsive` drive controls
that are moving into the panel, or expect a card per subtask. **Change how they
reach a control, never what they assert**, especially the `completed_at` PATCH
bodies and cascade results. Add a shared `openTask(page, title)` helper. The
keyboard test must still move a task between columns without a mouse.

In PR B the page heading stays "Kanban board", which many specs use as their
page-ready signal. In PR C rename it to "Tasks", since the page now opens on Week, and
update those specs in the same PR. Specs that drive the board must then open
`/tasks?view=board`.

New tests:

- Adding two tasks in a row on a day creates both as `todo` with that date.
- Adding to a day that already shows its limit leaves the new task visible.
- With an area selected, an inline add carries that area. `n t` opens the dialog.
- A parent with 7 subtasks renders one card reading `2/7`; ticking one in the
  panel makes it `3/7`.
- "Archive all" on a finished parent leaves none of its subtasks on the board.
- A drop into a column with hidden cards leaves the card visible and persists.
- Dragging Monday to Friday PATCHes only `due_date`; a failed PATCH puts it back.
- A day with 9 tasks shows 6, then all 9.
- A parent due Friday with a subtask due Wednesday shows on both days.
- Setting an area on a parent marks its subtasks in Week.
- `/tasks` opens Week. Reloading `?week=…` restores that week, and after switching to
  the board, Back returns to it.
- Both views at 390px have no page-level horizontal overflow.

## Out of scope

- **Loading at scale.** `getTasks` fetches every live row with no paging, and
  Supabase projects return at most 1,000 rows per request by default, so a larger
  list would be cut off with no error. Confirm the project's setting, and do this
  before about 500 live tasks. Momentum, the dashboard and Home's focus strip read the
  same tasks, so they need checking first.
- List virtualisation. Revisit if a column regularly renders hundreds of cards.
- Focus and month views, a "Top 3" pin, user-editable areas, editing descriptions,
  and changing a parent's status when a subtask starts.
