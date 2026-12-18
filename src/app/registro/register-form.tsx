"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createUserWithEmailAndPassword, signOut, updateProfile } from "firebase/auth";
import { getFirebaseAuth } from "@/infrastructure/firebase/client";
import { refreshAuthSession } from "@/presentation/auth/auth-store";
import { apiResponseError, readApiResponse } from "@/presentation/http/read-api-response";

export function RegisterForm() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();

  async function submitRegistration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const name = String(formData.get("name")).trim();
    const email = String(formData.get("email")).trim();
    const password = String(formData.get("password"));
    const university = String(formData.get("university") ?? "").trim();
    const instagram = String(formData.get("instagram") ?? "").trim();
    setPending(true);
    setErrorMessage(undefined);

    try {
      const auth = await getFirebaseAuth();
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(credential.user, { displayName: name });
      const idToken = await credential.user.getIdToken(true);
      const response = await fetch("/api/auth/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken, university, instagram }) });
      const payload = await readApiResponse<{ error: string }>(response);
      if (!response.ok) throw apiResponseError(response, payload.error);
      if (!Object.keys(payload).length) throw new Error("O servidor não confirmou a criação da sessão. Consulte os logs da função /api/auth/session na Vercel.");
      await signOut(auth);
      await refreshAuthSession();
      router.replace("/dashboard");
      router.refresh();
    } catch (error) {
      try {
        const auth = await getFirebaseAuth();
        if (auth.currentUser) await signOut(auth);
      } catch {
        // Preserve the original registration error shown below.
      }
      const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
      setErrorMessage(code === "auth/email-already-in-use" ? "Este e-mail já possui uma conta." : error instanceof Error ? error.message : "Não foi possível criar sua conta.");
    } finally {
      setPending(false);
    }
  }

  return <form className="mt-8 space-y-5" onSubmit={submitRegistration}>
    <label className="block"><span className="mb-2 block text-sm font-extrabold">Nome</span><input name="name" autoComplete="name" required disabled={pending} className="w-full rounded-2xl border-2 border-border bg-muted/30 px-4 py-3.5 font-bold outline-none focus:border-primary" /></label>
    <label className="block"><span className="mb-2 block text-sm font-extrabold">E-mail</span><input type="email" name="email" autoComplete="email" required disabled={pending} className="w-full rounded-2xl border-2 border-border bg-muted/30 px-4 py-3.5 font-bold outline-none focus:border-primary" /></label>
    <label className="block"><span className="mb-2 block text-sm font-extrabold">Senha</span><input type="password" name="password" autoComplete="new-password" minLength={6} required disabled={pending} className="w-full rounded-2xl border-2 border-border bg-muted/30 px-4 py-3.5 font-bold outline-none focus:border-primary" /></label>
    <label className="block"><span className="mb-2 block text-sm font-extrabold">Universidade <span className="font-normal text-muted-foreground">(opcional)</span></span><input name="university" maxLength={120} placeholder="Nome da universidade onde você estuda" disabled={pending} className="w-full rounded-2xl border-2 border-border bg-muted/30 px-4 py-3.5 font-bold outline-none focus:border-primary" /></label>
    <label className="block"><span className="mb-2 block text-sm font-extrabold">Instagram <span className="font-normal text-muted-foreground">(opcional)</span></span><input name="instagram" maxLength={31} placeholder="@seuusuario" autoComplete="url" disabled={pending} className="w-full rounded-2xl border-2 border-border bg-muted/30 px-4 py-3.5 font-bold outline-none focus:border-primary" /><span className="mt-2 block text-xs font-bold text-muted-foreground">Se informado, seu perfil ficará visível no ranking.</span></label>
    {errorMessage && <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-bold text-destructive">{errorMessage}</p>}
    <button type="submit" disabled={pending} className="btn-pop w-full bg-primary text-primary-foreground shadow-[var(--shadow-pop)] disabled:opacity-60">{pending ? "Criando conta..." : "Criar conta grátis"}</button>
  </form>;
}
