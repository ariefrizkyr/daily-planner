"use client";

import { format } from "date-fns";
import { Copy, Plus } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { usePlanner } from "@/hooks/planner/provider";
import {
  createMcpApi,
  TEMPLATE_INSTRUCTIONS_MAX,
  TEMPLATE_NAME_MAX,
  type ConnectedApp,
  type McpActivity,
  type McpApi,
  type SummaryTemplate,
  type UndoOutcome,
} from "@/lib/data/mcp";
import { isDemoMode } from "@/lib/env";
import { StoreError } from "@/lib/errors";

export const MCP_SECTION_ID = "settings-mcp";

const button =
  "rounded-xl border border-line px-3 py-2 text-sm text-ink transition-colors duration-150 hover:bg-card-hover disabled:opacity-60 pointer-coarse:min-h-11";
const quiet =
  "rounded-lg px-2 py-1 text-sm text-ink-muted transition-colors duration-150 hover:bg-card-hover hover:text-ink disabled:opacity-60 pointer-coarse:min-h-11 pointer-coarse:px-3";
const confirmBox = "flex flex-col gap-2 rounded-2xl bg-warn-soft p-3 text-warn-ink";
const confirmButton = "rounded-xl px-3 py-2 text-sm transition-colors duration-150 pointer-coarse:min-h-11";
const listBox = "flex flex-col divide-y divide-line rounded-2xl border border-line";

const UNDO_MESSAGES: Record<Exclude<UndoOutcome, { ok: true }>["reason"], string> = {
  changed: "This task changed since; nothing was reverted",
  gone: "That item no longer exists; nothing was reverted",
  already_undone: "That change was already undone",
  not_reversible: "That change can't be undone",
};

type Load<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

/** Loads on mount; `reload` fetches again (from events), `set` replaces the loaded data. */
function useLoaded<T>(load: () => Promise<T>) {
  const [state, setState] = useState<Load<T>>({ status: "loading" });
  const set = useCallback((data: T) => setState({ status: "ready", data }), []);
  const failed = useCallback(() => setState({ status: "error" }), []);
  useEffect(() => {
    let current = true;
    load().then(
      (data) => current && set(data),
      () => current && failed(),
    );
    return () => {
      current = false;
    };
  }, [load, set, failed]);
  const reload = useCallback(() => load().then(set, failed), [load, set, failed]);
  return { state, reload, set };
}

function Heading({ title, hint }: { title: string; hint?: string }) {
  return (
    <div>
      <h4 className="text-[15px] text-ink">{title}</h4>
      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}

function LoadProblem({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-line px-3 py-2.5 text-sm text-ink-muted">
      Couldn’t load this.
      <button type="button" onClick={onRetry} className={quiet}>
        Try again
      </button>
    </div>
  );
}

const Loading = () => <p className="text-sm text-ink-faint">Loading…</p>;
const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="rounded-2xl border border-dashed border-line px-3 py-3 text-sm text-ink-muted">{children}</p>
);

/** Settings → MCP: connect AI apps to DayDitto, see and undo what they changed, and manage summary formats. */
export function McpSettings() {
  return (
    <section id={MCP_SECTION_ID} aria-labelledby={`${MCP_SECTION_ID}-title`} className="flex scroll-mt-4 flex-col gap-5">
      <h3 id={`${MCP_SECTION_ID}-title`} className="text-xs font-medium uppercase tracking-wide text-ink-faint">
        MCP
      </h3>
      {isDemoMode ? (
        <p className="rounded-2xl bg-panel px-4 py-3 text-sm text-ink-faint">Not available in demo mode.</p>
      ) : (
        <McpPanels />
      )}
    </section>
  );
}

function McpPanels() {
  const [api] = useState(createMcpApi);
  return (
    <>
      <ServerPanel />
      <ConnectedApps api={api} />
      <ActivityLog api={api} />
      <SummaryFormats api={api} />
    </>
  );
}

function ServerPanel() {
  const { notify } = usePlanner();
  const url = `${window.location.origin}/mcp`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      notify("Copied the MCP address");
    } catch {
      notify("Couldn't copy. Select the address and copy it.");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Heading title="Server" hint="Ask your AI app about your tasks, or have it plan and update them." />
      <div className="flex gap-2">
        <input
          readOnly
          aria-label="MCP server address"
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="field min-w-0 flex-1"
        />
        <button type="button" onClick={copy} className={`${button} inline-flex shrink-0 items-center gap-1.5`}>
          <Copy size={15} aria-hidden /> Copy
        </button>
      </div>
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-ink-muted marker:text-ink-faint">
        <li>
          In your AI app, add a custom connector. In Claude: Settings → Connectors → Add custom connector.
        </li>
        <li>Paste the address above.</li>
        <li>Sign in to DayDitto and approve the access.</li>
      </ol>
      <p className="text-xs text-ink-muted">Your AI app asks before it changes anything.</p>
    </div>
  );
}

function ConnectedApps({ api }: { api: McpApi }) {
  const { notify } = usePlanner();
  const load = useCallback(() => api.listConnectedApps(), [api]);
  const { state, reload, set } = useLoaded(load);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const revoke = async (app: ConnectedApp) => {
    if (state.status !== "ready") return;
    setBusy(true);
    try {
      await api.revokeApp(app.clientId);
      set(state.data.filter((a) => a.clientId !== app.clientId));
      notify(`Disconnected ${app.name}`);
    } catch {
      notify(`Couldn't disconnect ${app.name}. Try again.`);
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Heading title="Connected apps" hint="Revoking signs the app out of DayDitto right away." />
      {state.status === "loading" ? (
        <Loading />
      ) : state.status === "error" ? (
        <LoadProblem onRetry={() => void reload()} />
      ) : state.data.length === 0 ? (
        <Empty>No apps connected yet.</Empty>
      ) : (
        <ul className={listBox}>
          {state.data.map((app) => (
            <li key={app.clientId} className="flex flex-col gap-2 px-3 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[15px]">{app.name}</p>
                  <p className="text-xs text-ink-muted">Connected {format(new Date(app.grantedAt), "d MMM yyyy")}</p>
                </div>
                {confirming !== app.clientId && (
                  <button type="button" onClick={() => setConfirming(app.clientId)} className={quiet}>
                    Revoke
                  </button>
                )}
              </div>
              {confirming === app.clientId && (
                <div role="group" aria-label={`Revoke ${app.name}`} className={confirmBox}>
                  <p className="text-sm">Revoke {app.name}’s access to DayDitto?</p>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setConfirming(null)} className={`${confirmButton} hover:bg-card/60`}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void revoke(app)}
                      className={`${confirmButton} bg-card/70 font-medium hover:bg-card disabled:opacity-60`}
                    >
                      {busy ? "Revoking…" : "Revoke"}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ActivityLog({ api }: { api: McpApi }) {
  const { notify, refreshTasks } = usePlanner();
  const load = useCallback(() => api.listActivity(50), [api]);
  const { state, reload } = useLoaded(load);
  const [busy, setBusy] = useState<string | null>(null);

  const undo = async (item: McpActivity) => {
    setBusy(item.id);
    try {
      const outcome = await api.undo(item.id);
      if (outcome.ok) {
        notify(`Undone: ${item.summary}`);
        void refreshTasks();
      } else {
        notify(
          outcome.reason === "changed" && item.tool === "save_summary_template"
            ? "This format changed since; nothing was reverted"
            : UNDO_MESSAGES[outcome.reason],
        );
      }
      await reload();
    } catch {
      notify("Couldn't undo. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Heading title="Activity" hint="The latest changes your AI apps made. Undo works while nothing changed since." />
      {state.status === "loading" ? (
        <Loading />
      ) : state.status === "error" ? (
        <LoadProblem onRetry={() => void reload()} />
      ) : state.data.length === 0 ? (
        <Empty>Changes made by your AI apps show up here.</Empty>
      ) : (
        <ul className={`${listBox} max-h-80 overflow-y-auto`}>
          {state.data.map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0">
                <p className={`text-[15px] ${item.undoneAt ? "text-ink-muted" : ""}`}>{item.summary}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-muted">
                  <time dateTime={item.createdAt}>{format(new Date(item.createdAt), "EEE d MMM, HH:mm")}</time>
                  <span aria-hidden>·</span>
                  <span>{item.clientName}</span>
                  <span className="rounded-full bg-panel px-2 py-0.5 text-ink-muted">{item.tool}</span>
                </p>
              </div>
              {item.undoneAt ? (
                <span className="shrink-0 py-1 text-sm text-ink-faint">Undone</span>
              ) : (
                item.reversible && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void undo(item)}
                    className="shrink-0 rounded-lg px-2 py-1 text-sm font-medium text-done-ink hover:bg-accent-soft disabled:opacity-60 pointer-coarse:min-h-11 pointer-coarse:px-3"
                  >
                    {busy === item.id ? "Undoing…" : "Undo"}
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Draft = { id: string | null; name: string; instructions: string };

function SummaryFormats({ api }: { api: McpApi }) {
  const { notify } = usePlanner();
  const load = useCallback(() => api.listTemplates(), [api]);
  const { state, reload, set } = useLoaded(load);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (value: Draft) => {
    if (state.status !== "ready") return;
    const input = { name: value.name.trim(), instructions: value.instructions.trim() };
    if (!input.name || !input.instructions) return;
    setSaving(true);
    try {
      const saved = value.id ? await api.updateTemplate(value.id, input) : await api.createTemplate(input);
      const rest = state.data.filter((t) => t.id !== saved.id);
      set([...rest, saved].sort((a, b) => a.name.localeCompare(b.name)));
      setDraft(null);
    } catch (err) {
      notify(
        err instanceof StoreError && err.code === "23505"
          ? "A format with that name already exists"
          : "Couldn't save the format. Try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async (template: SummaryTemplate) => {
    if (state.status !== "ready") return;
    try {
      await api.deleteTemplate(template.id);
      set(state.data.filter((t) => t.id !== template.id));
      notify(`Deleted the format “${template.name}”`);
    } catch {
      notify("Couldn't delete the format. Try again.");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <Heading title="Summary formats" hint="How you like your summaries written. Your AI app can save them too." />
        {state.status === "ready" && !draft && (
          <button
            type="button"
            onClick={() => setDraft({ id: null, name: "", instructions: "" })}
            className={`${quiet} inline-flex shrink-0 items-center gap-1`}
          >
            <Plus size={15} aria-hidden /> New
          </button>
        )}
      </div>
      {state.status === "loading" ? (
        <Loading />
      ) : state.status === "error" ? (
        <LoadProblem onRetry={() => void reload()} />
      ) : (
        <>
          {draft?.id === null && (
            <FormatEditor draft={draft} saving={saving} onChange={setDraft} onSave={save} onCancel={() => setDraft(null)} />
          )}
          {state.data.length === 0 && draft?.id !== null ? (
            <Empty>No saved formats. Try asking your AI app: “Remember this format as Daily standup”.</Empty>
          ) : (
            state.data.length > 0 && (
              <ul className={listBox}>
                {state.data.map((template) =>
                  draft?.id === template.id ? (
                    <li key={template.id} className="p-2">
                      <FormatEditor draft={draft} saving={saving} onChange={setDraft} onSave={save} onCancel={() => setDraft(null)} />
                    </li>
                  ) : (
                    <li key={template.id} className="flex flex-col gap-2 px-3 py-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-[15px]">{template.name}</p>
                          <p className="line-clamp-2 whitespace-pre-line text-xs text-ink-muted">{template.instructions}</p>
                        </div>
                        {deleting !== template.id && (
                          <div className="flex shrink-0 gap-1">
                            <button type="button" onClick={() => setDraft({ ...template })} className={quiet}>
                              Edit
                            </button>
                            <button type="button" onClick={() => setDeleting(template.id)} className={quiet}>
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                      {deleting === template.id && (
                        <div role="group" aria-label={`Delete ${template.name}`} className={confirmBox}>
                          <p className="text-sm">Delete the format “{template.name}”?</p>
                          <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setDeleting(null)} className={`${confirmButton} hover:bg-card/60`}>
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void remove(template)}
                              className={`${confirmButton} bg-card/70 font-medium hover:bg-card`}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  ),
                )}
              </ul>
            )
          )}
        </>
      )}
    </div>
  );
}

function FormatEditor({
  draft,
  saving,
  onChange,
  onSave,
  onCancel,
}: {
  draft: Draft;
  saving: boolean;
  onChange: (draft: Draft) => void;
  onSave: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const valid = draft.name.trim() !== "" && draft.instructions.trim() !== "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave(draft);
      }}
      className="flex flex-col gap-2 rounded-2xl bg-panel p-3"
    >
      <label htmlFor={`${id}-name`} className="text-xs text-ink-muted">
        Name
      </label>
      <input
        id={`${id}-name`}
        autoFocus
        value={draft.name}
        maxLength={TEMPLATE_NAME_MAX}
        onChange={(e) => onChange({ ...draft, name: e.target.value })}
        placeholder="Daily standup"
        className="field"
      />
      <label htmlFor={`${id}-instructions`} className="mt-1 text-xs text-ink-muted">
        Instructions
      </label>
      <textarea
        id={`${id}-instructions`}
        value={draft.instructions}
        maxLength={TEMPLATE_INSTRUCTIONS_MAX}
        rows={5}
        onChange={(e) => onChange({ ...draft, instructions: e.target.value })}
        placeholder={"Three short sections: Done, Next, Blockers.\nBullet points, no more than five each."}
        className="field-ring min-h-28 resize-y bg-bg px-3 py-2 text-base text-ink placeholder:text-ink-faint md:text-[15px]"
      />
      <div className="mt-1 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={quiet}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={!valid || saving}
          className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-ink disabled:opacity-60 pointer-coarse:min-h-11"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
