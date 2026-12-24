import path from "node:path";
import { fileURLToPath } from "node:url";
import { EventSource } from "undici";
import { default_native_fs as fs } from "../../native/native-fs";
import {
  ALL_LANGUAGE_CODE,
  SOURCE_LANGUAGE_CODES,
  TARGET_LANGUAGE_CODES,
} from "../../domain/language";
import {
  adjust_model_thinking_level,
  MODEL_SELECTION_TARGETS,
  type ModelSelectionTarget,
} from "../../domain/model";
import type { ProjectLanguageSettings } from "../../domain/project-settings";
import type { BackendRuntimeReady } from "../../shared/backend-runtime";
import type { ApiEnvelope } from "../../shared/error/api-error";
import {
  AGENT_CHAT_EVENT_TOPIC,
  AGENT_SCHEDULE_EVENT_TOPIC,
  type AgentScheduleEvent,
  type AgentChatSnapshot,
  type AgentEntry,
  type AgentFileAttachment,
  type AgentInputCommandAck,
} from "../../shared/agent";
import { format_agent_reference, type AgentFilesResponse } from "../../shared/agent-reference";
import {
  is_agent_file_href,
  is_agent_file_url,
  resolve_agent_file_href,
} from "../../shared/agent-workspace-file";
import type { ModelSelectionSnapshot } from "../../shared/model-selection";
import { is_portable_file_name, is_portable_relative_path } from "../../shared/utils/file-name";
import { random_id } from "../../shared/utils/identifier";
import {
  TelegramApi,
  TelegramNotice,
  TELEGRAM_NOTICES,
  UPLOAD_LIMIT,
  type Button,
  type TelegramInput,
} from "./telegram-api";

const PAGE_SIZE = 8;
const REFRESH_MS = 1200;
const TYPING_MS = 4000;
const RECENT_TOOLS = 4;
const RETRY_MS = 5000;
const MAX_ACTIONS = 256;
const STREAM_LIMIT = 32_000;
const MODEL_NAMES = {
  agent: "主控",
  agent_search: "搜索",
  agent_media: "媒体",
  agent_batch_translation: "批量翻译",
} as const;
const HELP = [
  "LinguaGacha · 直接发送文字、图片或文件",
  "/new · /reset 重置主会话对话上下文（保留工作区）",
  "/resume [名称] 恢复 · /title 名称 改名",
  "/model 模型 · /reasoning 思考等级 · /language 语言",
  "/status 状态 · /usage 用量 · /context 上下文 · /compress 压缩",
  "/skills 技能 · /files 引用文件 · /get work/文件名 下载",
  "/queue 队列 · /stop 停止 · /continue [补充说明] 继续",
  "/history 历史 · /details 工具、思考与输出",
  "回复历史消息发送 /edit 新内容 或 /fork 分叉",
  "待回答时直接输入自定义答案，或用 /question 查看选项。",
].join("\n");
type Project = {
  projectId: string;
  path: string;
  name: string;
  main?: boolean;
  settings: ProjectLanguageSettings;
};
type Receipt = {
  project: Project;
  agent_snapshot?: AgentChatSnapshot;
  batch_tasks?: unknown;
  translation_stats?: unknown;
};
type Action =
  | ((input: TelegramInput, chat: AgentChatSnapshot) => Promise<unknown>)
  | { navigate: (input: TelegramInput) => Promise<void> };
type Choice = [string, Action];
type ButtonAction = { scope: string | null; run: Action };

function extract_markdown_links(markdown: string): string[] {
  const plain = markdown
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/gu, "")
    .replace(/`[^`\r\n]*`/gu, "");
  const links: string[] = [];
  const pattern = /!?\[[^\]]*\]\((<[^>\r\n]+>|(?:[^()\r\n]|\([^()\r\n]*\))+)\)/gu;
  for (const match of plain.matchAll(pattern)) {
    const raw = match[1]?.trim() ?? "";
    if (!raw) continue;
    const href =
      raw.startsWith("<") && raw.endsWith(">")
        ? raw.slice(1, -1).trim()
        : raw.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/u, "").trim();
    if (href) links.push(href);
  }
  return links;
}

function entry_text(entry: AgentEntry, details = false): string {
  switch (entry.kind) {
    case "assistant_message":
      return entry.parts
        .filter((part) => details || part.kind === "text")
        .map((part) => (part.kind === "thinking" ? "💭 " + part.text : part.text))
        .join("\n");
    case "user_message":
      return entry.text;
    case "context_compaction":
      return "上下文压缩 · " + entry.status;
    case "tool_call":
      return [
        "🔧 " + entry.toolName + " · " + entry.status,
        ...(details ? [entry.input, ...(entry.output ?? [])] : []),
      ].join("\n");
  }
}

function project_name(value: string): string {
  const name = value.trim().replace(/\.lg$/iu, "");
  if (!is_portable_file_name(name)) throw new TelegramNotice(TELEGRAM_NOTICES.invalidName);
  return name;
}

/** 一个私聊仅绑定一个工程。所有业务操作走桌面端同一套本机 API。 */
export class TelegramAgent {
  private project?: Project;
  private chatId = "";
  private readonly events: EventSource;
  private readonly actions = new Map<string, ButtonAction>();
  private readonly replies = new Map<number, string>();
  private pending:
    | {
        prompt: number;
        run: (text: string, input: TelegramInput, chat: AgentChatSnapshot) => Promise<unknown>;
      }
    | undefined;
  private readonly delivered = new Map<string, string>();
  private readonly editing = new Map<string, number>();
  private questionId = "";
  private questionMessage = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | undefined;
  private dirty = false;
  private active = false;
  private typingTimer: ReturnType<typeof setInterval> | undefined;
  private progress: { id: number; text: string } | undefined;
  private needsSelection = false;
  private revision = -1;
  private scheduledDelivery = Promise.resolve();
  private scheduledQuestion?: { message: number; answer: (response: object) => Promise<void> };

  constructor(
    private readonly ready: BackendRuntimeReady,
    private readonly api: TelegramApi,
    private readonly changed: (receipt: Receipt, previousId?: string) => void,
  ) {
    this.events = new EventSource(ready.apiBaseUrl + "/api/events/stream");
    this.events.addEventListener(AGENT_CHAT_EVENT_TOPIC, (event) => {
      const data = JSON.parse(String((event as MessageEvent).data)) as { projectId: string };
      if (this.project && data.projectId === this.project.projectId) this.schedule();
    });
    this.events.onopen = () => this.schedule();
    this.events.onerror = () => this.set_typing(false);
    this.events.addEventListener(AGENT_SCHEDULE_EVENT_TOPIC, (event) => {
      const data = JSON.parse(String((event as MessageEvent).data)) as AgentScheduleEvent;
      if (!data.telegram || data.status === "opened") return;
      const current = data.projectId === this.project?.projectId && data.chatId === this.chatId;
      this.scheduledDelivery = this.scheduledDelivery
        .then(() => this.send_schedule(data, current))
        .catch(() => {
          if (!this.api.signal.aborted) console.warn("Telegram schedule notification failed");
        });
    });
  }

  async close(): Promise<void> {
    this.events.close();
    this.set_typing(false);
    clearTimeout(this.timer);
    await this.sending;
    this.set_typing(false);
    await this.scheduledDelivery;
  }

  private set_typing(enabled: boolean): void {
    if (!enabled) {
      clearInterval(this.typingTimer);
      this.typingTimer = undefined;
      return;
    }
    if (this.typingTimer || this.api.signal.aborted) return;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        await this.api.typing();
      } catch {
        // 输入状态会自动过期，单次失败不影响正文投递。
      } finally {
        pending = false;
      }
    };
    this.typingTimer = setInterval(() => void refresh(), TYPING_MS);
    void refresh();
  }

  /** 后台任务只投递本轮结果。当前聊天仍由正常时间线负责正文和问题。 */
  private async send_schedule(data: AgentScheduleEvent, current: boolean): Promise<void> {
    const title = "⏰ " + data.name + " · 定时任务";
    const open: Choice = ["切换到此对话", { navigate: () => this.change("open", data.name) }];
    if (data.question) {
      if (current) return;
      const { question, id } = data.question;
      const answer = async (response: object) => {
        await this.request("agent/question/resolve", {
          projectId: data.projectId,
          chatId: data.chatId,
          roundId: data.roundId,
          id,
          response,
        });
        await this.api.progress(data.name + " · 已提交回答。");
      };
      const choices: Choice[] = question.options.map((option) => [
        option.label,
        { navigate: () => answer({ kind: "option", optionId: option.id }) },
      ]);
      choices.push(["取消回答", { navigate: () => answer({ kind: "cancel" }) }], open);
      const message = await this.api.text(
        [title, question.prompt, question.description, "自定义回答请直接回复这条消息。"]
          .filter(Boolean)
          .join("\n"),
        this.buttons(choices, null).map((button) => [button]),
      );
      this.scheduledQuestion = { message, answer };
      return;
    }
    if (!current || data.status !== "success") {
      const status =
        data.status === "success"
          ? "完成"
          : data.status === "stopped"
            ? "已停止"
            : "未完成，请检查任务";
      await this.api.text(title + status, current ? [] : [this.buttons([open], null)]);
    }
    if (current) return;
    const sent = new Set<string>();
    for (const text of data.messages ?? []) {
      await this.api.rich(text);
      await this.attachments(text, data.chatId, sent);
    }
  }

  private async attachments(text: string, chatId: string, sent = new Set<string>()): Promise<void> {
    for (const href of extract_markdown_links(text)) {
      // 模型返回的链接没有用户点击授权。自动投递仅限该对话 work 下的普通文件。
      if (!is_agent_file_href(href) && !path.isAbsolute(href)) continue;
      try {
        const raw = href.split(/[?#]/u, 1)[0]!;
        const absolute = is_agent_file_url(href) ? fileURLToPath(raw) : raw;
        const file = path.isAbsolute(absolute)
          ? path
              .relative(path.join(this.ready.telegram.workspace, chatId), absolute)
              .split(path.sep)
              .join("/")
          : decodeURIComponent(resolve_agent_file_href(raw));
        if (!file.startsWith("work/") || file.endsWith("/") || sent.has(file)) continue;
        sent.add(file);
        await this.deliver(file, chatId);
      } catch (error) {
        if (this.api.signal.aborted) return;
        await this.api.text(
          "附件未发送。" +
            (error instanceof TelegramNotice ? error.message : "请检查原对话中的文件。"),
        );
      }
    }
  }

  private async request<T>(route: string, body?: object): Promise<T> {
    const response = await fetch(this.ready.apiBaseUrl + "/api/" + route, {
      signal: this.api.signal,
      redirect: "error",
      ...(body === undefined
        ? {}
        : {
            method: "POST",
            ...(body instanceof ArrayBuffer
              ? { body }
              : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
          }),
    });
    const result = (await response.json()) as ApiEnvelope<T>;
    if (!result.ok) {
      if (result.error.code === "project.not_loaded")
        throw new TelegramNotice(TELEGRAM_NOTICES.selectProject);
      throw new TelegramNotice(result.error.message || result.error.code);
    }
    return result.data;
  }

  private snapshot(): Promise<AgentChatSnapshot> {
    return this.request("agent/snapshot?projectId=" + encodeURIComponent(this.project!.projectId));
  }
  private post<T>(route: string, data: object = {}): Promise<T> {
    return this.request(route, { projectId: this.project!.projectId, ...data });
  }
  private input(route: string, input: TelegramInput, data: object): Promise<AgentInputCommandAck> {
    return this.post("agent/" + route, {
      chatId: this.chatId,
      commandId: "telegram-" + this.api.user + "-" + input.id,
      ...data,
    });
  }

  private async names(): Promise<string[]> {
    await fs.make_dir_async(this.ready.telegram.projects);
    return (await fs.read_dirents_async(this.ready.telegram.projects))
      .filter((file) => file.isFile() && file.name.endsWith(".lg"))
      .map((file) => file.name.slice(0, -3))
      .sort((a, b) => b.localeCompare(a));
  }

  async connect_main(): Promise<void> {
    const receipt = await this.request<Receipt>("session/project/main", {});
    this.project = receipt.project;
    const chat = receipt.agent_snapshot ?? (await this.snapshot());
    this.bind(chat);
    this.needsSelection = false;
    this.changed({
      project: this.project,
      batch_tasks: receipt.batch_tasks,
      translation_stats: receipt.translation_stats,
    });
    this.schedule();
  }

  async restore(name: string): Promise<void> {
    try {
      await this.switch_project("open", name);
    } catch {
      // 旧绑定工程失效时回退到唯一默认主会话，确保后台汇报仍可投递。
      try {
        await this.connect_main();
      } catch {
        this.needsSelection = true;
      }
    }
  }

  private async switch_project(mode: "create" | "open" | "rename", value: string): Promise<void> {
    const name = project_name(value);
    if (this.project) {
      const { projects } = await this.request<{ projects: Receipt[] }>("session/projects");
      if (projects.some((item) => item.project.projectId === this.project!.projectId)) {
        if ((await this.snapshot()).state !== "idle")
          throw new TelegramNotice(TELEGRAM_NOTICES.busy);
        // 用户可能在最后一次节流推送之前切换。先送完原对话的尾帧。
        await this.sending;
        clearTimeout(this.timer);
        this.timer = undefined;
        await this.publish();
      }
    }
    if (mode === "open" && !(await this.names()).includes(name))
      throw new TelegramNotice(TELEGRAM_NOTICES.missing);
    if (mode === "create") await fs.make_dir_async(this.ready.telegram.projects);
    const file = path.join(this.ready.telegram.projects, name + ".lg");
    const receipt = await this.request<Receipt>(
      "session/project/" + mode,
      mode === "rename"
        ? { projectId: this.project!.projectId, new_name: name }
        : mode === "open"
          ? { path: file }
          : { path: file, source_paths: [] },
    );
    const previousId = mode === "rename" ? this.project!.projectId : undefined;
    this.project = receipt.project;
    const chat = receipt.agent_snapshot ?? (await this.snapshot());
    this.bind(chat);
    this.needsSelection = false;
    // 改名回执还带全局设置，只转发桌面登记工程需要的字段。
    this.changed(
      {
        project: this.project,
        batch_tasks: receipt.batch_tasks,
        translation_stats: receipt.translation_stats,
      },
      previousId,
    );
    this.schedule();
  }

  private bind(chat: AgentChatSnapshot): void {
    this.set_typing(false);
    this.progress = undefined;
    this.chatId = chat.chatId;
    for (const [key, action] of this.actions) if (action.scope !== null) this.actions.delete(key);
    this.replies.clear();
    this.pending = undefined;
    this.delivered.clear();
    this.editing.clear();
    this.questionId = "";
    this.questionMessage = 0;
    this.active = chat.state !== "idle";
    this.revision = -1;
    for (const entry of chat.entries)
      if (entry.status !== "running") this.delivered.set(entry.id, entry.status);
  }

  private buttons(choices: Choice[], scope: string | null = this.chatId): Button[] {
    return choices.map(([text, run]) => {
      const key = random_id(16);
      if (this.actions.size >= MAX_ACTIONS) this.actions.delete(this.actions.keys().next().value!);
      this.actions.set(key, { scope, run });
      return { text: text.slice(0, 60), callback_data: key };
    });
  }

  private async menu(
    title: string,
    choices: Choice[],
    input?: TelegramInput,
    start = 0,
  ): Promise<void> {
    const rows = this.buttons(choices.slice(start, start + PAGE_SIZE)).map((button) => [button]);
    const nav: Choice[] = [];
    if (start > 0)
      nav.push(["‹ 上一页", { navigate: (i) => this.menu(title, choices, i, start - PAGE_SIZE) }]);
    if (start + PAGE_SIZE < choices.length)
      nav.push(["下一页 ›", { navigate: (i) => this.menu(title, choices, i, start + PAGE_SIZE) }]);
    if (nav.length) rows.push(this.buttons(nav));
    await this.api.text(
      title + (choices.length ? "" : "\n暂无可选项"),
      rows,
      input?.callback ? input.message : undefined,
    );
  }

  private async prompt(
    title: string,
    run: NonNullable<TelegramAgent["pending"]>["run"],
  ): Promise<void> {
    const prompt = await this.api.text(title + "\n请回复本条消息。");
    this.pending = { prompt, run };
  }

  private async change(mode: "create" | "open" | "rename", name: string): Promise<void> {
    await this.switch_project(mode, name);
    await this.api.text("当前对话 · " + this.project!.name, [
      this.buttons([
        ["状态", async (_, chat) => this.status(chat)],
        ["历史", async (_, chat) => this.history(chat)],
        ["模型", async (i, chat) => this.models(i, chat)],
      ]),
    ]);
  }

  private workspace_dir_id(): string {
    return this.project?.main ? "main" : this.chatId;
  }

  private async reset_main_context(): Promise<void> {
    if (!this.project?.main) await this.connect_main();
    if ((await this.snapshot()).state !== "idle") throw new TelegramNotice(TELEGRAM_NOTICES.busy);
    await this.sending;
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.post("agent/reset");
    this.bind(await this.snapshot());
    await this.api.text("已重置主会话对话上下文（工作区文件已保留）。");
    this.schedule();
  }

  async receive(input: TelegramInput): Promise<void> {
    if (input.reply && input.reply === this.scheduledQuestion?.message && !input.callback) {
      if (input.file) throw new TelegramNotice(TELEGRAM_NOTICES.answerFirst);
      return this.scheduledQuestion.answer({ kind: "custom", text: input.text });
    }
    const match =
      input.file || input.callback
        ? null
        : /^\/([^\s@]+)(?:@\w+)?(?:\s+([\s\S]*))?$/u.exec(input.text.trim());
    const command = match?.[1]?.toLowerCase() ?? "";
    const arg = match?.[2]?.trim() ?? "";
    switch (command) {
      case "start":
      case "help":
        await this.api.text(HELP, [
          this.buttons([
            ["重置主会话", { navigate: () => this.reset_main_context() }],
            ["恢复对话", { navigate: () => this.resume() }],
          ]),
        ]);
        return;
      case "new":
      case "reset":
        await this.reset_main_context();
        return;
      case "resume": {
        if (arg) await this.change("open", arg);
        else await this.resume();
        return;
      }
    }
    if (input.callback) {
      const action = this.actions.get(input.text);
      if (!action || (action.scope !== null && action.scope !== this.chatId))
        throw new TelegramNotice(TELEGRAM_NOTICES.expired);
      this.actions.delete(input.text);
      if (typeof action.run !== "function") return action.run.navigate(input);
      const chat = await this.snapshot();
      if (chat.chatId !== action.scope) throw new TelegramNotice(TELEGRAM_NOTICES.changed);
      await action.run(input, chat);
      return;
    }
    if (!this.project) {
      if (this.needsSelection) throw new TelegramNotice(TELEGRAM_NOTICES.selectProject);
      await this.connect_main();
    }
    const chat = await this.snapshot();
    if (this.chatId !== chat.chatId) this.bind(chat);
    if (input.reply && this.pending?.prompt === input.reply && !command && !input.file) {
      const pending = this.pending;
      this.pending = undefined;
      await pending.run(input.text, input, chat);
      return;
    }
    if (
      input.reply &&
      !command &&
      !this.replies.has(input.reply) &&
      !(input.reply === this.questionMessage && chat.pendingQuestion?.id === this.questionId)
    )
      throw new TelegramNotice(TELEGRAM_NOTICES.lost);
    switch (command) {
      case "title":
        if (arg) await this.change("rename", arg);
        else await this.api.text(this.project!.name);
        return;
      case "status":
      case "context":
      case "usage":
        await this.status(chat);
        return;
      case "model":
      case "reasoning":
        await this.models(input, chat, command === "reasoning" ? "reasoning" : "menu");
        return;
      case "language":
        await this.languages(input);
        return;
      case "queue":
        await this.queue(input, chat);
        return;
      case "history":
        await this.history(chat);
        return;
      case "details":
        await this.history(chat, true);
        return;
      case "question":
        await this.question(chat);
        return;
      case "files":
      case "skills":
        await this.references(command, chat);
        return;
      case "get":
        await this.deliver(arg);
        return;
      case "edit":
      case "fork": {
        const id = input.reply && this.replies.get(input.reply);
        if (!id) throw new TelegramNotice(TELEGRAM_NOTICES.replyFirst);
        await this.revise(chat, id, command, arg);
        return;
      }
      case "stop":
        await this.post("agent/stop");
        await this.api.text("已请求停止。");
        return;
      case "continue":
        await this.input("continue", input, arg ? { message: { text: arg } } : {});
        this.schedule();
        return;
      case "compress":
        await this.post("agent/context/compact");
        this.schedule();
        return;
      case "":
        break;
      default:
        throw new TelegramNotice(HELP);
    }
    if (chat.pendingQuestion) {
      if (input.file) throw new TelegramNotice(TELEGRAM_NOTICES.answerFirst);
      await this.answer(chat.pendingQuestion.id, { kind: "custom", text: input.text });
      return;
    }
    let text = input.text;
    if (input.file) {
      const bytes = await this.api.download(input.file.id);
      const query = new URLSearchParams({
        projectId: this.project!.projectId,
        name: input.file.name,
      });
      const file = await this.request<AgentFileAttachment>("agent/uploads?" + query, bytes);
      text = (
        text +
        "\n" +
        format_agent_reference({ kind: file.imageMimeType ? "image" : "upload", path: file.path })
      ).trim();
    }
    await this.send(input, chat, text);
  }

  private async resume(): Promise<void> {
    await this.menu(
      "恢复对话",
      (await this.names()).map((name) => [name, { navigate: () => this.change("open", name) }]),
    );
  }

  private async send(input: TelegramInput, chat: AgentChatSnapshot, text: string): Promise<void> {
    const paused =
      chat.inputQueue.paused && chat.inputQueue.items.length > 0 && chat.state === "idle";
    const ack = await this.input(
      paused ? "continue" : "message",
      input,
      paused ? { message: { text } } : { text },
    );
    for (const event of ack.events ?? []) {
      if (event.type !== "chat_update") continue;
      for (const change of event.changes)
        if (
          change.type === "entry_upsert" &&
          change.entry.kind === "user_message" &&
          change.entry.text === text
        )
          this.replies.set(input.message, change.entry.id);
    }
    if (chat.state === "running") await this.api.progress("已排队 · /queue");
    this.schedule();
  }

  private async status(chat: AgentChatSnapshot): Promise<void> {
    const selection = await this.request<ModelSelectionSnapshot>("models/selection");
    const bound = selection.models.find((item) => item.id === chat.model?.id);
    const model =
      bound ?? selection.models.find((item) => item.id === selection.model_selection.agent);
    const level =
      bound && chat.model
        ? adjust_model_thinking_level(chat.model.thinkingLevel, bound.available_thinking_levels)
        : model?.thinking_level;
    const usage = chat.usage;
    await this.api.text(
      [
        this.project!.name + " · " + chat.state,
        chat.doing,
        chat.pendingQuestion?.question.prompt,
        model ? model.provider_name + " / " + model.model_id + " · " + level : "尚未配置模型",
        "上下文 " +
          (chat.context.tokens ?? "—") +
          " / " +
          (model?.agent_limits.context_window ?? "—"),
        "输入 " +
          usage.input +
          " · 输出 " +
          usage.output +
          " · 缓存读写 " +
          usage.cacheRead +
          " / " +
          usage.cacheWrite,
        chat.tokenSpeed ? chat.tokenSpeed.tokensPerSecond + " tokens/s" : "",
        "队列 " + chat.inputQueue.items.length + (chat.inputQueue.paused ? " · 已暂停" : ""),
        Object.values(chat.runOutput)
          .map((output) => output.line)
          .filter(Boolean)
          .join("\n")
          .slice(-500),
      ]
        .filter(Boolean)
        .join("\n"),
      [
        this.buttons([
          ["模型", async (i, c) => this.models(i, c)],
          ["队列", async (i, c) => this.queue(i, c)],
          ["详情", async (_, c) => this.history(c, true)],
        ]),
      ],
    );
  }

  private async models(
    input: TelegramInput,
    chat: AgentChatSnapshot,
    target: ModelSelectionTarget | "menu" | "reasoning" = "menu",
    provider?: string,
  ): Promise<void> {
    const {
      models,
      providers,
      model_selection: selection,
      search_models,
    } = await this.request<ModelSelectionSnapshot>("models/selection");
    const current =
      models.find((item) => item.id === chat.model?.id) ??
      models.find((item) => item.id === selection.agent);
    const choices: Choice[] = [];
    const local = chat.entries.length > 0;
    const choose = (id: string | null, label: string, level?: string): Choice => [
      label,
      async (i) => {
        const purpose = target === "reasoning" ? "agent" : target;
        const scope = purpose === "agent" && local ? "当前对话" : "全局默认";
        const selected = models.find((item) => item.id === id);
        const warning =
          (selected?.provider_id === "antigravity"
            ? "\nAntigravity 使用本机 CLI，存在账户误判风险，不建议用于翻译。"
            : "") +
          ((level ?? selected?.thinking_level) === "OFF" ? "\n关闭思考可能影响任务质量。" : "");
        await this.menu(
          scope + " · " + label + warning,
          [
            [
              "确认修改" + scope,
              async (_, now) => {
                if (
                  now.entries.length > 0 !== local ||
                  (target === "reasoning" && now.model?.id !== chat.model?.id)
                )
                  throw new TelegramNotice(TELEGRAM_NOTICES.changedModel);
                const change = { entry_id: id, thinking_level: level };
                if (purpose === "agent" && local)
                  await this.post("agent/model", { chatId: now.chatId, ...change });
                else await this.request("models/select", { target: purpose, ...change });
                await this.api.text("已修改" + scope + " · " + label);
              },
            ],
            ["返回", async (next, c) => this.models(next, c)],
          ],
          i,
        );
      },
    ];
    if (target === "menu") {
      for (const purpose of MODEL_SELECTION_TARGETS) {
        const selected =
          purpose === "agent"
            ? current?.model_id
            : purpose === "agent_search"
              ? search_models.find((item) => item.id === selection.agent_search)?.name
              : models.find((item) => item.id === selection[purpose])?.model_id;
        choices.push([
          MODEL_NAMES[purpose] +
            " · " +
            (selected ??
              (purpose === "agent" || purpose === "agent_search" ? "未设置" : "跟随主控")),
          async (i, c) => this.models(i, c, purpose),
        ]);
      }
      choices.push(["思考等级", async (i, c) => this.models(i, c, "reasoning")]);
    } else if (target === "reasoning") {
      if (!current) throw new TelegramNotice(TELEGRAM_NOTICES.selectModel);
      for (const level of current.available_thinking_levels)
        choices.push(choose(current.id, current.model_id + " · " + level, level));
    } else if (target === "agent_search") {
      for (const item of search_models)
        if (item.configured) choices.push(choose(item.id, item.name));
      choices.push(choose(null, "未设置"));
    } else if (provider === undefined) {
      for (const item of providers)
        if (models.some((model) => model.provider_id === item.id))
          choices.push([item.name, async (i, c) => this.models(i, c, target, item.id)]);
      if (target !== "agent") choices.push(choose(null, "跟随主控"));
    } else {
      for (const item of models)
        if (item.provider_id === provider)
          choices.push(choose(item.id, item.provider_name + " / " + item.model_id));
    }
    if (target !== "menu")
      choices.push(["‹ 返回", async (i, c) => this.models(i, c, provider ? target : "menu")]);
    await this.menu("模型设置 · " + this.project!.name, choices, input);
  }

  private async languages(
    input: TelegramInput,
    key?: keyof ProjectLanguageSettings,
  ): Promise<void> {
    const { project } = await this.post<Receipt>("session/project/snapshot");
    const { source_language: source, target_language: target } = project.settings;
    if (!key)
      return this.menu(
        "工程语言 · " + source + " → " + target,
        [
          ["原文语言", async (i) => this.languages(i, "source_language")],
          ["译文语言", async (i) => this.languages(i, "target_language")],
        ],
        input,
      );
    const codes =
      key === "source_language"
        ? [ALL_LANGUAGE_CODE, ...SOURCE_LANGUAGE_CODES]
        : TARGET_LANGUAGE_CODES;
    await this.menu(
      key === "source_language" ? "选择原文语言（将重新预过滤）" : "选择译文语言",
      codes.map((code) => [
        code,
        async (_, chat) => {
          if (chat.state !== "idle") throw new TelegramNotice(TELEGRAM_NOTICES.languageBusy);
          await this.post("project/settings/update", { [key]: code });
          await this.api.text("已选择 " + code);
        },
      ]),
      input,
    );
  }

  private async queue(input: TelegramInput, chat: AgentChatSnapshot): Promise<void> {
    const { items, paused, canSendNow } = chat.inputQueue;
    const rows: Button[][] = [];
    const lines = [paused ? "队列已暂停 · /continue" : "消息队列"];
    items.forEach((item, index) => {
      lines.push(index + 1 + ". " + item.text.slice(0, 300));
      if (item.status !== "queued") return;
      const id = item.id;
      const options: Choice[] = [];
      if (canSendNow)
        options.push([
          "立即发送",
          async (i, c) => {
            if (!c.inputQueue.canSendNow) throw new TelegramNotice(TELEGRAM_NOTICES.queueBusy);
            await this.input("queue/send", i, { id });
            this.schedule();
          },
        ]);
      options.push([
        "编辑",
        async () =>
          this.prompt("编辑队列消息\n" + item.text, async (text, _, c) => {
            await this.post("agent/queue/update", { chatId: c.chatId, id, message: { text } });
            await this.api.text("已更新 · /queue");
          }),
      ]);
      if (index > 0)
        options.push([
          "↑",
          async (_, c) => {
            const ids = items.map((it) => it.id);
            if (
              !c.inputQueue.items.every((it, n) => it.id === ids[n]) ||
              ids.length !== c.inputQueue.items.length
            )
              throw new TelegramNotice(TELEGRAM_NOTICES.queueChanged);
            ids.splice(index, 1);
            ids.splice(index - 1, 0, id);
            await this.post("agent/queue/reorder", { chatId: c.chatId, ids });
            await this.api.text("已上移 · /queue");
          },
        ]);
      options.push([
        "删除",
        async (_, c) => {
          await this.post("agent/queue/delete", { chatId: c.chatId, id });
          await this.api.text("已删除 · /queue");
        },
      ]);
      rows.push(this.buttons(options.map(([label, run]) => [index + 1 + " " + label, run])));
    });
    if (!items.length) lines.push("暂无排队消息");
    await this.api.text(lines.join("\n"), rows, input.callback ? input.message : undefined);
  }

  private async answer(id: string, response: object): Promise<void> {
    await this.post("agent/question/resolve", { id, response });
    await this.api.progress("已提交回答。");
  }

  private async question(chat: AgentChatSnapshot): Promise<void> {
    const pending = chat.pendingQuestion;
    if (!pending) throw new TelegramNotice(TELEGRAM_NOTICES.noQuestion);
    const { question, id } = pending;
    const choices: Choice[] = question.options.map((option) => [
      option.label,
      async () => this.answer(id, { kind: "option", optionId: option.id }),
    ]);
    choices.push(["取消回答", async () => this.answer(id, { kind: "cancel" })]);
    this.questionMessage = await this.api.text(
      [question.prompt, question.description, "也可直接输入自定义回答。"]
        .filter(Boolean)
        .join("\n"),
      this.buttons(choices).map((button) => [button]),
    );
    this.questionId = id;
  }

  private async history(chat: AgentChatSnapshot, details = false): Promise<void> {
    const entries = chat.entries.filter((entry) =>
      details
        ? entry.kind === "tool_call" || entry.kind === "assistant_message"
        : entry.kind === "user_message" || entry.kind === "assistant_message",
    );
    await this.menu(
      (details ? "执行详情" : "对话历史") + " · " + this.project!.name,
      entries.reverse().map((entry) => {
        const prefix =
          entry.kind === "user_message"
            ? "你 · "
            : entry.kind === "assistant_message"
              ? "Agent · "
              : "";
        const id = entry.id;
        return [
          prefix + entry_text(entry, details).slice(0, 40),
          async (_, now) => {
            const latest = now.entries.find((e) => e.id === id);
            if (!latest) throw new TelegramNotice(TELEGRAM_NOTICES.lost);
            const content = prefix + entry_text(latest, details);
            const message =
              latest.kind === "assistant_message"
                ? await this.api.rich(content)
                : await this.api.text(content);
            this.replies.set(message, id);
            if (latest.kind === "assistant_message")
              await this.attachments(content, this.workspace_dir_id());
            if (latest.kind === "tool_call")
              for (let index = 0; index < latest.imageCount; index++) {
                const query = new URLSearchParams({
                  projectId: this.project!.projectId,
                  chatId: now.chatId,
                  entryId: id,
                  index: String(index),
                });
                const image = await fetch(
                  this.ready.apiBaseUrl + "/api/agent/tool-image?" + query,
                  { signal: this.api.signal },
                );
                if (!image.ok) throw new TelegramNotice(TELEGRAM_NOTICES.image);
                await this.api.document("image.webp", await image.blob());
              }
          },
        ];
      }),
    );
    if (details) {
      const outputs = Object.values(chat.runOutput)
        .flatMap((output) => [output.stdout, output.stderr])
        .filter(Boolean);
      if (outputs.length > 0) await this.api.text(outputs.join("\n"));
    }
  }

  private async revise(
    chat: AgentChatSnapshot,
    id: string,
    command: "fork" | "edit",
    text: string,
  ): Promise<void> {
    const position = chat.entries.findIndex((entry) => entry.id === id);
    if (position < 0) throw new TelegramNotice(TELEGRAM_NOTICES.lost);
    const round = chat.entries
      .slice(0, position + 1)
      .findLast((entry) => entry.kind === "user_message" && entry.delivery === "round");
    if (!round || (command === "edit" && !text))
      throw new TelegramNotice(TELEGRAM_NOTICES.invalidRound);
    await this.menu("将切换历史分支，已发生的工程写入不会撤销。用户输入修订和分叉会清空队列。", [
      [
        "确认",
        async (i) => {
          if (command === "fork") await this.input("round/fork", i, { roundId: round.id });
          else await this.input("round/revise", i, { entryId: id, message: { text } });
          await this.api.text("已切换历史 · /history");
        },
      ],
    ]);
  }

  private async references(command: string, chat: AgentChatSnapshot): Promise<void> {
    const options: Choice[] = [];
    const add = (name: string, marker: string) => {
      options.push([
        name,
        async () =>
          this.prompt(marker + "\n输入要一起发送的消息。", async (text, i, c) =>
            this.send(i, c, text + "\n" + marker),
          ),
      ]);
    };
    if (command === "skills") {
      for (const skill of chat.skills)
        add(skill.name, format_agent_reference({ kind: "skill", name: skill.name }));
    } else {
      const { files, chatId } = await this.request<AgentFilesResponse>(
        "agent/files?projectId=" + encodeURIComponent(this.project!.projectId),
      );
      if (chatId !== chat.chatId) throw new TelegramNotice(TELEGRAM_NOTICES.changed);
      for (const file of files) add(file.path, format_agent_reference(file));
    }
    await this.menu(command === "skills" ? "引用技能" : "引用文件", options);
  }

  /** 只发送原对话 work/ 下的普通文件，拒绝链接和任意本机路径。 */
  private async deliver(file: string, chatId = this.workspace_dir_id()): Promise<void> {
    if (
      !file.startsWith("work/") ||
      !is_portable_relative_path(file) ||
      !is_portable_file_name(chatId)
    )
      throw new TelegramNotice(TELEGRAM_NOTICES.invalidPath);
    const root = await fs.real_path_async(this.ready.telegram.workspace);
    const target = path.join(root, chatId, file);
    if (fs.to_identity_path(await fs.real_path_async(target)) !== fs.to_identity_path(target))
      throw new TelegramNotice(TELEGRAM_NOTICES.link);
    const handle = await fs.open_file(target, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || !stat.size || stat.nlink !== 1 || stat.size >= UPLOAD_LIMIT)
        throw new TelegramNotice(TELEGRAM_NOTICES.tooLarge);
      const bytes = new Uint8Array(stat.size);
      let read = 0;
      while (read < bytes.length) {
        const { bytesRead } = await handle.read(bytes, read, bytes.length - read, read);
        if (!bytesRead) throw new TelegramNotice(TELEGRAM_NOTICES.incomplete);
        read += bytesRead;
      }
      await this.api.document(path.basename(file), new Blob([bytes]));
    } finally {
      await handle.close();
    }
  }

  /** ponytail: 仅一个对话，每次有变化时按版本补读整份快照。长历史开销过大时改为合并 SSE 增量。 */
  private schedule(wait = REFRESH_MS): void {
    if (!this.project || this.api.signal.aborted) return;
    this.dirty = true;
    if (this.timer || this.sending) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.dirty = false;
      let next = REFRESH_MS;
      this.sending = this.publish()
        .catch((error: unknown) => {
          this.set_typing(false);
          // 短暂网络故障保留未送达条目的版本。已关闭的工程由 /resume 重新绑定。
          this.dirty = !(error instanceof TelegramNotice);
          next = RETRY_MS;
        })
        .finally(() => {
          this.sending = undefined;
          if (this.dirty) this.schedule(next);
        });
    }, wait);
  }

  private async publish(): Promise<void> {
    const project = this.project!;
    const chat = await this.request<AgentChatSnapshot | null>(
      "agent/snapshot?" +
        new URLSearchParams({ projectId: project.projectId, revision: String(this.revision) }),
    );
    if (!chat || project !== this.project) return;
    if (this.chatId !== chat.chatId) this.bind(chat);
    this.set_typing(chat.state === "running" && !chat.pendingQuestion);
    if (chat.pendingQuestion && this.questionId !== chat.pendingQuestion.id)
      await this.question(chat);
    const tools: AgentEntry[] = [];
    let changed = false;
    for (const entry of chat.entries) {
      const previous = this.delivered.get(entry.id);
      if (entry.kind === "user_message" && entry.delivery === "round") {
        tools.length = 0;
        changed = false;
        if (previous === undefined) this.progress = undefined;
      } else if (entry.kind === "tool_call" || entry.kind === "context_compaction") {
        tools.push(entry);
        if (previous !== entry.status) changed = true;
      }
      if (previous === entry.status && previous !== "running") continue;
      if (entry.kind === "assistant_message") {
        let text = entry_text(entry);
        if (entry.status === "running" && text.length > STREAM_LIMIT) {
          const end = /[\uD800-\uDBFF]/u.test(text.charAt(STREAM_LIMIT - 1))
            ? STREAM_LIMIT - 1
            : STREAM_LIMIT;
          text = text.slice(0, end);
        }
        if (text.trim()) {
          const id = await this.api.rich(text, [], this.editing.get(entry.id));
          this.replies.set(id, entry.id);
          if (entry.status === "running") this.editing.set(entry.id, id);
          else {
            this.editing.delete(entry.id);
            if (entry.status === "success") await this.attachments(text, this.workspace_dir_id());
          }
        }
      } else if (
        entry.kind === "user_message" &&
        entry.delivery === "round" &&
        entry.status !== "running"
      ) {
        this.active = true;
      }
      this.delivered.set(entry.id, entry.status);
    }
    if (
      tools.length &&
      (changed || this.progress) &&
      (this.progress || (chat.state === "running" && !chat.pendingQuestion))
    ) {
      const text = [
        "工具进度 · " + tools.length + " · /details",
        ...tools.slice(-RECENT_TOOLS).map((entry) => entry_text(entry)),
      ].join("\n");
      if (this.progress?.text !== text) {
        const id = await this.api.progress(text, this.progress?.id);
        this.progress = { id, text };
      }
    }
    if (chat.state === "idle") this.progress = undefined;
    if (chat.state === "idle" && this.active) {
      const last = chat.entries.findLast(
        (entry) => entry.kind === "user_message" && entry.delivery === "round",
      );
      if (last?.status === "error") await this.api.text(project.name + " · 执行失败 · /details");
    }
    this.active = chat.state !== "idle";
    this.revision = chat.revision;
  }
}
