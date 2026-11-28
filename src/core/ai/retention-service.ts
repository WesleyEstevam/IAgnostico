import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
/** Only expired temporary artifacts and rejected-request counters; never clinical or billing records. */
export async function cleanupExpiredAIArtifacts() {
  const db = getFirebaseAdminFirestore();
  return db.runTransaction(async (tx) => {
    const collections = [
      "aiUsageExports",
      "aiUsageExportChunks",
      "aiExportRateLimits",
      "aiPlanLimitEvents",
    ];
    const expired = await Promise.all(
      collections.map((name) =>
        tx.get(db.collection(name).where("expiresAt", "<=", Timestamp.now()).limit(100)),
      ),
    );
    for (const result of expired) for (const doc of result.docs) tx.delete(doc.ref);
    return {
      deleted: expired.reduce((n, result) => n + result.size, 0),
      mayHaveMore: expired.some((result) => result.size === 100),
    };
  });
}
