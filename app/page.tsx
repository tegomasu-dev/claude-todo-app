"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

type Task = {
  id: number;
  text: string;
  done: boolean;
  dueDate?: string; // "YYYY-MM-DD"。古いタスクや期限なしのときは無い
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// 端末のローカル日付を "YYYY-MM-DD" で返す
function todayString(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

// 未完了は期限順（期限なしは最後）、完了済みは一番下。表示専用で保存順は変えない
// held に入っているタスクは、完了していても未完了の位置に残す（✨を見せる間だけ）
function sortForDisplay(tasks: Task[], held: number[] = []): Task[] {
  const isDone = (t: Task) => t.done && !held.includes(t.id);
  const rank = (t: Task) => (isDone(t) ? 2 : t.dueDate ? 0 : 1);
  return tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => {
      const ra = rank(a.task);
      const rb = rank(b.task);
      if (ra !== rb) return ra - rb;
      if (ra === 0 && a.task.dueDate !== b.task.dueDate) {
        return a.task.dueDate! < b.task.dueDate! ? -1 : 1;
      }
      return a.index - b.index;
    })
    .map((x) => x.task);
}

const STORAGE_KEY = "todo-tasks";
const HOLD_MS = 600; // 完了後、今の場所に残す時間
const SPARKLE_MS = 1800; // ✨が見える時間（globals.css のアニメーションと合わせる）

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
    if (!Array.isArray(parsed)) return [];
    // 期限が無い・形式が不正なだけのタスクは捨てず、期限なしとして読む
    return parsed.filter(isTask).map((t) => {
      const due = (t as { dueDate?: unknown }).dueDate;
      const { id, text, done } = t;
      return typeof due === "string" && DATE_RE.test(due)
        ? { id, text, done, dueDate: due }
        : { id, text, done };
    });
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

// 入力履歴（候補の元）。タスク一覧とは別のキーに、文字列の配列で保存する
const HISTORY_KEY = "todo-history";
const HISTORY_MAX = 50;
// 履歴を localStorage に書けなかったときだけ使う退避先
let historyFallbackRaw: string | null | undefined = undefined;

function getHistorySnapshot(): string | null {
  if (historyFallbackRaw !== undefined) return historyFallbackRaw;
  try {
    return window.localStorage.getItem(HISTORY_KEY);
  } catch {
    return null;
  }
}

// 壊れていても例外を出さず、読めない場合は空として扱う
function parseHistory(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: string[] = [];
    for (const v of parsed) {
      if (typeof v === "string" && v.trim() && !result.includes(v)) {
        result.push(v);
      }
    }
    return result.slice(0, HISTORY_MAX);
  } catch {
    return [];
  }
}

// 履歴がまだ無いときの最初の中身: 今のタスク名（新しく追加した順）
function seedHistory(tasks: Task[]): string[] {
  const names = [...tasks].reverse().map((t) => t.text.trim());
  return parseHistory(JSON.stringify(names));
}

function writeHistory(list: string[]) {
  const raw = JSON.stringify(list);
  try {
    window.localStorage.setItem(HISTORY_KEY, raw);
    historyFallbackRaw = undefined;
  } catch {
    historyFallbackRaw = raw;
  }
  listeners.forEach((l) => l());
}

// 履歴がまだ無ければ、今のタスク名で作っておく（削除より前に呼ぶ）
function ensureHistory() {
  if (getHistorySnapshot() === null) {
    writeHistory(seedHistory(parseTasks(getSnapshot())));
  }
}

// 同じ名前は重複させず、新しく使ったものを先頭にする
function addToHistory(name: string) {
  const prev = parseHistory(getHistorySnapshot());
  writeHistory([name, ...prev.filter((h) => h !== name)].slice(0, HISTORY_MAX));
}

function updateTasks(updater: (prev: Task[]) => Task[]) {
  ensureHistory();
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

// 「今日」はブラウザでだけ読む。サーバー描画中は空文字（＝期限切れなし）
function subscribeNever() {
  return () => {};
}
function getServerToday(): string {
  return "";
}

export default function Home() {
  const raw = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  // 完了直後で、まだ今の場所に残しているタスクのid（保存はしない）
  const [holdIds, setHoldIds] = useState<number[]>([]);
  const tasks = useMemo(
    () => sortForDisplay(parseTasks(raw), holdIds),
    [raw, holdIds],
  );
  const historyRaw = useSyncExternalStore(
    subscribe,
    getHistorySnapshot,
    getServerSnapshot,
  );
  const history = useMemo(
    () =>
      historyRaw === null
        ? seedHistory(parseTasks(raw))
        : parseHistory(historyRaw),
    [historyRaw, raw],
  );
  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState("");
  // ✨を出している最中のタスクid。保存はしない（再読み込みで消える）
  const [sparkleIds, setSparkleIds] = useState<number[]>([]);
  const today = useSyncExternalStore(
    subscribeNever,
    todayString,
    getServerToday,
  );

  // 入力候補: 入力履歴から、打った文字を含むものを最大5件
  const suggestions = useMemo(() => {
    const query = text.trim().toLowerCase();
    if (!query) return [];
    const result: string[] = [];
    for (const name of history) {
      const key = name.trim().toLowerCase();
      if (key === query || !key.includes(query)) continue;
      result.push(name);
      if (result.length >= 5) break;
    }
    return result;
  }, [history, text]);

  const addTask = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    updateTasks((prev) => [
      ...prev,
      {
        id: Date.now(),
        text: trimmed,
        done: false,
        ...(dueDate ? { dueDate } : {}),
      },
    ]);
    addToHistory(trimmed);
    setText("");
    setDueDate("");
  };

  const deleteTask = (id: number) => {
    if (!window.confirm("このタスクを削除しますか？")) return;
    updateTasks((prev) => prev.filter((t) => t.id !== id));
    clearSparkle(id);
  };

  // タスクごとのタイマー（移動用・✨を消す用）
  const timers = useRef(new Map<number, number[]>());
  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((ids) => ids.forEach((t) => window.clearTimeout(t)));
      map.clear();
    };
  }, []);

  // ✨と「今の場所に残す」状態をやめ、待っているタイマーも止める
  const clearSparkle = (id: number) => {
    timers.current.get(id)?.forEach((t) => window.clearTimeout(t));
    timers.current.delete(id);
    setSparkleIds((prev) => prev.filter((x) => x !== id));
    setHoldIds((prev) => prev.filter((x) => x !== id));
  };

  const toggleTask = (id: number) => {
    // 未完了 → 完了にした瞬間だけ✨を出す。戻したときは出さず、出ていたら消す
    const target = tasks.find((t) => t.id === id);
    if (target && !target.done) {
      clearSparkle(id);
      setSparkleIds((prev) => [...prev, id]);
      setHoldIds((prev) => [...prev, id]);
      timers.current.set(id, [
        // 約0.6秒後に一番下へ移動（完了の保存はすでに済んでいる）
        window.setTimeout(
          () => setHoldIds((prev) => prev.filter((x) => x !== id)),
          HOLD_MS,
        ),
        // 約1.8秒後に✨を片付ける
        window.setTimeout(() => clearSparkle(id), SPARKLE_MS),
      ]);
    } else {
      clearSparkle(id);
    }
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

        <form onSubmit={addTask} className="flex flex-wrap items-end gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="新しいタスクを入力"
            aria-label="新しいタスク"
            className="h-11 min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 text-base text-black dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
          />
          <div className="flex min-w-0 basis-full flex-col gap-1 sm:basis-auto">
            <label
              htmlFor="due-date"
              className="text-xs text-zinc-500 dark:text-zinc-400"
            >
              期限（任意）
            </label>
            <input
              id="due-date"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="date-field h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-white px-3 text-base text-black dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
            />
          </div>
          <button
            type="submit"
            className="h-11 min-w-20 shrink-0 rounded-lg bg-blue-600 px-4 text-base font-medium text-white hover:bg-blue-700"
          >
            追加
          </button>
        </form>

        {suggestions.length > 0 && (
          <ul aria-label="入力候補" className="mt-2 flex flex-wrap gap-2">
            {suggestions.map((name) => (
              <li key={name} className="min-w-0 max-w-full">
                <button
                  type="button"
                  onClick={() => setText(name)}
                  className="min-h-10 max-w-full truncate rounded-full border border-sky-200 bg-sky-50 px-4 text-base text-sky-800 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200 dark:hover:bg-sky-900"
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        )}

        {tasks.length === 0 ? (
          <p className="mt-6 text-base text-zinc-600 dark:text-zinc-400">
            タスクはまだありません。
          </p>
        ) : (
          <ul className="mt-6 flex flex-col gap-2">
            {tasks.map((task) => {
              const overdue =
                !task.done && !!task.dueDate && task.dueDate < today;
              return (
                <li
                  key={task.id}
                  className={`flex items-center gap-2 rounded-lg border py-2 pr-2 ${
                    task.done
                      ? "border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950"
                      : overdue
                        ? "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40"
                        : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
                  }`}
                >
                  <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-1 pr-1">
                    <span className="relative flex h-11 w-11 shrink-0 items-center justify-center">
                      <input
                        type="checkbox"
                        checked={task.done}
                        onChange={() => toggleTask(task.id)}
                        className="h-6 w-6 cursor-pointer accent-blue-600"
                      />
                      {task.done && sparkleIds.includes(task.id) && (
                        <span
                          // 移動後は作り直し、途中（0.6秒地点）から続けて見せる
                          key={holdIds.includes(task.id) ? "a" : "b"}
                          aria-hidden="true"
                          style={
                            holdIds.includes(task.id)
                              ? undefined
                              : { animationDelay: `-${HOLD_MS}ms` }
                          }
                          className="sparkle absolute -right-0.5 -top-0.5 z-10 text-[17px] leading-none"
                        >
                          ✨
                        </span>
                      )}
                    </span>
                    <span className="flex min-w-0 flex-col py-1">
                      <span
                        className={`break-words text-base ${
                          task.done
                            ? "text-zinc-500 line-through dark:text-zinc-500"
                            : "text-black dark:text-zinc-50"
                        }`}
                      >
                        {task.text}
                      </span>
                      {task.dueDate && (
                        <span
                          className={`text-sm ${
                            overdue
                              ? "text-red-700 dark:text-red-300"
                              : "text-zinc-600 dark:text-zinc-400"
                          }`}
                        >
                          期限: {task.dueDate}
                          {overdue && "（期限切れ）"}
                        </span>
                      )}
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
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
