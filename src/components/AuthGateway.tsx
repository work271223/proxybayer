import { useEffect, useState, ChangeEvent, FormEvent } from "react";
import { getRegistrationMode, RegistrationMode } from "../services/settings";
import { loginUser, registerUser } from "../services/users";

type AuthMode = "login" | "register";

interface AuthGatewayProps {
  onAuthSuccess?: (payload: { email: string; mode: AuthMode }) => void;
}

const inputBase =
  "w-full rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/40 outline-none transition";

const initialForm = {
  email: "",
  password: "",
  confirmPassword: "",
  telegram: "",
};

export default function AuthGateway({ onAuthSuccess }: AuthGatewayProps) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [form, setForm] = useState(initialForm);
  const [message, setMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>("open");
  const [inviteCode, setInviteCode] = useState("");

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
      if (!form.confirmPassword.trim() || !form.telegram.trim()) {
        return "Заполните все поля регистрации";
      }
      if (form.password !== form.confirmPassword) {
        return "Пароли не совпадают";
      }
      if (registrationMode === "invite" && !inviteCode.trim()) {
        return "Введите инвайт-код";
      }
    }

    return null;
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
    <div className="rounded-3xl border border-neutral-800 bg-neutral-950/70 p-6 shadow-2xl">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">доступ</p>
          <h2 className="text-2xl font-semibold">{mode === "login" ? "Авторизация" : "Регистрация"}</h2>
          <p className="text-sm text-neutral-400 mt-1">{mode === "login" ? "Войдите по почте и паролю" : "Создайте учётную запись продавца"}</p>
        </div>
        <div className="flex rounded-2xl border border-neutral-800 bg-neutral-900/60 p-1 text-sm font-semibold">
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`rounded-xl px-3 py-2 transition ${mode === "login" ? "bg-indigo-500 text-white" : "text-neutral-300"}`}
          >
            Вход
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
            className={`rounded-xl px-3 py-2 transition ${mode === "register" ? "bg-indigo-500 text-white" : "text-neutral-300"}`}
          >
            Регистрация
          </button>
        </div>
      </div>

      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        <label className="block space-y-2">
          <span className="text-sm text-neutral-400">Электронная почта</span>
          <input
            type="email"
            className={inputBase}
            placeholder="you@example.com"
            value={form.email}
            onChange={updateField("email")}
          />
        </label>

        <label className="block space-y-2">
          <span className="text-sm text-neutral-400">Пароль</span>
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
            {registrationMode !== "open" && (
              <label className="block space-y-2">
                <span className="text-sm text-neutral-400">Инвайт-код</span>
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
            <label className="block space-y-2">
              <span className="text-sm text-neutral-400">Повторите пароль</span>
              <input
                type="password"
                className={inputBase}
                placeholder="********"
                value={form.confirmPassword}
                onChange={updateField("confirmPassword")}
              />
            </label>

            <label className="block space-y-2">
              <span className="text-sm text-neutral-400">Ник в Telegram</span>
              <input
                type="text"
                className={inputBase}
                placeholder="@nickname"
                value={form.telegram}
                onChange={updateField("telegram")}
              />
            </label>
          </>
        )}

        <button
          type="submit"
          className="w-full rounded-2xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30"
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
      </form>

      {message && (
        <div className="mt-4 rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-100">
          {message}
        </div>
      )}

      <div className="mt-6 rounded-2xl border border-neutral-800/70 bg-neutral-900/40 p-4">
        <p className="text-xs text-neutral-500">Скоро в релизе</p>
        <div className="mt-3 flex gap-3">
          <button className="flex-1 rounded-2xl border border-neutral-800 bg-neutral-950/50 px-4 py-2 text-sm font-medium text-neutral-200">Telegram</button>
          <button className="flex-1 rounded-2xl border border-neutral-800 bg-neutral-950/50 px-4 py-2 text-sm font-medium text-neutral-200">Google</button>
        </div>
        <p className="mt-3 text-xs text-neutral-500">Логика — заглушка. Подключите OAuth, когда появится бекенд.</p>
      </div>
    </div>
  );
}
