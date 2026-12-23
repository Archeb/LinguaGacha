import { NotebookPen,CalendarClock,Boxes, SlidersHorizontal, Sparkles, ToolCase } from "lucide-react";
import type { NavigationGroup, RouteId } from "./types";

export const DEFAULT_ROUTE_ID: RouteId = "agent";
export const GLOBAL_ROUTE_IDS = new Set<RouteId>([
  "model",
  "function-settings",
  "memory",
  "schedules",
  "skills",
  "toolbox",
  "game-font",
  "translation-transfer",
]);

export const NAVIGATION_GROUPS: NavigationGroup[] = [
  {
    id: "configuration",
    items: [
      { id: "model", icon: Boxes, title_key: "model_page.title" },
      {
        id: "function-settings",
        icon: SlidersHorizontal,
        title_key: "function_settings_page.title",
      },
    ],
  },
  {
    id: "tools",
    items: [
      {id:"memory",icon:NotebookPen,title_key:"function_settings_page.agent.memory"},
      {id:"schedules",icon:CalendarClock,title_key:"function_settings_page.agent.schedules"},
      { id: "skills", icon: Sparkles, title_key: "app.workspace.skills" },
      { id: "toolbox", icon: ToolCase, title_key: "toolbox_page.title" },
    ],
  },
];
