import "server-only";
import { usageDashboard } from "./analytics-service";
import {
  alertOverview,
  persistAlertEvaluation,
  recordAlertCollectionFailure,
} from "./alert-service";
export async function evaluateAlerts(environment?: string) {
  const overview = await alertOverview(environment);
  const now = new Date();
  const day = new Date(now.getTime() - 10800000).toISOString().slice(0, 10);
  try {
    const data = await usageDashboard(
      {
        from: `${day.slice(0, 7)}-01T00:00:00-03:00`,
        to: now.toISOString(),
        ...(environment ? { environment } : {}),
        ...(overview.settings.fxEntryId ? { fxEntryId: overview.settings.fxEntryId } : {}),
      },
      { alertContext: true },
    );
    await persistAlertEvaluation(data.alertContext!, overview.settings, environment);
    return alertOverview(environment);
  } catch (error) {
    if (
      overview.settings.enabled &&
      !(error instanceof Error && error.message === "SETTINGS_CONFLICT")
    )
      await recordAlertCollectionFailure(environment).catch(() => {});
    throw error;
  }
}
