"use server";

import { revalidatePath } from "next/cache";
import { clearFailedAttempts, type AttemptScope } from "@/lib/securityLog";

/** The race-day "let them back in" button: lifts a guessing-limit block without
 * changing the school's code (so nobody needs a new link). */
export async function unblockAction(formData: FormData): Promise<void> {
  const scope: AttemptScope = formData.get("scope") === "admin" ? "admin" : "school";
  const ip = String(formData.get("ip") ?? "");
  const schoolId = String(formData.get("schoolId") ?? "") || null;
  if (!ip) return;
  await clearFailedAttempts({ scope, ip, schoolId });
  revalidatePath("/admin/security");
}
