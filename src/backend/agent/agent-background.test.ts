import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AgentBackgroundManager } from "./agent-background";
import type { AgentService } from "./agent-service";
import type { BackendServices, OpenProject } from "../bootstrap/backend-services";

const tempDirs: string[] = [];

function create_temp_dir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

it("spawn 执行独立子任务、归档 work/ 产物并按模式 A 投递回执到主会话", async () => {
  const mainWorkDir = create_temp_dir("lg-subagent-main-");
  const subWorkDir = create_temp_dir("lg-subagent-work-");
  fs.mkdirSync(path.join(subWorkDir, "robot-watch"), { recursive: true });
  fs.writeFileSync(path.join(subWorkDir, "robot-watch", "4425563.html"), "<html>ok</html>");

  const delivered: { runId: string; text: string }[] = [];
  const mainProject = {
    id: "main-1",
    path: path.join(mainWorkDir, "main.lg"),
    agent: {
      ensure_work_dir: vi.fn(async () => mainWorkDir),
      deliver_subagent_report: vi.fn(async (runId: string, text: string) => {
        delivered.push({ runId, text });
      }),
    } as unknown as AgentService,
  } as unknown as OpenProject<AgentService>;

  const services = {
    ensure_main_project: vi.fn(async () => ({})),
    find_main_project: vi.fn(() => mainProject),
    logManager: { warning: vi.fn() },
  } as unknown as BackendServices<AgentService>;

  const disposeSpy = vi.fn(async () => {});
  const manager = new AgentBackgroundManager({
    services,
    createSubagent: async () =>
      ({
        run_subagent_turn: async () => ({
          status: "success",
          messages: [
            "已完成后台检查，详见 [结果](work/robot-watch/4425563.html) 与 `./work/robot-watch/4425563.html`。",
          ],
          workDir: subWorkDir,
        }),
        stop: async () => ({}),
        dispose: disposeSpy,
      }) as unknown as AgentService,
  });

  const { snapshot, done } = manager.spawn({
    label: "每日巡检",
    prompt: "检查项目状态",
    source: "schedule",
  });
  expect(snapshot.status).toBe("running");

  const result = await done;
  expect(result.status).toBe("success");
  const expectedArtifact = `work/subagents/${snapshot.id}/robot-watch/4425563.html`;
  expect(result.artifacts).toEqual([expectedArtifact]);
  expect(disposeSpy).toHaveBeenCalledWith(true);

  const archived = path.join(mainWorkDir, "subagents", snapshot.id, "robot-watch", "4425563.html");
  expect(fs.readFileSync(archived, "utf8")).toBe("<html>ok</html>");

  expect(delivered).toHaveLength(1);
  expect(delivered[0]!.runId).toBe(snapshot.id);
  expect(delivered[0]!.text).toContain("定时任务");
  expect(delivered[0]!.text).toContain("每日巡检");
  expect(delivered[0]!.text).toContain(`[4425563.html](${expectedArtifact})`);
  expect(delivered[0]!.text).toContain(`[结果](${expectedArtifact})`);
  expect(delivered[0]!.text).not.toContain("(work/robot-watch/4425563.html)");
  expect(delivered[0]!.text).not.toContain("`./work/robot-watch/4425563.html`");
});

it("subagent 工具支持 spawn、list 和 stop", async () => {
  const mainWorkDir = create_temp_dir("lg-subagent-tool-");
  const subWorkDir = create_temp_dir("lg-subagent-tool-work-");
  const gate = Promise.withResolvers<void>();
  const stopSpy = vi.fn(async () => {
    gate.resolve();
  });

  const mainProject = {
    id: "main-1",
    path: path.join(mainWorkDir, "main.lg"),
    agent: {
      ensure_work_dir: vi.fn(async () => mainWorkDir),
      deliver_subagent_report: vi.fn(async () => {}),
    } as unknown as AgentService,
  } as unknown as OpenProject<AgentService>;

  const services = {
    ensure_main_project: vi.fn(async () => ({})),
    find_main_project: vi.fn(() => mainProject),
    logManager: { warning: vi.fn() },
  } as unknown as BackendServices<AgentService>;

  const manager = new AgentBackgroundManager({
    services,
    createSubagent: async () =>
      ({
        run_subagent_turn: async () => {
          await gate.promise;
          return { status: "stopped", messages: [], workDir: subWorkDir };
        },
        stop: stopSpy,
        dispose: async () => {},
      }) as unknown as AgentService,
  });

  const tool = manager.tool();
  const context = {
    abortSignal: new AbortController().signal,
  } as Parameters<typeof tool.execute>[2];
  const api = {} as Parameters<typeof tool.execute>[1];
  const spawned = await tool.execute(
    { action: "spawn", label: "资料整理", prompt: "整理术语表" },
    api,
    context,
  );
  const spawnedDetails = spawned.details as { id: string; status: string };
  expect(spawnedDetails.status).toBe("running");

  const listed = await tool.execute({ action: "list" }, api, context);
  expect((listed.details as { subagents: { id: string }[] }).subagents[0]!.id).toBe(
    spawnedDetails.id,
  );

  await tool.execute({ action: "stop", id: spawnedDetails.id }, api, context);
  await vi.waitFor(() => expect(stopSpy).toHaveBeenCalledTimes(1));
  await manager.dispose();
});

it("共享主工作区时不重复复制到 work/subagents/ 并保留原始 work/ 链接", async () => {
  const sharedWorkDir = create_temp_dir("lg-subagent-shared-");
  fs.mkdirSync(path.join(sharedWorkDir, "robot-watch"), { recursive: true });
  fs.writeFileSync(path.join(sharedWorkDir, "robot-watch", "4425563.html"), "<html>ok</html>");

  const delivered: string[] = [];
  const mainProject = {
    id: "main-1",
    path: path.join(sharedWorkDir, "main.lg"),
    agent: {
      ensure_work_dir: vi.fn(async () => sharedWorkDir),
      deliver_subagent_report: vi.fn(async (_runId: string, text: string) => {
        delivered.push(text);
      }),
    } as unknown as AgentService,
  } as unknown as OpenProject<AgentService>;

  const services = {
    ensure_main_project: vi.fn(async () => ({})),
    find_main_project: vi.fn(() => mainProject),
    logManager: { warning: vi.fn() },
  } as unknown as BackendServices<AgentService>;

  const manager = new AgentBackgroundManager({
    services,
    createSubagent: async () =>
      ({
        run_subagent_turn: async () => ({
          status: "success",
          messages: ["已完成：[结果](work/robot-watch/4425563.html)"],
          workDir: sharedWorkDir,
        }),
        stop: async () => ({}),
        dispose: async () => {},
      }) as unknown as AgentService,
  });

  const { done } = manager.spawn({ label: "共享巡检", prompt: "执行", source: "schedule" });
  const result = await done;
  expect(result.artifacts).toEqual([]);
  expect(fs.existsSync(path.join(sharedWorkDir, "subagents"))).toBe(false);
  expect(delivered[0]).toContain("[结果](work/robot-watch/4425563.html)");
});

it("主会话瞬态繁忙时自动重试投递回执，且超长输出截断前保留末尾 work/ 交付链接", async () => {
  vi.useFakeTimers();
  try {
    const sharedWorkDir = create_temp_dir("lg-subagent-retry-");
    let attempts = 0;
    const delivered: string[] = [];
    const mainProject = {
      id: "main-1",
      path: path.join(sharedWorkDir, "main.lg"),
      agent: {
        ensure_work_dir: vi.fn(async () => sharedWorkDir),
        deliver_subagent_report: vi.fn(async (_runId: string, text: string) => {
          attempts += 1;
          if (attempts < 3) throw new Error("runtime.busy");
          delivered.push(text);
        }),
      } as unknown as AgentService,
    } as unknown as OpenProject<AgentService>;

    const services = {
      ensure_main_project: vi.fn(async () => ({})),
      find_main_project: vi.fn(() => mainProject),
      logManager: { warning: vi.fn() },
    } as unknown as BackendServices<AgentService>;

    const longBody =
      "正文".repeat(7000) + "\n最终产物：[合集](work/pixiv-watch/daily/2026-12-24.html)";
    const manager = new AgentBackgroundManager({
      services,
      createSubagent: async () =>
        ({
          run_subagent_turn: async () => ({
            status: "success",
            messages: [longBody],
            workDir: sharedWorkDir,
          }),
          stop: async () => ({}),
          dispose: async () => {},
        }) as unknown as AgentService,
    });

    const { done } = manager.spawn({ label: "超长报告", prompt: "执行", source: "agent" });
    await vi.advanceTimersByTimeAsync(5000);
    await done;

    expect(attempts).toBe(3);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toContain("…（输出已截断）");
    expect(delivered[0]).toContain("[2026-12-24.html](work/pixiv-watch/daily/2026-12-24.html)");
  } finally {
    vi.useRealTimers();
  }
});
