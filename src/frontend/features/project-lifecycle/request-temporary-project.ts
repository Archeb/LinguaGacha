import type { ProjectLanguageSettings } from "@domain/project-settings";
import { api_fetch } from "@frontend/app/desktop/desktop-api";
import { read_project_language_preference } from "@frontend/features/project-language/project-language-preference";
import type { ProjectLoadPayload } from "./use-project-load";

/** 显式创建使用弹窗草稿，零工程时静默创建沿用本机偏好。 */
export function request_temporary_project(
  languages: ProjectLanguageSettings = read_project_language_preference(),
): Promise<ProjectLoadPayload> {
  return api_fetch("/api/session/project/create-temporary", { languages });
}

/** 启动与空会话时统一连接到全应用唯一主会话工程。 */
export function request_main_project(
  languages: ProjectLanguageSettings = read_project_language_preference(),
): Promise<ProjectLoadPayload> {
  return api_fetch("/api/session/project/main", { languages });
}
