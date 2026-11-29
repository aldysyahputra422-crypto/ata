import "server-only";
import { accountError, accountSession, accountUnavailable, checkOrigin, parseJsonBody } from "./http";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseEnv } from "@/lib/env";
import type { z } from "zod";

export const invalidLink = () =>
  accountError(404, "invalid_token", "Tautan ini tidak berlaku: sudah dipakai, kedaluwarsa, atau dibatalkan.");

/** The account a link is about cannot answer it from its own session, even holding the token (FR-AUTH-07). */
export const ownLink = () =>
  accountError(403, "self_confirmation", "Tautan ini untuk orang tua/walimu. Kamu tidak bisa menjawabnya dari akunmu sendiri.");

/**
 * Shared front of the guardian routes. The guardian has no account, so the token in the body is the only
 * credential; the service-role client is used only to call the token functions of migrations 0008 and 0010.
 * `actorId` is the account signed in on this browser, if any: the database refuses it when the link is its own.
 */
type GuardianRequest<T> = { response: Response } | { body: T; admin: ReturnType<typeof createAdminClient>; actorId: string | null };

export async function guardianRequest<T>(request: Request, schema: z.ZodType<T>): Promise<GuardianRequest<T>> {
  const forbidden = checkOrigin(request);
  if (forbidden) return { response: forbidden };
  const body = schema.safeParse(await parseJsonBody(request, 2 * 1024));
  if (!body.success) return { response: accountError(422, "validation", "Permintaan tidak valid.") };
  if (!hasSupabaseEnv() || !process.env.SUPABASE_SERVICE_ROLE_KEY) return { response: accountUnavailable() };
  const session = await accountSession();
  // without knowing who is signed in, the own-session rule cannot be applied: refuse rather than guess
  if (session.state === "unavailable") return { response: accountUnavailable() };
  return { body: body.data, admin: createAdminClient(), actorId: session.state === "signed_in" ? session.user.id : null };
}
