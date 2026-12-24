import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { AGENT_CHAT_EVENT_TOPIC, type AgentChatSnapshot } from "../../shared/agent";
import { TelegramAgent } from "./telegram-agent";
import { TelegramApi, UPLOAD_LIMIT, type Button } from "./telegram-api";

const sources: EventTarget[] = [];

vi.mock("undici", () => ({
  EventSource: class extends EventTarget {
    constructor() {
      super();
      sources.push(this);
    }
    close() {}
  },
}));

afterEach(() => {
  sources.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function create_snapshot(
  revision: number,
  state: AgentChatSnapshot["state"],
  entries: AgentChatSnapshot["entries"],
): AgentChatSnapshot {
  return {
    chatId: "chat-1",
    revision,
    state,
    model: null,
    context: { tokens: null, compactable: false },
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    tokenSpeed: null,
    doing: null,
    pendingQuestion: null,
    inputQueue: { paused: false, canSendNow: true, items: [] },
    runOutput: {},
    completedRound: null,
    skills: [],
    subagents: [],
    entries,
  };
}

it("轮次仅在出错时反馈状态，正常完成和停止不发送完成回应", async () => {
  vi.useFakeTimers();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-tg-agent-"));
  const ready = {
    apiBaseUrl: "http://127.0.0.1",
    appVersion: "1",
    berserkerUpdateRootDir: temp,
    telegram: {
      settings: path.join(temp, "telegram.json"),
      workspace: temp,
      projects: temp,
    },
  };
  let current = create_snapshot(1, "running", []);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.endsWith("/api/session/project/main")) {
        return Response.json({
          ok: true,
          data: {
            project: {
              projectId: "p-1",
              path: path.join(temp, "main.lg"),
              name: "main.lg",
              main: true,
              settings: { source_language: "JA", target_language: "ZH" },
            },
            agent_snapshot: current,
          },
        });
      }
      if (target.endsWith("/api/agent/reset")) {
        return Response.json({ ok: true, data: { revision: current.revision } });
      }
      if (target.includes("/api/agent/snapshot?")) {
        return Response.json({ ok: true, data: current });
      }
      throw new Error("Unexpected fetch: " + target);
    }),
  );

  let typing = 0;
  const sent: {
    method: string;
    text?: string;
    markdown?: string;
    messageId?: number;
    silent?: boolean;
  }[] = [];
  const api = new TelegramApi(
    async (url, init) => {
      if (typeof url !== "string" || typeof init?.body !== "string")
        throw new Error("Expected JSON");
      const method = url.split("/").at(-1) ?? "";
      if (method === "sendChatAction") {
        expect(JSON.parse(init.body)).toEqual({ chat_id: 123, action: "typing" });
        typing++;
        return Response.json({ ok: true, result: true });
      }
      const body = JSON.parse(init.body) as {
        text?: string;
        rich_message?: { markdown?: string };
        message_id?: number;
        disable_notification?: boolean;
      };
      sent.push({
        method,
        ...(body.disable_notification ? { silent: true } : {}),
        ...(body.text !== undefined ? { text: body.text } : {}),
        ...(body.rich_message?.markdown !== undefined
          ? { markdown: body.rich_message.markdown }
          : {}),
        ...(body.message_id !== undefined ? { messageId: body.message_id } : {}),
      });
      return Response.json({ ok: true, result: { message_id: body.message_id ?? sent.length } });
    },
    "test",
    123,
    new AbortController().signal,
  );

  const agent = new TelegramAgent(ready, api, vi.fn());
  try {
    await agent.connect_main();
    sent.length = 0;

    // 流式输出：首次以 sendRichMessage 发送，终态以 editMessageText 更新 rich_message，不发“执行完成”。
    current = create_snapshot(2, "running", [
      {
        kind: "user_message",
        id: "u-1",
        delivery: "round",
        text: "你好",
        status: "running",
        createdAt: 1,
        endedAt: null,
        averageTokensPerSecond: null,
      },
      {
        kind: "assistant_message",
        id: "a-1",
        parts: [{ kind: "text", text: "**进行中**" }],
        status: "running",
        createdAt: 2,
      },
    ]);
    await vi.advanceTimersByTimeAsync(1200);
    expect(sent).toEqual([{ method: "sendRichMessage", markdown: "**进行中**" }]);

    current = create_snapshot(3, "idle", [
      {
        kind: "user_message",
        id: "u-1",
        delivery: "round",
        text: "你好",
        status: "success",
        createdAt: 1,
        endedAt: 3,
        averageTokensPerSecond: null,
      },
      {
        kind: "assistant_message",
        id: "a-1",
        parts: [{ kind: "text", text: "# 好的\n- 已处理" }],
        status: "success",
        createdAt: 2,
      },
    ]);
    sources[0]!.dispatchEvent(
      new MessageEvent(AGENT_CHAT_EVENT_TOPIC, { data: JSON.stringify({ projectId: "p-1" }) }),
    );
    await vi.advanceTimersByTimeAsync(1200);
    expect(sent).toEqual([
      { method: "sendRichMessage", markdown: "**进行中**" },
      { method: "editMessageText", markdown: "# 好的\n- 已处理", messageId: 1 },
    ]);
    sent.length = 0;

    // 已停止：不发送状态回应。
    current = create_snapshot(4, "idle", [
      ...current.entries,
      {
        kind: "user_message",
        id: "u-2",
        delivery: "round",
        text: "停下",
        status: "stopped",
        createdAt: 3,
        endedAt: 4,
        averageTokensPerSecond: null,
      },
    ]);
    sources[0]!.dispatchEvent(
      new MessageEvent(AGENT_CHAT_EVENT_TOPIC, { data: JSON.stringify({ projectId: "p-1" }) }),
    );
    await vi.advanceTimersByTimeAsync(1200);
    expect(sent).toEqual([]);

    // 执行失败：发送错误反馈。
    current = create_snapshot(5, "idle", [
      ...current.entries,
      {
        kind: "user_message",
        id: "u-3",
        delivery: "round",
        text: "出错",
        status: "error",
        createdAt: 5,
        endedAt: 6,
        averageTokensPerSecond: null,
      },
    ]);
    sources[0]!.dispatchEvent(
      new MessageEvent(AGENT_CHAT_EVENT_TOPIC, { data: JSON.stringify({ projectId: "p-1" }) }),
    );
    await vi.advanceTimersByTimeAsync(1200);
    expect(sent).toEqual([{ method: "sendMessage", text: "main.lg · 执行失败 · /details" }]);
    sent.length = 0;
    current = create_snapshot(10, "running", [
      {
        kind: "tool_call",
        id: "tool",
        toolName: "workspace_run",
        input: "{}",
        output: null,
        imageCount: 0,
        status: "running",
        createdAt: 4,
        endedAt: null,
      },
      { kind: "context_compaction", id: "compact", status: "success", createdAt: 5 },
    ]);
    const refresh = async () => {
      sources[0]!.dispatchEvent(
        new MessageEvent(AGENT_CHAT_EVENT_TOPIC, { data: JSON.stringify({ projectId: "p-1" }) }),
      );
      await vi.advanceTimersByTimeAsync(1200);
    };
    const before = typing;
    await refresh();
    await vi.advanceTimersByTimeAsync(4000);
    expect(typing).toBe(before + 2);
    expect(sent).toMatchObject([{ method: "sendMessage", silent: true }]);
    expect(sent[0]?.text).toContain("workspace_run");
    current.entries.push({
      kind: "tool_call",
      id: "skill",
      toolName: "read_skill",
      input: "{}",
      output: null,
      imageCount: 0,
      status: "running",
      createdAt: 6,
      endedAt: null,
    });
    await refresh();
    expect(sent[1]).toMatchObject({ method: "editMessageText", messageId: 1 });
    expect(sent[1]?.text).toContain("read_skill");
    current.pendingQuestion = {
      id: "question",
      question: { prompt: "继续吗？", options: [{ id: "yes", label: "继续" }] },
    };
    sources[0]!.dispatchEvent(
      new MessageEvent(AGENT_CHAT_EVENT_TOPIC, { data: JSON.stringify({ projectId: "p-1" }) }),
    );
    await vi.advanceTimersByTimeAsync(1200);
    await vi.advanceTimersByTimeAsync(5000);
    expect(typing).toBe(before + 2);
    expect(sent).toHaveLength(3);
    expect(sent[2]?.text).toContain("继续吗？");
    expect(sent[2]?.silent).toBeUndefined();
  } finally {
    await agent.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

it("回复自动发送工作文件，去重并忽略工作区外文件，不显示下载按钮", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-tg-links-"));
  const workDir = path.join(temp, "main", "work");
  fs.mkdirSync(workDir, { recursive: true });
  const reportFile = path.join(workDir, "report.md");
  fs.writeFileSync(reportFile, "hello report"); // 12 B
  const externalFile = path.join(temp, "out.txt");
  fs.writeFileSync(externalFile, "x".repeat(1536)); // 1.5 KB
  const ready = {
    apiBaseUrl: "http://127.0.0.1",
    appVersion: "1",
    berserkerUpdateRootDir: temp,
    telegram: {
      settings: path.join(temp, "telegram.json"),
      workspace: temp,
      projects: temp,
    },
  };
  let current = create_snapshot(1, "running", []);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.endsWith("/api/session/project/main")) {
        return Response.json({
          ok: true,
          data: {
            project: {
              projectId: "p-1",
              path: path.join(temp, "main.lg"),
              name: "main.lg",
              main: true,
              settings: { source_language: "JA", target_language: "ZH" },
            },
            agent_snapshot: current,
          },
        });
      }
      if (target.endsWith("/api/agent/reset")) {
        return Response.json({ ok: true, data: { revision: current.revision } });
      }
      if (target.includes("/api/agent/snapshot?")) {
        return Response.json({ ok: true, data: current });
      }
      throw new Error("Unexpected fetch: " + target);
    }),
  );

  const keyboards: Button[][][] = [];
  const uploads: { name: string; content: string }[] = [];
  const api = new TelegramApi(
    async (url, init) => {
      if (typeof url !== "string") throw new Error("Expected URL");
      if (init?.body instanceof FormData) {
        const doc = init.body.get("document");
        if (doc instanceof File) {
          uploads.push({ name: doc.name, content: await doc.text() });
        }
        return Response.json({ ok: true, result: {} });
      }
      if (typeof init?.body !== "string") throw new Error("Expected JSON");
      const body = JSON.parse(init.body) as {
        reply_markup?: { inline_keyboard?: Button[][] };
        message_id?: number;
      };
      if (url.endsWith("/sendRichMessage") || url.endsWith("/editMessageText")) {
        keyboards.push(body.reply_markup?.inline_keyboard ?? []);
      }
      return Response.json({ ok: true, result: { message_id: body.message_id ?? 1 } });
    },
    "test",
    123,
    new AbortController().signal,
  );

  const agent = new TelegramAgent(ready, api, vi.fn());
  try {
    await agent.connect_main();
    keyboards.length = 0;

    const markdown = [
      "请下载 [报告](work/report.md) 和 [重复链接](./work/report.md#top)",
      `外部文件：[译文](${pathToFileURL(externalFile).href})`,
      "忽略外链 [官网](https://example.com) 与不存在的 [缺失](work/missing.txt)",
      "```\n[代码块假链接](work/report.md)\n```",
    ].join("\n");

    current = create_snapshot(2, "idle", [
      {
        kind: "user_message",
        id: "u-1",
        delivery: "round",
        text: "导出",
        status: "success",
        createdAt: 1,
        endedAt: 2,
        averageTokensPerSecond: null,
      },
      {
        kind: "assistant_message",
        id: "a-1",
        parts: [{ kind: "text", text: markdown }],
        status: "success",
        createdAt: 2,
      },
    ]);
    await vi.advanceTimersByTimeAsync(1200);
    await vi.waitFor(() => expect(uploads).toHaveLength(1));

    expect(keyboards.at(-1)).toEqual([]);
    expect(uploads).toEqual([{ name: "report.md", content: "hello report" }]);
    const document = vi.spyOn(api, "document").mockResolvedValue(undefined);
    expect(UPLOAD_LIMIT).toBe(50 * 1024 * 1024);
    for (const size of [UPLOAD_LIMIT, UPLOAD_LIMIT + 1]) {
      fs.truncateSync(reportFile, size);
      await expect(
        agent.receive({ id: 3, message: 3, text: "/get work/report.md" }),
      ).rejects.toThrow("50 MB");
    }
    expect(document).not.toHaveBeenCalled();
  } finally {
    await agent.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
