"use strict";
/* PF Automation - platform store: accounts, companies, memberships, sessions, RBAC and the audit trail.
   Everything is stored in this browser's IndexedDB. See README for the security model and its limits. */
const PF=(()=>{
  const C=PFCrypto, PLATFORM_DB="pfPlatform", LEGACY_DB="pfEcrAutomation";
  const STORES=["meta","companies","users","memberships","auditLog"];
  let pdb=null, meta=null;
  const session={user:null,priv:null,companyId:null,companyName:"",role:null,fy:null,companyKey:null};
  const err=(m,code)=>Object.assign(new Error(m),{code});
  const lc=s=>String(s??"").trim().toLowerCase();
  const uid=()=>crypto.randomUUID?crypto.randomUUID():C.hex(C.rnd(16));
  const reqP=r=>new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});
  const txP=tx=>new Promise((ok,fail)=>{tx.oncomplete=()=>ok();tx.onerror=tx.onabort=()=>fail(tx.error||new Error("Transaction aborted"))});

  /* ---------- Platform database ---------- */
  function openPlatform(){return new Promise((ok,fail)=>{
    const q=indexedDB.open(PLATFORM_DB,1);
    q.onupgradeneeded=()=>{const d=q.result;d.createObjectStore("meta");d.createObjectStore("companies",{keyPath:"id"});d.createObjectStore("users",{keyPath:"id"}).createIndex("username","username",{unique:true});
      const m=d.createObjectStore("memberships",{keyPath:"id"});m.createIndex("userId","userId");m.createIndex("companyId","companyId");
      d.createObjectStore("auditLog",{keyPath:"seq",autoIncrement:true}).createIndex("companyId","companyId")};
    q.onsuccess=()=>{pdb=q.result;pdb.onversionchange=()=>pdb.close();ok()};q.onerror=()=>fail(q.error)})}
  const get=(s,k)=>reqP(pdb.transaction(s).objectStore(s).get(k));
  const all=s=>reqP(pdb.transaction(s).objectStore(s).getAll());
  async function put(s,v,k){const tx=pdb.transaction(s,"readwrite");tx.objectStore(s).put(v,k);await txP(tx)}
  async function putMany(s,list){const tx=pdb.transaction(s,"readwrite"),o=tx.objectStore(s);list.forEach(v=>o.put(v));await txP(tx)}
  async function del(s,k){const tx=pdb.transaction(s,"readwrite");tx.objectStore(s).delete(k);await txP(tx)}
  async function loadMeta(){meta=await get("meta","main")||null;return meta}
  const isSetUp=()=>!!meta;
  const ownerPub=()=>meta&&meta.ownerPub;

  /* ---------- Audit trail: append-only, hash-chained, sealed to the owner ---------- */
  let auditQueue=Promise.resolve();
  function auditAppend(companyId,payload){
    const run=async()=>{
      if(!meta)return;
      const ts=new Date().toISOString(), sealed=await C.sealJSON(meta.ownerPub,{ts,...payload,companyId:companyId||null});
      const body=async prev=>C.sha256([prev,ts,companyId||"",C.b64(sealed.iv),C.b64(sealed.ct),sealed.epk.x,sealed.epk.y].join("|"));
      const write=async()=>{
        const cur=await reqP(pdb.transaction("auditLog").objectStore("auditLog").openCursor(null,"prev")),prevHash=cur?cur.value.hash:"GENESIS";
        const hash=await body(prevHash);
        const tx=pdb.transaction("auditLog","readwrite");tx.objectStore("auditLog").add({ts,companyId:companyId||null,sealed,prevHash,hash});await txP(tx)};
      if(navigator.locks)await navigator.locks.request("pfAudit",write);else await write()};
    auditQueue=auditQueue.then(run).catch(()=>{});return auditQueue}
  /* Records what the signed-in user did. Never throws: a logging problem must not lose the user's work. */
  function audit(action,summary,extra={}){
    const u=session.user||{};
    return auditAppend(extra.companyId!==undefined?extra.companyId:session.companyId,{companyName:extra.companyName||session.companyName||"",userId:u.id||"",userName:u.username||extra.userName||"",displayName:u.displayName||"",role:session.role||(u.isOwner?"owner":""),fy:session.fy||"",action,summary,detail:extra.detail||null,count:extra.count??null})}
  async function readAudit(beforeSeq,limit=500){
    if(!session.user?.isOwner)throw err("Only the owner can read audit logs.","forbidden");
    const out=[];let hasMore=false;
    await new Promise((ok,fail)=>{const range=beforeSeq?IDBKeyRange.upperBound(beforeSeq,true):null,q=pdb.transaction("auditLog").objectStore("auditLog").openCursor(range,"prev");
      q.onsuccess=()=>{const c=q.result;if(!c){ok();return}if(out.length>=limit){hasMore=true;ok();return}out.push(c.value);c.continue()};q.onerror=()=>fail(q.error)});
    const rows=[];for(const e of out){try{rows.push({seq:e.seq,...await C.unsealJSON(session.priv,e.sealed)})}catch{rows.push({seq:e.seq,ts:e.ts,companyId:e.companyId,action:"(unreadable entry)",summary:"Could not decrypt"})}}
    return {rows,hasMore,lastSeq:out.length?out[out.length-1].seq:0}}
  async function verifyAudit(){
    const list=await all("auditLog");let prev="GENESIS",expected=null;
    for(const e of list){
      if(expected!==null&&e.seq!==expected)return {ok:false,message:`Entries are missing between #${expected-1} and #${e.seq}.`,count:list.length};
      if(e.prevHash!==prev)return {ok:false,message:`Entry #${e.seq} does not follow the previous entry.`,count:list.length};
      const h=await C.sha256([e.prevHash,e.ts,e.companyId||"",C.b64(e.sealed.iv),C.b64(e.sealed.ct),e.sealed.epk.x,e.sealed.epk.y].join("|"));
      if(h!==e.hash)return {ok:false,message:`Entry #${e.seq} has been altered.`,count:list.length};
      prev=e.hash;expected=e.seq+1}
    return {ok:true,message:"The audit trail is complete and unaltered.",count:list.length}}

  /* ---------- Passwords ---------- */
  function checkPassword(p,isOwner){const min=isOwner?12:8;if(String(p||"").length<min)throw err(`Password must be at least ${min} characters.`,"weak")}
  async function makeCredentials(password){const salt=C.rnd(16),kp=await C.newKeyPair(),d=await C.derivePassword(password,salt),wrappedPriv=await C.encryptJSON(d.wrapKey,kp.priv);
    return {kp,fields:{salt,iterations:C.ITERATIONS,verifier:d.verifier,wrappedPriv,pub:kp.pub}}}

  /* ---------- First-run owner setup ---------- */
  async function setupOwner({username,displayName,password}){
    if(meta)throw err("The platform is already set up.");
    const uname=lc(username);if(!/^[a-z0-9._@-]{3,40}$/.test(uname))throw err("Username: 3-40 letters, digits or . _ @ -");checkPassword(password,true);
    const {kp,fields}=await makeCredentials(password),recBytes=C.newRecoveryBytes(),recKey=await C.aesKeyFromBytes(recBytes);
    const user={id:uid(),username:uname,displayName:String(displayName||"Owner").trim()||"Owner",isOwner:true,status:"active",mustChange:false,failed:0,lockedUntil:0,createdAt:new Date().toISOString(),...fields};
    const m={schemaVersion:1,ownerUserId:user.id,ownerPub:kp.pub,wrappedPrivByRecovery:await C.encryptJSON(recKey,kp.priv),createdAt:user.createdAt};
    const tx=pdb.transaction(["users","meta"],"readwrite");tx.objectStore("users").put(user);tx.objectStore("meta").put(m,"main");await txP(tx);meta=m;
    await auditAppend(null,{userId:user.id,userName:user.username,role:"owner",action:"platform.setup",summary:"Owner account created"});
    return C.showRecovery(recBytes)}
  async function recoverOwner(recoveryText,newPassword){
    const bytes=C.parseRecovery(recoveryText);if(!bytes)throw err("The recovery key must be 64 hexadecimal characters.");checkPassword(newPassword,true);
    let priv;try{priv=await C.decryptJSON(await C.aesKeyFromBytes(bytes),meta.wrappedPrivByRecovery)}catch{throw err("That recovery key is not correct.")}
    const owner=(await all("users")).find(u=>u.isOwner),salt=C.rnd(16),d=await C.derivePassword(newPassword,salt);
    Object.assign(owner,{salt,iterations:C.ITERATIONS,verifier:d.verifier,wrappedPriv:await C.encryptJSON(d.wrapKey,priv),failed:0,lockedUntil:0,mustChange:false});await put("users",owner);
    await auditAppend(null,{userId:owner.id,userName:owner.username,role:"owner",action:"owner.recovered",summary:"Owner password reset with the recovery key"})}

  /* ---------- Login ---------- */
  async function login(username,password){
    const uname=lc(username),user=(await all("users")).find(u=>u.username===uname);
    if(!user){await C.derivePassword(String(password),C.rnd(16));await auditAppend(null,{userName:uname,action:"login.failed",summary:"Unknown username"});throw err("Invalid username or password.","badlogin")}
    if(user.status==="disabled"){await auditAppend(null,{userId:user.id,userName:uname,action:"login.blocked",summary:"Disabled account"});throw err("This account is disabled. Contact the owner.","disabled")}
    if(user.lockedUntil>Date.now())throw err(`Too many failed attempts. Try again in ${Math.ceil((user.lockedUntil-Date.now())/1000)} seconds.`,"locked");
    const d=await C.derivePassword(String(password),user.salt,user.iterations);
    if(d.verifier!==user.verifier){user.failed=(user.failed||0)+1;if(user.failed>=5)user.lockedUntil=Date.now()+Math.min(900000,30000*2**(user.failed-5));await put("users",user);
      await auditAppend(null,{userId:user.id,userName:uname,action:"login.failed",summary:`Wrong password (attempt ${user.failed})`});throw err("Invalid username or password.","badlogin")}
    let priv;try{priv=await C.importPriv(await C.decryptJSON(d.wrapKey,user.wrappedPriv))}catch{throw err("Could not unlock this account.")}
    user.failed=0;user.lockedUntil=0;await put("users",user);
    Object.assign(session,{user,priv,companyId:null,companyName:"",role:user.isOwner?"owner":null,fy:null,companyKey:null});
    await audit("login","Signed in",{companyId:null});return user}
  async function changeOwnPassword(oldPassword,newPassword){
    const u=session.user,d=await C.derivePassword(String(oldPassword),u.salt,u.iterations);if(d.verifier!==u.verifier)throw err("Current password is not correct.");
    checkPassword(newPassword,u.isOwner);if(newPassword===oldPassword)throw err("Choose a password different from the current one.");
    const priv=await C.decryptJSON(d.wrapKey,u.wrappedPriv),salt=C.rnd(16),n=await C.derivePassword(newPassword,salt);
    Object.assign(u,{salt,iterations:C.ITERATIONS,verifier:n.verifier,wrappedPriv:await C.encryptJSON(n.wrapKey,priv),mustChange:false});await put("users",u);await audit("password.changed","Changed own password",{companyId:null})}
  async function logout(){if(session.user)await audit("logout","Signed out",{companyId:null});Object.assign(session,{user:null,priv:null,companyId:null,companyName:"",role:null,fy:null,companyKey:null})}

  /* ---------- Company access ---------- */
  async function companiesFor(user){
    const companies=await all("companies");
    if(user.isOwner)return companies.map(c=>({company:c,role:"owner"}));
    const ms=(await all("memberships")).filter(m=>m.userId===user.id);
    return ms.map(m=>({company:companies.find(c=>c.id===m.companyId),role:m.role})).filter(x=>x.company)}
  async function enterCompany(companyId){
    const company=await get("companies",companyId);if(!company)throw err("Company not found.");
    let key,role;
    if(session.user.isOwner){key=await C.unsealCompanyKey(session.priv,company.ownerSealedKey);role="owner"}
    else{if(company.status!=="active")throw err("This company is deactivated. Contact the owner.","inactive");
      const m=(await all("memberships")).find(x=>x.userId===session.user.id&&x.companyId===companyId);if(!m)throw err("You do not have access to this company.","forbidden");
      key=await C.unsealCompanyKey(session.priv,m.sealedKey);role=m.role}
    Object.assign(session,{companyId,companyName:company.name,role,companyKey:key,fy:null});return {company,role}}
  function leaveCompany(){Object.assign(session,{companyId:null,companyName:"",role:session.user?.isOwner?"owner":null,companyKey:null,fy:null})}

  /* ---------- Role-based access control ---------- */
  const RULES={"data.read":["owner","admin2","view"],"data.export":["owner","admin2","view"],"data.write":["owner","admin2"],"data.reset":["owner"],"owner.console":["owner"]};
  const can=a=>!!session.user&&(RULES[a]||[]).includes(session.role);
  function require(a){if(!can(a))throw err("Your role does not allow this action.","forbidden")}
  const requireOwner=()=>{if(!session.user?.isOwner)throw err("Only the owner can do this.","forbidden")};

  /* ---------- Company database (one IndexedDB per company, values encrypted) ---------- */
  function openCompanyDB(id){return new Promise((ok,fail)=>{const q=indexedDB.open("pfCompany_"+id,1);q.onupgradeneeded=()=>q.result.createObjectStore("kv");q.onsuccess=()=>{q.result.onversionchange=()=>q.result.close();ok(q.result)};q.onerror=()=>fail(q.error)})}
  async function readParts(idb,key){
    const tx=idb.transaction("kv"),s=tx.objectStore("kv"),keys=s.getAllKeys(),vals=s.getAll();await txP(tx);
    const out=new Map();for(let i=0;i<keys.result.length;i++)out.set(keys.result[i],await C.decryptJSON(key,vals.result[i]));return out}
  async function writeParts(idb,key,entries,clear){
    const enc=[];for(const [k,v] of entries)enc.push([k,await C.encryptJSON(key,v)]);
    const tx=idb.transaction("kv","readwrite"),s=tx.objectStore("kv");if(clear)s.clear();enc.forEach(([k,v])=>s.put(v,k));await txP(tx)}
  const deleteDB=name=>new Promise(ok=>{const q=indexedDB.deleteDatabase(name);q.onsuccess=q.onerror=q.onblocked=()=>ok()});

  /* ---------- Owner administration ---------- */
  async function createCompany({name,establishmentCode,logo}){
    requireOwner();const n=String(name||"").trim(),code=String(establishmentCode||"").trim().toUpperCase();
    if(!n)throw err("Company name is required.");if(!code)throw err("Establishment code is required.");
    const list=await all("companies");if(list.some(c=>lc(c.name)===lc(n)))throw err("A company with this name already exists.");if(list.some(c=>c.establishmentCode===code))throw err("This establishment code is already used by another company.");
    const key=await C.newCompanyKey(),company={id:uid(),name:n,establishmentCode:code,logo:logo||"",status:"active",createdAt:new Date().toISOString(),createdBy:session.user.id,ownerSealedKey:await C.sealCompanyKey(meta.ownerPub,key)};
    await put("companies",company);await audit("company.created",`Created company "${n}" (${code})`,{companyId:company.id,companyName:n});return {company,key}}
  async function updateCompany(id,{name,establishmentCode,logo}){
    requireOwner();const c=await get("companies",id),list=await all("companies"),n=String(name||"").trim(),code=String(establishmentCode||"").trim().toUpperCase();
    if(!n||!code)throw err("Company name and establishment code are required.");
    if(list.some(x=>x.id!==id&&(lc(x.name)===lc(n)||x.establishmentCode===code)))throw err("Another company already uses this name or establishment code.");
    const before=`${c.name} / ${c.establishmentCode}`;c.name=n;c.establishmentCode=code;if(logo!==undefined)c.logo=logo;await put("companies",c);
    await audit("company.updated",`Updated company details (${before} -> ${n} / ${code}${logo!==undefined?", logo changed":""})`,{companyId:id,companyName:n})}
  async function setCompanyStatus(id,status){requireOwner();const c=await get("companies",id);c.status=status;await put("companies",c);await audit(status==="active"?"company.activated":"company.deactivated",`${status==="active"?"Activated":"Deactivated"} company "${c.name}"`,{companyId:id,companyName:c.name})}
  async function listUsers(){requireOwner();const [users,ms,cs]=await Promise.all([all("users"),all("memberships"),all("companies")]);
    return users.filter(u=>!u.isOwner).map(u=>({...u,memberships:ms.filter(m=>m.userId===u.id).map(m=>({...m,companyName:cs.find(c=>c.id===m.companyId)?.name||"(deleted)"}))}))}
  async function memberKey(companyId){const c=await get("companies",companyId);return C.unsealCompanyKey(session.priv,c.ownerSealedKey)}
  async function createUser({username,displayName,password,companyId,role}){
    requireOwner();const uname=lc(username);if(!/^[a-z0-9._@-]{3,40}$/.test(uname))throw err("Username: 3-40 letters, digits or . _ @ -");
    if(!["admin2","view"].includes(role))throw err("Choose Admin 2 or View.");if(!companyId)throw err("Choose a company.");checkPassword(password,false);
    if((await all("users")).some(u=>u.username===uname))throw err("This username is already taken.");
    const company=await get("companies",companyId),{fields}=await makeCredentials(password);
    const user={id:uid(),username:uname,displayName:String(displayName||uname).trim(),isOwner:false,status:"active",mustChange:true,failed:0,lockedUntil:0,createdAt:new Date().toISOString(),createdBy:session.user.id,...fields};
    const m={id:uid(),userId:user.id,companyId,role,sealedKey:await C.sealCompanyKey(user.pub,await memberKey(companyId))};
    await put("users",user);await put("memberships",m);
    await audit("user.created",`Created ${role==="admin2"?"Admin 2":"View"} user "${uname}" for "${company.name}"`,{companyId,companyName:company.name});return user}
  async function setMembership(userId,companyId,role){
    requireOwner();const user=await get("users",userId),company=await get("companies",companyId),ms=(await all("memberships")).filter(m=>m.userId===userId);let m=ms.find(x=>x.companyId===companyId);
    if(!["admin2","view"].includes(role))throw err("Choose Admin 2 or View.");
    if(m){const old=m.role;m.role=role;await put("memberships",m);await audit("user.role",`Changed "${user.username}" from ${old} to ${role} for "${company.name}"`,{companyId,companyName:company.name})}
    else{m={id:uid(),userId,companyId,role,sealedKey:await C.sealCompanyKey(user.pub,await memberKey(companyId))};await put("memberships",m);await audit("user.assigned",`Assigned "${user.username}" to "${company.name}" as ${role}`,{companyId,companyName:company.name})}}
  async function removeMembership(userId,companyId){requireOwner();const user=await get("users",userId),company=await get("companies",companyId),m=(await all("memberships")).find(x=>x.userId===userId&&x.companyId===companyId);if(m){await del("memberships",m.id);await audit("user.removed",`Removed "${user.username}" from "${company.name}"`,{companyId,companyName:company.name})}}
  async function setUserStatus(userId,status){requireOwner();const u=await get("users",userId);u.status=status;if(status==="active"){u.failed=0;u.lockedUntil=0}await put("users",u);await audit(status==="active"?"user.enabled":"user.disabled",`${status==="active"?"Enabled":"Disabled"} user "${u.username}"`,{companyId:null})}
  /* Owner chooses a temporary password; the user's key pair is replaced and every company key is re-sealed to it. */
  async function resetPassword(userId,temp,reason="Reset password"){
    requireOwner();checkPassword(temp,false);const u=await get("users",userId);if(!u||u.isOwner)throw err("User not found.");
    const {fields}=await makeCredentials(temp);Object.assign(u,fields,{mustChange:true,failed:0,lockedUntil:0});
    const ms=(await all("memberships")).filter(m=>m.userId===userId);for(const m of ms)m.sealedKey=await C.sealCompanyKey(u.pub,await memberKey(m.companyId));
    await put("users",u);if(ms.length)await putMany("memberships",ms);await audit("user.password_reset",`${reason}: "${u.username}"`,{companyId:ms.length===1?ms[0].companyId:null})}
  function tempPassword(){const a="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";let s="";const r=C.rnd(12);for(const b of r)s+=a[b%a.length];return s}
  async function resetCompanyPasswords(companyId){
    requireOwner();const company=await get("companies",companyId),ms=(await all("memberships")).filter(m=>m.companyId===companyId),users=await all("users"),out=[];
    for(const m of ms){const u=users.find(x=>x.id===m.userId);if(!u)continue;const t=tempPassword();await resetPassword(u.id,t,`Reset password for company "${company.name}"`);out.push({username:u.username,displayName:u.displayName,company:company.name,temporaryPassword:t})}
    return out}

  /* ---------- Encrypted platform backup (all companies, for moving to another browser) ---------- */
  async function exportPlatform(){
    requireOwner();const out={format:"pf-platform-backup",version:1,exportedAt:new Date().toISOString(),platform:{},companyData:{}};
    out.platform.meta=await get("meta","main");for(const s of ["companies","users","memberships","auditLog"])out.platform[s]=await all(s);
    for(const c of out.platform.companies){const idb=await openCompanyDB(c.id),tx=idb.transaction("kv"),s=tx.objectStore("kv"),k=s.getAllKeys(),v=s.getAll();await txP(tx);out.companyData[c.id]=Object.fromEntries(k.result.map((x,i)=>[x,v.result[i]]));idb.close()}
    return C.ser(out)}
  async function importPlatform(json){
    if(meta&&!session.user?.isOwner)throw err("Only the owner can restore a platform backup.","forbidden");
    const d=C.deser(json);if(d.format!=="pf-platform-backup"||!d.platform?.meta||!Array.isArray(d.platform.users))throw err("This is not a PF Automation platform backup.");
    const old=pdb?await all("companies"):[];
    const tx=pdb.transaction(STORES,"readwrite");STORES.forEach(s=>tx.objectStore(s).clear());tx.objectStore("meta").put(d.platform.meta,"main");
    for(const s of ["companies","users","memberships","auditLog"])d.platform[s].forEach(v=>tx.objectStore(s).put(v));await txP(tx);
    for(const c of d.platform.companies){const idb=await openCompanyDB(c.id),t=idb.transaction("kv","readwrite"),s=t.objectStore("kv");s.clear();Object.entries(d.companyData[c.id]||{}).forEach(([k,v])=>s.put(v,k));await txP(t);idb.close()}
    for(const c of old)if(!d.platform.companies.some(x=>x.id===c.id))await deleteDB("pfCompany_"+c.id);
    meta=d.platform.meta}
  async function markLegacyImported(){requireOwner();meta={...meta,legacyImported:true};await put("meta",meta,"main")}
  const legacyImported=()=>!!(meta&&meta.legacyImported);

  /* ---------- Legacy (single-company) data from the previous version ---------- */
  async function readLegacy(){
    try{if(indexedDB.databases){const l=await indexedDB.databases();if(!l.some(x=>x.name===LEGACY_DB))return null}
      const idb=await new Promise((ok,fail)=>{const q=indexedDB.open(LEGACY_DB);q.onupgradeneeded=()=>q.transaction.abort();q.onsuccess=()=>ok(q.result);q.onerror=()=>fail(q.error)});
      if(!idb.objectStoreNames.contains("kv")){idb.close();return null}
      const tx=idb.transaction("kv"),s=tx.objectStore("kv"),k=s.getAllKeys(),v=s.getAll();await txP(tx);idb.close();
      return k.result.length?{keys:k.result,vals:v.result}:null}catch{return null}}

  return {session,err,uid,lc,openPlatform,loadMeta,isSetUp,ownerPub,get,all,put,audit,auditAppend,readAudit,verifyAudit,checkPassword,setupOwner,recoverOwner,login,logout,changeOwnPassword,
    companiesFor,enterCompany,leaveCompany,can,require,requireOwner,openCompanyDB,readParts,writeParts,createCompany,updateCompany,setCompanyStatus,listUsers,createUser,setMembership,removeMembership,
    setUserStatus,ownerKey:memberKey,resetPassword,resetCompanyPasswords,tempPassword,exportPlatform,importPlatform,readLegacy,txP,markLegacyImported,legacyImported}
})();
