import "server-only";

import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { createNotification } from "./notification-service";
import { getPreviousDateKey, getShiftDateKey } from "@/core/shifts/shift-service";

const BATCH_SIZE = 250;
const reminders: Record<number, { title: string; description: string }> = {
  1: { title: "Continue no foco", description: "Seu foco continua esperando por você. Que tal um plantão hoje?" },
  3: { title: "Retome sua sequência", description: "Sua sequência de estudos pode ser retomada. Continue evoluindo no seu ritmo." },
  7: { title: "Quando estiver pronto, continue", description: "Sentimos sua falta. Retome seus casos clínicos quando estiver pronto." },
};

function daysSince(dateKey: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return -1;
  const from = Date.parse(`${dateKey}T12:00:00Z`);
  const to = Date.parse(`${today}T12:00:00Z`);
  return Number.isFinite(from) && Number.isFinite(to) ? Math.round((to - from) / 86_400_000) : -1;
}

/** Evaluates only real learning activity and never invents streak information. */
export async function runStreakReminders() {
  const firestore = getFirebaseAdminFirestore();
  const today = getShiftDateKey();
  const yesterday = getPreviousDateKey(today);
  const candidates = await firestore.collection("users")
    .where("stats.lastActivityDate", "<=", yesterday)
    .orderBy("stats.lastActivityDate", "asc")
    .limit(BATCH_SIZE)
    .get();
  let eligible = 0;
  let created = 0;
  for (const player of candidates.docs) {
    const data = player.data();
    if (data.accountStatus && data.accountStatus !== "active") continue;
    const stats = data.stats && typeof data.stats === "object" ? data.stats as Record<string, unknown> : {};
    const lastActivityDate = typeof stats.lastActivityDate === "string" ? stats.lastActivityDate : "";
    const streak = typeof stats.streak === "number" ? stats.streak : 0;
    const inactiveDays = daysSince(lastActivityDate, today);
    const reminder = reminders[inactiveDays];
    if (!reminder || streak < 1) continue;
    eligible += 1;
    const result = await createNotification({
      uid: player.id,
      eventType: "streak.inactivity_reminder",
      category: "streak",
      priority: inactiveDays >= 7 ? "normal" : "low",
      title: reminder.title,
      description: reminder.description,
      href: "/dashboard",
      deduplicationKey: `streak-reminder:${lastActivityDate}:${inactiveDays}`,
      expiresAt: new Date(`${today}T23:59:59.999Z`),
    });
    if (result.created) created += 1;
  }
  return { scanned: candidates.size, eligible, created, limited: candidates.size === BATCH_SIZE, date: today };
}
