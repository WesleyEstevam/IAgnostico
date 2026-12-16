"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/core/admin/admin-service";
import { createCampaign, safeNotificationHref } from "@/core/notifications/notification-service";
import { NOTIFICATION_CATEGORIES } from "@/core/notifications/notification-types";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
const schema = z.object({ title: z.string().trim().min(3).max(120), description: z.string().trim().min(5).max(600), category: z.enum(NOTIFICATION_CATEGORIES), priority: z.enum(["low", "normal", "high", "critical"]), audience: z.enum(["all", "free", "pro"]), href: z.string().trim().max(300).optional(), confirm: z.literal("send") });
export async function sendNotificationCampaign(formData: FormData) { try { const staff = await requirePermission("notifications.manage"); const parsed = schema.safeParse(Object.fromEntries(formData)); if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Revise os campos da campanha."); const href = safeNotificationHref(parsed.data.href); if (parsed.data.href && !href) throw new Error("O destino deve ser uma rota interna iniciada por /."); await createCampaign({ ...parsed.data, href, actorUid: staff.user.uid }); revalidatePath("/admin/notificacoes"); } catch (error) { throw error instanceof Error ? error : new Error("Não foi possível enviar a campanha."); } }

export async function clearNotificationCampaignHistory(formData: FormData) {
  const staff = await requirePermission("notifications.manage");
  if (formData.get("confirm") !== "delete_campaign_history") throw new Error("Confirmação obrigatória para excluir o histórico.");
  const firestore = getFirebaseAdminFirestore();
  let removed = 0;
  for (let batchNumber = 0; batchNumber < 25; batchNumber += 1) {
    const snapshot = await firestore.collection("notificationCampaigns").limit(400).get();
    if (snapshot.empty) break;
    const batch = firestore.batch();
    snapshot.docs.forEach((document) => batch.delete(document.ref));
    await batch.commit();
    removed += snapshot.size;
  }
  await firestore.collection("notificationAuditLogs").add({ action: "campaign.history_cleared", actorUid: staff.user.uid, removedCount: removed, createdAt: new Date() });
  revalidatePath("/admin/notificacoes");
  return { removed };
}
