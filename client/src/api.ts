export type Role = "admin" | "manager";
export type DealStatus = "new" | "in_progress" | "won" | "lost";
export type TaskStatus = "open" | "done";

export interface User {
  id: string;
  login: string;
  email: string | null;
  role: Role;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  owner_id: string;
}

export interface Deal {
  id: string;
  title: string;
  customer_id: string | null;
  assigned_to: string;
  amount: string;
  status: DealStatus;
}

export interface Task {
  id: string;
  title: string;
  deal_id: string | null;
  assigned_to: string;
  status: TaskStatus;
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
  customers: Customer[];
  deals: Deal[];
  tasks: Task[];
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

export function serverOrigin(address: string): string {
  let url: URL;
  try { url = new URL(address.trim()); } catch {
    throw new Error("Введи адрес сервера, например https://crm.example.org.");
  }

  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Укажи адрес сервера без пути и учётных данных.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && location.origin !== "https://localhost")) {
    throw new Error("Для сервера нужен HTTPS. Локальная разработка на ПК допускает HTTP.");
  }
  return url.origin;
}

export function api(origin: string, token?: string) {
  return async function request<T>(path: string, { signal, body, method = "GET" }: {
    signal?: AbortSignal;
    body?: object;
    method?: "GET" | "POST" | "PATCH";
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
      throw new ApiError(0, "Не удалось связаться с сервером. Проверь адрес и подключение.");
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
    return response.json() as Promise<T>;
  };
}

export async function loadWorkspace(request: ReturnType<typeof api>, signal: AbortSignal): Promise<Workspace> {
  const user = await request<User>("/auth/me", { signal });
  const [users, customers, deals, tasks, summary] = await Promise.all([
    user.role === "admin" ? request<User[]>("/users", { signal }) : Promise.resolve([user]),
    request<Customer[]>("/customers", { signal }),
    request<Deal[]>("/deals", { signal }),
    request<Task[]>("/tasks", { signal }),
    request<Summary>("/stats/summary", { signal }),
  ]);
  return { user, users, customers, deals, tasks, summary };
}
