import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { ArrowRight, LockKeyhole, Wallet } from "lucide-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "@/hooks/use-auth";
import { GoogleIcon } from "@/components/google-icon";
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
  const erase=async()=>{
    if(!session.identity)throw Error("Unlock your accounts first.");
    await ledger.resetWorkspace({unlockID:session.identity.unlockID});
  };
  return <DeviceContext.Provider value={{workspace:session.workspace,personal:!!session.identity,bank,signOutAccount,erase}}>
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
    setBusy(mode==="google"?"Signing in…":"Opening Fin…");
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
      const workspace=await start(bridge);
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
  return <main className="ios-shell">
    <header className="ios-header">
      <img src="/favicon.svg" width="36" height="36" alt="" />
      <span>Fin</span>
    </header>
    <section className="ios-welcome" aria-labelledby="welcome-title">
      <h1 id="welcome-title">{signedIn?"Welcome back":"Welcome to Fin"}</h1>
      <p>{!native?"Explore balances and recent activity with sample data.":
        signedIn?"Use Face ID or your iPhone passcode to open your accounts.":
        "Sign in or create your account with Google. Your financial history stays on this iPhone."}</p>
      {native&&signedIn===false&&
        <button type="button" className="ios-open-sample ios-google" disabled={!!busy} onClick={()=>void open("google")}>
          <GoogleIcon /> Continue with Google
        </button>}
      {native&&signedIn&&
        <button className="ios-open-sample" type="button" disabled={!!busy} onClick={()=>void open("unlock")}>
          <LockKeyhole size={21} aria-hidden="true" />
          <span>Unlock personal workspace</span>
          <ArrowRight size={18} aria-hidden="true" />
        </button>}
      <button className="ios-open-sample ios-preview" type="button" disabled={!!busy} onClick={()=>void open("sample")}>
        <Wallet size={21} aria-hidden="true" />
        <span>Explore sample workspace</span>
        <ArrowRight size={18} aria-hidden="true" />
      </button>
      {native&&signedIn&&<button className="ios-switch" disabled={!!busy} type="button" onClick={()=>void signOutAccount()}>Sign out to switch accounts</button>}
      {busy&&<p role="status">{busy}</p>}
      {error&&<p role="alert" className="ios-error">{error}</p>}
      {native&&signedIn===undefined&&error&&<button type="button" className="btn" onClick={()=>{setError("");void checkLogin()}}>Try again</button>}
    </section>
  </main>;
}
