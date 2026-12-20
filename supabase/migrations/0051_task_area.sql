-- Task Engine: which area of life a task belongs to (docs/handoff/task-views.md).
--
-- Plain nullable text holding an id from src/modules/task/taskAreas.ts, with no
-- check constraint and no lookup table. The CATALOG is code, the same split as
-- the Roadmap and Curriculum: adding an area is one line in a commit, not a
-- migration. The app renders an id it doesn't recognise as "No area".
--
-- Set on top-level tasks only. Subtasks inherit it in the view model, so one
-- update colours a whole tree and there is nothing to keep in sync.

alter table tasks add column area text;
