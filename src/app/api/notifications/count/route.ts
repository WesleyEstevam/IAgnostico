import { NextResponse } from "next/server";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { getUnreadCount } from "@/core/notifications/notification-service";

export async function GET() {
  const user = await getCurrentFirebaseUser();
  if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 });
  return NextResponse.json({ unreadCount: await getUnreadCount(user.uid) }, { headers: { "Cache-Control": "private, no-store" } });
}
