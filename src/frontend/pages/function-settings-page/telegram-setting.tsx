import { useEffect, useState, type JSX } from "react";
import type { TelegramStatus } from "@gui/bridge-types";
import { useI18n } from "@frontend/app/locale/locale-context";
import { AppButton } from "@frontend/widgets/app-button";
import { AppPageDialog } from "@frontend/widgets/app-page-dialog";
import { Input } from "@frontend/widgets/input";
import { SettingCardRow } from "@frontend/widgets/setting-card-row/setting-card-row";

const STATUS_INTERVAL_MS = 5000;

export function TelegramSetting(): JSX.Element {
  const { t } = useI18n();
  const [open, set_open] = useState(false);
  const [status, set_status] = useState<TelegramStatus>({ state: "off", bot: "", userId: "" });
  const [user, set_user] = useState("");
  const [token, set_token] = useState("");
  const [busy, set_busy] = useState(false);
  const [feedback, set_feedback] = useState("");
  const error = t("function_settings_page.telegram.error");
  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const next = await window.desktopApp.telegram({ action: "status" });
        if (active) set_status(next);
      } catch {
        if (active) set_status({ state: "error", bot: "", userId: "" });
      }
    };
    if (!busy) void read();
    const timer =
      !busy && (open || status.state !== "off")
        ? window.setInterval(() => void read(), STATUS_INTERVAL_MS)
        : undefined;
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [busy, open, status.state]);
  const close = () => {
    set_open(false);
    set_token("");
    set_feedback("");
  };
  const update = async (action: "connect" | "test" | "disable") => {
    set_busy(true);
    set_feedback("");
    try {
      const next = await window.desktopApp.telegram(
        action === "disable" ? { action } : { action, token: token.trim(), userId: user.trim() },
      );
      if (action === "test")
        set_feedback(next.bot + " · " + t("function_settings_page.telegram.connected"));
      else {
        set_status(next);
        close();
      }
    } catch {
      set_feedback(error);
    } finally {
      set_busy(false);
    }
  };
  const disabled = !token.trim() || !/^[1-9]\d*$/u.test(user.trim());
  const title = t("function_settings_page.telegram.title");
  const summary = [status.bot, t(`function_settings_page.telegram.${status.state}`), status.userId]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <SettingCardRow
        title={title}
        description={summary}
        action_width="content"
        action={
          <AppButton
            variant="outline"
            onClick={() => {
              set_user(status.userId);
              set_open(true);
            }}
          >
            {t("app.action.edit")}
          </AppButton>
        }
      />
      <AppPageDialog
        open={open}
        onClose={close}
        size="sm"
        submitting={busy}
        primaryAction={{
          label: t("function_settings_page.telegram.connect"),
          shortcut: "save",
          disabled,
          onSelect: () => update("connect"),
        }}
        footerStart={
          <>
            <AppButton
              variant="outline"
              disabled={busy || disabled}
              onClick={() => void update("test")}
            >
              {t("function_settings_page.telegram.test")}
            </AppButton>
            {status.state !== "off" && (
              <AppButton variant="ghost" disabled={busy} onClick={() => void update("disable")}>
                {t("function_settings_page.telegram.disable")}
              </AppButton>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <strong>
            {title} · {summary}
          </strong>
          <p>{t("function_settings_page.telegram.hint")}</p>
          <label>
            {t("function_settings_page.telegram.token")}
            <Input
              type="password"
              autoComplete="new-password"
              disabled={busy}
              value={token}
              onChange={(e) => {
                set_token(e.target.value);
                set_feedback("");
              }}
            />
          </label>
          <label>
            {t("function_settings_page.telegram.user")}
            <Input
              inputMode="numeric"
              disabled={busy}
              value={user}
              onChange={(e) => {
                set_user(e.target.value);
                set_feedback("");
              }}
            />
          </label>
          <p role="status">{feedback}</p>
        </div>
      </AppPageDialog>
    </>
  );
}
