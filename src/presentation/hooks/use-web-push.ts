"use client";

import { useState } from "react";
import { getToken } from "firebase/messaging";
import { getFirebaseMessaging } from "@/infrastructure/firebase/client";

export function useWebPush() {
  const [supported] = useState(() => typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(() => typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported");
  const [busy, setBusy] = useState(false);
  async function enable() {
    if (!supported) throw new Error("Este navegador não oferece suporte a notificações push.");
    const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
    if (!vapidKey) throw new Error("As notificações push ainda não foram configuradas pela plataforma.");
    setBusy(true);
    try {
      const result = await Notification.requestPermission(); setPermission(result);
      if (result !== "granted") throw new Error("A permissão de notificações não foi concedida.");
      const messaging = await getFirebaseMessaging(); if (!messaging) throw new Error("Este navegador não oferece suporte a notificações push.");
      const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js", { scope: "/" });
      const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
      if (!token) throw new Error("Não foi possível registrar este dispositivo para notificações.");
      const response = await fetch("/api/notifications/devices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
      if (!response.ok) throw new Error("Não foi possível salvar este dispositivo.");
      return token;
    } finally { setBusy(false); }
  }
  return { supported, permission, busy, enable };
}
