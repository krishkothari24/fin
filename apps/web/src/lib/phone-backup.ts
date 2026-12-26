// Version 1 is an authenticated envelope, separate from the Mac server archive.
// Fixed parameters keep a corrupt file from choosing arbitrary KDF work.
const prefix="FinPhone1.";
const utf8=new TextEncoder();
function encode(bytes:Uint8Array){
  let binary="";
  for(let i=0;i<bytes.length;i+=24576)binary+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
  return binary;
}
function decode(value:string){
  return Uint8Array.from(atob(value),ch=>ch.charCodeAt(0));
}
async function key(password:string,salt:Uint8Array<ArrayBuffer>){
  const input=await crypto.subtle.importKey("raw",utf8.encode(password),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",iterations:600000,salt},input,
    {name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
export async function encryptCopy(payload:string,password:string){
  if(password.length<12)throw Error("Use at least 12 characters.");
  if(utf8.encode(payload).length>64000000)throw Error("This backup exceeds the 64 MB transfer limit.");
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:utf8.encode(prefix)},await key(password,salt),utf8.encode(payload));
  return prefix+[salt,iv,new Uint8Array(data)].map(encode).join(".");
}
export async function decryptCopy(text:string,password:string){
  try{
    if(text.length>86000000||!text.startsWith(prefix))throw Error();
    const parts=text.slice(prefix.length).split(".");
    if(parts.length!==3||parts[0].length!==24||parts[1].length!==16)throw Error();
    const [salt,iv,encrypted]=parts.map(decode);
    const data=await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:utf8.encode(prefix)},await key(password,salt),encrypted);
    return new TextDecoder("utf-8",{fatal:true}).decode(data);
  }catch{throw Error("The password or file didn’t match. Your saved data is unchanged.");}
}
