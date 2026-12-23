import { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";

export const en_us_function_settings_page = {
  title: "Function settings",
  agent: {
    memory: "Memory",
    schedules: "Scheduled tasks",
    refresh: "Refresh",
    memoryHint: "Shared across projects on this device and saved automatically. Sent to the model with requests. Do not store secrets.",
    limit: "Shorten the memory before saving.",
    scheduleHint: "Uses local time. Keep the app running.",
    needProject: "Open or save a project before adding a task.",
    empty: "No scheduled tasks",
    running: "Running",
    done: "Completed",
    paused: "Paused",
    enabled: "Enabled",
    daily: "Daily",
    everyMinutes: "Every (min)",
    at: "Once",
    afterMinutes: "Delay (min)",
    interval: "Every {N} min",
    next: "Next run",
    problem: "Last run incomplete",
    resume: "Resume",
    pause: "Pause",
    activate: "Save and enable",
    project: "Project",
    prompt: "Task instructions",
    remove: "Delete this scheduled task?",
  },
  telegram: {
    token: "Bot Token",
    title: "Telegram remote control",
    off: "Off",
    connecting: "Connecting",
    connected: "Connected",
    error: "Connection failed. Check the token, user ID, proxy and system keyring.",
    connect: "Verify and enable",
    test: "Test token",
    disable: "Disable",
    hint: "Create a dedicated bot with @BotFather. Enter only your own numeric user ID. This account can control the local Agent, run tools and read work files. Disabling removes the saved token.",
    user: "Telegram user ID",
  },
  fields: {
    preceding_lines_threshold: {
      title: "Preceding context entries",
      description:
        "Set the number of preceding text entries included as context in each task. This increases token usage. Disabled by default.",
    },
    following_lines_threshold: {
      title: "Following context entries",
      description:
        "Set the number of following text entries included as context in each task. This increases token usage. Disabled by default.",
    },
    request_timeout: {
      title: "Request timeout",
      description:
        "Maximum wait for a model reply, in seconds. The task fails if no reply arrives in time.",
    },
    project_save_mode: {
      title: "Project save location",
      description: "Set the save location for project files when creating a new project",
      options: {
        manual: "Choose every time",
        fixed: "Fixed directory",
        source: "Next to source files",
      },
    },
    translation_save_mode: {
      title: "Translation export location",
      description: "Choose where exported translations are saved",
      options: {
        manual: "Choose every time",
        fixed: "Fixed directory",
        project: "Next to the project file",
      },
    },
    output_folder_open_on_finish: {
      title: "Open the output folder after export",
      description:
        "Automatically open the output folder after translations are successfully exported",
    },
    sound_enable: {
      title: "Application sound effects",
      description: "Enable or mute notification sounds across the entire app. Enabled by default.",
    },
    prompt_enhancement_enable: {
      title: "Batch translation instruction enhancement",
      description:
        "Simulates chain-of-thought to boost instruction following and quality while saving tokens. Enabled by default.",
    },
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "The preceding context entry count must be an integer from 0 to 9999999 …",
    following_lines_threshold_invalid:
      "The following context entry count must be an integer from 0 to 9999999 …",
    request_timeout_invalid: "Request timeout must be a number within the valid range …",
    pick_directory_failed:
      "Directory selection failed. Please choose the fixed save directory again …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
