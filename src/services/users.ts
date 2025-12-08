import { supabase } from "../lib/supabaseClient";
import { incrementInviteUsage, validateInviteCode } from "./invites";
import { RegistrationMode } from "./settings";

export type UserRecord = {
  id: string;
  email: string;
  password_hash: string;
  role: string;
  invite_id?: string | null;
};

const DEMO_PASSWORD_HASH = "demo";

export async function ensureUser(email: string): Promise<UserRecord> {
  const { data, error } = await supabase.from("users").select("*").eq("email", email).single();

  if (!error && data) {
    return data as UserRecord;
  }

  if (error && error.code !== "PGRST116") {
    console.error("Failed to query users", error);
    throw error;
  }

  const { data: inserted, error: insertError } = await supabase
    .from("users")
    .insert({ email, password_hash: DEMO_PASSWORD_HASH })
    .select()
    .single();

  if (insertError || !inserted) {
    console.error("Failed to create user", insertError);
    throw insertError;
  }

  return inserted as UserRecord;
}

export async function loginUser(email: string, password: string): Promise<UserRecord> {
  const { data, error } = await supabase.from("users").select("*").eq("email", email).single();

  if (error || !data) {
    throw new Error("Неверный email или пароль");
  }

  if (data.password_hash !== password) {
    throw new Error("Неверный email или пароль");
  }

  return data as UserRecord;
}

type RegisterUserParams = {
  email: string;
  password: string;
  registrationMode: RegistrationMode;
  inviteCode?: string | null;
};

export async function registerUser({
  email,
  password,
  registrationMode,
  inviteCode,
}: RegisterUserParams): Promise<UserRecord> {
  const { data: existing } = await supabase.from("users").select("id").eq("email", email).maybeSingle();
  if (existing) {
    throw new Error("Аккаунт с таким email уже существует");
  }

  let inviteRecord = null;
  const trimmedInvite = inviteCode?.trim();

  if (registrationMode === "disabled") {
    throw new Error("Регистрация отключена администратором");
  }

  if (registrationMode === "invite") {
    if (!trimmedInvite) {
      throw new Error("Для регистрации требуется инвайт-код");
    }
    inviteRecord = await validateInviteCode(trimmedInvite);
  } else if (trimmedInvite) {
    // allow optional invite even в режиме open
    inviteRecord = await validateInviteCode(trimmedInvite);
  }

  const { data: inserted, error } = await supabase
    .from("users")
    .insert({
      email,
      password_hash: password || DEMO_PASSWORD_HASH,
      invite_id: inviteRecord?.id ?? null,
    })
    .select()
    .single();

  if (error || !inserted) {
    throw new Error("Не удалось создать пользователя");
  }

  if (inviteRecord) {
    await incrementInviteUsage(inviteRecord);
  }

  return inserted as UserRecord;
}
