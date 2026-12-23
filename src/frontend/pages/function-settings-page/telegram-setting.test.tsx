import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, vi, expect } from "vitest";
import { LocaleContext } from "@frontend/app/locale/locale-context";
import { create_text_resolver } from "@shared/i18n";
import { create_desktop_bridge_api_mock } from "../../../test/desktop-bridge-mock";
import { TelegramSetting } from "./telegram-setting";

it("Telegram 设置失败保留草稿，连接成功后重开不回显令牌", async () => {
  const t = create_text_resolver("zh-CN");
  const api = create_desktop_bridge_api_mock();
  const telegram = vi.spyOn(api, "telegram");
  vi.stubGlobal("desktopApp", api);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const button = (label: string) =>
    Array.from(document.querySelectorAll("button")).find((item) =>
      item.textContent?.startsWith(label),
    )!;
  const click = async (label: string) => act(async () => button(label).click());
  const password = () => document.querySelector<HTMLInputElement>("input[type=password]")!;
  const fill = (field: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(async () =>
      root.render(
        <LocaleContext value={{ locale: "zh-CN", t }}>
          <TelegramSetting />
        </LocaleContext>,
      ),
    );
    const edit = t("app.action.edit");
    const connect = t("function_settings_page.telegram.connect");
    await click(edit);
    expect(button(connect).disabled).toBe(true);
    await act(async () => {
      fill(password(), "secret");
      fill(document.querySelector<HTMLInputElement>("input[inputmode=numeric]")!, "123");
    });
    telegram.mockRejectedValueOnce(new Error("Offline"));
    await click(connect);
    expect(password().value).toBe("secret");
    expect(document.body.textContent).toContain(t("function_settings_page.telegram.error"));
    telegram.mockResolvedValue({ state: "connected", userId: "123", bot: "@local" });
    await click(connect);
    expect(telegram).toHaveBeenCalledWith({ action: "connect", userId: "123", token: "secret" });
    expect(container.textContent).toContain("@local");
    await click(edit);
    expect(password().value).toBe("");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
