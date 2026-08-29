import { supabase } from "../lib/supabaseClient";
import { ContactPolicy, ProxyValidationSettings } from "../types/admin";

export type RegistrationMode = "open" | "invite" | "disabled";
const MODE_KEY = "registration_mode";
const CONTACT_POLICY_KEY = "contact_policy";
const PROXY_VALIDATION_KEY = "proxy_validation";
const UI_THEME_KEY = "ui_theme";
const UI_THEME_STORAGE_KEY = "proxy_ui_theme";
const DEFAULT_CONTACT_POLICY: ContactPolicy = { mode: "standard", contactLink: "" };
const DEFAULT_PROXY_VALIDATION: ProxyValidationSettings = { invalidPercent: 0 };
export type UiTheme = "dark" | "light";
const DEFAULT_UI_THEME: UiTheme = "dark";

const readStoredTheme = (): UiTheme => {
  if (typeof window === "undefined") return DEFAULT_UI_THEME;
  try {
    const raw = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
    return raw === "light" || raw === "dark" ? raw : DEFAULT_UI_THEME;
  } catch {
    return DEFAULT_UI_THEME;
  }
};

const persistStoredTheme = (theme: UiTheme) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(UI_THEME_STORAGE_KEY, theme);
  } catch {
    // ignore
  }
};

export async function getUiThemeSetting(): Promise<UiTheme> {
  const fallback = readStoredTheme();
  const { data, error } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("id", UI_THEME_KEY)
    .single();

  if (error) {
    return fallback;
  }

  const theme = data?.value?.theme;
  const normalized: UiTheme = theme === "light" ? "light" : "dark";
  persistStoredTheme(normalized);
  return normalized;
}

export async function setUiThemeSetting(theme: UiTheme): Promise<void> {
  const normalized: UiTheme = theme === "light" ? "light" : "dark";
  persistStoredTheme(normalized);
  const { error } = await supabase
    .from("platform_settings")
    .upsert({ id: UI_THEME_KEY, value: { theme: normalized } })
    .select()
    .single();

  if (error) {
    throw error;
  }
}

export function getStoredUiTheme(): UiTheme {
  return readStoredTheme();
}

export async function getRegistrationMode(): Promise<RegistrationMode> {
  const { data, error } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("id", MODE_KEY)
    .single();

  if (error) {
    console.warn("No registration_mode setting, fallback to open", error.message);
    return "open";
  }

  return (data?.value?.mode as RegistrationMode) ?? "open";
}

export async function setRegistrationMode(mode: RegistrationMode): Promise<void> {
  const { error } = await supabase
    .from("platform_settings")
    .upsert({ id: MODE_KEY, value: { mode } })
    .select()
    .single();

  if (error) {
    throw error;
  }
}

export async function getContactPolicySetting(): Promise<ContactPolicy> {
  const { data, error } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("id", CONTACT_POLICY_KEY)
    .single();

  if (error) {
    return DEFAULT_CONTACT_POLICY;
  }

  const stored = data?.value ?? {};
  const mode = stored.mode === "contact_first" ? "contact_first" : "standard";
  const contactLink = typeof stored.contactLink === "string" ? stored.contactLink : "";
  return { mode, contactLink };
}

export async function setContactPolicySetting(policy: ContactPolicy): Promise<void> {
  const { error } = await supabase
    .from("platform_settings")
    .upsert({ id: CONTACT_POLICY_KEY, value: policy })
    .select()
    .single();

  if (error) {
    console.error("Failed to persist contact policy", error);
    throw error;
  }
}

export async function getProxyValidationSettings(): Promise<ProxyValidationSettings> {
  const { data, error } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("id", PROXY_VALIDATION_KEY)
    .single();

  if (error) {
    return DEFAULT_PROXY_VALIDATION;
  }

  const storedPercent = Number(data?.value?.invalidPercent);
  if (Number.isNaN(storedPercent)) {
    return DEFAULT_PROXY_VALIDATION;
  }
  return { invalidPercent: Math.min(100, Math.max(0, storedPercent)) };
}

export async function setProxyValidationSettings(settings: ProxyValidationSettings): Promise<void> {
  const invalidPercent = Math.min(100, Math.max(0, settings.invalidPercent));
  const { error } = await supabase
    .from("platform_settings")
    .upsert({ id: PROXY_VALIDATION_KEY, value: { invalidPercent } })
    .select()
    .single();

  if (error) {
    console.error("Failed to persist proxy validation settings", error);
    throw error;
  }
}
