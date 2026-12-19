"use strict";
/* PF Automation - start-up, sign-in flow, company and financial-year selection, session timeout. */
const IDLE_MS=30*60*1000;
const SCREENS=["authScreen","appShell","ownerShell"], PANES=["setupPane","recoveryPane","loginPane","recoverPane","changePwPane","companyPane","fyPane","fatalPane"];
let idleTimer=null, lastActivity=0, pendingLogin=null;
const showScreen=id=>SCREENS.forEach(s=>$(s).hidden=s!==id);
function showPane(id){showScreen("authScreen");PANES.forEach(p=>$(p).hidden=p!==id);const f=$(id).querySelector("input:not([type=file]):not([type=checkbox])");if(f)setTimeout(()=>f.focus(),30)}
const setMsg=(id,t)=>{$(id).textContent=t||""};
function busy(on){document.body.classList.toggle("busy",on);document.querySelectorAll("button[type=submit]").forEach(b=>b.disabled=on)}

/* ---------- Session timeout ---------- */
function resetIdle(){clearTimeout(idleTimer);if(PF.session.user)idleTimer=setTimeout(()=>signOut("You were signed out after 30 minutes of inactivity."),IDLE_MS)}
["click","keydown","touchstart"].forEach(e=>document.addEventListener(e,()=>{const n=Date.now();if(n-lastActivity>5000){lastActivity=n;resetIdle()}},true));

/* ---------- Leaving a company / signing out ---------- */
function closeCompany(){if(idb){idb.close();idb=null}db=emptyDB();index=new Map();selected.clear()}
async function signOut(message){
  clearTimeout(idleTimer);try{await PF.logout()}catch(e){}
  closeCompany();showLogin(message)}
function showLogin(message){["lUser","lPass","rKey","rPass","cpOld","cpNew","cpNew2"].forEach(i=>$(i).value="");setMsg("loginError",message);showPane("loginPane")}

/* ---------- First run ---------- */
$("setupPane").onsubmit=async ev=>{ev.preventDefault();setMsg("setupError","");
  const p=$("sPass").value;if(p!==$("sPass2").value)return setMsg("setupError","The two passwords do not match.");
  busy(true);try{const key=await PF.setupOwner({username:$("sUser").value,displayName:$("sName").value,password:p});pendingLogin={u:$("sUser").value,p};
    $("recoveryKey").textContent=key;$("recoveryAck").checked=false;$("recoveryContinue").disabled=true;showPane("recoveryPane")}
  catch(e){setMsg("setupError",e.message)}finally{busy(false)}};
$("sRestore").onchange=async ev=>{const f=ev.target.files[0];if(!f)return;busy(true);
  try{await PF.importPlatform(JSON.parse(await f.text()));alert("Backup restored. Sign in with the owner password from the backup.");location.reload()}catch(e){setMsg("setupError",e.message||"Invalid backup file")}finally{busy(false);ev.target.value=""}};
$("recoveryAck").onchange=()=>$("recoveryContinue").disabled=!$("recoveryAck").checked;
$("copyRecovery").onclick=async()=>{try{await navigator.clipboard.writeText($("recoveryKey").textContent);toast("Recovery key copied")}catch(e){toast("Select the key and copy it manually")}};
$("downloadRecovery").onclick=()=>download("PF-Owner-Recovery-Key.txt",`PF Automation owner recovery key\r\n\r\n${$("recoveryKey").textContent}\r\n\r\nKeep this file offline. Anyone with this key can reset the owner password.\r\n`);
$("recoveryContinue").onclick=async()=>{const c=pendingLogin;pendingLogin=null;$("recoveryKey").textContent="";busy(true);try{await doLogin(c.u,c.p)}catch(e){showLogin(e.message)}finally{busy(false)}};

/* ---------- Sign in ---------- */
async function doLogin(u,p){const user=await PF.login(u,p);resetIdle();await afterLogin(user)}
$("loginPane").onsubmit=async ev=>{ev.preventDefault();setMsg("loginError","");busy(true);
  try{await doLogin($("lUser").value,$("lPass").value)}catch(e){setMsg("loginError",e.message)}finally{$("lPass").value="";busy(false)}};
$("showRecover").onclick=()=>{setMsg("recoverError","");showPane("recoverPane")};
$("recoverBack").onclick=()=>showLogin();
$("recoverPane").onsubmit=async ev=>{ev.preventDefault();setMsg("recoverError","");busy(true);
  try{await PF.recoverOwner($("rKey").value,$("rPass").value);showLogin("Owner password changed. Sign in with the new password.")}catch(e){setMsg("recoverError",e.message)}finally{busy(false)}};

async function afterLogin(user){
  if(user.mustChange){setMsg("cpError","");showPane("changePwPane");return}
  if(user.isOwner){await openOwnerConsole();return}
  const list=await PF.companiesFor(user),active=list.filter(x=>x.company.status==="active");
  if(!list.length)return signOut("No company has been assigned to this account yet. Contact the owner.");
  if(!active.length)return signOut("Your company is deactivated. Contact the owner.");
  if(active.length===1)return chooseCompany(active[0].company.id);
  $("companyList").innerHTML=list.map(({company:c,role})=>`<button class="pick" data-company="${c.id}" ${c.status==="active"?"":"disabled"}>${c.logo?`<img alt="" src="${esc(c.logo)}">`:""}<span><b>${esc(c.name)}</b><small>${esc(c.establishmentCode)} · ${ROLE_NAMES[role]}${c.status==="active"?"":" · Deactivated"}</small></span></button>`).join("");
  document.querySelectorAll("[data-company]").forEach(b=>b.onclick=()=>chooseCompany(b.dataset.company));
  showPane("companyPane")}
$("companyLogout").onclick=()=>signOut();

/* Forced password change (temporary password set by the owner). */
$("changePwPane").onsubmit=async ev=>{ev.preventDefault();setMsg("cpError","");
  if($("cpNew").value!==$("cpNew2").value)return setMsg("cpError","The new passwords do not match.");busy(true);
  try{await PF.changeOwnPassword($("cpOld").value,$("cpNew").value);["cpOld","cpNew","cpNew2"].forEach(i=>$(i).value="");await afterLogin(PF.session.user)}catch(e){setMsg("cpError",e.message)}finally{busy(false)}};
$("cpCancel").onclick=()=>signOut();

/* ---------- Company and financial year ---------- */
async function chooseCompany(id){
  busy(true);
  try{await PF.enterCompany(id);await loadCompanyData();renderFYList()}
  catch(e){PF.leaveCompany();closeCompany();if(PF.session.user&&PF.session.user.isOwner)toast(e.message);else await signOut(e.message);return}
  finally{busy(false)}}
function renderFYList(){
  $("fyCompany").textContent=PF.session.companyName;
  $("fyList").innerHTML=db.financialYears.map(f=>{const b=fyBounds(f.id);return `<button class="pick" data-fy="${f.id}"><span><b>Financial year ${f.id}</b><small>${b.min} to ${b.max}${f.status==="closed"?" · Closed (read-only for wages and filing)":""}</small></span></button>`}).join("");
  document.querySelectorAll("[data-fy]").forEach(b=>b.onclick=()=>chooseFY(b.dataset.fy));
  showPane("fyPane")}
async function chooseFY(fy){PF.session.fy=fy;await PF.audit("fy.selected",`Selected financial year ${fy}`);await enterApp()}
$("fyBack").onclick=async()=>{if(PF.session.user.isOwner){await openOwnerConsole();return}
  const list=(await PF.companiesFor(PF.session.user)).filter(x=>x.company.status==="active");PF.leaveCompany();closeCompany();if(list.length>1)afterLogin(PF.session.user);else signOut()};
async function enterApp(){
  const company=await PF.get("companies",PF.session.companyId);
  showScreen("appShell");
  $("brandName").textContent=company.name;$("brandCode").textContent=company.establishmentCode;
  $("brandMark").innerHTML=company.logo?`<img alt="" src="${esc(company.logo)}">`:"PF";
  $("whoPill").textContent=`${PF.session.user.displayName} · ${ROLE_NAMES[PF.session.role]}`;
  $("fyChip").textContent=`FY ${PF.session.fy} ▾`;
  applyFY();go("dashboard");resetIdle();
  PF.audit("company.opened",`Opened ${company.name}, financial year ${PF.session.fy}`)}
$("fyChip").onclick=()=>renderFYList();
$("backToOwner").onclick=()=>openOwnerConsole();
$("logoutBtn").onclick=()=>signOut();

/* Keep month pickers inside the selected financial year (typed values can bypass min/max). */
["wageMonth","ecrMonth","reportMonth"].forEach(id=>{const el=$(id),orig=el.onchange;
  el.onchange=ev=>{if(el.min&&(el.value<el.min||el.value>el.max)){el.value=clampMonth({min:el.min,max:el.max});toast(`Choose a month inside financial year ${PF.session.fy}.`)}if(orig)orig.call(el,ev)}});

/* ---------- Start ---------- */
(async function boot(){
  if(!window.crypto||!crypto.subtle){$("fatalText").textContent="Secure cryptography is not available. Open the site over https:// (GitHub Pages) or from http://localhost.";showPane("fatalPane");return}
  if(!window.indexedDB){$("fatalText").textContent="This browser does not provide local storage (IndexedDB). Use a normal (non-private) window.";showPane("fatalPane");return}
  try{await PF.openPlatform();await PF.loadMeta()}catch(e){$("fatalText").textContent="This browser is blocking local storage. Use a normal (non-private) window.";showPane("fatalPane");return}
  navigator.storage?.persist?.().catch(()=>{});
  if(PF.isSetUp())showLogin();else{setMsg("setupError","");showPane("setupPane")}
  document.body.dataset.ready="1";
})();
