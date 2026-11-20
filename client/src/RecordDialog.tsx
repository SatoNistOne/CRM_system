import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Customer, Deal, Task, User, Workspace } from "./api";
import { customerLabel, dealLabel, ownerLabel, recordLabels, type Kind, type RecordItem } from "./Records";
import { ErrorBox, Icon, Money, roles, Status, statuses } from "./ui";

export interface Editor {
  kind: Kind;
  id?: string;
  edit: boolean;
}

type Save = (kind: Kind, id: string | undefined, changes: object) => Promise<void>;

function entries(kind: Kind, item: RecordItem, data: Workspace): [string, ReactNode][] {
  if (kind === "customers") {
    const customer = item as Customer;
    return [["Имя клиента", customer.name], ["Телефон", customer.phone || "—"], ["Владелец", ownerLabel(data, customer.owner_id)]];
  }
  if (kind === "deals") {
    const deal = item as Deal;
    return [["Название", deal.title], ["Клиент", customerLabel(data, deal.customer_id)], ["Сумма", <Money amount={deal.amount}/>],
      ["Статус", <Status value={deal.status}/>], ["Ответственный", ownerLabel(data, deal.assigned_to)]];
  }
  if (kind === "tasks") {
    const task = item as Task;
    return [["Название", task.title], ["Сделка", dealLabel(data, task.deal_id)], ["Статус", <Status value={task.status}/>], ["Исполнитель", ownerLabel(data, task.assigned_to)]];
  }
  const user = item as User;
  return [["Логин", user.login], ["Роль", roles[user.role]], ["Почта", user.email || "—"]];
}

function Assignment({ name, label, data, value }: { name: string; label: string; data: Workspace; value?: string }) {
  if (data.user.role !== "admin") return null;
  return <label>{label}<select name={name} defaultValue={value ?? data.user.id}>
    {data.users.map(user => <option key={user.id} value={user.id}>{user.login}</option>)}
  </select></label>;
}

function FormFields({ kind, item, data }: { kind: Kind; item?: RecordItem; data: Workspace }) {
  if (kind === "customers") {
    const customer = item as Customer | undefined;
    return <>
      <label>Имя клиента<input name="name" required maxLength={160} defaultValue={customer?.name}/></label>
      <label>Телефон<input name="phone" type="tel" maxLength={40} defaultValue={customer?.phone ?? ""}/></label>
      <Assignment name="owner_id" label="Владелец" data={data} value={customer?.owner_id}/>
    </>;
  }
  if (kind === "deals") {
    const deal = item as Deal | undefined;
    return <>
      <label>Название<input name="title" required maxLength={160} defaultValue={deal?.title}/></label>
      <label>Клиент<select name="customer_id" required={!deal || !!deal.customer_id} defaultValue={deal?.customer_id ?? ""}>
        <option value="" disabled>{deal ? "Клиент недоступен" : "Выбери клиента"}</option>
        {data.customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
      </select></label>
      <label>Сумма, ₽<input name="amount" type="number" min={0} max={999999999999.99} step=".01" defaultValue={deal?.amount ?? "0"} required/></label>
      <label>Статус<select name="status" defaultValue={deal?.status ?? "new"}>
        {(["new", "in_progress", "won", "lost"] as const).map(status => <option key={status} value={status}>{statuses[status]}</option>)}
      </select></label>
      <Assignment name="assigned_to" label="Ответственный" data={data} value={deal?.assigned_to}/>
    </>;
  }
  if (kind === "tasks") {
    const task = item as Task | undefined;
    return <>
      <label>Название<input name="title" required maxLength={160} defaultValue={task?.title}/></label>
      <label>Связанная сделка<select name="deal_id" defaultValue={task?.deal_id ?? ""}>
        <option value="">Без доступной сделки</option>
        {data.deals.map(deal => <option key={deal.id} value={deal.id}>{deal.title}</option>)}
      </select></label>
      <label>Статус<select name="status" defaultValue={task?.status ?? "open"}>
        <option value="open">Открыта</option><option value="done">Готова</option>
      </select></label>
      <Assignment name="assigned_to" label="Исполнитель" data={data} value={task?.assigned_to}/>
    </>;
  }
  const user = item as User | undefined;
  return <>
    {user ? <label>Логин<input value={user.login} readOnly/></label>
      : <label>Пароль<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label>}
    <label>Электронная почта<input name="email" type="email" maxLength={254} defaultValue={user?.email ?? ""}/></label>
    <label>Роль<select name="role" defaultValue={user?.role ?? "manager"}>
      <option value="manager">Менеджер</option><option value="admin">Администратор</option>
    </select></label>
  </>;
}

export function RecordDialog({ editor, item, data, close, edit, save }: {
  editor: Editor; item?: RecordItem; data: Workspace; close: () => void; edit: () => void; save: Save;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { kind, id } = editor;
  const title = !id ? recordLabels[kind].add : editor.edit ? "Редактирование" : recordLabels[kind].title;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries([...form].map(([key, value]) =>
      [key, key === "password" ? String(value) : String(value).trim()]
    )) as Record<string, string | null>;

    if (values.name === "" || values.title === "") {
      setError("Введи название.");
      return;
    }

    for (const field of ["phone", "email", "deal_id"]) {
      if (values[field] === "") values[field] = null;
    }
    if (values.customer_id === "") delete values.customer_id;
    const original = item as unknown as Record<string, unknown> | undefined;
    const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => original?.[key] !== value));
    if (id && !Object.keys(changes).length) {
      close();
      return;
    }
    if (kind === "users" && changes.role && (id || changes.role === "admin")
      && !window.confirm("Подтвердить назначение роли?")) return;

    setError("");
    setPending(true);
    try {
      await save(kind, id, changes);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось сохранить.");
      setPending(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="editor-title" onCancel={event => { event.preventDefault(); if (!pending) close(); }}>
    <header className="editor-head"><h2 id="editor-title">{title}</h2>
      <button type="button" className="icon-button" aria-label="Закрыть" onClick={close} disabled={pending}><Icon name="close"/></button>
    </header>
    {editor.edit ? <form onSubmit={submit}>
      <div className="fields">
        {error && <ErrorBox message={error}/>}
        <FormFields kind={kind} item={item} data={data}/>
      </div>
      <footer className="actions">
        <button type="button" className="button" disabled={pending} onClick={close}>Отмена</button>
        <button type="submit" className="button primary" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</button>
      </footer>
    </form> : item && <>
      <div className="fields"><dl className="details-list">{entries(kind, item, data).map(([label, value]) =>
        <div key={label} style={{ display: "contents" }}><dt>{label}</dt><dd>{value}</dd></div>
      )}</dl></div>
      <footer className="actions"><button type="button" className="button primary" onClick={edit}>Редактировать</button></footer>
    </>}
  </dialog>;
}
