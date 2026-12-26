import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { type Actor, refuse, RelayError } from "./registry";

export interface Identity extends Actor { appleSubject?:string }
export interface Authorization {
  authenticate(token:string):Promise<Identity>;
  exchangeApple(identity:Identity,code:string):Promise<string>;
  revokeApple(refresh:string):Promise<void>;
  logout(token:string):Promise<void>;
  deleteUser(owner:string):Promise<void>;
}

const apple="https://appleid.apple.com";
const appleKeys=createRemoteJWKSet(new URL("/auth/keys",apple));
const claims=z.object({session_id:z.uuid(),sub:z.uuid(),role:z.literal("authenticated")});
const user=z.object({id:z.uuid(),is_anonymous:z.boolean().optional(),
  identities:z.array(z.object({provider:z.string(),identity_data:z.object({sub:z.string()}).nullish()}))});

export class SupabaseAuth implements Authorization{
  constructor(private url:string,private anon:string,private admin:string,
    private signing?:{team:string;bundle:string;id:string;key:string}){}
  private async auth(path:string,bearer:string,method:string,admin=false){
    const res=await fetch(this.url+"/auth/v1/"+path,{
      headers:{Authorization:"Bearer "+bearer,apikey:admin?this.admin:this.anon},
      method,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)
    });
    if(!admin&&[401,403].includes(res.status))return refuse();
    if(!res.ok)throw new RelayError(503,"Could not reach sign-in service.");
    return res;
  }
  async authenticate(token:string):Promise<Identity>{
    if(!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return refuse();
    // Auth validates the entire JWT (including signature, issuer and expiry).
    // Only parse the session claim after Auth has accepted this exact bearer.
    const account=user.parse(await (await this.auth("user",token,"GET")).json());
    const jwt=claims.safeParse(JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString("utf8")));
    if(!jwt.success||jwt.data.sub!==account.id||account.is_anonymous||
      !account.identities.some(i=>["google","apple"].includes(i.provider)))return refuse();
    return {id:account.id,session:jwt.data.session_id,appleSubject:account.identities.find(i=>i.provider==="apple")?.identity_data?.sub};
  }
  async logout(token:string){await this.auth("logout?scope=local",token,"POST")}
  async deleteUser(owner:string){await this.auth("admin/users/"+z.uuid().parse(owner),this.admin,"DELETE",true)}
  private async appleRequest(endpoint:"token"|"revoke",data:Record<string,string>){
    const config=this.signing;
    if(!config)throw new RelayError(503,"Apple sign-in is unavailable.");
    const key=await importPKCS8(config.key.replace(/\\n/g,"\n"),"ES256");
    const secret=await new SignJWT({}).setProtectedHeader({alg:"ES256",kid:config.id})
      .setIssuedAt().setExpirationTime("5m").setJti(randomUUID()).setAudience(apple)
      .setIssuer(config.team).setSubject(config.bundle).sign(key);
    const response=await fetch(apple+"/auth/"+endpoint,{
      method:"POST",body:new URLSearchParams({client_id:config.bundle,client_secret:secret,...data}),
      redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)
    });
    if(!response.ok)throw new RelayError(503,"Apple could not confirm the request.");
    return response;
  }
  async exchangeApple(identity:Identity,code:string){
    if(!identity.appleSubject)return refuse();
    const response=await this.appleRequest("token",{code,grant_type:"authorization_code"});
    const result=z.object({id_token:z.string(),refresh_token:z.string().min(1)}).parse(await response.json());
    const {payload}=await jwtVerify(result.id_token,appleKeys,{
      issuer:apple,audience:this.signing!.bundle,algorithms:["RS256"]
    });
    if(payload.sub!==identity.appleSubject)return refuse();
    return result.refresh_token;
  }
  async revokeApple(refresh:string){
    await this.appleRequest("revoke",{token:refresh,token_type_hint:"refresh_token"});
  }
}
