import type { ReactNode } from "react";
import type { DealStatus, Role, Task, TaskStatus } from "./api";

export const sections = {
  dashboard: "Сводка",
  customers: "Клиенты",
  deals: "Сделки",
  tasks: "Задачи",
  users: "Сотрудники",
  archive: "Архив",
} as const;

export type Page = keyof typeof sections;

const icons = {
  dashboard: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  customers: <><circle cx="9" cy="7" r="3"/><path d="M3 20v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3M16 4a3 3 0 0 1 0 6m2 4a4 4 0 0 1 3 4v2"/></>,
  deals: <><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M3 12a20 20 0 0 0 18 0m-9 1v3"/></>,
  tasks: <><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 5V3m8 2V3M8 13l3 3 5-5"/></>,
  users: <><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="10" r="1.5"/><path d="M5.5 15h5M13 10h5m-5 4h5"/></>,
  archive: <><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9m-9 4h4"/></>,
  brand: <path d="M4 20V4h5v7l6-7h5l-7 8 7 8h-5l-6-7v7z"/>,
  plus: <path d="M12 5v14M5 12h14"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  check: <path d="m5 12 4 4L19 6"/>,
  moon: <path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/></>,
  sidebar: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/></>,
};

export function Icon({ name }: { name: keyof typeof icons }) {
  return <span className="ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg></span>;
}

export function Brand() {
  return <span className="brand"><span className="brand-mark"><Icon name="brand"/></span><span className="brand-name">Контур CRM</span></span>;
}

export function PageHeading({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return <header className="page-head"><div><h1 tabIndex={-1}>{title}</h1><p className="muted">{description}</p></div>{children}</header>;
}

export const stages: Record<DealStatus, string> = {
  new: "Новые", in_progress: "В работе", won: "Заключены", lost: "Не состоялись",
};

export const statuses: Record<DealStatus | TaskStatus, string> = {
  new: "Новая", in_progress: "В работе", won: "Заключена", lost: "Не состоялась",
  open: "Открыта", done: "Готова",
};

export const roles: Record<Role, string> = { admin: "Администратор", manager: "Менеджер" };

export function Status({ value }: { value: keyof typeof statuses }) {
  const css = value === "in_progress" ? "progress" : value;
  return <span className={"status " + css}>{statuses[value]}</span>;
}

export function isOverdue(task: Task, today: Date): boolean {
  return Boolean(task.status === "open" && task.due_date
    && new Date(task.due_date + "T23:59:59.999").getTime() < today.getTime());
}

export function TaskDeadline({ task, today }: { task: Task; today: Date }) {
  if (!task.due_date) return <>—</>;
  const overdue = isOverdue(task, today);
  return <time className={overdue ? "overdue" : undefined} dateTime={task.due_date}>
    {new Date(task.due_date + "T00:00:00").toLocaleDateString("ru-RU")}{overdue && " · Просрочена"}
  </time>;
}

const rubles = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 2, minimumFractionDigits: 0 });
export function Money({ amount }: { amount: string }) {
  return <span className="money">{rubles.format(Number(amount))}</span>;
}

export function ErrorBox({ message }: { message: string }) {
  return <p className="error-box" role="alert">{message}</p>;
}
