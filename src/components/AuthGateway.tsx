import { useEffect, useState, ChangeEvent, FormEvent } from "react";
import { getRegistrationMode, RegistrationMode } from "../services/settings";
import { loginUser, registerUser } from "../services/users";

type AuthMode = "login" | "register";

interface AuthGatewayProps {
  onAuthSuccess?: (payload: { email: string; mode: AuthMode }) => void;
  uiTheme?: "dark" | "light";
}

const initialForm = {
  email: "",
  password: "",
  confirmPassword: "",
};

export default function AuthGateway({ onAuthSuccess, uiTheme = "dark" }: AuthGatewayProps) {
  const isLight = uiTheme === "light";
  const inputBase = isLight
    ? "w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-200 outline-none transition"
    : "w-full rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/40 outline-none transition";

  const [mode, setMode] = useState<AuthMode>("login");
  const [form, setForm] = useState(initialForm);
  const [message, setMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>("open");
  const [inviteCode, setInviteCode] = useState("");
  const [recoverOpen, setRecoverOpen] = useState(false);
  const [recoverEmail, setRecoverEmail] = useState("");
  const [recoverMessage, setRecoverMessage] = useState<string | null>(null);

  useEffect(() => {
    getRegistrationMode().then((mode) => setRegistrationMode(mode)).catch((err) => {
      console.error("Failed to fetch registration mode", err);
      setRegistrationMode("open");
    });
  }, []);

  const updateField = (key: keyof typeof form) => (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setMessage(null);
  };

  const validate = () => {
    if (!form.email.trim() || !form.password.trim()) {
      return "Укажите почту и пароль";
    }

    if (mode === "register") {
      if (registrationMode === "disabled") {
        return "Регистрация отключена администратором";
      }
      if (!form.confirmPassword.trim()) {
        return "Заполните все поля регистрации";
      }
      if (form.password !== form.confirmPassword) {
        return "Пароли не совпадают";
      }
      // password complexity: min 8, must include letters and digits or symbols
      const complexity = /^(?=.*[A-Za-z])(?=.*[0-9\W]).{8,}$/;
      if (!complexity.test(form.password)) {
        return "Пароль должен быть минимум 8 символов и содержать буквы и цифры или символы";
      }
      if (registrationMode === "invite" && !inviteCode.trim()) {
        return "Введите инвайт-код";
      }
    }

    return null;
  };

  const submitRecoverRequest = () => {
    const mail = (recoverEmail || form.email || "").trim();
    if (!mail) {
      setRecoverMessage("Укажите email для восстановления");
      return;
    }
    // store request locally so admin can see it
    try {
      const key = "pw_reset_requests";
      const raw = localStorage.getItem(key);
      const arr = raw ? JSON.parse(raw) : [];
      arr.unshift({ email: mail, ts: Date.now() });
      localStorage.setItem(key, JSON.stringify(arr.slice(0, 200)));
    } catch (err) {
      console.warn("Не удалось сохранить запрос восстановления", err);
    }
    setRecoverMessage("Скоро на указанную почту придёт пароль для входа.");
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const error = validate();

    if (error) {
      setMessage(error);
      return;
    }

    if (mode === "register" && registrationMode === "disabled") {
      setMessage("Регистрация сейчас закрыта.");
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === "login") {
        await loginUser(form.email.trim(), form.password.trim());
      } else {
        await registerUser({
          email: form.email.trim(),
          password: form.password.trim(),
          registrationMode,
          inviteCode,
        });
      }

      await onAuthSuccess?.({ email: form.email.trim(), mode });
      setMessage(
        mode === "login"
          ? `Готово! Выполнен вход для ${form.email}.`
          : `Аккаунт ${form.email} создан и авторизован.`,
      );
    } catch (err) {
      console.error("Auth flow failed", err);
      setMessage(err instanceof Error ? err.message : "Не удалось выполнить операцию");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className={
        isLight
          ? "rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
          : "rounded-3xl border border-neutral-800 bg-neutral-950/70 p-6 shadow-2xl"
      }
    >
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className={isLight ? "text-xs uppercase tracking-[0.3em] text-slate-500" : "text-xs uppercase tracking-[0.3em] text-neutral-500"}>
            доступ
          </p>
          <h2 className="text-2xl font-semibold">{mode === "login" ? "Авторизация" : "Регистрация"}</h2>
          <p className={isLight ? "text-sm text-slate-600 mt-1" : "text-sm text-neutral-400 mt-1"}>
            {mode === "login" ? "Войдите по почте и паролю" : "Создайте учётную запись продавца"}
          </p>
        </div>
        <div
          className={
            isLight
              ? "flex rounded-2xl border border-slate-200 bg-slate-50 p-1 text-sm font-semibold"
              : "flex rounded-2xl border border-neutral-800 bg-neutral-900/60 p-1 text-sm font-semibold"
          }
        >
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`rounded-xl px-3 py-2 transition ${
              mode === "login"
                ? isLight
                  ? "bg-blue-600 text-white"
                  : "bg-indigo-500 text-white"
                : isLight
                  ? "text-slate-600 hover:bg-white"
                  : "text-neutral-300"
            }`}
          >
            Вход
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
            className={`rounded-xl px-3 py-2 transition ${
              mode === "register"
                ? isLight
                  ? "bg-blue-600 text-white"
                  : "bg-indigo-500 text-white"
                : isLight
                  ? "text-slate-600 hover:bg-white"
                  : "text-neutral-300"
            }`}
          >
            Регистрация
          </button>
        </div>
      </div>

      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        <label className="block space-y-2">
          <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-400"}>Электронная почта</span>
          <input
            type="email"
            className={inputBase}
            placeholder="you@example.com"
            value={form.email}
            onChange={updateField("email")}
          />
        </label>

        <label className="block space-y-2">
          <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-400"}>Пароль</span>
          <input
            type="password"
            className={inputBase}
            placeholder="********"
            value={form.password}
            onChange={updateField("password")}
          />
        </label>

        {mode === "register" && (
          <>
            <label className="block space-y-2">
              <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-400"}>Повторите пароль</span>
              <input
                type="password"
                className={inputBase}
                placeholder="********"
                value={form.confirmPassword}
                onChange={updateField("confirmPassword")}
              />
            </label>
            {registrationMode !== "open" && (
              <label className="block space-y-2">
                <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-400"}>Инвайт-код</span>
                <input
                  type="text"
                  className={inputBase}
                  placeholder="INVITE-XXXX"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  disabled={registrationMode === "disabled"}
                />
              </label>
            )}

            {/* Telegram nickname removed: registration without Telegram */}
          </>
        )}

        <button
          type="submit"
          className={
            isLight
              ? "w-full rounded-2xl bg-blue-600 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-700"
              : "w-full rounded-2xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30"
          }
          disabled={isSubmitting}
        >
          {isSubmitting
            ? "Обрабатываем..."
            : mode === "login"
              ? "Войти"
              : registrationMode === "disabled"
                ? "Регистрация закрыта"
                : "Создать аккаунт"}
        </button>
      
      {mode === "login" && (
        <div className="mt-3 text-right">
          {!recoverOpen ? (
            <button
              type="button"
              className={isLight ? "text-sm text-blue-600 hover:underline" : "text-sm text-indigo-300 hover:underline"}
              onClick={() => {
                setRecoverOpen(true);
                setRecoverEmail(form.email || "");
                setRecoverMessage(null);
              }}
            >
              Восстановить пароль
            </button>
          ) : (
            <div
              className={
                isLight
                  ? "rounded-2xl border border-slate-200 bg-slate-50 p-4 mt-2 text-sm"
                  : "rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4 mt-2 text-sm"
              }
            >
              {!recoverMessage ? (
                <>
                  <label className="block space-y-2">
                    <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-400"}>Email для восстановления</span>
                    <input
                      type="email"
                      className={inputBase}
                      value={recoverEmail}
                      onChange={(e) => setRecoverEmail(e.target.value)}
                    />
                  </label>
                  <div className="flex justify-end mt-2 gap-2">
                    <button
                      type="button"
                      className={
                        isLight
                          ? "rounded-2xl border border-slate-200 bg-white px-3 py-1 text-sm text-slate-700"
                          : "rounded-2xl border border-neutral-800 px-3 py-1 text-sm text-neutral-300"
                      }
                      onClick={() => { setRecoverOpen(false); setRecoverMessage(null); }}
                    >
                      Закрыть
                    </button>
                    <button
                      type="button"
                      className={
                        isLight
                          ? "rounded-2xl bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700"
                          : "rounded-2xl bg-indigo-500 px-3 py-1 text-sm text-white"
                      }
                      onClick={() => submitRecoverRequest()}
                    >
                      Отправить
                    </button>
                  </div>
                </>
              ) : (
                <div>
                  <p className="mb-3">{recoverMessage}</p>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      className={
                        isLight
                          ? "rounded-2xl border border-slate-200 bg-white px-3 py-1 text-sm text-slate-700"
                          : "rounded-2xl border border-neutral-800 px-3 py-1 text-sm text-neutral-300"
                      }
                      onClick={() => { setRecoverOpen(false); setRecoverMessage(null); }}
                    >
                      Закрыть
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </form>

      {message && (
        <div
          className={
            isLight
              ? "mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
              : "mt-4 rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-100"
          }
        >
          {message}
        </div>
      )}

      {/* OAuth buttons removed: keep only email/password authentication UI for now */}
    </div>
  );
}
