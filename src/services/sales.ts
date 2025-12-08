import { supabase } from "../lib/supabaseClient";

export type SaleRecord = {
  id: string;
  user_id: string;
  buyer_id: string;
  qty: number;
  status: string;
  amount: number;
  payload: unknown;
  created_at: string;
};

export async function createSale(payload: {
  userId: string;
  buyerId: string;
  qty: number;
  amount: number;
  proxies?: string[];
}): Promise<SaleRecord> {
  const { data, error } = await supabase
    .from("sales")
    .insert({
      user_id: payload.userId,
      buyer_id: payload.buyerId,
      qty: payload.qty,
      amount: payload.amount,
      payload: payload.proxies ? { proxies: payload.proxies } : null,
    })
    .select()
    .single();

  if (error || !data) {
    console.error("Failed to create sale", error);
    throw error;
  }

  return data as SaleRecord;
}

export async function updateSaleStatus(saleId: string, status: string): Promise<void> {
  const { error } = await supabase.from("sales").update({ status }).eq("id", saleId);
  if (error) {
    console.error("Failed to update sale status", error);
    throw error;
  }
}