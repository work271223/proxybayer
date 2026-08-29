import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { COUNTRY_OPTIONS } from "../types/buyer";
import { checkPriorityRankSupport, fetchBuyers, insertBuyers, updateBuyers } from "../services/buyers";
import type { Buyer, CountryCode } from "../types/buyer";
import {
  RegistrationMode,
  getRegistrationMode,
  setRegistrationMode as persistRegistrationMode,
} from "../services/settings";
import { InviteRecord, createInvite, listInvites, toggleInvite } from "../services/invites";
import { AssignmentScope, ContactPolicy, ProxyValidationSettings } from "../types/admin";
import AdminGenerationParams from "./AdminGenerationParams";

type FunnelUserRow = {
  userId: string;
  email: string;
  lastMinLot: number | null;
  lastCountry: CountryCode | null;
  steps: number;
};

type AdminPanelProps = {
  funnelUsers: FunnelUserRow[];
  onManualUpdate?: (userId: string, updates: Partial<FunnelUserRow>) => void;
  activeGeos: CountryCode[];
  onGeoToggle: (country: CountryCode, enabled: boolean) => void;
  contactPolicy: ContactPolicy;
  onContactPolicyChange: (policy: ContactPolicy) => void;
  onClearAllBuyers: () => Promise<void>;
  proxyValidationSettings: ProxyValidationSettings;
  onProxyValidationChange: (settings: ProxyValidationSettings) => Promise<void> | void;
  uiTheme: "dark" | "light";
  onUiThemeChange: (theme: "dark" | "light") => Promise<void> | void;
};

type AdminTab = "settings" | "listings" | "passwords" | "generation_params";
type ListingsStep = 1 | 2 | 3 | 4 | 5;
type SortColumn = "priorityRank" | "minLot" | "price" | "totalWanted" | "country";
type SortDirection = "asc" | "desc";
type EditableListing = Buyer & { clientId: string; isNew?: boolean; rawScope: AssignmentScope | null };

const ADMIN_TAB_LABELS: Record<AdminTab, string> = {
  settings: "Настройки",
  listings: "Объявления",
  passwords: "Восстановления паролей",
  generation_params: "Параметры генерации",
};
const ADMIN_TABS: AdminTab[] = ["settings", "listings", "passwords", "generation_params"];

const MODE_LABELS: Record<RegistrationMode, string> = {
  open: "Свободно",
  invite: "По инвайтам",
  disabled: "Выключено",
};

const MODE_DESCRIPTIONS: Record<RegistrationMode, string> = {
  open: "Регистрация доступна всем пользователям.",
  invite: "Регистрация только по действующим инвайтам.",
  disabled: "Новые регистрации временно остановлены.",
};

const normalizeTotalWanted = (total: number, minLot: number) => {
  if (minLot <= 0) {
    return Math.max(0, Math.floor(total));
  }
  if (total <= 0) {
    return 0;
  }
  return Math.ceil(total / minLot) * minLot;
};

const deriveTelegram = (email: string) => {
  const local = email.split("@")[0] || "user";
  return local.startsWith("@") ? local : `@${local}`;
};

const makeClientId = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `tmp-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

export default function AdminPanel({
  funnelUsers,
  onManualUpdate,
  activeGeos,
  onGeoToggle,
  contactPolicy,
  onContactPolicyChange,
  onClearAllBuyers,
  proxyValidationSettings,
  onProxyValidationChange,
  uiTheme,
  onUiThemeChange,
}: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>("settings");
  const [listingsStep, setListingsStep] = useState<ListingsStep>(1);
  const [registrationMode, setRegistrationModeState] = useState<RegistrationMode>("open");
  const [modeSaving, setModeSaving] = useState(false);
  const [invites, setInvites] = useState<InviteRecord[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);
  const [inviteForm, setInviteForm] = useState({ label: "", maxUses: "5", expiresInDays: "7" });
  const [inviteCreating, setInviteCreating] = useState(false);
  const [contactMessage, setContactMessage] = useState<string | null>(null);
  const [resettingBuyers, setResettingBuyers] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [validationDraft, setValidationDraft] = useState(() => proxyValidationSettings.invalidPercent.toString());
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const [validationSaving, setValidationSaving] = useState(false);
  const [uiThemeMessage, setUiThemeMessage] = useState<string | null>(null);
  const [listings, setListings] = useState<EditableListing[]>([]);
  const [listingsLoading, setListingsLoading] = useState(false);
  const [listingsError, setListingsError] = useState<string | null>(null);
  const [listingsDraft, setListingsDraft] = useState<EditableListing[]>([]);
  const [listingsDirty, setListingsDirty] = useState(false);
  const [listingsSaving, setListingsSaving] = useState(false);
  const [listingsMessage, setListingsMessage] = useState<string | null>(null);
  const [sortState, setSortState] = useState<{ column: SortColumn; direction: SortDirection }>({
    column: "priorityRank",
    direction: "asc",
  });
  const [priorityRankSupported, setPriorityRankSupported] = useState(false);
  const [resetRequests, setResetRequests] = useState<Array<{ email: string; ts: number }>>([]);

  const loadResetRequests = useCallback(() => {
    try {
      const raw = localStorage.getItem("pw_reset_requests");
      const arr = raw ? JSON.parse(raw) : [];
      setResetRequests(Array.isArray(arr) ? arr : []);
    } catch (err) {
      console.warn("Не удалось загрузить запросы восстановления", err);
      setResetRequests([]);
    }
  }, []);

  const removeResetRequest = useCallback((index: number) => {
    try {
      const raw = localStorage.getItem("pw_reset_requests");
      const arr = raw ? JSON.parse(raw) : [];
      arr.splice(index, 1);
      localStorage.setItem("pw_reset_requests", JSON.stringify(arr));
      loadResetRequests();
    } catch (err) {
      console.warn("Не удалось удалить запрос восстановления", err);
    }
  }, [loadResetRequests]);

  const clearResetRequests = useCallback(() => {
    try {
      localStorage.removeItem("pw_reset_requests");
      setResetRequests([]);
    } catch (err) {
      console.warn("Не удалось очистить запросы восстановления", err);
    }
  }, []);

  const refreshInvites = useCallback(async () => {
    try {
      const rows = await listInvites();
      setInvites(rows);
      setInviteError(null);
    } catch (error) {
      console.error("Failed to refresh invites", error);
      setInviteError("Не удалось обновить список инвайтов");
    }
  }, []);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        setInvitesLoading(true);
        const [modeValue, inviteRows] = await Promise.all([getRegistrationMode(), listInvites()]);
        if (!active) return;
        setRegistrationModeState(modeValue);
        setInvites(inviteRows);
        setInviteError(null);
      } catch (error) {
        console.error("Failed to load registration settings", error);
        if (active) {
          setInviteError("Не удалось загрузить настройки регистрации");
        }
      } finally {
        if (active) {
          setInvitesLoading(false);
        }
      }
    };
    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setValidationDraft(proxyValidationSettings.invalidPercent.toString());
  }, [proxyValidationSettings.invalidPercent]);

  const loadListings = useCallback(async () => {
    try {
      setListingsLoading(true);
      const records = await fetchBuyers();
      const normalized: EditableListing[] = records
        .map((record, index) => {
          const minLot = Math.max(1, Math.floor(record.min_lot));
          return {
            id: record.id,
            clientId: record.id,
            nick: record.nick,
            totalWanted: normalizeTotalWanted(record.total_wanted, minLot),
            minLot,
            price: record.price,
            country: record.country as CountryCode,
            reputation: record.reputation,
            priorityRank:
              typeof record.priority_rank === "number"
                ? record.priority_rank
                : (record.scope as Record<string, unknown> | null)?.priority_rank as number | undefined ?? index,
            isNew: false,
            rawScope: record.scope ?? null,
          };
        })
        .sort((a, b) => (a.priorityRank ?? 0) - (b.priorityRank ?? 0));
      setListings(normalized);
      setListingsDraft(normalized.map((listing) => ({ ...listing })));
      setSortState({ column: "priorityRank", direction: "asc" });
      setListingsDirty(false);
      setListingsMessage(null);
      setListingsError(null);
    } catch (error) {
      console.error("Failed to load buyers for listings tab", error);
      setListings([]);
      setListingsDraft([]);
      setListingsError("Не удалось загрузить объявления с мониторинга.");
    } finally {
      setListingsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== "listings") return;
    let cancelled = false;
    const detect = async () => {
      try {
        const supported = await checkPriorityRankSupport();
        if (!cancelled) {
          setPriorityRankSupported(supported);
        }
      } catch {
        if (!cancelled) {
          setPriorityRankSupported(false);
        }
      }
    };
    void detect();
    void loadListings();
    return () => {
      cancelled = true;
    };
  }, [activeTab, loadListings]);

  useEffect(() => {
    if (activeTab !== "passwords") return;
    loadResetRequests();
  }, [activeTab, loadResetRequests]);

  const markListingsDirty = () => {
    setListingsDirty(true);
    setListingsMessage(null);
  };

  const mutateListing = (clientId: string, updater: (listing: EditableListing) => EditableListing) => {
    setListingsDraft((prev) =>
      prev.map((listing) => {
        if (listing.clientId !== clientId) {
          return listing;
        }
        return updater({ ...listing });
      }),
    );
    markListingsDirty();
  };

  const updateListingField = <K extends keyof Buyer>(clientId: string, field: K, rawValue: Buyer[K]) => {
    mutateListing(clientId, (listing) => ({ ...listing, [field]: rawValue }));
  };

  const handleListingInput = (clientId: string, field: keyof Buyer) => (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    if (field === "minLot") {
      const numeric = Math.max(1, Math.floor(Number(value) || 0));
      mutateListing(clientId, (listing) => ({
        ...listing,
        minLot: numeric,
        totalWanted: normalizeTotalWanted(listing.totalWanted, numeric),
      }));
      return;
    }
    if (field === "totalWanted") {
      const numeric = Math.max(0, Math.floor(Number(value) || 0));
      mutateListing(clientId, (listing) => ({
        ...listing,
        totalWanted: normalizeTotalWanted(numeric, listing.minLot),
      }));
      return;
    }
    if (field === "price") {
      updateListingField(clientId, field, Number(value) || 0);
      return;
    }
    if (field === "reputation") {
      updateListingField(clientId, field, Number(value) || 0);
      return;
    }
    updateListingField(clientId, field, value as Buyer[typeof field]);
  };

  const handleListingCountry = (clientId: string) => (event: ChangeEvent<HTMLSelectElement>) => {
    mutateListing(clientId, (listing) => ({ ...listing, country: event.target.value as CountryCode }));
  };

  const handleAddListing = () => {
    const clientId = `temp-${makeClientId()}`;
    setListingsDraft((prev) => [
      ...prev,
      {
        clientId,
        id: clientId,
        nick: "Новый скупщик",
        totalWanted: 10,
        minLot: 10,
        price: 0,
        country: "Казахстан",
        reputation: 95,
        priorityRank: prev.length,
        isNew: true,
        rawScope: null,
      },
    ]);
    markListingsDirty();
  };

  const applySort = (column: SortColumn) => {
    setSortState((prev) => {
      const direction = prev.column === column && prev.direction === "asc" ? "desc" : "asc";
      setListingsDraft((current) => {
        const sorted = [...current].sort((a, b) => {
          const dir = direction === "asc" ? 1 : -1;
          const valueA = a[column] ?? "";
          const valueB = b[column] ?? "";
          if (typeof valueA === "number" && typeof valueB === "number") {
            return (valueA - valueB) * dir;
          }
          return String(valueA).localeCompare(String(valueB)) * dir;
        });
        return sorted.map((listing, index) => ({ ...listing, priorityRank: index }));
      });
      markListingsDirty();
      return { column, direction };
    });
  };

  const handleResetListings = () => {
    setListingsDraft(listings.map((listing) => ({ ...listing })));
    setListingsDirty(false);
    setListingsMessage(null);
    setSortState({ column: "priorityRank", direction: "asc" });
  };

  const handleSaveListings = async () => {
    setListingsSaving(true);
    setListingsMessage(null);
    try {
      const existingPayload = listingsDraft
        .filter((listing) => !listing.isNew)
        .map((listing, index) => ({
          id: listing.id,
          nick: listing.nick.trim() || "Без названия",
          total_wanted: listing.totalWanted,
          min_lot: listing.minLot,
          price: listing.price,
          country: listing.country,
          reputation: listing.reputation,
          ...(priorityRankSupported ? { priority_rank: listing.priorityRank ?? index } : {}),
        }));

      const newPayload = listingsDraft
        .filter((listing) => listing.isNew)
        .map((listing, index) => ({
          nick: listing.nick.trim() || "Новый скупщик",
          total_wanted: listing.totalWanted,
          min_lot: listing.minLot,
          price: listing.price,
          country: listing.country,
          reputation: listing.reputation,
          ...(priorityRankSupported
            ? { priority_rank: listing.priorityRank ?? existingPayload.length + index }
            : {}),
        }));

      if (existingPayload.length) {
        await updateBuyers(existingPayload);
      }
      if (newPayload.length) {
        await insertBuyers(newPayload);
      }
      await loadListings();
      setListingsMessage("Изменения сохранены");
    } catch (error) {
      console.error("Failed to save listings", error);
      setListingsMessage("Не удалось сохранить изменения. Попробуйте ещё раз.");
    } finally {
      setListingsSaving(false);
      setListingsDirty(false);
    }
  };

  const enrichedUsers = useMemo(
    () =>
      funnelUsers.map((row) => ({
        ...row,
        telegram: deriveTelegram(row.email),
        status: row.steps > 0 ? `Шаг ${row.steps}` : "Новый",
      })),
    [funnelUsers],
  );

  const handleModeChange = async (nextMode: RegistrationMode) => {
    if (nextMode === registrationMode) return;
    setModeSaving(true);
    setInviteError(null);
    setInviteMessage(null);
    try {
      await persistRegistrationMode(nextMode);
      setRegistrationModeState(nextMode);
      setInviteMessage(`Режим регистрации обновлён: ${MODE_LABELS[nextMode]}`);
    } catch (error) {
      console.error("Failed to update registration mode", error);
      setInviteError("Не удалось обновить режим регистрации");
    } finally {
      setModeSaving(false);
    }
  };

  const handleInviteField = (key: keyof typeof inviteForm) => (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setInviteForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleCreateInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setInviteError(null);
    setInviteMessage(null);

    const label = inviteForm.label.trim();
    if (!label) {
      setInviteError("Добавьте описание для инвайта");
      return;
    }

    const maxUses = Math.max(1, Number(inviteForm.maxUses) || 1);
    const expiresInDays = Number(inviteForm.expiresInDays);
    const expiresAt =
      Number.isFinite(expiresInDays) && expiresInDays > 0
        ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()
        : undefined;

    setInviteCreating(true);
    try {
      await createInvite({
        maxUses,
        expiresAt,
        notes: label,
      });
      setInviteForm({ label: "", maxUses: inviteForm.maxUses, expiresInDays: inviteForm.expiresInDays });
      await refreshInvites();
      setInviteMessage("Инвайт выпущен");
    } catch (error) {
      console.error("Failed to create invite", error);
      setInviteError("Не удалось создать инвайт");
    } finally {
      setInviteCreating(false);
    }
  };

  const handleInviteToggle = async (invite: InviteRecord) => {
    const nextEnabled = !invite.enabled;
    setInviteError(null);
    setInviteMessage(null);
    setInvites((prev) => prev.map((row) => (row.id === invite.id ? { ...row, enabled: nextEnabled } : row)));
    try {
      await toggleInvite(invite.id, nextEnabled);
      setInviteMessage(nextEnabled ? "Инвайт активирован" : "Инвайт отключён");
      await refreshInvites();
    } catch (error) {
      console.error("Failed to toggle invite", error);
      setInviteError("Не удалось изменить статус инвайта");
      await refreshInvites();
    }
  };

  const handleCopyInvite = async (code: string) => {
    if (!navigator?.clipboard) {
      setInviteError("Буфер обмена недоступен");
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      setInviteMessage("Код скопирован в буфер");
    } catch (error) {
      console.error("Failed to copy invite code", error);
      setInviteError("Не удалось скопировать код");
    }
  };

  const formatExpiration = (value: string | null) => {
    if (!value) {
      return "Без срока";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "Дата не задана";
    }
    return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" });
  };

  const handleUserMinLot = (userId: string) => (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value ? Math.max(0, Number(event.target.value)) : null;
    onManualUpdate?.(userId, { lastMinLot: value });
  };

  const handleUserCountry = (userId: string) => (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value as CountryCode;
    onManualUpdate?.(userId, { lastCountry: value || null });
  };

  const handleStepAdjust = (userId: string, nextSteps: number) => {
    onManualUpdate?.(userId, { steps: Math.max(0, nextSteps) });
  };

  const handleContactMode = (mode: ContactPolicy["mode"]) => {
    if (mode === contactPolicy.mode) return;
    onContactPolicyChange({ ...contactPolicy, mode });
    setContactMessage(mode === "contact_first" ? "Теперь требуем контакт перед сделкой." : "Контакты больше не обязательны.");
  };

  const handleContactLinkChange = (event: ChangeEvent<HTMLInputElement>) => {
    onContactPolicyChange({ ...contactPolicy, contactLink: event.target.value });
    setContactMessage("Ссылка обновлена");
  };

  const handleClearBuyers = async () => {
    if (resettingBuyers) return;
    if (typeof window !== "undefined") {
      const confirmed = window.confirm("Удалить всех скупщиков из мониторинга?");
      if (!confirmed) {
        return;
      }
    }
    setResetError(null);
    setResetMessage(null);
    setResettingBuyers(true);
    try {
      await onClearAllBuyers();
      setResetMessage("Все записи очищены. Монитор покажет демонстрационные данные.");
    } catch (error) {
      console.error("Failed to clear buyers", error);
      setResetError("Не удалось очистить список скупщиков");
    } finally {
      setResettingBuyers(false);
    }
  };

  const handleValidationSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationMessage(null);
    const parsed = Number(validationDraft);
    const invalidPercent = Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : 0;
    setValidationSaving(true);
    try {
      await onProxyValidationChange({ invalidPercent });
      setValidationMessage(`Невалидных прокси: ${invalidPercent}%`);
    } catch (error) {
      console.error("Failed to update proxy validation settings", error);
      setValidationMessage("Не удалось сохранить — попробуйте позже.");
    } finally {
      setValidationSaving(false);
    }
  };

  const handleUiThemeSelect = async (event: ChangeEvent<HTMLSelectElement>) => {
    const next = event.target.value === "light" ? "light" : "dark";
    setUiThemeMessage(null);
    try {
      await onUiThemeChange(next);
      setUiThemeMessage(next === "light" ? "Тема: светлая" : "Тема: тёмная");
    } catch (error) {
      console.error("Failed to update ui theme", error);
      setUiThemeMessage("Не удалось сохранить тему — попробуйте позже.");
    }
  };

  const SettingsView = (
    <>
      <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-neutral-400">Интерфейс</p>
            <h3 className="text-xl font-semibold">Визуальная тема</h3>
          </div>
          <div className="flex items-center gap-3">
            <select
              className="rounded-2xl border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-sm text-neutral-100"
              value={uiTheme}
              onChange={handleUiThemeSelect}
            >
              <option value="dark">Тёмная</option>
              <option value="light">Светлая</option>
            </select>
          </div>
        </div>
        <p className="mt-2 text-xs text-neutral-500">Переключает внешний вид портала продавца и мониторинга. Функционал не меняется.</p>
        {uiThemeMessage && <p className="mt-3 text-xs text-neutral-300">{uiThemeMessage}</p>}
      </section>

      <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-neutral-400">Быстрая очистка</p>
            <h3 className="text-xl font-semibold">Сбросить список скупщиков</h3>
          </div>
          <button
            type="button"
            onClick={handleClearBuyers}
            className="rounded-2xl border border-rose-500/60 px-4 py-2 text-sm font-semibold text-rose-200 disabled:opacity-60"
            disabled={resettingBuyers}
          >
            {resettingBuyers ? "Очищаем..." : "Удалить всех"}
          </button>
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Удаляет все записи из таблицы buyers и снимает активные назначения. После очистки монитор останется пустым, пока не добавите новые объявления через скрипты или API.
        </p>
        {resetMessage && <p className="mt-3 text-xs text-emerald-300">{resetMessage}</p>}
        {resetError && <p className="mt-3 text-xs text-rose-300">{resetError}</p>}
      </section>

      <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <p className="text-sm text-neutral-400">Состояние пользователей</p>
            <h3 className="text-xl font-semibold">Воронка и Telegram-ники</h3>
          </div>
        </div>
        <div className="mt-4 overflow-auto">
          <table className="w-full text-sm text-neutral-200">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-neutral-500">
                <th className="text-left py-2 pr-4">Email</th>
                <th className="text-left py-2 pr-4">Telegram</th>
                <th className="text-left py-2 pr-4">Шаг</th>
                <th className="text-left py-2 pr-4">Мин. слот</th>
                <th className="text-left py-2 pr-4">GEO</th>
                <th className="text-left py-2 pr-4">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800/70">
              {enrichedUsers.map((user) => (
                <tr key={user.userId}>
                  <td className="py-3 pr-4 font-medium">{user.email}</td>
                  <td className="py-3 pr-4 text-neutral-400">{user.telegram}</td>
                  <td className="py-3 pr-4">
                    <span className="font-semibold text-emerald-300">{user.status}</span>
                    <div className="mt-1 flex gap-2 text-xs">
                      <button
                        className="rounded-xl border border-neutral-800 px-2 py-1"
                        onClick={() => handleStepAdjust(user.userId, user.steps + 1)}
                      >
                        + шаг
                      </button>
                      <button
                        className="rounded-xl border border-neutral-800 px-2 py-1"
                        onClick={() => handleStepAdjust(user.userId, user.steps - 1)}
                      >
                        - шаг
                      </button>
                    </div>
                  </td>
                  <td className="py-3 pr-4">
                    <input
                      type="number"
                      className="w-24 rounded-xl border border-neutral-800 bg-neutral-950/50 px-2 py-1 text-sm"
                      value={user.lastMinLot ?? ""}
                      placeholder="—"
                      onChange={handleUserMinLot(user.userId)}
                    />
                  </td>
                  <td className="py-3 pr-4">
                    <select
                      className="rounded-xl border border-neutral-800 bg-neutral-950/50 px-2 py-1 text-sm"
                      value={user.lastCountry ?? ""}
                      onChange={handleUserCountry(user.userId)}
                    >
                      <option value="">—</option>
                      {COUNTRY_OPTIONS.map((country) => (
                        <option key={country} value={country}>
                          {country}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-3 pr-4">
                    <div className="flex flex-wrap gap-2 text-xs">
                      <button
                        className="rounded-xl border border-neutral-700 px-3 py-1"
                        onClick={() => onManualUpdate?.(user.userId, { lastMinLot: null, lastCountry: null, steps: 0 })}
                      >
                        Сбросить
                      </button>
                      <button
                        className="rounded-xl border border-emerald-500/40 px-3 py-1 text-emerald-200"
                        onClick={() => onManualUpdate?.(user.userId, { lastCountry: user.lastCountry ?? "Казахстан" })}
                      >
                        Активировать GEO
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-neutral-400">Доступ продавцов</p>
            <h3 className="text-xl font-semibold">Регистрация и инвайты</h3>
          </div>
          <div className="flex flex-wrap gap-2">
            {( ["open", "invite", "disabled"] as RegistrationMode[]).map((modeKey) => (
              <button
                key={modeKey}
                type="button"
                onClick={() => handleModeChange(modeKey)}
                className={`rounded-2xl border px-4 py-2 text-sm font-semibold transition ${
                  registrationMode === modeKey ? "border-indigo-400 text-white" : "border-neutral-800 text-neutral-400"
                }`}
                disabled={modeSaving && registrationMode === modeKey}
              >
                {MODE_LABELS[modeKey]}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-3 text-xs text-neutral-500">{MODE_DESCRIPTIONS[registrationMode]}</p>

        <form className="mt-6 grid gap-4 md:grid-cols-5" onSubmit={handleCreateInvite}>
          <label className="md:col-span-2 space-y-2 text-sm text-neutral-400">
            <span>Описание инвайта</span>
            <input
              type="text"
              className="w-full rounded-2xl border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-sm text-neutral-100"
              placeholder="Партнёрский инвайт"
              value={inviteForm.label}
              onChange={handleInviteField("label")}
            />
          </label>
          <label className="space-y-2 text-sm text-neutral-400">
            <span>Кол-во активаций</span>
            <input
              type="number"
              min={1}
              className="w-full rounded-2xl border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-sm text-neutral-100"
              value={inviteForm.maxUses}
              onChange={handleInviteField("maxUses")}
            />
          </label>
          <label className="space-y-2 text-sm text-neutral-400">
            <span>Срок (дней, 0 = бессрочно)</span>
            <input
              type="number"
              min={0}
              className="w-full rounded-2xl border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-sm text-neutral-100"
              value={inviteForm.expiresInDays}
              onChange={handleInviteField("expiresInDays")}
            />
          </label>
          <button
            type="submit"
            className="md:col-span-1 rounded-2xl bg-indigo-500/90 px-4 py-3 text-sm font-semibold text-white shadow-indigo-500/30 shadow-lg"
            disabled={inviteCreating}
          >
            {inviteCreating ? "Создаём..." : "Выпустить инвайт"}
          </button>
        </form>

        <div className="mt-6 space-y-3">
          {invitesLoading ? (
            <p className="text-sm text-neutral-400">Загружаем список инвайтов...</p>
          ) : invites.length === 0 ? (
            <p className="text-sm text-neutral-500">Инвайтов пока нет — выпустите хотя бы один.</p>
          ) : (
            invites.map((invite) => (
              <div
                key={invite.id}
                className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-4 flex flex-wrap items-center gap-4"
              >
                <div className="flex-1 min-w-[200px]">
                  <p className="text-sm font-semibold text-neutral-100">{invite.notes ?? "Без описания"}</p>
                  <p className="font-mono text-xs text-neutral-500">{invite.code}</p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-neutral-500">Использовано</p>
                  <p className="text-sm font-semibold text-neutral-100">
                    {invite.used_count}/{invite.max_uses}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-neutral-500">Действует до</p>
                  <p className="text-sm font-semibold text-neutral-100">{formatExpiration(invite.expires_at)}</p>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                    invite.enabled ? "bg-emerald-500/10 text-emerald-300" : "bg-rose-500/10 text-rose-300"
                  }`}
                >
                  {invite.enabled ? "активен" : "выключен"}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyInvite(invite.code)}
                    className="rounded-2xl border border-neutral-800 px-3 py-2 text-xs text-neutral-300"
                  >
                    Скопировать
                  </button>
                  <button
                    type="button"
                    onClick={() => handleInviteToggle(invite)}
                    className="rounded-2xl border border-neutral-800 px-3 py-2 text-xs text-neutral-300"
                  >
                    {invite.enabled ? "Выключить" : "Включить"}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {inviteMessage && <p className="mt-4 text-xs text-emerald-300">{inviteMessage}</p>}
        {inviteError && <p className="mt-2 text-xs text-rose-300">{inviteError}</p>}
      </section>

      <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-neutral-400">География скупа</p>
            <h3 className="text-xl font-semibold">Активные GEO</h3>
          </div>
        </div>
        <p className="mt-3 text-xs text-neutral-500">
          Включайте страны, по которым готовы принимать прокси. Выключенные GEO остаются в мониторинге как витрина.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {COUNTRY_OPTIONS.map((country) => {
            const enabled = activeGeos.includes(country);
            return (
              <button
                key={country}
                type="button"
                onClick={() => onGeoToggle(country, !enabled)}
                className={`rounded-2xl border px-4 py-2 text-sm font-semibold transition ${
                  enabled ? "border-emerald-400/80 text-white" : "border-neutral-800 text-neutral-500"
                }`}
              >
                {country}
                <span className="ml-2 text-[11px] uppercase tracking-wide">{enabled ? "on" : "off"}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-4 text-xs text-neutral-500">По умолчанию активны Казахстан и Турция. Остальные GEO можно подключить по готовности логистики.</p>
      </section>

      <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-neutral-400">Контроль сделки</p>
            <h3 className="text-xl font-semibold">Политика контактов</h3>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-4 text-sm text-neutral-300">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              checked={contactPolicy.mode === "standard"}
              onChange={() => handleContactMode("standard")}
              className="text-emerald-400"
            />
            Без обязательного контакта
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              checked={contactPolicy.mode === "contact_first"}
              onChange={() => handleContactMode("contact_first")}
              className="text-emerald-400"
            />
            Сначала подтвердить контакт
          </label>
        </div>
        <label className="mt-4 block space-y-1 text-sm text-neutral-400">
          <span>Telegram / форма связи</span>
          <input
            type="text"
            value={contactPolicy.contactLink ?? ""}
            onChange={handleContactLinkChange}
            placeholder="https://t.me/proxy_desk"
            className="w-full rounded-2xl border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-sm text-neutral-100"
          />
        </label>
        {contactMessage && <p className="mt-3 text-xs text-emerald-300">{contactMessage}</p>}
        <p className="mt-2 text-xs text-neutral-500">
          При включённом режиме «сначала контакт» продавец увидит модальное окно с этой ссылкой перед началом сделки.
        </p>
      </section>

      <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-neutral-400">Проверка прокси</p>
            <h3 className="text-xl font-semibold">Доля невалидных строк</h3>
          </div>
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Определяет, какая доля прокси помечается как «невалидная» в валидаторе демонстрации. По умолчанию все строки проходят проверку (0%).
        </p>
        <form className="mt-4 space-y-3" onSubmit={handleValidationSubmit}>
          <div className="grid gap-4 md:grid-cols-3 items-end">
            <label className="space-y-2 text-sm text-neutral-400">
              <span>Невалидные, %</span>
              <input
                type="number"
                min={0}
                max={100}
                value={validationDraft}
                onChange={(event) => setValidationDraft(event.target.value)}
                className="w-full rounded-2xl border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-sm text-neutral-100"
              />
            </label>
            <div className="md:col-span-2">
              <input
                type="range"
                min={0}
                max={100}
                value={Number(validationDraft) || 0}
                onChange={(event) => setValidationDraft(event.target.value)}
                className="w-full"
              />
              <p className="mt-1 text-xs text-neutral-500">Текущее значение: {validationDraft || "0"}%</p>
            </div>
          </div>
          <button
            type="submit"
            className="rounded-2xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            disabled={validationSaving}
          >
            {validationSaving ? "Сохраняем..." : "Сохранить"}
          </button>
          {validationMessage && <p className="text-xs text-emerald-300">{validationMessage}</p>}
        </form>
      </section>
    </>
  );

  const PasswordsView = (
    <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-neutral-400">Восстановления паролей</p>
          <h3 className="text-xl font-semibold">Заявки на восстановление пароля</h3>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="rounded-2xl border border-neutral-800 px-3 py-1 text-sm text-neutral-300"
            onClick={() => loadResetRequests()}
          >
            Обновить
          </button>
          <button
            type="button"
            className="rounded-2xl border border-rose-500 px-3 py-1 text-sm text-rose-200"
            onClick={() => { if (confirm('Очистить все заявки?')) clearResetRequests(); }}
          >
            Очистить все
          </button>
        </div>
      </div>

      <div className="mt-4">
        {resetRequests.length === 0 ? (
          <div className="text-sm text-neutral-400">Нет заявок на восстановление пароля.</div>
        ) : (
          <div className="space-y-2">
            {resetRequests.map((req, idx) => (
              <div key={`${req.email}-${req.ts}`} className="flex items-center justify-between rounded-2xl border border-neutral-800 bg-neutral-900/50 p-3">
                <div>
                  <div className="font-medium">{req.email}</div>
                  <div className="text-xs text-neutral-500">{new Date(req.ts).toLocaleString('ru-RU')}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    className="rounded-2xl border border-neutral-800 px-3 py-1 text-sm text-neutral-300"
                    onClick={() => removeResetRequest(idx)}
                  >
                    Отметить обработано
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );

  const sortIndicator = (column: SortColumn) => {
    if (sortState.column !== column) return "↕";
    return sortState.direction === "asc" ? "↑" : "↓";
  };

  const renderStepContent = () => {
    if (listingsStep === 1) {
      return (
        <div className="mt-6 space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-2xl border border-neutral-800 px-4 py-2 text-sm font-semibold text-neutral-200"
              onClick={handleAddListing}
            >
              + Добавить объявление
            </button>
            <button
              type="button"
              className="rounded-2xl bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-60"
              onClick={handleSaveListings}
              disabled={!listingsDirty || listingsSaving || listingsDraft.length === 0}
            >
              {listingsSaving ? "Сохраняем..." : "Сохранить"}
            </button>
            <button
              type="button"
              className="rounded-2xl border border-neutral-800 px-4 py-2 text-sm font-semibold text-neutral-300 disabled:opacity-50"
              onClick={handleResetListings}
              disabled={!listingsDirty || listingsSaving}
            >
              Сбросить изменения
            </button>
          </div>
          {listingsMessage && (
            <p className="text-xs text-neutral-300">{listingsMessage}</p>
          )}
          {listingsLoading && (
            <div className="rounded-2xl border border-neutral-800 bg-neutral-900/40 px-4 py-3 text-sm text-neutral-300">
              Загружаем актуальные объявления из мониторинга...
            </div>
          )}
          {!priorityRankSupported && (
            <p className="text-xs text-amber-300">
              Порядок объявлений сохраняется только после применения миграции для столбца priority_rank. Мы пока сохраняем только отредактированные
              значения.
            </p>
          )}
          {listingsError && !listingsLoading && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              {listingsError}
            </div>
          )}
          {!listingsLoading && !listingsError && listingsDraft.length === 0 && (
            <div className="rounded-2xl border border-neutral-800 bg-neutral-900/40 px-4 py-3 text-sm text-neutral-300">
              Нет активных объявлений. Добавьте записи и сохраните.
            </div>
          )}
          {!listingsLoading && listingsDraft.length > 0 && (
            <div className="overflow-auto rounded-3xl border border-neutral-800 bg-neutral-950/60">
              <table className="w-full text-sm text-neutral-100">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-neutral-500">
                    <th className="px-4 py-3 text-left">Скупщик</th>
                    <th className="px-4 py-3 text-left">
                      <button type="button" className="inline-flex items-center gap-1" onClick={() => applySort("country")}>
                        GEO <span>{sortIndicator("country")}</span>
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" className="inline-flex items-center gap-1" onClick={() => applySort("minLot")}>
                        Мин. слот <span>{sortIndicator("minLot")}</span>
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" className="inline-flex items-center gap-1" onClick={() => applySort("totalWanted")}>
                        Количество <span>{sortIndicator("totalWanted")}</span>
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" className="inline-flex items-center gap-1" onClick={() => applySort("price")}>
                        Цена <span>{sortIndicator("price")}</span>
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      Репутация
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-900/70">
                  {listingsDraft.map((listing) => (
                    <tr key={listing.clientId}>
                      <td className="px-4 py-3">
                        <input
                          type="text"
                          className="w-full rounded-xl border border-neutral-800 bg-neutral-900/40 px-3 py-2"
                          value={listing.nick}
                          onChange={handleListingInput(listing.clientId, "nick")}
                        />
                        <p className="mt-1 text-[11px] text-neutral-500">ID: {listing.id.startsWith("temp") ? "—" : listing.id.slice(0, 8)}</p>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          className="w-full rounded-xl border border-neutral-800 bg-neutral-900/40 px-3 py-2"
                          value={listing.country}
                          onChange={handleListingCountry(listing.clientId)}
                        >
                          {COUNTRY_OPTIONS.map((country) => (
                            <option key={country} value={country}>
                              {country}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          className="w-full rounded-xl border border-neutral-800 bg-neutral-900/40 px-3 py-2 text-right font-mono"
                          value={listing.minLot}
                          onChange={handleListingInput(listing.clientId, "minLot")}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          className="w-full rounded-xl border border-neutral-800 bg-neutral-900/40 px-3 py-2 text-right font-mono"
                          value={listing.totalWanted}
                          onChange={handleListingInput(listing.clientId, "totalWanted")}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          step="0.01"
                          className="w-full rounded-xl border border-neutral-800 bg-neutral-900/40 px-3 py-2 text-right font-mono"
                          value={listing.price}
                          onChange={handleListingInput(listing.clientId, "price")}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          className="w-full rounded-xl border border-neutral-800 bg-neutral-900/40 px-3 py-2 text-right font-mono"
                          value={listing.reputation}
                          onChange={handleListingInput(listing.clientId, "reputation")}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      );
    }
    return (
      <div className="mt-6 rounded-2xl border border-neutral-800 bg-neutral-950/50 px-4 py-6 text-sm text-neutral-400">
        Логика для «Шаг {listingsStep}» будет добавлена после утверждения сценария. Пока доступен только первый шаг с реально
        загруженными объявлениями.
      </div>
    );
  };

  const ListingsView = (
    <section className="rounded-3xl border border-neutral-800 bg-neutral-950/60 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-neutral-400">Объявления по шагам</p>
          <h3 className="text-xl font-semibold">Фид с мониторинга</h3>
        </div>
      </div>
      <p className="mt-3 text-xs text-neutral-500">
        Используем те же данные, что видит продавец в мониторинге. Так можно проверять, какие объявления показываются на каждом шаге воронки.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5].map((step) => (
          <button
            key={step}
            type="button"
            onClick={() => setListingsStep(step as ListingsStep)}
            className={`rounded-2xl border px-4 py-2 text-sm font-semibold transition ${
              listingsStep === step ? "border-indigo-400 text-white" : "border-neutral-800 text-neutral-400"
            }`}
          >
            Шаг {step}
          </button>
        ))}
      </div>
      {renderStepContent()}
    </section>
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">admin desk</p>
          <h2 className="text-3xl font-semibold">Админ-панель</h2>
          <p className="text-sm text-neutral-400 mt-2">Всё управление монитором в одном окне.</p>
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <div className="rounded-2xl border border-neutral-800 bg-neutral-950/60 px-4 py-2 text-neutral-300">
            Активных GEO: <span className="font-semibold">{activeGeos.length}</span>
          </div>
          <div className="rounded-2xl border border-neutral-800 bg-neutral-950/60 px-4 py-2 text-neutral-300">
            Пользователей в воронке: <span className="font-semibold">{funnelUsers.length}</span>
          </div>
        </div>
      </header>

      <div className="flex flex-wrap gap-2 rounded-3xl border border-neutral-900 bg-neutral-950/60 p-2 text-sm font-semibold">
        {ADMIN_TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={`rounded-2xl px-4 py-2 transition ${
              activeTab === tab ? "bg-indigo-500 text-white" : "text-neutral-400"
            }`}
          >
            {ADMIN_TAB_LABELS[tab]}
          </button>
        ))}
      </div>

      {activeTab === "settings" ? SettingsView : activeTab === "listings" ? ListingsView : activeTab === "passwords" ? PasswordsView : <AdminGenerationParams />}
    </div>
  );
}
