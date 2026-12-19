"use strict";
/* PF Automation - crypto helpers (WebCrypto only, no libraries).
   Key scheme:
   - Every company has a random AES-256-GCM "company key" that encrypts all of that company's data.
   - Every user has an ECDH P-256 key pair. The private key is stored encrypted under a key derived from the
     user's password (PBKDF2-SHA256). The company key is "sealed" to each member's public key, so the Owner can
     add a user to another company without knowing that user's password.
   - Audit entries are sealed to the Owner's public key: anyone can append, only the Owner can read. */
const PFCrypto=(()=>{
  const enc=new TextEncoder(), dec=new TextDecoder(), subtle=crypto.subtle;
  const ITERATIONS=600000;
  const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
  function b64(buf){const a=new Uint8Array(buf);let s="";for(let i=0;i<a.length;i+=0x8000)s+=String.fromCharCode.apply(null,a.subarray(i,i+0x8000));return btoa(s)}
  function unb64(s){const bin=atob(s),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return a}
  const hex=buf=>[...new Uint8Array(buf)].map(x=>x.toString(16).padStart(2,"0")).join("");
  async function sha256(text){return hex(await subtle.digest("SHA-256",enc.encode(text)))}

  /* ---- AES-GCM on JSON values. Output is {iv, ct}: both Uint8Array, safe for IndexedDB and for JSON backups. ---- */
  async function aesKeyFromBytes(bytes,extractable=false){return subtle.importKey("raw",bytes,"AES-GCM",extractable,["encrypt","decrypt"])}
  async function newCompanyKey(){return subtle.generateKey({name:"AES-GCM",length:256},true,["encrypt","decrypt"])}
  async function encryptBytes(key,bytes){const iv=rnd(12);return {iv,ct:new Uint8Array(await subtle.encrypt({name:"AES-GCM",iv},key,bytes))}}
  async function decryptBytes(key,box){return new Uint8Array(await subtle.decrypt({name:"AES-GCM",iv:box.iv},key,box.ct))}
  const encryptJSON=(key,value)=>encryptBytes(key,enc.encode(JSON.stringify(value)));
  async function decryptJSON(key,box){return JSON.parse(dec.decode(await decryptBytes(key,box)))}

  /* ---- Password -> wrapping key + verifier ---- */
  async function derivePassword(password,salt,iterations=ITERATIONS){
    const base=await subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveBits"]);
    const bits=new Uint8Array(await subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations},base,512));
    return {wrapKey:await aesKeyFromBytes(bits.slice(0,32)),verifier:b64(await subtle.digest("SHA-256",bits.slice(32)))}
  }

  /* ---- Key pairs and sealing (ECDH P-256 + AES-GCM) ---- */
  async function newKeyPair(){const kp=await subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveKey"]);return {pub:await subtle.exportKey("jwk",kp.publicKey),priv:await subtle.exportKey("jwk",kp.privateKey)}}
  const importPub=jwk=>subtle.importKey("jwk",jwk,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const importPriv=jwk=>subtle.importKey("jwk",jwk,{name:"ECDH",namedCurve:"P-256"},false,["deriveKey"]);
  const sharedKey=(priv,pub)=>subtle.deriveKey({name:"ECDH",public:pub},priv,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  async function sealBytes(pubJwk,bytes){
    const eph=await subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveKey"]);
    const key=await sharedKey(eph.privateKey,await importPub(pubJwk));
    return {epk:await subtle.exportKey("jwk",eph.publicKey),...await encryptBytes(key,bytes)}
  }
  async function unsealBytes(privKey,sealed){const key=await sharedKey(privKey,await importPub(sealed.epk));return decryptBytes(key,sealed)}
  const sealJSON=(pubJwk,value)=>sealBytes(pubJwk,enc.encode(JSON.stringify(value)));
  async function unsealJSON(privKey,sealed){return JSON.parse(dec.decode(await unsealBytes(privKey,sealed)))}
  async function sealCompanyKey(pubJwk,companyKey){return sealBytes(pubJwk,new Uint8Array(await subtle.exportKey("raw",companyKey)))}
  async function unsealCompanyKey(privKey,sealed){return aesKeyFromBytes(await unsealBytes(privKey,sealed),true)}

  /* ---- Recovery key (owner): 32 random bytes shown once as groups of 4 hex characters ---- */
  const newRecoveryBytes=()=>rnd(32);
  const showRecovery=bytes=>hex(bytes).toUpperCase().match(/.{4}/g).join("-");
  function parseRecovery(text){const h=String(text).replace(/[^0-9a-f]/gi,"");if(h.length!==64)return null;return Uint8Array.from(h.match(/.{2}/g).map(x=>parseInt(x,16)))}

  /* ---- JSON-safe (de)serialisation of stored records, for encrypted platform backups ---- */
  function ser(v){if(v instanceof Uint8Array||v instanceof ArrayBuffer)return {"$b":b64(v)};if(Array.isArray(v))return v.map(ser);if(v&&typeof v==="object")return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,ser(x)]));return v}
  function deser(v){if(Array.isArray(v))return v.map(deser);if(v&&typeof v==="object"){if(typeof v.$b==="string"&&Object.keys(v).length===1)return unb64(v.$b);return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,deser(x)]))}return v}

  return {ITERATIONS,rnd,b64,unb64,hex,sha256,newCompanyKey,encryptJSON,decryptJSON,derivePassword,newKeyPair,importPriv,
    sealJSON,unsealJSON,sealCompanyKey,unsealCompanyKey,aesKeyFromBytes,encryptBytes,decryptBytes,newRecoveryBytes,showRecovery,parseRecovery,ser,deser,enc,dec}
})();
