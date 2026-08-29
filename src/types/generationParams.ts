// Type definitions for generation parameters
// Used to manage dynamic generation of proxy advertisements

export interface GenerationParameters {
  id?: string;
  stage: number; // 0-3
  proxy_type: 'ipv4' | 'ipv6' | 'residential';
  country_code: string; // 2-char code (RU, US, etc.)

  // 1. Number of announcements
  announcements_min: number;
  announcements_max: number;

  // 2. Time between generation of new announcements (in milliseconds)
  // Does NOT apply to min/max slot announcements
  regeneration_time_min: number;
  regeneration_time_max: number;

  // 3. Parameters for "minimum slot" announcements
  min_slot_size_min: number; // Minimum size of the min slot
  min_slot_size_max: number; // Maximum size of the min slot
  min_slot_total_wanted_min: number; // Min total quantity wanted
  min_slot_total_wanted_max: number; // Max total quantity wanted
  min_slot_count_min: number; // Min number of min-slot announcements
  min_slot_count_max: number; // Max number of min-slot announcements
  min_slot_price_min: number; // Price range for min slot
  min_slot_price_max: number;

  // 4. Parameters for "maximum slot" announcements
  max_slot_size_min: number;
  max_slot_size_max: number;
  max_slot_total_wanted_min: number;
  max_slot_total_wanted_max: number;
  max_slot_count_min: number;
  max_slot_count_max: number;
  max_slot_price_min: number;
  max_slot_price_max: number;

  // 5. Average price per unit
  avg_price_min: number;
  avg_price_max: number;

  // 6. Variance between min_slot and total for regular announcements
  slot_variance_min: number;
  slot_variance_max: number;

  created_at?: string;
  updated_at?: string;
}

// For quick price calculation
export interface PriceCalculatorInput {
  base_price: number; // Price in your shop (e.g., 266 ₽)
  margin_min: number; // Margin percentage (-10 to +50)
  margin_max: number; // Margin percentage (-10 to +50)
}

export interface PriceCalculatorOutput {
  min_price: number;
  max_price: number;
  avg_price: number;
}

// Default parameters for each combination
export const DEFAULT_GENERATION_PARAMETERS: GenerationParameters = {
  stage: 0,
  proxy_type: 'residential',
  country_code: 'RU',
  announcements_min: 3,
  announcements_max: 10,
  regeneration_time_min: 600000, // 10 minutes
  regeneration_time_max: 1800000, // 30 minutes
  min_slot_size_min: 20,
  min_slot_size_max: 60,
  min_slot_total_wanted_min: 120,
  min_slot_total_wanted_max: 600,
  min_slot_count_min: 1,
  min_slot_count_max: 4,
  // Prices in monitor are calculated from shop pricelist; these defaults mainly affect admin UI.
  min_slot_price_min: 95,
  min_slot_price_max: 105,
  max_slot_size_min: 60,
  max_slot_size_max: 220,
  max_slot_total_wanted_min: 600,
  max_slot_total_wanted_max: 2200,
  max_slot_count_min: 1,
  max_slot_count_max: 2,
  max_slot_price_min: 95,
  max_slot_price_max: 105,
  avg_price_min: 95,
  avg_price_max: 105,
  slot_variance_min: 3,
  slot_variance_max: 20,
};
