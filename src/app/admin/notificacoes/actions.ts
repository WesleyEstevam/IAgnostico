"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/core/admin/admin-service";
import { createCampaign, safeNotificationHref } from "@/core/notifications/notification-service";
import { NOTIFICATION_CATEGORIES } from "@/core/notifications/notification-types";
const schema = z.object({ title: z.string().trim().min(3).max(120), description: z.string().trim().min(5).max(600), category: z.enum(NOTIFICATION_CATEGORIES), priority: z.enum(["low", "normal", "high", "critical"]), audience: z.enum(["all", "free", "pro"]), href: z.string().trim().max(300).optional(), confirm: z.literal("send") });
export async function sendNotificationCampaign(formData: FormData) { try { const staff = await requirePermission("notifications.manage"); const parsed = schema.safeParse(Object.fromEntries(formData)); if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Revise os campos da campanha."); const href = safeNotificationHref(parsed.data.href); if (parsed.data.href && !href) throw new Error("O destino deve ser uma rota interna iniciada por /."); await createCampaign({ ...parsed.data, href, actorUid: staff.user.uid }); revalidatePath("/admin/notificacoes"); } catch (error) { throw error instanceof Error ? error : new Error("Não foi possível enviar a campanha."); } }
