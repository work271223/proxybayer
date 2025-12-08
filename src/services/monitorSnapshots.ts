import { supabase } from "../lib/supabaseClient";
import { MonitorSnapshotPayload, MonitorSnapshotRecord } from "../types/monitor";

const SNAPSHOT_TABLE = "monitor_snapshots";
const LOCAL_STORAGE_KEY = "proxyMonitorSnapshots";

type LocalSnapshotStore = Record<string, MonitorSnapshotRecord>;

const memorySnapshotStore: LocalSnapshotStore = {};
let remoteSnapshotsAvailable = true;

const readLocalStore = (): LocalSnapshotStore => {
  const hasWindow = typeof window !== "undefined";
  if (!hasWindow || !window.localStorage) {
    return memorySnapshotStore;
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as LocalSnapshotStore;
    return parsed ?? {};
  } catch (error) {
    console.warn("Не удалось прочитать локальный кэш снимков", error);
    return {};
  }
};

const writeLocalStore = (store: LocalSnapshotStore) => {
  const hasWindow = typeof window !== "undefined";
  if (!hasWindow || !window.localStorage) {
    Object.assign(memorySnapshotStore, store);
    return;
  }
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(store));
  } catch (error) {
    console.warn("Не удалось сохранить локальный кэш снимков", error);
  }
};

const persistLocalSnapshot = (stage: number, payload: MonitorSnapshotPayload, nextSaleAtMs: number) => {
  const store = readLocalStore();
  const key = String(stage);
  const record: MonitorSnapshotRecord = {
    stage,
    payload,
    next_sale_at: new Date(nextSaleAtMs).toISOString(),
    updated_at: new Date().toISOString(),
  };
  store[key] = record;
  writeLocalStore(store);
};

const fetchLocalSnapshot = (stage: number): MonitorSnapshotRecord | null => {
  const store = readLocalStore();
  const key = String(stage);
  return store[key] ?? null;
};

const isMissingTableError = (error: unknown) => {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code = (error as { code?: string }).code;
  const message = (error as { message?: string }).message ?? "";
  return code === "PGRST205" || message.includes("schema cache");
};

export async function fetchMonitorSnapshot(stage: number): Promise<MonitorSnapshotRecord | null> {
  if (remoteSnapshotsAvailable) {
    try {
      const { data, error } = await supabase.from(SNAPSHOT_TABLE).select("*").eq("stage", stage).maybeSingle();
      if (error) {
        throw error;
      }
      if (data) {
        return data as MonitorSnapshotRecord;
      }
    } catch (error) {
      if (isMissingTableError(error)) {
        remoteSnapshotsAvailable = false;
        console.warn("Таблица monitor_snapshots не найдена, переключаемся на локальный кэш.");
      } else {
        console.error("Failed to fetch monitor snapshot", error);
        throw error;
      }
    }
  }
  return fetchLocalSnapshot(stage);
}

export async function persistMonitorSnapshot(
  stage: number,
  payload: MonitorSnapshotPayload,
  nextSaleAtMs: number,
): Promise<void> {
  if (remoteSnapshotsAvailable) {
    try {
      const nextSaleAtIso = new Date(nextSaleAtMs).toISOString();
      const { error } = await supabase
        .from(SNAPSHOT_TABLE)
        .upsert({ stage, payload, next_sale_at: nextSaleAtIso }, { onConflict: "stage" });

      if (error) {
        throw error;
      }
    } catch (error) {
      if (isMissingTableError(error)) {
        remoteSnapshotsAvailable = false;
        console.warn("Таблица monitor_snapshots не найдена, сохраняем состояние только локально.");
      } else {
        console.error("Failed to persist monitor snapshot", error);
        throw error;
      }
    }
  }

  persistLocalSnapshot(stage, payload, nextSaleAtMs);
}
