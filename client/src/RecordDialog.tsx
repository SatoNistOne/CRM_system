import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { api, Customer, CustomerNote, Deal, Task, User, Workspace } from "./api";
import { customerLabel, ownerLabel, recordLabels, type Kind, type RecordItem } from "./Records";
import { ErrorBox, Icon, Money, roles, Status, statuses, TaskDeadline } from "./ui";

export interface Editor {
  kind: Kind;
  id?: string;
  edit: boolean;
}

type Save = (kind: Kind, id: string | undefined, changes: object) => Promise<void>;
type Mutate = (path: string, options: { method: "PATCH" | "DELETE"; body?: object }, message: string) => Promise<void>;
type Request = ReturnType<typeof api>;
type HandleRequestError = (error: unknown) => void;

function entries(kind: Kind, item: RecordItem, data: Workspace, today: Date): [string, ReactNode][] {
  if (kind === "customers") {
    const customer = item as Customer;
    return [["Имя клиента", customer.name], ["Телефон", customer.phone || "—"],
      ["Почта", customer.email || "—"], ["Владелец", ownerLabel(data, customer.owner_id)]];
  }
  if (kind === "deals") {
    const deal = item as Deal;
    return [["Название", deal.title], ["Клиент", customerLabel(data, deal.customer_id)], ["Сумма", <Money amount={deal.amount}/>],
      ["Статус", <Status value={deal.status}/>], ["Ответственный", ownerLabel(data, deal.assigned_to)]];
  }
  if (kind === "tasks") {
    const task = item as Task;
    return [["Название", task.title], ["Сделка", task.deal_title ?? "—"], ["Статус", <Status value={task.status}/>],
      ["Срок", <TaskDeadline task={task} today={today}/>], ["Исполнитель", ownerLabel(data, task.assigned_to)]];
  }
  const user = item as User;
  const details: [string, ReactNode][] = [["Логин", user.login], ["Роль", roles[user.role]], ["Почта", user.email || "—"]];
  if (user.archived_at) details.push(["Доступ отключён", new Date(user.archived_at).toLocaleString("ru-RU")]);
  return details;
}

function Assignment({ name, label, data, value }: { name: string; label: string; data: Workspace; value?: string }) {
  if (data.user.role !== "admin") return null;
  const archived = data.archivedUsers.find(user => user.id === value);
  return <label>{label}<select name={name} defaultValue={value ?? data.user.id}>
    {archived && <option value={archived.id} disabled>{archived.login} (архив)</option>}
    {data.users.map(user => <option key={user.id} value={user.id}>{user.login}</option>)}
  </select></label>;
}

function FormFields({ kind, item, data }: { kind: Kind; item?: RecordItem; data: Workspace }) {
  if (kind === "customers") {
    const customer = item as Customer | undefined;
    return <>
      <label>Имя клиента<input name="name" required maxLength={160} defaultValue={customer?.name}/></label>
      <label>Телефон<input name="phone" type="tel" maxLength={40} defaultValue={customer?.phone ?? ""}/></label>
      <label>Электронная почта<input name="email" type="email" maxLength={254} defaultValue={customer?.email ?? ""}/></label>
      <Assignment name="owner_id" label="Владелец" data={data} value={customer?.owner_id}/>
    </>;
  }
  if (kind === "deals") {
    const deal = item as Deal | undefined;
    const archivedCustomer = data.archivedCustomers.find(customer => customer.id === deal?.customer_id);
    return <>
      <label>Название<input name="title" required maxLength={160} defaultValue={deal?.title}/></label>
      <label>Клиент<select name="customer_id" required={!deal || !!deal.customer_id} defaultValue={deal?.customer_id ?? ""}>
        <option value="" disabled>{deal ? "Клиент недоступен" : "Выбери клиента"}</option>
        {archivedCustomer && <option value={archivedCustomer.id} disabled>{archivedCustomer.name} (архив)</option>}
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
    const archivedDeal = data.archivedDeals.find(deal => deal.id === task?.deal_id);
    return <>
      <label>Название<input name="title" required maxLength={160} defaultValue={task?.title}/></label>
      <label>Связанная сделка<select name="deal_id" defaultValue={task?.deal_id ?? ""}>
        <option value="">{!task?.deal_id && task?.deal_title ? task.deal_title + " (связь сохранится)" : "Без сделки"}</option>
        {archivedDeal && <option value={archivedDeal.id} disabled>{archivedDeal.title} (архив)</option>}
        {data.deals.map(deal => <option key={deal.id} value={deal.id}>{deal.title}</option>)}
      </select></label>
      <label>Статус<select name="status" defaultValue={task?.status ?? "open"}>
        <option value="open">Открыта</option><option value="done">Готова</option>
      </select></label>
      <label>Срок<input name="due_date" type="date" defaultValue={task?.due_date ?? ""}/></label>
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

function CustomerHistory({ customerId, editable, request, onRequestError }: {
  customerId: string; editable: boolean; request: Request; onRequestError: HandleRequestError;
}) {
  const [notes, setNotes] = useState<CustomerNote[]>();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const path = "/customers/" + customerId + "/notes";

  useEffect(() => {
    const controller = new AbortController();
    void request<CustomerNote[]>(path, { signal: controller.signal }).then(setNotes).catch(error => {
      if (controller.signal.aborted) return;
      onRequestError(error);
      setError(error instanceof Error ? error.message : "Не удалось загрузить историю.");
    });
    return () => controller.abort();
  }, [onRequestError, path, request]);

  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !text.trim()) return;
    setError("");
    setPending(true);
    try {
      const note = await request<CustomerNote>(path, { method: "POST", body: { text: text.trim() } });
      setNotes(previous => [note, ...(previous ?? [])]);
      setText("");
    } catch (error) {
      onRequestError(error);
      setError(error instanceof Error ? error.message : "Не удалось сохранить заметку.");
    } finally {
      setPending(false);
    }
  }

  return <section className="fields customer-history" aria-labelledby="history-title">
    <h3 id="history-title">История клиента</h3>
    {error && <ErrorBox message={error}/>}
    {notes?.length ? <ul className="note-list">{notes.map(note => <li key={note.id}>
      <small className="muted">{note.author_login} · <time dateTime={note.created_at}>{new Date(note.created_at).toLocaleString("ru-RU")}</time></small>
      <p>{note.text}</p>
    </li>)}</ul> : notes && <p className="muted">Заметок пока нет.</p>}
    {notes && editable && <form className="note-form" onSubmit={addNote}>
      <label>Новая заметка<textarea required rows={3} maxLength={2000} value={text}
        onChange={event => setText(event.target.value)} disabled={pending}/></label>
      <button type="submit" className="button" disabled={pending || !text.trim()}>Добавить заметку</button>
    </form>}
  </section>;
}

function ArchiveEmployeeFields({ userId, data }: { userId: string; data: Workspace }) {
  const deals = data.deals.filter(deal => deal.assigned_to === userId
    && (deal.status === "new" || deal.status === "in_progress"));
  const tasks = data.tasks.filter(task => task.assigned_to === userId);
  const customers = [...data.customers, ...data.archivedCustomers].filter(customer => customer.owner_id === userId);
  return <>
    <p>Доступ будет отключён, профиль появится в архиве.</p>
    <p>Открытые сделки — {deals.length}. Открытые задачи — {tasks.length}. Клиенты — {customers.length}.</p>
    {(deals.length > 0 || tasks.length > 0) && <details>
      <summary>Список открытых дел</summary>
      <ul>
        {deals.map(deal => <li key={deal.id}>Сделка — {deal.title}</li>)}
        {tasks.map(task => <li key={task.id}>Задача — {task.title}</li>)}
      </ul>
    </details>}
    {(deals.length > 0 || tasks.length > 0 || customers.length > 0) && <label>
      Передать открытые сделки, задачи и клиентов
      <select name="transfer_to" defaultValue="">
        <option value="">Оставить за сотрудником</option>
        {data.users.filter(user => user.id !== userId).map(user =>
          <option key={user.id} value={user.id}>{user.login}</option>
        )}
      </select>
    </label>}
  </>;
}

export function RecordDialog({ editor, item, data, today, close, edit, save, mutate, request, onRequestError }: {
  editor: Editor; item?: RecordItem; data: Workspace; today: Date; close: () => void; edit: () => void;
  save: Save; mutate: Mutate; request: Request; onRequestError: HandleRequestError;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [action, setAction] = useState<"remove" | "password" | "archive" | "restore">();
  const { kind, id } = editor;
  const canArchive = kind === "customers" || kind === "deals";
  const isArchived = Boolean(item && "archived_at" in item && item.archived_at);
  const activeEmployee = kind === "users" && item && !(item as User).archived_at;
  const restoringEmployee = kind === "users" && action === "restore";
  const passwordAction = action === "password" || restoringEmployee;
  const removeTitle = kind === "tasks" ? "Удалить задачу" : "Удалить сотрудника";
  const archiveTitle = restoringEmployee ? "Восстановить сотрудника"
    : action === "archive" ? "Перенести в архив" : "Восстановить из архива";
  const changingArchive = action === "archive" || action === "restore";
  const title = changingArchive ? archiveTitle : action === "password" ? "Сбросить пароль" : action === "remove" ? removeTitle
    : !id ? recordLabels[kind].add : editor.edit ? "Редактирование" : recordLabels[kind].title;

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

    for (const field of ["phone", "email", "deal_id", "due_date"]) {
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

  async function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !id) return;
    const form = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      const path = "/" + kind + "/" + id;
      if (passwordAction) {
        const endpoint = restoringEmployee ? "/restore" : "/password";
        await mutate(path + endpoint, { method: "PATCH", body: { password: form.get("password") } },
          restoringEmployee ? "Доступ сотрудника восстановлен" : "Пароль изменён");
      } else if (changingArchive) {
        const archived = action === "archive";
        await mutate(path + "/archive", { method: "PATCH", body: { archived } },
          archived ? "Запись перенесена в архив" : "Запись восстановлена");
      } else {
        const recipient = form.get("transfer_to");
        const query = typeof recipient === "string" && recipient ? "?transfer_to=" + encodeURIComponent(recipient) : "";
        await mutate(path + query, { method: "DELETE" }, kind === "tasks" ? "Задача удалена" : "Сотрудник перенесён в архив");
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось выполнить действие.");
      setPending(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="editor-title" onCancel={event => { event.preventDefault(); if (!pending) close(); }}>
    <header className="editor-head"><h2 id="editor-title">{title}</h2>
      <button type="button" className="icon-button" aria-label="Закрыть" onClick={close} disabled={pending}><Icon name="close"/></button>
    </header>
    {action && id ? <form onSubmit={submitAction}>
      <div className="fields">
        {error && <ErrorBox message={error}/>}
        {passwordAction ? <>
          <p>{restoringEmployee ? "Сотрудник сможет войти с новым паролем." : "Текущие сеансы сотрудника завершатся."}</p>
          <label>Новый пароль<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label>
        </> : changingArchive ? <p>{action === "restore" ? "Запись вернётся в рабочий список."
          : kind === "customers" ? "Клиент исчезнет из рабочего списка. Сделки и заметки сохранятся."
            : "Сделка исчезнет из рабочего списка. Связанные задачи сохранятся."}</p>
          : kind === "users" ? <ArchiveEmployeeFields userId={id} data={data}/>
          : <p>Задача будет удалена без возможности восстановления.</p>}
      </div>
      <footer className="actions">
        <button type="button" className="button" disabled={pending} onClick={() => { setAction(undefined); setError(""); }}>Отмена</button>
        <button type="submit" className={"button " + (action === "remove" || action === "archive" ? "danger" : "primary")} disabled={pending}>
          {pending ? "Выполняем…" : changingArchive ? archiveTitle
            : action === "password" ? "Сохранить пароль" : kind === "users" ? "Отключить и архивировать" : removeTitle}
        </button>
      </footer>
    </form> : editor.edit ? <form onSubmit={submit}>
      <div className="fields">
        {error && <ErrorBox message={error}/>}
        <FormFields kind={kind} item={item} data={data}/>
      </div>
      <footer className="actions">
        <button type="button" className="button" disabled={pending} onClick={close}>Отмена</button>
        <button type="submit" className="button primary" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</button>
      </footer>
    </form> : item && <>
      <div className="fields"><dl className="details-list">{entries(kind, item, data, today).map(([label, value]) =>
        <div key={label} style={{ display: "contents" }}><dt>{label}</dt><dd>{value}</dd></div>
      )}</dl></div>
      {kind === "customers" && id && <CustomerHistory customerId={id} editable={!isArchived} request={request} onRequestError={onRequestError}/>}
      <footer className="actions">
        {(kind === "tasks" || activeEmployee) &&
          <button type="button" className="button danger" onClick={() => setAction("remove")}>{removeTitle}</button>}
        {activeEmployee && <button type="button" className="button" onClick={() => setAction("password")}>Сбросить пароль</button>}
        {kind === "users" && isArchived && <button type="button" className="button primary" onClick={() => setAction("restore")}>
          Восстановить сотрудника
        </button>}
        {canArchive && <button type="button" className={"button " + (isArchived ? "primary" : "danger")}
          onClick={() => setAction(isArchived ? "restore" : "archive")}>
          {isArchived ? "Восстановить из архива" : "Перенести в архив"}
        </button>}
        {!isArchived && <button type="button" className="button primary" onClick={edit}>Редактировать</button>}
      </footer>
    </>}
  </dialog>;
}
