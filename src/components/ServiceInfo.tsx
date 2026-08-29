import React, { useMemo, useState } from "react";
import HowItWorksBlock from "./HowItWorksBlock";

type ServiceInfoProps = {
  uiTheme?: "dark" | "light";
};

const withdrawalMethods = ["СБП", "Перевод на карту МИР", "USDT TRC20", "USDT BEP20", "USDT (TON)"];

export default function ServiceInfo({ uiTheme = "dark" }: ServiceInfoProps) {
  const isLight = uiTheme === "light";

  const inputBase = useMemo(
    () =>
      isLight
        ? "w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-200 outline-none transition"
        : "w-full rounded-2xl border border-white/10 bg-neutral-950/20 px-4 py-3 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/30 outline-none transition",
    [isLight],
  );

  const [buyerFormOpen, setBuyerFormOpen] = useState(false);
  const [buyerForm, setBuyerForm] = useState({
    tgNick: "",
    volumeFrom: "",
    volumeTo: "",
    resourceUrl: "",
  });
  const [buyerFormMessage, setBuyerFormMessage] = useState<string | null>(null);

  const submitBuyerRequest = (event: React.FormEvent) => {
    event.preventDefault();
    setBuyerFormMessage(null);

    const tgNick = buyerForm.tgNick.trim();
    const volumeFrom = buyerForm.volumeFrom.trim();
    const volumeTo = buyerForm.volumeTo.trim();
    const resourceUrl = buyerForm.resourceUrl.trim();

    if (!tgNick) {
      setBuyerFormMessage("Укажите ваш ник в Telegram");
      return;
    }
    if (!volumeFrom || !volumeTo) {
      setBuyerFormMessage("Укажите планируемый объём сделок (от и до)");
      return;
    }

    const fromNum = Number(volumeFrom);
    const toNum = Number(volumeTo);
    if (!Number.isFinite(fromNum) || !Number.isFinite(toNum) || fromNum <= 0 || toNum <= 0) {
      setBuyerFormMessage("Объём сделок должен быть числом больше 0");
      return;
    }
    if (fromNum > toNum) {
      setBuyerFormMessage("Диапазон объёма: значение «от» не может быть больше «до»");
      return;
    }

    try {
      const key = "buyer_applications";
      const raw = localStorage.getItem(key);
      const arr = raw ? JSON.parse(raw) : [];
      arr.unshift({ tgNick, volumeFrom: fromNum, volumeTo: toNum, resourceUrl: resourceUrl || null, ts: Date.now() });
      localStorage.setItem(key, JSON.stringify(arr.slice(0, 500)));
    } catch (err) {
      console.warn("Не удалось сохранить заявку локально", err);
    }

    setBuyerFormMessage("Заявка отправлена. Мы свяжемся с вами в Telegram.");
    setBuyerForm({ tgNick: "", volumeFrom: "", volumeTo: "", resourceUrl: "" });
  };

  return (
    <main className="relative z-10 mx-auto max-w-7xl px-4 py-8">
      <div className="space-y-6">
        <section className={isLight ? "rounded-3xl border border-slate-200 bg-white p-6" : "rounded-3xl border border-white/10 bg-neutral-950/40 p-6"}>
          <p className={isLight ? "text-xs font-semibold uppercase tracking-wider text-slate-500" : "text-xs font-semibold uppercase tracking-wider text-neutral-400"}>
            Информация о сервисе
          </p>
          <h1 className={isLight ? "mt-2 text-2xl md:text-3xl font-semibold text-slate-900" : "mt-2 text-2xl md:text-3xl font-semibold text-white"}>
            Платформа для безопасной покупки и продажи прокси
          </h1>
          <p className={isLight ? "mt-2 text-sm md:text-base text-slate-600 max-w-3xl" : "mt-2 text-sm md:text-base text-neutral-300 max-w-3xl"}>
            Сервис соединяет продавцов и скупщиков, автоматизирует проверку прокси и фиксирует все статусы сделки. Оплата и подтверждение
            проходят через систему, чтобы снизить риски для обеих сторон.
          </p>

          <div className="mt-5">
            <HowItWorksBlock uiTheme={uiTheme} />
          </div>
        </section>

        <section className={isLight ? "rounded-3xl border border-slate-200 bg-white p-6" : "rounded-3xl border border-white/10 bg-neutral-950/40 p-6"}>
          <p className={isLight ? "text-xs font-semibold uppercase tracking-wider text-slate-500" : "text-xs font-semibold uppercase tracking-wider text-neutral-400"}>
            Для скупщиков
          </p>
          <h2 className={isLight ? "mt-2 text-xl md:text-2xl font-semibold text-slate-900" : "mt-2 text-xl md:text-2xl font-semibold text-white"}>
            Автоматизация покупок и контроль качества
          </h2>

          <div className={isLight ? "mt-3 grid gap-3 md:grid-cols-3" : "mt-3 grid gap-3 md:grid-cols-3"}>
            <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-4" : "rounded-2xl border border-white/10 bg-white/5 p-4"}>
              <p className={isLight ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-white"}>Проверка прокси</p>
              <p className={isLight ? "mt-1 text-sm text-slate-600" : "mt-1 text-sm text-neutral-300"}>
                Автоматическая система проверки и фиксация статусов по каждой сделке.
              </p>
            </div>
            <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-4" : "rounded-2xl border border-white/10 bg-white/5 p-4"}>
              <p className={isLight ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-white"}>Много продавцов</p>
              <p className={isLight ? "mt-1 text-sm text-slate-600" : "mt-1 text-sm text-neutral-300"}>
                Большое количество продавцов и постоянный поток предложений под разные GEO.
              </p>
            </div>
            <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-4" : "rounded-2xl border border-white/10 bg-white/5 p-4"}>
              <p className={isLight ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-white"}>API и выгрузка</p>
              <p className={isLight ? "mt-1 text-sm text-slate-600" : "mt-1 text-sm text-neutral-300"}>
                Возможность автоматизации: выгрузка купленных прокси через API и интеграция ваших процессов.
              </p>
            </div>
          </div>

          <div
            id="buyer-deposit"
            className={
              (isLight
                ? "mt-5 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-slate-700"
                : "mt-5 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-neutral-200") +
              " scroll-mt-24"
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className={isLight ? "font-semibold text-slate-900" : "font-semibold text-white"}>Депозит для подключения:</span> обязательный,
                в соответствии с требуемым количеством скупаемых прокси, но не меньше <span className="font-semibold">10 000 ₽</span>.
              </div>
              <div>
                <span className={isLight ? "font-semibold text-slate-900" : "font-semibold text-white"}>Комиссия площадки:</span> 10% с каждой сделки.
              </div>
            </div>
          </div>

          <div className="mt-4">
            <button
              type="button"
              className={
                isLight
                  ? "inline-flex items-center justify-center rounded-2xl border border-blue-200 bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                  : "inline-flex items-center justify-center rounded-2xl border border-white/10 bg-gradient-to-r from-indigo-500/60 to-fuchsia-500/60 px-4 py-2 text-sm font-semibold text-white hover:from-indigo-500/70 hover:to-fuchsia-500/70"
              }
              onClick={() => {
                setBuyerFormOpen((v) => !v);
                setBuyerFormMessage(null);
              }}
            >
              Стать скупщиком
            </button>

            {buyerFormOpen && (
              <div className={isLight ? "mt-4 rounded-3xl border border-slate-200 bg-white p-5" : "mt-4 rounded-3xl border border-white/10 bg-neutral-950/30 p-5"}>
                <p className={isLight ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-white"}>Заявка для подключения</p>
                <p className={isLight ? "mt-1 text-sm text-slate-600" : "mt-1 text-sm text-neutral-300"}>
                  Заполните форму — мы свяжемся с вами и уточним депозит под нужный объём.
                </p>

                <form className="mt-4 space-y-4" onSubmit={submitBuyerRequest}>
                  <label className="block space-y-2">
                    <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-300"}>Ваш ник в тг</span>
                    <input
                      className={inputBase}
                      placeholder="@nickname"
                      value={buyerForm.tgNick}
                      onChange={(e) => setBuyerForm((p) => ({ ...p, tgNick: e.target.value }))}
                    />
                  </label>

                  <div className="grid gap-4 md:grid-cols-2">
                    <label className="block space-y-2">
                      <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-300"}>Планируемый объём сделок (от)</span>
                      <input
                        type="number"
                        min={1}
                        className={inputBase}
                        placeholder="100"
                        value={buyerForm.volumeFrom}
                        onChange={(e) => setBuyerForm((p) => ({ ...p, volumeFrom: e.target.value }))}
                      />
                    </label>
                    <label className="block space-y-2">
                      <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-300"}>Планируемый объём сделок (до)</span>
                      <input
                        type="number"
                        min={1}
                        className={inputBase}
                        placeholder="1000"
                        value={buyerForm.volumeTo}
                        onChange={(e) => setBuyerForm((p) => ({ ...p, volumeTo: e.target.value }))}
                      />
                    </label>
                  </div>

                  <label className="block space-y-2">
                    <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-300"}>Ссылка на ваш ресурс (не обязательно)</span>
                    <input
                      className={inputBase}
                      placeholder="https://..."
                      value={buyerForm.resourceUrl}
                      onChange={(e) => setBuyerForm((p) => ({ ...p, resourceUrl: e.target.value }))}
                    />
                  </label>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="submit"
                      className={
                        isLight
                          ? "rounded-2xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                          : "rounded-2xl bg-indigo-500 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-400"
                      }
                    >
                      Отправить заявку
                    </button>
                    <button
                      type="button"
                      className={isLight ? "rounded-2xl border border-slate-200 bg-white px-5 py-2 text-sm font-semibold text-slate-700" : "rounded-2xl border border-white/10 bg-white/5 px-5 py-2 text-sm font-semibold text-neutral-200"}
                      onClick={() => {
                        setBuyerFormOpen(false);
                        setBuyerFormMessage(null);
                      }}
                    >
                      Закрыть
                    </button>
                  </div>

                  {buyerFormMessage && (
                    <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-neutral-200"}>
                      {buyerFormMessage}
                    </div>
                  )}
                </form>
              </div>
            )}
          </div>
        </section>

        <section className={isLight ? "rounded-3xl border border-slate-200 bg-white p-6" : "rounded-3xl border border-white/10 bg-neutral-950/40 p-6"}>
          <p className={isLight ? "text-xs font-semibold uppercase tracking-wider text-slate-500" : "text-xs font-semibold uppercase tracking-wider text-neutral-400"}>
            Для продавцов
          </p>
          <h2 className={isLight ? "mt-2 text-xl md:text-2xl font-semibold text-slate-900" : "mt-2 text-xl md:text-2xl font-semibold text-white"}>
            Сделки защищены, выплаты автоматические
          </h2>

          <div className={isLight ? "mt-3 grid gap-3 md:grid-cols-3" : "mt-3 grid gap-3 md:grid-cols-3"}>
            <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-4" : "rounded-2xl border border-white/10 bg-white/5 p-4"}>
              <p className={isLight ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-white"}>Защита сделки</p>
              <p className={isLight ? "mt-1 text-sm text-slate-600" : "mt-1 text-sm text-neutral-300"}>
                Скупщик получает прокси только после проверки системой и подтверждения готовности купить.
              </p>
            </div>
            <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-4" : "rounded-2xl border border-white/10 bg-white/5 p-4"}>
              <p className={isLight ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-white"}>Автовыплата</p>
              <p className={isLight ? "mt-1 text-sm text-slate-600" : "mt-1 text-sm text-neutral-300"}>
                Выплата зачисляется автоматически после подтверждения покупки скупщиком.
              </p>
            </div>
            <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-4" : "rounded-2xl border border-white/10 bg-white/5 p-4"}>
              <p className={isLight ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-white"}>Вывод средств</p>
              <p className={isLight ? "mt-1 text-sm text-slate-600" : "mt-1 text-sm text-neutral-300"}>
                Вывод доступен несколькими способами, как в личном кабинете.
              </p>
            </div>
          </div>

          <div className={isLight ? "mt-5 rounded-2xl border border-slate-200 bg-white px-4 py-4" : "mt-5 rounded-2xl border border-white/10 bg-neutral-950/20 px-4 py-4"}>
            <p className={isLight ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-white"}>Способы вывода</p>
            <ul className={isLight ? "mt-2 space-y-2 text-sm text-slate-700" : "mt-2 space-y-2 text-sm text-neutral-200"}>
              {withdrawalMethods.map((method) => (
                <li key={method} className="flex items-center gap-2">
                  <span className={isLight ? "h-1.5 w-1.5 rounded-full bg-slate-400" : "h-1.5 w-1.5 rounded-full bg-neutral-500"} />
                  {method}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </main>
  );
}
