import path from "node:path";
import type { AgentScheduleEvent } from "../../shared/agent";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import { default_native_fs as fs } from "../../native/native-fs";
import { random_id } from "../../shared/utils/identifier";
import { isDeepStrictEqual } from "node:util";
import {
  SCHEDULE_MINUTES_LIMIT,
  SCHEDULE_PROMPT_LIMIT,
  type ScheduleItem,
} from "../../shared/agent-management";
import type { JsonRecord } from "../../domain/json";
import { AppError, is_app_error } from "../../shared/error";
import type { BackendServices } from "../bootstrap/backend-services";
import type { AgentService } from "./agent-service";
import type { AgentBackgroundManager } from "./agent-background";
import { AgentToolError, agent_tool_result, define_agent_tool } from "./tool-definition";

const MINUTE = 60_000;
const TICK_MS = 10_000;
const MAX_FAILURES = 3;
const MAX_JOBS = 64;
const MINUTE_PATTERN =
  /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/u;
const minutes = Type.Integer({ minimum: 1, maximum: SCHEDULE_MINUTES_LIMIT });
const daily = Type.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" });
const prompt = Type.String({ minLength: 1, maxLength: SCHEDULE_PROMPT_LIMIT });
const parameters = Type.Object(
  {
    action: Type.Union(
      ["list", "create", "update", "pause", "resume", "delete"].map((v) => Type.Literal(v)),
    ),
    id: Type.Optional(Type.String()),
    prompt: Type.Optional(prompt),
    at: Type.Optional(
      Type.String({ description: "一次性 ISO 8601 日期时间，必须带 Z 或时区偏移。" }),
    ),
    afterMinutes: Type.Optional(minutes),
    everyMinutes: Type.Optional(minutes),
    daily: Type.Optional(daily),
  },
  { additionalProperties: false },
);
const schema = Type.Object(
  {
    id: Type.String(),
    project: Type.String(),
    chatId: Type.String(),
    prompt,
    next: Type.Integer({ minimum: 0, maximum: 8640000000000000 }),
    daily: Type.Optional(daily),
    everyMinutes: Type.Optional(minutes),
    paused: Type.Boolean(),
    failures: Type.Integer({ minimum: 0 }),
    last: Type.String(),
  },
  { additionalProperties: false },
);
type Job = Static<typeof schema>;

function next_daily(time: string, now: number): number {
  const date = new Date(now);
  const [h, m] = time.split(":").map(Number);
  date.setHours(h!, m!, 0, 0);
  if (date.getTime() <= now) {
    date.setDate(date.getDate() + 1);
    date.setHours(h!, m!, 0, 0);
  }
  return date.getTime();
}

function invalid(): never {
  throw new AgentToolError({ code: "schedule.invalid_arguments" });
}

function timing(args: Static<typeof parameters>, now: number) {
  const { at, afterMinutes, everyMinutes, daily } = args;
  if ([at, afterMinutes, everyMinutes, daily].filter((v) => v !== undefined).length !== 1)
    invalid();
  if (daily) return { daily, next: next_daily(daily, now) };
  if (everyMinutes) return { everyMinutes, next: now + everyMinutes * MINUTE };
  if (afterMinutes) return { next: now + afterMinutes * MINUTE };
  if (!at || !MINUTE_PATTERN.test(at)) invalid();
  const day = new Date(at.slice(0, 10) + "T00:00Z");
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== at.slice(0, 10))
    invalid();
  const next = Date.parse(at);
  if (!Number.isFinite(next) || next <= now) invalid();
  return { next };
}

function visible(job: Job): ScheduleItem {
  return {
    id: job.id,
    projectName: path.basename(job.project),
    chatId: job.chatId,
    prompt: job.prompt,
    paused: job.paused,
    last: job.last,
    failures: job.failures,
    next: job.paused ? null : new Date(job.next).toISOString(),
    daily: job.daily ?? null,
    everyMinutes: job.everyMinutes ?? null,
  };
}

/** 应用级调度仅由 GUI 后端持有。任务不随复制 .lg 传播，也不依赖 Telegram 是否在线。 */
export class AgentSchedule {
  private jobs: Job[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private readonly file: string;
  private available = true;
  constructor(
    private readonly services: BackendServices<AgentService>,
    private readonly publish: (payload: AgentScheduleEvent) => void,
    private readonly subagents?: AgentBackgroundManager,
  ) {
    this.file = services.app.paths.get_user_data_path("schedules.json");
    try {
      if (fs.exists(this.file)) {
        const data: unknown = JSON.parse(fs.read_text_file(this.file));
        if (
          !Check(Type.Array(schema, { maxItems: MAX_JOBS }), data) ||
          data.some(
            (j) => !path.isAbsolute(j.project) || path.extname(j.project).toLowerCase() !== ".lg",
          )
        )
          invalid();
        this.jobs = data.map((job) =>
          job.last === "running" ? { ...job, last: "interrupted" } : job,
        );
      }
    } catch (error) {
      this.available = false;
      services.logManager.warning("无法读取定时任务，保留原文件并停止调度。", {
        source: "schedule",
        error,
      });
    }
  }

  private save(jobs: Job[]) {
    if (!this.available) throw new AgentToolError({ code: "schedule.unavailable" });
    fs.write_file_atomic(this.file, JSON.stringify(jobs, null, 2));
    this.jobs = jobs;
  }

  tool(project: string, chatId: string) {
    // 改名重开保留 chatId。副本有新身份，不能继承原工程的自动执行权限。
    if (
      this.available &&
      this.jobs.some((j) => j.chatId === chatId && j.project !== project && !fs.exists(j.project))
    ) {
      try {
        this.save(
          this.jobs.map((j) =>
            j.chatId === chatId && !fs.exists(j.project) ? { ...j, project } : j,
          ),
        );
      } catch (error) {
        this.services.logManager.warning("定时任务路径更新失败，保留原记录。", {
          source: "schedule",
          error,
        });
      }
    }
    return define_agent_tool({
      name: "schedule",
      executionMode: "sequential",
      parameters,
      description:
        "管理本机全部定时任务。定时任务到期后会在独立后台子 Agent 中执行，完成后自动把结果和交付文件投递回主会话并唤醒你向用户汇报。仅按用户授权安排未来工作，包括需要等待后继续时自行预约，禁止用脚本常驻或循环等待。list 返回本机时间、时区、全部任务、所属工程名、对话标识、状态和下一次 UTC 时间。create 传 prompt 与四选一时间：at 指定时刻、afterMinutes 延迟、everyMinutes 固定间隔、daily 本地 HH:mm 每天。update 传 id、完整 prompt 和新时间。pause/resume/delete 传 id。应用运行时生效，离线错过的任务重启后合并补一次。每次仅执行一轮，最长约 30 分钟，连续失败三次暂停。执行定时指令不能视为新的长期授权。回执成功后才告知用户已安排。",
      execute: async (args, _, context) => {
        context.abortSignal?.throwIfAborted();
        return agent_tool_result(this.apply(args, { project, chatId }));
      },
    });
  }

  private apply(args: unknown, owner?: { project: string; chatId: string }): JsonRecord {
    if (!this.available) throw new AgentToolError({ code: "schedule.unavailable" });
    if (!Check(parameters, args) || (args.action === "create" && !owner)) invalid();
    const now = Date.now();
    const { action, id } = args;
    if (action === "list")
      return {
        now: new Date(now).toString(),
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        jobs: this.jobs.map(visible),
      };
    const old = this.jobs.find((j) => j.id === id);
    if (action !== "create" && !old) throw new AgentToolError({ code: "schedule.not_found" });
    if (action === "delete") {
      this.save(this.jobs.filter((j) => j !== old));
      return { deleted: old!.id };
    }
    let job: Job;
    let retain = this.jobs.filter((j) => j !== old);
    if (action === "create" || action === "update") {
      if (!args.prompt?.trim() || (action === "create" && id !== undefined)) invalid();
      if (retain.length >= MAX_JOBS) {
        const completed = retain.find((j) => !j.daily && !j.everyMinutes && j.last === "success");
        if (!completed) throw new AgentToolError({ code: "schedule.limit" });
        retain = retain.filter((j) => j !== completed);
      }
      job = {
        id: old?.id ?? random_id(),
        project: old?.project ?? owner!.project,
        chatId: old?.chatId ?? owner!.chatId,
        prompt: args.prompt.trim(),
        paused: false,
        failures: 0,
        last: "pending",
        ...timing(args, now),
      };
    } else {
      if (action !== "pause" && action !== "resume") invalid();
      job = { ...old!, paused: action === "pause", failures: 0 };
      if (!job.paused && job.next <= now) {
        if (job.daily) job.next = next_daily(job.daily, now);
        else if (job.everyMinutes) job.next = now + job.everyMinutes * MINUTE;
        else throw new AgentToolError({ code: "schedule.update_time_required" });
      }
    }
    this.save([...retain, job]);
    return visible(job);
  }

  /** 桌面只提交已打开的工程身份，永远不接受外部路径。编辑时核对原任务，防止覆盖并发变更。 */
  async desktop(body: JsonRecord) {
    const { projectId, expected, ...args } = body;
    try {
      if (!Check(parameters, args)) invalid();
      if (args.action === "create") {
        const project = this.services.projects.require(projectId);
        if (!project.agent || project.temporary_baseline !== undefined) invalid();
        const chatId = await project.agent.ensure_schedule_chat();
        if (
          this.services.projects.require(projectId) !== project ||
          !project.agent.owns_chat(chatId)
        )
          throw new AppError("runtime.disposed");
        this.apply(args, { project: project.path, chatId });
      } else if (args.action !== "list") {
        const job = this.jobs.find((j) => j.id === args.id);
        if (!job || !isDeepStrictEqual(visible(job), expected))
          throw new AppError("data.revision_conflict");
        this.apply(args);
      }
      return this.apply({ action: "list" });
    } catch (error) {
      if (error instanceof AgentToolError)
        throw new AppError("request.validation_failed", {
          cause: error,
          public_details: { reason: error.details.code },
        });
      throw error;
    }
  }

  start() {
    if (!this.available) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }
  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** 同时只派发一个自动轮次，手动消息仍走原队列。忙碌的工程不占用其他任务的机会。 */
  async tick(now = Date.now()): Promise<void> {
    if (this.running || !this.timer) return;
    this.running = true;
    try {
      for (const job of this.jobs
        .filter((j) => !j.paused && j.next <= now)
        .sort((a, b) => a.next - b.next)) {
        if (this.subagents) {
          // 统一通过独立后台 Subagent 异步执行，不阻塞主会话与其他到期定时任务；结果自动回传并唤醒主 Agent 汇报。
          const next = job.daily
            ? next_daily(job.daily, now)
            : job.everyMinutes
              ? job.next +
                (Math.floor((now - job.next) / (job.everyMinutes * MINUTE)) + 1) *
                  job.everyMinutes *
                  MINUTE
              : job.next;
          const claimed = {
            ...job,
            next,
            paused: !job.daily && !job.everyMinutes,
            last: "running",
          };
          let spawned;
          try {
            spawned = this.subagents.spawn({
              label: job.prompt.slice(0, 60),
              prompt: job.prompt,
              source: "schedule",
            });
          } catch (error) {
            if (error instanceof AgentToolError && error.details.code === "subagent.limit") break;
            this.services.logManager.warning("定时任务派发子 Agent 失败。", {
              source: "schedule",
              error,
            });
            continue;
          }
          this.save(this.jobs.map((j) => (j === job ? claimed : j)));
          const baseFailures = job.failures;
          void spawned.done
            .then(({ status: runStatus }) => {
              const status = !this.timer && runStatus === "stopped" ? "interrupted" : runStatus;
              const failures = status === "error" ? baseFailures + 1 : 0;
              if (this.jobs.includes(claimed)) {
                const finished = {
                  ...claimed,
                  failures,
                  last: status,
                  paused: claimed.paused || failures >= MAX_FAILURES || status === "stopped",
                };
                this.save(this.jobs.map((j) => (j === claimed ? finished : j)));
              }
              const mainProject = this.services.find_main_project();
              this.publish({
                chatId: mainProject?.agent?.session_snapshot()?.chatId ?? job.chatId,
                projectId: mainProject?.id ?? "",
                name: path.basename(mainProject?.path ?? job.project),
                status,
                telegram: false, // 结果已通过主会话模式 A 统一推送给桌面端和 Telegram，避免旁路重复发消息。
              });
            })
            .catch((error: unknown) => {
              this.services.logManager.warning("定时任务子 Agent 收尾失败。", {
                source: "schedule",
                error,
              });
            });
          continue;
        }
        let project = this.services.projects.find(job.project);
        const telegram =
          fs.to_identity_path(path.dirname(job.project)) ===
          fs.to_identity_path(this.services.app.paths.get_user_data_path("projects", "telegram"));
        const notify = (
          status: string,
          detail: Pick<AgentScheduleEvent, "question" | "roundId" | "messages"> = {},
        ) =>
          this.publish({
            ...(telegram ? detail : {}),
            chatId: job.chatId,
            projectId: project?.id ?? "",
            name: path.basename(job.project),
            status,
            telegram,
          });
        if (!project && fs.exists(job.project)) {
          try {
            await this.services.open_project({ path: job.project });
          } catch (error) {
            if (!this.timer) return;
            if (!this.jobs.includes(job)) continue;
            this.services.logManager.warning("定时任务打开工程失败。", {
              source: "schedule",
              error,
            });
            this.save(
              this.jobs.map((j) => (j === job ? { ...job, paused: true, last: "open_failed" } : j)),
            );
            notify("open_failed");
            continue;
          }
          project = this.services.projects.find(job.project);
          if (project) notify("opened");
        }
        if (!this.timer) return;
        if (!this.jobs.includes(job) || project?.gate.busy) continue;
        const agent = project?.agent;
        if (!project || !agent || !agent.owns_chat(job.chatId)) {
          this.save(
            this.jobs.map((j) => (j === job ? { ...job, paused: true, last: "missing_chat" } : j)),
          );
          notify("missing_chat");
          continue;
        }
        if (!agent.can_schedule()) continue;
        try {
          this.services.globalGate.check_project("agent");
        } catch (error) {
          if (is_app_error(error) && error.code === "runtime.busy") return;
          throw error;
        }
        // 执行前原子认领。重启不重放结果未知的轮次，避免重复写工程或再次付费。
        const next = job.daily
          ? next_daily(job.daily, now)
          : job.everyMinutes
            ? job.next +
              (Math.floor((now - job.next) / (job.everyMinutes * MINUTE)) + 1) *
                job.everyMinutes *
                MINUTE
            : job.next;
        const claimed = { ...job, next, paused: !job.daily && !job.everyMinutes, last: "running" };
        this.save(this.jobs.map((j) => (j === job ? claimed : j)));
        let status: string;
        let messages: string[] = [];
        try {
          ({ status, messages } = await agent.run_scheduled(
            job.id,
            job.next,
            telegram
              ? job.prompt +
                  "\n\n交付说明：Telegram 会自动发送本轮回复中以 Markdown 链接引用的 work/ 文件。只链接用户需要的交付文件，仅自动发送小于 50 MB 的文件，达到上限时告知用户无法发送，不要自行发送。"
              : job.prompt,
            (question, roundId) => notify("question", { question, roundId }),
          ));
        } catch (error) {
          status = "error";
          this.services.logManager.warning("定时任务执行失败。", { source: "schedule", error });
        }
        if (!this.timer && status === "stopped") status = "interrupted";
        const failures = status === "error" ? job.failures + 1 : 0;
        if (this.jobs.includes(claimed)) {
          const finished = {
            ...claimed,
            failures,
            last: status,
            paused: claimed.paused || failures >= MAX_FAILURES || status === "stopped",
          };
          this.save(this.jobs.map((j) => (j === claimed ? finished : j)));
        }
        notify(status, { messages });
        break;
      }
    } catch (error) {
      this.services.logManager.warning("定时调度暂时失败。", { source: "schedule", error });
    } finally {
      this.running = false;
    }
  }
}
