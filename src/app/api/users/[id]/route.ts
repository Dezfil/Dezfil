import { withStorageRecovery } from "@/lib/system/storage-reserve";
import { NextResponse } from "next/server";
import { changeAccountAccess } from "@/lib/auth/admin";
import { accessBody, deletionBody, requireRequestAdmin } from "@/lib/auth/admin-http";
import { authFailure, privateResponse } from "@/lib/auth/http";
import { startAccountDeletion } from "@/lib/auth/account-deletion";
import { confirmAccountDeletion } from "@/lib/auth/account-deletion-preview";
import { deletionEligibility } from "@/lib/auth/account-deletion-eligibility";
import { advanceDeletionResponse, deletionResponse } from "@/lib/auth/account-deletion-http";
import { metadataDb } from "@/lib/metadata/db";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const context = requireRequestAdmin(request);
    const { id } = await params, body = await accessBody(request);
    const account = await withStorageRecovery(() => changeAccountAccess(context, id, body));
    return privateResponse(NextResponse.json({ account }));
  } catch (error) { return authFailure(error); }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const context = requireRequestAdmin(request), { id } = await params;
    const { pending } = deletionEligibility(context, id, metadataDb());
    const body = await deletionBody(request);
    const accept = () => confirmAccountDeletion(context, id, body);
    // One that was accepted before is answered as it stands, never started again.
    if (pending) return deletionResponse(await withStorageRecovery(accept));
    const started = await startAccountDeletion(context, id, accept);
    return await advanceDeletionResponse(started.id, started.work);
  } catch (error) { return authFailure(error); }
}
