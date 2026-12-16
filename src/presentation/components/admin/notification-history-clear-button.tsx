"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { clearNotificationCampaignHistory } from "@/app/admin/notificacoes/actions";

export function NotificationHistoryClearButton({ disabled }: { disabled: boolean }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  function clear() {
    if (!window.confirm("Excluir todo o histórico de campanhas? As notificações já entregues aos jogadores não serão apagadas.")) return;
    const formData = new FormData(); formData.set("confirm", "delete_campaign_history");
    startTransition(() => { void clearNotificationCampaignHistory(formData).then(({ removed }) => setMessage(`${removed} campanha(s) removida(s).`)).catch(() => setMessage("Não foi possível excluir o histórico.")); });
  }
  return <div className="mt-4"><button type="button" disabled={disabled || pending} onClick={clear} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-xs font-extrabold text-destructive hover:bg-destructive/10 disabled:opacity-50"><Trash2 className="h-4 w-4" />{pending ? "Excluindo..." : "Excluir histórico"}</button>{message && <p aria-live="polite" className="mt-2 text-xs font-bold text-muted-foreground">{message}</p>}</div>;
}
