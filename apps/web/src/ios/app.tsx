import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Welcome } from "./welcome";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AuthContext } from "@/hooks/use-auth";
import { ToastProvider } from "@/providers/toast-provider";
import { setDeviceRequest } from "@/lib/api";
import { useBankSync } from "./use-bank-sync";
import Fin from "@/App";
import { ledger, personalBridge, workspaceError, type Unlock } from "./ledger";
import type { Workspace, DeviceBridge, SpendingReport } from "./contract";
import { DeviceContext } from "./context";
import type { AnswerInput, AnswerMode } from "./ask-context";

type Session = { workspace: Workspace; bridge: DeviceBridge|null; identity?: Unlock; client: QueryClient };

function DeviceWorkspace({ session, signOutAccount }: { session:Session; signOutAccount:()=>Promise<void> }) {
  const bank=useBankSync(session.workspace,session.bridge);
  const spending = useQuery({
    queryKey: ["admin-spending"],
    enabled: !!session.bridge,
    queryFn: async () => {
      const { payload } = await session.bridge!.service({ action: "spending", payload: "{}" });
      return JSON.parse(payload) as SpendingReport;
    },
  });
  const availability = useQuery({
    queryKey: ["ask-fin", "availability"],
    enabled: Capacitor.getPlatform() === "ios",
    queryFn: () => ledger.askStatus(),
    staleTime: 0,
  });
  const questionModel = availability.data?.status ?? "unavailable";
  const cloudStatus = session.identity ? availability.data?.cloud ?? "off" : "off";
  async function generate(input: AnswerInput,model: AnswerMode,approved: boolean) {
    const access=session.identity ? {unlockID:session.identity.unlockID} : {sample:true as const};
    try {
      return await ledger.askAnswer({...access,payload:JSON.stringify(input),model,approved});
    } finally {
      if (model==="cloud") void availability.refetch();
    }
  }
  const erase=async()=>{
    if(!session.identity)throw Error("Unlock your accounts first.");
    await ledger.resetWorkspace({unlockID:session.identity.unlockID});
  };
  return <DeviceContext.Provider value={{workspace:session.workspace,personal:!!session.identity,questionModel,cloudStatus,generate,bank,spending,signOutAccount,erase}}>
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
  const [apple,setApple]=useState(false);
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
      if(current===generation.current){
        setSignedIn(result.signedIn);
        setApple(result.apple === true);
        return result;
      }
    } catch(e) {
      if(current===generation.current){setSignedIn(undefined);setError(workspaceError(e));}
    }
  },[]);
  // Only a cold start or a genuine return from the background may prompt.
  // An explicit lock, timeout, failed login or cancel stays on the lock screen.
  const enter=useEffectEvent(async()=>{
    if(busy || active.current)return;
    const current=generation.current;
    const status=await checkLogin();
    if(status?.signedIn && status.automatic && current===generation.current && !active.current)
      void open("unlock",true);
  });
  useEffect(()=>{
    if(!native)return;
    const initialCheck=window.setTimeout(()=>void enter(),0);
    const listener=ledger.addListener("locked",()=>{clear();void checkLogin()});
    const foreground=ledger.addListener("foreground",()=>void enter());
    return ()=>{
      window.clearTimeout(initialCheck);
      void listener.then(l=>l.remove());
      void foreground.then(l=>l.remove());
    };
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

  async function open(mode:"google"|"apple"|"unlock"|"sample",automatic=false){
    if(busy||active.current)return;
    const current=++generation.current;
    setBusy(mode==="google"?"Signing in with Google…":mode==="apple"?"Signing in with Apple…":mode==="sample"?"Opening sample data…":"Opening Fin…");
    setError("");
    let identity:Unlock|undefined;
    try{
      if(mode==="google" || mode==="apple"){
        if(mode==="apple") await ledger.signInWithApple();
        else await ledger.signInWithGoogle();
        if(generation.current!==current)return;
        setSignedIn(true);
        setBusy("Unlocking…");
      }
      if(mode!=="sample")identity=await ledger.unlock({automatic});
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
      // finance engine before another account can open this app.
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
  return <Welcome native={native} apple={apple} signedIn={signedIn} busy={busy} error={error}
    open={open} signOut={signOutAccount} retry={()=>{setError("");void checkLogin()}}/>;
}
