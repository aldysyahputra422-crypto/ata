import { NextResponse } from "next/server";
import { guardianDeletionInput, sha256 } from "@/lib/account/consent";
import { guardianRequest, invalidLink, ownLink } from "@/lib/account/consent-guardian";
import { accountError, accountUnavailable, privateHeaders } from "@/lib/account/http";

export const dynamic = "force-dynamic";

/**
 * A guardian who refused asks for the child's account to be deleted, or takes that request back, with the link
 * shown once after the refusal (FR-AUTH-07). The request is recorded for the team and can be traced; it is not
 * scheduled and deletes nothing by itself. Asking twice records one request.
 */
export async function POST(request: Request) {
  const ready = await guardianRequest(request, guardianDeletionInput);
  if ("response" in ready) return ready.response;

  const result = await ready.admin.rpc("guardian_account_deletion", {
    p_token_hash: sha256(ready.body.token),
    p_cancel: ready.body.action === "cancel",
    p_actor_id: ready.actorId,
  });
  const data = result.data as { error?: string; status?: string } | null;
  if (result.error || !data) return accountUnavailable();
  if (data.error === "self_confirmation") return ownLink();
  if (data.error === "invalid_token") return invalidLink();
  if (data.error === "not_found") return accountError(404, "not_found", "Tidak ada permintaan penghapusan yang terbuka.");
  if (data.status !== "recorded" && data.status !== "cancelled") return accountUnavailable();
  return NextResponse.json({ status: data.status, scheduled: false }, { headers: privateHeaders });
}
