import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { expect, it, vi } from "vitest";
import { TelegramHost } from "./telegram-host";
import { TelegramApi } from "./telegram-api";

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptStringAsync: async () => Buffer.from("sealed"),
    decryptStringAsync: async () => ({
      result: "123:abcdefghijklmnopqrstuvwxyz",
      shouldReEncrypt: false,
    }),
  },
}));
vi.mock("undici", () => ({
  EventSource: class extends EventTarget {
    close() {}
  },
}));

it("只接受授权私聊，持久化游标后重启不重复投递，停用中断轮询并清除凭据", async () => {
  using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-tg-"));
  const file = path.join(temp.path, "telegram.json");
  const ready = {
    apiBaseUrl: "http://127.0.0.1",
    appVersion: "1",
    berserkerUpdateRootDir: temp.path,
    telegram: { settings: file, workspace: temp.path, projects: temp.path },
  };
  const seen: number[] = [];
  const offsets: number[] = [];
  const token = "123:abcdefghijklmnopqrstuvwxyz";
  const request: typeof fetch = async (url, init) => {
    if (typeof init?.body !== "string" || typeof url !== "string") throw new Error("Expected JSON");
    const data = JSON.parse(init.body);
    if (url.endsWith("getMe"))
      return Response.json({ ok: true, result: { is_bot: true, username: "test" } });
    if (url.endsWith("getUpdates")) {
      offsets.push(data.offset);
      if (data.offset === 0) {
        const updates = [456, 123, 123].map((id, index) => ({
          update_id: index === 0 ? 1 : 2,
          message: {
            chat: { type: "private", id },
            from: { id, is_bot: false },
            message_id: 2,
            text: "/help",
            date: Math.ceil(Date.now() / 1000),
          },
        }));
        return Response.json({ ok: true, result: updates });
      }
      return new Promise((_, reject) =>
        init!.signal!.addEventListener("abort", () => reject(new Error("Cancelled"))),
      );
    }
    seen.push(data.chat_id);
    return Response.json({ ok: true, result: { message_id: 1 } });
  };
  const host = new TelegramHost(ready, request, vi.fn());
  await expect(host.settings({ action: "connect", token, userId: "-1" })).rejects.toThrow();
  expect(await host.settings({ action: "connect", token, userId: "123" })).toMatchObject({
    bot: "@test",
  });
  await vi.waitFor(() => expect(offsets).toEqual([0, 3]));
  expect(seen).toEqual([123]);
  expect(fs.readFileSync(file, "utf8")).not.toContain(token);
  await host.dispose();
  const restored = new TelegramHost(ready, request, vi.fn());
  await vi.waitFor(() => expect(offsets).toEqual([0, 3, 3]));
  expect(await restored.settings({ action: "disable" })).toMatchObject({ state: "off" });
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toBeNull();
  await restored.dispose();
});

it("长消息拆分保留跨边界的表情和换行，按钮只随末段发送", async () => {
  const sent: { text: string; reply_markup: { inline_keyboard: unknown[] } }[] = [];
  const api = new TelegramApi(
    async (_, init) => {
      if (typeof init?.body !== "string") throw new Error("Expected JSON");
      sent.push(JSON.parse(init.body));
      return Response.json({ ok: true, result: { message_id: sent.length } });
    },
    "test",
    123,
    new AbortController().signal,
  );
  const text = "文".repeat(4095) + "🙂\n剩余";
  await api.text(text, [[{ text: "OK", callback_data: "ok" }]]);
  expect(sent.map((item) => item.text)).toEqual(["文".repeat(4095), "🙂\n剩余"]);
  expect(sent.map((item) => item.reply_markup.inline_keyboard.length)).toEqual([0, 1]);
});
