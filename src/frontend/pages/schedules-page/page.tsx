import { useCallback,useEffect,useRef,useState,type JSX } from "react";
import { Plus,RefreshCw,CalendarClock } from "lucide-react";
import { SCHEDULE_MINUTES_LIMIT,SCHEDULE_PROMPT_LIMIT,type ScheduleItem } from "@shared/agent-management";
import { format_local_timestamp } from "@shared/utils/format-local-timestamp";
import { api_fetch, DesktopApiError } from "@frontend/app/desktop/desktop-api";
import { push_error_toast } from "@frontend/app/feedback/desktop-toast";
import { useDesktopState } from "@frontend/app/state/use-desktop-state";
import { useI18n } from "@frontend/app/locale/locale-context";
import { AppButton } from "@frontend/widgets/app-button";
import { AppContentState } from "@frontend/widgets/app-content-state";
import { AppConfirmDialog } from "@frontend/widgets/app-alert-dialog";
import { AppPageDialog } from "@frontend/widgets/app-page-dialog";
import { CommandBar } from "@frontend/widgets/command-bar/command-bar";
import { Input } from "@frontend/widgets/input";
import { Textarea } from "@frontend/widgets/textarea";
import { Select,SelectContent,SelectGroup,SelectItem,SelectTrigger,SelectValue } from "@frontend/widgets/select";
import { SegmentedToggle } from "@frontend/widgets/segmented-toggle";
import { SettingCardRow } from "@frontend/widgets/setting-card-row/setting-card-row";

const REFRESH_MS=10000;
const modes=["daily","everyMinutes","at","afterMinutes"] as const;
type Mode=typeof modes[number];
type Draft={job:ScheduleItem|null;projectId:string;prompt:string;mode:Mode;daily:string;at:string;everyMinutes:string;afterMinutes:string};
const endpoint="/api/agent/schedule";

export function SchedulesPage():JSX.Element{
 const {t}=useI18n();
 const {open_projects,active_project}=useDesktopState();
 const projects=open_projects.filter(p=>!p.snapshot.temporary).map(p=>({value:p.snapshot.projectId,label:p.snapshot.name}));
 const [jobs,set_jobs]=useState<ScheduleItem[]|null>(null);
 const [failed,set_failed]=useState(false);
 const [busy,set_busy]=useState(false);
 const [draft,set_draft]=useState<Draft|null>(null);
 const [deleting,set_deleting]=useState<ScheduleItem|null>(null);
 const sequence=useRef(0);
 const reload=useCallback(async()=>{
   const id=++sequence.current;
   try{
     const result=await api_fetch<{jobs:ScheduleItem[]}>(endpoint,{action:"list"});
     if(sequence.current===id){set_jobs(result.jobs);set_failed(false);}
   }catch(error){
     if(sequence.current===id){
        set_failed(true);
        push_error_toast(t("app.feedback.load_failed"),error);
     }
   }
 },[t]);
 useEffect(()=>{
   void reload();
   return ()=>{sequence.current++;};
 },[reload]);
 useEffect(()=>{
   if(busy||failed||draft||deleting)return;
   const timer=window.setInterval(()=>void reload(),REFRESH_MS);
   return ()=>window.clearInterval(timer);
 },[busy,failed,draft,deleting,reload]);
 async function change(action:string,job:ScheduleItem|null,fields:Record<string,unknown>={}){
   const id=++sequence.current;
   set_busy(true);
   try{
     const result=await api_fetch<{jobs:ScheduleItem[]}>(endpoint,{action,...(job?{id:job.id,expected:job}:{}),...fields});
     if(id!==sequence.current)return;
     set_jobs(result.jobs);set_failed(false);set_draft(null);set_deleting(null);
   }catch(error){
     if(id!==sequence.current)return;
     push_error_toast(t("app.feedback.save_failed"),error);
     if(error instanceof DesktopApiError && error.code==="data.revision_conflict"){
       set_deleting(null);
       void reload();
     }
   }finally{set_busy(false);}
 }
 function edit(job:ScheduleItem|null){
   const project=projects.find(p=>p.value===active_project?.snapshot.projectId)??projects[0];
   set_draft({job,projectId:project?.value??"",prompt:job?.prompt??"",mode:job?job.daily?"daily":job.everyMinutes?"everyMinutes":"at":"daily",
     daily:job?.daily??"08:00",everyMinutes:String(job?.everyMinutes??60),afterMinutes:"30",
     at:job?.next?format_local_timestamp(job.next)!.slice(0,16).replace(" ","T"):""});
 }
 const time=draft?.[draft.mode]??"";
 const valid=!!draft && !!draft.prompt.trim() && draft.prompt.length<=SCHEDULE_PROMPT_LIMIT &&
   (!!draft.job||projects.some(p=>p.value===draft.projectId)) && (draft.mode==="daily"?!!time:draft.mode==="at"?Date.parse(time)>Date.now():Number.isInteger(Number(time))&&Number(time)>0&&Number(time)<=SCHEDULE_MINUTES_LIMIT);
 const menu= <CommandBar actions={<>
 <AppButton disabled={busy||!projects.length||!jobs} onClick={()=>edit(null)}><Plus/>{t("app.action.add")}</AppButton>
 <AppButton variant="ghost" disabled={busy} onClick={()=>void reload()}><RefreshCw/>{t("function_settings_page.agent.refresh")}</AppButton>
 </>} hint={t(projects.length?"function_settings_page.agent.scheduleHint":"function_settings_page.agent.needProject")}/>;
 return <section className="page-shell page-shell--full flex flex-col gap-2">
 {menu}
 {!jobs?<AppContentState status={failed?"error":"loading"} on_retry={()=>void reload()}/>:!jobs.length?
 <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground"><CalendarClock size={32}/>{t("function_settings_page.agent.empty")}</div>:
 jobs.map(job=>{
 const recurring=!!job.daily||!!job.everyMinutes;
 const running=job.last==="running";
 const done=!recurring&&job.last==="success";
 const status=running?"running":done?"done":job.paused?"paused":"enabled";
 const period=job.daily?t("function_settings_page.agent.daily")+" "+job.daily:job.everyMinutes?t("function_settings_page.agent.interval",{N:String(job.everyMinutes)}):t("function_settings_page.agent.at");
 const issue=["missing_chat","open_failed","error","interrupted","stopped"].includes(job.last);
 return <SettingCardRow key={job.id} action_width="content" title={job.projectName+" · "+period}
 description={<span className="flex min-w-0 flex-col gap-1">
 <span className="line-clamp-2 whitespace-pre-wrap text-foreground">{job.prompt}</span>
 <span>{t(`function_settings_page.agent.${status}`)}{job.next?" · "+t("function_settings_page.agent.next")+" "+format_local_timestamp(job.next):""}
 {issue&&<span className="text-destructive"> · {t("function_settings_page.agent.problem")} ({job.last})</span>}</span>
 </span>}
 action={<div className="flex flex-wrap justify-end gap-1">
 {recurring||!job.paused?<AppButton size="sm" variant="outline" disabled={busy||running} onClick={()=>void change(job.paused?"resume":"pause",job)}>{t(job.paused?"function_settings_page.agent.resume":"function_settings_page.agent.pause")}</AppButton>:null}
 <AppButton size="sm" variant="ghost" disabled={busy||running} onClick={()=>edit(job)}>{t("app.action.edit")}</AppButton>
 <AppButton size="sm" variant="ghost" className="text-destructive" disabled={busy||running} onClick={()=>set_deleting(job)}>{t("app.action.delete")}</AppButton>
 </div>}/>;
 })}
 {draft&&<AppPageDialog open size="sm" submitting={busy} dismissBehavior="escape-only" onClose={()=>set_draft(null)}
 primaryAction={{label:t("function_settings_page.agent.activate"),shortcut:"save",disabled:!valid,onSelect:async()=>{
  if(!valid)return;
  const value=draft.mode==="at"?new Date(time).toISOString():draft.mode==="daily"?time:Number(time);
  await change(draft.job?"update":"create",draft.job,{...(!draft.job?{projectId:draft.projectId}:{}),prompt:draft.prompt,[draft.mode]:value});
 }}}>
 <div className="flex flex-col gap-4">
 <strong>{t("function_settings_page.agent.schedules")} · {t(draft.job?"app.action.edit":"app.action.add")}</strong>
 {draft.job?<span>{draft.job.projectName}</span>:<div><span>{t("function_settings_page.agent.project")}</span><Select items={projects} value={draft.projectId} disabled={busy} onValueChange={value=>{if(value)set_draft({...draft,projectId:value});}}>
 <SelectTrigger aria-label={t("function_settings_page.agent.project")}><SelectValue/></SelectTrigger>
 <SelectContent><SelectGroup>{projects.map(p=><SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectGroup></SelectContent></Select></div>}
 <label>{t("function_settings_page.agent.prompt")}
 <Textarea disabled={busy} value={draft.prompt} maxLength={SCHEDULE_PROMPT_LIMIT} onChange={e=>set_draft({...draft,prompt:e.target.value})}/></label>
 <SegmentedToggle stretch disabled={busy} aria_label={t("function_settings_page.agent.schedules")} options={modes.map(value=>({value,label:t(`function_settings_page.agent.${value}`)}))} value={draft.mode} on_value_change={mode=>set_draft({...draft,mode})}/>
 <label>{t(`function_settings_page.agent.${draft.mode}`)}
 <Input key={draft.mode} type={draft.mode==="daily"?"time":draft.mode==="at"?"datetime-local":"number"} disabled={busy} value={time} onChange={e=>set_draft({...draft,[draft.mode]:e.target.value})}/></label>
 <span className="text-muted-foreground">{t("function_settings_page.agent.scheduleHint")}</span>
 </div></AppPageDialog>}
 <AppConfirmDialog open={!!deleting} submitting={busy} description={<>{t("function_settings_page.agent.remove")}<span className="block line-clamp-3 break-words">{deleting?.projectName} · {deleting?.prompt}</span></>} onClose={()=>set_deleting(null)} onConfirm={()=>deleting?change("delete",deleting):undefined}/>
 </section>;
}
