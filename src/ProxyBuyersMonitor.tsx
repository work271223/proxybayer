import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { createSale, updateSaleStatus } from "./services/sales";
import { logFunnelEvent } from "./services/funnel";
import { fetchMonitorSnapshotComposite, persistMonitorSnapshotComposite } from "./services/monitorSnapshots";
import { fetchAllGenerationParams } from "./services/generationParams";
import { Buyer, CountryCode, COUNTRY_OPTIONS } from "./types/buyer";
import { AssignmentScope, ContactPolicy, CustomBuyerAssignment } from "./types/admin";
import { MonitorSale, MonitorSnapshotPayload } from "./types/monitor";
import type { GenerationParameters } from "./types/generationParams";
import BuyerCard from "./components/BuyerCard";

// ---------- Utilities ----------
const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;
const randFloat = (min: number, max: number, digits = 2) => +(Math.random() * (max - min) + min).toFixed(digits);
const rub = (n: number) => n.toLocaleString("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });
const sep = (n: number) => n.toLocaleString("ru-RU");
const pickFrom = <T,>(items: T[]): T => items[rand(0, items.length - 1)];

type DeployVariant = "stage1" | "stage2";

const getDeployVariant = (): DeployVariant => {
  // 1) Prefer build-time env (Vite): VITE_DEPLOY_VARIANT=stage1|stage2
  const envVariant = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env?.VITE_DEPLOY_VARIANT;
  if (envVariant === "stage2") return "stage2";
  if (envVariant === "stage1") return "stage1";

  // 2) Allow quick local override in browser
  try {
    const v = window.localStorage.getItem("pb_deploy_variant");
    if (v === "stage2") return "stage2";
  } catch {
    // ignore
  }
  return "stage1";
};

const hashToSeed = (value: string) => {
  // FNV-1a 32-bit
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const mulberry32 = (seed: number) => {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
};

const makeSeededRng = (seedKey: string) => {
  const next = mulberry32(hashToSeed(seedKey));
  const int = (min: number, max: number) => Math.floor(next() * (max - min + 1)) + min;
  const float = (min: number, max: number, digits = 2) => +(next() * (max - min) + min).toFixed(digits);
  const pick = <T,>(items: T[]): T => items[int(0, items.length - 1)];
  return { next, int, float, pick };
};

const getFlagCdnUrl = (countryCode: string, size: 20 | 40 = 20) => {
  const safe = String(countryCode || "").trim().toLowerCase();
  if (!safe || safe.length !== 2) return "";
  return size === 40 ? `https://flagcdn.com/w40/${safe}.png` : `https://flagcdn.com/w20/${safe}.png`;
};

const CountryFlag = ({ code, className }: { code: string; className?: string }) => {
  const url1x = getFlagCdnUrl(code, 20);
  const url2x = getFlagCdnUrl(code, 40);
  if (!url1x) return null;
  return (
    <img
      src={url1x}
      srcSet={`${url1x} 1x, ${url2x} 2x`}
      alt=""
      aria-hidden
      loading="lazy"
      referrerPolicy="no-referrer"
      className={className}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.display = "none";
      }}
    />
  );
};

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

// Shop pricelist (provided by user)
const SHOP_PRICE_BY_TYPE: Record<ProxyType, number> = {
  residential: 110,
  ipv6: 106.6,
  ipv4: 369.2,
};

const MIN_LOT_SHOP = 20;

// Demo/global guardrails (actual ranges are per-proxy-type)
const MIN_PRICE = 80;
const MAX_PRICE = 450;
const MAX_TOTAL_WANTED = 2333;
const SNAPSHOT_VERSION_BASE = 3;

const getSnapshotVersion = () => {
  // stage2 should reseed snapshots automatically
  return getDeployVariant() === "stage2" ? SNAPSHOT_VERSION_BASE + 100 : SNAPSHOT_VERSION_BASE;
};

const clampPrice = (price: number) => Math.min(MAX_PRICE, Math.max(MIN_PRICE, +price.toFixed(2)));

const pickDiscountFactor = (rng: () => number, role?: BuyerRole) => {
  // Must be 5–15% lower than shop => factor 0.85..0.95
  // Slightly different bands by role for variety, but always within the global requirement.
  if (role === "primary") return 0.9 + rng() * 0.05; // 0.90..0.95
  if (role === "stage-anchor") return 0.88 + rng() * 0.06; // 0.88..0.94
  return 0.85 + rng() * 0.07; // 0.85..0.92
};

const priceForProxyType = (proxyType: ProxyType, rng: () => number, role?: BuyerRole) => {
  const base = SHOP_PRICE_BY_TYPE[proxyType] ?? 110;
  const factor = pickDiscountFactor(rng, role);
  return clampPrice(base * factor);
};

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

const LIGHT_PROXY_STATUS_STYLES: Record<ProxyLine["status"], string> = {
  idle: "border-slate-200 bg-slate-50",
  checking: "border-amber-300 bg-amber-50 animate-pulse",
  valid: "border-emerald-200 bg-emerald-50",
  invalid: "border-rose-200 bg-rose-50",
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
  customAssignments?: CustomBuyerAssignment[];
  contactPolicy?: ContactPolicy;
  invalidPercent?: number;
  uiTheme?: "dark" | "light";
  onNavigateToInfoAnchor?: (anchorId?: string) => void;
};

// ========== ПРОКСИ ТИПЫ И СТРАНЫ ==========
type ProxyType = "ipv4" | "ipv6" | "residential";

interface CountryInfo {
  code: string;
  name: string;
  flag: string;
  tier: "tier1" | "tier2" | "tier3";
}

const COUNTRIES_LIST: CountryInfo[] = [
  { code: "RU", name: "Россия", flag: "🇷🇺", tier: "tier1" },
  { code: "US", name: "США", flag: "🇺🇸", tier: "tier1" },
  { code: "FR", name: "Франция", flag: "🇫🇷", tier: "tier1" },
  { code: "DE", name: "Германия", flag: "🇩🇪", tier: "tier1" },
  { code: "GB", name: "Великобритания", flag: "🇬🇧", tier: "tier1" },
  { code: "NL", name: "Нидерланды", flag: "🇳🇱", tier: "tier1" },
  { code: "KZ", name: "Казахстан", flag: "🇰🇿", tier: "tier2" },
  { code: "TR", name: "Турция", flag: "🇹🇷", tier: "tier2" },
  { code: "AU", name: "Австралия", flag: "🇦🇺", tier: "tier2" },
  { code: "FI", name: "Финляндия", flag: "🇫🇮", tier: "tier2" },
  { code: "IT", name: "Италия", flag: "🇮🇹", tier: "tier2" },
  { code: "AZ", name: "Азербайджан", flag: "🇦🇿", tier: "tier2" },
  { code: "NO", name: "Норвегия", flag: "🇳🇴", tier: "tier2" },
  { code: "IN", name: "Индия", flag: "🇮🇳", tier: "tier3" },
  { code: "GR", name: "Греция", flag: "🇬🇷", tier: "tier3" },
  { code: "QA", name: "Катар", flag: "🇶🇦", tier: "tier3" },
  { code: "UA", name: "Украина", flag: "🇺🇦", tier: "tier3" },
  { code: "PL", name: "Польша", flag: "🇵🇱", tier: "tier3" },
  { code: "BY", name: "Беларусь", flag: "🇧🇾", tier: "tier3" },
];

const PRIMARY_GEOS: CountryCode[] = ["Казахстан", "Турция"];
const SECONDARY_GEOS: CountryCode[] = COUNTRY_OPTIONS.filter((geo) => !PRIMARY_GEOS.includes(geo));
const SALES_HISTORY_LIMIT = 50;
const MAX_STAGE = 3;
const GLOBAL_SALES_STORAGE_KEY = "proxyMonitorSalesGlobal";

const readGlobalSalesStore = (): MonitorSale[] => {
  const hasWindow = typeof window !== "undefined";
  if (!hasWindow || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(GLOBAL_SALES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MonitorSale[]) : [];
  } catch {
    return [];
  }
};

const writeGlobalSalesStore = (sales: MonitorSale[]) => {
  const hasWindow = typeof window !== "undefined";
  if (!hasWindow || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(GLOBAL_SALES_STORAGE_KEY, JSON.stringify(sales.slice(0, SALES_HISTORY_LIMIT)));
  } catch {
    // ignore
  }
};

const computeSaleDelay = (saleCounter: number) => (saleCounter < 5 ? rand(5000, 12000) : rand(45000, 420000));

const GEO_TAGS: Record<CountryCode, string> = {
  Казахстан: "kz",
  Турция: "tr",
  США: "us",
  РФ: "ru",
  "Европа Микс": "eu",
  СНГ: "cis",
};

const geoTagFromCode = (geo: CountryCode) => {
  const known = GEO_TAGS[geo];
  if (known) return known;
  const normalized = String(geo).trim();
  if (normalized.length === 2) {
    return normalized.toLowerCase();
  }
  return "mix";
};

const isPrimaryGeo = (geo: CountryCode) => {
  return geo === "Казахстан" || geo === "Турция" || geo === "KZ" || geo === "TR";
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

const RU_NICK_PREFIXES = [
  "скупка",
  "скуп",
  "закуп",
  "закупка",
  "покупаю",
  "куплю",
  "опт",
  "слоты",
  "прокси",
  "поставщик",
  "дилер",
  "рынок",
];

const RU_NICK_TOPICS = [
  "прокси",
  "ipv4",
  "ipv6",
  "vpn",
  "residential",
  "geo",
  "сети",
  "пулы",
  "трафик",
  "слоты",
  "квоты",
];

const RU_NICK_SUFFIX_WORDS = [
  "опт",
  "быстро",
  "сейчас",
  "24_7",
  "в_личку",
  "с_балансом",
  "без_фейков",
  "проверка",
];

const NICK_SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
// Русский суффикс оставляем для редких случаев, но не используем для "абракадабры".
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
  const useRussian = Math.random() < 0.45;
  if (useRussian) {
    const prefix = Math.random() < 0.6 ? pickFrom(RU_NICK_PREFIXES) : pickFrom(NICK_ROOTS_RU);
    const topic = pickFrom(RU_NICK_TOPICS);
    const tag = geoTagFromCode(geo);
    const addSuffixWord = Math.random() < 0.35;
    const suffixWord = addSuffixWord ? pickFrom(RU_NICK_SUFFIX_WORDS) : null;
    const digits = rand(10, 99);
    const parts = [prefix, topic, tag];
    if (suffixWord) parts.push(suffixWord);
    parts.push(String(digits));
    return parts.join("_");
  }

  const root = pickFrom(NICK_ROOTS_EN);
  const tag = geoTagFromCode(geo);
  let suffix = "";
  for (let i = 0; i < 4; i += 1) {
    suffix += NICK_SUFFIX_ALPHABET[rand(0, NICK_SUFFIX_ALPHABET.length - 1)];
  }
  return `@${root}_${tag}${suffix}`;
};

const randomPriceForGeo = (_geo: CountryCode, _stageIndex: number) => {
  // Legacy fallback (kept to minimize diff). New generation uses per-proxy-type pricing.
  return clampPrice(randFloat(90, 140));
};

const createBuyerEntity = ({
  id,
  country,
  minLot,
  totalWanted,
  price,
  stageIndex,
  role,
  topProfileId,
  entryVariant,
  proxyType,
  priceRng,
}: {
  id?: string;
  country: CountryCode;
  minLot: number;
  totalWanted: number;
  price?: number;
  stageIndex: number;
  role: BuyerRole;
  topProfileId?: string;
  entryVariant?: "primary" | "secondary";
  proxyType?: ProxyType;
  priceRng?: () => number;
}): Buyer => {
  const normalizedMinLot = Math.max(MIN_LOT_SHOP, Math.round(minLot));
  const normalizedTotal = normalizeTotalWanted(Math.max(normalizedMinLot, Math.round(totalWanted)), normalizedMinLot);
  return {
    id: id ?? (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `buyer-${Date.now()}-${Math.random()}`),
    nick: randomNick(country),
    totalWanted: normalizedTotal,
    minLot: normalizedMinLot,
    price:
      price !== undefined
        ? clampPrice(price)
        : proxyType
          ? priceForProxyType(proxyType, priceRng ?? Math.random, role)
          : randomPriceForGeo(country, stageIndex),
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

const generateBuyersFromGenerationParams = (
  stageIndex: number,
  params: GenerationParameters,
  countryCode: string,
  proxyType: ProxyType,
  rng: ReturnType<typeof makeSeededRng>,
): Buyer[] => {
  const totalCount = rng.int(
    Math.max(3, Math.min(10, Math.max(1, params.announcements_min))),
    Math.max(3, Math.min(10, Math.max(1, params.announcements_max))),
  );
  let minCount = rng.int(Math.max(0, params.min_slot_count_min), Math.max(0, params.min_slot_count_max));
  let maxCount = rng.int(Math.max(0, params.max_slot_count_min), Math.max(0, params.max_slot_count_max));

  if (minCount + maxCount > totalCount) {
    const overflow = minCount + maxCount - totalCount;
    maxCount = Math.max(0, maxCount - overflow);
  }
  if (minCount + maxCount > totalCount) {
    const overflow = minCount + maxCount - totalCount;
    minCount = Math.max(0, minCount - overflow);
  }
  const regularCount = Math.max(0, totalCount - minCount - maxCount);

  const buyers: Buyer[] = [];
  const makeBuyer = (minLot: number, totalWanted: number, priceMin: number, priceMax: number, role: BuyerRole) => {
    void priceMin;
    void priceMax;
    // Price is strictly derived from shop pricelist for this proxy type.
    const pickedPrice = priceForProxyType(proxyType, rng.next, role);
    buyers.push(
      createBuyerEntity({
        country: countryCode,
        minLot: Math.max(MIN_LOT_SHOP, minLot),
        totalWanted,
        price: pickedPrice,
        stageIndex,
        role,
        proxyType,
        priceRng: rng.next,
      }),
    );
  };

  for (let i = 0; i < minCount; i += 1) {
    const minLot = rng.int(params.min_slot_size_min, params.min_slot_size_max);
    const rawTotal = rng.int(params.min_slot_total_wanted_min, params.min_slot_total_wanted_max);
    makeBuyer(minLot, rawTotal, params.min_slot_price_min, params.min_slot_price_max, "primary");
  }

  for (let i = 0; i < maxCount; i += 1) {
    const minLot = rng.int(params.max_slot_size_min, params.max_slot_size_max);
    const rawTotal = rng.int(params.max_slot_total_wanted_min, params.max_slot_total_wanted_max);
    makeBuyer(minLot, rawTotal, params.max_slot_price_min, params.max_slot_price_max, "primary");
  }

  for (let i = 0; i < regularCount; i += 1) {
    const minLotLower = Math.min(params.min_slot_size_max, params.max_slot_size_max);
    const minLotUpper = Math.max(params.min_slot_size_max, params.max_slot_size_max);
    const minLot = rng.int(minLotLower, minLotUpper);
    const multiplier = rng.int(params.slot_variance_min, params.slot_variance_max);
    const rawTotal = minLot * Math.max(1, multiplier);
    makeBuyer(minLot, rawTotal, params.avg_price_min, params.avg_price_max, "secondary");
  }

  return shuffle(buyers).slice(0, Math.min(10, Math.max(3, totalCount)));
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

// Convert GenerationParameters to StageRule for a specific geo
const convertParamsToRule = (params: GenerationParameters, stageIndex: number): StageRule | null => {
  if (!params) return null;
  try {
    return {
      stage: stageIndex,
      minLotFloor: params.min_slot_size_min,
      anchorCount: [params.min_slot_count_min, params.min_slot_count_max],
      anchorMinLot: [params.min_slot_size_min, params.min_slot_size_max],
      anchorTotal: [params.min_slot_total_wanted_min, params.min_slot_total_wanted_max],
      generalPrimaryMinLot: [params.max_slot_size_min, params.max_slot_size_max],
      generalPrimaryMultiplier: [
        Math.max(1, Math.floor(params.max_slot_total_wanted_min / Math.max(1, params.max_slot_size_max))),
        Math.max(1, Math.floor(params.max_slot_total_wanted_max / Math.max(1, params.max_slot_size_min)))
      ],
      secondaryCount: [params.min_slot_count_min, params.min_slot_count_max],
      secondaryMinLot: [params.min_slot_size_min, params.min_slot_size_max],
      secondaryMultiplier: [
        Math.max(1, Math.floor(params.min_slot_total_wanted_min / Math.max(1, params.min_slot_size_max))),
        Math.max(1, Math.floor(params.min_slot_total_wanted_max / Math.max(1, params.min_slot_size_min)))
      ],
    };
  } catch (error) {
    console.warn("Failed to convert params to rule", error);
    return null;
  }
};

const getGenerationParamsKey = (stageIndex: number, proxyType: string, countryCode: string) => {
  return `${stageIndex}|${proxyType}|${countryCode}`;
};

const applyCountryToBuyers = (buyers: Buyer[], countryCode: string) => {
  return buyers.map((buyer) => ({
    ...buyer,
    country: countryCode,
  }));
};

const generateListingsForGeo = (stageIndex: number, proxyType: ProxyType, countryCode: string) => {
  const deployVariant = getDeployVariant();
  const rng = makeSeededRng(`${deployVariant}|${stageIndex}|${proxyType}|${countryCode}`);
  const count = rng.int(3, 10);

  const baseLotsByStage: Record<number, number[]> = {
    0: [20, 20, 25, 30, 40, 50],
    1: [20, 25, 30, 40, 50, 60, 80],
    2: [20, 30, 40, 50, 60, 80, 100, 120],
    3: [20, 40, 50, 60, 80, 100, 120, 150, 200],
  };
  const lotChoices = baseLotsByStage[stageIndex] ?? baseLotsByStage[0];

  const buyers: Buyer[] = [];
  for (let i = 0; i < count; i += 1) {
    const role: BuyerRole = i === 0 ? "primary" : i === 1 ? "stage-anchor" : "secondary";
    const minLot = Math.max(MIN_LOT_SHOP, rng.pick(lotChoices));
    const maxLots = Math.max(3, Math.floor(MAX_TOTAL_WANTED / minLot));
    const lotsMultiplier = rng.int(3, Math.min(25, maxLots));
    const totalWanted = normalizeTotalWanted(minLot * lotsMultiplier, minLot);
    const price = priceForProxyType(proxyType, rng.next, role);

    buyers.push(
      createBuyerEntity({
        country: countryCode,
        minLot,
        totalWanted,
        price,
        stageIndex,
        role,
        proxyType,
        priceRng: rng.next,
      }),
    );
  }
  return buyers;
};

const generateStageBuyers = (
  stageIndex: number,
  paramsMap: Map<string, GenerationParameters> | undefined,
  proxyType: string,
  countryCode: string,
): Buyer[] => {
  const typedProxy = (proxyType === "ipv4" || proxyType === "ipv6" || proxyType === "residential") ? (proxyType as ProxyType) : "residential";
  const paramsKey = getGenerationParamsKey(stageIndex, typedProxy, countryCode);
  const rawParams = paramsMap?.get(paramsKey);
  const deployVariant = getDeployVariant();
  const rng = makeSeededRng(`${deployVariant}|params|${stageIndex}|${typedProxy}|${countryCode}`);

  if (rawParams) {
    const generated = generateBuyersFromGenerationParams(stageIndex, rawParams, countryCode, typedProxy, rng);
    return applyCountryToBuyers(generated, countryCode);
  }

  return applyCountryToBuyers(generateListingsForGeo(stageIndex, typedProxy, countryCode), countryCode);
};

const shouldReseedSnapshot = (payload: MonitorSnapshotPayload | null, stageIndex: number, proxyType: ProxyType) => {
  if (!payload || !Array.isArray(payload.buyers) || payload.buyers.length === 0) {
    return true;
  }
  if (payload.schemaVersion !== getSnapshotVersion()) {
    return true;
  }
  const buyers = payload.buyers;
  if (buyers.length < 3 || buyers.length > 10) return true;
  if (buyers.some((buyer) => !buyer.meta?.role)) return true;
  if (buyers.some((buyer) => (buyer.meta?.stage ?? stageIndex) !== stageIndex)) return true;
  if (buyers.some((buyer) => buyer.minLot < MIN_LOT_SHOP)) return true;
  if (buyers.some((buyer) => buyer.totalWanted > MAX_TOTAL_WANTED)) return true;

  // Price must be within 5–15% below shop for the selected proxy type
  const base = SHOP_PRICE_BY_TYPE[proxyType] ?? 110;
  const min = base * 0.85;
  const max = base * 0.95;
  if (buyers.some((buyer) => buyer.price < min - 0.01 || buyer.price > max + 0.01)) return true;

  return false;
};

const shouldReseedSnapshotWithParams = (
  payload: MonitorSnapshotPayload | null,
  stageIndex: number,
  countryCode: string,
  params: GenerationParameters,
) => {
  if (!payload || !Array.isArray(payload.buyers) || payload.buyers.length === 0) {
    return true;
  }
  if (payload.schemaVersion !== getSnapshotVersion()) {
    return true;
  }
  const buyers = payload.buyers;
  if (buyers.some((buyer) => !buyer.meta?.role)) {
    return true;
  }
  if (buyers.some((buyer) => (buyer.meta?.stage ?? stageIndex) !== stageIndex)) {
    return true;
  }
  if (buyers.some((buyer) => buyer.country !== countryCode)) {
    return true;
  }
  if (buyers.length < 3 || buyers.length > 10) return true;
  if (buyers.length < params.announcements_min || buyers.length > params.announcements_max) return true;
  if (buyers.some((buyer) => buyer.minLot < MIN_LOT_SHOP)) return true;
  if (buyers.some((buyer) => buyer.totalWanted > MAX_TOTAL_WANTED)) return true;

  const base = SHOP_PRICE_BY_TYPE[params.proxy_type] ?? 110;
  const min = base * 0.85;
  const max = base * 0.95;
  if (buyers.some((buyer) => buyer.price < min - 0.01 || buyer.price > max + 0.01)) return true;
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
      const cappedTotal = normalizeTotalWanted(profile.totalWanted, profile.minLot);
      return {
        ...prev,
        id: prev.id,
        minLot: profile.minLot,
        totalWanted: cappedTotal,
        price: priceForProxyType(ctx.proxyType, Math.random, prev.meta?.role ?? "secondary"),
        meta: { ...prev.meta, baseMinLot: profile.minLot, baseTotal: cappedTotal },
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
      price: priceForProxyType(ctx.proxyType, Math.random, prev.meta?.role ?? "secondary"),
      meta: { ...prev.meta, baseMinLot: nextMinLot, baseTotal: nextTotal, stage: ctx.stageIndex },
    };
  }

  const allowedRange = prev.meta?.role === "stage-anchor" ? ctx.rule.anchorMinLot : undefined;
  const totalRange = prev.meta?.role === "stage-anchor" ? ctx.rule.anchorTotal : undefined;
  const nextMinLot = Math.max(MIN_LOT_SHOP, clampMinLotDelta(prev.minLot, ctx.rule.minLotFloor, allowedRange));
  const nextTotal = clampTotalByPercent(prev.totalWanted, nextMinLot, 0.3, totalRange);
  return {
    ...prev,
    id: prev.id,
    nick: prev.nick,
    minLot: nextMinLot,
    totalWanted: nextTotal,
    price: priceForProxyType(ctx.proxyType, Math.random, prev.meta?.role ?? "secondary"),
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
  const multiplier = isPrimaryGeo(geo) ? randFloat(0.95, 1.08, 3) : randFloat(0.92, 1.12, 3);
  return clampPrice(prevPrice * multiplier);
};

type ReplacementContext = {
  stageIndex: number;
  rule: StageRule;
  proxyType: ProxyType;
};
const buildReplacementContext = (stageIndex: number, proxyType: ProxyType): ReplacementContext => ({
  stageIndex,
  rule: STAGE_RULES[stageIndex] ?? STAGE_RULES[0],
  proxyType,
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
    countryCode: target.country,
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
  options: SaleSimulationOptions,
  globalSales: MonitorSale[],
): FastForwardResult => {
  const now = Date.now();
  let buyersState = Array.isArray(payload.buyers) ? payload.buyers : [];
  let salesState = Array.isArray(globalSales) ? globalSales.slice(0, SALES_HISTORY_LIMIT) : [];
  let saleCounter = Number.isFinite(payload.saleCounter) ? payload.saleCounter : 0;
  let nextSaleAt = Number.isFinite(storedNextSaleAt) ? storedNextSaleAt : now + computeSaleDelay(saleCounter);
  let mutated = false;

  if (nextSaleAt <= 0) {
    nextSaleAt = now + computeSaleDelay(saleCounter);
  }

  // Не воспроизводим все пропущенные сделки сразу при загрузке — планируем первую сделку на будущее
  // Это предотвращает пакетное появление сделок от одного скупщика
  if (nextSaleAt <= now) {
    nextSaleAt = now + computeSaleDelay(saleCounter);
    mutated = true;
  }

  return { buyers: buyersState, sales: salesState, saleCounter, nextSaleAt, mutated };
};

const capTotalWanted = (total: number, minLot: number) => {
  const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const safeMinLot = Number.isFinite(minLot) ? Math.max(1, Math.floor(minLot)) : 1;

  if (safeTotal <= MAX_TOTAL_WANTED) {
    return safeTotal;
  }
  if (safeMinLot > MAX_TOTAL_WANTED) {
    return MAX_TOTAL_WANTED;
  }

  const maxLots = Math.floor(MAX_TOTAL_WANTED / safeMinLot);
  const capped = maxLots * safeMinLot;
  return Math.max(safeMinLot, Math.min(MAX_TOTAL_WANTED, capped));
};

const normalizeTotalWanted = (total: number, minLot: number) => {
  if (minLot <= 0) {
    return capTotalWanted(Math.max(0, Math.floor(total)), 1);
  }
  if (total <= 0) {
    return 0;
  }
  const normalized = Math.ceil(total / minLot) * minLot;
  return capTotalWanted(normalized, minLot);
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
  customAssignments = [],
  contactPolicy = { mode: "standard" },
  invalidPercent = 0,
  uiTheme = "dark",
  onNavigateToInfoAnchor,
}: ProxyBuyersMonitorProps) {
  const stageIndex = Math.min(Math.max(funnelStage?.steps ?? 0, 0), MAX_STAGE);
  const [selectedProxyType, setSelectedProxyType] = useState<ProxyType>("residential");
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [sales, setSales] = useState<MonitorSale[]>([]);
  const [buyersLoading, setBuyersLoading] = useState(true);
  const [buyersError, setBuyersError] = useState<string | null>(null);
  const [generationParams, setGenerationParams] = useState<Map<string, GenerationParameters>>(new Map());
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
  const [selectedCountry, setSelectedCountry] = useState<string>("RU");
  const [showAllCountries, setShowAllCountries] = useState(false);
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
  const [activeBuyerId, setActiveBuyerId] = useState<string | null>(null);

  const resolveBuyerFromHash = useCallback(() => {
    if (typeof window === "undefined") return null;
    const hash = window.location.hash;
    const match = hash.match(/^#\/buyer\/(.+)$/);
    return match ? match[1] : null;
  }, []);

  const navigateToBuyer = useCallback((buyerId: string) => {
    window.location.hash = `#/buyer/${buyerId}`;
  }, []);

  const clearBuyerHash = useCallback(() => {
    window.location.hash = "";
  }, []);

  useEffect(() => {
    const buyerId = resolveBuyerFromHash();
    setActiveBuyerId(buyerId);
    const handleHashChange = () => {
      const id = resolveBuyerFromHash();
      setActiveBuyerId(id);
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, [resolveBuyerFromHash]);

  useEffect(() => {
    const initialSales = readGlobalSalesStore();
    if (initialSales.length) {
      setSales(initialSales);
      salesRef.current = initialSales;
    }
  }, []);

  const replacementGenerator = useMemo(
    () => generateReplacementBuilder(buildReplacementContext(stageIndex, selectedProxyType)),
    [stageIndex, selectedProxyType],
  );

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

  const persistSnapshotPayload = useCallback(
    async (payload: MonitorSnapshotPayload, targetNextSaleMs: number) => {
      const normalizedPayload: MonitorSnapshotPayload = { ...payload, schemaVersion: getSnapshotVersion() };
      try {
        await persistMonitorSnapshotComposite(
          stageIndex,
          selectedProxyType,
          selectedCountry,
          normalizedPayload,
          targetNextSaleMs,
        );
      } catch (error) {
        console.warn("Не удалось сохранить снимок монитора", error);
      }
    },
    [stageIndex, selectedProxyType, selectedCountry],
  );

  const persistSnapshotState = useCallback(
    async (nextSaleAtOverride?: number) => {
      const payload: MonitorSnapshotPayload = {
        buyers: buyersRef.current,
        sales: [],
        saleCounter: saleCounterRef.current,
        schemaVersion: getSnapshotVersion(),
      };
      const fallbackNextSale =
        nextSaleAtOverride ?? nextSaleAt ?? Date.now() + computeSaleDelay(saleCounterRef.current);
      await persistSnapshotPayload(payload, fallbackNextSale);
    },
    [nextSaleAt, persistSnapshotPayload],
  );

  // Load generation parameters
  useEffect(() => {
    let active = true;

    const loadParams = async () => {
      try {
        const params = await fetchAllGenerationParams();
        if (!active) return;
        const paramMap = new Map<string, GenerationParameters>();
        params.forEach((param) => {
          const key = `${param.stage}|${param.proxy_type}|${param.country_code}`;
          paramMap.set(key, param);
        });
        setGenerationParams(paramMap);
      } catch (error) {
        console.warn("Не удалось загрузить параметры генерации", error);
      }
    };

    const handleUpdated = () => {
      loadParams();
    };

    loadParams();
    if (typeof window !== "undefined") {
      window.addEventListener("generation_params_updated", handleUpdated);
    }
    return () => {
      active = false;
      if (typeof window !== "undefined") {
        window.removeEventListener("generation_params_updated", handleUpdated);
      }
    };
  }, []);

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
          const snapshot = await fetchMonitorSnapshotComposite(stageIndex, selectedProxyType, selectedCountry);
          if (snapshot?.payload) {
            snapshotPayload = snapshot.payload;
            snapshotNextSaleAt = snapshot.next_sale_at ? new Date(snapshot.next_sale_at).getTime() : null;
          }
        } catch (error) {
          console.warn("Не удалось загрузить снимок монитора", error);
        }

        const requireReseed = shouldReseedSnapshot(snapshotPayload ?? null, stageIndex, selectedProxyType);

        const paramsKey = `${stageIndex}|${selectedProxyType}|${selectedCountry}`;
        const currentParams = generationParams.get(paramsKey);
        const requireReseedWithParams = currentParams
          ? shouldReseedSnapshotWithParams(snapshotPayload ?? null, stageIndex, selectedCountry, currentParams)
          : false;

        const shouldReseed = currentParams ? requireReseedWithParams : requireReseed;

        if (shouldReseed) {
          const seededBuyers = generateStageBuyers(stageIndex, generationParams, selectedProxyType, selectedCountry);
          snapshotPayload = {
            buyers: seededBuyers,
            sales: [],
            saleCounter: 0,
            schemaVersion: getSnapshotVersion(),
          };
          snapshotNextSaleAt = Date.now() + computeSaleDelay(0);
          await persistSnapshotPayload(snapshotPayload, snapshotNextSaleAt);
        }

        const ensuredSnapshot = snapshotPayload ?? { buyers: [], sales: [], saleCounter: 0, schemaVersion: getSnapshotVersion() };
        const fallbackNextSale = snapshotNextSaleAt ?? Date.now() + computeSaleDelay(ensuredSnapshot.saleCounter ?? 0);
        const globalSales = salesRef.current?.length ? salesRef.current : readGlobalSalesStore();
        const replayed = fastForwardSnapshot(ensuredSnapshot, fallbackNextSale, simulationOptions, globalSales);
        if (!active) return;

        setBuyers(replayed.buyers);
        buyersRef.current = replayed.buyers;
        if (!salesRef.current?.length && replayed.sales.length) {
          setSales(replayed.sales);
          salesRef.current = replayed.sales;
        }
        saleCounterRef.current = replayed.saleCounter;
        setNextSaleAt(replayed.nextSaleAt);
        setBuyersError(null);

        if (replayed.mutated) {
          const payloadToPersist: MonitorSnapshotPayload = {
            buyers: replayed.buyers,
            sales: [],
            saleCounter: replayed.saleCounter,
            schemaVersion: getSnapshotVersion(),
          };
          await persistSnapshotPayload(payloadToPersist, replayed.nextSaleAt);
        }
      } catch (error) {
        console.error("Не удалось загрузить монитор", error);
        if (!active) return;
        setBuyers([]);
        buyersRef.current = [];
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
  }, [stageIndex, selectedProxyType, selectedCountry, generationParams, persistSnapshotPayload, simulationOptions]);

  useEffect(() => {
    buyersRef.current = buyers;
  }, [buyers]);

  useEffect(() => {
    salesRef.current = sales;
  }, [sales]);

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

  const activeBuyer = useMemo(() => {
    if (!activeBuyerId) return null;
    return combinedBuyers.find((b) => b.id === activeBuyerId) ?? null;
  }, [activeBuyerId, combinedBuyers]);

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
      writeGlobalSalesStore(nextSales);
      setBuyers(updatedBuyers);
      buyersRef.current = updatedBuyers;
    }
    const plannedNextSale = now + computeSaleDelay(saleCounterRef.current);
    setNextSaleAt(plannedNextSale);
    const payload: MonitorSnapshotPayload = {
      buyers: buyersRef.current,
      sales: [],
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
          id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `missed-${Date.now()}`,
          buyerId: missed.buyerId,
          buyerNick: missed.nick,
          countryCode: sellTarget.country,
          qty: missed.qty,
          price: missed.price,
          total: Math.round(missed.qty * missed.price),
          ts: Date.now(),
        };
        const nextSales = [saleRecord, ...(salesRef.current ?? [])].slice(0, SALES_HISTORY_LIMIT);
        salesRef.current = nextSales;
        setSales(nextSales);
        writeGlobalSalesStore(nextSales);
        persistSnapshotState().catch((error) => console.warn("Не удалось синхронизировать состояние монитора", error));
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
    navigateToBuyer(buyer.id);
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

    const manualSale: MonitorSale = {
      id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `manual-${Date.now()}`,
      buyerId,
      buyerNick: sellTarget.nick,
      countryCode: sellTarget.country,
      qty: qtyToSell,
      price: buyerPrice,
      total: Math.round(qtyToSell * buyerPrice),
      ts: Date.now(),
    };
    const nextSales = [manualSale, ...(salesRef.current ?? [])].slice(0, SALES_HISTORY_LIMIT);
    setSales(nextSales);
    salesRef.current = nextSales;
    writeGlobalSalesStore(nextSales);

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
    const base = [...combinedBuyers].sort((a, b) => {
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

    const scopedToTab = base.filter((b) => b.country === selectedCountry);
    return applyFunnel(scopedToTab);
  }, [combinedBuyers, funnelStage, stageIndex, selectedCountry]);

  const validProxyCount = proxyEntries.filter((line) => line.status === "valid").length;
  const saleTotal = sellTarget ? validProxyCount * sellTarget.price : 0;
  const funnelHint = funnelStage && funnelStage.lastMinLot !== null
    ? { baseline: funnelStage.lastMinLot, next: funnelStage.lastMinLot + 10, lastCountry: funnelStage.lastCountry }
    : null;

  const SalesTicker = (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Трансляция сделок</p>
      {sales.length === 0 ? (
        <div className="text-sm text-slate-500">Пока нет сделок — лента появится после первых продаж.</div>
      ) : (
        <div className="flex w-full max-w-full min-w-0 gap-3 overflow-x-auto overscroll-x-contain pb-1 pr-2">
          <AnimatePresence initial={false}>
            {sales.map((s) => (
              <motion.div
                key={s.id}
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -16 }}
                transition={{ duration: 0.2 }}
                className="relative overflow-hidden flex-shrink-0 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 min-w-max"
              >
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-blue-600/12 via-indigo-500/8 to-transparent" />
                <div className="pointer-events-none absolute -left-10 -top-10 h-24 w-24 rounded-full bg-blue-500/10 blur-2xl" />
                <div className="flex items-center justify-between gap-3 min-w-[220px]">
                  <div className="flex items-center gap-2">
                    {s.countryCode ? (
                      <CountryFlag code={s.countryCode} className="h-4 w-6 rounded-sm border border-slate-200 bg-white" />
                    ) : null}
                    <div className="text-sm font-semibold text-slate-900">{s.buyerNick}</div>
                  </div>
                  <time className="text-xs text-slate-500">
                    {new Date(s.ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
                  </time>
                </div>
                <div className="mt-1 text-sm text-slate-700">
                  <span className="text-slate-500">Продано:</span> <span className="font-semibold">{sep(s.qty)}</span> шт
                </div>
                <div className="text-sm text-slate-700">
                  <span className="text-slate-500">Сумма:</span> <span className="font-semibold">{rub(s.total)}</span>
                  <span className="text-slate-500"> · {s.price.toFixed(2)} ₽ / шт</span>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );

  const isLight = uiTheme === "light";
  const proxyStatusStyles = isLight ? LIGHT_PROXY_STATUS_STYLES : PROXY_STATUS_STYLES;

  if (activeBuyer) {
    return (
      <BuyerCard
        buyer={activeBuyer}
        userId={userId}
        userEmail={userEmail}
        invalidPercent={invalidPercent}
        funnelStage={funnelStage}
        onFunnelAdvance={onFunnelAdvance}
        onConsumeBuyer={applyBuyerConsumption}
        onPersistSnapshot={persistSnapshotState}
        onClose={clearBuyerHash}
        uiTheme={uiTheme}
      />
    );
  }

  return (
    <div
      className={
        isLight
          ? "relative min-h-screen bg-slate-50 text-slate-900"
          : "relative min-h-screen overflow-hidden bg-gradient-to-br from-neutral-950 via-indigo-900 to-fuchsia-900 text-neutral-100"
      }
    >
      {isLight && (
        <>
          <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/80 backdrop-blur">
            <div className="mx-auto max-w-7xl px-4 py-4 flex items-center justify-between">
              <div>
                <h1 className="text-xl md:text-2xl font-semibold">Объявления</h1>
              </div>
            </div>
          </header>

          <main className="mx-auto max-w-7xl px-4 py-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <aside className="lg:col-span-3 space-y-4">
                <div className="rounded-3xl border border-slate-200 bg-white p-4 lg:sticky lg:top-24">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Фильтры</p>

                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Тип прокси</p>
                    <div className="mt-2 space-y-2">
                      {(["ipv4", "ipv6", "residential"] as const).map((type) => {
                        const active = selectedProxyType === type;
                        return (
                          <button
                            key={type}
                            onClick={() => setSelectedProxyType(type)}
                            className={`w-full rounded-2xl border px-4 py-2 text-left text-sm font-semibold transition ${
                              active
                                ? "border-blue-200 bg-blue-600 text-white"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            {type === "ipv4" && "Приватные IPv4"}
                            {type === "ipv6" && "Приватные IPv6"}
                            {type === "residential" && "Резидентские"}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">GEO</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      {COUNTRIES_LIST.map((country) => {
                        const active = selectedCountry === country.code;
                        return (
                          <button
                            key={country.code}
                            onClick={() => setSelectedCountry(country.code)}
                            className={`rounded-2xl border px-3 py-2 text-xs font-semibold transition ${
                              active
                                ? "border-blue-200 bg-blue-50 text-blue-700"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <CountryFlag code={country.code} className="h-4 w-6 rounded-sm border border-slate-200 bg-white" />
                              <span className="truncate">{country.name}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                    Выбранный тип: <span className="font-semibold text-slate-900">{selectedProxyType}</span>
                    <br />
                    Страна: <span className="font-semibold text-slate-900">{COUNTRIES_LIST.find((c) => c.code === selectedCountry)?.name}</span>
                  </div>
                </div>

                <div className="rounded-3xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Для скупщиков</p>
                  <h3 className="mt-2 text-lg font-semibold text-slate-900">Стать Proxy Buyer</h3>
                  <p className="mt-2 text-sm text-slate-600">
                    Получите доступ к тысячам продавцов и настройте поток заявок под свои GEO.
                  </p>
                  <button
                    className="mt-4 w-full rounded-2xl border border-blue-200 bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                    onClick={() => {
                      if (onNavigateToInfoAnchor) {
                        onNavigateToInfoAnchor("buyer-deposit");
                        return;
                      }
                      setBuyerSignupOpen(true);
                    }}
                  >
                    Подключиться
                  </button>
                </div>
              </aside>

              <section className="lg:col-span-9 space-y-4 min-w-0">
                <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Преимущества площадки</p>
                    <h2 className="mt-1 text-xl md:text-2xl font-semibold text-slate-900">
                      Безопасные сделки и быстрые выплаты — всё под контролем системы
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="relative overflow-hidden rounded-3xl border border-blue-200 bg-gradient-to-br from-blue-600/10 via-indigo-500/6 to-transparent p-4">
                      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-blue-600 to-indigo-600" />
                      <p className="text-sm font-semibold text-slate-900">Безопасные сделки</p>
                      <p className="mt-1 text-sm text-slate-600">Скупщик получает прокси только после проверки системой и подтверждения результата.</p>
                    </div>

                    <div className="relative overflow-hidden rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-600/10 via-teal-500/6 to-transparent p-4">
                      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-600 to-teal-600" />
                      <p className="text-sm font-semibold text-slate-900">Безопасная продажа</p>
                      <p className="mt-1 text-sm text-slate-600">Продавец получает деньги автоматически после подтверждения покупки — без ручных переводов.</p>
                    </div>

                    <div className="relative overflow-hidden rounded-3xl border border-violet-200 bg-gradient-to-br from-violet-600/10 via-fuchsia-500/6 to-transparent p-4">
                      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-600 to-fuchsia-600" />
                      <p className="text-sm font-semibold text-slate-900">Гарантия системы</p>
                      <p className="mt-1 text-sm text-slate-600">Проверка, статусы и история операций фиксируются — спорные случаи решаются по данным платформы.</p>
                    </div>

                    <div className="relative overflow-hidden rounded-3xl border border-amber-200 bg-gradient-to-br from-amber-600/10 via-orange-500/6 to-transparent p-4">
                      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-600 to-orange-600" />
                      <p className="text-sm font-semibold text-slate-900">Много сделок</p>
                      <p className="mt-1 text-sm text-slate-600">Высокая активность и постоянный поток заявок — продажи идут в течение дня.</p>
                    </div>

                    <div className="relative overflow-hidden rounded-3xl border border-sky-200 bg-gradient-to-br from-sky-600/10 via-cyan-500/6 to-transparent p-4">
                      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-sky-600 to-cyan-600" />
                      <p className="text-sm font-semibold text-slate-900">Баланс спроса и предложения</p>
                      <p className="mt-1 text-sm text-slate-600">Система помогает быстро закрывать объёмы: продавцы находят скупщиков, скупщики — поставщиков.</p>
                    </div>

                    <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-br from-slate-900/5 via-slate-500/3 to-transparent p-4">
                      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-slate-700 to-slate-500" />
                      <p className="text-sm font-semibold text-slate-900">Много стран и GEO</p>
                      <p className="mt-1 text-sm text-slate-600">Широкий выбор GEO и типов прокси — под арбитраж, парсинг и любые задачи.</p>
                    </div>
                  </div>
                </div>

                {SalesTicker}

                <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
                  <div className="grid grid-cols-12 gap-x-6 px-4 py-3 text-xs uppercase tracking-wider text-slate-500 bg-slate-50">
                    <div className="col-span-3">Скупщик</div>
                    <div className="col-span-1">Страна VPN</div>
                    <div className="col-span-2 text-right">Скупаем (шт)</div>
                    <div className="col-span-2 text-right">Мин. лот</div>
                    <div className="col-span-2 text-right whitespace-nowrap">Цена / шт</div>
                    <div className="col-span-2 text-center">Действие</div>
                  </div>
                  <div className="divide-y divide-slate-200">
                    {filtered.length === 0 ? (
                      <div className="px-4 py-8 text-center text-sm text-slate-500">
                        Нет подходящих объявлений для текущей стадии воронки.
                      </div>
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
                              className="relative px-4 py-4 hover:bg-slate-50 transition-colors"
                            >
                              <div className="absolute left-2 top-4 bottom-4 w-1 rounded-full bg-blue-600" />
                              <div className="hidden md:grid md:grid-cols-12 md:items-center md:gap-x-6">
                                <div className="col-span-3 flex items-center gap-3 pl-2">
                                  <div>
                                    <div className="font-semibold text-slate-900">{b.nick}</div>
                                    <div className="text-xs text-slate-500">Репутация: {b.reputation}%</div>
                                  </div>
                                </div>
                                <div className="col-span-1 text-sm text-slate-600 truncate">{b.country}</div>
                                <div className="col-span-2 text-right font-semibold">{sep(b.totalWanted)}</div>
                                <div className="col-span-2 text-right">{sep(b.minLot)}</div>
                                <div className="col-span-2 text-right whitespace-nowrap">{b.price.toFixed(2)} ₽</div>
                                <div className="col-span-2 flex justify-end">
                                  <button
                                    onClick={() => handleBuyerAction(b)}
                                    className={`inline-flex items-center justify-center rounded-2xl border px-4 py-2 text-sm font-semibold transition min-w-[150px] whitespace-nowrap ${
                                      canInitiate
                                        ? "border-blue-200 bg-blue-600 text-white hover:bg-blue-700"
                                        : "border-slate-200 bg-slate-100 text-slate-400"
                                    }`}
                                    aria-disabled={!canInitiate}
                                  >
                                    {actionLabel}
                                  </button>
                                </div>
                              </div>

                              <div className="md:hidden">
                                <div className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-3 min-w-0 pl-2">
                                    <div className="min-w-0">
                                      <div className="font-semibold truncate">{b.nick}</div>
                                      <div className="text-xs text-slate-500 truncate">Репутация: {b.reputation}%</div>
                                    </div>
                                  </div>
                                  <div className="text-sm text-slate-600 text-right ml-2 truncate">{b.country}</div>
                                </div>
                                <div className="mt-3 grid grid-cols-3 gap-2">
                                  <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-center">
                                    <div className="text-xs text-slate-500">Скупаем</div>
                                    <div className="font-semibold">{sep(b.totalWanted)}</div>
                                  </div>
                                  <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-center">
                                    <div className="text-xs text-slate-500">Мин.лот</div>
                                    <div className="font-semibold">{sep(b.minLot)}</div>
                                  </div>
                                  <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-center">
                                    <div className="text-xs text-slate-500">Цена</div>
                                    <div className="font-semibold">{b.price.toFixed(2)} ₽</div>
                                  </div>
                                </div>
                                <div className="mt-3">
                                  <button
                                    onClick={() => handleBuyerAction(b)}
                                    className={`w-full inline-flex items-center justify-center rounded-2xl border px-5 py-2 text-sm font-semibold transition ${
                                      canInitiate
                                        ? "border-blue-200 bg-blue-600 text-white hover:bg-blue-700"
                                        : "border-slate-200 bg-slate-100 text-slate-400"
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

                {buyersLoading && (
                  <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
                    Загружаем список скупщиков с Supabase...
                  </div>
                )}
                {buyersError && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                    {buyersError}
                  </div>
                )}
                {geoNotice && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                    {geoNotice}
                  </div>
                )}
              </section>
            </div>
          </main>
        </>
      )}

      {!isLight && (
        <>
          <div className="pointer-events-none absolute inset-0">
        <motion.div
          aria-hidden
          className="absolute -top-40 left-1/2 h-[560px] w-[560px] -translate-x-1/2 rounded-full bg-fuchsia-500/12 blur-2xl"
          animate={{ opacity: [0.6, 0.95, 0.6], scale: [1, 1.06, 1] }}
          transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.div
          aria-hidden
          className="absolute -bottom-52 -left-44 h-[640px] w-[640px] rounded-full bg-cyan-500/8 blur-2xl"
          animate={{ opacity: [0.5, 0.85, 0.5], scale: [1, 1.08, 1] }}
          transition={{ duration: 10, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.div
          aria-hidden
          className="absolute top-1/3 -right-52 h-[600px] w-[600px] rounded-full bg-indigo-500/8 blur-2xl"
          animate={{ opacity: [0.45, 0.75, 0.45], scale: [1, 1.06, 1] }}
          transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }}
        />
      </div>

      {/* Header */}
      <header className="sticky top-0 z-20 backdrop-blur-sm bg-neutral-950/60 border-b border-white/10">
        <div className="mx-auto max-w-7xl px-4 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight">&nbsp;</h1>
            {/* MVP label removed */}
          </div>
          {/* header stats moved into hero for clearer placement */}
        </div>
      </header>

      {/* Content */}
      <main className="relative z-10 mx-auto max-w-7xl px-4 py-6 space-y-6">
        <section className="rounded-3xl border border-white/15 bg-neutral-950/55 p-6 md:p-8 shadow-2xl relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-indigo-500/15 via-fuchsia-500/10 to-cyan-500/10 pointer-events-none rounded-3xl opacity-60" />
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
              <div className="rounded-2xl border border-white/15 bg-neutral-950/50 p-4 text-center">
                <p className="text-sm text-neutral-400">Сделок в сутки</p>
                <p className="text-2xl font-semibold text-emerald-300">500+</p>
                <p className="text-xs text-neutral-500">Средний темп продаж</p>
              </div>
              <div className="rounded-2xl border border-white/15 bg-neutral-950/50 p-4 text-center">
                <p className="text-sm text-neutral-400">Активные скупщики</p>
                <p className="text-2xl font-semibold text-indigo-300">300+</p>
                <p className="text-xs text-neutral-500">и более 1 000 продавцов</p>
              </div>
            </div>
            {/* Stats moved — slot left empty here (rendered with search controls) */}
          </div>
        </section>

        {/* PROXY TYPES AND COUNTRIES TABS */}
        <section className="rounded-3xl border border-white/15 bg-neutral-950/55 p-6 space-y-4">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">Фильтр по типам</p>
            <h3 className="text-xl font-semibold mt-2">Выберите тип прокси</h3>
          </div>
          
          {/* Proxy Type Tabs */}
          <div className="flex gap-2 border-b border-white/10 pb-4 overflow-x-auto">
            {(['ipv4', 'ipv6', 'residential'] as const).map((type) => (
              <button
                key={type}
                onClick={() => setSelectedProxyType(type)}
                className={`px-4 py-2 rounded-t-2xl font-semibold text-sm whitespace-nowrap transition border ${
                  selectedProxyType === type
                    ? 'border-white/15 bg-gradient-to-r from-indigo-500/25 via-fuchsia-500/20 to-cyan-500/15 text-white'
                    : 'border-white/15 bg-neutral-950/45 text-neutral-200 hover:bg-white/10'
                }`}
              >
                {type === 'ipv4' && 'Приватные IPv4'}
                {type === 'ipv6' && 'Приватные IPv6'}
                {type === 'residential' && 'Резидентские'}
              </button>
            ))}
          </div>

          {/* Country Subtabs */}
          <div>
            <p className="text-xs uppercase tracking-widest text-neutral-500 mb-3">Страны</p>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-1.5">
              {COUNTRIES_LIST.slice(0, 8).map((country) => (
                <button
                  key={country.code}
                  onClick={() => setSelectedCountry(country.code)}
                  className={`rounded-xl px-2 py-1.5 text-xs font-medium transition border ${
                    selectedCountry === country.code
                      ? 'border-white/15 bg-gradient-to-r from-emerald-500/20 to-cyan-500/15 text-white'
                      : 'border-white/15 bg-neutral-950/45 text-neutral-100 hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center gap-1">
                    <CountryFlag code={country.code} className="h-4 w-6 rounded-sm border border-white/15 bg-neutral-900/40" />
                    <span className="truncate">{country.name}</span>
                  </div>
                </button>
              ))}
            </div>

            {/* Show More Countries */}
            {COUNTRIES_LIST.length > 8 && (
              <details className="mt-3">
                <summary className="cursor-pointer inline-block px-3 py-1.5 rounded-lg bg-neutral-800/50 border border-neutral-700 hover:border-emerald-500/50 hover:bg-emerald-500/10 text-xs font-medium text-neutral-300 hover:text-emerald-100 transition">
                  + Показать ещё {COUNTRIES_LIST.length - 8} стран
                </summary>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-1.5 mt-3">
                  {COUNTRIES_LIST.slice(8).map((country) => (
                    <button
                      key={country.code}
                      onClick={() => setSelectedCountry(country.code)}
                      className={`rounded-xl px-2 py-1.5 text-xs font-medium transition border ${
                        selectedCountry === country.code
                          ? 'border-white/15 bg-gradient-to-r from-emerald-500/20 to-cyan-500/15 text-white'
                          : 'border-white/15 bg-neutral-950/45 text-neutral-100 hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                            <CountryFlag code={country.code} className="h-4 w-6 rounded-sm border border-white/15 bg-neutral-900/40" />
                        <span className="truncate">{country.name}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </details>
            )}
          </div>

          <div className="text-sm text-neutral-400 pt-2 border-t border-white/10">
            Выбранный тип: <span className="font-semibold text-white">{selectedProxyType === 'ipv4' ? 'Приватные IPv4' : selectedProxyType === 'ipv6' ? 'Приватные IPv6' : 'Резидентские'}</span> · 
            Страна: <span className="font-semibold text-white">{COUNTRIES_LIST.find(c => c.code === selectedCountry)?.name}</span>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Buyers table */}
        <section className="lg:col-span-12">
          {/* Controls */}
            <div className="mb-4 space-y-3">
            <div className="flex flex-col md:flex-row gap-3 min-w-0">
              <div className="flex-1 min-w-0 rounded-2xl border border-white/15 bg-neutral-950/55 px-4 py-3">
                <p className="text-xs uppercase tracking-wider text-neutral-500 mb-2">Трансляция сделок</p>
                {sales.length === 0 ? (
                  <div className="text-sm text-neutral-400">Пока нет сделок — лента появится после первых продаж.</div>
                ) : (
                  <div className="flex w-full max-w-full min-w-0 gap-3 overflow-x-auto overscroll-x-contain pb-1 pr-2">
                    <AnimatePresence initial={false}>
                      {sales.map((s) => (
                        <motion.div
                          key={s.id}
                          initial={{ opacity: 0, x: 16 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -16 }}
                          transition={{ duration: 0.2 }}
                          className="flex-shrink-0 rounded-2xl border border-white/15 bg-neutral-950/45 px-3 py-2 min-w-max"
                        >
                          <div className="flex items-center justify-between gap-3 min-w-[220px]">
                            <div className="flex items-center gap-2">
                              {s.countryCode ? (
                                <CountryFlag code={s.countryCode} className="h-4 w-6 rounded-sm border border-white/15 bg-white/5" />
                              ) : null}
                              <div className="text-sm font-medium">{s.buyerNick}</div>
                            </div>
                            <time className="text-xs text-neutral-500">{new Date(s.ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</time>
                          </div>
                          <div className="mt-1 text-sm">
                            <span className="text-neutral-400">Продано:</span> <span className="font-semibold">{sep(s.qty)}</span> шт
                          </div>
                          <div className="text-sm">
                            <span className="text-neutral-400">Сумма:</span> <span className="font-semibold">{rub(s.total)}</span>
                            <span className="text-neutral-500"> · {s.price.toFixed(2)} ₽ / шт</span>
                          </div>
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </div>
            {buyersLoading && (
              <div className="md:col-span-3 rounded-2xl border border-white/15 bg-neutral-950/55 px-4 py-2 text-sm text-neutral-200">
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

          <div className="overflow-hidden rounded-3xl border border-white/15 bg-neutral-950/55 shadow-2xl">
            <div className="grid grid-cols-12 gap-x-6 px-4 py-3 text-xs uppercase tracking-wider text-neutral-400">
              <div className="col-span-3">Скупщик</div>
              <div className="col-span-1">Страна VPN</div>
              <div className="col-span-2 text-right">Скупаем (шт)</div>
              <div className="col-span-2 text-right">Мин. лот</div>
              <div className="col-span-1 text-right">Цена / шт</div>
              <div className="col-span-3 text-center">Действие</div>
            </div>
            <div className="divide-y divide-white/10">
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
                        className="px-4 py-4 hover:bg-white/5 transition-colors"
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
                                className={`w-full inline-flex items-center justify-center rounded-2xl border px-5 py-2 text-sm font-semibold transition ${
                                  canInitiate
                                    ? "border-white/15 bg-gradient-to-r from-emerald-500/25 to-cyan-500/15 text-white hover:from-emerald-500/30 hover:to-cyan-500/20"
                                    : "border-white/10 bg-white/5 text-neutral-300"
                                }`}
                                aria-disabled={!canInitiate}
                              >
                                {actionLabel}
                              </button>
                            </div>
                          </div>

                          {/* Desktop row */}
                          <div className="hidden md:grid md:grid-cols-12 md:items-center md:gap-x-6">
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
                                className={`inline-flex items-center justify-center rounded-2xl border px-5 py-2 text-sm font-semibold transition min-w-[170px] ${
                                  canInitiate
                                    ? "border-white/15 bg-gradient-to-r from-emerald-500/25 to-cyan-500/15 text-white hover:from-emerald-500/30 hover:to-cyan-500/20"
                                    : "border-white/10 bg-white/5 text-neutral-300"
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
        </div>

        <section className="rounded-3xl border border-white/15 bg-neutral-950/55 p-6 space-y-4">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">Как продать прокси</p>
            <h3 className="text-2xl font-semibold">Три шага до выплаты</h3>
          </div>
          <ol className="space-y-3 text-sm text-neutral-300">
            <li className="flex gap-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-white/5 text-xs font-semibold">1</span>
              Выберите скупщика из списка и откройте сделку. Система подскажет актуальный GEO и минимальный слот.
            </li>
            <li className="flex gap-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-white/5 text-xs font-semibold">2</span>
              Вставьте прокси в формате <code className="bg-neutral-900/80 px-1 py-0.5 rounded">ip:port:login:pass</code>, дождитесь проверки и отправьте заявку.
            </li>
            <li className="flex gap-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-white/5 text-xs font-semibold">3</span>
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
            onClick={() => {
              if (onNavigateToInfoAnchor) {
                onNavigateToInfoAnchor("buyer-deposit");
                return;
              }
              setBuyerSignupOpen(true);
            }}
          >
            Подключиться
          </button>
        </section>
      </main>

        </>
      )}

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
                    navigateToBuyer(target.id);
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
            <div className={isLight ? "absolute inset-0 bg-slate-900/35" : "absolute inset-0 bg-black/60"} />
            <div className="absolute inset-0 flex items-start justify-center overflow-y-auto p-4">
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.98 }}
                transition={{ duration: 0.2 }}
                className={
                  isLight
                    ? "w-full max-w-3xl rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl max-h-[90vh] flex flex-col text-slate-900"
                    : "w-full max-w-3xl rounded-3xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl max-h-[90vh] flex flex-col"
                }
              >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p
                    className={
                      isLight
                        ? "text-xs uppercase tracking-[0.3em] text-slate-500"
                        : "text-xs uppercase tracking-[0.3em] text-neutral-500"
                    }
                  >
                    проверка прокси
                  </p>
                  <h3 className="text-2xl font-semibold">{sellTarget.nick}</h3>
                  <p className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-400"}>
                    Страна: {sellTarget.country} · Цена: {sellTarget.price.toFixed(2)} ₽ / шт
                  </p>
                  <p className={isLight ? "text-xs text-slate-500 mt-1" : "text-xs text-neutral-500 mt-1"}>
                    Мин. слот: {sep(sellTarget.minLot)} шт · Требуемо: {sep(sellTarget.totalWanted)} шт
                  </p>
                </div>
                <button
                  className={
                    isLight
                      ? "rounded-2xl border border-slate-300 px-3 py-1 text-xs text-slate-600 disabled:opacity-40"
                      : "rounded-2xl border border-neutral-700 px-3 py-1 text-xs text-neutral-400 disabled:opacity-40"
                  }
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
                    <span className={isLight ? "text-sm text-slate-600" : "text-sm text-neutral-400"}>
                      Добавьте прокси (по одному в строку)
                    </span>
                    <span className={isLight ? "text-sm text-slate-500" : "text-sm text-neutral-500"}>
                      Строк: <span className={isLight ? "font-semibold text-slate-900" : "font-semibold"}>{proxyText.split("\n").filter(Boolean).length}</span>
                    </span>
                  </div>
                  <div className="relative mt-2">
                    <div
                      className={
                        isLight
                          ? "absolute left-3 top-3 bottom-3 w-12 pr-3 text-right text-slate-400 font-mono text-sm pointer-events-none overflow-hidden"
                          : "absolute left-3 top-3 bottom-3 w-12 pr-3 text-right text-neutral-500 font-mono text-sm pointer-events-none overflow-hidden"
                      }
                    >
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
                      className={
                        isLight
                          ? "mt-0 pl-16 w-full rounded-2xl border border-slate-300 bg-slate-50 px-4 py-3 font-mono text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60"
                          : "mt-0 pl-16 w-full rounded-2xl border border-neutral-800 bg-neutral-950/60 px-4 py-3 font-mono text-sm text-neutral-100 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/40 disabled:opacity-60"
                      }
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
                {validationError && (
                  <p className={isLight ? "text-sm text-rose-600" : "text-sm text-rose-400"}>{validationError}</p>
                )}
                {geoMismatch && <p className={isLight ? "text-sm text-amber-700" : "text-sm text-amber-300"}>{geoMismatch}</p>}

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
                          className={`flex items-center justify-between rounded-2xl border px-4 py-2 font-mono text-sm ${proxyStatusStyles[entry.status]}`}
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
                    className={
                      isLight
                        ? "rounded-2xl border border-blue-200 bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                        : "rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-100 disabled:opacity-60"
                    }
                    onClick={handleValidateProxies}
                    disabled={isChecking || waitingApproval}
                  >
                    {isChecking ? "Проверяем..." : "Проверить валидность"}
                  </button>
                  {proxyEntries.length > 0 && sellTarget && (
                    <div className={isLight ? "text-sm text-slate-700" : "text-sm text-neutral-300"}>
                      Валидных:{" "}
                      <span className={isLight ? "font-semibold text-slate-900" : "font-semibold text-emerald-300"}>
                        {sep(validProxyCount)}
                      </span>{" "}
                      шт · Вы получите:{" "}
                      <span className={isLight ? "font-semibold text-slate-900" : "font-semibold text-emerald-300"}>
                        {rub(Math.max(0, Math.round(saleTotal)))}
                      </span>
                    </div>
                  )}
                </div>

                {isValidated && validProxyCount === 0 && (
                  <p className={isLight ? "text-xs text-slate-500" : "text-xs text-neutral-500"}>
                    Нет валидных строк — добавьте другие прокси и повторите проверку.
                  </p>
                )}

                {isValidated && validProxyCount > 0 && !saleFinished && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      className={
                        isLight
                          ? "rounded-2xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                          : "rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 px-5 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-60"
                      }
                      onClick={handleSellProxies}
                      disabled={waitingApproval}
                    >
                      {waitingApproval ? "Ожидание подтверждения..." : "Продать"}
                    </button>
                    <p className={isLight ? "text-xs text-slate-500" : "text-xs text-neutral-500"}>
                      Деньги поступят после подтверждения скупщиком.
                    </p>
                  </div>
                )}

                {(waitingApproval || saleMessage) && (
                  <div
                    className={
                      isLight
                        ? "rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
                        : "rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-200"
                    }
                  >
                    {waitingApproval && (
                      <>
                        <div className={isLight ? "flex items-center gap-2 text-amber-700" : "flex items-center gap-2 text-amber-200"}>
                          <span className="h-2 w-2 rounded-full bg-amber-300 animate-ping" />
                          <span>Ожидаем подтверждение покупки...</span>
                        </div>
                        <p className={isLight ? "mt-2 text-slate-900" : "mt-2 text-neutral-100"}>
                          Деньги зачислятся на баланс после подтверждения покупки скупщиком.
                        </p>
                      </>
                    )}
                    {saleMessage && <p className={isLight ? "mt-2 text-slate-900" : "mt-2 text-neutral-100"}>{saleMessage}</p>}
                    {saleFinished && (
                      <button
                        className={
                          isLight
                            ? "mt-3 rounded-2xl border border-slate-300 px-3 py-1 text-xs text-slate-700"
                            : "mt-3 rounded-2xl border border-neutral-700 px-3 py-1 text-xs text-neutral-300"
                        }
                        onClick={() => closeSellModal(false, true)}
                      >
                        Закрыть
                      </button>
                    )}
                  </div>
                )}
                {saleRequestError && (
                  <div
                    className={
                      isLight
                        ? "rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                        : "rounded-2xl border border-rose-500/40 bg-rose-500/5 px-4 py-3 text-sm text-rose-200"
                    }
                  >
                    {saleRequestError}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
          </motion.div>
        )}
      </AnimatePresence>

      <footer className={isLight ? "mx-auto max-w-7xl px-4 py-10 text-center text-slate-500 text-sm" : "mx-auto max-w-7xl px-4 py-10 text-center text-neutral-600 text-sm"}>
        {/* Footer note removed per request */}
      </footer>
    </div>
  );
}
