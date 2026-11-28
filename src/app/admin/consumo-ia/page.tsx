import { requirePermission } from "@/core/admin/admin-service";
import { AIUsagePanel } from "@/presentation/components/admin/ai-usage-panel";
export default async function AIUsagePage() {
  await requirePermission("ai.usage.read");
  await requirePermission("finance.read");
  return <AIUsagePanel />;
}
