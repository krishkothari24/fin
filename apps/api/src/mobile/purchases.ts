import { AppStoreServerAPIClient, Environment, SignedDataVerifier, Status } from "@apple/app-store-server-library";
import { Registry,RelayError } from "./registry";

// Ask Apple for the current subscription chain before every paid turn. A
// client-supplied JWS alone might predate a refund, expiration or upgrade.
export class Purchases {
  private verifier: SignedDataVerifier;
  private api:AppStoreServerAPIClient;
  constructor(private store:Registry,readonly product:string,options:{
    production:boolean;roots:Buffer[];bundle:string;appId?:number;privateKey:string;keyId:string;issuer:string
  }){
    const environment=options.production?Environment.PRODUCTION:Environment.SANDBOX;
    this.verifier=new SignedDataVerifier(options.roots,true,environment,options.bundle,options.appId);
    this.api=new AppStoreServerAPIClient(options.privateKey,options.keyId,options.issuer,options.bundle,environment);
  }
  async refresh(owner:string,proof?:string){
    const [existing]=await this.store.db`select original from fin_mobile.subscriptions where owner=${owner}`;
    let original=existing?.original as string|undefined;
    if(proof){
      const claim=await this.verifier.verifyAndDecodeTransaction(proof);
      if(!claim.originalTransactionId||claim.productId!==this.product||claim.appAccountToken?.toLowerCase()!==owner)
        throw new RelayError(403,"This subscription belongs to another account or product.");
      original=claim.originalTransactionId;
    }
    if(!original)return 0;
    const response=await this.api.getAllSubscriptionStatuses(original);
    let expires=0;
    for(const group of response.data??[])for(const row of group.lastTransactions??[]){
      if(row.status!==Status.ACTIVE||!row.signedTransactionInfo)continue;
      const t=await this.verifier.verifyAndDecodeTransaction(row.signedTransactionInfo);
      if(t.appAccountToken?.toLowerCase()!==owner||t.productId!==this.product||t.originalTransactionId!==original||
         t.revocationDate||t.isUpgraded||!t.expiresDate)continue;
      expires=Math.max(expires,t.expiresDate);
    }
    if(proof&&expires<=Date.now())throw new RelayError(403,"No active Ask Fin subscription found.");
    await this.store.db`insert into fin_mobile.subscriptions(owner,original,expires) values(${owner},${original},${expires})
      on conflict(owner) do update set original=excluded.original,expires=excluded.expires,checked_at=now()`;
    return expires;
  }
}
