import { useCallback, useEffect, useMemo, useState } from "react";
import ProxyBuyersMonitor from "./ProxyBuyersMonitor";
import AuthGateway from "./components/AuthGateway";
import UserCabinet from "./components/UserCabinet";
import AdminPanel from "./components/AdminPanel";
import ServiceInfo from "./components/ServiceInfo";
import { ensureUser } from "./services/users";
import { fetchAllFunnelStates, fetchFunnelState, upsertFunnelState } from "./services/funnel";
import {
  listFunnelConfigs,
  listConfigAssignments,
  deleteConfigAssignment,
  listManualAssignments,
  deleteManualAssignment,
} from "./services/configs";
import {
  getContactPolicySetting,
  getProxyValidationSettings,
  getStoredUiTheme,
  setContactPolicySetting,
  setProxyValidationSettings,
  setUiThemeSetting,
  getUiThemeSetting,
} from "./services/settings";
import { deleteAllBuyers } from "./services/buyers";
import { Buyer, CountryCode } from "./types/buyer";
import {
  AppliedFunnelConfig,
  ContactPolicy,
  CustomBuyerAssignment,
  FunnelConfig,
  FunnelConfigStep,
  ProxyValidationSettings,
} from "./types/admin";

type View = "portal" | "monitor" | "info" | "admin";
const ADMIN_EMAIL = "forworkbnc@gmail.com";
type SessionState = { status: "guest" } | { status: "auth"; email: string; userId: string };
type UserFunnelStage = {
  lastMinLot: number | null;
  lastCountry: CountryCode | null;
  steps: number;
};
type AdminFunnelRow = {
  userId: string;
  email: string;
  lastMinLot: number | null;
  lastCountry: CountryCode | null;
  steps: number;
};

const EMPTY_STAGE: UserFunnelStage = {
  lastMinLot: null,
  lastCountry: null,
  steps: 0,
};

const MAX_FUNNEL_STAGE = 3;

const defaultConfigSteps: FunnelConfigStep[] = [
  {
    id: "step-kz-1",
    title: "Шаг 1 · Казахстан",
    geo: "Казахстан",
    minLot: 10,
    price: 110,
    totalWanted: 20,
  },
  {
    id: "step-kz-2",
    title: "Шаг 2 · Казахстан",
    geo: "Казахстан",
    minLot: 20,
    price: 110,
    totalWanted: 50,
  },
];

const DEFAULT_FUNNEL_CONFIG: FunnelConfig = {
  id: "config-default",
  name: "Базовый поток Казахстан",
  description: "Дефолтный сценарий на два шага по GEO КЗ",
  steps: defaultConfigSteps,
};

const NICK_BASES = [
  "proxyhub",
  "vpnline",
  "socksteam",
  "resipool",
  "ipv4desk",
  "protrader",
  "dealhunt",
  "networker",
  "supplybox",
  "slotrush",
];

const GEO_TAGS: Record<CountryCode, string> = {
  Казахстан: "kz",
  Турция: "tr",
  США: "us",
  РФ: "ru",
  "Европа Микс": "eu",
  СНГ: "cis",
};

const NICK_SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

const buildNickFromSeed = (seed: string, geo: CountryCode) => {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const base = NICK_BASES[hash % NICK_BASES.length];
  const geoTag = GEO_TAGS[geo] ?? "mix";
  const suffixLength = 4;
  let suffix = "";
  for (let i = 0; i < suffixLength; i += 1) {
    const idx = Math.abs(hash + i * 17) % NICK_SUFFIX_ALPHABET.length;
    suffix += NICK_SUFFIX_ALPHABET[idx];
  }
  return `@${base}_${geoTag}${suffix}`;
};

const SESSION_STORAGE_KEY = "proxyPortalSession";

const buildBuyersFromConfig = (config: FunnelConfig, assignmentId: string): Buyer[] =>
  config.steps.map((step) => ({
    id: `${assignmentId}-${step.id}`,
    nick: buildNickFromSeed(`${assignmentId}:${step.id}`, step.geo),
    country: step.geo,
    minLot: step.minLot,
    totalWanted: step.totalWanted,
    price: step.price,
    reputation: 99,
  }));

function App() {
  const resolveInitialView = (): View => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash;
      if (hash.startsWith("#/buyer/")) return "monitor";
    }
    return "portal";
  };
  const [view, setView] = useState<View>(resolveInitialView);
  const [session, setSession] = useState<SessionState>({ status: "guest" });
  const [pendingScrollTo, setPendingScrollTo] = useState<string | null>(null);
  const [currentFunnel, setCurrentFunnel] = useState<UserFunnelStage | null>(null);
  const [adminFunnel, setAdminFunnel] = useState<AdminFunnelRow[]>([]);
  const [funnelLoading, setFunnelLoading] = useState(false);
  const [adminLoading, setAdminLoading] = useState(false);
  const [funnelError, setFunnelError] = useState<string | null>(null);
  const [activeGeos, setActiveGeos] = useState<CountryCode[]>(["Казахстан", "Турция"]);
  const [funnelConfigs, setFunnelConfigs] = useState<FunnelConfig[]>([DEFAULT_FUNNEL_CONFIG]);
  const [appliedConfigs, setAppliedConfigs] = useState<AppliedFunnelConfig[]>([
    {
      id: `${DEFAULT_FUNNEL_CONFIG.id}-assignment`,
      configId: DEFAULT_FUNNEL_CONFIG.id,
      scope: { type: "all" },
      label: "Базовый поток",
      locked: true,
    },
  ]);
  const [manualAssignments, setManualAssignments] = useState<CustomBuyerAssignment[]>([]);
  const [contactPolicy, setContactPolicy] = useState<ContactPolicy>({ mode: "standard", contactLink: "" });
  const [proxyValidationSettings, setProxyValidationSettingsState] = useState<ProxyValidationSettings>({ invalidPercent: 0 });
  const [uiTheme, setUiTheme] = useState(() => getStoredUiTheme());

  const configAssignments = useMemo<CustomBuyerAssignment[]>(() => {
    return appliedConfigs
      .map((assignment) => {
        const config = funnelConfigs.find((cfg) => cfg.id === assignment.configId);
        if (!config) {
          return null;
        }
        return {
          id: assignment.id,
          buyers: buildBuyersFromConfig(config, assignment.id),
          scope: assignment.scope,
          label: assignment.label ?? config.name,
        } satisfies CustomBuyerAssignment;
      })
      .filter(Boolean) as CustomBuyerAssignment[];
  }, [appliedConfigs, funnelConfigs]);
  const customAssignments = useMemo(() => [...configAssignments, ...manualAssignments], [configAssignments, manualAssignments]);

  const loadAdminFunnel = useCallback(async () => {
    try {
      setAdminLoading(true);
      const rows = await fetchAllFunnelStates();
      const normalized = rows.map((row) => ({
        userId: row.userId,
        email: row.email,
        lastMinLot: row.lastMinLot,
        lastCountry: (row.lastCountry as CountryCode | null) ?? null,
        steps: row.steps,
      }));
      setAdminFunnel(normalized);
    } catch (error) {
      console.error("Failed to load admin funnel data", error);
    } finally {
      setAdminLoading(false);
    }
  }, []);

  const navigateToInfoAnchor = useCallback((anchorId?: string) => {
    setView("info");
    if (anchorId) {
      setPendingScrollTo(anchorId);
      try {
        window.location.hash = `#${anchorId}`;
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    if (view !== "info") return;
    const anchorFromHash = (typeof window !== "undefined" ? window.location.hash : "")?.replace(/^#/, "");
    const targetId = pendingScrollTo || anchorFromHash;
    if (!targetId) return;

    const tryScroll = () => {
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        return true;
      }
      return false;
    };

    // Give React a tick to render ServiceInfo
    const t1 = window.setTimeout(() => {
      if (!tryScroll()) {
        window.setTimeout(tryScroll, 80);
      }
    }, 0);

    setPendingScrollTo(null);
    return () => window.clearTimeout(t1);
  }, [pendingScrollTo, view]);

  useEffect(() => {
    loadAdminFunnel();
  }, [loadAdminFunnel]);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const [configRows, assignmentRows, manualRows, storedPolicy, storedValidation, storedTheme] = await Promise.all([
          listFunnelConfigs(),
          listConfigAssignments(),
          listManualAssignments(),
          getContactPolicySetting(),
          getProxyValidationSettings(),
          getUiThemeSetting(),
        ]);
        if (!active) return;
        const hasRemoteConfigs = configRows.length > 0;
        setFunnelConfigs(hasRemoteConfigs ? configRows : [DEFAULT_FUNNEL_CONFIG]);
        if (assignmentRows.length) {
          setAppliedConfigs(assignmentRows);
        } else if (!hasRemoteConfigs) {
          setAppliedConfigs([
            {
              id: `${DEFAULT_FUNNEL_CONFIG.id}-assignment`,
              configId: DEFAULT_FUNNEL_CONFIG.id,
              scope: { type: "all" },
              label: "Базовый поток",
              locked: true,
            },
          ]);
        } else {
          setAppliedConfigs([]);
        }
        setManualAssignments(manualRows);
        setContactPolicy(storedPolicy);
        setProxyValidationSettingsState(storedValidation);
        setUiTheme(storedTheme);
      } catch (error) {
        console.error("Failed to bootstrap funnel configuration state", error);
      }
    };
    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  const handleUiThemeChange = useCallback(async (nextTheme: "dark" | "light") => {
    setUiTheme(nextTheme);
    try {
      await setUiThemeSetting(nextTheme);
    } catch (error) {
      console.error("Failed to persist ui theme", error);
    }
  }, []);

  // Auto-switch to monitor when hash points to a buyer card
  useEffect(() => {
    const sync = () => {
      if (window.location.hash.startsWith("#/buyer/")) {
        setView("monitor");
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const handleAuthSuccess = async ({ email }: { email: string }) => {
    const user = await ensureUser(email);
    const nextSession: SessionState = { status: "auth", email: user.email, userId: user.id };
    setSession(nextSession);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    }
  };

  const handleLogout = () => {
    setSession({ status: "guest" });
    setCurrentFunnel(null);
    setView("portal");
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const stored = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!stored) return;
    try {
      const parsed = JSON.parse(stored) as SessionState;
      if (parsed.status === "auth" && parsed.email) {
        void ensureUser(parsed.email)
          .then((user) => {
            const restored: SessionState = { status: "auth", email: user.email, userId: user.id };
            setSession(restored);
            window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(restored));
          })
          .catch(() => {
            window.localStorage.removeItem(SESSION_STORAGE_KEY);
            setSession({ status: "guest" });
          });
      }
    } catch {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    if (session.status !== "auth") {
      setCurrentFunnel(null);
      return;
    }
    let active = true;
    const loadFunnel = async () => {
      try {
        setFunnelLoading(true);
        const record = await fetchFunnelState(session.userId);
        if (!active) return;
        if (record) {
          setCurrentFunnel({
            lastMinLot: record.last_min_lot,
            lastCountry: (record.last_country as CountryCode | null) ?? null,
            steps: record.steps,
          });
        } else {
          setCurrentFunnel(EMPTY_STAGE);
        }
        setFunnelError(null);
      } catch (error) {
        console.error("Failed to load funnel state", error);
        if (active) {
          setFunnelError("Не удалось загрузить состояние воронки.");
          setCurrentFunnel(EMPTY_STAGE);
        }
      } finally {
        if (active) {
          setFunnelLoading(false);
        }
      }
    };

    loadFunnel();
    return () => {
      active = false;
    };
  }, [session]);

  const funnelStage = currentFunnel ?? undefined;

  const handleGeoToggle = useCallback((country: CountryCode, enabled: boolean) => {
    setActiveGeos((prev) => {
      if (enabled) {
        return prev.includes(country) ? prev : [...prev, country];
      }
      const next = prev.filter((item) => item !== country);
      return next.length ? next : prev;
    });
  }, []);
  const handleContactPolicyChange = useCallback((policy: ContactPolicy) => {
    setContactPolicy(policy);
    void (async () => {
      try {
        await setContactPolicySetting(policy);
      } catch (error) {
        console.error("Failed to persist contact policy", error);
      }
    })();
  }, []);

  const handleProxyValidationChange = useCallback((settings: ProxyValidationSettings) => {
    setProxyValidationSettingsState(settings);
    void (async () => {
      try {
        await setProxyValidationSettings(settings);
      } catch (error) {
        console.error("Failed to persist proxy validation settings", error);
      }
    })();
  }, []);

  const handleClearAllBuyers = useCallback(async () => {
    try {
      await deleteAllBuyers();
      const configIds = appliedConfigs.map((assignment) => assignment.id);
      const manualIds = manualAssignments.map((assignment) => assignment.id);

      if (configIds.length) {
        await Promise.all(
          configIds.map(async (assignmentId) => {
            try {
              await deleteConfigAssignment(assignmentId);
            } catch (error) {
              console.error("Failed to delete config assignment during wipe", error);
            }
          })
        );
        setAppliedConfigs([]);
      }

      if (manualIds.length) {
        await Promise.all(
          manualIds.map(async (assignmentId) => {
            try {
              await deleteManualAssignment(assignmentId);
            } catch (error) {
              console.error("Failed to delete manual assignment during wipe", error);
            }
          })
        );
        setManualAssignments([]);
      }
    } catch (error) {
      console.error("Failed to wipe buyers table", error);
      throw error;
    }
  }, [appliedConfigs, manualAssignments]);

  const handleFunnelAdvance = async ({ minLot, country }: { email?: string; minLot: number; country: CountryCode }) => {
    if (session.status !== "auth") return;
    const current = currentFunnel ?? EMPTY_STAGE;
    const nextSteps = Math.min(current.steps + 1, MAX_FUNNEL_STAGE);
    const nextStage: UserFunnelStage = {
      lastMinLot: minLot,
      lastCountry: country,
      steps: nextSteps,
    };

    try {
      await upsertFunnelState({
        userId: session.userId,
        lastMinLot: nextStage.lastMinLot,
        lastCountry: nextStage.lastCountry,
        steps: nextStage.steps,
      });
    } catch (error) {
      console.warn("Не удалось синхронизировать состояние воронки", error);
    }

    setCurrentFunnel(nextStage);
    try {
      await loadAdminFunnel();
    } catch (error) {
      console.warn("Не удалось обновить список воронки для админки", error);
    }
  };

  const handleFunnelManualUpdate = async (userId: string, updates: Partial<UserFunnelStage>) => {
    const target = adminFunnel.find((row) => row.userId === userId) ?? {
      userId,
      email: "",
      ...EMPTY_STAGE,
    };
    const merged: UserFunnelStage = {
      lastMinLot: updates.lastMinLot ?? target.lastMinLot ?? null,
      lastCountry: updates.lastCountry ?? (target.lastCountry as CountryCode | null) ?? null,
      steps: updates.steps ?? target.steps ?? 0,
    };

    await upsertFunnelState({
      userId,
      lastMinLot: merged.lastMinLot,
      lastCountry: merged.lastCountry,
      steps: merged.steps,
    });
    if (session.status === "auth" && session.userId === userId) {
      setCurrentFunnel(merged);
    }
    await loadAdminFunnel();
  };

  const funnelDataset = useMemo(() => adminFunnel, [adminFunnel]);

  const themeApplies = view !== "admin";
  const themeMode = themeApplies ? uiTheme : "dark";
  const rootClassName = themeMode === "light"
    ? "relative min-h-screen overflow-x-hidden bg-slate-50 text-slate-900 pb-20"
    : "relative min-h-screen overflow-x-hidden bg-gradient-to-br from-neutral-950 via-indigo-950 to-fuchsia-950 text-neutral-50 pb-20";

  const formatCurrency = (value: number) =>
    value.toLocaleString("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });

  const balance = 0;

  return (
    <div className={rootClassName}>
      <div className="pointer-events-none absolute inset-0">
        {themeMode === "light" ? (
          <>
            <div className="absolute -top-24 left-1/2 h-[520px] w-[520px] -translate-x-1/2 rounded-full bg-sky-300/35 blur-3xl" />
            <div className="absolute -bottom-56 -left-40 h-[560px] w-[560px] rounded-full bg-indigo-300/25 blur-3xl" />
            <div className="absolute top-1/3 -right-44 h-[520px] w-[520px] rounded-full bg-blue-300/25 blur-3xl" />
          </>
        ) : (
          <>
            <div className="absolute -top-32 left-1/2 h-[520px] w-[520px] -translate-x-1/2 rounded-full bg-fuchsia-500/15 blur-3xl animate-pulse" />
            <div className="absolute -bottom-48 -left-40 h-[560px] w-[560px] rounded-full bg-cyan-500/10 blur-3xl animate-pulse" />
            <div className="absolute top-1/3 -right-44 h-[520px] w-[520px] rounded-full bg-indigo-500/10 blur-3xl animate-pulse" />
          </>
        )}
      </div>

      <header className={themeMode === "light"
        ? "relative z-10 border-b border-slate-200 bg-white/80 backdrop-blur"
        : "relative z-10 border-b border-white/10 bg-neutral-950/30 backdrop-blur"
      }>
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5">
          <div>
            <p className={themeMode === "light"
              ? "text-xs uppercase tracking-[0.3em] text-slate-500"
              : "text-xs uppercase tracking-[0.3em] text-neutral-500"
            }>
              {themeMode === "light" ? "proxy buying hub" : "proxy buyers monitor"}
            </p>
            <h1 className="text-2xl font-semibold">{themeMode === "light" ? "Proxy Buying Hub" : "Proxy Buyers Portal"}</h1>
          </div>
          <nav className={themeMode === "light"
            ? "flex gap-2 rounded-2xl border border-slate-200 bg-white p-1"
            : "flex gap-2 rounded-2xl border border-white/10 bg-white/5 p-1 backdrop-blur"
          }>
            <button
              onClick={() => setView("portal")}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                view === "portal"
                  ? (themeMode === "light"
                    ? "bg-blue-600 text-white"
                    : "bg-gradient-to-r from-indigo-500/70 to-fuchsia-500/70 text-white shadow-lg")
                  : (themeMode === "light" ? "text-slate-600 hover:bg-slate-100" : "text-neutral-300 hover:bg-white/5")
              }`}
            >
              Личный кабинет
            </button>
            <button
              onClick={() => setView("monitor")}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                view === "monitor"
                  ? (themeMode === "light"
                    ? "bg-blue-600 text-white"
                    : "bg-gradient-to-r from-indigo-500/70 to-fuchsia-500/70 text-white shadow-lg")
                  : (themeMode === "light" ? "text-slate-600 hover:bg-slate-100" : "text-neutral-300 hover:bg-white/5")
              }`}
            >
              Объявления
            </button>

            <button
              onClick={() => setView("info")}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                view === "info"
                  ? (themeMode === "light"
                    ? "bg-blue-600 text-white"
                    : "bg-gradient-to-r from-indigo-500/70 to-fuchsia-500/70 text-white shadow-lg")
                  : (themeMode === "light" ? "text-slate-600 hover:bg-slate-100" : "text-neutral-300 hover:bg-white/5")
              }`}
            >
              Информация
            </button>
            {session.status === "auth" && session.email === ADMIN_EMAIL && (
              <button
                onClick={() => setView("admin")}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  view === "admin"
                    ? (themeMode === "light"
                      ? "bg-blue-600 text-white"
                      : "bg-gradient-to-r from-indigo-500/70 to-fuchsia-500/70 text-white shadow-lg")
                    : (themeMode === "light" ? "text-slate-600 hover:bg-slate-100" : "text-neutral-300 hover:bg-white/5")
                }`}
              >
                Админка
              </button>
            )}
          </nav>
        </div>
      </header>

      {view === "monitor" ? (
        <ProxyBuyersMonitor
          userEmail={session.status === "auth" ? session.email : undefined}
          userId={session.status === "auth" ? session.userId : undefined}
          funnelStage={funnelStage}
          onFunnelAdvance={handleFunnelAdvance}
          customAssignments={customAssignments}
          contactPolicy={contactPolicy}
          invalidPercent={proxyValidationSettings.invalidPercent}
          uiTheme={uiTheme}
          onNavigateToInfoAnchor={navigateToInfoAnchor}
        />
      ) : view === "info" ? (
        <ServiceInfo uiTheme={uiTheme} />
      ) : view === "admin" && session.status === "auth" && session.email === ADMIN_EMAIL ? (
        <main className="relative z-10 mx-auto max-w-7xl px-4 py-10">
          <AdminPanel
            funnelUsers={funnelDataset}
            onManualUpdate={handleFunnelManualUpdate}
            activeGeos={activeGeos}
            onGeoToggle={handleGeoToggle}
            contactPolicy={contactPolicy}
            onContactPolicyChange={handleContactPolicyChange}
            onClearAllBuyers={handleClearAllBuyers}
            proxyValidationSettings={proxyValidationSettings}
            onProxyValidationChange={handleProxyValidationChange}
            uiTheme={uiTheme}
            onUiThemeChange={handleUiThemeChange}
          />
        </main>
      ) : (
        <main className="relative z-10 mx-auto max-w-5xl px-4 py-10">
          {session.status === "guest" ? (
            <section className="max-w-2xl mx-auto">
              <AuthGateway onAuthSuccess={handleAuthSuccess} uiTheme={themeMode} />
            </section>
          ) : (
            <UserCabinet userEmail={session.email} onLogout={handleLogout} uiTheme={uiTheme} />
          )}
        </main>
      )}

      <footer
        className={themeMode === "light"
          ? "fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/90 backdrop-blur"
          : "fixed bottom-0 left-0 right-0 z-30 border-t border-white/10 bg-neutral-950/40 backdrop-blur"
        }
      >
        <div className="mx-auto max-w-7xl px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-[220px]">
              <div className={themeMode === "light" ? "text-[11px] font-semibold uppercase tracking-wider text-slate-500" : "text-[11px] font-semibold uppercase tracking-wider text-neutral-500"}>
                Баланс
              </div>
              <div className={themeMode === "light" ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-neutral-100"}>
                {formatCurrency(balance)}
              </div>
            </div>

            <div className={themeMode === "light" ? "text-xs text-slate-600" : "text-xs text-neutral-400"}>
              Раздел: <span className={themeMode === "light" ? "font-semibold text-slate-900" : "font-semibold text-neutral-100"}>
                {view === "portal" ? "Личный кабинет" : view === "monitor" ? "Объявления" : view === "info" ? "Информация" : "Админка"}
              </span>
              <span className={themeMode === "light" ? "text-slate-400" : "text-neutral-500"}> · </span>
              Продано за месяц: <span className={themeMode === "light" ? "font-semibold text-slate-900" : "font-semibold text-neutral-100"}>0 шт</span>
              <span className={themeMode === "light" ? "text-slate-400" : "text-neutral-500"}> · </span>
              В обработке: <span className={themeMode === "light" ? "font-semibold text-slate-900" : "font-semibold text-neutral-100"}>0</span>
            </div>

            <div className="min-w-[220px] text-right">
              <div className={themeMode === "light" ? "text-[11px] font-semibold uppercase tracking-wider text-slate-500" : "text-[11px] font-semibold uppercase tracking-wider text-neutral-500"}>
                Аккаунт
              </div>
              <div className={themeMode === "light" ? "text-sm font-semibold text-slate-900" : "text-sm font-semibold text-neutral-100"}>
                {session.status === "auth" ? session.email : "Гость"}
              </div>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
