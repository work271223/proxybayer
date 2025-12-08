import { supabase } from "../lib/supabaseClient";
import { AssignmentScope } from "../types/admin";
import { Buyer, CountryCode } from "../types/buyer";

export type BuyerRecord = {
  id: string;
  nick: string;
  total_wanted: number;
  min_lot: number;
  price: number;
  country: string;
  reputation: number;
  priority_rank?: number | null;
  scope: AssignmentScope | null;
};

export async function fetchBuyers(): Promise<BuyerRecord[]> {
  const { data, error } = await supabase.from("buyers").select("*").order("min_lot", { ascending: true });
  if (error) {
    console.error("Failed to load buyers", error);
    throw error;
  }
  return data ?? [];
}

type BuyerInsertPayload = {
  nick: string;
  total_wanted: number;
  min_lot: number;
  price: number;
  country: CountryCode;
  reputation?: number;
  scope?: AssignmentScope;
  source?: string;
  priority_rank?: number;
};

export async function insertBuyers(payload: BuyerInsertPayload[]): Promise<Buyer[]> {
  if (!payload.length) return [];
  const { data, error } = await supabase
    .from("buyers")
    .insert(
      payload.map((row) => ({
        nick: row.nick,
        total_wanted: row.total_wanted,
        min_lot: row.min_lot,
        price: row.price,
        country: row.country,
        reputation: row.reputation ?? 95,
        scope: row.scope ?? null,
        source: row.source ?? "auto",
        priority_rank: row.priority_rank ?? null,
      })),
    )
    .select("*");

  if (error) {
    console.error("Failed to insert buyers", error);
    throw error;
  }

  return (data ?? []).map((record) => ({
    id: record.id,
    nick: record.nick,
    totalWanted: record.total_wanted,
    minLot: record.min_lot,
    price: record.price,
    country: record.country as CountryCode,
    reputation: record.reputation,
    priorityRank: record.priority_rank ?? undefined,
  }));
}

export type BuyerUpdatePayload = {
  id: string;
  nick?: string;
  total_wanted?: number;
  min_lot?: number;
  price?: number;
  country?: CountryCode;
  reputation?: number;
  priority_rank?: number;
};

export async function updateBuyers(payload: BuyerUpdatePayload[]): Promise<void> {
  if (!payload.length) return;
  const { error } = await supabase.from("buyers").upsert(payload, { onConflict: "id" });
  if (error) {
    console.error("Failed to update buyers", error);
    throw error;
  }
}

export async function checkPriorityRankSupport(): Promise<boolean> {
  const { error } = await supabase.from("buyers").select("priority_rank").limit(1);
  if (error) {
    if (error.details?.includes("priority_rank") || error.message?.includes("priority_rank")) {
      return false;
    }
    console.error("Failed to probe priority_rank support", error);
    return false;
  }
  return true;
}

export async function deleteBuyersBySource(source: string): Promise<void> {
  const { error } = await supabase.from("buyers").delete().eq("source", source);
  if (error) {
    console.error("Failed to delete buyers by source", error);
    throw error;
  }
}

export async function deleteAllBuyers(): Promise<void> {
  // PostgREST требует условие в delete-запросе, поэтому используем всегда-истинный фильтр
  const { error } = await supabase.from("buyers").delete().neq("id", "00000000-0000-0000-0000-000000000000");
  if (error) {
    console.error("Failed to delete all buyers", error);
    throw error;
  }
}
