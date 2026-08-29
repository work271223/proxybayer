import { supabase } from "../lib/supabaseClient";
import {
  GenerationParameters,
  PriceCalculatorInput,
  PriceCalculatorOutput,
  DEFAULT_GENERATION_PARAMETERS,
} from "../types/generationParams";

const TABLE = "generation_parameters";
const API_ENDPOINT = "/api/generation-params";
const ADMIN_TOKEN_STORAGE_KEY = "proxyAdminApiToken";

const LOCAL_STORAGE_KEY = "proxyGenerationParamsLocalV1";

const canUseLocalStorage = () => typeof window !== "undefined" && !!window.localStorage;

const readLocalParams = (): GenerationParameters[] => {
  if (!canUseLocalStorage()) return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GenerationParameters[]) : [];
  } catch {
    return [];
  }
};

const writeLocalParams = (items: GenerationParameters[]) => {
  if (!canUseLocalStorage()) return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
};

const upsertLocalParam = (param: GenerationParameters): GenerationParameters => {
  const list = readLocalParams();
  const idx = list.findIndex(
    (p) => p.stage === param.stage && p.proxy_type === param.proxy_type && p.country_code === param.country_code,
  );
  const next: GenerationParameters = {
    ...param,
    updated_at: new Date().toISOString(),
  };
  if (idx >= 0) {
    const clone = [...list];
    clone[idx] = { ...clone[idx], ...next };
    writeLocalParams(clone);
  } else {
    writeLocalParams([...list, next]);
  }
  return next;
};

const notifyUpdated = () => {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event("generation_params_updated"));
  } catch {
    // ignore
  }
};

const readAdminToken = () => {
  if (!canUseLocalStorage()) return null;
  try {
    const raw = window.localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY);
    const token = typeof raw === "string" ? raw.trim() : "";
    return token.length ? token : null;
  } catch {
    return null;
  }
};

const canUseApi = () => typeof window !== "undefined" && typeof window.fetch === "function";

const fetchJson = async <T,>(input: RequestInfo | URL, init?: RequestInit): Promise<T> => {
  const res = await fetch(input, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const message = text || `HTTP ${res.status}`;
    throw new Error(message);
  }
  return (await res.json()) as T;
};

type ApiListResponse = { data: GenerationParameters[] };
type ApiSingleResponse = { data: GenerationParameters | null };

const tryFetchAllFromApi = async (): Promise<GenerationParameters[] | null> => {
  if (!canUseApi()) return null;
  try {
    const out = await fetchJson<ApiListResponse>(API_ENDPOINT, { method: "GET" });
    return Array.isArray(out?.data) ? out.data : [];
  } catch {
    return null;
  }
};

const trySaveViaApi = async (params: GenerationParameters): Promise<GenerationParameters | null> => {
  if (!canUseApi()) return null;
  const token = readAdminToken();
  if (!token) return null;

  const out = await fetchJson<ApiSingleResponse>(API_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-admin-token": token,
    },
    body: JSON.stringify(params),
  });

  return out?.data ?? null;
};

// ======== FETCH OPERATIONS ========

/**
 * Fetch generation parameters for a specific combination (stage/type/country)
 */
export async function fetchGenerationParams(
  stage: number,
  proxyType: string,
  countryCode: string
): Promise<GenerationParameters | null> {
  // Prefer server API (works even when Supabase RLS blocks anon)
  if (canUseApi()) {
    try {
      const query = new URLSearchParams({
        stage: String(stage),
        proxy_type: proxyType,
        country_code: countryCode,
      });
      const out = await fetchJson<ApiListResponse>(`${API_ENDPOINT}?${query.toString()}`, { method: "GET" });
      const list = Array.isArray(out?.data) ? out.data : [];
      return list[0] ?? null;
    } catch {
      // fall through
    }
  }

  try {
    const { data, error } = await supabase
      .from(TABLE)
      .select("*")
      .eq("stage", stage)
      .eq("proxy_type", proxyType)
      .eq("country_code", countryCode)
      .maybeSingle();

    if (error) {
      console.warn("Error fetching generation params (Supabase), falling back to localStorage:", error);
      const local = readLocalParams().find(
        (p) => p.stage === stage && p.proxy_type === (proxyType as any) && p.country_code === countryCode,
      );
      return local ?? null;
    }

    return (data as GenerationParameters) || null;
  } catch (error) {
    console.warn("Failed to fetch generation params (Supabase), falling back to localStorage", error);
    const local = readLocalParams().find(
      (p) => p.stage === stage && p.proxy_type === (proxyType as any) && p.country_code === countryCode,
    );
    return local ?? null;
  }
}

/**
 * Fetch all generation parameters (for admin panel)
 */
export async function fetchAllGenerationParams(): Promise<GenerationParameters[]> {
  const apiData = await tryFetchAllFromApi();
  if (apiData) {
    writeLocalParams(apiData);
    return apiData;
  }

  try {
    const { data, error } = await supabase
      .from(TABLE)
      .select("*")
      .order("stage")
      .order("proxy_type")
      .order("country_code");

    if (error) {
      console.warn("Error fetching all generation params (Supabase), falling back to localStorage:", error);
      return readLocalParams();
    }

    return (data as GenerationParameters[]) || [];
  } catch (error) {
    console.warn("Failed to fetch all generation params (Supabase), falling back to localStorage", error);
    return readLocalParams();
  }
}

/**
 * Get parameters for a combination, with fallback to defaults
 */
export async function getGenerationParamsWithDefaults(
  stage: number,
  proxyType: string,
  countryCode: string
): Promise<GenerationParameters> {
  const stored = await fetchGenerationParams(stage, proxyType, countryCode);
  if (stored) {
    return stored;
  }
  return {
    ...DEFAULT_GENERATION_PARAMETERS,
    stage,
    proxy_type: proxyType as 'ipv4' | 'ipv6' | 'residential',
    country_code: countryCode,
  };
}

// ======== SAVE OPERATIONS ========

/**
 * Save or update generation parameters (upsert)
 */
export async function saveGenerationParams(
  params: GenerationParameters
): Promise<GenerationParameters | null> {
  try {
    const viaApi = await trySaveViaApi(params);
    if (viaApi) {
      upsertLocalParam(viaApi);
      notifyUpdated();
      return viaApi;
    }
  } catch (error) {
    console.warn("API save failed, falling back", error);
  }

  try {
    const { data, error } = await supabase
      .from(TABLE)
      .upsert(
        {
          stage: params.stage,
          proxy_type: params.proxy_type,
          country_code: params.country_code,
          announcements_min: params.announcements_min,
          announcements_max: params.announcements_max,
          regeneration_time_min: params.regeneration_time_min,
          regeneration_time_max: params.regeneration_time_max,
          min_slot_size_min: params.min_slot_size_min,
          min_slot_size_max: params.min_slot_size_max,
          min_slot_total_wanted_min: params.min_slot_total_wanted_min,
          min_slot_total_wanted_max: params.min_slot_total_wanted_max,
          min_slot_count_min: params.min_slot_count_min,
          min_slot_count_max: params.min_slot_count_max,
          min_slot_price_min: params.min_slot_price_min,
          min_slot_price_max: params.min_slot_price_max,
          max_slot_size_min: params.max_slot_size_min,
          max_slot_size_max: params.max_slot_size_max,
          max_slot_total_wanted_min: params.max_slot_total_wanted_min,
          max_slot_total_wanted_max: params.max_slot_total_wanted_max,
          max_slot_count_min: params.max_slot_count_min,
          max_slot_count_max: params.max_slot_count_max,
          max_slot_price_min: params.max_slot_price_min,
          max_slot_price_max: params.max_slot_price_max,
          avg_price_min: params.avg_price_min,
          avg_price_max: params.avg_price_max,
          slot_variance_min: params.slot_variance_min,
          slot_variance_max: params.slot_variance_max,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "stage,proxy_type,country_code" }
      );

    if (error) {
      console.warn("Error saving generation params (Supabase), saving to localStorage instead:", error);
      const stored = upsertLocalParam(params);
      notifyUpdated();
      return stored;
    }

    const stored = (data?.[0] ?? null) as GenerationParameters | null;
    if (stored) {
      upsertLocalParam(stored);
    }
    notifyUpdated();
    return stored;
  } catch (error) {
    console.warn("Failed to save generation params (Supabase), saving to localStorage instead", error);
    const stored = upsertLocalParam(params);
    notifyUpdated();
    return stored;
  }
}

// ======== PRICE CALCULATOR ========

/**
 * Calculate min/max/avg price based on base price and margin percentage
 * Examples:
 * - Base: 266₽, Margin: +5% to +10% → ~279₽ to ~292₽
 * - Base: 266₽, Margin: -5% to +5% → ~252₽ to ~279₽
 */
export function calculatePricingFromMargin(
  input: PriceCalculatorInput
): PriceCalculatorOutput {
  const basePrice = input.base_price;
  const marginMin = input.margin_min;
  const marginMax = input.margin_max;

  // Calculate min and max prices with margins
  const minPrice = basePrice * (1 + marginMin / 100);
  const maxPrice = basePrice * (1 + marginMax / 100);
  const avgPrice = (minPrice + maxPrice) / 2;

  return {
    min_price: Math.round(minPrice * 100) / 100,
    max_price: Math.round(maxPrice * 100) / 100,
    avg_price: Math.round(avgPrice * 100) / 100,
  };
}

// ======== VALIDATION ========

/**
 * Validate generation parameters for consistency
 */
export function validateGenerationParameters(params: GenerationParameters): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  // Check basic ranges
  if (params.announcements_min > params.announcements_max) {
    errors.push("Announcements min must be <= max");
  }

  if (params.min_slot_size_min > params.min_slot_size_max) {
    errors.push("Min slot size min must be <= max");
  }

  if (params.min_slot_total_wanted_min > params.min_slot_total_wanted_max) {
    errors.push("Min slot total wanted min must be <= max");
  }

  // Check that total is divisible by min slot
  if (params.min_slot_total_wanted_min % params.min_slot_size_min !== 0) {
    errors.push("Min slot total must be divisible by min slot size");
  }

  if (params.avg_price_min > params.avg_price_max) {
    errors.push("Average price min must be <= max");
  }

  // Check max slot parameters
  if (params.max_slot_size_min > params.max_slot_size_max) {
    errors.push("Max slot size min must be <= max");
  }

  if (params.max_slot_total_wanted_min > params.max_slot_total_wanted_max) {
    errors.push("Max slot total wanted min must be <= max");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
