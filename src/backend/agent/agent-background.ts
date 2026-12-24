import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import { default_native_fs as fs } from "../../native/native-fs";
import type { AgentFileAttachment } from "../../shared/agent";
import { random_id } from "../../shared/utils/identifier";
import type { AgentChatRecord } from "../database/agent-chat-storage";
import type { BackendServices, OpenProject } from "../bootstrap/backend-services";
import type { AgentService, AgentChatStorePort } from "./agent-service";
import { AgentToolError, agent_tool_result, define_agent_tool } from "./tool-definition";

const DEFAULT_TIMEOUT_MS = 30 * 60_000;
const MAX_TIMEOUT_MINUTES = 60;
const MAX_CONCURRENT = 4;
const MAX_HISTORY = 32;
const MAX_PROMPT_LENGTH = 16_000;
const MAX_LABEL_LENGTH = 80;
const MAX_REPORT_LENGTH = 12_000;
const DELIVER_RETRY_DELAYS_MS = [1000, 2000, 3000, 5000] as const;
const MAX_DELIVER_WAIT_MS = 5 * 60_000;

export type SubagentSource = "agent" | "schedule";
export type SubagentStatus = "running" | "success" | "error" | "stopped";

export type SubagentRunSnapshot = {
  id: string;
  label: string;
  source: SubagentSource;
  status: SubagentStatus;
  startedAt: string;
  endedAt: string | null;
  artifacts: string[];
  summary: string;
};

type SubagentRunRecord = {
  id: string;
  label: string;
  source: SubagentSource;
  status: SubagentStatus;
  startedAt: number;
  endedAt: number | null;
  artifacts: string[];
  summary: string;
  cancel?: (() => void) | undefined;
  done: Promise<SubagentRunResult>;
};

export type SubagentRunResult = {
  id: string;
  status: SubagentStatus;
  messages: string[];
  artifacts: string[];
};

const subagent_parameters = Type.Object(
  {
    action: Type.Union([Type.Literal("spawn"), Type.Literal("list"), Type.Literal("stop")]),
    id: Type.Optional(Type.String({ minLength: 1 })),
    label: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: MAX_LABEL_LENGTH,
        description: "子任务的简短名称，便于汇报与追踪。",
      }),
    ),
    prompt: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: MAX_PROMPT_LENGTH,
        description: "交给子 Agent 独立执行的完整任务说明与交付要求。",
      }),
    ),
    timeoutMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_TIMEOUT_MINUTES })),
  },
  { additionalProperties: false },
);

/** Subagent 使用内存会话存储，不写入主工程 .lg 的对话表。 */
export function create_memory_agent_store(): AgentChatStorePort {
  let record: AgentChatRecord | null = null;
  let storage: MemoryStorage | null = null;
  return {
    read: async () => record,
    read_batch: async <T>(callback: () => Promise<T>) => callback(),
    create: async (id: string) => {
      record = { id, data: { uploads: [] } };
      storage = new MemoryStorage();
      return { record, storage };
    },
    replace_id: async (current: AgentChatRecord, id: string) => {
      record = {
        id,
        data: { ...current.data, documentKey: current.data.documentKey ?? current.id },
      };
      return record;
    },
    save_upload: async (_id: string, file: AgentFileAttachment) => {
      if (record) record.data.uploads = [...record.data.uploads, file];
    },
    open_storage: async () => {
      storage ??= new MemoryStorage();
      return storage;
    },
    reset: async () => {
      record = null;
      storage = null;
    },
    close: async () => {},
  };
}

/** 将子任务 work/ 中产出的普通文件复制到主会话工作区的 work/subagents/<runId>/ 下。 */
async function collect_subagent_artifacts(
  sourceWorkDir: string,
  targetWorkDir: string,
  runId: string,
): Promise<string[]> {
  if (!fs.exists(sourceWorkDir)) return [];
  // 共享主工作区时产物已在最终 work/ 路径下，无需重复复制到 work/subagents/<runId>/。
  if (fs.to_identity_path(sourceWorkDir) === fs.to_identity_path(targetWorkDir)) return [];
  const artifacts: string[] = [];
  const destinationBase = path.join(targetWorkDir, "subagents", runId);

  const walk = async (currentDir: string, relativePrefix: string): Promise<void> => {
    const entries = await fs.read_dirents_async(currentDir);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const sourcePath = path.join(currentDir, entry.name);
      const nextRelative = relativePrefix ? relativePrefix + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        await walk(sourcePath, nextRelative);
      } else if (entry.isFile()) {
        const destinationPath = path.join(destinationBase, ...nextRelative.split("/"));
        await fs.make_dir_async(path.dirname(destinationPath));
        fs.copy_file_atomic(sourcePath, destinationPath);
        artifacts.push("work/subagents/" + runId + "/" + nextRelative);
      }
    }
  };

  await walk(sourceWorkDir, "");
  return artifacts;
}

/** 将子任务输出中指向原临时 work/ 的路径重写为归档后的 work/subagents/<runId>/ 路径。 */
function rewrite_subagent_artifact_paths(
  text: string,
  runId: string,
  artifacts: readonly string[],
): string {
  if (!text || artifacts.length === 0) return text;
  const prefix = `work/subagents/${runId}/`;
  const relativeMap = new Map<string, string>();
  for (const artifact of artifacts) {
    if (!artifact.startsWith(prefix)) continue;
    const rel = artifact.slice(prefix.length);
    if (!rel) continue;
    relativeMap.set(rel, artifact);
    const encoded = rel.split("/").map(encodeURIComponent).join("/");
    relativeMap.set(encoded, prefix + encoded);
  }
  if (relativeMap.size === 0) return text;

  const rewrite_href = (href: string): string => {
    const suffixIndex = href.search(/[?#]/u);
    const raw = suffixIndex < 0 ? href : href.slice(0, suffixIndex);
    const suffix = suffixIndex < 0 ? "" : href.slice(suffixIndex);
    const normalized = raw.replaceAll("\\", "/");
    if (normalized.startsWith(prefix) || normalized.startsWith("./" + prefix)) return href;
    const workMatch = /^(?:\.\/)?work\/(.+)$/u.exec(normalized);
    if (workMatch) {
      const mapped = relativeMap.get(workMatch[1]!);
      if (mapped) return mapped + suffix;
      try {
        const decoded = decodeURIComponent(workMatch[1]!);
        const mappedDecoded = relativeMap.get(decoded);
        if (mappedDecoded) return mappedDecoded + suffix;
      } catch {
        // 忽略非法百分号编码
      }
    }
    const absoluteWorkMatch = /\/work\/(.+)$/u.exec(normalized);
    if (absoluteWorkMatch) {
      const mapped = relativeMap.get(absoluteWorkMatch[1]!);
      if (mapped) return mapped + suffix;
      try {
        const decoded = decodeURIComponent(absoluteWorkMatch[1]!);
        const mappedDecoded = relativeMap.get(decoded);
        if (mappedDecoded) return mappedDecoded + suffix;
      } catch {
        // 忽略非法百分号编码
      }
    }
    return href;
  };

  // 先重写 Markdown 链接目标（支持可选尖括号与引号标题）。
  let rewritten = text.replace(
    /(!?\[[^\]]*\]\()(<[^>\r\n]+>|(?:[^()\r\n]|\([^()\r\n]*\))+)(\))/gu,
    (_full, open: string, inner: string, close: string) => {
      const trimmed = inner.trim();
      if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
        const href = trimmed.slice(1, -1).trim();
        const next = rewrite_href(href);
        return next === href ? _full : `${open}<${next}>${close}`;
      }
      const titleMatch = /(\s+(?:"[^"]*"|'[^']*')\s*)$/u.exec(trimmed);
      const title = titleMatch ? titleMatch[1]! : "";
      const href = (titleMatch ? trimmed.slice(0, titleMatch.index) : trimmed).trim();
      const next = rewrite_href(href);
      return next === href ? _full : `${open}${next}${title}${close}`;
    },
  );

  // 再重写裸文本中直接出现的 work/<rel>（按长度降序，避免短路径截断长路径）。
  const sortedRels = [...relativeMap.keys()].sort((a, b) => b.length - a.length);
  for (const rel of sortedRels) {
    const escaped = rel.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const target = relativeMap.get(rel)!;
    rewritten = rewritten.replace(
      new RegExp(`(?<![\\w/.-])(?:\\.\\/)?work\\/${escaped}(?![\\w/.-])`, "gu"),
      target,
    );
  }
  return rewritten;
}

function extract_work_links(text: string): string[] {
  const links: string[] = [];
  const seen = new Set<string>();
  const pattern = /!?\[[^\]]*\]\((<[^>\r\n]+>|(?:[^()\r\n]|\([^()\r\n]*\))+)\)/gu;
  for (const match of text.matchAll(pattern)) {
    const raw = match[1]?.trim() ?? "";
    if (!raw) continue;
    const href =
      raw.startsWith("<") && raw.endsWith(">")
        ? raw.slice(1, -1).trim()
        : raw.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/u, "").trim();
    const clean = href.split(/[?#]/u, 1)[0]?.replace(/^\.\//u, "") ?? "";
    if (!clean.startsWith("work/") || clean.endsWith("/") || seen.has(clean)) continue;
    seen.add(clean);
    links.push(clean);
  }
  return links;
}

function format_subagent_report(input: {
  id: string;
  label: string;
  source: SubagentSource;
  status: SubagentStatus;
  messages: string[];
  artifacts: string[];
  error?: string;
}): string {
  const sourceLabel = input.source === "schedule" ? "定时任务" : "子任务";
  const statusLabel =
    input.status === "success" ? "已完成" : input.status === "stopped" ? "已停止" : "执行失败";
  const rawBody =
    input.messages.join("\n\n").trim() ||
    input.error ||
    (input.status === "success" ? "（无正文输出）" : "任务未能完成。");
  const body = rewrite_subagent_artifact_paths(rawBody, input.id, input.artifacts);
  // 截断前提取正文中的 work/ 链接并与归档文件合并，防止超长输出截断末尾交付链接。
  const allArtifacts = [...new Set([...input.artifacts, ...extract_work_links(body)])];
  const clippedBody =
    body.length > MAX_REPORT_LENGTH ? body.slice(0, MAX_REPORT_LENGTH) + "\n…（输出已截断）" : body;
  const lines = [
    `[子任务回执 · ${sourceLabel}]`,
    `任务：${input.label} (ID: ${input.id})`,
    `状态：${statusLabel}`,
  ];
  if (allArtifacts.length > 0) {
    lines.push("交付文件（请使用以下完整路径）：");
    for (const artifact of allArtifacts) {
      const name = artifact.split("/").at(-1) ?? artifact;
      lines.push(`- [${name}](${artifact})`);
    }
  }
  lines.push("执行结果：", clippedBody);
  lines.push(
    "",
    "请根据以上子任务执行结果，用简洁清晰的语言向用户汇报；若包含交付文件，请严格保留上述完整 Markdown 文件链接，方便用户查看或下载。",
  );
  return lines.join("\n");
}

function to_snapshot(run: SubagentRunRecord): SubagentRunSnapshot {
  return {
    id: run.id,
    label: run.label,
    source: run.source,
    status: run.status,
    startedAt: new Date(run.startedAt).toISOString(),
    endedAt: run.endedAt === null ? null : new Date(run.endedAt).toISOString(),
    artifacts: [...run.artifacts],
    summary: run.summary,
  };
}

export interface AgentSubagentManagerOptions {
  services: BackendServices<AgentService>;
  createSubagent: (
    mainProject: OpenProject<AgentService>,
    meta: { runId: string; label: string; source: SubagentSource },
  ) => Promise<AgentService>;
}

/**
 * 统一管理全应用的后台 Subagent（包括主 Agent 派发的子任务和定时任务）。
 * 每个 Subagent 在隔离的内存会话与临时工作区运行，结束后将产物归档并将结果投递回唯一主会话。
 */
export class AgentBackgroundManager {
  private readonly runs = new Map<string, SubagentRunRecord>();
  private disposed = false;

  public constructor(private readonly options: AgentSubagentManagerOptions) {}

  public list(): SubagentRunSnapshot[] {
    return [...this.runs.values()].sort((a, b) => b.startedAt - a.startedAt).map(to_snapshot);
  }

  public stop(id: string): boolean {
    const run = this.runs.get(id);
    if (!run || run.status !== "running") return false;
    run.cancel?.();
    return true;
  }

  /** 启动一个隔离的后台 Subagent；立即返回运行快照，完成后自动将结果投递给主会话。 */
  public spawn(request: {
    label: string;
    prompt: string;
    source: SubagentSource;
    timeoutMs?: number;
  }): { snapshot: SubagentRunSnapshot; done: Promise<SubagentRunResult> } {
    if (this.disposed) {
      throw new AgentToolError({ code: "subagent.unavailable" });
    }
    const activeCount = [...this.runs.values()].filter((r) => r.status === "running").length;
    if (activeCount >= MAX_CONCURRENT) {
      throw new AgentToolError({ code: "subagent.limit" });
    }
    this.prune_history();
    const id = random_id(12);
    const label = request.label.trim().slice(0, MAX_LABEL_LENGTH) || "后台子任务";
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const record: SubagentRunRecord = {
      id,
      label,
      source: request.source,
      status: "running",
      startedAt: Date.now(),
      endedAt: null,
      artifacts: [],
      summary: "",
      done: Promise.resolve({ id, status: "stopped", messages: [], artifacts: [] }),
    };
    record.done = this.execute(record, request.prompt.trim(), timeoutMs);
    this.runs.set(id, record);
    return { snapshot: to_snapshot(record), done: record.done };
  }

  /** 为主 Agent 提供的后台异步任务派发与管理工具（不与上游同步并行 subagent 冲突）。 */
  public tool() {
    return define_agent_tool({
      name: "background_task",
      executionMode: "sequential",
      parameters: subagent_parameters,
      description:
        "派发和管理后台独立运行的子 Agent。action=spawn 传 label 和 prompt（可选 timeoutMinutes，默认 30）立即在后台启动隔离的子任务并返回任务 ID，不会阻塞当前对话；子任务完成后会自动把结果和交付文件回传到主会话并唤醒你向用户汇报。action=list 查看运行中与最近完成的子任务。action=stop 传 id 取消正在运行的子任务。",
      execute: async (rawArgs, _, context) => {
        context.abortSignal?.throwIfAborted();
        if (!Check(subagent_parameters, rawArgs)) {
          throw new AgentToolError({ code: "subagent.invalid_arguments" });
        }
        const args: Static<typeof subagent_parameters> = rawArgs;
        if (args.action === "list") {
          return agent_tool_result({ subagents: this.list() });
        }
        if (args.action === "stop") {
          if (!args.id) throw new AgentToolError({ code: "subagent.invalid_arguments" });
          const stopped = this.stop(args.id);
          if (!stopped) throw new AgentToolError({ code: "subagent.not_found" });
          return agent_tool_result({ id: args.id, stopping: true });
        }
        if (!args.label?.trim() || !args.prompt?.trim()) {
          throw new AgentToolError({ code: "subagent.invalid_arguments" });
        }
        const { snapshot } = this.spawn({
          label: args.label,
          prompt: args.prompt,
          source: "agent",
          ...(args.timeoutMinutes === undefined ? {} : { timeoutMs: args.timeoutMinutes * 60_000 }),
        });
        return agent_tool_result(snapshot);
      },
    });
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    for (const run of this.runs.values()) {
      if (run.status === "running") run.cancel?.();
    }
    await Promise.allSettled([...this.runs.values()].map((run) => run.done));
  }

  private prune_history(): void {
    if (this.runs.size < MAX_HISTORY) return;
    const finished = [...this.runs.values()]
      .filter((r) => r.status !== "running")
      .sort((a, b) => a.startedAt - b.startedAt);
    while (this.runs.size >= MAX_HISTORY && finished.length > 0) {
      const oldest = finished.shift()!;
      this.runs.delete(oldest.id);
    }
  }

  private async execute(
    record: SubagentRunRecord,
    prompt: string,
    timeoutMs: number,
  ): Promise<SubagentRunResult> {
    let subagent: AgentService | null = null;
    let status: SubagentStatus = "error";
    let messages: string[] = [];
    let artifacts: string[] = [];
    let errorMessage: string | undefined;
    try {
      await this.options.services.ensure_main_project();
      const mainProject = this.options.services.find_main_project();
      if (!mainProject || !mainProject.agent) {
        throw new Error("Main session project is unavailable.");
      }
      subagent = await this.options.createSubagent(mainProject, {
        runId: record.id,
        label: record.label,
        source: record.source,
      });
      record.cancel = () => {
        void subagent?.stop();
      };
      const outcome = await subagent.run_subagent_turn(prompt, timeoutMs);
      status =
        outcome.status === "success" || outcome.status === "stopped" ? outcome.status : "error";
      messages = outcome.messages;
      const mainWorkDir = await mainProject.agent.ensure_work_dir();
      artifacts = await collect_subagent_artifacts(outcome.workDir, mainWorkDir, record.id);
    } catch (error) {
      status = this.disposed ? "stopped" : "error";
      errorMessage = error instanceof Error ? error.message : String(error);
      this.options.services.logManager.warning("后台 Subagent 执行失败。", {
        source: "subagent",
        error,
      });
    } finally {
      record.cancel = undefined;
      if (subagent !== null) {
        await subagent.dispose(true).catch((error: unknown) => {
          this.options.services.logManager.warning("后台 Subagent 清理失败。", {
            source: "subagent",
            error,
          });
        });
      }
      record.status = status;
      record.endedAt = Date.now();
      record.artifacts = artifacts;
      record.summary = (messages.at(-1) ?? errorMessage ?? "").slice(0, 300);
    }

    // 应用正在关闭时不再回传唤醒主会话；遇主会话瞬态忙碌或提问阻塞时退避重试，避免静默丢汇报。
    if (!this.disposed) {
      const report = format_subagent_report({
        id: record.id,
        label: record.label,
        source: record.source,
        status,
        messages,
        artifacts,
        ...(errorMessage === undefined ? {} : { error: errorMessage }),
      });
      await this.deliver_report_with_retry(record.id, report);
    }

    return { id: record.id, status, messages, artifacts };
  }

  private async deliver_report_with_retry(runId: string, report: string): Promise<void> {
    const deadline = Date.now() + MAX_DELIVER_WAIT_MS;
    let attempt = 0;
    while (!this.disposed) {
      try {
        await this.options.services.ensure_main_project();
        const mainProject = this.options.services.find_main_project();
        if (mainProject?.agent) {
          await mainProject.agent.deliver_subagent_report(runId, report);
          return;
        }
        throw new Error("Main session agent is unavailable.");
      } catch (error) {
        if (this.disposed || Date.now() >= deadline) {
          this.options.services.logManager.warning("Subagent 结果投递至主会话失败。", {
            source: "subagent",
            error,
          });
          return;
        }
        const waitMs =
          DELIVER_RETRY_DELAYS_MS[Math.min(attempt, DELIVER_RETRY_DELAYS_MS.length - 1)]!;
        attempt += 1;
        await delay(waitMs).catch(() => undefined);
      }
    }
  }
}
