type Purchase = {
  id: string;
  product: string;
  qty: number;
  amount: number;
  date: string;
};

type Withdrawal = {
  id: string;
  method: string;
  amount: number;
  status: "success" | "processing" | "draft";
  date: string;
};

const purchaseHistory: Purchase[] = [];

const withdrawalHistory: Withdrawal[] = [];

const withdrawalMethods = [
  "СБП",
  "Перевод на карту МИР",
  "USDT TRC20",
  "USDT BEP20",
  "USDT (TON)",
];

const formatCurrency = (value: number) => value.toLocaleString("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });

const statusStyles: Record<Withdrawal["status"], string> = {
  success: "text-emerald-400 bg-emerald-500/10",
  processing: "text-amber-300 bg-amber-500/10",
  draft: "text-neutral-400 bg-neutral-700/40",
};

interface UserCabinetProps {
  userEmail?: string;
  onLogout?: () => void;
}

export function UserCabinet({ userEmail, onLogout }: UserCabinetProps) {
  const balance = 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-neutral-400">С возвращением</p>
          <h2 className="text-2xl font-semibold">Личный кабинет</h2>
        </div>
        <div className="flex items-center gap-3 text-sm">
          {userEmail && (
            <div className="text-right">
              <p className="text-xs text-neutral-500">Аккаунт</p>
              <p className="font-semibold">{userEmail}</p>
            </div>
          )}
          {onLogout && (
            <button
              onClick={onLogout}
              className="rounded-2xl border border-neutral-700 px-3 py-1 text-xs font-semibold text-neutral-300 transition hover:border-indigo-500/60"
            >
              Выйти
            </button>
          )}
        </div>
      </div>

      <div className="rounded-3xl border border-neutral-800 bg-gradient-to-br from-neutral-900 to-neutral-950 p-6 shadow-2xl">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex-1 min-w-[200px]">
            <p className="text-sm text-neutral-400">Текущий баланс</p>
            <div className="text-4xl font-semibold mt-1">{formatCurrency(balance)}</div>
            <p className="text-xs text-neutral-500 mt-2">Баланс обновится после первой успешной продажи</p>
          </div>
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <StatCard label="Продано за месяц" value="0 шт" hint="История появится после первой сделки" />
          <StatCard label="В обработке" value="0 операций" hint="Нет активных заявок на вывод" />
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <HistoryBlock title="История продаж" description="Пока нет завершённых сделок" entries={purchaseHistory} />
        <WithdrawalBlock />
      </div>

      <div className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6 space-y-5">
        <div>
          <p className="text-sm text-neutral-400">Вывод средств</p>
          <h3 className="text-xl font-semibold">Доступно к выводу: 0 ₽</h3>
          <p className="text-xs text-neutral-500 mt-1">Баланс появится после подтверждения первых продаж</p>
        </div>
        <label className="block space-y-2">
          <span className="text-sm text-neutral-300">Сумма вывода</span>
          <div className="rounded-2xl border border-neutral-800 bg-neutral-900/40 px-4 py-3">
            <input
              type="number"
              className="w-full bg-transparent text-lg font-semibold text-neutral-200 placeholder-neutral-600 focus:outline-none"
              placeholder="0 ₽"
              disabled
            />
            <p className="text-xs text-rose-300 mt-1">Недостаточно средств для вывода</p>
          </div>
        </label>
        <button
          className="w-full rounded-2xl border border-neutral-700 bg-neutral-900/50 px-4 py-2 text-sm font-semibold text-neutral-500"
          disabled
        >
          Вывести
        </button>
        <div>
          <p className="text-sm text-neutral-400">Доступные методы</p>
          <ul className="mt-2 space-y-2 text-sm text-neutral-200">
            {withdrawalMethods.map((method) => (
              <li key={method} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-neutral-500" />
                {method}
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-2 text-xs text-neutral-400">
          <p>Вывод через криптовалюту производится автоматически в течение 5 минут.</p>
          <p className="text-neutral-500">
            *Вывод на карты банков РФ обрабатывается вручную в течение 90 минут с 07:00 до 22:00 по МСК каждый день.
          </p>
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4">
      <p className="text-xs text-neutral-400">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
      <p className="text-xs text-neutral-500 mt-1">{hint}</p>
    </div>
  );
}

function HistoryBlock({ title, description, entries }: { title: string; description: string; entries: Purchase[] }) {
  const empty = entries.length === 0;
  return (
    <div className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-5">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-neutral-400">{description}</p>
          <h3 className="text-xl font-semibold">{title}</h3>
        </div>
        {!empty && <button className="text-xs text-neutral-400">Смотреть все</button>}
      </div>
      <div className="mt-4 space-y-3">
        {empty ? (
          <div className="rounded-2xl border border-dashed border-neutral-800 bg-neutral-900/30 p-4 text-sm text-neutral-400">
            Еще нет продаж. Отправьте первое предложение, чтобы увидеть статистику.
          </div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-3 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold">{entry.product}</p>
                <p className="text-xs text-neutral-500">{entry.date}</p>
              </div>
              <div className="text-right text-sm">
                <p className="font-semibold">{entry.qty} шт</p>
                <p className="text-neutral-400">{formatCurrency(entry.amount)}</p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function WithdrawalBlock() {
  const empty = withdrawalHistory.length === 0;
  return (
    <div className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-5">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-neutral-400">Недавние операции</p>
          <h3 className="text-xl font-semibold">История вывода</h3>
        </div>
        {!empty && <button className="rounded-2xl border border-neutral-700 px-3 py-1 text-xs text-neutral-300">Экспорт</button>}
      </div>
      <div className="mt-4 space-y-3">
        {empty ? (
          <div className="rounded-2xl border border-dashed border-neutral-800 bg-neutral-900/30 p-4 text-sm text-neutral-400">
            Заявки на вывод появятся после первой выплаты.
          </div>
        ) : (
          withdrawalHistory.map((entry) => (
            <div key={entry.id} className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-3 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold">{entry.method}</p>
                <p className="text-xs text-neutral-500">{entry.date}</p>
              </div>
              <div className="text-right text-sm">
                <p className="font-semibold">{formatCurrency(entry.amount)}</p>
                <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusStyles[entry.status]}`}>
                  {entry.status === "success" && "Выполнено"}
                  {entry.status === "processing" && "В обработке"}
                  {entry.status === "draft" && "Черновик"}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default UserCabinet;
