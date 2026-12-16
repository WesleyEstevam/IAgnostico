import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, BellRing } from "lucide-react";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { getNotificationPreferences } from "@/core/notifications/notification-service";
import { Navbar } from "@/presentation/components/shared/navbar";
import { NotificationPreferencesForm } from "@/presentation/components/notifications/notification-preferences";
import { noIndexMetadata } from "@/core/seo/no-index";
export const metadata = noIndexMetadata;
export default async function NotificationPreferencesPage() { const user = await getCurrentFirebaseUser(); if (!user) redirect("/login?next=/perfil/notificacoes"); const preferences = await getNotificationPreferences(user.uid); return <div className="min-h-screen bg-background"><Navbar /><main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12"><Link href="/perfil" className="inline-flex items-center gap-2 text-sm font-extrabold text-muted-foreground hover:text-primary"><ArrowLeft className="h-4 w-4" />Voltar ao perfil</Link><div className="mb-8 mt-6"><span className="inline-grid h-12 w-12 place-items-center rounded-2xl bg-primary/15 text-primary"><BellRing className="h-6 w-6" /></span><h1 className="mt-4 text-3xl font-black sm:text-4xl">Preferências de notificações</h1><p className="mt-2 font-bold text-muted-foreground">Escolha como deseja receber atualizações da sua jornada.</p></div><NotificationPreferencesForm initialPreferences={preferences} /></main></div>; }
