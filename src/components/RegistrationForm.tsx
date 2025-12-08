import { useState, ChangeEvent } from "react";

const inputBase =
  "w-full rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/40 outline-none transition";

export function RegistrationForm() {
  const [form, setForm] = useState({
    email: "",
    password: "",
    confirmPassword: "",
  });
  const [message, setMessage] = useState<string | null>(null);

  const updateField = (key: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [key]: e.target.value }));
  };

  const handleSubmit = () => {
    if (!form.email || !form.password || !form.confirmPassword) {
      setMessage("Заполните все поля");
      return;
    }
    if (form.password !== form.confirmPassword) {
      setMessage("Пароли не совпадают");
      return;
    }
    const complexity = /^(?=.*[A-Za-z])(?=.*[0-9\W]).{8,}$/;
    if (!complexity.test(form.password)) {
      setMessage("Пароль должен быть минимум 8 символов и содержать буквы и цифры или символы");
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

        {/* Telegram nickname removed from registration form */}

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

      {/* OAuth buttons removed: registration via email/password only */}
    </div>
  );
}

export default RegistrationForm;
