import { useState, type FormEvent } from "react";
import { api, readSetting, saveSetting, serverOrigin, type Session } from "./api";
import { Brand, ErrorBox } from "./ui";

export function Login({ onLogin, reason, theme }: {
  onLogin: (origin: string, session: Session) => void;
  reason: string;
  theme: React.ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      const origin = serverOrigin(String(data.get("server")));
      const session = await api(origin)<Session>("/auth/login", {
        method: "POST", body: { login: data.get("login"), password: data.get("password") },
      });
      saveSetting("crm.server", origin);
      onLogin(origin, session);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось войти.");
    } finally {
      setPending(false);
    }
  }

  const configured = readSetting("crm.server") || import.meta.env.VITE_API_URL
    || (location.origin === "https://localhost" ? "" : "http://127.0.0.1:8000");

  return <main className="auth"><section className="panel" aria-labelledby="login-title">
    <header className="auth-header"><Brand/><h1 id="login-title">Вход</h1></header>
    <form onSubmit={submit}>
      <div className="fields">
        {(error || reason) && <ErrorBox message={error || reason}/>}
        <label>Адрес сервера<input type="url" name="server" autoComplete="url" defaultValue={configured} placeholder="https://crm.example.org" required/></label>
        <label>Логин<input name="login" autoComplete="username" maxLength={64} required/></label>
        <label>Пароль<input type="password" name="password" autoComplete="current-password" maxLength={128} required/></label>
      </div>
      <footer className="actions">{theme}<button type="submit" className="button primary" disabled={pending}>{pending ? "Входим…" : "Войти"}</button></footer>
    </form>
  </section></main>;
}
