/**
 * Feedback (the account menu, the About page) and bug reports (a reply's flag, a chat's menu). Both go to
 * Admin → Feedback. Anyone can send them: a visitor without a session gets a guest one first.
 */
import { useEffect, useState, type FormEvent } from "react";
import { BUG_REASONS, FEEDBACK_CATEGORIES, type BugReason, type FeedbackCategory } from "@repo/shared";
import { api } from "../lib/api.ts";
import { ensureSession } from "../lib/auth.ts";
import { useI18n, type MessageKey } from "../lib/i18n.tsx";
import { Button, cx, Dialog, Field, Label, useToast } from "./ui.tsx";

const CATEGORY_LABEL: Record<FeedbackCategory, MessageKey> = {
  idea: "feedbackIdea",
  like: "feedbackLike",
  problem: "feedbackProblem",
  other: "feedbackOther",
};
const REASON_LABEL: Record<BugReason, MessageKey> = {
  wrong: "bugWrong",
  format: "bugFormat",
  stopped: "bugStopped",
  error: "bugError",
  slow: "bugSlow",
  other: "bugOther",
};

const TEXTAREA =
  "w-full resize-y border border-line-strong bg-surface px-3 py-2.5 text-[0.95rem] text-ink placeholder:text-muted focus:outline-2 focus:outline-offset-0 focus:outline-red";
/** A square choice: ink when picked, as the app's other toggles. */
const choice = (on: boolean) =>
  cx(
    "caps border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-red",
    on ? "border-ink bg-ink text-page" : "border-line-strong text-ink-2 hover:border-ink hover:text-ink",
  );

function Failure({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className="border border-red bg-red-wash px-3 py-2 text-sm text-red" role="alert">
      {error}
    </p>
  );
}

export function FeedbackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [rating, setRating] = useState<number | null>(null);
  const [category, setCategory] = useState<FeedbackCategory>("idea");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setRating(null);
    setCategory("idea");
    setMessage("");
    setError(null);
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await ensureSession();
      await api("/api/feedback", {
        method: "POST",
        body: { category, ...(rating ? { rating } : {}), message, page: window.location.pathname, language: lang },
      });
      toast.show(t("feedbackThanks"));
      onClose();
    } catch (err) {
      setError((err as Error).message || t("genericError"));
    } finally {
      setBusy(false);
    }
  };
  const digit = (n: number) => n.toLocaleString(lang === "bn" ? "bn-BD" : "en");

  return (
    <Dialog open={open} onClose={onClose} title={t("feedbackTitle")} wide>
      <form onSubmit={submit} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label className="text-ink">{t("feedbackRate")}</Label>
          <div className="flex gap-2" role="radiogroup" aria-label={t("feedbackRate")}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={t("feedbackStar", { n: digit(n) })}
                onClick={() => setRating(rating === n ? null : n)}
                className={cx(
                  "caps inline-flex size-11 items-center justify-center border transition-colors focus-visible:outline-2 focus-visible:outline-red",
                  rating !== null && n <= rating ? "border-red bg-red text-white" : "border-line-strong text-ink-2 hover:border-ink hover:text-ink",
                )}
              >
                {digit(n)}
              </button>
            ))}
          </div>
          <span className="caps text-muted">{t("feedbackRateHint")}</span>
        </div>
        <div className="flex flex-col gap-2">
          <Label className="text-ink">{t("feedbackKind")}</Label>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("feedbackKind")}>
            {FEEDBACK_CATEGORIES.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={category === c} onClick={() => setCategory(c)} className={choice(category === c)}>
                {t(CATEGORY_LABEL[c])}
              </button>
            ))}
          </div>
        </div>
        <Field label={t("feedbackMessage")}>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={5}
            minLength={3}
            maxLength={4000}
            required
            placeholder={t("feedbackPlaceholder")}
            className={TEXTAREA}
          />
        </Field>
        <p className="text-sm text-ink-2">{t("feedbackNote", { help: t("supportNav") })}</p>
        <Failure error={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant="red" compact loading={busy} disabled={message.trim().length < 3}>
            {t("feedbackSend")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export interface BugTarget {
  /** The chat it's about (saved chats only). */
  conversationId?: string | null;
  /** The reply it's about. */
  messageId?: string | null;
  /** Chats that aren't saved (guest, incognito): the messages up to the reply, from the screen. */
  transcript?: Array<{ role: "user" | "assistant"; content: string }>;
  /** The error the reply showed. */
  errorText?: string;
}

export function BugReportDialog({ target, onClose }: { target: BugTarget | null; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState<BugReason>("wrong");
  const [details, setDetails] = useState("");
  const [includeChat, setIncludeChat] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!target) return;
    setReason(target.errorText ? "error" : "wrong");
    setDetails("");
    setIncludeChat(true);
    setError(null);
  }, [target]);
  const hasChat = Boolean(target?.conversationId || target?.transcript?.length);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await ensureSession();
      await api("/api/feedback/bugs", {
        method: "POST",
        body: {
          reason,
          details,
          includeChat: hasChat && includeChat,
          ...(target.conversationId ? { conversationId: target.conversationId } : {}),
          ...(target.messageId ? { messageId: target.messageId } : {}),
          ...(includeChat && !target.conversationId && target.transcript?.length ? { transcript: target.transcript.slice(-30) } : {}),
          ...(target.errorText ? { errorText: target.errorText.slice(0, 1000) } : {}),
          page: window.location.pathname,
          language: lang,
        },
      });
      toast.show(t("bugThanks"));
      onClose();
    } catch (err) {
      setError((err as Error).message || t("genericError"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(target)} onClose={onClose} title={t("bugTitle")} wide>
      <form onSubmit={submit} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label className="text-ink">{t("bugReason")}</Label>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("bugReason")}>
            {BUG_REASONS.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)} className={choice(reason === r)}>
                {t(REASON_LABEL[r])}
              </button>
            ))}
          </div>
        </div>
        <Field label={t("bugDetails")} hint={reason === "other" ? undefined : t("bugDetailsHint")}>
          <textarea
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            rows={4}
            maxLength={4000}
            required={reason === "other"}
            placeholder={t("bugPlaceholder")}
            className={TEXTAREA}
          />
        </Field>
        {hasChat && (
          <label className="flex cursor-pointer items-start gap-3 border border-line px-3 py-3">
            <input
              type="checkbox"
              checked={includeChat}
              onChange={(e) => setIncludeChat(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-[var(--red)]"
            />
            <span className="flex flex-col gap-1">
              <span className="text-sm text-ink">{t("bugIncludeChat")}</span>
              <span className="text-sm text-ink-2">{t(target?.messageId ? "bugIncludeChatReply" : "bugIncludeChatAll")}</span>
            </span>
          </label>
        )}
        <Failure error={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant="red" compact loading={busy} disabled={reason === "other" && details.trim().length < 3}>
            {t("bugSend")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
