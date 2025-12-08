import { supabase } from "../lib/supabaseClient";

export type FunnelStateRecord = {
  id: string;
  user_id: string;
  last_min_lot: number | null;
  last_country: string | null;
  steps: number;
  updated_at: string;
};

export type FunnelAdminRow = {
  userId: string;
  email: string;
  lastMinLot: number | null;
  lastCountry: string | null;
  steps: number;
  updatedAt: string;
};

export async function fetchFunnelState(userId: string): Promise<FunnelStateRecord | null> {
  const { data, error } = await supabase
    .from("funnel_states")
    .select("*")
    .eq("user_id", userId)
    .single();

  if (error && error.code !== "PGRST116") {
    console.error("Failed to load funnel state", error);
    throw error;
  }

  return data ?? null;
}

export async function upsertFunnelState(payload: {
  userId: string;
  lastMinLot?: number | null;
  lastCountry?: string | null;
  steps?: number;
}): Promise<FunnelStateRecord> {
  const baseRecord = {
    last_min_lot: payload.lastMinLot ?? null,
    last_country: payload.lastCountry ?? null,
    steps: payload.steps ?? 0,
  };

  const { data: existing, error: fetchError } = await supabase
    .from("funnel_states")
    .select("id")
    .eq("user_id", payload.userId)
    .maybeSingle();

  if (fetchError && fetchError.code !== "PGRST116") {
    console.error("Failed to probe funnel state", fetchError);
    throw fetchError;
  }

  if (existing) {
    const { data, error } = await supabase
      .from("funnel_states")
      .update(baseRecord)
      .eq("user_id", payload.userId)
      .select()
      .single();

    if (error) {
      console.error("Failed to update funnel state", error);
      throw error;
    }

    return data as FunnelStateRecord;
  }

  const { data, error } = await supabase
    .from("funnel_states")
    .insert({
      user_id: payload.userId,
      ...baseRecord,
    })
    .select()
    .single();

  if (error) {
    console.error("Failed to insert funnel state", error);
    throw error;
  }

  return data as FunnelStateRecord;
}

export async function logFunnelEvent(payload: {
  userId: string;
  buyerId?: string;
  minLot?: number;
  country?: string;
  outcome: string;
}): Promise<void> {
  const { error } = await supabase.from("funnel_events").insert({
    user_id: payload.userId,
    buyer_id: payload.buyerId ?? null,
    min_lot: payload.minLot ?? null,
    country: payload.country ?? null,
    outcome: payload.outcome,
  });

  if (error) {
    console.error("Failed to log funnel event", error);
    throw error;
  }
}

type RawFunnelStateRow = {
  user_id: string;
  last_min_lot: number | null;
  last_country: string | null;
  steps: number;
  updated_at: string;
};

type UsersTableRow = {
  id: string;
  email: string;
};

export async function fetchAllFunnelStates(): Promise<FunnelAdminRow[]> {
  const [{ data: states, error: statesError }, { data: users, error: usersError }] = await Promise.all([
    supabase
      .from("funnel_states")
      .select("user_id,last_min_lot,last_country,steps,updated_at")
      .order("updated_at", { ascending: false }),
    supabase
      .from("users")
      .select("id,email")
      .order("email", { ascending: true }),
  ]);

  if (statesError) {
    console.error("Failed to fetch funnel states", statesError);
    throw statesError;
  }

  if (usersError) {
    console.error("Failed to fetch users", usersError);
    throw usersError;
  }

  const stateMap = new Map<string, RawFunnelStateRow>();
  (states as RawFunnelStateRow[] | null)?.forEach((row) => {
    stateMap.set(row.user_id, row);
  });

  return (users as UsersTableRow[] | null)?.map((user) => {
    const state = stateMap.get(user.id);
    return {
      userId: user.id,
      email: user.email,
      lastMinLot: state?.last_min_lot ?? null,
      lastCountry: state?.last_country ?? null,
      steps: state?.steps ?? 0,
      updatedAt: state?.updated_at ?? new Date(0).toISOString(),
    };
  }) ?? [];
}
