import type { Buyer, CountryCode } from "./buyer";

export type AssignmentScope =
  | { type: "all" }
  | { type: "guests" }
  | { type: "newbies" }
  | { type: "user"; userId?: string; email?: string; label?: string }
  | { type: "step"; step: number };

export type ContactPolicy = {
  mode: "standard" | "contact_first";
  contactLink?: string;
};

export type ProxyValidationSettings = {
  invalidPercent: number;
};

export type FunnelConfigStep = {
  id: string;
  title: string;
  geo: CountryCode;
  minLot: number;
  price: number;
  totalWanted: number;
};

export type FunnelConfig = {
  id: string;
  name: string;
  description?: string;
  steps: FunnelConfigStep[];
};

export type AppliedFunnelConfig = {
  id: string;
  configId: string;
  scope: AssignmentScope;
  label?: string;
  locked?: boolean;
};

export type CustomBuyerAssignment = {
  id: string;
  buyers: Buyer[];
  scope: AssignmentScope;
  label?: string;
};

export type ManualBuyerPayload = {
  nick: string;
  geo: CountryCode;
  minLot: number;
  totalWanted: number;
  price: number;
  scope: AssignmentScope;
};

export type GeneratorBatchPayload = {
  configId: string;
  steps: Buyer[];
  scope: AssignmentScope;
  label?: string;
};
