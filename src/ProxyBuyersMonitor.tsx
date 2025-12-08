import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { createSale, updateSaleStatus } from "./services/sales";
import { logFunnelEvent } from "./services/funnel";
import { fetchMonitorSnapshot, persistMonitorSnapshot } from "./services/monitorSnapshots";
import { Buyer, CountryCode } from "./types/buyer";
import { AssignmentScope, ContactPolicy, CustomBuyerAssignment } from "./types/admin";
import { MonitorSale, MonitorSnapshotPayload } from "./types/monitor";

// ---------- Utilities ----------
const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;
const randFloat = (min: number, max: number, digits = 2) => +(Math.random() * (max - min) + min).toFixed(digits);
const rub = (n: number) => n.toLocaleString("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });
const sep = (n: number) => n.toLocaleString("ru-RU");
const pickFrom = <T,>(items: T[]): T => items[rand(0, items.length - 1)];

const rolePriority = (buyer: Buyer) => {
  switch (buyer.meta?.role) {
    case "top":
      return 0;
    case "stage-anchor":
      return 1;
    default:
      return 2;
  }
};

// ---------- Types ----------

const MIN_PRICE = 215;
const MAX_PRICE = 320;
const SNAPSHOT_VERSION = 3;

const clampPrice = (price: number) => Math.min(MAX_PRICE, Math.max(MIN_PRICE, +price.toFixed(2)));

type ProxyLine = {
  id: string;
  value: string;
  status: "idle" | "checking" | "valid" | "invalid";
};

const PROXY_STATUS_STYLES: Record<ProxyLine["status"], string> = {
  idle: "border-neutral-800 bg-neutral-950/40",
  checking: "border-amber-400/50 bg-amber-500/10 animate-pulse",
  valid: "border-emerald-500/50 bg-emerald-500/10",
  invalid: "border-rose-500/40 bg-rose-500/5",
};

const formatLinePayout = (status: ProxyLine["status"], price: number) => {
  if (status === "valid" && price > 0) {
    return `+${rub(Math.round(price))}`;
  }
  if (status === "invalid") {
    return "0 ₽";
  }
  return "…";
};

type FunnelStage = {
  lastMinLot: number | null;
  lastCountry: CountryCode | null;
  steps: number;
};

type ProxyBuyersMonitorProps = {
  userEmail?: string | null;
  userId?: string | null;
  funnelStage?: FunnelStage;
  onFunnelAdvance?: (payload: { email?: string; minLot: number; country: CountryCode }) => void;
  activeGeos: CountryCode[];
  customAssignments?: CustomBuyerAssignment[];
  contactPolicy?: ContactPolicy;
  invalidPercent?: number;
};

export const COUNTRY_OPTIONS: CountryCode[] = ["США", "РФ", "Турция", "Европа Микс", "СНГ", "Казахстан"];

const PRIMARY_GEOS: CountryCode[] = ["Казахстан", "Турция"];
const SECONDARY_GEOS: CountryCode[] = COUNTRY_OPTIONS.filter((geo) => !PRIMARY_GEOS.includes(geo));
const SALES_HISTORY_LIMIT = 50;
const MAX_STAGE = 3;

const computeSaleDelay = (saleCounter: number) => (saleCounter < 5 ? rand(5000, 12000) : rand(45000, 420000));

const GEO_TAGS: Record<CountryCode, string> = {
  Казахстан: "kz",
  Турция: "tr",
  США: "us",
  РФ: "ru",
  "Европа Микс": "eu",
  СНГ: "cis",
};

const NICK_ROOTS_EN = [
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

const NICK_ROOTS_RU = [
  "скупщик",
  "закуп",
  "прокси",
  "лот",
  "vpn",
  "квота",
  "рынок",
  "слот",
  "geo",
  "куплю",
];

const NICK_SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const NICK_SUFFIX_RU = "абвгджзклмнпрстуфхцчшщ0123456789";

type Range = [number, number];

const pickRange = (range: Range) => rand(range[0], range[1]);

type StageRule = {
  stage: number;
  minLotFloor: number;
  anchorCount: Range;
  anchorMinLot: Range;
  anchorTotal: Range;
  generalPrimaryMinLot: Range;
  generalPrimaryMultiplier: Range;
  secondaryCount: Range;
  secondaryMinLot: Range;
  secondaryMultiplier: Range;
};

type BuyerRole = NonNullable<Buyer["meta"]>["role"];

const STAGE_RULES: Record<number, StageRule> = {
  0: {
    stage: 0,
    minLotFloor: 20,
    anchorCount: [1, 2],
    anchorMinLot: [20, 22],
    anchorTotal: [200, 300],
    generalPrimaryMinLot: [50, 90],
    generalPrimaryMultiplier: [5, 12],
    secondaryCount: [5, 10],
    secondaryMinLot: [20, 60],
    secondaryMultiplier: [4, 10],
  },
  1: {
    stage: 1,
    minLotFloor: 30,
    anchorCount: [1, 3],
    anchorMinLot: [30, 35],
    anchorTotal: [300, 600],
    generalPrimaryMinLot: [35, 95],
    generalPrimaryMultiplier: [6, 12],
    secondaryCount: [5, 10],
    secondaryMinLot: [30, 70],
    secondaryMultiplier: [5, 10],
  },
  2: {
    stage: 2,
    minLotFloor: 45,
    anchorCount: [1, 3],
    anchorMinLot: [45, 70],
    anchorTotal: [300, 700],
    generalPrimaryMinLot: [50, 110],
    generalPrimaryMultiplier: [6, 12],
    secondaryCount: [5, 10],
    secondaryMinLot: [40, 80],
    secondaryMultiplier: [5, 11],
  },
  3: {
    stage: 3,
    minLotFloor: 80,
    anchorCount: [1, 3],
    anchorMinLot: [80, 120],
    anchorTotal: [500, 900],
    generalPrimaryMinLot: [90, 150],
    generalPrimaryMultiplier: [6, 12],
    secondaryCount: [5, 10],
    secondaryMinLot: [50, 90],
    secondaryMultiplier: [6, 12],
  },
};

const GENERAL_PRIMARY_TARGET = 4;

const TOP_BUYER_PROFILES: Array<{
  topProfileId: string;
  country: CountryCode;
  minLot: number;
  totalWanted: number;
}> = [
  { topProfileId: "top-kz", country: "Казахстан", minLot: 100, totalWanted: 10000 },
  { topProfileId: "top-tr", country: "Турция", minLot: 100, totalWanted: 7000 },
];

const ENTRY_STAGE = 0;
const ENTRY_SLOT_CONFIG = {
  count: 3,
  minLot: [20, 22] as Range,
  total: [220, 420] as Range,
};
const ENTRY_SECONDARY_EXTRA = 3;
const ENTRY_SECONDARY_MINLOT: Range = [24, 36];
const ENTRY_SECONDARY_TOTAL: Range = [260, 540];
const ENTRY_SECONDARY_GEOS: CountryCode[] = SECONDARY_GEOS;

const MIN_SECONDARY_VARIETY = 4;

const shuffle = <T,>(items: T[]): T[] => {
  const clone = [...items];
  for (let i = clone.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [clone[i], clone[j]] = [clone[j], clone[i]];
  }
  return clone;
};

const MAX_QTY_PER_SALE = 500;

const randomNick = (geo: CountryCode) => {
  const useRussian = Math.random() < 0.35;
  const root = useRussian ? pickFrom(NICK_ROOTS_RU) : pickFrom(NICK_ROOTS_EN);
  const alphabet = useRussian ? NICK_SUFFIX_RU : NICK_SUFFIX_ALPHABET;
  let suffix = "";
  for (let i = 0; i < 4; i += 1) {
    suffix += alphabet[rand(0, alphabet.length - 1)];
  }
  if (useRussian) {
    return `${root}_${suffix}`;
  }
  const tag = GEO_TAGS[geo] ?? "mix";
  return `@${root}_${tag}${suffix}`;
};

const randomPriceForGeo = (geo: CountryCode, stageIndex: number) => {
  const primaryRange: Range = [250 + stageIndex * 5, MAX_PRICE];
  const secondaryRange: Range = [MIN_PRICE, 275 + stageIndex * 5];
  const [min, max] = PRIMARY_GEOS.includes(geo)
    ? [Math.min(primaryRange[0], MAX_PRICE - 5), MAX_PRICE]
    : [Math.max(MIN_PRICE, secondaryRange[0]), Math.min(MAX_PRICE, secondaryRange[1])];
  return clampPrice(randFloat(min, max));
};

const createBuyerEntity = ({
  id,
  country,
  minLot,
  totalWanted,
  stageIndex,
  role,
  topProfileId,
  entryVariant,
}: {
  id?: string;
  country: CountryCode;
  minLot: number;
  totalWanted: number;
  stageIndex: number;
  role: BuyerRole;
  topProfileId?: string;
  entryVariant?: "primary" | "secondary";
}): Buyer => {
  const normalizedMinLot = Math.max(1, Math.round(minLot));
  const normalizedTotal = normalizeTotalWanted(Math.max(normalizedMinLot, Math.round(totalWanted)), normalizedMinLot);
  return {
    id: id ?? crypto.randomUUID(),
    nick: randomNick(country),
    totalWanted: normalizedTotal,
    minLot: normalizedMinLot,
    price: randomPriceForGeo(country, stageIndex),
    country,
    reputation: rand(92, 100),
    meta: {
      role,
      stage: stageIndex,
      topProfileId,
      baseMinLot: normalizedMinLot,
      baseTotal: normalizedTotal,
      entryVariant,
    },
  } satisfies Buyer;
};

const generateTopBuyerSet = (stageIndex: number): Buyer[] =>
  TOP_BUYER_PROFILES.map((profile) =>
    createBuyerEntity({
      id: `${profile.topProfileId}-anchor`,
      country: profile.country,
      minLot: profile.minLot,
      totalWanted: profile.totalWanted,
      stageIndex,
      role: "top",
      topProfileId: profile.topProfileId,
    }),
  );

const generateEntryLevelOffers = (stageIndex: number): Buyer[] => {
  if (stageIndex !== ENTRY_STAGE) {
    return [];
  }
  return Array.from({ length: ENTRY_SLOT_CONFIG.count }).map((_, index) => {
    const geo = index % 2 === 0 ? "Казахстан" : "Турция";
    const minLot = pickRange(ENTRY_SLOT_CONFIG.minLot);
    const totalWanted = pickRange(ENTRY_SLOT_CONFIG.total);
    return createBuyerEntity({ country: geo, minLot, totalWanted, stageIndex, role: "entry", entryVariant: "primary" });
  });
};

const generateEntrySecondaryOffers = (stageIndex: number): Buyer[] => {
  if (stageIndex !== ENTRY_STAGE || !ENTRY_SECONDARY_GEOS.length) {
    return [];
  }
  const pool = shuffle(ENTRY_SECONDARY_GEOS);
  return Array.from({ length: ENTRY_SECONDARY_EXTRA }).map((_, idx) => {
    const geo = pool[idx % pool.length];
    const minLot = pickRange(ENTRY_SECONDARY_MINLOT);
    const totalWanted = pickRange(ENTRY_SECONDARY_TOTAL);
    return createBuyerEntity({ country: geo, minLot, totalWanted, stageIndex, role: "entry", entryVariant: "secondary" });
  });
};

const createSecondaryBuyer = (geo: CountryCode, rule: StageRule, stageIndex: number) => {
  const minLot = Math.max(10, pickRange(rule.secondaryMinLot));
  const multiplier = pickRange(rule.secondaryMultiplier);
  const totalWanted = minLot * multiplier;
  return createBuyerEntity({ country: geo, minLot, totalWanted, stageIndex, role: "secondary" });
};

const generateStageAnchors = (rule: StageRule, stageIndex: number): Buyer[] => {
  const count = pickRange(rule.anchorCount);
  return Array.from({ length: count }).map(() => {
    const geo = pickFrom(PRIMARY_GEOS);
    const minLot = pickRange(rule.anchorMinLot);
    const totalWanted = pickRange(rule.anchorTotal);
    return createBuyerEntity({ country: geo, minLot, totalWanted, stageIndex, role: "stage-anchor" });
  });
};

const generatePrimaryPool = (rule: StageRule, stageIndex: number): Buyer[] => {
  return Array.from({ length: GENERAL_PRIMARY_TARGET }).map(() => {
    const geo = pickFrom(PRIMARY_GEOS);
    const minLot = Math.max(rule.minLotFloor, pickRange(rule.generalPrimaryMinLot));
    const multiplier = pickRange(rule.generalPrimaryMultiplier);
    const totalWanted = minLot * multiplier;
    return createBuyerEntity({ country: geo, minLot, totalWanted, stageIndex, role: "primary" });
  });
};

const generateSecondaryPool = (rule: StageRule, stageIndex: number): Buyer[] => {
  const count = Math.max(pickRange(rule.secondaryCount), MIN_SECONDARY_VARIETY);
  const entries: Buyer[] = [];
  const uniqueGeos = shuffle(SECONDARY_GEOS).slice(0, Math.min(MIN_SECONDARY_VARIETY, SECONDARY_GEOS.length));
  uniqueGeos.forEach((geo) => entries.push(createSecondaryBuyer(geo, rule, stageIndex)));
  while (entries.length < count) {
    entries.push(createSecondaryBuyer(pickFrom(SECONDARY_GEOS), rule, stageIndex));
  }
  return entries;
};

const generateStageBuyers = (stageIndex: number): Buyer[] => {
  const rule = STAGE_RULES[stageIndex] ?? STAGE_RULES[0];
  const topBuyers = generateTopBuyerSet(stageIndex);
  const stageAnchors = generateStageAnchors(rule, stageIndex);
  const primaryPool = generatePrimaryPool(rule, stageIndex);
  const secondaryPool = generateSecondaryPool(rule, stageIndex);
  const entrySlots = generateEntryLevelOffers(stageIndex);
  const entrySecondary = generateEntrySecondaryOffers(stageIndex);
  return shuffle([...topBuyers, ...stageAnchors, ...primaryPool, ...secondaryPool, ...entrySlots, ...entrySecondary]);
};

const shouldReseedSnapshot = (payload: MonitorSnapshotPayload | null, stageIndex: number) => {
  if (!payload || !Array.isArray(payload.buyers) || payload.buyers.length === 0) {
    return true;
  }
  if (payload.schemaVersion !== SNAPSHOT_VERSION) {
    return true;
  }
  const buyers = payload.buyers;
  const rule = STAGE_RULES[stageIndex] ?? STAGE_RULES[0];
  if (buyers.some((buyer) => !buyer.meta?.role)) {
    return true;
  }
  if (buyers.some((buyer) => (buyer.meta?.stage ?? stageIndex) !== stageIndex)) {
    return true;
  }
  if (buyers.some((buyer) => buyer.price < MIN_PRICE || buyer.price > MAX_PRICE)) {
    return true;
  }
  const topIds = new Set(
    buyers
      .map((buyer) => buyer.meta?.topProfileId)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );
  if (TOP_BUYER_PROFILES.some((profile) => !topIds.has(profile.topProfileId))) {
    return true;
  }
  if (stageIndex === ENTRY_STAGE) {
    const entryBuyers = buyers.filter((buyer) => buyer.meta?.role === "entry");
    const primaryEntries = entryBuyers.filter((buyer) => buyer.meta?.entryVariant !== "secondary");
    const secondaryEntries = entryBuyers.filter((buyer) => buyer.meta?.entryVariant === "secondary");
    if (primaryEntries.length < ENTRY_SLOT_CONFIG.count) {
      return true;
    }
    if (!primaryEntries.some((buyer) => buyer.minLot >= ENTRY_SLOT_CONFIG.minLot[0] && buyer.minLot <= ENTRY_SLOT_CONFIG.minLot[1])) {
      return true;
    }
    if (secondaryEntries.length < ENTRY_SECONDARY_EXTRA) {
      return true;
    }
  }
  const secondaryGeos = new Set(
    buyers.filter((buyer) => !PRIMARY_GEOS.includes(buyer.country)).map((buyer) => buyer.country),
  );
  if (secondaryGeos.size < Math.min(MIN_SECONDARY_VARIETY, SECONDARY_GEOS.length)) {
    return true;
  }
  const maxAllowed = Math.max(
    rule.anchorTotal[1],
    rule.generalPrimaryMinLot[1] * rule.generalPrimaryMultiplier[1],
    rule.secondaryMinLot[1] * rule.secondaryMultiplier[1],
    ...TOP_BUYER_PROFILES.map((profile) => profile.totalWanted),
  );
  const maxThreshold = maxAllowed * 1.5;
  if (buyers.some((buyer) => buyer.totalWanted > maxThreshold)) {
    return true;
  }
  return false;
};

const clampMinLotDelta = (prevMinLot: number, floor: number, allowedRange?: Range) => {
  const lowerBound = allowedRange ? Math.max(floor, allowedRange[0]) : floor;
  const upperBound = allowedRange ? allowedRange[1] : prevMinLot + 2;
  const min = Math.max(lowerBound, prevMinLot - 2);
  const max = Math.max(min, Math.min(upperBound, prevMinLot + 2));
  return rand(min, max);
};

const clampTotalByPercent = (prevTotal: number, minLot: number, percent = 0.3, allowedRange?: Range) => {
  const delta = Math.max(minLot, Math.floor(prevTotal * percent));
  const min = allowedRange ? Math.max(allowedRange[0], prevTotal - delta) : prevTotal - delta;
  const max = allowedRange ? Math.min(allowedRange[1], prevTotal + delta) : prevTotal + delta;
  const value = rand(Math.max(minLot, min), Math.max(minLot, max));
  return normalizeTotalWanted(value, minLot);
};

const regenerateBuyerFromPrev = (prev: Buyer, ctx: ReplacementContext): Buyer => {
  if (prev.meta?.role === "top" && prev.meta.topProfileId) {
    const profile = TOP_BUYER_PROFILES.find((item) => item.topProfileId === prev.meta?.topProfileId);
    if (profile) {
      return {
        ...prev,
        id: prev.id,
        minLot: profile.minLot,
        totalWanted: profile.totalWanted,
        price: randomPriceForGeo(prev.country, ctx.stageIndex),
        meta: { ...prev.meta, baseMinLot: profile.minLot, baseTotal: profile.totalWanted },
      };
    }
  }

  if (prev.meta?.role === "entry") {
    const isSecondaryEntry = prev.meta.entryVariant === "secondary";
    const minLotRange = isSecondaryEntry ? ENTRY_SECONDARY_MINLOT : ENTRY_SLOT_CONFIG.minLot;
    const totalRange = isSecondaryEntry ? ENTRY_SECONDARY_TOTAL : ENTRY_SLOT_CONFIG.total;
    const nextMinLot = pickRange(minLotRange);
    const nextTotal = pickRange(totalRange);
    return {
      ...prev,
      id: prev.id,
      minLot: nextMinLot,
      totalWanted: nextTotal,
      price: randomPriceForGeo(prev.country, ctx.stageIndex),
      meta: { ...prev.meta, baseMinLot: nextMinLot, baseTotal: nextTotal, stage: ctx.stageIndex },
    };
  }

  const allowedRange = prev.meta?.role === "stage-anchor" ? ctx.rule.anchorMinLot : undefined;
  const totalRange = prev.meta?.role === "stage-anchor" ? ctx.rule.anchorTotal : undefined;
  const nextMinLot = clampMinLotDelta(prev.minLot, ctx.rule.minLotFloor, allowedRange);
  const nextTotal = clampTotalByPercent(prev.totalWanted, nextMinLot, 0.3, totalRange);
  return {
    ...prev,
    id: prev.id,
    nick: prev.nick,
    minLot: nextMinLot,
    totalWanted: nextTotal,
    price: computeNextPrice(prev.price, prev.country),
    reputation: Math.min(100, Math.max(80, prev.reputation + rand(-2, 2))),
    meta: prev.meta ? { ...prev.meta, baseMinLot: nextMinLot, baseTotal: nextTotal, stage: ctx.stageIndex } : undefined,
  };
};

const pickNextGeo = (prevGeo: CountryCode): CountryCode => {
  if (PRIMARY_GEOS.includes(prevGeo)) {
    return pickFrom(PRIMARY_GEOS);
  }
  return pickFrom(SECONDARY_GEOS.length ? SECONDARY_GEOS : COUNTRY_OPTIONS);
};

const computeNextTotal = (prevTotal: number, minLot: number) => {
  const base = prevTotal > 0 ? prevTotal : minLot * 4;
  const next = Math.max(60, Math.round(base * randFloat(0.5, 3, 2)));
  return normalizeTotalWanted(next, minLot);
};

const computeNextPrice = (prevPrice: number, geo: CountryCode) => {
  const multiplier = PRIMARY_GEOS.includes(geo) ? randFloat(0.95, 1.08, 3) : randFloat(0.92, 1.12, 3);
  return clampPrice(prevPrice * multiplier);
};

type ReplacementContext = {
  stageIndex: number;
  rule: StageRule;
};
const buildReplacementContext = (stageIndex: number): ReplacementContext => ({
  stageIndex,
  rule: STAGE_RULES[stageIndex] ?? STAGE_RULES[0],
});

const generateReplacementBuilder = (ctx: ReplacementContext) => (prev: Buyer): Buyer => regenerateBuyerFromPrev(prev, ctx);

type SaleSimulationOptions = {
  replacementGenerator: (prev: Buyer) => Buyer;
  primaryHoldChance: number;
  secondaryBias: number;
};

const consumeBuyerLots = (
  list: Buyer[],
  buyerId: string,
  qty: number,
  generator: (prev: Buyer) => Buyer,
) => {
  const index = list.findIndex((buyer) => buyer.id === buyerId);
  if (index === -1) {
    return list;
  }
  const buyer = list[index];
  const before = buyer.totalWanted;
  const remaining = Math.max(0, before - qty);
  const next = [...list];
  if (remaining === 0) {
    next[index] = generator(buyer);
  } else {
    next[index] = { ...buyer, totalWanted: remaining };
  }
  return next;
};

const pickSaleTarget = (eligible: Buyer[], secondaryBias: number) => {
  const pickFromPool = (pool: Buyer[]) => {
    const secondary = pool.filter((buyer) => !PRIMARY_GEOS.includes(buyer.country));
    const primary = pool.filter((buyer) => PRIMARY_GEOS.includes(buyer.country));
    if (secondary.length && Math.random() < secondaryBias) {
      return secondary[rand(0, secondary.length - 1)];
    }
    if (primary.length && Math.random() < 0.25) {
      return primary[rand(0, primary.length - 1)];
    }
    return pool[rand(0, pool.length - 1)];
  };

  const lowPool = eligible.filter((buyer) => buyer.minLot <= 50);
  if (lowPool.length && Math.random() < 0.75) {
    return pickFromPool(lowPool);
  }
  return pickFromPool(eligible);
};

const pickSlotCount = () => {
  const roll = Math.random();
  if (roll < 0.6) return 1;
  if (roll < 0.85) return rand(2, 3);
  if (roll < 0.97) return rand(4, 5);
  return rand(6, 7);
};

const simulateAutomatedSale = (current: Buyer[], ts = Date.now(), options: SaleSimulationOptions) => {
  const eligible = current.filter((buyer) => buyer.minLot > 0 && buyer.totalWanted >= buyer.minLot);
  if (!eligible.length) {
    return { buyers: current, sale: null as MonitorSale | null };
  }
  const target = pickSaleTarget(eligible, options.secondaryBias);
  const maxLots = Math.floor(target.totalWanted / target.minLot);
  if (maxLots <= 0) {
    return { buyers: current, sale: null as MonitorSale | null };
  }
  if (PRIMARY_GEOS.includes(target.country) && Math.random() < options.primaryHoldChance) {
    return { buyers: current, sale: null as MonitorSale | null };
  }
  const desiredSlots = pickSlotCount();
  const lotsToSell = Math.min(desiredSlots, maxLots);
  if (lotsToSell <= 0) {
    return { buyers: current, sale: null as MonitorSale | null };
  }
  let qty = lotsToSell * target.minLot;
  if (qty >= target.totalWanted && target.totalWanted > target.minLot) {
    qty = Math.max(target.minLot, target.totalWanted - target.minLot);
  }
  // enforce absolute cap to avoid giant demo sales
  if (qty > MAX_QTY_PER_SALE) {
    const cappedLots = Math.max(1, Math.floor(MAX_QTY_PER_SALE / Math.max(1, target.minLot)));
    qty = cappedLots * target.minLot;
  }
  const sale: MonitorSale = {
    id: crypto.randomUUID(),
    buyerId: target.id,
    buyerNick: target.nick,
    qty,
    price: target.price,
    total: Math.round(qty * target.price),
    ts,
  };
  const updatedBuyers = consumeBuyerLots(current, target.id, qty, options.replacementGenerator);
  return { buyers: updatedBuyers, sale };
};

type FastForwardResult = {
  buyers: Buyer[];
  sales: MonitorSale[];
  saleCounter: number;
  nextSaleAt: number;
  mutated: boolean;
};

const fastForwardSnapshot = (
  payload: MonitorSnapshotPayload,
  storedNextSaleAt: number,
  options: SaleSimulationOptions
): FastForwardResult => {
  const now = Date.now();
  let buyersState = Array.isArray(payload.buyers) ? payload.buyers : [];
  let salesState = Array.isArray(payload.sales) ? payload.sales.slice(0, SALES_HISTORY_LIMIT) : [];
  let saleCounter = Number.isFinite(payload.saleCounter) ? payload.saleCounter : 0;
  let nextSaleAt = Number.isFinite(storedNextSaleAt) ? storedNextSaleAt : now + computeSaleDelay(saleCounter);
  let mutated = false;
  let guard = 0;

  if (nextSaleAt <= 0) {
    nextSaleAt = now + computeSaleDelay(saleCounter);
  }

  while (nextSaleAt <= now && guard < 100) {
    const { sale, buyers } = simulateAutomatedSale(buyersState, nextSaleAt, options);
    if (!sale) {
      nextSaleAt = now + computeSaleDelay(saleCounter);
      mutated = true;
      break;
    }
    buyersState = buyers;
    salesState = [sale, ...salesState].slice(0, SALES_HISTORY_LIMIT);
    saleCounter += 1;
    nextSaleAt += computeSaleDelay(saleCounter);
    mutated = true;
    guard += 1;
  }

  if (nextSaleAt <= now) {
    nextSaleAt = now + computeSaleDelay(saleCounter);
  }

  return { buyers: buyersState, sales: salesState, saleCounter, nextSaleAt, mutated };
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

const matchesScope = (scope: AssignmentScope, userId?: string | null, userEmail?: string | null, funnelStage?: FunnelStage | null) => {
  if (!scope) return true;
  switch (scope.type) {
    case "all":
      return true;
    case "guests":
      return !userId;
    case "newbies":
      if (!userId) return false;
      return (funnelStage?.steps ?? 0) === 0;
    case "user":
      if (scope.userId && userId) {
        return scope.userId === userId;
      }
      if (scope.email && userEmail) {
        return scope.email === userEmail;
      }
      return false;
    case "step":
      return (funnelStage?.steps ?? 0) === scope.step;
    default:
      return true;
  }
};

// ---------- UI ----------
export default function ProxyBuyersMonitor({
  userEmail,
  userId,
  funnelStage,
  onFunnelAdvance,
  activeGeos,
  customAssignments = [],
  contactPolicy = { mode: "standard" },
  invalidPercent = 0,
}: ProxyBuyersMonitorProps) {
  const stageIndex = Math.min(Math.max(funnelStage?.steps ?? 0, 0), MAX_STAGE);
  const stageContext = useMemo(
    () => buildReplacementContext(stageIndex),
    [stageIndex],
  );
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [sales, setSales] = useState<MonitorSale[]>([]);
  const [buyersLoading, setBuyersLoading] = useState(true);
  const [buyersError, setBuyersError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [sellTarget, setSellTarget] = useState<Buyer | null>(null);
  const [proxyText, setProxyText] = useState("");
  const [proxyEntries, setProxyEntries] = useState<ProxyLine[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [textScrollTop, setTextScrollTop] = useState(0);
  const [isChecking, setIsChecking] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [geoMismatch, setGeoMismatch] = useState<string | null>(null);
  const [isValidated, setIsValidated] = useState(false);
  const [waitingApproval, setWaitingApproval] = useState(false);
  const [saleMessage, setSaleMessage] = useState<string | null>(null);
  const [saleFinished, setSaleFinished] = useState(false);
  const [saleRequestError, setSaleRequestError] = useState<string | null>(null);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const [contactPendingBuyer, setContactPendingBuyer] = useState<Buyer | null>(null);
  const [nextSaleAt, setNextSaleAt] = useState<number | null>(null);
  const [buyerSignupOpen, setBuyerSignupOpen] = useState(false);
  const checkTimers = useRef<number[]>([]);
  const approvalTimer = useRef<number | null>(null);
  const saleRecordId = useRef<string | null>(null);
  const geoNoticeTimer = useRef<number | null>(null);
  const buyersRef = useRef<Buyer[]>([]);
  const salesRef = useRef<MonitorSale[]>([]);
  const saleTimerRef = useRef<number | null>(null);
  const saleCounterRef = useRef(0);
  const pendingMissedSaleRef = useRef<{ nick: string; price: number; qty: number; buyerId: string } | null>(null);
  const modalActivityRef = useRef<HTMLDivElement | null>(null);

  const replacementGenerator = useMemo(() => generateReplacementBuilder(stageContext), [stageContext]);

  const scrollModalToBottom = useCallback(() => {
    const node = modalActivityRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, []);

  const simulationOptions = useMemo<SaleSimulationOptions>(
    () => ({
      replacementGenerator,
      primaryHoldChance: Math.min(0.7, 0.55 + stageIndex * 0.03),
      secondaryBias: Math.max(0.5, 0.7 - stageIndex * 0.05),
    }),
    [replacementGenerator, stageIndex],
  );

  const persistSnapshotPayload = useCallback(async (payload: MonitorSnapshotPayload, targetNextSaleMs: number) => {
    const normalizedPayload: MonitorSnapshotPayload = { ...payload, schemaVersion: SNAPSHOT_VERSION };
    try {
      await persistMonitorSnapshot(stageIndex, normalizedPayload, targetNextSaleMs);
    } catch (error) {
      console.warn("Не удалось сохранить снимок монитора", error);
    }
  }, [stageIndex]);

  const persistSnapshotState = useCallback(async (nextSaleAtOverride?: number) => {
    const payload: MonitorSnapshotPayload = {
      buyers: buyersRef.current,
      sales: (salesRef.current ?? []).slice(0, SALES_HISTORY_LIMIT),
      saleCounter: saleCounterRef.current,
      schemaVersion: SNAPSHOT_VERSION,
    };
    const fallbackNextSale = nextSaleAtOverride ?? nextSaleAt ?? Date.now() + computeSaleDelay(saleCounterRef.current);
    await persistSnapshotPayload(payload, fallbackNextSale);
  }, [nextSaleAt, persistSnapshotPayload]);

  useEffect(() => {
    let active = true;

    const bootstrap = async () => {
      setBuyersLoading(true);
      setBuyersError(null);
      if (saleTimerRef.current) {
        window.clearTimeout(saleTimerRef.current);
        saleTimerRef.current = null;
      }
      setNextSaleAt(null);

      try {
        let snapshotPayload: MonitorSnapshotPayload | null = null;
        let snapshotNextSaleAt: number | null = null;

        try {
          const snapshot = await fetchMonitorSnapshot(stageIndex);
          if (snapshot?.payload) {
            snapshotPayload = snapshot.payload;
            snapshotNextSaleAt = snapshot.next_sale_at ? new Date(snapshot.next_sale_at).getTime() : null;
          }
        } catch (error) {
          console.warn("Не удалось загрузить снимок монитора", error);
        }

        const requireReseed = shouldReseedSnapshot(snapshotPayload ?? null, stageIndex);

        if (requireReseed) {
          const seededBuyers = generateStageBuyers(stageIndex);
          snapshotPayload = {
            buyers: seededBuyers,
            sales: [],
            saleCounter: 0,
            schemaVersion: SNAPSHOT_VERSION,
          };
          snapshotNextSaleAt = Date.now() + computeSaleDelay(0);
          await persistSnapshotPayload(snapshotPayload, snapshotNextSaleAt);
        }

        const ensuredSnapshot = snapshotPayload ?? { buyers: [], sales: [], saleCounter: 0, schemaVersion: SNAPSHOT_VERSION };
        const fallbackNextSale = snapshotNextSaleAt ?? Date.now() + computeSaleDelay(ensuredSnapshot.saleCounter ?? 0);
        const replayed = fastForwardSnapshot(ensuredSnapshot, fallbackNextSale, simulationOptions);
        if (!active) return;

        setBuyers(replayed.buyers);
        buyersRef.current = replayed.buyers;
        setSales(replayed.sales);
        salesRef.current = replayed.sales;
        saleCounterRef.current = replayed.saleCounter;
        setNextSaleAt(replayed.nextSaleAt);
        setBuyersError(null);

        if (replayed.mutated) {
          const payloadToPersist: MonitorSnapshotPayload = {
            buyers: replayed.buyers,
            sales: replayed.sales,
            saleCounter: replayed.saleCounter,
            schemaVersion: SNAPSHOT_VERSION,
          };
          await persistSnapshotPayload(payloadToPersist, replayed.nextSaleAt);
        }
      } catch (error) {
        console.error("Не удалось загрузить монитор", error);
        if (!active) return;
        setBuyers([]);
        buyersRef.current = [];
        setSales([]);
        salesRef.current = [];
        saleCounterRef.current = 0;
        setBuyersError("Не удалось подключиться к Supabase, список пуст.");
      } finally {
        if (active) {
          setBuyersLoading(false);
        }
      }
    };

    bootstrap();
    return () => {
      active = false;
    };
  }, [stageIndex, persistSnapshotPayload, simulationOptions, stageContext]);

  useEffect(() => {
    buyersRef.current = buyers;
  }, [buyers]);

  useEffect(() => {
    salesRef.current = sales;
  }, [sales]);

  useEffect(() => {
    if (!(salesRef.current && salesRef.current.length)) {
      return;
    }
    const buyerIdSet = new Set(buyers.map((buyer) => buyer.id));
    const nickSet = new Set(buyers.map((buyer) => buyer.nick));
    const filteredSales = (salesRef.current ?? []).filter((sale) => {
      if (sale.buyerId) {
        return buyerIdSet.has(sale.buyerId);
      }
      return nickSet.has(sale.buyerNick);
    });
    if (filteredSales.length !== (salesRef.current ?? []).length) {
      salesRef.current = filteredSales;
      setSales(filteredSales);
    }
  }, [buyers]);

  useEffect(() => {
    scrollModalToBottom();
  }, [proxyEntries, waitingApproval, saleMessage, saleFinished, isChecking, scrollModalToBottom]);

  const activeCustomBuyers = useMemo(() => {
    if (!customAssignments.length) {
      return [] as Buyer[];
    }
    return customAssignments
      .filter((assignment) => matchesScope(assignment.scope, userId, userEmail, funnelStage))
      .flatMap((assignment) => assignment.buyers);
  }, [customAssignments, userId, funnelStage]);

  const combinedBuyers = useMemo(() => {
    if (!activeCustomBuyers.length) {
      return buyers;
    }
    const seen = new Set(activeCustomBuyers.map((buyer) => buyer.id));
    const extras = activeCustomBuyers.map((buyer) => ({
      ...buyer,
      reputation: Math.min(100, buyer.reputation ?? 96),
    }));
    const base = buyers.filter((buyer) => !seen.has(buyer.id));
    return [...extras, ...base];
  }, [buyers, activeCustomBuyers]);

  const applyBuyerConsumption = useCallback((buyerId: string, qty: number) => {
    if (qty <= 0) {
      return buyersRef.current;
    }
    const nextState = consumeBuyerLots(buyersRef.current, buyerId, qty, replacementGenerator);
    setBuyers(nextState);
    buyersRef.current = nextState;
    return nextState;
  }, [replacementGenerator]);

  const runAutomatedSale = useCallback(async () => {
    const now = Date.now();
    const { sale, buyers: updatedBuyers } = simulateAutomatedSale(buyersRef.current, now, simulationOptions);
    let nextSales = salesRef.current ?? [];
    if (sale) {
      saleCounterRef.current += 1;
      nextSales = [sale, ...nextSales].slice(0, SALES_HISTORY_LIMIT);
      setSales(nextSales);
      salesRef.current = nextSales;
      setBuyers(updatedBuyers);
      buyersRef.current = updatedBuyers;
    }
    const plannedNextSale = now + computeSaleDelay(saleCounterRef.current);
    setNextSaleAt(plannedNextSale);
    const payload: MonitorSnapshotPayload = {
      buyers: buyersRef.current,
      sales: nextSales,
      saleCounter: saleCounterRef.current,
    };
    await persistSnapshotPayload(payload, plannedNextSale);
  }, [persistSnapshotPayload, simulationOptions]);

  useEffect(() => {
    if (nextSaleAt === null) {
      return;
    }
    const now = Date.now();
    if (nextSaleAt <= now + 50) {
      runAutomatedSale();
      return;
    }
    const delay = Math.max(250, nextSaleAt - now);
    saleTimerRef.current = window.setTimeout(() => {
      runAutomatedSale();
    }, delay);
    return () => {
      if (saleTimerRef.current) {
        window.clearTimeout(saleTimerRef.current);
        saleTimerRef.current = null;
      }
    };
  }, [nextSaleAt, runAutomatedSale]);

  

  useEffect(() => {
    if (!sellTarget) {
      return;
    }
    const fresh = buyers.find((buyer) => buyer.id === sellTarget.id);
    if (fresh && (fresh.totalWanted !== sellTarget.totalWanted || fresh.minLot !== sellTarget.minLot)) {
      setSellTarget(fresh);
    }
  }, [buyers, sellTarget]);

  const clearCheckTimers = () => {
    checkTimers.current.forEach((id) => window.clearTimeout(id));
    checkTimers.current = [];
  };

  const clearApprovalTimer = () => {
    if (approvalTimer.current) {
      window.clearTimeout(approvalTimer.current);
      approvalTimer.current = null;
    }
  };

  const openSellFlow = (buyer: Buyer) => {
    clearCheckTimers();
    clearApprovalTimer();
    setSellTarget(buyer);
    setProxyText("");
    setProxyEntries([]);
    setValidationError(null);
    setGeoMismatch(null);
    setIsChecking(false);
    setIsValidated(false);
    setWaitingApproval(false);
    setSaleMessage(null);
    setSaleFinished(false);
    setSaleRequestError(null);
    saleRecordId.current = null;
    pendingMissedSaleRef.current = null;
  };

  const closeSellModal = (removeBuyer = false, advanceFunnel = false) => {
    const targetId = sellTarget?.id;
    clearCheckTimers();
    clearApprovalTimer();
    setSellTarget(null);
    setProxyText("");
    setProxyEntries([]);
    setValidationError(null);
    setIsChecking(false);
    setIsValidated(false);
    setWaitingApproval(false);
    setSaleMessage(null);
    setSaleFinished(false);
    setSaleRequestError(null);
    saleRecordId.current = null;
    if (advanceFunnel && sellTarget) {
      onFunnelAdvance?.({ email: userEmail ?? undefined, minLot: sellTarget.minLot, country: sellTarget.country });
      const missed = pendingMissedSaleRef.current ?? {
        nick: sellTarget.nick,
        price: sellTarget.price,
        qty: Math.max(sellTarget.totalWanted, sellTarget.minLot),
        buyerId: sellTarget.id,
      };
      if (missed && missed.qty > 0) {
        const saleRecord: MonitorSale = {
          id: crypto.randomUUID(),
          buyerId: missed.buyerId,
          buyerNick: missed.nick,
          qty: missed.qty,
          price: missed.price,
          total: Math.round(missed.qty * missed.price),
          ts: Date.now(),
        };
        const nextSales = [saleRecord, ...(salesRef.current ?? [])].slice(0, SALES_HISTORY_LIMIT);
        salesRef.current = nextSales;
        setSales(nextSales);
        persistSnapshotState().catch((error) => console.warn("Не удалось обновить историю сделок", error));
      }
    }

    pendingMissedSaleRef.current = null;

    if (removeBuyer && targetId) {
      setBuyers((prev) => prev.filter((b) => b.id !== targetId));
    }
  };

  const pushGeoNotice = (message: string) => {
    setGeoNotice(message);
    if (geoNoticeTimer.current) {
      window.clearTimeout(geoNoticeTimer.current);
    }
    geoNoticeTimer.current = window.setTimeout(() => {
      setGeoNotice(null);
      geoNoticeTimer.current = null;
    }, 5000);
  };

  const handleBuyerAction = (buyer: Buyer) => {
    if (!userId) {
      pushGeoNotice("Авторизуйтесь, чтобы продавать прокси.");
      return;
    }
    if (buyer.totalWanted < buyer.minLot) {
      pushGeoNotice("Скупщик временно остановил сделки по этому слоту.");
      return;
    }
    if (contactPolicy.mode === "contact_first" && contactPolicy.contactLink) {
      setContactPendingBuyer(buyer);
      return;
    }
    openSellFlow(buyer);
  };

  const handleValidateProxies = () => {
    if (!sellTarget) return;
    const lines = proxyText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    if (!lines.length) {
      setValidationError("Добавьте хотя бы один прокси перед проверкой.");
      return;
    }

    const uniqueLines = Array.from(new Set(lines));
    // Require IPv4:port:login:password layout to prevent random strings
    const proxyPattern = /^((25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d):(\d{2,5}):([^:\s]{2,64}):([^:\s]{3,64})$/;
    const invalidIndex = uniqueLines.findIndex((line) => !proxyPattern.test(line));
    if (invalidIndex >= 0) {
      setValidationError(`Строка ${invalidIndex + 1} не соответствует формату ip:port:login:pass.`);
      return;
    }
    if (uniqueLines.length !== lines.length) {
      setValidationError("Уберите дубли — принимаем только уникальные прокси.");
      return;
    }
    if (uniqueLines.length < sellTarget.minLot) {
      setValidationError(`Нужно минимум ${sellTarget.minLot} прокси для этого слота.`);
      return;
    }
    if (uniqueLines.length > sellTarget.totalWanted) {
      setValidationError(`Скупщик готов принять максимум ${sellTarget.totalWanted} шт.`);
      return;
    }
    if (sellTarget.minLot > 0 && uniqueLines.length % sellTarget.minLot !== 0) {
      setValidationError(`Количество строк должно быть кратно ${sellTarget.minLot}.`);
      return;
    }
    if (!PRIMARY_GEOS.includes(sellTarget.country)) {
      setValidationError(null);
      setGeoMismatch("Мы принимаем первую сделку только по GEO Казахстан или Турция. Загрузите прокси из этих стран и повторите.");
      return;
    }

    setValidationError(null);
    setGeoMismatch(null);
    clearCheckTimers();
    clearApprovalTimer();
    const prepared = uniqueLines.map((value) => ({ id: crypto.randomUUID(), value, status: "idle" as const }));
    setProxyEntries(prepared);
    setIsChecking(true);
    setIsValidated(false);
    setSaleMessage(null);
    setSaleFinished(false);
    setWaitingApproval(false);

    const total = prepared.length;
    const runCheck = (index: number) => {
      if (index >= total) {
        setIsChecking(false);
        setIsValidated(true);
        return;
      }

      setProxyEntries((prev) =>
        prev.map((entry, i) => (i === index ? { ...entry, status: "checking" } : entry))
      );

      const delay = rand(1200, 2200);
      const timeoutId = window.setTimeout(() => {
        const invalidChance = Math.min(Math.max(invalidPercent, 0), 100) / 100;
        const isValid = Math.random() >= invalidChance;
        setProxyEntries((prev) =>
          prev.map((entry, i) => (i === index ? { ...entry, status: isValid ? "valid" : "invalid" } : entry))
        );
        runCheck(index + 1);
      }, delay);
      checkTimers.current.push(timeoutId);
    };

    const kickoff = window.setTimeout(() => runCheck(0), 250);
    checkTimers.current.push(kickoff);
  };

  const handleSellProxies = async () => {
    if (!sellTarget) return;
    if (!userId) {
      setSaleMessage("Чтобы отправить заявку, войдите в кабинет.");
      return;
    }
    if (validProxyCount === 0) {
      setSaleMessage("Нет валидных прокси для продажи.");
      return;
    }
    if (validProxyCount < sellTarget.minLot) {
      setSaleMessage(`Минимальный слот ${sellTarget.minLot} шт — добавьте ещё валидных прокси.`);
      return;
    }
    if (validProxyCount > sellTarget.totalWanted) {
      setSaleMessage(`Скупщик принимает максимум ${sellTarget.totalWanted} шт, сократите список.`);
      return;
    }
    if (sellTarget.minLot > 0 && validProxyCount % sellTarget.minLot !== 0) {
      setSaleMessage(`Количество валидных прокси должно быть кратно ${sellTarget.minLot}.`);
      return;
    }

    const qtyToSell = validProxyCount;
    const buyerId = sellTarget.id;
    const buyerCountry = sellTarget.country;
    const buyerMinLot = sellTarget.minLot;
    const buyerPrice = sellTarget.price;
    setSaleRequestError(null);
    setWaitingApproval(true);
    setSaleFinished(false);
    setSaleMessage(null);
    clearApprovalTimer();

    const proxiesPayload = proxyEntries.filter((line) => line.status === "valid").map((line) => line.value);

    const missedQty = Math.max(sellTarget.totalWanted, qtyToSell);
    pendingMissedSaleRef.current = {
      nick: sellTarget.nick,
      price: sellTarget.price,
      qty: missedQty,
      buyerId: sellTarget.id,
    };

    applyBuyerConsumption(buyerId, missedQty);
    persistSnapshotState().catch((error) => console.warn("Не удалось синхронизировать состояние монитора", error));

    try {
      const sale = await createSale({
        userId,
        buyerId,
        qty: qtyToSell,
        amount: Math.round(qtyToSell * buyerPrice),
        proxies: proxiesPayload,
      });
      saleRecordId.current = sale.id;
    } catch (error) {
      console.warn("Не удалось сохранить заявку, продолжаем локальный сценарий", error);
    }

    try {
      await logFunnelEvent({
        userId,
        buyerId,
        minLot: buyerMinLot,
        country: buyerCountry,
        outcome: "submitted",
      });
    } catch (error) {
      console.warn("Не удалось записать событие воронки", error);
    }

    const wait = rand(10000, 60000);
    const timerId = window.setTimeout(() => {
      (async () => {
        setWaitingApproval(false);
        setSaleFinished(true);
        setSaleMessage("Все слоты закончились, выберите другое объявление.");
        if (saleRecordId.current) {
          try {
            await updateSaleStatus(saleRecordId.current, "no_slots");
          } catch (err) {
            console.error("Не удалось обновить статус заявки", err);
          }
        }
        try {
          await logFunnelEvent({
            userId,
            buyerId,
            minLot: buyerMinLot,
            country: buyerCountry,
            outcome: "no_slots",
          });
        } catch (err) {
          console.error("Не удалось записать событие воронки", err);
        }
      })().finally(() => {
        approvalTimer.current = null;
      });
    }, wait);
    approvalTimer.current = timerId;
  };

  useEffect(() => {
    return () => {
      clearCheckTimers();
      clearApprovalTimer();
      if (geoNoticeTimer.current) {
        window.clearTimeout(geoNoticeTimer.current);
        geoNoticeTimer.current = null;
      }
    };
  }, []);


  // derived data
  const filtered = useMemo(() => {
    const base = combinedBuyers
      .filter((b) => b.nick.toLowerCase().includes(filter.toLowerCase()))
      .sort((a, b) => {
        if (a.minLot !== b.minLot) {
          return b.minLot - a.minLot;
        }
        const roleDiff = rolePriority(a) - rolePriority(b);
        if (roleDiff !== 0) {
          return roleDiff;
        }
        return b.reputation - a.reputation;
      });

    const applyFunnel = (list: Buyer[]) => {
      if (!funnelStage || funnelStage.lastMinLot === null || stageIndex === 0) {
        return list;
      }
      const nextMin = funnelStage.lastMinLot + 10;
      const lastCountry = funnelStage.lastCountry;
      const scoped = list.filter((b) => {
        if (b.minLot >= nextMin) return true;
        if (lastCountry && b.country !== lastCountry && b.minLot === funnelStage.lastMinLot) return true;
        return false;
      });
      return scoped.length ? scoped : list;
    };

    const activePool = base.filter((b) => activeGeos.includes(b.country));
    const prioritizedActive = activePool.length ? activePool : base.filter((b) => PRIMARY_GEOS.includes(b.country));
    const rankedActive = applyFunnel(prioritizedActive);

    const extras: Buyer[] = [];
    base.forEach((buyer) => {
      if (!activeGeos.includes(buyer.country) && !extras.find((row) => row.country === buyer.country)) {
        extras.push(buyer);
      }
    });

    return rankedActive.concat(extras);
  }, [combinedBuyers, filter, funnelStage, activeGeos, stageIndex]);

  const totalDemand = useMemo(() => combinedBuyers.reduce((s, b) => s + b.totalWanted, 0), [combinedBuyers]);
  const avgPrice = useMemo(() =>
    combinedBuyers.length ? combinedBuyers.reduce((s, b) => s + b.price, 0) / combinedBuyers.length : 0,
  [combinedBuyers]);
  const validProxyCount = proxyEntries.filter((line) => line.status === "valid").length;
  const saleTotal = sellTarget ? validProxyCount * sellTarget.price : 0;
  const funnelHint = funnelStage && funnelStage.lastMinLot !== null
    ? { baseline: funnelStage.lastMinLot, next: funnelStage.lastMinLot + 10, lastCountry: funnelStage.lastCountry }
    : null;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      {/* Header */}
      <header className="sticky top-0 z-20 backdrop-blur bg-neutral-950/70 border-b border-neutral-800">
        <div className="mx-auto max-w-7xl px-4 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight">&nbsp;</h1>
            {/* MVP label removed */}
          </div>
          {/* header stats moved into hero for clearer placement */}
        </div>
      </header>

      {/* Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 space-y-6">
        <section className="rounded-3xl border border-neutral-800 bg-neutral-900 p-6 md:p-8 shadow-2xl relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-indigo-800/25 via-purple-700/12 to-emerald-700/6 mix-blend-overlay pointer-events-none rounded-3xl" />
          <div className="relative z-10 flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-3 max-w-2xl">
              <p className="text-xs uppercase tracking-[0.4em] text-neutral-500">Proxy Buyers Monitor</p>
              <h2 className="text-3xl md:text-4xl font-semibold leading-tight text-white">Только качественные резидентские прокси.</h2>
              <p className="text-neutral-300 text-sm md:text-base">
                Портал №1 по покупке и продажи резидентных прокси с максимальной защитой.
                <br />
                Более 500 сделок в день! Мы гарантируем безопасность каждой сделки.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4 min-w-[240px]">
              <div className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-4 text-center">
                <p className="text-sm text-neutral-400">Сделок в сутки</p>
                <p className="text-2xl font-semibold text-emerald-300">500+</p>
                <p className="text-xs text-neutral-500">Средний темп продаж</p>
              </div>
              <div className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-4 text-center">
                <p className="text-sm text-neutral-400">Активные скупщики</p>
                <p className="text-2xl font-semibold text-indigo-300">300+</p>
                <p className="text-xs text-neutral-500">и более 1 000 продавцов</p>
              </div>
            </div>
            {/* Stats moved — slot left empty here (rendered with search controls) */}
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Buyers table */}
        <section className="lg:col-span-8 xl:col-span-9">
          {/* Controls */}
            <div className="mb-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              className="w-full rounded-2xl bg-neutral-900 border border-neutral-800 px-4 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="Поиск по нику (@nick)"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <div className="hidden md:flex items-center justify-end gap-3">
              <div className="rounded-2xl border border-neutral-800 bg-neutral-900/70 px-4 py-2 text-sm text-right">
                <div className="text-neutral-400">Спрос (шт)</div>
                <div className="font-semibold">{sep(totalDemand)}</div>
              </div>
              <div className="rounded-2xl border border-neutral-800 bg-neutral-900/70 px-4 py-2 text-sm text-right">
                <div className="text-neutral-400">Средняя цена</div>
                <div className="font-semibold">{avgPrice.toFixed(2)} ₽</div>
              </div>
            </div>
            {buyersLoading && (
              <div className="md:col-span-3 rounded-2xl border border-neutral-800 bg-neutral-950/60 px-4 py-2 text-sm text-neutral-300">
                Загружаем список скупщиков с Supabase...
              </div>
            )}
            {buyersError && (
              <div className="md:col-span-3 rounded-2xl border border-rose-500/30 bg-rose-500/5 px-4 py-2 text-sm text-rose-200">
                {buyersError}
              </div>
            )}
            {/* Funnel hint removed per request */}
            {geoNotice && (
              <div className="md:col-span-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 px-4 py-2 text-xs text-amber-200">
                {geoNotice}
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-3xl border border-neutral-800 bg-neutral-900/60 shadow-2xl">
            <div className="grid grid-cols-12 px-4 py-3 text-xs uppercase tracking-wider text-neutral-400">
              <div className="col-span-3">Скупщик</div>
              <div className="col-span-1">Страна VPN</div>
              <div className="col-span-2 text-right">Скупаем (шт)</div>
              <div className="col-span-2 text-right">Мин. лот</div>
              <div className="col-span-1 text-right">Цена / шт</div>
              <div className="col-span-3 text-center">Действие</div>
            </div>
            <div className="divide-y divide-neutral-800/80">
              {filtered.length === 0 ? (
                <div className="px-4 py-6 text-center text-sm text-neutral-400">Нет подходящих объявлений для текущей стадии воронки.</div>
              ) : (
                <AnimatePresence initial={false}>
                  {filtered.map((b) => {
                    const canInitiate = Boolean(userId);
                    const actionLabel = canInitiate ? "Продать прокси" : "Войдите для сделки";
                    return (
                      <motion.div
                        key={b.id}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2 }}
                        className="px-4 py-4 hover:bg-neutral-900/80"
                        >
                          {/* Mobile card */}
                          <div className="md:hidden">
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="h-9 w-9 rounded-full bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex-shrink-0" />
                                <div className="min-w-0">
                                  <div className="font-medium truncate">{b.nick}</div>
                                  <div className="text-xs text-neutral-500 truncate">Репутация: {b.reputation}%</div>
                                </div>
                              </div>
                              <div className="text-sm text-neutral-400 text-right ml-2 truncate">{b.country}{!PRIMARY_GEOS.includes(b.country) && <span className="ml-1 text-[11px] text-neutral-500">(geo)</span>}</div>
                            </div>

                            <div className="mt-3 flex gap-2">
                              <div className="flex-1 flex flex-col items-center bg-neutral-900/50 rounded px-3 py-2 text-center">
                                <div className="text-xs text-neutral-400">Скупаем</div>
                                <div className="font-medium">{sep(b.totalWanted)}</div>
                              </div>
                              <div className="flex-1 flex flex-col items-center bg-neutral-900/50 rounded px-3 py-2 text-center">
                                <div className="text-xs text-neutral-400">Мин.лот</div>
                                <div className="font-medium">{sep(b.minLot)}</div>
                              </div>
                              <div className="flex-1 flex flex-col items-center bg-neutral-900/50 rounded px-3 py-2 text-center">
                                <div className="text-xs text-neutral-400">Цена</div>
                                <div className="font-medium">{b.price.toFixed(2)} ₽</div>
                              </div>
                            </div>

                            <div className="mt-3">
                              <button
                                onClick={() => handleBuyerAction(b)}
                                className={`w-full inline-flex items-center justify-center rounded-2xl border px-5 py-2 text-sm font-semibold transition shadow-[0_0_15px_rgba(16,185,129,0.15)] ${
                                  canInitiate
                                    ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-100 hover:bg-emerald-500/20"
                                    : "border-neutral-800 bg-neutral-900/50 text-neutral-500"
                                }`}
                                aria-disabled={!canInitiate}
                              >
                                {actionLabel}
                              </button>
                            </div>
                          </div>

                          {/* Desktop row */}
                          <div className="hidden md:grid md:grid-cols-12 md:items-center">
                            <div className="col-span-3 flex items-center gap-3">
                              <div className="h-9 w-9 rounded-full bg-gradient-to-br from-indigo-500 to-fuchsia-500" />
                              <div>
                                <div className="font-medium">{b.nick}</div>
                                <div className="text-xs text-neutral-500">Репутация: {b.reputation}%</div>
                              </div>
                            </div>
                            <div className="col-span-1 text-sm text-neutral-400 truncate">{b.country}{!PRIMARY_GEOS.includes(b.country) && <span className="ml-1 text-[11px] text-neutral-500">(geo)</span>}</div>
                            <div className="col-span-2 text-right font-medium">{sep(b.totalWanted)}</div>
                            <div className="col-span-2 text-right">{sep(b.minLot)}</div>
                            <div className="col-span-1 text-right">{b.price.toFixed(2)} ₽</div>
                            <div className="col-span-3 flex justify-end">
                              <button
                                onClick={() => handleBuyerAction(b)}
                                className={`inline-flex items-center justify-center rounded-2xl border px-5 py-2 text-sm font-semibold transition shadow-[0_0_15px_rgba(16,185,129,0.15)] min-w-[170px] ${
                                  canInitiate
                                    ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-100 hover:bg-emerald-500/20"
                                    : "border-neutral-800 bg-neutral-900/50 text-neutral-500"
                                }`}
                                aria-disabled={!canInitiate}
                              >
                                {actionLabel}
                              </button>
                            </div>
                          </div>
                        </motion.div>
                    );
                  })}
                </AnimatePresence>
              )}
            </div>
          </div>
        </section>

        {/* Sidebar: Live sales */}
        <aside className="lg:col-span-4 xl:col-span-3">
          <div className="sticky top-20">
            <div className="rounded-3xl border border-neutral-800 bg-neutral-900/60 p-4 shadow-2xl">
              <h2 className="text-lg font-semibold mb-1">История продаж</h2>
              <p className="text-neutral-400 text-sm mb-4">Показывает последние сделки: количество и сумма.</p>

              <div className="max-h-[70vh] overflow-auto pr-1">
                <ul className="space-y-2">
                  <AnimatePresence initial={false}>
                    {sales.map((s) => (
                      <motion.li
                        key={s.id}
                        initial={{ opacity: 0, x: 16 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -16 }}
                        transition={{ duration: 0.2 }}
                        className="rounded-2xl border border-neutral-800 bg-neutral-950/50 p-3"
                      >
                        <div className="flex items-center justify-between">
                          <div className="text-sm font-medium">{s.buyerNick}</div>
                          <time className="text-xs text-neutral-500">{new Date(s.ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</time>
                        </div>
                        <div className="mt-1 text-sm">
                          <span className="text-neutral-400">Продано:</span> <span className="font-semibold">{sep(s.qty)}</span> шт
                        </div>
                        <div className="text-sm">
                          <span className="text-neutral-400">Сумма:</span> <span className="font-semibold">{rub(s.total)}</span>
                          <span className="text-neutral-500"> · {s.price.toFixed(2)} ₽ / шт</span>
                        </div>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              </div>
            </div>
          </div>
        </aside>
        </div>

        <section className="rounded-3xl border border-neutral-900 bg-neutral-950/80 p-6 space-y-4">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">Как продать прокси</p>
            <h3 className="text-2xl font-semibold">Три шага до выплаты</h3>
          </div>
          <ol className="space-y-3 text-sm text-neutral-300">
            <li className="flex gap-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-700 text-xs font-semibold">1</span>
              Выберите скупщика из списка и откройте сделку. Система подскажет актуальный GEO и минимальный слот.
            </li>
            <li className="flex gap-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-700 text-xs font-semibold">2</span>
              Вставьте прокси в формате <code className="bg-neutral-900/80 px-1 py-0.5 rounded">ip:port:login:pass</code>, дождитесь проверки и отправьте заявку.
            </li>
            <li className="flex gap-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-neutral-700 text-xs font-semibold">3</span>
              После подтверждения скупщиком сумма мгновенно попадёт в баланс, а вся история сохранится в кабинете.
            </li>
          </ol>
        </section>

        <section className="rounded-3xl border border-indigo-500/40 bg-gradient-to-r from-indigo-950/80 to-purple-900/40 p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between shadow-2xl">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-indigo-200/80">Для скупщиков</p>
            <h3 className="text-2xl font-semibold text-white">Стать Proxy Buyer и получить доступ к тысячам продавцов</h3>
            <p className="text-sm text-indigo-100/80 mt-2">Ежедневно в системе появляются новые поставщики. Сформируйте поток заявок под свои GEO.</p>
          </div>
          <button
            className="rounded-2xl bg-white/90 px-6 py-3 text-sm font-semibold text-neutral-900 shadow-lg"
            onClick={() => setBuyerSignupOpen(true)}
          >
            Подключиться
          </button>
        </section>
      </main>

      <AnimatePresence>
        {contactPendingBuyer && contactPolicy.mode === "contact_first" && contactPolicy.contactLink && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-30">
            <div className="absolute inset-0 bg-black/60" />
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              transition={{ duration: 0.2 }}
              className="absolute inset-x-0 top-20 mx-auto w-[92%] max-w-xl rounded-3xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-100"
            >
              <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">контакт перед сделкой</p>
              <h3 className="mt-2 text-2xl font-semibold">Свяжитесь со скупщиком</h3>
              <p className="mt-3 text-sm text-neutral-300">
                Прежде чем открыть сделку по объявлению <span className="font-semibold">{contactPendingBuyer.nick}</span>,
                подтвердите детали в Telegram. После короткого подтверждения вернитесь и откройте сделку.
              </p>
              <a
                href={contactPolicy.contactLink}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex items-center justify-center rounded-2xl border border-emerald-400/50 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-100"
              >
                Открыть профиль скупщика
              </a>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  className="rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2 text-sm font-semibold text-neutral-900"
                  onClick={() => {
                    const target = contactPendingBuyer;
                    setContactPendingBuyer(null);
                    openSellFlow(target);
                  }}
                >
                  Я связался, открыть сделку
                </button>
                <button
                  className="rounded-2xl border border-neutral-700 px-4 py-2 text-sm text-neutral-300"
                  onClick={() => setContactPendingBuyer(null)}
                >
                  Отмена
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {buyerSignupOpen && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-30">
            <div className="absolute inset-0 bg-black/70" onClick={() => setBuyerSignupOpen(false)} />
            <div className="absolute inset-0 flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.98 }}
                transition={{ duration: 0.2 }}
                className="w-full max-w-lg rounded-3xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-100 shadow-2xl"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">скупщикам</p>
                    <h3 className="mt-2 text-2xl font-semibold">Получите статус Proxy Buyer</h3>
                    <p className="mt-2 text-sm text-neutral-400">
                      Напишите нашему менеджеру, укажите свои GEO, лимиты и подтверждающие данные. После проверки получите доступ к продавцам.
                    </p>
                  </div>
                  <button className="text-sm text-neutral-500" onClick={() => setBuyerSignupOpen(false)}>
                    Закрыть
                  </button>
                </div>
                <div className="mt-4 space-y-3 text-sm text-neutral-300">
                  <a
                    href="https://t.me/work_work5"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-2xl border border-indigo-500/40 bg-indigo-500/10 px-4 py-2 text-indigo-100"
                  >
                    Связаться в Telegram →
                  </a>
                  <div className="rounded-2xl border border-neutral-800 bg-neutral-950/70 p-4 space-y-2">
                    <p>• Минимальный депозит для подключения: <span className="font-semibold">10 000 ₽</span>.</p>
                    <p>• Площадка удерживает <span className="font-semibold">5% комиссии</span> с каждой сделки.</p>
                    <p className="text-neutral-400 text-xs">
                      После подтверждения менеджером вам выдадут доступ в закрытый кабинет с продавцами.
                    </p>
                  </div>
                </div>
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sell modal */}
      <AnimatePresence>
        {sellTarget && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-30">
            <div className="absolute inset-0 bg-black/60" />
            <div className="absolute inset-0 flex items-start justify-center overflow-y-auto p-4">
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.98 }}
                transition={{ duration: 0.2 }}
                className="w-full max-w-3xl rounded-3xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl max-h-[90vh] flex flex-col"
              >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">проверка прокси</p>
                  <h3 className="text-2xl font-semibold">{sellTarget.nick}</h3>
                  <p className="text-sm text-neutral-400">Страна: {sellTarget.country} · Цена: {sellTarget.price.toFixed(2)} ₽ / шт</p>
                  <p className="text-xs text-neutral-500 mt-1">Мин. слот: {sep(sellTarget.minLot)} шт · Требуемо: {sep(sellTarget.totalWanted)} шт</p>
                </div>
                <button
                  className="rounded-2xl border border-neutral-700 px-3 py-1 text-xs text-neutral-400 disabled:opacity-40"
                  onClick={() => (!waitingApproval && !saleFinished ? closeSellModal() : null)}
                  disabled={waitingApproval || saleFinished}
                >
                  Закрыть
                </button>
              </div>

              <div
                className="mt-6 space-y-3 overflow-y-auto pr-1"
                style={{ maxHeight: "70vh" }}
                ref={modalActivityRef}
              >
                <label className="block">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm text-neutral-400">Добавьте прокси (по одному в строку)</span>
                    <span className="text-sm text-neutral-500">Строк: <span className="font-semibold">{proxyText.split('\n').filter(Boolean).length}</span></span>
                  </div>
                  <div className="relative mt-2">
                    <div className="absolute left-3 top-3 bottom-3 w-12 pr-3 text-right text-neutral-500 font-mono text-sm pointer-events-none overflow-hidden">
                      <pre
                        style={{ transform: `translateY(-${textScrollTop}px)`, lineHeight: "1.4rem" }}
                        className="select-none"
                      >
                        {proxyText.split('\n').map((_, i) => String(i + 1)).join('\n')}
                      </pre>
                    </div>
                    <textarea
                      rows={6}
                      ref={textareaRef}
                      onScroll={(e) => setTextScrollTop((e.target as HTMLTextAreaElement).scrollTop)}
                      className="mt-0 pl-16 w-full rounded-2xl border border-neutral-800 bg-neutral-950/60 px-4 py-3 font-mono text-sm text-neutral-100 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/40 disabled:opacity-60"
                      placeholder="ip:port:login:pass"
                      value={proxyText}
                      onChange={(e) => {
                        setProxyText(e.target.value);
                        if (!isChecking && !waitingApproval) {
                          setProxyEntries([]);
                          setIsValidated(false);
                          setSaleMessage(null);
                          setSaleFinished(false);
                          setValidationError(null);
                        }
                      }}
                      disabled={isChecking || waitingApproval}
                    />
                  </div>
                </label>
                {validationError && <p className="text-sm text-rose-400">{validationError}</p>}
                {geoMismatch && <p className="text-sm text-amber-300">{geoMismatch}</p>}

                {proxyEntries.length > 0 && sellTarget && (
                  <div className="space-y-2" aria-live="polite">
                    {proxyEntries.map((entry, index) => {
                      const payoutLabel = formatLinePayout(entry.status, sellTarget.price);
                      const payoutClass =
                        entry.status === "valid"
                          ? "text-emerald-300"
                          : entry.status === "invalid"
                            ? "text-rose-300"
                            : "text-neutral-500";
                      return (
                        <div
                          key={entry.id}
                          className={`flex items-center justify-between rounded-2xl border px-4 py-2 font-mono text-sm ${PROXY_STATUS_STYLES[entry.status]}`}
                        >
                          <span className="truncate pr-4">
                            {index + 1}. {entry.value}
                          </span>
                          <div className="flex items-center gap-4 text-xs">
                            <span className="flex items-center gap-2">
                              {entry.status === "checking" && <span className="h-2 w-2 rounded-full bg-amber-300 animate-ping" />}
                              {entry.status === "valid" && <span className="text-emerald-400">✔</span>}
                              {entry.status === "invalid" && <span className="text-rose-400">✕</span>}
                              {entry.status === "idle" && <span className="text-neutral-500">—</span>}
                            </span>
                            <span className={`font-semibold ${payoutClass}`}>{payoutLabel}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-100 disabled:opacity-60"
                    onClick={handleValidateProxies}
                    disabled={isChecking || waitingApproval}
                  >
                    {isChecking ? "Проверяем..." : "Проверить валидность"}
                  </button>
                  {proxyEntries.length > 0 && sellTarget && (
                    <div className="text-sm text-neutral-300">
                      Валидных: <span className="font-semibold text-emerald-300">{sep(validProxyCount)}</span> шт · Вы получите: <span className="font-semibold text-emerald-300">{rub(Math.max(0, Math.round(saleTotal)))}</span>
                    </div>
                  )}
                </div>

                {isValidated && validProxyCount === 0 && (
                  <p className="text-xs text-neutral-500">Нет валидных строк — добавьте другие прокси и повторите проверку.</p>
                )}

                {isValidated && validProxyCount > 0 && !saleFinished && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      className="rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 px-5 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-60"
                      onClick={handleSellProxies}
                      disabled={waitingApproval}
                    >
                      {waitingApproval ? "Ожидание подтверждения..." : "Продать"}
                    </button>
                    <p className="text-xs text-neutral-500">Деньги поступят после подтверждения скупщиком.</p>
                  </div>
                )}

                {(waitingApproval || saleMessage) && (
                  <div className="rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-200">
                    {waitingApproval && (
                      <>
                        <div className="flex items-center gap-2 text-amber-200">
                          <span className="h-2 w-2 rounded-full bg-amber-300 animate-ping" />
                          <span>Ожидаем подтверждение покупки...</span>
                        </div>
                        <p className="mt-2 text-neutral-100">Деньги зачислятся на баланс после подтверждения покупки скупщиком.</p>
                      </>
                    )}
                    {saleMessage && <p className="mt-2 text-neutral-100">{saleMessage}</p>}
                    {saleFinished && (
                      <button
                        className="mt-3 rounded-2xl border border-neutral-700 px-3 py-1 text-xs text-neutral-300"
                        onClick={() => closeSellModal(false, true)}
                      >
                        Закрыть
                      </button>
                    )}
                  </div>
                )}
                {saleRequestError && (
                  <div className="rounded-2xl border border-rose-500/40 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
                    {saleRequestError}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
          </motion.div>
        )}
      </AnimatePresence>

      <footer className="mx-auto max-w-7xl px-4 py-10 text-center text-neutral-600 text-sm">
        {/* Footer note removed per request */}
      </footer>
    </div>
  );
}