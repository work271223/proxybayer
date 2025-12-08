import { supabase } from "../lib/supabaseClient";

export type InviteRecord = {
  id: string;
  code: string;
  max_uses: number;
  used_count: number;
  expires_at: string | null;
  enabled: boolean;
  notes: string | null;
  created_at: string;
};

export type CreateInvitePayload = {
  maxUses: number;
  expiresAt?: string;
  notes?: string;
  createdBy?: string | null;
};

const INVITES_TABLE = "invites";
const INVITE_COLUMNS = "id, code, max_uses, used_count, expires_at, enabled, notes, created_at";
const CODE_PREFIX = "INV";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_CODE_ATTEMPTS = 6;

const normalizeInviteCode = (code: string) => code.trim().toUpperCase();

const randomSegment = (length: number) =>
  Array.from({ length }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join("");

async function generateInviteCode(): Promise<string> {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const candidate = `${CODE_PREFIX}-${randomSegment(4)}-${randomSegment(4)}`;
    const { data } = await supabase.from(INVITES_TABLE).select("id").eq("code", candidate).maybeSingle();
    if (!data) {
      return candidate;
    }
  }
  throw new Error("Не удалось сгенерировать уникальный инвайт-код");
}

const isInviteExpired = (invite: Pick<InviteRecord, "expires_at">) => {
  if (!invite.expires_at) {
    return false;
  }
  const expiresAt = new Date(invite.expires_at).getTime();
  if (Number.isNaN(expiresAt)) {
    return false;
  }
  return expiresAt < Date.now();
};

export async function listInvites(): Promise<InviteRecord[]> {
  const { data, error } = await supabase
    .from(INVITES_TABLE)
    .select(INVITE_COLUMNS)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Failed to list invites", error);
    throw new Error("Не удалось загрузить инвайты");
  }

  return (data ?? []) as InviteRecord[];
}

export async function createInvite(payload: CreateInvitePayload): Promise<InviteRecord> {
  const code = await generateInviteCode();
  const maxUses = Math.max(1, payload.maxUses);

  const insertPayload = {
    code,
    max_uses: maxUses,
    expires_at: payload.expiresAt ?? null,
    notes: payload.notes ?? null,
    created_by: payload.createdBy ?? null,
  };

  const { data, error } = await supabase
    .from(INVITES_TABLE)
    .insert(insertPayload)
    .select(INVITE_COLUMNS)
    .single();

  if (error || !data) {
    console.error("Failed to create invite", error);
    throw new Error("Не удалось создать инвайт");
  }

  return data as InviteRecord;
}

export async function toggleInvite(id: string, enabled: boolean): Promise<InviteRecord> {
  const { data, error } = await supabase
    .from(INVITES_TABLE)
    .update({ enabled })
    .eq("id", id)
    .select(INVITE_COLUMNS)
    .single();

  if (error || !data) {
    console.error("Failed to toggle invite", error);
    throw new Error("Не удалось обновить статус инвайта");
  }

  return data as InviteRecord;
}

export async function validateInviteCode(rawCode: string): Promise<InviteRecord> {
  const code = normalizeInviteCode(rawCode);
  if (!code) {
    throw new Error("Инвайт-код не указан");
  }

  const { data, error } = await supabase
    .from(INVITES_TABLE)
    .select(INVITE_COLUMNS)
    .eq("code", code)
    .single();

  if (error || !data) {
    console.error("Invite lookup failed", error);
    throw new Error("Инвайт не найден или уже недоступен");
  }

  const invite = data as InviteRecord;

  if (!invite.enabled) {
    throw new Error("Инвайт отключён администратором");
  }

  if (invite.used_count >= invite.max_uses) {
    throw new Error("Максимальное количество активаций исчерпано");
  }

  if (isInviteExpired(invite)) {
    throw new Error("Срок действия инвайта истёк");
  }

  return invite;
}

export async function incrementInviteUsage(invite: Pick<InviteRecord, "id" | "used_count" | "max_uses">): Promise<void> {
  if (invite.used_count >= invite.max_uses) {
    throw new Error("Инвайт уже исчерпан");
  }

  const { error } = await supabase
    .from(INVITES_TABLE)
    .update({ used_count: invite.used_count + 1 })
    .eq("id", invite.id)
    .select("id")
    .single();

  if (error) {
    console.error("Failed to increment invite usage", error);
    throw new Error("Не удалось обновить использование инвайта");
  }
}
