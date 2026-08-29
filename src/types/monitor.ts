import { Buyer } from "./buyer";

export type MonitorSale = {
  id: string;
  buyerId?: string;
  buyerNick: string;
  countryCode?: string;
  qty: number;
  price: number;
  total: number;
  ts: number;
};

export type MonitorSnapshotPayload = {
  buyers: Buyer[];
  sales: MonitorSale[];
  saleCounter: number;
  schemaVersion?: number;
};

export type MonitorSnapshotRecord = {
  stage: number;
  payload: MonitorSnapshotPayload;
  next_sale_at: string;
  updated_at: string;
};
