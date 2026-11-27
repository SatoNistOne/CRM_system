export type Role = "admin" | "manager";
export type DealStatus = "new" | "in_progress" | "won" | "lost";
export type TaskStatus = "open" | "done";

export interface User {
  id: string;
  login: string;
  email: string | null;
  role: Role;
  archived_at: string | null;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  owner_id: string;
  archived_at: string | null;
}

export interface CustomerNote {
  id: string;
  text: string;
  author_login: string;
  created_at: string;
}

export interface Deal {
  id: string;
  title: string;
  customer_id: string | null;
  assigned_to: string;
  amount: string;
  status: DealStatus;
  archived_at: string | null;
}

export interface Task {
  id: string;
  title: string;
  deal_id: string | null;
  deal_title: string | null;
  assigned_to: string;
  status: TaskStatus;
  due_date: string | null;
}

export interface Summary {
  deals: Record<DealStatus, number>;
  open_tasks: number;
}

export interface Session {
  access_token: string;
  expires_at: string;
  user: User;
}

export interface Workspace {
  user: User;
  users: User[];
  archivedUsers: User[];
  customers: Customer[];
  archivedCustomers: Customer[];
  deals: Deal[];
  archivedDeals: Deal[];
  tasks: Task[];
  archivedTasks: Task[];
  summary: Summary;
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function readSetting(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function saveSetting(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch {}
}

export function serverOrigin(): string {
  const desktop = location.protocol === "crm:";
  const android = location.origin === "https://localhost";
  if (!desktop && !android) return location.origin;

  const address = import.meta.env.VITE_API_URL || (desktop ? "http://127.0.0.1:8000" : "");
  let url: URL;
  try { url = new URL(address.trim()); } catch {
    throw new Error("Адрес сервера не задан в настройках сборки.");
  }

  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("В сборке задан неверный адрес сервера.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && desktop)) {
    throw new Error("Для сервера нужен HTTPS. Локальная разработка на ПК допускает HTTP.");
  }
  return url.origin;
}

export function api(origin: string, token?: string) {
  return async function request<T>(path: string, { signal, body, method = "GET" }: {
    signal?: AbortSignal;
    body?: object;
    method?: "GET" | "POST" | "PATCH" | "DELETE";
  } = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = "Bearer " + token;
    if (body) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await fetch(origin + path, {
        method, headers, signal, body: body && JSON.stringify(body), redirect: "error", credentials: "omit",
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ApiError(0, "Не удалось связаться с сервером. Проверь подключение.");
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { detail?: unknown } | null;
      const defaults: Record<number, string> = {
        401: "Сессия истекла. Войди снова.",
        403: "Недостаточно прав.",
        404: "Запись недоступна.",
        409: "Изменение конфликтует с данными.",
        422: "Проверь заполнение полей.",
      };
      throw new ApiError(response.status, typeof payload?.detail === "string"
        ? payload.detail : defaults[response.status] || "Ошибка сервера. Повтори позже.");
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  };
}

export async function loadWorkspace(request: ReturnType<typeof api>, signal: AbortSignal): Promise<Workspace> {
  const user = await request<User>("/auth/me", { signal });
  const [users, archivedUsers, customers, archivedCustomers, deals, archivedDeals, tasks, archivedTasks, summary] = await Promise.all([
    user.role === "admin" ? request<User[]>("/users", { signal }) : Promise.resolve([user]),
    user.role === "admin" ? request<User[]>("/users?archived=true", { signal }) : Promise.resolve([]),
    request<Customer[]>("/customers", { signal }),
    request<Customer[]>("/customers?archived=true", { signal }),
    request<Deal[]>("/deals", { signal }),
    request<Deal[]>("/deals?archived=true", { signal }),
    request<Task[]>("/tasks", { signal }),
    request<Task[]>("/tasks?archived=true", { signal }),
    request<Summary>("/stats/summary", { signal }),
  ]);
  return { user, users, archivedUsers, customers, archivedCustomers, deals, archivedDeals, tasks, archivedTasks, summary };
}
