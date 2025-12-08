export type CountryCode = "США" | "РФ" | "Турция" | "Европа Микс" | "СНГ" | "Казахстан";

export const COUNTRY_OPTIONS: CountryCode[] = ["США", "РФ", "Турция", "Европа Микс", "СНГ", "Казахстан"];

export type Buyer = {
  id: string;
  nick: string;
  totalWanted: number;
  minLot: number;
  price: number;
  country: CountryCode;
  reputation: number;
  priorityRank?: number;
  meta?: {
    role?: "top" | "stage-anchor" | "primary" | "secondary" | "entry";
    stage?: number;
    topProfileId?: string;
    baseMinLot?: number;
    baseTotal?: number;
    entryVariant?: "primary" | "secondary";
  };
};
