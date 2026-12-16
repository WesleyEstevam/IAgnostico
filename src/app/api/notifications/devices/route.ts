import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";
import { registerPushDevice, removePushDevice } from "@/core/notifications/push-service";

const schema = z.object({ token: z.string().trim().min(20).max(4096) });
export async function POST(request: NextRequest) { if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 }); const user = await getCurrentFirebaseUser(); if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 }); const parsed = schema.safeParse(await request.json().catch(() => null)); if (!parsed.success) return NextResponse.json({ error: "Dispositivo inválido." }, { status: 400 }); await registerPushDevice({ uid: user.uid, token: parsed.data.token, userAgent: request.headers.get("user-agent") }); return NextResponse.json({ ok: true }); }
export async function DELETE(request: NextRequest) { if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 }); const user = await getCurrentFirebaseUser(); if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 }); const parsed = schema.safeParse(await request.json().catch(() => null)); if (!parsed.success) return NextResponse.json({ error: "Dispositivo inválido." }, { status: 400 }); await removePushDevice(user.uid, parsed.data.token); return NextResponse.json({ ok: true }); }
