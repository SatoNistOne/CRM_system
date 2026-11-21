import { useState, type FormEvent } from "react";
import { api, serverOrigin, type Session } from "./api";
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
      const origin = serverOrigin();
      const session = await api(origin)<Session>("/auth/login", {
        method: "POST", body: { login: data.get("login"), password: data.get("password") },
      });
      onLogin(origin, session);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось войти.");
    } finally {
      setPending(false);
    }
  }

  return <main className="auth"><section className="panel" aria-labelledby="login-title">
    <header className="auth-header"><Brand/><h1 id="login-title">Вход</h1></header>
    <form onSubmit={submit}>
      <div className="fields">
        {(error || reason) && <ErrorBox message={error || reason}/>}
        <label>Логин<input name="login" autoComplete="username" maxLength={64} required/></label>
        <label>Пароль<input type="password" name="password" autoComplete="current-password" maxLength={128} required/></label>
      </div>
      <footer className="actions">{theme}<button type="submit" className="button primary" disabled={pending}>{pending ? "Входим…" : "Войти"}</button></footer>
    </form>
  </section></main>;
}
