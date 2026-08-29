import React, { useState, useEffect } from "react";
import {
  GenerationParameters,
  PriceCalculatorInput,
  DEFAULT_GENERATION_PARAMETERS,
} from "../types/generationParams";
import {
  fetchAllGenerationParams,
  saveGenerationParams,
  calculatePricingFromMargin,
  validateGenerationParameters,
} from "../services/generationParams";

type ProxyType = "ipv4" | "ipv6" | "residential";

const STAGES = [0, 1, 2, 3];
const PROXY_TYPES: Array<{ value: ProxyType; label: string }> = [
  { value: "ipv4", label: "Приватные IPv4" },
  { value: "ipv6", label: "Приватные IPv6" },
  { value: "residential", label: "Резидентские" },
];
const COUNTRIES = ["RU", "US", "FR", "DE", "GB", "NL", "KZ", "TR", "AU", "FI", "IT", "AZ", "NO", "IN", "GR", "QA", "UA", "PL", "BY"];
const ADMIN_TOKEN_STORAGE_KEY = "proxyAdminApiToken";

const SHOP_PRICE_BY_TYPE: Record<ProxyType, number> = {
  residential: 110,
  ipv6: 106.6,
  ipv4: 369.2,
};

export default function AdminGenerationParams() {
  const [selectedStage, setSelectedStage] = useState(0);
  const [selectedType, setSelectedType] = useState<ProxyType>("residential");
  const [selectedCountry, setSelectedCountry] = useState("RU");

  const [params, setParams] = useState<GenerationParameters | null>(null);
  const [allParams, setAllParams] = useState<GenerationParameters[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const [adminToken, setAdminToken] = useState(() => {
    if (typeof window === "undefined" || !window.localStorage) return "";
    return window.localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) ?? "";
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.localStorage) return;
    try {
      window.localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, adminToken);
    } catch {
      // ignore
    }
  }, [adminToken]);

  // Price calculator state
  const [showPriceCalc, setShowPriceCalc] = useState(false);
  const [basePrice, setBasePrice] = useState(SHOP_PRICE_BY_TYPE.residential);
  const [marginMin, setMarginMin] = useState(-15);
  const [marginMax, setMarginMax] = useState(-5);

  useEffect(() => {
    // Keep calculator aligned with current shop pricelist
    setBasePrice(SHOP_PRICE_BY_TYPE[selectedType] ?? SHOP_PRICE_BY_TYPE.residential);
  }, [selectedType]);

  // Load parameters when selection changes
  useEffect(() => {
    const loadParams = async () => {
      setLoading(true);
      try {
        const allData = await fetchAllGenerationParams();
        setAllParams(allData);

        const found = allData.find(
          (p) =>
            p.stage === selectedStage &&
            p.proxy_type === selectedType &&
            p.country_code === selectedCountry
        );

        setParams(
          found || {
            ...DEFAULT_GENERATION_PARAMETERS,
            stage: selectedStage,
            proxy_type: selectedType,
            country_code: selectedCountry,
          }
        );
        setValidationErrors([]);
      } catch (error) {
        console.error("Failed to load params", error);
        setMessage("❌ Ошибка при загрузке параметров");
      } finally {
        setLoading(false);
      }
    };
    loadParams();
  }, [selectedStage, selectedType, selectedCountry]);

  const handleSave = async () => {
    if (!params) return;

    const validation = validateGenerationParameters(params);
    if (!validation.valid) {
      setValidationErrors(validation.errors);
      setMessage("❌ Проверьте ошибки");
      return;
    }

    setSaving(true);
    try {
      const stored = await saveGenerationParams(params);
      if (!stored) {
        setMessage("❌ Не удалось сохранить параметры (Supabase/RLS). Проверьте консоль.");
        return;
      }
      setMessage("✅ Параметры сохранены успешно");
      setValidationErrors([]);
      setTimeout(() => setMessage(""), 3000);
    } catch (error) {
      console.error("Failed to save", error);
      setMessage("❌ Ошибка при сохранении");
    } finally {
      setSaving(false);
    }
  };

  const handlePriceCalculate = () => {
    if (!params) return;

    const input: PriceCalculatorInput = {
      base_price: basePrice,
      margin_min: marginMin,
      margin_max: marginMax,
    };
    const output = calculatePricingFromMargin(input);

    setParams({
      ...params,
      avg_price_min: output.min_price,
      avg_price_max: output.max_price,
    });

    setMessage(
      `✅ Цены заполнены: ${output.min_price.toFixed(2)} - ${output.max_price.toFixed(2)} ₽`
    );
    setShowPriceCalc(false);
  };

  const handleParamChange = (field: keyof GenerationParameters, value: any) => {
    setParams((prev) => (prev ? { ...prev, [field]: value } : null));
  };

  if (!params) {
    return <div className="text-center py-8">Загрузка параметров...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-neutral-700 bg-neutral-800/50 p-4">
        <h3 className="font-semibold mb-2">🔐 Токен админа (для сохранения на сервер)</h3>
        <p className="text-xs text-neutral-400 mb-3">
          Нужен для записи параметров через serverless API (вариант B). На локалке можно оставить пустым.
        </p>
        <input
          value={adminToken}
          onChange={(e) => setAdminToken(e.target.value)}
          placeholder="ADMIN_API_TOKEN"
          className="w-full rounded-lg bg-neutral-700 border border-neutral-600 px-3 py-2 text-neutral-100"
        />
      </div>

      {/* Navigation Controls */}
      <div className="grid grid-cols-3 gap-4">
        {/* Stage Selection */}
        <div>
          <label className="block text-sm font-semibold mb-2">Шаг (Stage)</label>
          <div className="flex gap-2">
            {STAGES.map((s) => (
              <button
                key={s}
                onClick={() => setSelectedStage(s)}
                className={`px-3 py-2 rounded-lg font-medium transition ${
                  selectedStage === s
                    ? "bg-indigo-600 text-white"
                    : "bg-neutral-700 text-neutral-300 hover:bg-neutral-600"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        {/* Proxy Type Selection */}
        <div>
          <label className="block text-sm font-semibold mb-2">Тип прокси</label>
          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value as ProxyType)}
            className="w-full rounded-lg bg-neutral-700 border border-neutral-600 px-3 py-2 text-neutral-100"
          >
            {PROXY_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        {/* Country Selection */}
        <div>
          <label className="block text-sm font-semibold mb-2">Страна</label>
          <select
            value={selectedCountry}
            onChange={(e) => setSelectedCountry(e.target.value)}
            className="w-full rounded-lg bg-neutral-700 border border-neutral-600 px-3 py-2 text-neutral-100"
          >
            {COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Price Calculator */}
      <div className="rounded-lg border border-neutral-700 bg-neutral-800 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold">🧮 Калькулятор ценовой вилки</h3>
          <button
            onClick={() => setShowPriceCalc(!showPriceCalc)}
            className="text-xs text-neutral-400 hover:text-neutral-200"
          >
            {showPriceCalc ? "Скрыть" : "Показать"}
          </button>
        </div>

        {showPriceCalc && (
          <div className="space-y-3">
            <p className="text-xs text-neutral-400">
              Вводите цену вашего магазина и желаемую ценовую вилку. Система автоматически заполнит средние цены.
            </p>
            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-xs mb-1">Цена магазина (₽)</label>
                <input
                  type="number"
                  step="0.01"
                  value={basePrice}
                  onChange={(e) => setBasePrice(+e.target.value)}
                  className="w-full rounded bg-neutral-700 border border-neutral-600 px-2 py-1 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs mb-1">От (%)</label>
                <input
                  type="number"
                  step="0.1"
                  value={marginMin}
                  onChange={(e) => setMarginMin(+e.target.value)}
                  className="w-full rounded bg-neutral-700 border border-neutral-600 px-2 py-1 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs mb-1">До (%)</label>
                <input
                  type="number"
                  step="0.1"
                  value={marginMax}
                  onChange={(e) => setMarginMax(+e.target.value)}
                  className="w-full rounded bg-neutral-700 border border-neutral-600 px-2 py-1 text-sm"
                />
              </div>
              <div className="flex items-end">
                <button
                  onClick={handlePriceCalculate}
                  className="w-full rounded bg-emerald-600 hover:bg-emerald-500 px-3 py-1 text-sm font-medium text-white transition"
                >
                  Применить
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main Parameters Form */}
      <div className="space-y-6">
        {/* 1. Number of Announcements */}
        <div className="rounded-lg border border-neutral-700 bg-neutral-800/50 p-4">
          <h4 className="font-semibold mb-3">1️⃣ Количество объявлений</h4>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-neutral-400 mb-1">От</label>
              <input
                type="number"
                min="1"
                value={params.announcements_min}
                onChange={(e) =>
                  handleParamChange("announcements_min", +e.target.value)
                }
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">До</label>
              <input
                type="number"
                min="1"
                value={params.announcements_max}
                onChange={(e) =>
                  handleParamChange("announcements_max", +e.target.value)
                }
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
          </div>
        </div>

        {/* 2. Regeneration Time */}
        <div className="rounded-lg border border-neutral-700 bg-neutral-800/50 p-4">
          <h4 className="font-semibold mb-3">⏱️ Время генерации новых объявлений (мс)</h4>
          <p className="text-xs text-neutral-400 mb-3">
            Не применяется к объявлениям с минимальным и максимальным слотом
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-neutral-400 mb-1">От (мс)</label>
              <input
                type="number"
                min="0"
                value={params.regeneration_time_min}
                onChange={(e) =>
                  handleParamChange("regeneration_time_min", +e.target.value)
                }
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">До (мс)</label>
              <input
                type="number"
                min="0"
                value={params.regeneration_time_max}
                onChange={(e) =>
                  handleParamChange("regeneration_time_max", +e.target.value)
                }
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
          </div>
        </div>

        {/* 3. Minimum Slot Parameters */}
        <div className="rounded-lg border border-neutral-700 bg-neutral-800/50 p-4">
          <h4 className="font-semibold mb-3">📊 Объявления с минимальным слотом</h4>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Размер мин слота (от)</label>
              <input
                type="number"
                min="1"
                value={params.min_slot_size_min}
                onChange={(e) => handleParamChange("min_slot_size_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Размер мин слота (до)</label>
              <input
                type="number"
                min="1"
                value={params.min_slot_size_max}
                onChange={(e) => handleParamChange("min_slot_size_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Общий скупаемый (от)</label>
              <input
                type="number"
                min="1"
                value={params.min_slot_total_wanted_min}
                onChange={(e) => handleParamChange("min_slot_total_wanted_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Общий скупаемый (до)</label>
              <input
                type="number"
                min="1"
                value={params.min_slot_total_wanted_max}
                onChange={(e) => handleParamChange("min_slot_total_wanted_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Количество объявлений (от)</label>
              <input
                type="number"
                min="0"
                value={params.min_slot_count_min}
                onChange={(e) => handleParamChange("min_slot_count_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Количество объявлений (до)</label>
              <input
                type="number"
                min="0"
                value={params.min_slot_count_max}
                onChange={(e) => handleParamChange("min_slot_count_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Цена (от)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={params.min_slot_price_min}
                onChange={(e) => handleParamChange("min_slot_price_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Цена (до)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={params.min_slot_price_max}
                onChange={(e) => handleParamChange("min_slot_price_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
          </div>
        </div>

        {/* 4. Maximum Slot Parameters */}
        <div className="rounded-lg border border-neutral-700 bg-neutral-800/50 p-4">
          <h4 className="font-semibold mb-3">📊 Объявления с максимальным слотом</h4>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Размер макс слота (от)</label>
              <input
                type="number"
                min="1"
                value={params.max_slot_size_min}
                onChange={(e) => handleParamChange("max_slot_size_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Размер макс слота (до)</label>
              <input
                type="number"
                min="1"
                value={params.max_slot_size_max}
                onChange={(e) => handleParamChange("max_slot_size_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Общий скупаемый (от)</label>
              <input
                type="number"
                min="1"
                value={params.max_slot_total_wanted_min}
                onChange={(e) => handleParamChange("max_slot_total_wanted_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Общий скупаемый (до)</label>
              <input
                type="number"
                min="1"
                value={params.max_slot_total_wanted_max}
                onChange={(e) => handleParamChange("max_slot_total_wanted_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Количество объявлений (от)</label>
              <input
                type="number"
                min="0"
                value={params.max_slot_count_min}
                onChange={(e) => handleParamChange("max_slot_count_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Количество объявлений (до)</label>
              <input
                type="number"
                min="0"
                value={params.max_slot_count_max}
                onChange={(e) => handleParamChange("max_slot_count_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Цена (от)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={params.max_slot_price_min}
                onChange={(e) => handleParamChange("max_slot_price_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Цена (до)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={params.max_slot_price_max}
                onChange={(e) => handleParamChange("max_slot_price_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
          </div>
        </div>

        {/* 5. Average Price */}
        <div className="rounded-lg border border-neutral-700 bg-neutral-800/50 p-4">
          <h4 className="font-semibold mb-3">💰 Средняя цена за штуку</h4>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-neutral-400 mb-1">От (₽)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={params.avg_price_min}
                onChange={(e) => handleParamChange("avg_price_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">До (₽)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={params.avg_price_max}
                onChange={(e) => handleParamChange("avg_price_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
          </div>
        </div>

        {/* 6. Slot Variance */}
        <div className="rounded-lg border border-neutral-700 bg-neutral-800/50 p-4">
          <h4 className="font-semibold mb-3">📐 Разница слотов (для обычных объявлений)</h4>
          <p className="text-xs text-neutral-400 mb-3">
            Разница между мин слотом и общим объемом скупки
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-neutral-400 mb-1">От</label>
              <input
                type="number"
                min="1"
                value={params.slot_variance_min}
                onChange={(e) => handleParamChange("slot_variance_min", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">До</label>
              <input
                type="number"
                min="1"
                value={params.slot_variance_max}
                onChange={(e) => handleParamChange("slot_variance_max", +e.target.value)}
                className="w-full rounded bg-neutral-700 border border-neutral-600 px-3 py-2 text-white"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Validation Errors */}
      {validationErrors.length > 0 && (
        <div className="rounded-lg border border-rose-600/50 bg-rose-600/10 p-3">
          <p className="text-sm font-medium text-rose-300 mb-2">Ошибки валидации:</p>
          <ul className="list-disc list-inside text-xs text-rose-200 space-y-1">
            {validationErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Status Message */}
      {message && (
        <div
          className={`rounded-lg border p-3 text-sm text-center ${
            message.includes("✅")
              ? "border-emerald-600/50 bg-emerald-600/10 text-emerald-300"
              : "border-rose-600/50 bg-rose-600/10 text-rose-300"
          }`}
        >
          {message}
        </div>
      )}

      {/* Save Button */}
      <button
        onClick={handleSave}
        disabled={saving || loading}
        className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-neutral-700 px-4 py-3 font-semibold text-white transition"
      >
        {saving ? "Сохранение..." : "💾 Сохранить параметры"}
      </button>
    </div>
  );
}
