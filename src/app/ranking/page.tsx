import { redirect } from "next/navigation";
import { Instagram } from "lucide-react";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { getLeaderboard } from "@/core/player/leaderboard-service";
import { Navbar } from "@/presentation/components/shared/navbar";
import { instagramProfileUrl } from "@/shared/constants/instagram";

type LeaderboardPlayer = Awaited<ReturnType<typeof getLeaderboard>>["players"][number];

const podiumStyles = {
  1: { medal: "🥇", label: "Campeão", card: "border-amber-300 bg-gradient-to-b from-amber-100 via-amber-50 to-white shadow-[0_9px_0_#d97706,0_18px_30px_-16px_rgb(146_64_14/0.55)] dark:from-amber-950/70 dark:via-amber-950/30 dark:to-card", badge: "bg-amber-300 text-amber-950", base: "bg-gradient-to-b from-amber-300 to-amber-500 shadow-[0_6px_0_#b45309]", xp: "text-amber-900 dark:text-amber-200" },
  2: { medal: "🥈", label: "2º lugar", card: "border-slate-300 bg-gradient-to-b from-slate-100 to-white shadow-[0_7px_0_#94a3b8,0_14px_24px_-16px_rgb(51_65_85/0.45)] dark:from-slate-800/70 dark:to-card", badge: "bg-slate-300 text-slate-800", base: "bg-gradient-to-b from-slate-300 to-slate-500 shadow-[0_5px_0_#64748b]", xp: "text-slate-800 dark:text-slate-200" },
  3: { medal: "🥉", label: "3º lugar", card: "border-orange-300 bg-gradient-to-b from-orange-100 to-white shadow-[0_7px_0_#c2410c,0_14px_24px_-16px_rgb(154_52_18/0.45)] dark:from-orange-950/60 dark:to-card", badge: "bg-orange-300 text-orange-950", base: "bg-gradient-to-b from-orange-300 to-orange-500 shadow-[0_5px_0_#c2410c]", xp: "text-orange-900 dark:text-orange-200" },
} as const;

function Avatar({ name, photoURL, podium = false }: { name: string; photoURL: string | null; podium?: boolean }) {
  return <span
    aria-hidden="true"
    className={`grid shrink-0 place-items-center rounded-full bg-primary/15 bg-cover bg-center font-extrabold text-primary ${podium ? "h-12 w-12 text-lg sm:h-16 sm:w-16 sm:text-xl" : "h-11 w-11"}`}
    style={photoURL ? { backgroundImage: `url(${photoURL})` } : undefined}
  >
    {!photoURL && name[0]?.toUpperCase()}
  </span>;
}

function InstagramLink({ handle, compact = false }: { handle: string | null; compact?: boolean }) {
  const href = handle ? instagramProfileUrl(handle) : null;
  if (!href) return null;
  return <a href={href} target="_blank" rel="noopener noreferrer" className={`inline-flex max-w-full items-center gap-1 rounded-md font-extrabold text-primary hover:underline ${compact ? "mt-1 text-[10px] sm:text-xs" : "mt-1 text-xs"}`} aria-label={`Abrir Instagram de @${handle} em nova aba`}><Instagram className="h-3.5 w-3.5 shrink-0" /><span className="truncate">@{handle}</span></a>;
}

function PodiumCard({ player, number }: { player: LeaderboardPlayer; number: 1 | 2 | 3 }) {
  const style = podiumStyles[number];
  const isChampion = number === 1;
  return <article className={`card-pop relative flex min-w-0 flex-col items-center px-2 py-3 text-center transition-transform duration-200 [transform:perspective(900px)_rotateX(2deg)] hover:[transform:perspective(900px)_rotateX(0deg)_translateY(-3px)] sm:px-4 ${style.card} ${isChampion ? "-mt-4 pb-6 pt-5 sm:-mt-7 sm:pb-8 sm:pt-6" : "mt-3 sm:mt-6"} ${player.isCurrentPlayer ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`}>
    <div className="absolute -top-5 left-1/2 z-10 flex -translate-x-1/2 flex-col items-center gap-1 whitespace-nowrap"><span className={`rounded-full px-2 py-1 text-[9px] font-black uppercase tracking-widest sm:text-[10px] ${style.badge}`}>{number}º lugar</span>{player.isCurrentPlayer ? <span className="rounded-full bg-primary px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-primary-foreground sm:text-[10px]">Você</span> : null}</div>
    <span className={`drop-shadow-sm ${isChampion ? "text-4xl sm:text-5xl" : "text-3xl sm:text-4xl"}`} aria-label={style.label}>{style.medal}</span>
    <div className={`mt-2 rounded-full border-2 border-background p-0.5 ${isChampion ? "shadow-[0_5px_0_#d97706]" : "shadow-[0_4px_0_rgb(100_116_139)]"}`}><Avatar name={player.displayName} photoURL={player.photoURL} podium /></div>
    <p className={`mt-3 line-clamp-2 min-h-8 w-full leading-tight ${isChampion ? "text-sm font-black sm:min-h-10 sm:text-base" : "text-xs font-black sm:min-h-10 sm:text-sm"}`}>{player.displayName}</p>
    <p className="line-clamp-2 min-h-7 w-full text-[10px] font-bold leading-tight text-muted-foreground sm:min-h-8 sm:text-xs">{player.university ?? "Instituição não informada"}</p>
    <InstagramLink handle={player.instagram} compact />
    <p className={`mt-2 text-xs font-black tracking-tight sm:text-base ${style.xp}`}>★ {new Intl.NumberFormat("pt-BR").format(player.xp)} XP</p>
    <div aria-hidden="true" className={`absolute inset-x-3 -bottom-3 h-4 rounded-b-xl ${style.base}`} />
  </article>;
}

export default async function RankingPage() {
  const user = await getCurrentFirebaseUser();
  if (!user) redirect("/login");

  const { players, currentPlayer } = await getLeaderboard(user.uid);
  const number = new Intl.NumberFormat("pt-BR");
  const topThree = players.slice(0, 3);
  const remainingPlayers = players.slice(3);
  const currentPlayerInPodium = currentPlayer?.position && currentPlayer.position <= 3;
  const podiumSlots = [topThree[1] ?? null, topThree[0] ?? null, topThree[2] ?? null] as const;

  return <div className="min-h-screen overflow-x-hidden bg-background">
    <Navbar />
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6">
      <header>
        <div className="inline-flex rounded-full bg-xp/20 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-xp-foreground">Liga geral</div>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">Ranking de jogadores 🏆</h1>
        <p className="font-bold text-muted-foreground">Ganhe XP resolvendo casos e suba de posição.</p>
      </header>

      {players.length > 0 && <section aria-label="Pódio dos melhores jogadores" className="card-pop overflow-visible bg-[radial-gradient(circle_at_top,_rgb(255_255_255),_var(--color-accent))] px-2 pb-8 pt-9 sm:px-5 sm:pb-10 sm:pt-12">
        <div className="mb-11 text-center sm:mb-14"><p className="text-xs font-black uppercase tracking-[0.22em] text-primary">Os melhores da temporada</p><h2 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">Pódio Top 3</h2></div>
        <div className="grid grid-cols-3 items-end gap-1 sm:gap-4">
          {podiumSlots.map((player, index) => {
            const position = ([2, 1, 3] as const)[index];
            return player ? <PodiumCard key={player.uid} player={player} number={position} /> : <div key={`empty-${position}`} aria-hidden="true" />;
          })}
        </div>
      </section>}

      {currentPlayer && !currentPlayerInPodium && <section className="card-pop border-primary/30 bg-primary/5 p-4 sm:p-5">
        <p className="text-xs font-extrabold uppercase tracking-wider text-primary">Sua posição</p>
        <div className="mt-2 flex items-center gap-3">
          <strong className="text-3xl">#{currentPlayer.position}</strong>
          <Avatar name={currentPlayer.displayName} photoURL={currentPlayer.photoURL} />
          <div className="min-w-0 flex-1"><p className="truncate font-extrabold">{currentPlayer.displayName}</p><p className="truncate text-xs font-bold text-muted-foreground">{currentPlayer.university ?? "Universidade não informada"} · 🔥 {currentPlayer.streak}</p><InstagramLink handle={currentPlayer.instagram} /></div>
          <strong className="whitespace-nowrap text-sm text-xp-foreground sm:text-base">★ {number.format(currentPlayer.xp)} XP</strong>
        </div>
      </section>}

      <section aria-labelledby="general-ranking-title">
        <div className="mb-3 px-1"><h2 id="general-ranking-title" className="text-xl font-extrabold uppercase tracking-tight sm:text-2xl">Classificação geral</h2><p className="text-sm font-bold text-muted-foreground">Confira a posição dos demais jogadores.</p></div>
        <div className="card-pop overflow-hidden p-2">
          {players.length === 0 ? <p className="px-4 py-12 text-center font-bold text-muted-foreground">O ranking aparecerá quando os jogadores entrarem novamente na plataforma.</p> : remainingPlayers.length ? <div className="divide-y-2 divide-border">
            {remainingPlayers.map((player) => <article key={player.uid} className={`flex items-center gap-2 rounded-xl px-2 py-3 sm:gap-3 sm:px-3 ${player.isCurrentPlayer ? "bg-primary/10" : ""}`}>
              <span className="w-8 shrink-0 text-center text-sm font-extrabold text-muted-foreground sm:w-9 sm:text-base">#{player.position}</span>
              <Avatar name={player.displayName} photoURL={player.photoURL} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-extrabold">{player.displayName}{player.isCurrentPlayer ? <span className="ml-1 text-xs text-primary">(você)</span> : null}</p>
                <p className="truncate text-[11px] font-bold text-muted-foreground sm:text-xs">{player.university ?? "Universidade não informada"} · {player.casesPlayed} casos · {player.averageAccuracy}% de acerto</p>
                <InstagramLink handle={player.instagram} />
              </div>
              <strong className="whitespace-nowrap text-xs text-xp-foreground sm:text-sm">★ {number.format(player.xp)} XP</strong>
            </article>)}
          </div> : <p className="px-4 py-10 text-center text-sm font-bold text-muted-foreground">Ainda não há outros jogadores classificados.</p>}
        </div>
      </section>
    </main>
  </div>;
}
