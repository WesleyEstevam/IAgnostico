import { redirect } from "next/navigation";
import { Bell } from "lucide-react";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { listPlayerNotifications } from "@/core/notifications/notification-service";
import { Navbar } from "@/presentation/components/shared/navbar";
import { NotificationCenter } from "@/presentation/components/notifications/notification-center";
import { noIndexMetadata } from "@/core/seo/no-index";
export const metadata = noIndexMetadata;
export default async function NotificationsPage() { const user = await getCurrentFirebaseUser(); if (!user) redirect("/login?next=/notificacoes"); const result = await listPlayerNotifications(user.uid); return <div className="min-h-screen bg-background"><Navbar /><main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12"><div className="mb-8"><span className="inline-grid h-12 w-12 place-items-center rounded-2xl bg-primary/15 text-primary"><Bell className="h-6 w-6" /></span><h1 className="mt-4 text-3xl font-black sm:text-4xl">Notificações</h1><p className="mt-2 font-bold text-muted-foreground">Acompanhe suas conquistas, atualizações e informações importantes.</p></div><NotificationCenter initialNotifications={result.notifications} initialCursor={result.nextCursor} /></main></div>; }
