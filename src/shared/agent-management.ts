export const MEMORY_LIMIT = 4096;
export const SCHEDULE_PROMPT_LIMIT = 4000;
export const SCHEDULE_MINUTES_LIMIT = 525600;
export type MemoryDocument = { text:string; version:string };
export type ScheduleItem = {
 id:string; projectName:string; chatId:string; prompt:string; paused:boolean;
 last:string; failures:number; next:string|null; daily:string|null; everyMinutes:number|null;
};
