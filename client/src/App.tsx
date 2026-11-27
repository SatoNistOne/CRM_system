import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { api, ApiError, loadWorkspace, readSetting, saveSetting, type DealStatus, type Session, type Task, type User, type Workspace } from "./api";
import { Login } from "./Login";
import { connectNotifications } from "./realtime";
import { RecordDialog, type Editor } from "./RecordDialog";
import { CustomerTable, Dashboard, DealTable, findRecord, NewRecord, TaskTable, UserTable, type Kind } from "./Records";
import { Brand, ErrorBox, Icon, isOverdue, PageHeading, roles, sections, stages, type Page } from "./ui";

const sessionExpired = "Сессия истекла. Войди снова.";
const descriptions: Record<Page, string> = {
  dashboard: "Сделки и задачи",
  customers: "Контакты и владельцы записей",
  deals: "Сделки и ответственные",
  tasks: "Поручения и исполнители",
  users: "Доступ сотрудников к CRM",
  archive: "Архивные записи и завершённые задачи",
};

function currentRoute(): { page: Page; status: DealStatus | "" } {
  const [target, filter] = location.hash.slice(1).split("/");
  const page = Object.hasOwn(sections, target) ? target as Page : "dashboard";
  const status = page === "deals" && Object.hasOwn(stages, filter ?? "") ? filter as DealStatus : "";
  return { page, status };
}

export function App() {
  const [dark, setDark] = useState(() => readSetting("crm.theme") === "dark");
  const [login, setLogin] = useState<{ origin: string; session: Session }>();
  const [reason, setReason] = useState("");
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);

  const themeLabel = dark ? "Включить светлую тему" : "Включить тёмную тему";
  const theme = <button type="button" className="theme" aria-label={themeLabel} title={themeLabel}
    onClick={() => { saveSetting("crm.theme", dark ? "light" : "dark"); setDark(!dark); }}>
    <Icon name={dark ? "sun" : "moon"}/>
  </button>;

  const logout = useCallback((token: string, reason = "") => {
    setLogin(current => current?.session.access_token === token ? undefined : current);
    setReason(reason);
  }, []);

  if (!login) return <Login theme={theme} reason={reason} onLogin={(origin, session) => {
    history.replaceState(null, "", location.pathname + location.search + "#dashboard");
    setReason("");
    setLogin({ origin, session });
  }}/>;
  const { origin, session } = login;
  return <Authenticated key={session.access_token} origin={origin} session={session} theme={theme} logout={logout}/>;
}

function Authenticated({ origin, session, theme, logout }: {
  origin: string; session: Session; theme: ReactNode; logout: (token: string, reason?: string) => void;
}) {
  const [route, setRoute] = useState(currentRoute);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [assignee, setAssignee] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [today, setToday] = useState(() => new Date());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [socketStatus, setSocketStatus] = useState<"connecting" | "ready" | "offline">("connecting");
  const [collapsed, setCollapsed] = useState(() => readSetting("crm.sidebar") === "collapsed");

  const token = session.access_token;
  const request = useMemo(() => api(origin, token), [origin, token]);
  const expire = useCallback(() => logout(token, sessionExpired), [logout, token]);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const handleRequestError = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) expire();
    if (error instanceof ApiError && [403, 404].includes(error.status)) refresh();
  }, [expire, refresh]);

  useEffect(() => {
    function handleRoute() {
      const next = currentRoute();
      setRoute(next);
      setEditor(undefined);
      if (next.page !== route.page) {
        setSearch("");
        setAssignee("");
        setOverdueOnly(false);
      }
      window.scrollTo(0, 0);
      requestAnimationFrame(() => document.querySelector<HTMLElement>("#screen h1")?.focus({ preventScroll: true }));
    }
    window.addEventListener("hashchange", handleRoute);
    return () => window.removeEventListener("hashchange", handleRoute);
  }, [route.page]);

  useEffect(() => {
    const tomorrow = new Date(today);
    tomorrow.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => setToday(new Date()), Math.max(0, tomorrow.getTime() - Date.now()));
    return () => clearTimeout(timer);
  }, [today]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void loadWorkspace(request, controller.signal).then(result => {
      if (!controller.signal.aborted) setWorkspace(result);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) expire();
      else {
        if (error instanceof ApiError && error.status === 403) setWorkspace(undefined);
        setError(error instanceof Error ? error.message : "Не удалось обновить данные.");
      }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [request, revision, expire]);

  useEffect(() => {
    const timer = setTimeout(expire, Math.max(0, Date.parse(session.expires_at) - Date.now()));
    const disconnect = connectNotifications({ origin, token, onUpdate: refresh, onStatus: setSocketStatus, onExpired: expire });
    return () => { clearTimeout(timer); disconnect(); };
  }, [expire, origin, refresh, session.expires_at, token]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function save(kind: Kind, id: string | undefined, changes: object) {
    try {
      const record = await request<User>("/" + kind + (id ? "/" + id : ""), { method: id ? "PATCH" : "POST", body: changes });
      setEditor(undefined);
      setNotice(kind === "users" && !id ? "Логин сотрудника — " + record.login : "Изменения сохранены");
      if (kind === "customers") setSearch("");
      if (kind === "deals" && route.status && "status" in changes && changes.status !== route.status) location.hash = "#deals";
      refresh();
    } catch (error) {
      handleRequestError(error);
      throw error;
    }
  }

  async function mutate(path: string, options: { method: "PATCH" | "DELETE"; body?: object }, message: string) {
    try {
      await request<void>(path, options);
      setEditor(undefined);
      setNotice(message);
      refresh();
    } catch (error) {
      handleRequestError(error);
      throw error;
    }
  }

  async function complete(task: Task) {
    setSaving(previous => new Set(previous).add(task.id));
    try {
      await save("tasks", task.id, { status: "done" });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось обновить задачу.");
    } finally {
      setSaving(previous => {
        const active = new Set(previous);
        active.delete(task.id);
        return active;
      });
    }
  }

  const user = workspace?.user ?? session.user;
  const admin = user.role === "admin";
  const active = route.page === "users" && !admin ? "dashboard" : route.page;
  const nav = (Object.keys(sections) as Page[]).filter(page => page !== "users" || admin);
  const newKind = active === "dashboard" ? "deals" : active;
  const open = (kind: Kind, id: string) => setEditor({ kind, id, edit: false });
  const item = workspace && editor?.id ? findRecord(workspace, editor.kind, editor.id) : undefined;
  const editorVisible = !!(editor && (editor.kind !== "users" || admin) && (!editor.id || item));
  const sidebarLabel = collapsed ? "Развернуть меню" : "Свернуть меню";
  const chromeStyle = { "--section-count": nav.length } as CSSProperties;
  const query = search.trim().toLocaleLowerCase("ru");
  const customers = workspace?.customers.filter(customer =>
    !query || [customer.name, customer.phone ?? "", customer.email ?? ""].some(value => value.toLocaleLowerCase("ru").includes(query))
  ) ?? [];
  const deals = workspace?.deals.filter(deal =>
    (!route.status || deal.status === route.status) && (!assignee || deal.assigned_to === assignee)
    && deal.title.toLocaleLowerCase("ru").includes(query)
  ) ?? [];
  const tasks = workspace?.tasks.filter(task =>
    (!overdueOnly || isOverdue(task, today)) && (!assignee || task.assigned_to === assignee)
  ) ?? [];
  const people = workspace ? [...workspace.users, ...workspace.archivedUsers] : [];
  const assigneeFilter = admin && <label>Ответственный<select value={assignee} onChange={event => setAssignee(event.target.value)}>
    <option value="">Все сотрудники</option>
    {people.map(person => <option key={person.id} value={person.id}>
      {person.login}{person.archived_at ? " (архив)" : ""}
    </option>)}
  </select></label>;

  return <div className="chrome" data-sidebar={collapsed ? "collapsed" : "expanded"} style={chromeStyle}>
    <a href="#screen" className="skip-link" onClick={event => {
      event.preventDefault();
      document.querySelector<HTMLElement>("#screen h1")?.focus();
    }}>Перейти к содержанию</a>
    <aside className="rail" id="sidebar">
      <Brand/>
      <nav aria-label="Разделы">
        {nav.map(page => <a className="nav-link" href={"#" + page} key={page} title={sections[page]}
          aria-current={active === page ? "page" : undefined}><Icon name={page}/><span>{sections[page]}</span></a>)}
      </nav>
      <div className="user"><span className="avatar" aria-hidden="true">{admin ? "А" : "М"}</span><span>
        <strong>{user.login}</strong><small>{roles[user.role]}</small>
      </span></div>
    </aside>
    <div>
      <header className="topline">
        <div className="topline-start">
          <button type="button" className="icon-button rail-toggle" aria-controls="sidebar" aria-expanded={!collapsed}
            aria-label={sidebarLabel} title={sidebarLabel} onClick={() => {
              saveSetting("crm.sidebar", collapsed ? "expanded" : "collapsed");
              setCollapsed(!collapsed);
            }}><Icon name="sidebar"/></button>
          <span className="muted">Рабочее пространство</span>
        </div>
        <span className="mobile-brand"><Brand/></span>
        <div className="topline-end">
          {socketStatus === "offline" && <span className="muted reconnect" role="status">Связь прервана, подключаемся…</span>}
          {theme}
          <button type="button" className="button sign-out" onClick={() => logout(token)}>Выйти</button>
        </div>
      </header>
      <main id="screen" aria-busy={loading && !workspace}>
        <PageHeading title={sections[active]} description={descriptions[active]}>
          {workspace && newKind !== "archive" && <NewRecord kind={newKind} onClick={() => setEditor({ kind: newKind, edit: true })}/>}
        </PageHeading>
        {error && <><ErrorBox message={error}/><button className="button" type="button" onClick={refresh}>Повторить</button></>}
        {!workspace && loading && <p className="panel workspace-state" role="status">Загружаем данные…</p>}
        {workspace && active === "dashboard" && <Dashboard data={workspace} today={today} open={open} complete={complete} saving={saving}/>}
        {workspace && active === "customers" && <>
          <div className="toolbar"><label htmlFor="customer-search">Поиск</label>
            <input id="customer-search" type="search" maxLength={160} placeholder="Имя, телефон или почта" value={search} onChange={event => setSearch(event.target.value)}/>
            <span className="count muted">Найдено: {customers.length}</span></div>
          <section className="panel"><CustomerTable customers={customers} data={workspace} open={open}/></section>
        </>}
        {workspace && active === "deals" && <>
          <div className="toolbar">
            <label>Поиск<input type="search" maxLength={160} placeholder="Название сделки" value={search}
              onChange={event => setSearch(event.target.value)}/></label>
            <label>Статус<select value={route.status} onChange={event => {
            location.hash = "deals" + (event.target.value ? "/" + event.target.value : "");
            }}><option value="">Все статусы</option>
              {Object.entries(stages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            {assigneeFilter}
          </div>
          <section className="panel"><DealTable deals={deals} data={workspace} open={open}/></section>
        </>}
        {workspace && active === "tasks" && <>
          <div className="toolbar">
            <label>Срок<select value={overdueOnly ? "overdue" : ""} onChange={event => setOverdueOnly(event.target.value === "overdue")}>
              <option value="">Все открытые</option><option value="overdue">Просроченные</option>
            </select></label>
            {assigneeFilter}
          </div>
          <section className="panel"><TaskTable tasks={tasks} data={workspace} today={today} open={open}/></section>
        </>}
        {workspace && active === "users" && <section className="panel"><UserTable users={workspace.users} open={open}/></section>}
        {workspace && active === "archive" && <div className="archive-list">
          <section className="panel">
            <div className="panel-head"><h2>Завершённые задачи</h2></div>
            <TaskTable tasks={workspace.archivedTasks} data={workspace} today={today} open={open} archived/>
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Клиенты</h2></div>
            <CustomerTable customers={workspace.archivedCustomers} data={workspace} open={open} archived/>
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Сделки</h2></div>
            <DealTable deals={workspace.archivedDeals} data={workspace} open={open} archived/>
          </section>
          {admin && <section className="panel">
            <div className="panel-head"><h2>Отключённые сотрудники</h2></div>
            <UserTable users={workspace.archivedUsers} open={open} archived/>
          </section>}
        </div>}
      </main>
    </div>
    {workspace && editor && editorVisible && <RecordDialog key={editor.kind + (editor.id ?? "") + editor.edit}
      editor={editor} item={item} data={workspace} today={today} close={() => setEditor(undefined)}
      edit={() => setEditor({ ...editor, edit: true })} save={save} mutate={mutate}
      request={request} onRequestError={handleRequestError}/>}
    {notice && <div className="notice" role="status">{notice}</div>}
  </div>;
}
