import { requirePermission } from "@/core/admin/admin-service";
import { getStreakReminderTemplates } from "@/core/notifications/streak-reminder-service";
import { StreakReminderSettings } from "@/presentation/components/admin/streak-reminder-settings";

export default async function NotificationAutomationsPage() {
  await requirePermission("notifications.manage");
  const templates = await getStreakReminderTemplates();
  return <main className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6 lg:px-8"><header><div className="inline-flex rounded-full bg-primary/15 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-primary">Notificações</div><h1 className="mt-3 text-4xl font-black">Mensagens automáticas</h1><p className="mt-1 font-bold text-muted-foreground">Controle os textos dos lembretes enviados pela automação de sequência.</p></header><StreakReminderSettings templates={templates} /></main>;
}
