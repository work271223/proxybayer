import { supabase } from "../lib/supabaseClient";
import { AppliedFunnelConfig, AssignmentScope, CustomBuyerAssignment, FunnelConfig } from "../types/admin";
import { Buyer, CountryCode } from "../types/buyer";

type FunnelConfigRow = {
  id: string;
  name: string;
  description: string | null;
  steps: unknown;
  created_at: string;
};

type AssignmentRow = {
  id: string;
  config_id: string;
  scope: unknown;
  label: string | null;
  locked: boolean | null;
  created_at: string;
};

type ManualAssignmentRow = {
  id: string;
  buyers: unknown;
  scope: unknown;
  label: string | null;
  created_at: string;
};

const parseSteps = (payload: unknown): FunnelConfig["steps"] => {
  if (!Array.isArray(payload)) {
    return [];
  }
  return payload.map((raw, index) => {
    const step = raw as Partial<FunnelConfig["steps"][number]> & {
      geo?: CountryCode;
      minLot?: number;
      totalWanted?: number;
      price?: number;
    };
    return {
      id: step?.id ?? `step-${index + 1}`,
      title: step?.title ?? `Шаг ${index + 1}`,
      geo: (step?.geo as CountryCode) ?? "Казахстан",
      minLot: Number(step?.minLot ?? 0),
      totalWanted: Number(step?.totalWanted ?? 0),
      price: Number(step?.price ?? 0),
    };
  });
};

const normalizeScope = (scope: unknown): AssignmentScope => {
  if (!scope || typeof scope !== "object") {
    return { type: "all" };
  }
  const raw = scope as Record<string, unknown>;
  const type = typeof raw.type === "string" ? raw.type : "all";
  if (type === "user") {
    return {
      type: "user",
      userId: typeof raw.userId === "string" ? raw.userId : undefined,
      email: typeof raw.email === "string" ? raw.email : undefined,
      label: typeof raw.label === "string" ? raw.label : undefined,
    };
  }
  if (type === "step") {
    return { type: "step", step: Number(raw.step ?? 0) || 0 };
  }
  if (type === "newbies") {
    return { type: "newbies" };
  }
  if (type === "guests") {
    return { type: "guests" };
  }
  return { type: "all" };
};

const normalizeConfigRow = (row: FunnelConfigRow): FunnelConfig => ({
  id: row.id,
  name: row.name,
  description: row.description ?? undefined,
  steps: parseSteps(row.steps),
});

const normalizeAssignmentRow = (row: AssignmentRow): AppliedFunnelConfig => ({
  id: row.id,
  configId: row.config_id,
  scope: normalizeScope(row.scope),
  label: row.label ?? undefined,
  locked: Boolean(row.locked),
});

const parseBuyer = (payload: any, index: number): Buyer => ({
  id: typeof payload?.id === "string" ? payload.id : crypto.randomUUID(),
  nick: typeof payload?.nick === "string" ? payload.nick : `@manual_${index + 1}`,
  country: (payload?.country as CountryCode) ?? "Казахстан",
  minLot: Number(payload?.minLot ?? 0),
  totalWanted: Number(payload?.totalWanted ?? 0),
  price: Number(payload?.price ?? 0),
  reputation: Number(payload?.reputation ?? 95) || 95,
});

const normalizeManualRow = (row: ManualAssignmentRow): CustomBuyerAssignment => ({
  id: row.id,
  buyers: Array.isArray(row.buyers) ? row.buyers.map((buyer, idx) => parseBuyer(buyer, idx)) : [],
  scope: normalizeScope(row.scope),
  label: row.label ?? undefined,
});

export async function listFunnelConfigs(): Promise<FunnelConfig[]> {
  const { data, error } = await supabase
    .from("funnel_configs")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to load funnel configs", error);
    throw error;
  }

  return (data ?? []).map(normalizeConfigRow);
}

export async function saveFunnelConfigRecord(config: FunnelConfig): Promise<FunnelConfig> {
  if (config.id) {
    const { data, error } = await supabase
      .from("funnel_configs")
      .upsert(
        {
          id: config.id,
          name: config.name,
          description: config.description ?? null,
          steps: config.steps,
        },
        { onConflict: "id" }
      )
      .select()
      .single();

    if (error) {
      console.error("Failed to update funnel config", error);
      throw error;
    }

    return normalizeConfigRow(data as FunnelConfigRow);
  }

  const { data, error } = await supabase
    .from("funnel_configs")
    .insert({
      name: config.name,
      description: config.description ?? null,
      steps: config.steps,
    })
    .select()
    .single();

  if (error) {
    console.error("Failed to create funnel config", error);
    throw error;
  }

  return normalizeConfigRow(data as FunnelConfigRow);
}

export async function listConfigAssignments(): Promise<AppliedFunnelConfig[]> {
  const { data, error } = await supabase
    .from("funnel_config_assignments")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to load config assignments", error);
    throw error;
  }

  return (data ?? []).map(normalizeAssignmentRow);
}

export async function createConfigAssignment(payload: {
  configId: string;
  scope: AssignmentScope;
  label?: string;
}): Promise<AppliedFunnelConfig> {
  const { data, error } = await supabase
    .from("funnel_config_assignments")
    .insert({
      config_id: payload.configId,
      scope: payload.scope,
      label: payload.label ?? null,
    })
    .select()
    .single();

  if (error) {
    console.error("Failed to create config assignment", error);
    throw error;
  }

  return normalizeAssignmentRow(data as AssignmentRow);
}

export async function deleteConfigAssignment(assignmentId: string): Promise<void> {
  const { error } = await supabase.from("funnel_config_assignments").delete().eq("id", assignmentId);
  if (error) {
    console.error("Failed to delete config assignment", error);
    throw error;
  }
}

export async function listManualAssignments(): Promise<CustomBuyerAssignment[]> {
  const { data, error } = await supabase
    .from("manual_assignments")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to load manual assignments", error);
    throw error;
  }

  return (data ?? []).map(normalizeManualRow);
}

export async function createManualAssignment(payload: {
  buyers: Buyer[];
  scope: AssignmentScope;
  label?: string;
}): Promise<CustomBuyerAssignment> {
  const { data, error } = await supabase
    .from("manual_assignments")
    .insert({
      buyers: payload.buyers,
      scope: payload.scope,
      label: payload.label ?? null,
    })
    .select()
    .single();

  if (error) {
    console.error("Failed to create manual assignment", error);
    throw error;
  }

  return normalizeManualRow(data as ManualAssignmentRow);
}

export async function deleteManualAssignment(assignmentId: string): Promise<void> {
  const { error } = await supabase.from("manual_assignments").delete().eq("id", assignmentId);
  if (error) {
    console.error("Failed to delete manual assignment", error);
    throw error;
  }
}
