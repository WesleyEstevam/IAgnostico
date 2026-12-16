export const NOTIFICATION_CATEGORIES = [
  "achievement", "level", "streak", "ranking", "challenge", "learning",
  "clinical_case", "performance", "news", "security", "billing", "credits",
  "maintenance", "announcement", "promotion",
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export type NotificationPriority = "low" | "normal" | "high" | "critical";
export type NotificationChannel = "in_app" | "push" | "email";

export type PlayerNotification = {
  id: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  title: string;
  description: string;
  href: string | null;
  readAt: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  campaignId: string | null;
};

export type NotificationPreferences = {
  categories: Record<NotificationCategory, { inApp: boolean; push: boolean; email: boolean }>;
  quietHours: { enabled: boolean; start: string; end: string; timeZone: string };
  sounds: boolean;
  animations: boolean;
  frequency: "immediate" | "daily";
  pushEnabled: boolean;
};

export const categoryLabels: Record<NotificationCategory, string> = {
  achievement: "Conquistas", level: "Níveis e experiência", streak: "Sequência de estudos",
  ranking: "Ranking", challenge: "Desafios e missões", learning: "Aprendizagem",
  clinical_case: "Casos clínicos", performance: "Desempenho", news: "Novidades",
  security: "Segurança", billing: "Assinaturas e pagamentos", credits: "Créditos",
  maintenance: "Manutenção", announcement: "Comunicados gerais", promotion: "Promoções",
};
