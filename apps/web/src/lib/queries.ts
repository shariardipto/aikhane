import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import type {
  BillingOptions,
  ChatMode,
  ConversationMessage,
  ConversationSummary,
  MeResponse,
  ModelsResponse,
  MyPayment,
  SignInOptions,
  SupportChannels,
  UsageDetails,
  UserPreferences,
} from "@repo/shared";
import { api } from "./api.ts";
import { useSession } from "./auth.ts";
import { useI18n, type Lang } from "./i18n.tsx";

/** True once a session exists (guest or signed in). */
export function useHasSession() {
  const s = useSession();
  return { hasSession: Boolean(s.data?.user), isPending: s.isPending, user: s.data?.user ?? null };
}

export function useMe() {
  const { hasSession } = useHasSession();
  return useQuery({ queryKey: ["me"], queryFn: () => api<MeResponse>("/api/me"), enabled: hasSession });
}

/**
 * Guest or account. `loading` until the session (and a signed-in account) has loaded: show neither the guest
 * parts nor the account's until then, so a reload doesn't flash "Sign up" before the account appears.
 */
export function useGuestState() {
  const { hasSession, isPending } = useHasSession();
  const me = useMe();
  const loading = isPending || (hasSession && me.isPending);
  return { loading, isGuest: !loading && (!hasSession || Boolean(me.data?.user.isGuest)) };
}

/** The model menu (the Code workspace's also has the Code effort), plus whether this user can send images. */
export function useModels(mode: ChatMode = "chat") {
  const { user } = useHasSession();
  return useQuery({
    queryKey: ["models", user?.id ?? "visitor", mode],
    queryFn: () => api<ModelsResponse>(`/api/models${mode === "code" ? "?mode=code" : ""}`).then((r) => ({ models: r.models, images: r.images ?? "no" })),
  });
}

/** Saved chats of one workspace (Chat or Code). */
export function useConversations(mode: ChatMode) {
  const { hasSession, user } = useHasSession();
  return useQuery({
    queryKey: ["conversations", user?.id, mode],
    queryFn: () => api<{ conversations: ConversationSummary[] }>(`/api/conversations?mode=${mode}`).then((r) => r.conversations),
    enabled: hasSession,
  });
}

export function useConversation(id: string | undefined) {
  return useQuery({
    queryKey: ["conversation", id],
    queryFn: () => api<{ conversation: ConversationSummary; messages: ConversationMessage[] }>(`/api/conversations/${id}`),
    enabled: Boolean(id),
  });
}

/** Which sign-in buttons the server offers ("Continue with Google" only when it's set up). */
export function useSignInOptions() {
  return useQuery({ queryKey: ["sign-in-options"], queryFn: () => api<SignInOptions>("/api/sign-in-options"), staleTime: 5 * 60_000 });
}

export function useBillingOptions() {
  return useQuery({ queryKey: ["billing-options"], queryFn: () => api<BillingOptions>("/api/billing/options"), staleTime: 60_000 });
}

/**
 * On the highest plan for sale (Max today): there's nothing to upgrade to, so upgrade prompts are hidden.
 * A plan that isn't for sale (Free, a hidden one) is never the top.
 */
export function useIsTopPlan(): boolean {
  const me = useMe();
  const options = useBillingOptions();
  const plans = options.data?.plans ?? [];
  const current = plans.find((p) => p.id === me.data?.plan.id);
  return Boolean(current) && !plans.some((p) => p.priceBdt > current!.priceBdt);
}

export function useMyPayments(enabled: boolean) {
  return useQuery({ queryKey: ["my-payments"], queryFn: () => api<{ payments: MyPayment[] }>("/api/billing/payments").then((r) => r.payments), enabled });
}

/** The Usage tab: windows, this week by model, forecast, what the plan includes. */
export function useUsageDetails(enabled: boolean) {
  return useQuery({ queryKey: ["me", "usage"], queryFn: () => api<UsageDetails>("/api/me/usage"), enabled });
}

/** How to reach AiKhane (the Support page). */
export function useSupportChannels() {
  return useQuery({ queryKey: ["support"], queryFn: () => api<SupportChannels>("/api/support"), staleTime: 60_000 });
}

/** Saves preferences that follow a signed-in user to every device (guests keep them on this device only). */
export function useSavePreferences() {
  const qc = useQueryClient();
  const me = useMe();
  const signedIn = Boolean(me.data && !me.data.user.isGuest);
  return useCallback(
    async (patch: Partial<UserPreferences>) => {
      if (!signedIn) return;
      qc.setQueryData<MeResponse>(["me"], (m) => (m ? { ...m, preferences: { ...m.preferences, ...patch } } : m));
      await api("/api/me/preferences", { method: "PATCH", body: patch });
    },
    [qc, signedIn],
  );
}

/** Changes the language here, and for a signed-in user on their other devices too. */
export function useSetLanguage() {
  const { setLang } = useI18n();
  const save = useSavePreferences();
  return useCallback(
    (l: Lang) => {
      setLang(l);
      save({ language: l }).catch(() => {}); // still changed on this device
    },
    [setLang, save],
  );
}

/** Applies a signed-in user's saved language once, when their account loads on this device. */
export function useSyncedLanguage() {
  const me = useMe();
  const { lang, setLang } = useI18n();
  const synced = useRef<string | null>(null);
  useEffect(() => {
    const u = me.data?.user;
    if (!u || u.isGuest || synced.current === u.id) return;
    synced.current = u.id;
    const saved = me.data!.preferences.language;
    if (saved && saved !== lang) setLang(saved);
  }, [me.data, lang, setLang]);
}
