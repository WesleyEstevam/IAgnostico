import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";
import { clearReadNotifications, deleteNotifications, listPlayerNotifications, markAllNotificationsRead, markNotificationsRead, markNotificationsUnread } from "@/core/notifications/notification-service";
import { NOTIFICATION_CATEGORIES } from "@/core/notifications/notification-types";

const querySchema = z.object({ unread: z.enum(["true", "false"]).optional(), category: z.enum(NOTIFICATION_CATEGORIES).optional(), cursor: z.string().regex(/^[a-f0-9]{40}$/).optional() });
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), ids: z.array(z.string().regex(/^[a-f0-9]{40}$/)).min(1).max(100) }),
  z.object({ action: z.literal("unread"), ids: z.array(z.string().regex(/^[a-f0-9]{40}$/)).min(1).max(100) }),
  z.object({ action: z.literal("delete"), ids: z.array(z.string().regex(/^[a-f0-9]{40}$/)).min(1).max(100) }),
  z.object({ action: z.literal("read_all") }),
  z.object({ action: z.literal("clear_read") }),
]);

export async function GET(request: NextRequest) {
  const user = await getCurrentFirebaseUser();
  if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 });
  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Filtro inválido." }, { status: 400 });
  const result = await listPlayerNotifications(user.uid, { unread: parsed.data.unread === "true", category: parsed.data.category, cursor: parsed.data.cursor });
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: NextRequest) {
  if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  const user = await getCurrentFirebaseUser();
  if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 });
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
  const action = parsed.data;
  if (action.action === "read") await markNotificationsRead(user.uid, action.ids);
  if (action.action === "unread") await markNotificationsUnread(user.uid, action.ids);
  if (action.action === "delete") await deleteNotifications(user.uid, action.ids);
  if (action.action === "read_all") await markAllNotificationsRead(user.uid);
  if (action.action === "clear_read") await clearReadNotifications(user.uid);
  return NextResponse.json({ ok: true });
}
