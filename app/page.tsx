"use client";

import { useMemo, useState, useSyncExternalStore } from "react";

type Task = {
  id: number;
  text: string;
  done: boolean;
};

const STORAGE_KEY = "todo-tasks";

function isTask(value: unknown): value is Task {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "number" &&
    typeof v.text === "string" &&
    typeof v.done === "boolean"
  );
}

// 保存データが壊れていても例外を出さず、読めるタスクだけ返す
function parseTasks(raw: string | null): Task[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isTask) : [];
  } catch {
    return [];
  }
}

// localStorage を外部ストアとして扱う
const listeners = new Set<() => void>();
// localStorage に書けなかったときだけ使う、メモリ上の退避先
let fallbackRaw: string | null | undefined = undefined;

function subscribe(callback: () => void) {
  listeners.add(callback);
  window.addEventListener("storage", callback); // 他のタブでの変更も反映
  return () => {
    listeners.delete(callback);
    window.removeEventListener("storage", callback);
  };
}

function getSnapshot(): string | null {
  if (fallbackRaw !== undefined) return fallbackRaw;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

// サーバー描画時と、ハイドレーション中は空の一覧
function getServerSnapshot(): string | null {
  return null;
}

function updateTasks(updater: (prev: Task[]) => Task[]) {
  const raw = JSON.stringify(updater(parseTasks(getSnapshot())));
  try {
    window.localStorage.setItem(STORAGE_KEY, raw);
    fallbackRaw = undefined;
  } catch {
    // 容量超過やプライベートモードで保存できなくても画面は止めない
    fallbackRaw = raw;
  }
  listeners.forEach((l) => l());
}

export default function Home() {
  const raw = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const tasks = useMemo(() => parseTasks(raw), [raw]);
  const [text, setText] = useState("");

  const addTask = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    updateTasks((prev) => [
      ...prev,
      { id: Date.now(), text: trimmed, done: false },
    ]);
    setText("");
  };

  const deleteTask = (id: number) => {
    if (!window.confirm("このタスクを削除しますか？")) return;
    updateTasks((prev) => prev.filter((t) => t.id !== id));
  };

  const toggleTask = (id: number) => {
    updateTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)),
    );
  };

  return (
    <div className="flex flex-1 justify-center bg-zinc-50 font-sans dark:bg-black">
      <main className="w-full max-w-xl px-4 py-12">
        <h1 className="mb-6 text-2xl font-bold text-black dark:text-zinc-50">
          ToDoリスト
        </h1>

        <form onSubmit={addTask} className="flex gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="新しいタスクを入力"
            aria-label="新しいタスク"
            className="h-11 min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 text-base text-black dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
          />
          <button
            type="submit"
            className="h-11 min-w-20 shrink-0 rounded-lg bg-blue-600 px-4 text-base font-medium text-white hover:bg-blue-700"
          >
            追加
          </button>
        </form>

        {tasks.length === 0 ? (
          <p className="mt-6 text-base text-zinc-600 dark:text-zinc-400">
            タスクはまだありません。
          </p>
        ) : (
          <ul className="mt-6 flex flex-col gap-2">
            {tasks.map((task) => (
              <li
                key={task.id}
                className={`flex items-center gap-2 rounded-lg border py-2 pr-2 ${
                  task.done
                    ? "border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950"
                    : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
                }`}
              >
                <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-1 pr-1">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center">
                    <input
                      type="checkbox"
                      checked={task.done}
                      onChange={() => toggleTask(task.id)}
                      className="h-6 w-6 cursor-pointer accent-blue-600"
                    />
                  </span>
                  <span
                    className={`break-words py-2 text-base ${
                      task.done
                        ? "text-zinc-500 line-through dark:text-zinc-500"
                        : "text-black dark:text-zinc-50"
                    }`}
                  >
                    {task.text}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => deleteTask(task.id)}
                  className="h-11 min-w-20 shrink-0 rounded-lg border border-red-600 px-4 text-base font-medium text-red-700 hover:bg-red-50 dark:border-red-400 dark:text-red-300 dark:hover:bg-red-950"
                >
                  削除
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
