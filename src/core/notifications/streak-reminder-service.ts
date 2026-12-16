import "server-only";

import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { createNotification } from "./notification-service";
import { getPreviousDateKey, getShiftDateKey } from "@/core/shifts/shift-service";

const BATCH_SIZE = 250;
export const DEFAULT_STREAK_REMINDERS: Record<1 | 3 | 7, { title: string; description: string }> = {
  1: { title: "Continue no foco", description: "Seu foco continua esperando por você. Que tal um plantão hoje?" },
  3: { title: "Retome sua sequência", description: "Sua sequência de estudos pode ser retomada. Continue evoluindo no seu ritmo." },
  7: { title: "Quando estiver pronto, continue", description: "Sentimos sua falta. Retome seus casos clínicos quando estiver pronto." },
};

export type StreakReminderTemplates = Record<1 | 3 | 7, { title: string; description: string }>;

function template(value: unknown, fallback: { title: string; description: string }) {
  const candidate = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const title = typeof candidate.title === "string" ? candidate.title.trim().slice(0, 120) : "";
  const description = typeof candidate.description === "string" ? candidate.description.trim().slice(0, 300) : "";
  return title.length >= 3 && description.length >= 5 ? { title, description } : fallback;
}

export async function getStreakReminderTemplates(): Promise<StreakReminderTemplates> {
  const data = (await getFirebaseAdminFirestore().collection("notificationAutomations").doc("streak-inactivity").get()).data();
  const messages = data?.messages && typeof data.messages === "object" ? data.messages as Record<string, unknown> : {};
  return { 1: template(messages["1"], DEFAULT_STREAK_REMINDERS[1]), 3: template(messages["3"], DEFAULT_STREAK_REMINDERS[3]), 7: template(messages["7"], DEFAULT_STREAK_REMINDERS[7]) };
}

function daysSince(dateKey: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return -1;
  const from = Date.parse(`${dateKey}T12:00:00Z`);
  const to = Date.parse(`${today}T12:00:00Z`);
  return Number.isFinite(from) && Number.isFinite(to) ? Math.round((to - from) / 86_400_000) : -1;
}

/** Evaluates only real learning activity and never invents streak information. */
export async function runStreakReminders() {
  const firestore = getFirebaseAdminFirestore();
  const reminders = await getStreakReminderTemplates();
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
    const reminder = [1, 3, 7].includes(inactiveDays)
      ? reminders[inactiveDays as 1 | 3 | 7]
      : undefined;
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
