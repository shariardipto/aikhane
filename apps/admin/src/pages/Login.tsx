import { useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { BRAND } from "@repo/shared";
import { Button, Field, Input } from "../components/ui.tsx";
import { api, queryClient } from "../lib/api.ts";

export function Login({ notAdmin }: { notAdmin?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(notAdmin ? "This account isn't an admin." : null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/sign-in/email", { body: { email, password } });
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await api("/api/auth/sign-out", { body: {} }).catch(() => {});
    setError(null);
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  };

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-line bg-surface p-6 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <ShieldCheck className="size-8 text-accent" aria-hidden />
          <div>
            <h1 className="text-lg font-semibold text-ink">{BRAND.name} admin</h1>
            <p className="text-sm text-ink-2">Sign in with an admin account.</p>
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <Field label="Email">
            <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </Field>
          <Field label="Password">
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {error && (
            <p className="text-sm text-critical-ink" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" loading={busy} className="mt-1 w-full">
            Sign in
          </Button>
          {notAdmin && (
            <Button type="button" variant="ghost" onClick={signOut}>
              Use a different account
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
