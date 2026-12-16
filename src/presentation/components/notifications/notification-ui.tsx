"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bell, BellRing, BookOpen, Coins, CreditCard, Flame, Gift, GraduationCap, Megaphone, Medal, ShieldCheck, Sparkles, Stethoscope, Trophy, Wrench, X } from "lucide-react";
import { doc, onSnapshot } from "firebase/firestore";
import { getFirebaseFirestore } from "@/infrastructure/firebase/client";
import { getAuthSnapshot, getServerAuthSnapshot, subscribeToAuth } from "@/presentation/auth/auth-store";
import { categoryLabels, type NotificationCategory, type PlayerNotification } from "@/core/notifications/notification-types";
import { useNotificationSound } from "@/presentation/hooks/use-notification-sound";

const icons: Record<NotificationCategory, typeof Bell> = { achievement: Trophy, level: Sparkles, streak: Flame, ranking: Medal, challenge: Gift, learning: GraduationCap, clinical_case: Stethoscope, performance: BookOpen, news: Megaphone, security: ShieldCheck, billing: CreditCard, credits: Coins, maintenance: Wrench, announcement: Bell, promotion: Gift };

export function relativeNotificationDate(value: string | null) {
  if (!value) return "Agora";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  if (minutes < 1) return "Agora";
  if (minutes < 60) return `Há ${minutes} min`;
  const hours = Math.floor(minutes / 60); if (hours < 24) return `Há ${hours} h`;
  const days = Math.floor(hours / 24); return days === 1 ? "Ontem" : `Há ${days} dias`;
}

export function NotificationItem({ notification, onRead, onDelete }: { notification: PlayerNotification; onRead?: (id: string) => void; onDelete?: (id: string) => void }) {
  const Icon = icons[notification.category];
  const body = <><span className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ${notification.readAt ? "bg-muted text-muted-foreground" : "bg-primary/15 text-primary"}`}><Icon className="h-5 w-5" /></span><span className="min-w-0 flex-1"><span className="flex items-start gap-2"><strong className="line-clamp-1 text-sm font-extrabold">{notification.title}</strong>{!notification.readAt && <span aria-label="Não lida" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}</span><span className="mt-0.5 block line-clamp-2 text-xs font-bold text-muted-foreground">{notification.description}</span><span className="mt-1 block text-[11px] font-bold text-muted-foreground">{categoryLabels[notification.category]} · {relativeNotificationDate(notification.createdAt)}</span></span></>;
  return <article className={`group flex gap-3 rounded-2xl p-3 transition ${notification.readAt ? "" : "bg-primary/[0.04]"}`}>{notification.href ? <Link href={notification.href} onClick={() => onRead?.(notification.id)} className="flex min-w-0 flex-1 gap-3 rounded-xl outline-none focus:ring-4 focus:ring-primary/15">{body}</Link> : <div className="flex min-w-0 flex-1 gap-3">{body}</div>}{onDelete && <button type="button" aria-label="Excluir notificação" onClick={() => onDelete(notification.id)} className="invisible grid h-9 w-9 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive group-hover:visible focus:visible"><X className="h-4 w-4" /></button>}</article>;
}

export function NotificationBell() {
  const auth = useSyncExternalStore(subscribeToAuth, getAuthSnapshot, getServerAuthSnapshot);
  const [count, setCount] = useState(0); const [open, setOpen] = useState(false); const [items, setItems] = useState<PlayerNotification[]>([]);
  const [countReady, setCountReady] = useState(false);
  const [soundsEnabled, setSoundsEnabled] = useState(true);
  const previousCountRef = useRef<number | null>(null);
  const { unlock: unlockNotificationSound, play: playNotificationSound } = useNotificationSound();
  useEffect(() => {
    const unlock = () => unlockNotificationSound();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [unlockNotificationSound]);
  useEffect(() => {
    if (!auth) return;
    previousCountRef.current = null;
    const applyCount = (value: unknown) => { if (typeof value !== "number") return; setCount(Math.min(999, Math.max(0, value))); setCountReady(true); };
    const refreshCount = () => void fetch("/api/notifications/count", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((data) => applyCount(data?.unreadCount)).catch(() => undefined);
    refreshCount();
    const interval = window.setInterval(refreshCount, 30_000);
    const unsubscribe = onSnapshot(doc(getFirebaseFirestore(), "users", auth.user.uid, "notificationMeta", "summary"), (snapshot) => applyCount(Number(snapshot.data()?.unreadCount) || 0), () => undefined);
    return () => { window.clearInterval(interval); unsubscribe(); };
  }, [auth]);
  useEffect(() => {
    if (!auth) return;
    void fetch("/api/notifications/preferences", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => setSoundsEnabled(data?.sounds !== false))
      .catch(() => setSoundsEnabled(true));
  }, [auth]);
  useEffect(() => {
    if (!countReady) return;
    if (previousCountRef.current !== null && count > previousCountRef.current && soundsEnabled) {
      playNotificationSound();
    }
    previousCountRef.current = count;
  }, [count, countReady, playNotificationSound, soundsEnabled]);
  useEffect(() => { if (!open) return; void fetch("/api/notifications").then((response) => response.ok ? response.json() : null).then((data) => setItems(data?.notifications ?? [])).catch(() => setItems([])); }, [open]);
  if (!auth) return null;
  const label = count ? `${count > 99 ? "99+" : count} notificações não lidas` : "Notificações";
  return <><button type="button" aria-label={label} aria-expanded={open} onClick={() => { unlockNotificationSound(); setOpen(true); }} className={`relative grid h-11 w-11 place-items-center rounded-2xl border border-border bg-card text-muted-foreground transition hover:bg-muted hover:text-primary ${count ? "animate-[pulse_2s_ease-in-out_infinite]" : ""}`}>{count ? <BellRing className="h-5 w-5 text-primary" /> : <Bell className="h-5 w-5" />}{count > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-5 rounded-full bg-destructive px-1 text-center text-[10px] font-black leading-5 text-destructive-foreground">{count > 99 ? "99+" : count}</span>}</button>{open && <div className="fixed inset-0 z-[70] bg-foreground/20 p-3 sm:absolute sm:inset-auto sm:right-0 sm:top-[4.5rem] sm:w-[25rem] sm:bg-transparent sm:p-0" role="dialog" aria-modal="true" aria-label="Notificações"><section className="absolute inset-x-3 bottom-3 top-16 overflow-hidden rounded-3xl border-2 border-border bg-card shadow-2xl sm:static sm:max-h-[34rem]"><header className="flex items-center justify-between border-b border-border px-5 py-4"><div><h2 className="font-extrabold">Notificações</h2><p className="text-xs font-bold text-muted-foreground">Atualizações da sua jornada</p></div><button type="button" aria-label="Fechar notificações" onClick={() => setOpen(false)} className="grid h-11 w-11 place-items-center rounded-xl hover:bg-muted"><X className="h-5 w-5" /></button></header><div className="max-h-[calc(100svh-11rem)] overflow-y-auto p-2 sm:max-h-96">{items.length ? items.slice(0, 6).map((item) => <NotificationItem key={item.id} notification={item} onRead={(id) => void fetch("/api/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "read", ids: [id] }) })} />) : <div className="px-5 py-12 text-center"><Bell className="mx-auto h-8 w-8 text-muted-foreground" /><p className="mt-3 text-sm font-extrabold">Nenhuma notificação ainda</p></div>}</div><footer className="border-t border-border p-3"><Link href="/notificacoes" onClick={() => setOpen(false)} className="btn-pop flex w-full justify-center bg-primary text-sm text-primary-foreground shadow-[var(--shadow-pop)]">Ver todas as notificações</Link></footer></section></div>}</>;
}
