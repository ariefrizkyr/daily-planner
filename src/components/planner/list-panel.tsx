"use client";

import { useContainerTasks, usePlannerState } from "@/hooks/planner/provider";
import { listContainer } from "@/lib/rules";
import { ListSwitcher } from "./list-switcher";
import { QuickAdd } from "./quick-add";
import { TaskDropList } from "./task-drop-list";

/** Left panel: the unscheduled tasks of the selected list. */
export function ListPanel() {
  const { activeListId, lists } = usePlannerState();
  const listId = activeListId ?? lists[0]?.id ?? "";
  const list = lists.find((l) => l.id === listId);
  const containerId = listContainer(listId);
  const tasks = useContainerTasks(containerId);

  return (
    <aside aria-label="Lists" className="flex h-full w-full flex-col bg-panel px-3 md:w-[340px] md:border-r md:border-line md:px-4">
      <header className="flex min-h-16 items-center pt-3">
        <ListSwitcher />
      </header>
      <div className="mb-3">
        <QuickAdd target={{ kind: "list", listId }} label={`Add a task to ${list?.name ?? "list"}`} />
      </div>
      <div className="-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain px-1">
        <TaskDropList
          containerId={containerId}
          tasks={tasks}
          label={`${list?.name ?? "List"} tasks`}
          empty={
            <li className="list-none px-3 py-6 text-center text-sm text-ink-faint">
              Nothing here yet. Drop thoughts in as they come.
            </li>
          }
        />
      </div>
    </aside>
  );
}
