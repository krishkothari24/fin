import {useState,type FormEvent} from "react";
import {api} from "@/lib/api";
import {encryptCopy} from "@/lib/phone-backup";
import {currentDay} from "@/lib/format";
import type {Workspace} from "@/ios/contract";

export function PhoneCopy({workspace}:{workspace?:Workspace}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const form=event.currentTarget;
    const fields=new FormData(form);
    setError("");
    if(fields.get("password")!==fields.get("confirm")){setError("Enter the same password twice.");return;}
    setBusy(true);
    try{
      const payload=workspace?await workspace.backup():JSON.stringify(await api.post("/local/iphone-sync/workspace"));
      const content=await encryptCopy(payload,String(fields.get("password")));
      if(!form.isConnected)return;
      const name="fin-"+currentDay()+".finphone";
      if(workspace){
        const {ledger}=await import("@/ios/ledger");
        await ledger.shareFile({name,content});
      }else{
        const link=document.createElement("a");
        link.href=URL.createObjectURL(new Blob([content],{type:"application/octet-stream"}));
        link.download=name;
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      }
      form.reset();
    }catch(e){setError(e instanceof Error?e.message:"Couldn’t save your backup.");}
    finally{setBusy(false);}
  }
  return <form onSubmit={save} className="panel grid gap-3 p-4">
    <h2>{workspace?"Encrypted backup":"Transfer to iPhone"}</h2>
    <p>Save your accounts, transactions, notes and settings. Bank credentials stay out of the file. Keep the password separately. Fin cannot recover it.</p>
    {!workspace&&<p>Move the .finphone file to Files on your iPhone. Unlock Fin and open More → Settings → Backup &amp; restore. This creates a separate copy.</p>}
    <label>Backup password<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} placeholder="At least 12 characters" className="input mt-1 w-full"/></label>
    <label>Repeat password<input name="confirm" type="password" autoComplete="new-password" required className="input mt-1 w-full"/></label>
    <button className="primary" disabled={busy}>{busy?"Encrypting…":"Save encrypted copy"}</button>
    {error&&<p role="alert" className="text-danger">{error}</p>}
  </form>
}
