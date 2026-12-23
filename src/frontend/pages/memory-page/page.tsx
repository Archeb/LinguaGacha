import { useCallback, useEffect, type JSX } from "react";
import { MEMORY_LIMIT, type MemoryDocument } from "@shared/agent-management";
import { api_fetch } from "@frontend/app/desktop/desktop-api";
import { useI18n } from "@frontend/app/locale/locale-context";
import { usePageLeave } from "@frontend/app/navigation/page-leave-context";
import { useAutosaveDocument } from "@frontend/features/document-editor/use-autosave-document";
import { DocumentEditorToolbar } from "@frontend/features/document-editor/document-editor-toolbar";
import { AppEditor } from "@frontend/widgets/app-editor/app-editor";
import { Card } from "@frontend/widgets/card/card";
import { AppButton } from "@frontend/widgets/app-button";
import { AppContentState } from "@frontend/widgets/app-content-state";

export function MemoryPage():JSX.Element{
 const {t}=useI18n();
 const {register_before_leave,leaving}=usePageLeave();
 const {state,current,update,flush,report,edit,compose,dirty}=useAutosaveDocument<MemoryDocument>({
   locked:false,
   read_text:file=>file.text,
   can_save:(_,draft)=>draft.length<=MEMORY_LIMIT,
   save:(file,text)=>api_fetch("/api/agent/memory/save",{version:file.version,text})
 });
 const reload=useCallback(async(signal?:AbortSignal)=>{
   update({loading:true});
   try{
     const file=await api_fetch<MemoryDocument>("/api/agent/memory/read",{},signal);
     if(!signal?.aborted)update({file,draft:file.text,save_failure:null,reset_count:current.current.reset_count+1});
   }catch(error){if(!signal?.aborted)report(error,"load_failed");}
   finally{if(!signal?.aborted)update({loading:false});}
 },[current,update,report]);
 useEffect(()=>{
   const controller=new AbortController();
   void reload(controller.signal);
   return ()=>controller.abort();
 },[reload]);
 useEffect(()=>register_before_leave(flush),[register_before_leave,flush]);
 const locked=state.loading||leaving;
 const over=state.draft.length>MEMORY_LIMIT;
 return <section className="document-editor" onCompositionStart={()=>compose(true)} onCompositionEnd={()=>compose(false)}
 onKeyDown={event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="s"){event.preventDefault();if(!locked)void flush();}}}>
 <DocumentEditorToolbar path={["MEMORY.md"]} busy={locked} locked={locked}
 status={!state.file?null:state.save_failure==="conflict"?"conflict":state.save_failure?"save_failed":dirty||state.saving?"modified":"saved"}
 recovery={<div className="document-editor__recovery">
 <span className={over?"text-destructive":"text-muted-foreground"}>{state.draft.length} / {MEMORY_LIMIT}</span>
 <AppButton size="sm" variant="ghost" disabled={locked||state.saving} onClick={()=>void reload()}>{t(dirty?"knowledge_page.editor.discard":"function_settings_page.agent.refresh")}</AppButton>
 {state.save_failure==="failed"&&<AppButton size="sm" variant="outline" onClick={()=>void flush()}>{t("app.action.retry")}</AppButton>}
 </div>}/>
 <p className={over?"text-destructive":"text-muted-foreground"} role="status">{t(over?"function_settings_page.agent.limit":"function_settings_page.agent.memoryHint")}</p>
 {state.file?<Card className="document-editor__content">
  <AppEditor key={state.reset_count} class_name="document-editor__text" aria_label="MEMORY.md" syntax="markdown" read_only={locked} indent_with_tab value={state.draft} on_change={edit}/>
 </Card>:<AppContentState status={state.loading?"loading":"error"} on_retry={()=>void reload()}/>}
 </section>;
}
