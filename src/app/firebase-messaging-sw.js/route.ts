export const dynamic = "force-dynamic";

export async function GET() {
  const config = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  };
  const script = `importScripts('https://www.gstatic.com/firebasejs/12.18.0/firebase-app-compat.js');\nimportScripts('https://www.gstatic.com/firebasejs/12.18.0/firebase-messaging-compat.js');\nfirebase.initializeApp(${JSON.stringify(config)});\nconst messaging = firebase.messaging();\nmessaging.onBackgroundMessage((payload) => { const data = payload.data || {}; self.registration.showNotification(data.title || 'IAgnóstico', { body: data.body || '', icon: '/icon.png', badge: '/icon.png', data: { href: data.href || '/notificacoes' } }); });\nself.addEventListener('notificationclick', (event) => { event.notification.close(); event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => { const target = new URL(event.notification.data.href || '/notificacoes', self.location.origin).href; const current = windows.find((client) => client.url === target); return current ? current.focus() : clients.openWindow(target); })); });`;
  return new Response(script, { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store", "Service-Worker-Allowed": "/" } });
}
