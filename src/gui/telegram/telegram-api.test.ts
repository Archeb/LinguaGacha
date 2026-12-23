import { expect, it } from "vitest";
import { read_input, TelegramApi } from "./telegram-api";

it("rich 使用 InputRichMessage 发送与编辑，原消息被删时改发 sendRichMessage", async () => {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const api = new TelegramApi(
    async (url, init) => {
      if (typeof url !== "string" || typeof init?.body !== "string")
        throw new Error("Expected JSON");
      const method = url.split("/").at(-1) ?? "";
      const body = JSON.parse(init.body) as Record<string, unknown>;
      calls.push({ method, body });
      if (method === "editMessageText" && body.message_id === 99) {
        return Response.json({
          ok: false,
          error_code: 400,
          description: "Bad Request: message to edit not found",
        });
      }
      return Response.json({ ok: true, result: { message_id: calls.length } });
    },
    "test",
    123,
    new AbortController().signal,
  );

  const id = await api.rich("# 标题\n\n**加粗**");
  expect(id).toBe(1);
  expect(calls[0]).toMatchObject({
    method: "sendRichMessage",
    body: {
      chat_id: 123,
      rich_message: { markdown: "# 标题\n\n**加粗**" },
      link_preview_options: { is_disabled: true },
    },
  });

  const resent = await api.rich("更新内容", [], 99);
  expect(resent).toBe(3);
  expect(calls.slice(1).map((item) => item.method)).toEqual(["editMessageText", "sendRichMessage"]);
  expect(calls[2]!.body).toMatchObject({
    rich_message: { markdown: "更新内容" },
  });
  expect(calls[2]!.body.message_id).toBeUndefined();
});

it("sendRichMessage 被服务端拒绝时自动回退纯文本并按上限拆分", async () => {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const api = new TelegramApi(
    async (url, init) => {
      if (typeof url !== "string" || typeof init?.body !== "string")
        throw new Error("Expected JSON");
      const method = url.split("/").at(-1) ?? "";
      const body = JSON.parse(init.body) as Record<string, unknown>;
      calls.push({ method, body });
      if (method === "sendRichMessage") {
        return Response.json({ ok: false, error_code: 400, description: "Bad Request: invalid" });
      }
      return Response.json({ ok: true, result: { message_id: calls.length } });
    },
    "test",
    123,
    new AbortController().signal,
  );

  const text = "字".repeat(4096) + "尾部";
  await api.rich(text);
  expect(calls.map((item) => item.method)).toEqual([
    "sendRichMessage",
    "sendMessage",
    "sendMessage",
  ]);
  expect(calls[1]!.body.text).toBe("字".repeat(4096));
  expect(calls[2]!.body.text).toBe("尾部");
});

it("read_input 支持常见文件与媒体类型，download 支持多点文件名与省略 file_size", async () => {
  const base = {
    message_id: 10,
    from: { id: 123, is_bot: false },
    chat: { type: "private", id: 123 },
  };
  expect(
    read_input(
      { update_id: 1, message: { ...base, document: { file_id: "d1", file_name: "a.tar.gz" } } },
      123,
    )?.file,
  ).toEqual({ id: "d1", name: "a.tar.gz" });
  expect(
    read_input({ update_id: 2, message: { ...base, video: { file_id: "v1" } } }, 123)?.file,
  ).toEqual({ id: "v1", name: "video.mp4" });
  expect(
    read_input({ update_id: 3, message: { ...base, voice: { file_id: "o1" } } }, 123)?.file,
  ).toEqual({ id: "o1", name: "voice.ogg" });

  const api = new TelegramApi(
    async (url) => {
      if (typeof url !== "string") throw new Error("Expected URL");
      if (url.endsWith("/getFile")) {
        return Response.json({ ok: true, result: { file_path: "documents/archive.tar.gz" } });
      }
      if (url.endsWith("/documents/archive.tar.gz")) {
        return new Response("payload");
      }
      throw new Error("Unexpected URL: " + url);
    },
    "test",
    123,
    new AbortController().signal,
  );
  const bytes = await api.download("d1");
  expect(new TextDecoder().decode(bytes)).toBe("payload");
});
