import { useSyncExternalStore, type ReactNode } from "react";
import type { Customer, Deal, DealStatus, Task, User, Workspace } from "./api";
import { Icon, Money, roles, stages, Status } from "./ui";

export type Kind = "customers" | "deals" | "tasks" | "users";
export type RecordItem = Customer | Deal | Task | User;
export type OpenRecord = (kind: Kind, id: string) => void;

export const recordLabels: Record<Kind, { one: string; add: string; title: string }> = {
  customers: { one: "Клиент", add: "Новый клиент", title: "Карточка клиента" },
  deals: { one: "Сделка", add: "Новая сделка", title: "Карточка сделки" },
  tasks: { one: "Задача", add: "Новая задача", title: "Карточка задачи" },
  users: { one: "Сотрудник", add: "Новый сотрудник", title: "Карточка сотрудника" },
};

export function findRecord(data: Workspace, kind: Kind, id: string): RecordItem | undefined {
  return data[kind].find(item => item.id === id);
}

export function ownerLabel(data: Workspace, id: string) {
  return data.users.find(user => user.id === id)?.login ?? "—";
}

export function customerLabel(data: Workspace, id: string | null) {
  return data.customers.find(customer => customer.id === id)?.name ?? "—";
}

export function dealLabel(data: Workspace, id: string | null) {
  return data.deals.find(deal => deal.id === id)?.title ?? "—";
}

export function NewRecord({ kind, onClick }: { kind: Kind; onClick: () => void }) {
  return <button type="button" className="button primary" onClick={onClick} aria-label={recordLabels[kind].add}>
    <Icon name="plus"/>{recordLabels[kind].one}
  </button>;
}

type Cell = { value: ReactNode; css?: string };
const cell = (value: ReactNode, css?: string): Cell => ({ value, css });

const compactQuery = "(max-width: 640px)";

function subscribeToWidth(onChange: () => void) {
  const media = window.matchMedia?.(compactQuery);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

function compactWidth() {
  return window.matchMedia?.(compactQuery).matches ?? false;
}

function Table({ rows, headers, label }: { rows: { id: string; cells: Cell[] }[]; headers: Cell[]; label: string }) {
  const compact = useSyncExternalStore(subscribeToWidth, compactWidth);
  if (!rows.length) return <p className="empty">Нет записей по этим условиям.</p>;
  if (compact) return <ul className="record-list" aria-label={label} role="list">
    {rows.map(row => <li key={row.id}>
      <div>{row.cells[0].value}</div>
      <div className="record-list-meta">{row.cells.slice(1).filter(item => item.css !== "desktop-cell").map((item, index) =>
        <div key={index}>{item.value}</div>
      )}</div>
    </li>)}
  </ul>;
  return <table className="table" aria-label={label}>
    <thead><tr>{headers.map(({ value, css }, index) => <th className={css} key={index} scope="col">{value}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>{row.cells.map(({ value, css }, index) => <td className={css} key={index}>{value}</td>)}</tr>)}</tbody>
  </table>;
}

function rowName(label: string, onClick: () => void, meta?: string) {
  return <><button className="row-link" type="button" onClick={onClick}>{label}</button>
    {meta && meta !== "—" && <span className="record-meta">{meta}</span>}</>;
}

export function DealTable({ deals, data, open, summary = false }: { deals: Deal[]; data: Workspace; open: OpenRecord; summary?: boolean }) {
  const headers = [cell("Сделка"), cell("Статус"), cell("Сумма", "amount")];
  if (!summary) headers.push(cell("Ответственный", "desktop-cell"));
  const rows = deals.map(deal => ({
    id: deal.id,
    cells: [
      cell(rowName(deal.title, () => open("deals", deal.id), customerLabel(data, deal.customer_id))),
      cell(<Status value={deal.status}/>),
      cell(<Money amount={deal.amount}/>, "amount"),
      ...(!summary ? [cell(ownerLabel(data, deal.assigned_to), "desktop-cell")] : []),
    ],
  }));
  return <Table label={summary ? "Последние сделки" : "Сделки"} rows={rows} headers={headers}/>;
}

export function CustomerTable({ customers, data, open }: { customers: Customer[]; data: Workspace; open: OpenRecord }) {
  return <Table label="Клиенты" headers={[cell("Клиент"), cell("Телефон", "desktop-cell"), cell("Владелец")]}
    rows={customers.map(customer => ({
      id: customer.id,
      cells: [
        cell(<>{rowName(customer.name, () => open("customers", customer.id))}
          {customer.phone && <small className="mobile-meta muted">{customer.phone}</small>}</>),
        cell(customer.phone ?? "—", "desktop-cell"),
        cell(ownerLabel(data, customer.owner_id)),
      ],
    }))}/>;
}

export function TaskTable({ data, open }: { data: Workspace; open: OpenRecord }) {
  return <Table label="Задачи" headers={[cell("Задача"), cell("Статус"), cell("Исполнитель", "desktop-cell")]}
    rows={data.tasks.map(task => ({
      id: task.id,
      cells: [
        cell(rowName(task.title, () => open("tasks", task.id), dealLabel(data, task.deal_id))),
        cell(<Status value={task.status}/>),
        cell(ownerLabel(data, task.assigned_to), "desktop-cell"),
      ],
    }))}/>;
}

export function UserTable({ data, open }: { data: Workspace; open: OpenRecord }) {
  return <Table label="Сотрудники" headers={[cell("Логин"), cell("Роль"), cell("Почта", "desktop-cell")]}
    rows={data.users.map(user => ({
      id: user.id,
      cells: [cell(rowName(user.login, () => open("users", user.id))), cell(roles[user.role]), cell(user.email || "—", "desktop-cell")],
    }))}/>;
}

export function Dashboard({ data, open, complete, saving }: {
  data: Workspace; open: OpenRecord; complete: (task: Task) => void; saving: ReadonlySet<string>;
}) {
  const openTasks = data.tasks.filter(task => task.status === "open");
  return <>
    <div className="metrics" aria-label="Сделки по статусам">
      {(Object.keys(stages) as DealStatus[]).map(stage => {
        const count = data.summary.deals[stage] ?? 0;
        return <a className="metric" href={"#deals/" + stage} data-stage={stage === "in_progress" ? "progress" : stage}
          aria-label={count + " " + stages[stage]} key={stage}>
          <span className="number">{count}</span><span className="metric-label">{stages[stage]}</span>
        </a>;
      })}
    </div>
    <div className="dashboard-grid">
      <section className="panel">
        <div className="panel-head"><h2>Открытые задачи <span className="muted">{data.summary.open_tasks}</span></h2><a className="text-link" href="#tasks">Все задачи</a></div>
        {openTasks.length === 0 ? <p className="empty">Нет открытых задач.</p> : <ul className="activity">
          {openTasks.slice(0, 5).map(task => <li key={task.id}>
            <button type="button" onClick={() => open("tasks", task.id)}>
              <span><span className="record-name">{task.title}</span>
                {task.deal_id && <span className="record-meta">{dealLabel(data, task.deal_id)}</span>}</span>
              <Status value="open"/>
            </button>
            <button type="button" className="queue-done" onClick={() => complete(task)} disabled={saving.has(task.id)}
              aria-label={"Отметить готовой: " + task.title} title="Отметить готовой"><Icon name="check"/></button>
          </li>)}
        </ul>}
      </section>
      <section className="panel">
        <div className="panel-head"><h2>Последние сделки</h2><a className="text-link" href="#deals">Все сделки</a></div>
        <DealTable deals={data.deals.slice(0, 5)} data={data} open={open} summary/>
      </section>
    </div>
  </>;
}
