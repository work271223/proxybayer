import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { createSale, updateSaleStatus } from "../services/sales";
import { logFunnelEvent } from "../services/funnel";
import { Buyer, CountryCode } from "../types/buyer";

// ---------- Utilities ----------
const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;
const rub = (n: number) => n.toLocaleString("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });
const sep = (n: number) => n.toLocaleString("ru-RU");

const MIN_PRICE = 215;
const MAX_PRICE = 320;

type ProxyLine = {
  id: string;
  value: string;
  status: "idle" | "checking" | "valid" | "invalid";
};

const PROXY_STATUS_STYLES: Record<ProxyLine["status"], string> = {
  idle: "border-neutral-800 bg-neutral-950/40",
  checking: "border-amber-400/50 bg-amber-500/10 animate-pulse",
  valid: "border-emerald-500/50 bg-emerald-500/10",
  invalid: "border-rose-500/40 bg-rose-500/5",
};

const PROXY_STATUS_STYLES_LIGHT: Record<ProxyLine["status"], string> = {
  idle: "border-slate-200 bg-slate-50",
  checking: "border-amber-400/50 bg-amber-100 animate-pulse",
  valid: "border-emerald-500/50 bg-emerald-50",
  invalid: "border-rose-400/50 bg-rose-50",
};

const formatLinePayout = (status: ProxyLine["status"], price: number) => {
  if (status === "valid" && price > 0) {
    return `+${rub(Math.round(price))}`;
  }
  if (status === "invalid") {
    return "0 ₽";
  }
  return "…";
};

const PRIMARY_GEOS: CountryCode[] = ["Казахстан", "Турция"];

const MAX_QTY_PER_SALE = 500;

// ---------- Types ----------
type BuyerCardProps = {
  buyer: Buyer;
  userId?: string | null;
  userEmail?: string | null;
  invalidPercent: number;
  funnelStage?: { lastMinLot: number | null; lastCountry: CountryCode | null; steps: number };
  onFunnelAdvance?: (payload: { minLot: number; country: CountryCode }) => void;
  onConsumeBuyer?: (buyerId: string, qty: number) => void;
  onPersistSnapshot?: () => Promise<void>;
  onClose: () => void;
  uiTheme?: "dark" | "light";
};

// ---------- Component ----------
export default function BuyerCard({
  buyer,
  userId,
  userEmail,
  invalidPercent,
  funnelStage,
  onFunnelAdvance,
  onConsumeBuyer,
  onPersistSnapshot,
  onClose,
  uiTheme = "dark",
}: BuyerCardProps) {
  const isLight = uiTheme === "light";
  const statusStyles = isLight ? PROXY_STATUS_STYLES_LIGHT : PROXY_STATUS_STYLES;

  const [proxyText, setProxyText] = useState("");
  const [proxyEntries, setProxyEntries] = useState<ProxyLine[]>([]);
  const [isChecking, setIsChecking] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [geoMismatch, setGeoMismatch] = useState<string | null>(null);
  const [isValidated, setIsValidated] = useState(false);
  const [waitingApproval, setWaitingApproval] = useState(false);
  const [saleMessage, setSaleMessage] = useState<string | null>(null);
  const [saleFinished, setSaleFinished] = useState(false);
  const [saleRequestError, setSaleRequestError] = useState<string | null>(null);
  const [textScrollTop, setTextScrollTop] = useState(0);
  const [linkCopied, setLinkCopied] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const checkTimers = useRef<number[]>([]);
  const approvalTimer = useRef<number | null>(null);
  const saleRecordId = useRef<string | null>(null);
  const pendingMissedSaleRef = useRef<{ nick: string; price: number; qty: number; buyerId: string } | null>(null);

  const validProxyCount = proxyEntries.filter((line) => line.status === "valid").length;
  const saleTotal = validProxyCount * buyer.price;

  const cardShareUrl = useMemo(() => {
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}#/buyer/${buyer.id}`;
  }, [buyer.id]);

  const clearCheckTimers = () => {
    checkTimers.current.forEach((id) => window.clearTimeout(id));
    checkTimers.current = [];
  };

  const clearApprovalTimer = () => {
    if (approvalTimer.current) {
      window.clearTimeout(approvalTimer.current);
      approvalTimer.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearCheckTimers();
      clearApprovalTimer();
    };
  }, []);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(cardShareUrl);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // fallback
      const input = document.createElement("input");
      input.value = cardShareUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    }
  };

  const handleValidateProxies = () => {
    const lines = proxyText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    if (!lines.length) {
      setValidationError("Добавьте хотя бы один прокси перед проверкой.");
      return;
    }

    const uniqueLines = Array.from(new Set(lines));
    const proxyPattern = /^((25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d):(\d{2,5}):([^:\s]{2,64}):([^:\s]{3,64})$/;
    const invalidIndex = uniqueLines.findIndex((line) => !proxyPattern.test(line));
    if (invalidIndex >= 0) {
      setValidationError(`Строка ${invalidIndex + 1} не соответствует формату ip:port:login:pass.`);
      return;
    }
    if (uniqueLines.length !== lines.length) {
      setValidationError("Уберите дубли — принимаем только уникальные прокси.");
      return;
    }
    if (uniqueLines.length < buyer.minLot) {
      setValidationError(`Нужно минимум ${buyer.minLot} прокси для этого слота.`);
      return;
    }
    if (uniqueLines.length > buyer.totalWanted) {
      setValidationError(`Скупщик готов принять максимум ${buyer.totalWanted} шт.`);
      return;
    }
    if (buyer.minLot > 0 && uniqueLines.length % buyer.minLot !== 0) {
      setValidationError(`Количество строк должно быть кратно ${buyer.minLot}.`);
      return;
    }
    if (!PRIMARY_GEOS.includes(buyer.country)) {
      setValidationError(null);
      setGeoMismatch("Мы принимаем первую сделку только по GEO Казахстан или Турция. Загрузите прокси из этих стран и повторите.");
      return;
    }

    setValidationError(null);
    setGeoMismatch(null);
    clearCheckTimers();
    clearApprovalTimer();
    const prepared = uniqueLines.map((value) => ({ id: crypto.randomUUID(), value, status: "idle" as const }));
    setProxyEntries(prepared);
    setIsChecking(true);
    setIsValidated(false);
    setSaleMessage(null);
    setSaleFinished(false);
    setWaitingApproval(false);

    const total = prepared.length;
    const runCheck = (index: number) => {
      if (index >= total) {
        setIsChecking(false);
        setIsValidated(true);
        return;
      }

      setProxyEntries((prev) =>
        prev.map((entry, i) => (i === index ? { ...entry, status: "checking" } : entry))
      );

      const delay = rand(1200, 2200);
      const timeoutId = window.setTimeout(() => {
        const invalidChance = Math.min(Math.max(invalidPercent, 0), 100) / 100;
        const isValid = Math.random() >= invalidChance;
        setProxyEntries((prev) =>
          prev.map((entry, i) => (i === index ? { ...entry, status: isValid ? "valid" : "invalid" } : entry))
        );
        runCheck(index + 1);
      }, delay);
      checkTimers.current.push(timeoutId);
    };

    const kickoff = window.setTimeout(() => runCheck(0), 250);
    checkTimers.current.push(kickoff);
  };

  const handleSellProxies = async () => {
    if (!userId) {
      setSaleMessage("Чтобы отправить заявку, войдите в кабинет.");
      return;
    }
    if (validProxyCount === 0) {
      setSaleMessage("Нет валидных прокси для продажи.");
      return;
    }
    if (validProxyCount < buyer.minLot) {
      setSaleMessage(`Минимальный слот ${buyer.minLot} шт — добавьте ещё валидных прокси.`);
      return;
    }
    if (validProxyCount > buyer.totalWanted) {
      setSaleMessage(`Скупщик принимает максимум ${buyer.totalWanted} шт, сократите список.`);
      return;
    }
    if (buyer.minLot > 0 && validProxyCount % buyer.minLot !== 0) {
      setSaleMessage(`Количество валидных прокси должно быть кратно ${buyer.minLot}.`);
      return;
    }

    const qtyToSell = validProxyCount;
    const buyerId = buyer.id;
    const buyerCountry = buyer.country;
    const buyerMinLot = buyer.minLot;
    const buyerPrice = buyer.price;
    setSaleRequestError(null);
    setWaitingApproval(true);
    setSaleFinished(false);
    setSaleMessage(null);
    clearApprovalTimer();

    const proxiesPayload = proxyEntries.filter((line) => line.status === "valid").map((line) => line.value);

    const missedQty = Math.max(buyer.totalWanted, qtyToSell);
    pendingMissedSaleRef.current = {
      nick: buyer.nick,
      price: buyer.price,
      qty: missedQty,
      buyerId: buyer.id,
    };

    onConsumeBuyer?.(buyerId, missedQty);
    onPersistSnapshot?.().catch((error) => console.warn("Не удалось синхронизировать состояние монитора", error));

    try {
      const sale = await createSale({
        userId,
        buyerId,
        qty: qtyToSell,
        amount: Math.round(qtyToSell * buyerPrice),
        proxies: proxiesPayload,
      });
      saleRecordId.current = sale.id;
    } catch (error) {
      console.warn("Не удалось сохранить заявку, продолжаем локальный сценарий", error);
    }

    try {
      await logFunnelEvent({
        userId,
        buyerId,
        minLot: buyerMinLot,
        country: buyerCountry,
        outcome: "submitted",
      });
    } catch (error) {
      console.warn("Не удалось записать событие воронки", error);
    }

    const wait = rand(10000, 60000);
    const timerId = window.setTimeout(() => {
      (async () => {
        setWaitingApproval(false);
        setSaleFinished(true);
        setSaleMessage("Все слоты закончились, выберите другое объявление.");
        if (saleRecordId.current) {
          try {
            await updateSaleStatus(saleRecordId.current, "no_slots");
          } catch (err) {
            console.error("Не удалось обновить статус заявки", err);
          }
        }
        try {
          await logFunnelEvent({
            userId,
            buyerId,
            minLot: buyerMinLot,
            country: buyerCountry,
            outcome: "no_slots",
          });
        } catch (err) {
          console.error("Не удалось записать событие воронки", err);
        }
      })().finally(() => {
        approvalTimer.current = null;
      });
    }, wait);
    approvalTimer.current = timerId;
  };

  const handleCloseAndAdvance = () => {
    if (onFunnelAdvance && saleFinished) {
      onFunnelAdvance({ minLot: buyer.minLot, country: buyer.country });
    }
    onClose();
  };

  // ---------- Derived UI helpers ----------
  const canSell = Boolean(userId);
  const statusLabel = buyer.reputation >= 95 ? "Надёжный" : buyer.reputation >= 85 ? "Проверенный" : "Новый";

  return (
    <div className={isLight ? "min-h-screen bg-slate-50" : "min-h-screen bg-neutral-950"}>
      {/* Top bar */}
      <div className={isLight
        ? "sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur"
        : "sticky top-0 z-20 border-b border-white/10 bg-neutral-950/70 backdrop-blur"
      }>
        <div className="mx-auto max-w-5xl px-4 py-3 flex items-center justify-between">
          <button
            onClick={onClose}
            className={isLight
              ? "inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              : "inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold text-neutral-200 hover:bg-white/10"
            }
          >
            ← Назад к объявлениям
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={handleCopyLink}
              className={isLight
                ? `inline-flex items-center gap-2 rounded-2xl border px-4 py-2 text-sm font-semibold transition ${linkCopied ? "border-emerald-400 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`
                : `inline-flex items-center gap-2 rounded-2xl border px-4 py-2 text-sm font-semibold transition ${linkCopied ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-200" : "border-white/10 bg-white/5 text-neutral-300 hover:bg-white/10"}`
              }
            >
              {linkCopied ? "✓ Скопировано" : "📋 Копировать ссылку"}
            </button>
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-5xl px-4 py-6 space-y-6">
        {/* Buyer info card */}
        <section className={isLight
          ? "rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
          : "rounded-3xl border border-white/10 bg-neutral-900/60 p-6 shadow-2xl"
        }>
          <div className="flex flex-wrap items-start gap-6">
            <div className={isLight
              ? "h-16 w-16 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-xl font-semibold flex-shrink-0"
              : "h-16 w-16 rounded-full bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center text-white text-xl font-semibold flex-shrink-0"
            }>
              {buyer.nick.charAt(0).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className={isLight ? "text-2xl font-semibold text-slate-900" : "text-2xl font-semibold text-white"}>
                  {buyer.nick}
                </h1>
                <span className={isLight
                  ? `rounded-full px-3 py-0.5 text-xs font-semibold ${buyer.reputation >= 95 ? "bg-emerald-100 text-emerald-700" : buyer.reputation >= 85 ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600"}`
                  : `rounded-full px-3 py-0.5 text-xs font-semibold ${buyer.reputation >= 95 ? "bg-emerald-500/10 text-emerald-300" : buyer.reputation >= 85 ? "bg-amber-500/10 text-amber-300" : "bg-neutral-700/40 text-neutral-400"}`
                }>
                  {statusLabel}
                </span>
              </div>
              <p className={isLight ? "mt-1 text-sm text-slate-500" : "mt-1 text-sm text-neutral-400"}>
                Репутация: {buyer.reputation}% · ID: {buyer.id.slice(0, 8)}
              </p>
            </div>
          </div>

          {/* Stats grid */}
          <div className="mt-6 grid grid-cols-2 md:grid-cols-5 gap-3">
            <StatBadge label="Страна" value={buyer.country} isLight={isLight} />
            <StatBadge label="Цена за шт" value={`${buyer.price.toFixed(2)} ₽`} isLight={isLight} />
            <StatBadge label="Мин. лот" value={sep(buyer.minLot)} isLight={isLight} />
            <StatBadge label="Скупаем" value={sep(buyer.totalWanted)} isLight={isLight} />
            <StatBadge label="Репутация" value={`${buyer.reputation}%`} isLight={isLight}
              accent={buyer.reputation >= 95 ? "emerald" : buyer.reputation >= 85 ? "amber" : undefined}
            />
          </div>

          {buyer.meta?.role && (
            <div className={isLight
              ? "mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-500"
              : "mt-4 rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-xs text-neutral-500"
            }>
              Роль: {buyer.meta.role === "top" ? "Топ-скупщик" : buyer.meta.role === "stage-anchor" ? "Якорь стадии" : buyer.meta.role === "primary" ? "Основной пул" : buyer.meta.role === "secondary" ? "Вторичный GEO" : buyer.meta.role === "entry" ? "Входной слот" : buyer.meta.role}
              {buyer.meta.stage !== undefined && ` · Стадия: ${buyer.meta.stage}`}
            </div>
          )}
        </section>

        {/* Share link section */}
        <section className={isLight
          ? "rounded-3xl border border-slate-200 bg-white p-5"
          : "rounded-3xl border border-white/10 bg-neutral-900/60 p-5"
        }>
          <p className={isLight ? "text-sm text-slate-500 mb-2" : "text-sm text-neutral-400 mb-2"}>
            Прямая ссылка на это объявление:
          </p>
          <div className="flex items-center gap-2">
            <code className={isLight
              ? "flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700 break-all"
              : "flex-1 rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-neutral-200 break-all"
            }>
              {cardShareUrl}
            </code>
            <button
              onClick={handleCopyLink}
              className={isLight
                ? `rounded-2xl border px-4 py-2 text-sm font-semibold transition ${linkCopied ? "border-emerald-400 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"}`
                : `rounded-2xl border px-4 py-2 text-sm font-semibold transition ${linkCopied ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-200" : "border-white/10 bg-white/5 text-neutral-300 hover:bg-white/10"}`
              }
            >
              {linkCopied ? "✓" : "📋"}
            </button>
          </div>
        </section>

        {/* Sell flow section */}
        <section className={isLight
          ? "rounded-3xl border border-slate-200 bg-white p-6"
          : "rounded-3xl border border-white/10 bg-neutral-900/60 p-6 shadow-2xl"
        }>
          <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
            <div>
              <p className={isLight ? "text-xs uppercase tracking-[0.3em] text-slate-500" : "text-xs uppercase tracking-[0.3em] text-neutral-500"}>
                проверка прокси
              </p>
              <h3 className={isLight ? "text-xl font-semibold text-slate-900" : "text-xl font-semibold text-white"}>
                Продать прокси
              </h3>
            </div>
            {!canSell && (
              <p className={isLight ? "text-sm text-amber-600" : "text-sm text-amber-300"}>
                Авторизуйтесь, чтобы продавать прокси.
              </p>
            )}
          </div>

          {canSell && (
            <div className="space-y-4">
              <label className="block">
                <div className="flex items-baseline justify-between">
                  <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-400"}>
                    Добавьте прокси (по одному в строку)
                  </span>
                  <span className={isLight ? "text-sm text-slate-400" : "text-sm text-neutral-500"}>
                    Строк: <span className="font-semibold">{proxyText.split("\n").filter(Boolean).length}</span>
                  </span>
                </div>
                <div className="relative mt-2">
                  <div className="absolute left-3 top-3 bottom-3 w-12 pr-3 text-right text-neutral-500 font-mono text-sm pointer-events-none overflow-hidden">
                    <pre
                      style={{ transform: `translateY(-${textScrollTop}px)`, lineHeight: "1.4rem" }}
                      className="select-none"
                    >
                      {proxyText.split("\n").map((_, i) => String(i + 1)).join("\n")}
                    </pre>
                  </div>
                  <textarea
                    rows={6}
                    ref={textareaRef}
                    onScroll={(e) => setTextScrollTop((e.target as HTMLTextAreaElement).scrollTop)}
                    className={isLight
                      ? "pl-16 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-sm text-slate-900 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-200 disabled:opacity-60"
                      : "pl-16 w-full rounded-2xl border border-neutral-800 bg-neutral-950/60 px-4 py-3 font-mono text-sm text-neutral-100 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/40 disabled:opacity-60"
                    }
                    placeholder="ip:port:login:pass"
                    value={proxyText}
                    onChange={(e) => {
                      setProxyText(e.target.value);
                      if (!isChecking && !waitingApproval) {
                        setProxyEntries([]);
                        setIsValidated(false);
                        setSaleMessage(null);
                        setSaleFinished(false);
                        setValidationError(null);
                      }
                    }}
                    disabled={isChecking || waitingApproval}
                  />
                </div>
              </label>
              {validationError && <p className="text-sm text-rose-400">{validationError}</p>}
              {geoMismatch && <p className="text-sm text-amber-300">{geoMismatch}</p>}

              {proxyEntries.length > 0 && (
                <div className="space-y-2" aria-live="polite">
                  {proxyEntries.map((entry, index) => {
                    const payoutLabel = formatLinePayout(entry.status, buyer.price);
                    const payoutClass =
                      entry.status === "valid"
                        ? "text-emerald-300"
                        : entry.status === "invalid"
                          ? "text-rose-300"
                          : "text-neutral-500";
                    return (
                      <div
                        key={entry.id}
                        className={`flex items-center justify-between rounded-2xl border px-4 py-2 font-mono text-sm ${statusStyles[entry.status]}`}
                      >
                        <span className="truncate pr-4">
                          {index + 1}. {entry.value}
                        </span>
                        <div className="flex items-center gap-4 text-xs">
                          <span className="flex items-center gap-2">
                            {entry.status === "checking" && <span className="h-2 w-2 rounded-full bg-amber-300 animate-ping" />}
                            {entry.status === "valid" && <span className="text-emerald-400">✔</span>}
                            {entry.status === "invalid" && <span className="text-rose-400">✕</span>}
                            {entry.status === "idle" && <span className="text-neutral-500">—</span>}
                          </span>
                          <span className={`font-semibold ${payoutClass}`}>{payoutLabel}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  className={isLight
                    ? "rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700 disabled:opacity-60 hover:bg-emerald-100"
                    : "rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-100 disabled:opacity-60"
                  }
                  onClick={handleValidateProxies}
                  disabled={isChecking || waitingApproval}
                >
                  {isChecking ? "Проверяем..." : "Проверить валидность"}
                </button>
                {proxyEntries.length > 0 && (
                  <div className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-300"}>
                    Валидных: <span className="font-semibold text-emerald-300">{sep(validProxyCount)}</span> шт · Вы получите: <span className="font-semibold text-emerald-300">{rub(Math.max(0, Math.round(saleTotal)))}</span>
                  </div>
                )}
              </div>

              {isValidated && validProxyCount === 0 && (
                <p className={isLight ? "text-xs text-slate-500" : "text-xs text-neutral-500"}>
                  Нет валидных строк — добавьте другие прокси и повторите проверку.
                </p>
              )}

              {isValidated && validProxyCount > 0 && !saleFinished && (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    className={isLight
                      ? "rounded-2xl bg-emerald-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60 hover:bg-emerald-700"
                      : "rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 px-5 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-60"
                    }
                    onClick={handleSellProxies}
                    disabled={waitingApproval}
                  >
                    {waitingApproval ? "Ожидание подтверждения..." : "Продать"}
                  </button>
                  <p className={isLight ? "text-xs text-slate-500" : "text-xs text-neutral-500"}>
                    Деньги поступят после подтверждения скупщиком.
                  </p>
                </div>
              )}

              {(waitingApproval || saleMessage) && (
                <div className={isLight
                  ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
                  : "rounded-2xl border border-white/10 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-200"
                }>
                  {waitingApproval && (
                    <>
                      <div className="flex items-center gap-2 text-amber-200">
                        <span className="h-2 w-2 rounded-full bg-amber-300 animate-ping" />
                        <span>Ожидаем подтверждение покупки...</span>
                      </div>
                      <p className="mt-2">Деньги зачислятся на баланс после подтверждения покупки скупщиком.</p>
                    </>
                  )}
                  {saleMessage && <p className="mt-2">{saleMessage}</p>}
                  {saleFinished && (
                    <button
                      className={isLight
                        ? "mt-3 rounded-2xl border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600"
                        : "mt-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-1 text-xs text-neutral-300"
                      }
                      onClick={handleCloseAndAdvance}
                    >
                      Закрыть
                    </button>
                  )}
                </div>
              )}
              {saleRequestError && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
                  {saleRequestError}
                </div>
              )}
            </div>
          )}

          {!canSell && (
            <div className={isLight
              ? "rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center"
              : "rounded-2xl border border-white/10 bg-white/5 p-6 text-center"
            }>
              <p className={isLight ? "text-slate-500" : "text-neutral-400"}>
                Войдите в личный кабинет, чтобы продавать прокси этому скупщику.
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function StatBadge({ label, value, isLight, accent }: { label: string; value: string; isLight: boolean; accent?: "emerald" | "amber" }) {
  let accentClass = "";
  if (accent === "emerald") accentClass = isLight ? "text-emerald-700" : "text-emerald-300";
  else if (accent === "amber") accentClass = isLight ? "text-amber-700" : "text-amber-300";

  return (
    <div className={isLight
      ? "rounded-2xl border border-slate-200 bg-slate-50 p-3 text-center"
      : "rounded-2xl border border-white/10 bg-white/5 p-3 text-center"
    }>
      <p className={isLight ? "text-xs text-slate-400" : "text-xs text-neutral-500"}>{label}</p>
      <p className={`text-lg font-semibold ${accentClass || (isLight ? "text-slate-900" : "text-white")}`}>{value}</p>
    </div>
  );
}