/**
 * The two device-limit messages, each shown once:
 *  - on a new device that pushed the account over the limit: which device was signed out to make room;
 *  - on a device that was signed out from elsewhere (the limit, or Settings on another device): why.
 * The second works by this browser's own random id (lib/devices.ts), so it needs no sign-in.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { DEVICE_LIMIT, type SessionNotice, type SignedOutDevice } from "@repo/shared";
import { api } from "../lib/api.ts";
import { deviceLabel, markAccountSignedIn, placeLabel, takeAccountSignedOut } from "../lib/devices.ts";
import { fmtAgo } from "../lib/format.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useGuestState, useMe } from "../lib/queries.ts";
import { Button, Dialog } from "./ui.tsx";

export function DeviceNotices() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const { loading, isGuest } = useGuestState();
  const me = useMe();
  const [pushedOut, setPushedOut] = useState<SignedOutDevice[] | null>(null);
  const [ended, setEnded] = useState<SessionNotice | null>(null);

  const fresh = me.data?.signedOutDevices;
  useEffect(() => {
    if (fresh?.length) setPushedOut(fresh);
  }, [fresh]);

  // While an account is signed in here, remember it; once it isn't, ask (once) whether it was signed out from elsewhere.
  useEffect(() => {
    if (loading) return;
    if (!isGuest) return markAccountSignedIn();
    if (takeAccountSignedOut()) {
      api<{ notice: SessionNotice | null }>("/api/devices/notice")
        .then((r) => r.notice && setEnded(r.notice))
        .catch(() => {});
    }
  }, [loading, isGuest]);

  const go = (path: string) => {
    setPushedOut(null);
    setEnded(null);
    navigate(path);
  };

  if (pushedOut) {
    return (
      <Dialog open onClose={() => setPushedOut(null)} title={t("newDeviceTitle")}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-ink-2">{t("newDeviceBody", { n: DEVICE_LIMIT.toLocaleString(lang === "bn" ? "bn-BD" : "en") })}</p>
          <ul className="border-t border-line">
            {pushedOut.map((d, i) => (
              <li key={i} className="flex flex-col gap-0.5 border-b border-line py-2.5">
                <span className="text-ink">{deviceLabel(d, t)}</span>
                <span className="text-sm text-ink-2">
                  {placeLabel(d, lang, t)} · {t("deviceLastUsed", { time: fmtAgo(d.lastActiveAt, lang) })}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => go("/settings/account")}>
              {t("manageDevices")}
            </Button>
            <Button onClick={() => setPushedOut(null)}>{t("ok")}</Button>
          </div>
        </div>
      </Dialog>
    );
  }

  if (ended) {
    const by = ended.by ? `${deviceLabel(ended.by, t)} · ${placeLabel(ended.by, lang, t)}` : t("anotherDevice");
    return (
      <Dialog open onClose={() => setEnded(null)} title={t("signedOutTitle")}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-ink-2">
            {ended.reason === "device_limit"
              ? t("signedOutLimit", { device: by, n: DEVICE_LIMIT.toLocaleString(lang === "bn" ? "bn-BD" : "en") })
              : t("signedOutRemote")}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => setEnded(null)}>
              {t("ok")}
            </Button>
            <Button onClick={() => go("/signin")}>{t("signInAgain")}</Button>
          </div>
        </div>
      </Dialog>
    );
  }
  return null;
}
