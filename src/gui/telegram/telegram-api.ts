import { setTimeout as delay } from "node:timers/promises";
import { is_json_record, type JsonRecord } from "../../domain/json";

const POLL_SECONDS = 25;
const REQUEST_TIMEOUT_MS = 45_000;
const TEXT_LIMIT = 4096;
const RICH_LIMIT = 32_768;

function split_chunks(value: string, limit: number): string[] {
  const chunks: string[] = [];
  let rest = value.trim() || "…";
  while (rest) {
    const end = /[\uD800-\uDBFF]/u.test(rest.charAt(limit - 1)) ? limit - 1 : limit;
    chunks.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return chunks;
}
export const DOWNLOAD_LIMIT = 20 * 1024 * 1024;
// 云端 Bot API 的 sendDocument 单次上限为 50 MB。
export const UPLOAD_LIMIT = 50 * 1024 * 1024;
export type Button = { text: string; callback_data: string };
export type TelegramInput = {
  id: number;
  text: string;
  reply?: number;
  message: number;
  file?: { id: string; name: string };
  callback?: string;
};

function read_media(message: JsonRecord): { id: string; name: string } | undefined {
  const candidates: readonly [string, string][] = [
    ["document", "file"],
    ["video", "video.mp4"],
    ["audio", "audio.mp3"],
    ["voice", "voice.ogg"],
    ["animation", "animation.mp4"],
    ["video_note", "video_note.mp4"],
  ];
  if (Array.isArray(message.photo)) {
    const photo = message.photo.at(-1);
    if (is_json_record(photo) && typeof photo.file_id === "string") {
      return {
        id: photo.file_id,
        name: typeof photo.file_name === "string" ? photo.file_name : "photo.jpg",
      };
    }
  }
  for (const [field, fallback] of candidates) {
    const media = message[field];
    if (is_json_record(media) && typeof media.file_id === "string") {
      return {
        id: media.file_id,
        name: typeof media.file_name === "string" && media.file_name ? media.file_name : fallback,
      };
    }
  }
  return undefined;
}

/** 只有指定用户的私聊消息和本 Bot 发出的私聊按钮可以触发操作。 */
export function read_input(update: JsonRecord, user: number): TelegramInput | null {
  const callback = update.callback_query;
  if (
    callback !== undefined &&
    (!is_json_record(callback) ||
      typeof callback.id !== "string" ||
      typeof callback.data !== "string")
  )
    return null;
  const message = callback ? callback.message : update.message;
  if (
    !is_json_record(message) ||
    !is_json_record(message.chat) ||
    message.chat.type !== "private" ||
    message.chat.id !== user ||
    typeof message.message_id !== "number" ||
    typeof update.update_id !== "number"
  )
    return null;
  const sender = callback ? callback.from : message.from;
  if (!is_json_record(sender) || sender.id !== user || sender.is_bot !== false) return null;
  const base = { id: update.update_id, message: message.message_id };
  if (callback && typeof callback.id === "string" && typeof callback.data === "string")
    return { ...base, callback: callback.id, text: callback.data };
  const text = message.text ?? message.caption ?? "";
  if (typeof text !== "string") return null;
  const input: TelegramInput = { ...base, text };
  const media = read_media(message);
  if (media) input.file = media;
  if (
    is_json_record(message.reply_to_message) &&
    typeof message.reply_to_message.message_id === "number"
  )
    input.reply = message.reply_to_message.message_id;
  return text || input.file ? input : null;
}

/** 仅主动构造的公开提示可以发回私聊。网络异常可能含带令牌的 URL。 */
export const TELEGRAM_NOTICES = {
  invalidName: "请使用有效的工程名称，不能包含路径。",
  busy: "当前任务仍在运行，请等待完成或先 /stop。",
  missing: "找不到该工程，请用 /resume 重新选择。",
  expired: "按钮已失效，请重新打开菜单。",
  changed: "对话已改变。",
  selectProject: "请先 /new 新建对话，或 /resume 恢复对话。",
  replyFirst: "请回复 /history 中打开的指定消息。",
  answerFirst: "请先回答当前问题。",
  changedModel: "模型或对话已改变，请重新选择。",
  selectModel: "请先选择主控模型。",
  languageBusy: "任务运行期间无法修改语言。",
  queueBusy: "当前无法插队。",
  queueChanged: "队列已有变化，请重新打开 /queue。",
  noQuestion: "没有待回答的问题。",
  lost: "消息已失效。",
  image: "无法读取图片。",
  invalidRound: "请指定有效轮次和内容。",
  invalidPath: "请使用 /get work/文件名",
  link: "无法发送链接文件。",
  tooLarge: "无法发送，仅支持小于 50 MB 的非空普通文件。",
  fileSize: "无法下载附件，请检查文件大小（最大 20 MB）。",
  download: "附件下载失败。",
  incomplete: "附件不完整。",
};

export class TelegramNotice extends Error {}

export class TelegramApi {
  constructor(
    private readonly fetch: typeof globalThis.fetch,
    private readonly token: string,
    readonly user: number,
    readonly signal: AbortSignal,
  ) {}

  private async call(method: string, body: object): Promise<unknown> {
    for (;;) {
      const response = await this.fetch(
        "https://api.telegram.org/bot" + this.token + "/" + method,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.any([this.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
          ...(body instanceof FormData
            ? { body }
            : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
        },
      );
      const data: unknown = await response.json();
      if (is_json_record(data)) {
        if (data.ok === true) return data.result;
        if (
          data.error_code === 429 &&
          is_json_record(data.parameters) &&
          typeof data.parameters.retry_after === "number"
        ) {
          await delay(data.parameters.retry_after * 1000, undefined, { signal: this.signal });
          continue;
        }
        if (method === "editMessageText" && typeof data.description === "string") {
          if (data.description.includes("message is not modified")) return true;
          // 用户删除了流式消息，后续结果改发新消息。
          if (
            data.description.includes("message to edit not found") ||
            data.description.includes("message can't be edited")
          )
            return this.call("rich_message" in body ? "sendRichMessage" : "sendMessage", {
              ...body,
              message_id: undefined,
            });
        }
      }
      throw new Error("Telegram " + method + " failed");
    }
  }

  async identify(): Promise<string> {
    const bot = await this.call("getMe", {});
    if (!is_json_record(bot) || bot.is_bot !== true || typeof bot.username !== "string")
      throw new Error("Invalid bot");
    return "@" + bot.username;
  }

  async updates(offset: number): Promise<JsonRecord[]> {
    const result = await this.call("getUpdates", {
      offset,
      timeout: POLL_SECONDS,
      allowed_updates: ["message", "callback_query"],
    });
    if (!Array.isArray(result) || !result.every(is_json_record)) throw new Error("Invalid updates");
    return result;
  }

  async acknowledge(id: string): Promise<void> {
    await this.call("answerCallbackQuery", { callback_query_id: id });
  }

  private async send_chunk(
    mode: "text" | "rich" | "progress",
    chunk: string,
    rows: Button[][],
    edit?: number,
  ): Promise<number> {
    const method =
      edit !== undefined ? "editMessageText" : mode === "rich" ? "sendRichMessage" : "sendMessage";
    const payload = mode === "rich" ? { rich_message: { markdown: chunk } } : { text: chunk };
    const result = await this.call(method, {
      chat_id: this.user,
      message_id: edit,
      ...(mode === "progress" ? { disable_notification: true } : {}),
      ...payload,
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: rows },
    });
    if (is_json_record(result) && typeof result.message_id === "number") return result.message_id;
    if (edit !== undefined) return edit;
    throw new Error("Missing message ID");
  }

  async text(
    value: string,
    rows: Button[][] = [],
    edit?: number,
    mode: "text" | "progress" = "text",
  ): Promise<number> {
    let id = edit;
    const chunks = split_chunks(value, TEXT_LIMIT);
    for (let index = 0; index < chunks.length; index++) {
      const chunk = chunks[index]!;
      const isLast = index === chunks.length - 1;
      id = await this.send_chunk(mode, chunk, isLast ? rows : [], id);
      if (!isLast) id = undefined;
    }
    return id!;
  }

  async progress(value: string, edit?: number): Promise<number> {
    return this.text(value, [], edit, "progress");
  }

  async typing(): Promise<void> {
    await this.call("sendChatAction", { chat_id: this.user, action: "typing" });
  }

  /** 以 Telegram InputRichMessage (markdown) 渲染回复，服务端拒绝时回退纯文本。 */
  async rich(value: string, rows: Button[][] = [], edit?: number): Promise<number> {
    let id = edit;
    const chunks = split_chunks(value, RICH_LIMIT);
    for (let index = 0; index < chunks.length; index++) {
      const chunk = chunks[index]!;
      const isLast = index === chunks.length - 1;
      const markup = isLast ? rows : [];
      try {
        id = await this.send_chunk("rich", chunk, markup, id);
      } catch (error) {
        if (this.signal.aborted) throw error;
        // 流式半截语法或富文本限制被服务端拒绝时，仅当前分段回退纯文本。
        id = await this.text(chunk, markup, id);
      }
      if (!isLast) id = undefined;
    }
    return id!;
  }

  async download(id: string): Promise<ArrayBuffer> {
    const file = await this.call("getFile", { file_id: id });
    if (
      !is_json_record(file) ||
      typeof file.file_path !== "string" ||
      !/^(?!\/)(?!.*\.\.)[\w./-]+$/u.test(file.file_path) ||
      (typeof file.file_size === "number" && file.file_size > DOWNLOAD_LIMIT)
    )
      throw new TelegramNotice(TELEGRAM_NOTICES.fileSize);
    const response = await this.fetch(
      "https://api.telegram.org/file/bot" + this.token + "/" + file.file_path,
      {
        redirect: "error",
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      },
    );
    if (!response.ok) throw new TelegramNotice(TELEGRAM_NOTICES.download);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > DOWNLOAD_LIMIT) throw new TelegramNotice(TELEGRAM_NOTICES.fileSize);
    if (typeof file.file_size === "number" && bytes.byteLength !== file.file_size)
      throw new TelegramNotice(TELEGRAM_NOTICES.incomplete);
    return bytes;
  }

  async document(name: string, data: Blob): Promise<void> {
    const body = new FormData();
    body.set("chat_id", String(this.user));
    body.set("document", data, name);
    await this.call("sendDocument", body);
  }
}
