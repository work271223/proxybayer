import { useState, ChangeEvent } from "react";

const inputBase =
  "w-full rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/40 outline-none transition";

export function RegistrationForm() {
  const [form, setForm] = useState({
    email: "",
    password: "",
    confirmPassword: "",
    telegram: "",
  });
  const [message, setMessage] = useState<string | null>(null);

  const updateField = (key: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [key]: e.target.value }));
  };

  const handleSubmit = () => {
    if (!form.email || !form.password || !form.confirmPassword || !form.telegram) {
      setMessage("Заполните все поля");
      return;
    }
    if (form.password !== form.confirmPassword) {
      setMessage("Пароли не совпадают");
      return;
    }
    setMessage(`Пользователь ${form.email} сохранён локально (заглушка).`);
  };

  return (
    <div className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6 shadow-2xl">
      <div className="flex items-center gap-3 mb-6">
        <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center text-2xl">⚡</div>
        <div>
          <p className="text-sm text-neutral-400 uppercase tracking-wider">Старт</p>
          <h2 className="text-2xl font-semibold">Создать аккаунт</h2>
        </div>
      </div>

      <form className="space-y-4">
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

        <div className="grid gap-4 md:grid-cols-2">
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
        </div>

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

        <button
          type="button"
          onClick={handleSubmit}
          className="w-full rounded-2xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30"
        >
          Сохранить (локально)
        </button>
      </form>

      {message && (
        <div className="mt-4 rounded-2xl border border-neutral-800 bg-neutral-900/50 px-4 py-3 text-sm text-neutral-200">
          {message}
        </div>
      )}

      <div className="mt-6 rounded-2xl border border-neutral-800/70 bg-neutral-900/40 p-4">
        <p className="text-sm text-neutral-400">Скоро</p>
        <p className="text-base font-semibold">Быстрая авторизация</p>
        <div className="mt-3 flex gap-3">
          <button className="flex-1 rounded-2xl border border-neutral-800 bg-neutral-950/40 px-4 py-2 text-sm font-medium text-neutral-200">Telegram</button>
          <button className="flex-1 rounded-2xl border border-neutral-800 bg-neutral-950/40 px-4 py-2 text-sm font-medium text-neutral-200">Google</button>
        </div>
      </div>
    </div>
  );
}

export default RegistrationForm;
