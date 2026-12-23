import { safeStorage } from "electron";
import { setTimeout as delay } from "node:timers/promises";
import { default_native_fs as fs } from "../../native/native-fs";
import { is_json_record } from "../../domain/json";
import type { BackendRuntimeReady } from "../../shared/backend-runtime";
import type { TelegramStatus } from "../bridge/bridge-types";
import { read_input, TelegramApi, TelegramNotice } from "./telegram-api";
import { TelegramAgent } from "./telegram-agent";

const RETRY_MS = 5000;
const OFF: TelegramStatus = { state: "off", userId: "", bot: "" };
type Settings = {
  token: string;
  userId: string;
  bot: string;
  offset: number;
  project: string;
  since: number;
};

function valid_credentials(token: unknown, user: unknown): boolean {
  return (
    typeof token === "string" &&
    /^\d+:[\w-]{20,}$/u.test(token) &&
    typeof user === "string" &&
    /^[1-9]\d*$/u.test(user) &&
    Number.isSafeInteger(Number(user))
  );
}

/** 凭据仅在主进程解密。设置页只能读取连接状态和授权用户。 */
export class TelegramHost {
  private status: TelegramStatus = OFF;
  private controller = new AbortController();
  private polling: Promise<void> | undefined;
  private changing = false;
  private closed = false;
  private readonly initialized: Promise<void>;
  constructor(
    private readonly ready: BackendRuntimeReady,
    private readonly fetch: typeof globalThis.fetch,
    private readonly refresh: (receipt: unknown, previousId?: string) => void,
  ) {
    this.initialized = this.restore();
  }

  private async restore(): Promise<void> {
    const file = this.ready.telegram.settings;
    try {
      if (!fs.exists(file)) return;
      const data: unknown = JSON.parse(fs.read_text_file(file));
      if (data === null) return;
      if (
        !is_json_record(data) ||
        typeof data.token !== "string" ||
        typeof data.userId !== "string" ||
        typeof data.bot !== "string" ||
        typeof data.project !== "string" ||
        typeof data.offset !== "number" ||
        !Number.isSafeInteger(data.offset) ||
        typeof data.since !== "number"
      )
        throw new Error("Invalid settings");
      const { result: token } = await safeStorage.decryptStringAsync(
        Buffer.from(data.token, "base64"),
      );
      if (this.closed) return;
      if (!valid_credentials(token, data.userId)) throw new Error("Invalid credentials");
      this.start(
        {
          token: data.token,
          userId: data.userId,
          bot: data.bot,
          offset: data.offset,
          project: data.project,
          since: data.since,
        },
        token,
      );
    } catch {
      // 密钥环不可用或配置损坏时保留原文件，允许在设置页重新连接。
      this.status = { ...OFF, state: "error" };
    }
  }

  async settings(request: unknown): Promise<TelegramStatus> {
    await this.initialized;
    if (!is_json_record(request) || this.closed) throw new Error("Invalid request");
    if (request.action === "status") return this.status;
    if (this.changing) throw new Error("Busy");
    this.changing = true;
    try {
      if (request.action === "disable") {
        await this.stop();
        fs.write_file_atomic(this.ready.telegram.settings, "null");
        return this.status;
      }
      const { token, userId, action } = request;
      if (
        (action !== "connect" && action !== "test") ||
        typeof token !== "string" ||
        typeof userId !== "string" ||
        !valid_credentials(token, userId)
      )
        throw new Error("Invalid settings");
      const bot = await new TelegramApi(
        this.fetch,
        token,
        Number(userId),
        this.controller.signal,
      ).identify();
      if (action === "test") return { bot, userId, state: "connected" };
      if (
        !(await safeStorage.isAsyncEncryptionAvailable()) ||
        (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")
      )
        throw new Error("Safe storage unavailable");
      const encrypted = (await safeStorage.encryptStringAsync(token)).toString("base64");
      await this.stop();
      if (this.closed) throw new Error("Closed");
      const data = {
        token: encrypted,
        userId,
        bot,
        offset: 0,
        project: "",
        since: Math.floor(Date.now() / 1000),
      };
      this.save(data);
      this.start(data, token);
      return this.status;
    } catch {
      throw new Error("Telegram settings failed");
    } finally {
      this.changing = false;
    }
  }

  private save(data: Settings): void {
    fs.write_file_atomic(this.ready.telegram.settings, JSON.stringify(data));
  }

  private start(data: Settings, token: string): void {
    this.status = { bot: data.bot, userId: data.userId, state: "connecting" };
    const api = new TelegramApi(this.fetch, token, Number(data.userId), this.controller.signal);
    this.polling = this.poll(api, data).catch(() => {
      if (!api.signal.aborted) this.status = { ...this.status, state: "error" };
    });
  }

  private async poll(api: TelegramApi, data: Settings): Promise<void> {
    const agent = new TelegramAgent(this.ready, api, (receipt, previousId) => {
      const name = receipt.project.name.slice(0, -3);
      this.refresh(receipt, previousId);
      this.save({ ...data, project: name });
      data.project = name;
    });
    try {
      // 默认直连全应用唯一主会话，不再自动恢复旧版遗留的独立工程。
      await agent.connect_main().catch(() => {});
      while (!api.signal.aborted) {
        try {
          const updates = await api.updates(data.offset);
          this.status = { ...this.status, state: "connected" };
          for (const update of updates) {
            api.signal.throwIfAborted();
            const id = update.update_id;
            if (typeof id !== "number" || !Number.isSafeInteger(id) || id < data.offset) continue;
            const input = read_input(update, api.user);
            // 先持久化游标，防止崩溃后重复新建、改名或停止。中断时可从 /status 核对结果。
            this.save({ ...data, offset: id + 1 });
            data.offset = id + 1;
            if (!input) continue;
            if (
              is_json_record(update.message) &&
              (typeof update.message.date !== "number" || update.message.date < data.since)
            )
              continue;
            try {
              if (input.callback) await api.acknowledge(input.callback);
              await agent.receive(input);
            } catch (error) {
              if (api.signal.aborted) return;
              await api.text(
                error instanceof TelegramNotice
                  ? error.message
                  : "操作未完成，请用 /status 核对当前对话，或用 /resume 重新选择。",
              );
            }
          }
        } catch {
          if (api.signal.aborted) return;
          this.status = { ...this.status, state: "error" };
          await delay(RETRY_MS, undefined, { signal: api.signal });
        }
      }
    } finally {
      await agent.close();
    }
  }

  private async stop(): Promise<void> {
    this.controller.abort();
    await this.polling;
    if (!this.closed) this.controller = new AbortController();
    this.status = OFF;
  }

  async dispose(): Promise<void> {
    this.closed = true;
    await this.stop();
  }
}
