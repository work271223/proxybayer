import { useCallback, useEffect, useMemo, useState } from "react";
import ProxyBuyersMonitor from "./ProxyBuyersMonitor";
import AuthGateway from "./components/AuthGateway";
import UserCabinet from "./components/UserCabinet";
import AdminPanel from "./components/AdminPanel";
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
  setContactPolicySetting,
  setProxyValidationSettings,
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

type View = "portal" | "monitor" | "admin";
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
  const [view, setView] = useState<View>("portal");
  const [session, setSession] = useState<SessionState>({ status: "guest" });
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

  useEffect(() => {
    loadAdminFunnel();
  }, [loadAdminFunnel]);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const [configRows, assignmentRows, manualRows, storedPolicy, storedValidation] = await Promise.all([
          listFunnelConfigs(),
          listConfigAssignments(),
          listManualAssignments(),
          getContactPolicySetting(),
          getProxyValidationSettings(),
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
      } catch (error) {
        console.error("Failed to bootstrap funnel configuration state", error);
      }
    };
    bootstrap();
    return () => {
      active = false;
    };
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

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-50">
      <header className="border-b border-neutral-900 bg-neutral-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">proxy buying hub</p>
            <h1 className="text-2xl font-semibold">Proxy Buyers Portal</h1>
          </div>
          <nav className="flex gap-2 rounded-2xl border border-neutral-800 bg-neutral-900/50 p-1">
            <button
              onClick={() => setView("portal")}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                view === "portal" ? "bg-indigo-500 text-white" : "text-neutral-300"
              }`}
            >
              Портал продавца
            </button>
            <button
              onClick={() => setView("monitor")}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                view === "monitor" ? "bg-neutral-800 text-white" : "text-neutral-300"
              }`}
            >
              Мониторинг скупа
            </button>
            {session.status === "auth" && session.email === ADMIN_EMAIL && (
              <button
                onClick={() => setView("admin")}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  view === "admin" ? "bg-neutral-800 text-white" : "text-neutral-300"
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
          activeGeos={activeGeos}
          customAssignments={customAssignments}
          contactPolicy={contactPolicy}
          invalidPercent={proxyValidationSettings.invalidPercent}
        />
      ) : view === "admin" && session.status === "auth" && session.email === ADMIN_EMAIL ? (
        <main className="mx-auto max-w-7xl px-4 py-10">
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
          />
        </main>
      ) : (
        <main className="mx-auto max-w-5xl px-4 py-10">
          {session.status === "guest" ? (
            <section className="max-w-2xl mx-auto">
              <AuthGateway onAuthSuccess={handleAuthSuccess} />
            </section>
          ) : (
            <UserCabinet userEmail={session.email} onLogout={handleLogout} />
          )}
        </main>
      )}
    </div>
  );
}

export default App;
