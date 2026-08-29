import React from "react";

type HowItWorksBlockProps = {
  uiTheme?: "dark" | "light";
  className?: string;
};

export default function HowItWorksBlock({ uiTheme = "dark", className }: HowItWorksBlockProps) {
  const isLight = uiTheme === "light";

  return (
    <div
      className={
        (className ? `${className} ` : "") +
        (isLight
          ? "overflow-hidden rounded-3xl border border-slate-200 bg-white"
          : "overflow-hidden rounded-3xl border border-white/10 bg-neutral-950/40")
      }
    >
      <div className={isLight ? "border-b border-slate-200 bg-slate-50 px-4 py-3" : "border-b border-white/10 bg-white/5 px-4 py-3"}>
        <p
          className={
            isLight
              ? "text-xs font-semibold uppercase tracking-wider text-slate-500"
              : "text-xs font-semibold uppercase tracking-wider text-neutral-400"
          }
        >
          Как это работает
        </p>
        <h2 className={isLight ? "mt-1 text-xl md:text-2xl font-semibold text-slate-900" : "mt-1 text-xl md:text-2xl font-semibold text-white"}>
          Схема работы платформы
        </h2>
        <p className={isLight ? "mt-1 text-sm text-slate-600" : "mt-1 text-sm text-neutral-300"}>
          Проверка прокси, подтверждение и автоматические выплаты — всё проходит через систему.
        </p>
      </div>

      {/* Mobile: simplified steps */}
      <div className="block md:hidden p-4">
        <ol className={isLight ? "space-y-3 text-sm text-slate-700" : "space-y-3 text-sm text-neutral-200"}>
          <li className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-3" : "rounded-2xl border border-white/10 bg-white/5 p-3"}>
            <span className={isLight ? "font-semibold text-slate-900" : "font-semibold text-white"}>1) Продавец</span> выбирает объявление и
            отправляет прокси.
          </li>
          <li className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-3" : "rounded-2xl border border-white/10 bg-white/5 p-3"}>
            <span className={isLight ? "font-semibold text-slate-900" : "font-semibold text-white"}>2) Система</span> проверяет валидность и
            соответствие GEO.
          </li>
          <li className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-3" : "rounded-2xl border border-white/10 bg-white/5 p-3"}>
            <span className={isLight ? "font-semibold text-slate-900" : "font-semibold text-white"}>3) Скупщик</span> подтверждает покупку после
            проверки.
          </li>
          <li className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 p-3" : "rounded-2xl border border-white/10 bg-white/5 p-3"}>
            <span className={isLight ? "font-semibold text-slate-900" : "font-semibold text-white"}>4) Выплата</span> зачисляется продавцу
            автоматически.
          </li>
        </ol>
      </div>

      {/* Desktop: schematic diagram */}
      <div className="relative hidden md:block p-6">
        <div className="grid grid-cols-12 gap-6 items-center">
          {/* Left: Seller */}
          <div className="col-span-4">
            <div className="flex items-center gap-4">
              <div
                className={
                  isLight
                    ? "h-14 w-14 rounded-full bg-blue-600 text-white flex items-center justify-center text-lg font-semibold"
                    : "h-14 w-14 rounded-full bg-gradient-to-br from-indigo-500/70 to-fuchsia-500/70 text-white flex items-center justify-center text-lg font-semibold border border-white/10"
                }
              >
                P
              </div>
              <div>
                <div className={isLight ? "text-lg font-semibold text-slate-900" : "text-lg font-semibold text-white"}>Продавец</div>
                <div className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-300"}>Отправляет прокси на продажу</div>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200"}>
                Загружает прокси
              </div>
              <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200"}>
                Выбирает GEO и объём
              </div>
              <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200"}>
                Отправляет заявку
              </div>
            </div>
          </div>

          {/* Center: System */}
          <div className="col-span-4">
            <div className="mx-auto flex flex-col items-center text-center">
              <div
                className={
                  isLight
                    ? "h-16 w-16 rounded-full bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center text-lg font-semibold"
                    : "h-16 w-16 rounded-full bg-gradient-to-br from-indigo-500/80 to-cyan-500/60 text-white flex items-center justify-center text-lg font-semibold border border-white/10"
                }
              >
                S
              </div>
              <div className={isLight ? "mt-3 text-lg font-semibold text-slate-900" : "mt-3 text-lg font-semibold text-white"}>Система</div>
              <div className={isLight ? "text-sm text-slate-600 max-w-[260px]" : "text-sm text-neutral-300 max-w-[260px]"}>
                Проверяет прокси и фиксирует статусы сделки
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <div className={isLight ? "rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm text-slate-700" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200"}>
                Проверка валидности
              </div>
              <div className={isLight ? "rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm text-slate-700" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200"}>
                Контроль GEO / формата
              </div>
              <div className={isLight ? "rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm text-slate-700" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200"}>
                История и подтверждения
              </div>
            </div>
          </div>

          {/* Right: Buyer */}
          <div className="col-span-4">
            <div className="flex items-center gap-4 justify-end">
              <div className="text-right">
                <div className={isLight ? "text-lg font-semibold text-slate-900" : "text-lg font-semibold text-white"}>Скупщик</div>
                <div className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-300"}>Покупает после проверки</div>
              </div>
              <div
                className={
                  isLight
                    ? "h-14 w-14 rounded-full bg-emerald-600 text-white flex items-center justify-center text-lg font-semibold"
                    : "h-14 w-14 rounded-full bg-gradient-to-br from-emerald-500/80 to-teal-500/60 text-white flex items-center justify-center text-lg font-semibold border border-white/10"
                }
              >
                B
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700 text-right" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200 text-right"}>
                Получает результат проверки
              </div>
              <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700 text-right" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200 text-right"}>
                Подтверждает покупку
              </div>
              <div className={isLight ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700 text-right" : "rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200 text-right"}>
                Закрывает спрос
              </div>
            </div>
          </div>
        </div>

        {/* connectors */}
        <svg
          className="pointer-events-none absolute left-0 right-0 top-0 h-[320px] w-full"
          viewBox="0 0 1200 320"
          preserveAspectRatio="xMidYMid meet"
          aria-hidden
        >
          <defs>
            <marker id={isLight ? "arrow-blue-light" : "arrow-blue-dark"} markerWidth="10" markerHeight="10" refX="6" refY="3" orient="auto">
              <path
                d="M0,0 L6,3 L0,6"
                fill="none"
                stroke={isLight ? "#2563eb" : "#818cf8"}
                strokeWidth="2"
              />
            </marker>
            <marker id={isLight ? "arrow-emerald-light" : "arrow-emerald-dark"} markerWidth="10" markerHeight="10" refX="6" refY="3" orient="auto">
              <path
                d="M0,0 L6,3 L0,6"
                fill="none"
                stroke={isLight ? "#059669" : "#34d399"}
                strokeWidth="2"
              />
            </marker>
          </defs>

          <path
            d="M260 108 C 410 38, 520 38, 600 108"
            fill="none"
            stroke={isLight ? "#2563eb" : "#818cf8"}
            strokeWidth="2"
            markerEnd={`url(#${isLight ? "arrow-blue-light" : "arrow-blue-dark"})`}
            opacity={isLight ? 0.9 : 0.8}
          />
          <path
            d="M600 212 C 520 286, 410 286, 260 212"
            fill="none"
            stroke={isLight ? "#2563eb" : "#818cf8"}
            strokeWidth="2"
            markerEnd={`url(#${isLight ? "arrow-blue-light" : "arrow-blue-dark"})`}
            opacity={isLight ? 0.45 : 0.35}
          />

          <path
            d="M600 108 C 680 38, 790 38, 940 108"
            fill="none"
            stroke={isLight ? "#059669" : "#34d399"}
            strokeWidth="2"
            markerEnd={`url(#${isLight ? "arrow-emerald-light" : "arrow-emerald-dark"})`}
            opacity={isLight ? 0.9 : 0.8}
          />
          <path
            d="M940 212 C 790 286, 680 286, 600 212"
            fill="none"
            stroke={isLight ? "#059669" : "#34d399"}
            strokeWidth="2"
            markerEnd={`url(#${isLight ? "arrow-emerald-light" : "arrow-emerald-dark"})`}
            opacity={isLight ? 0.45 : 0.35}
          />

          <text x="430" y="34" fill={isLight ? "#334155" : "#cbd5e1"} fontSize="14" textAnchor="middle">
            Прокси → проверка
          </text>
          <text x="770" y="34" fill={isLight ? "#334155" : "#cbd5e1"} fontSize="14" textAnchor="middle">
            Подтверждение → покупка
          </text>
          <text x="770" y="306" fill={isLight ? "#334155" : "#cbd5e1"} fontSize="14" textAnchor="middle">
            Выплата → продавцу
          </text>
        </svg>
      </div>
    </div>
  );
}
