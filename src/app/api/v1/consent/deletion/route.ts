import { NextResponse } from "next/server";
import { accountError, accountSession, accountUnavailable, checkOrigin, needsSignIn, privateHeaders } from "@/lib/account/http";

export const dynamic = "force-dynamic";

async function change(request: Request, fn: "request_account_deletion" | "cancel_account_deletion_request", done: "recorded" | "cancelled") {
  const forbidden = checkOrigin(request);
  if (forbidden) return forbidden;
  const session = await accountSession();
  if (session.state === "unavailable") return accountUnavailable();
  if (session.state === "signed_out") return needsSignIn();

  const result = await session.client.rpc(fn);
  if (result.error?.code === "42501") return needsSignIn();
  const data = result.data as { error?: string; status?: string } | null;
  if (result.error || !data) return accountUnavailable();
  if (data.error === "not_found") return accountError(404, "not_found", "Tidak ada permintaan penghapusan yang terbuka.");
  if (data.status !== done) return accountUnavailable();
  return NextResponse.json({ status: done, scheduled: false }, { headers: privateHeaders });
}

/**
 * The account asks the team to delete it (FR-AUTH-07). The request is recorded and shown in Profil; it is not
 * scheduled and deletes nothing by itself. Deleting at once stays available at DELETE /api/v1/account.
 */
export const POST = (request: Request) => change(request, "request_account_deletion", "recorded");

/** Takes the account's own request back. A guardian's request is not the account's to cancel. */
export const DELETE = (request: Request) => change(request, "cancel_account_deletion_request", "cancelled");
