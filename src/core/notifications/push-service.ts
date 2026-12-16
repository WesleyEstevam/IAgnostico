import "server-only";

import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore, getFirebaseAdminMessaging } from "@/infrastructure/firebase/admin";
import type { CreateNotificationInput } from "./notification-service";
import type { NotificationPreferences } from "./notification-types";

function deviceId(token: string) { return createHash("sha256").update(token).digest("hex"); }

function quietHoursActive(preferences: NotificationPreferences) {
  if (!preferences.quietHours.enabled) return false;
  try {
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: preferences.quietHours.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    const [hour, minute] = time.split(":").map(Number);
    const now = hour * 60 + minute;
    const [startHour, startMinute] = preferences.quietHours.start.split(":").map(Number);
    const [endHour, endMinute] = preferences.quietHours.end.split(":").map(Number);
    const start = startHour * 60 + startMinute; const end = endHour * 60 + endMinute;
    return start <= end ? now >= start && now < end : now >= start || now < end;
  } catch { return false; }
}

export async function registerPushDevice(input: { uid: string; token: string; userAgent: string | null }) {
  const firestore = getFirebaseAdminFirestore();
  await firestore.collection("users").doc(input.uid).collection("notificationDevices").doc(deviceId(input.token)).set({ token: input.token, platform: "web", userAgent: input.userAgent?.slice(0, 300) ?? null, enabled: true, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), lastSeenAt: FieldValue.serverTimestamp() }, { merge: true });
}

export async function removePushDevice(uid: string, token: string) {
  await getFirebaseAdminFirestore().collection("users").doc(uid).collection("notificationDevices").doc(deviceId(token)).delete();
}

/** Best-effort external delivery. Its failure must never fail the business event. */
export async function deliverPushNotification(input: CreateNotificationInput, preferences: NotificationPreferences) {
  if (!preferences.pushEnabled || !preferences.categories[input.category]?.push || quietHoursActive(preferences)) return;
  const firestore = getFirebaseAdminFirestore();
  const devices = await firestore.collection("users").doc(input.uid).collection("notificationDevices").where("enabled", "==", true).limit(100).get();
  const tokens = devices.docs.map((document) => document.data().token).filter((token): token is string => typeof token === "string" && token.length > 20);
  if (!tokens.length) return;
  const response = await getFirebaseAdminMessaging().sendEachForMulticast({ tokens, data: { title: input.title, body: input.description, href: input.href ?? "/notificacoes", notificationId: createHash("sha256").update(`${input.uid}:${input.deduplicationKey}`).digest("hex").slice(0, 40) }, webpush: { headers: { Urgency: input.priority === "critical" ? "high" : "normal" } } });
  const batch = firestore.batch();
  response.responses.forEach((result, index) => {
    if (result.success) return;
    const code = result.error?.code ?? "";
    if (code.includes("registration-token-not-registered") || code.includes("invalid-registration-token")) batch.delete(devices.docs[index].ref);
  });
  if (response.failureCount) await batch.commit();
}
