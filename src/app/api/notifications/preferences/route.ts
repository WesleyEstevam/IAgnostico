import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";
import { getNotificationPreferences, saveNotificationPreferences } from "@/core/notifications/notification-service";
import { NOTIFICATION_CATEGORIES } from "@/core/notifications/notification-types";

const category = z.object({ inApp: z.boolean(), push: z.boolean(), email: z.boolean() });
const preferenceSchema = z.object({ categories: z.object(Object.fromEntries(NOTIFICATION_CATEGORIES.map((key) => [key, category])) as Record<(typeof NOTIFICATION_CATEGORIES)[number], typeof category>), quietHours: z.object({ enabled: z.boolean(), start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/), timeZone: z.string().min(1).max(80) }), sounds: z.boolean(), animations: z.boolean(), frequency: z.enum(["immediate", "daily"]), pushEnabled: z.boolean() });

export async function GET() { const user = await getCurrentFirebaseUser(); if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 }); return NextResponse.json(await getNotificationPreferences(user.uid), { headers: { "Cache-Control": "private, no-store" } }); }
export async function PATCH(request: NextRequest) { if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 }); const user = await getCurrentFirebaseUser(); if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 }); const parsed = preferenceSchema.safeParse(await request.json().catch(() => null)); if (!parsed.success) return NextResponse.json({ error: "Preferências inválidas." }, { status: 400 }); return NextResponse.json(await saveNotificationPreferences(user.uid, parsed.data)); }
