import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Welcome } from "./welcome";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AuthContext } from "@/hooks/use-auth";
import { ToastProvider } from "@/providers/toast-provider";
import { setDeviceRequest } from "@/lib/api";
import { useBankSync } from "./use-bank-sync";
import Fin from "@/App";
import { ledger, personalBridge, workspaceError, type Unlock } from "./ledger";
import type { Workspace, DeviceBridge } from "./contract";
import { DeviceContext } from "./context";

type Session = { workspace: Workspace; bridge: DeviceBridge|null; identity?: Unlock; client: QueryClient };

function DeviceWorkspace({ session, signOutAccount }: { session:Session; signOutAccount:()=>Promise<void> }) {
  const bank=useBankSync(session.workspace,session.bridge);
  const availability = useQuery({
    queryKey: ["ask-fin", "availability"],
    enabled: Capacitor.getPlatform() === "ios",
    queryFn: async () => (await ledger.askStatus()).status,
    staleTime: 0,
  });
  const questionModel = availability.data ?? "unavailable";
  const erase=async()=>{
    if(!session.identity)throw Error("Unlock your accounts first.");
    await ledger.resetWorkspace({unlockID:session.identity.unlockID});
  };
  return <DeviceContext.Provider value={{workspace:session.workspace,personal:!!session.identity,questionModel,bank,signOutAccount,erase}}>
    <ToastProvider><Fin /></ToastProvider>
  </DeviceContext.Provider>;
}

export function App() {
  const [session,setSession]=useState<Session>();
  const active=useRef<Session|undefined>(undefined);
  const generation=useRef(0);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [signedIn,setSignedIn]=useState<boolean>();
  const native=Capacitor.getPlatform()==="ios";
  const clear=useCallback(()=>{
    generation.current++;
    setDeviceRequest();
    active.current?.workspace.close();
    active.current?.client.clear();
    active.current=undefined;
    setSession(undefined);
    setBusy("");
  },[]);
  const checkLogin=useCallback(async()=>{
    const current=generation.current;
    try {
      const result=await ledger.loginStatus();
      if(current===generation.current)setSignedIn(result.signedIn);
    } catch(e) {
      if(current===generation.current){setSignedIn(undefined);setError(workspaceError(e));}
    }
  },[]);
  useEffect(()=>{
    if(!native)return;
    const initialCheck=window.setTimeout(()=>void checkLogin(),0);
    const listener=ledger.addListener("locked",()=>{clear();void checkLogin()});
    return ()=>{window.clearTimeout(initialCheck);void listener.then(l=>l.remove())};
  },[native,clear,checkLogin]);

  useEffect(()=>{
    const unlockID=session?.identity?.unlockID;
    if(!unlockID)return;
    let last=0;
    const touch=()=>{
      if(Date.now()-last<10000)return;
      last=Date.now();
      void ledger.touch({unlockID}).catch(()=>{if(active.current===session)clear()});
    };
    document.addEventListener("pointerdown",touch);
    document.addEventListener("keydown",touch);
    return ()=>{
      document.removeEventListener("pointerdown",touch);
      document.removeEventListener("keydown",touch);
    };
  },[session,clear]);

  async function open(mode:"google"|"unlock"|"sample"){
    if(busy)return;
    const current=++generation.current;
    setBusy(mode==="google"?"Signing in…":mode==="sample"?"Opening sample data…":"Opening Fin…");
    setError("");
    let identity:Unlock|undefined;
    try{
      if(mode==="google"){
        await ledger.signInWithGoogle();
        if(generation.current!==current)return;
        setSignedIn(true);
        setBusy("Unlocking…");
      }
      if(mode!=="sample")identity=await ledger.unlock();
      const {start}=await import("fin-device");
      if(generation.current!==current)return;
      const bridge=identity?personalBridge(identity):null;
      const access = identity ? { unlockID: identity.unlockID } : { sample: true as const };
      const workspace = await start(
        bridge,
        native ? (question, scope) => ledger.interpretQuestion({ ...access, question, scope }) : undefined,
      );
      if(generation.current!==current){workspace.close();return;}
      const client=new QueryClient({defaultOptions:{
        queries:{retry:false,networkMode:"always",staleTime:15000},
        mutations:{retry:false,networkMode:"always"}
      }});
      active.current={workspace,client,identity,bridge};
      setDeviceRequest(workspace.request);
      setSession(active.current);
    }catch(e){
      if(generation.current!==current)return;
      if((e as {code?:string})?.code!=="CANCELLED"){
        setError(mode!=="sample"&&!identity?workspaceError(e):"Fin couldn’t open your accounts. Your saved data is unchanged.");
      }
      if(identity)await ledger.lock({unlockID:identity.unlockID}).catch(()=>{});
      if(native)await checkLogin();
    }finally{if(generation.current===current)setBusy("")}
  }

  async function lock(){
    const unlockID=active.current?.identity?.unlockID;
    clear();
    if(unlockID)await ledger.lock({unlockID}).catch(()=>setError("Close Fin and unlock again."));
  }

  async function signOutAccount(){
    const unlockID=session?.identity?.unlockID;
    if(busy||active.current!==session)return;
    setBusy("Signing out…");
    setError("");
    try{
      await ledger.signOut(unlockID?{unlockID}:undefined);
      clear();
      setSignedIn(false);
      // Drop the WebView's in-memory navigation, pending UI callbacks and
      // finance engine before another Google account can open this app.
      window.location.reload();
    }catch(e){
      setBusy("");
      if(session)throw e;
      setError(workspaceError(e));
    }
  }

  if(session){
    const {client,workspace,identity}=session;
    const user=identity?{id:identity.owner,email:identity.email}:{id:workspace.uid,email:"Sample data"};
    return <QueryClientProvider client={client}>
      <AuthContext.Provider value={{loading:false,session:{user},signOut:lock,unlockTrial:()=>{}}}>
        <DeviceWorkspace session={session} signOutAccount={signOutAccount}/>
      </AuthContext.Provider>
    </QueryClientProvider>;
  }
  return <Welcome native={native} signedIn={signedIn} busy={busy} error={error}
    open={open} signOut={signOutAccount} retry={()=>{setError("");void checkLogin()}}/>;
}
