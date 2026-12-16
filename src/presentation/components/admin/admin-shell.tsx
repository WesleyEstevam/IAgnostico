"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, BellRing, BookOpenText, CreditCard, HandCoins, Headphones, LayoutDashboard, ScrollText, Settings, ShieldCheck, TicketPercent, Users } from "lucide-react";
import { Logo } from "@/presentation/components/shared/logo";
import type { StaffRole } from "@/core/admin/admin-service";
import { AdminLogoutButton } from "./admin-logout-button";

const roleLabels: Record<StaffRole, string> = { superadmin: "Superadministrador", admin: "Administrador", support: "Atendimento / Suporte" };
const navigationGroups: Array<{ label: string; items: Array<{ href: string; label: string; icon: typeof Settings; roles: StaffRole[] }> }> = [
  { label: "Métricas e inteligência", items: [{ href: "/admin/consumo-ia", label: "Consumo de IA", icon: BarChart3, roles: ["superadmin", "admin"] }, { href: "/admin", label: "Dashboard", icon: LayoutDashboard, roles: ["superadmin", "admin", "support"] }] },
  { label: "Operação da plataforma", items: [{ href: "/admin/usuarios", label: "Usuários", icon: Users, roles: ["superadmin", "admin", "support"] }, { href: "/admin/casos", label: "Casos clínicos", icon: BookOpenText, roles: ["superadmin", "admin"] }, { href: "/admin/atendimento", label: "Atendimento", icon: Headphones, roles: ["superadmin", "admin", "support"] }] },
  { label: "Receita e assinaturas", items: [{ href: "/admin/planos", label: "Planos e assinaturas", icon: CreditCard, roles: ["superadmin", "admin"] }, { href: "/admin/cupons", label: "Cupons", icon: TicketPercent, roles: ["superadmin", "admin"] }, { href: "/admin/asaas", label: "Asaas", icon: HandCoins, roles: ["superadmin", "admin"] }] },
  { label: "Comunicação e alertas", items: [{ href: "/admin/notificacoes", label: "Notificações", icon: BellRing, roles: ["superadmin", "admin"] }, { href: "/admin/notificacoes/automacoes", label: "Mensagens automáticas", icon: BellRing, roles: ["superadmin", "admin"] }] },
  { label: "Governança e crescimento", items: [{ href: "/admin/auditoria", label: "Auditoria", icon: ScrollText, roles: ["superadmin", "admin"] }, { href: "/admin/configuracoes", label: "Configurações", icon: Settings, roles: ["superadmin", "admin"] }, { href: "/admin/seo-conteudo", label: "SEO e conteúdo", icon: BarChart3, roles: ["superadmin", "admin"] }] },
];

export function AdminShell({ children, role, displayName }: { children: React.ReactNode; role: StaffRole; displayName: string }) {
  const pathname = usePathname();
  const isActive = (href: string) => href === "/admin" || href === "/admin/notificacoes"
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
  return <div className="min-h-screen bg-background lg:grid lg:grid-cols-[17rem_1fr]">
    <aside className="border-b-2 border-border bg-card lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r-2">
      <div className="flex h-16 items-center justify-between px-4 lg:h-20 lg:px-6">
        <Logo href="/admin" />
        <span className="rounded-full bg-primary/15 px-2.5 py-1 text-[10px] font-extrabold uppercase text-primary">Admin</span>
      </div>
      <nav aria-label="Navegação administrativa" className="flex gap-4 overflow-x-auto px-4 pb-4 lg:block lg:space-y-5 lg:overflow-visible lg:pb-0">
        {navigationGroups.map((group) => {
          const items = group.items.filter((item) => item.roles.includes(role));
          if (!items.length) return null;
          return <section key={group.label} className="min-w-48 lg:min-w-0"><h2 className="mb-1 px-3 text-[10px] font-black uppercase tracking-wider text-muted-foreground">{group.label}</h2><div className="space-y-1">{items.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={isActive(href) ? "page" : undefined} className={`flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-extrabold transition ${isActive(href) ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-primary/10 hover:text-primary"}`}><Icon className="h-4 w-4" />{label}</Link>)}</div></section>;
        })}
      </nav>
      <div className="hidden border-t border-border p-4 lg:absolute lg:inset-x-0 lg:bottom-0 lg:flex lg:items-center lg:justify-between lg:gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-extrabold">
            <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate">{displayName}</span>
          </div>
          <p className="mt-1 truncate pl-6 text-[11px] font-bold text-muted-foreground">{roleLabels[role]}</p>
        </div>
        <AdminLogoutButton />
      </div>
    </aside>
    <div className="min-w-0">{children}</div>
  </div>;
}
