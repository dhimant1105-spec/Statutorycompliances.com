"use strict";
/* PF Automation - Owner console (Admin 1): companies, users, cross-company ECR reports, audit log, backups. */
const OWNER_TITLES={oCompanies:"Companies",oUsers:"Users",oReports:"ECR reports",oAudit:"Audit log",oAccount:"Account & backup"};
const ROLE_NAMES={owner:"Owner (Admin 1)",admin2:"Admin 2",view:"View"};
let ownerPage="oCompanies", legacyData=null, legacyChecked=false, editingCompany=null, logoData, accessUser=null, tempList=[];
const fmtTime=iso=>iso?new Date(iso).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"medium"}):"";
const guarded=fn=>async(...a)=>{try{return await fn(...a)}catch(e){toast(e.message||"Something went wrong")}};

function ownerGo(page){
  ownerPage=page;document.querySelectorAll(".opage").forEach(x=>x.classList.toggle("active",x.id===page));
  document.querySelectorAll(".onav").forEach(x=>x.classList.toggle("active",x.dataset.opage===page));
  $("ownerTitle").textContent=OWNER_TITLES[page];
  ({oCompanies:renderCompanies,oUsers:renderUsers,oReports:renderOwnerReportsPage,oAudit:()=>loadAudit(true),oAccount:()=>{}})[page]()}
document.querySelectorAll(".onav").forEach(b=>b.onclick=()=>ownerGo(b.dataset.opage));
async function openOwnerConsole(){
  PF.leaveCompany();closeCompany();showScreen("ownerShell");
  $("ownerWho").textContent=`${PF.session.user.displayName} · ${ROLE_NAMES.owner}`;if(!$("orMonth").value)$("orMonth").value=monthNow();ownerGo("oCompanies")}
$("ownerLogout").onclick=()=>signOut();

/* ---------- Company data helpers (owner can open any company) ---------- */
async function loadDataFor(id){const key=await PF.ownerKey(id),h=await PF.openCompanyDB(id);try{return dbFromParts(await PF.readParts(h,key))}finally{h.close()}}
async function initCompanyData(id,key,data){const h=await PF.openCompanyDB(id);try{await PF.writeParts(h,key,partsOf(data),true)}finally{h.close()}}
/* The calculation code reads the global `db`; swap it in for one synchronous computation. */
function withData(data,fn){const saved={db,index};db=data;reindex();try{return fn()}finally{db=saved.db;index=saved.index}}

/* ---------- Logo: shrink to 256 px and keep as a small data URL ---------- */
function processLogo(file){return new Promise((ok,fail)=>{
  if(!file)return ok(undefined);if(!/^image\//.test(file.type))return fail(new Error("The logo must be an image file."));if(file.size>5*1024*1024)return fail(new Error("The logo file is larger than 5 MB."));
  const img=new Image(),url=URL.createObjectURL(file);
  img.onload=()=>{const sc=Math.min(1,256/Math.max(img.width,img.height)),cv=document.createElement("canvas");cv.width=Math.max(1,Math.round(img.width*sc));cv.height=Math.max(1,Math.round(img.height*sc));cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);URL.revokeObjectURL(url);
    let out=cv.toDataURL("image/png");if(out.length>180000)out=cv.toDataURL("image/jpeg",.85);ok(out)};
  img.onerror=()=>{URL.revokeObjectURL(url);fail(new Error("Could not read that image."))};img.src=url})}

/* ---------- Companies ---------- */
async function renderCompanies(){
  const [cs,ms]=await Promise.all([PF.all("companies"),PF.all("memberships")]);cs.sort((a,b)=>a.name.localeCompare(b.name));
  $("companyRows").innerHTML=cs.map(c=>`<tr><td class="logo-cell">${c.logo?`<img alt="" src="${esc(c.logo)}">`:'<span class="muted">-</span>'}</td><td><b>${esc(c.name)}</b></td><td>${esc(c.establishmentCode)}</td><td class="status-${c.status}">${c.status==="active"?"Active":"Deactivated"}</td><td>${ms.filter(m=>m.companyId===c.id).length}</td>
    <td><div class="btn-row-wrap"><button class="btn btn-primary btn-small" data-copen="${c.id}">Open</button><button class="btn btn-outline btn-small" data-cedit="${c.id}">Edit</button><button class="btn btn-outline btn-small" data-ctoggle="${c.id}">${c.status==="active"?"Deactivate":"Activate"}</button><button class="btn btn-outline btn-small" data-creset="${c.id}">Reset passwords</button></div></td></tr>`).join("");
  $("companyEmpty").hidden=cs.length>0;
  const find=id=>cs.find(c=>c.id===id);
  document.querySelectorAll("[data-copen]").forEach(b=>b.onclick=()=>chooseCompany(b.dataset.copen));
  document.querySelectorAll("[data-cedit]").forEach(b=>b.onclick=()=>openCompanyDialog(find(b.dataset.cedit)));
  document.querySelectorAll("[data-ctoggle]").forEach(b=>b.onclick=guarded(async()=>{const c=find(b.dataset.ctoggle),to=c.status==="active"?"inactive":"active";
    if(to==="inactive"&&!confirm(`Deactivate ${c.name}? Its Admin 2 and View users will not be able to open it.`))return;await PF.setCompanyStatus(c.id,to);renderCompanies();toast(`${c.name} ${to==="active"?"activated":"deactivated"}`)}));
  document.querySelectorAll("[data-creset]").forEach(b=>b.onclick=guarded(async()=>{const c=find(b.dataset.creset);
    if(!confirm(`Reset the passwords of every user assigned to ${c.name}? Each gets a new temporary password. Users who also belong to other companies are reset for those too.`))return;
    busy(true);try{const list=await PF.resetCompanyPasswords(c.id);if(!list.length)toast("No users are assigned to this company.");else showTemp(list)}finally{busy(false)}}));
  if(!legacyChecked){legacyChecked=true;legacyData=null;if(!PF.legacyImported()){const d=await readLegacyDB();if(d&&(d.employees.length||Object.keys(d.wages).length))legacyData=d}}
  $("legacyBanner").hidden=!legacyData}
$("newCompany").onclick=()=>openCompanyDialog(null);
$("importLegacy").onclick=()=>openCompanyDialog(null,true);
function openCompanyDialog(c,fromLegacy){
  editingCompany=c||null;logoData=undefined;$("companyTitle").textContent=c?"Edit company":"New company";
  $("cName").value=c?c.name:"";$("cCode").value=c?c.establishmentCode:"";$("cLogo").value="";$("companyError").textContent="";
  const prev=$("cLogoPreview");prev.hidden=!(c&&c.logo);prev.src=c&&c.logo?c.logo:"";
  $("cLegacyRow").hidden=!fromLegacy;$("cLegacy").checked=!!fromLegacy;$("companyDialog").showModal()}
$("cLogo").onchange=async()=>{try{logoData=await processLogo($("cLogo").files[0]);const p=$("cLogoPreview");if(logoData){p.src=logoData;p.hidden=false}$("companyError").textContent=""}catch(e){logoData=undefined;$("cLogo").value="";$("companyError").textContent=e.message}};
$("companyCancel").onclick=()=>$("companyDialog").close();
$("companyForm").onsubmit=async ev=>{ev.preventDefault();$("companyError").textContent="";busy(true);
  try{const f={name:$("cName").value,establishmentCode:$("cCode").value};
    if(editingCompany)await PF.updateCompany(editingCompany.id,{...f,logo:logoData});
    else{const useLegacy=!$("cLegacyRow").hidden&&$("cLegacy").checked&&legacyData;
      const {company,key}=await PF.createCompany({...f,logo:logoData||""});
      const data=useLegacy?legacyData:emptyDB();data.financialYears=[...fyIdsFor(data)].sort().reverse().map(id=>({id,status:"open"}));
      await initCompanyData(company.id,key,data);
      if(useLegacy){await PF.markLegacyImported();legacyData=null;PF.audit("company.legacy_imported",`Imported data from the previous version: ${data.employees.length} employees`,{companyId:company.id,companyName:company.name,count:data.employees.length})}}
    $("companyDialog").close();await renderCompanies();toast("Company saved")}
  catch(e){$("companyError").textContent=e.message}finally{busy(false)}};

/* ---------- Users ---------- */
async function renderUsers(){
  const users=await PF.listUsers();users.sort((a,b)=>a.username.localeCompare(b.username));
  $("userRows").innerHTML=users.map(u=>`<tr><td><b>${esc(u.username)}</b>${u.mustChange?' <span class="badge">temp password</span>':""}</td><td>${esc(u.displayName)}</td><td>${u.memberships.map(m=>`${esc(m.companyName)} - ${ROLE_NAMES[m.role]}`).join("<br>")||'<span class="muted">No company</span>'}</td><td class="status-${u.status==="active"?"active":"inactive"}">${u.status==="active"?"Active":"Disabled"}</td>
    <td><div class="btn-row-wrap"><button class="btn btn-outline btn-small" data-uaccess="${u.id}">Company access</button><button class="btn btn-outline btn-small" data-ureset="${u.id}">Reset password</button><button class="btn btn-outline btn-small" data-utoggle="${u.id}">${u.status==="active"?"Disable":"Enable"}</button></div></td></tr>`).join("");
  $("userEmpty").hidden=users.length>0;
  const find=id=>users.find(u=>u.id===id);
  document.querySelectorAll("[data-uaccess]").forEach(b=>b.onclick=guarded(()=>openAccessDialog(find(b.dataset.uaccess))));
  document.querySelectorAll("[data-ureset]").forEach(b=>b.onclick=guarded(async()=>{const u=find(b.dataset.ureset);if(!confirm(`Reset the password of ${u.username}?`))return;const t=PF.tempPassword();busy(true);try{await PF.resetPassword(u.id,t);showTemp([{username:u.username,displayName:u.displayName,company:u.memberships.map(m=>m.companyName).join(", "),temporaryPassword:t}]);renderUsers()}finally{busy(false)}}));
  document.querySelectorAll("[data-utoggle]").forEach(b=>b.onclick=guarded(async()=>{const u=find(b.dataset.utoggle);await PF.setUserStatus(u.id,u.status==="active"?"disabled":"active");renderUsers()}))}
async function fillCompanySelect(sel,all){const cs=(await PF.all("companies")).sort((a,b)=>a.name.localeCompare(b.name));sel.innerHTML=cs.map(c=>`<option value="${c.id}">${esc(c.name)}${c.status==="active"?"":" (deactivated)"}</option>`).join("");return cs}
$("newUser").onclick=guarded(async()=>{const cs=await fillCompanySelect($("uCompany"));if(!cs.length){toast("Create a company first.");return}
  ["uName","uDisplay"].forEach(i=>$(i).value="");$("uPass").value=PF.tempPassword();$("uRole").value="admin2";$("userError").textContent="";$("userDialog").showModal()});
$("uGen").onclick=()=>$("uPass").value=PF.tempPassword();
$("userCancel").onclick=()=>$("userDialog").close();
$("userForm").onsubmit=async ev=>{ev.preventDefault();$("userError").textContent="";busy(true);
  try{const company=$("uCompany").selectedOptions[0].textContent.replace(" (deactivated)",""),temp=$("uPass").value;
    const u=await PF.createUser({username:$("uName").value,displayName:$("uDisplay").value,password:temp,companyId:$("uCompany").value,role:$("uRole").value});
    $("userDialog").close();await renderUsers();showTemp([{username:u.username,displayName:u.displayName,company,temporaryPassword:temp}])}
  catch(e){$("userError").textContent=e.message}finally{busy(false)}};
async function openAccessDialog(u){accessUser=u;await fillCompanySelect($("aCompany"));$("accessTitle").textContent=`Company access: ${u.username}`;
  $("accessCurrent").innerHTML=u.memberships.length?u.memberships.map(m=>`${esc(m.companyName)} - ${ROLE_NAMES[m.role]}`).join("<br>"):"Not assigned to any company.";$("accessError").textContent="";$("accessDialog").showModal()}
$("accessClose").onclick=()=>$("accessDialog").close();
$("accessForm").onsubmit=async ev=>{ev.preventDefault();$("accessError").textContent="";try{await PF.setMembership(accessUser.id,$("aCompany").value,$("aRole").value);$("accessDialog").close();renderUsers();toast("Access updated")}catch(e){$("accessError").textContent=e.message}};
$("accessRemove").onclick=async()=>{try{if(!confirm("Remove this user's access to the selected company?"))return;await PF.removeMembership(accessUser.id,$("aCompany").value);$("accessDialog").close();renderUsers();toast("Access removed")}catch(e){$("accessError").textContent=e.message}};
function showTemp(list){tempList=list;$("tempRows").innerHTML=list.map(x=>`<tr><td><b>${esc(x.username)}</b></td><td>${esc(x.displayName)}</td><td>${esc(x.company)}</td><td><code>${esc(x.temporaryPassword)}</code></td></tr>`).join("");$("tempDialog").showModal()}
$("tempClose").onclick=()=>{$("tempDialog").close();tempList=[];$("tempRows").innerHTML=""};
$("tempDownload").onclick=()=>downloadCSV("Temporary_passwords.csv",[["Username","Name","Company","Temporary password"],...tempList.map(x=>[x.username,x.displayName,x.company,x.temporaryPassword])]);

/* ---------- Cross-company ECR reports ---------- */
const OR_SUMMARY_HEAD=["Company","Establishment Code","Company Status","Wage Month","Financial Year","Wage Type","ECR Filing Status","Filing Date","Payment Date","TRRN","Challan Amount","Member Count","Superannuated Members","Total Remittance"];
const OR_DETAIL_HEAD=["Company","Establishment Code","Wage Month","Wage Type","ECR Filing Status","TRRN","Employee Code","Member Name","UAN","SBU","Date of Birth","Pension Member","Superannuation","Gross Wages","PF Wages / Arrear EPF Wages","EPS Wages","EDLI Wages","Employee EPF","EPS","Employer EPF","Admin Charges","EDLI Charges","NCP Days","Refund of Advances","Remarks"];
async function renderOwnerReportsPage(){const keep=new Set([...$("orCompanies").selectedOptions].map(o=>o.value));await fillCompanySelect($("orCompanies"));[...$("orCompanies").options].forEach(o=>o.selected=keep.has(o.value))}
async function buildOwnerReport(){
  const month=$("orMonth").value;if(!month)throw new Error("Select a wage month.");
  const sel=[...$("orCompanies").selectedOptions].map(o=>o.value),typeSel=$("orType").value,types=typeSel==="All"?TYPES:[typeSel];
  let companies=(await PF.all("companies")).sort((a,b)=>a.name.localeCompare(b.name));if(sel.length)companies=companies.filter(c=>sel.includes(c.id));
  const summary=[],detail=[];
  for(const co of companies){
    const data=await loadDataFor(co.id);
    withData(data,()=>{for(const t of types){
      const items=itemsFor(month,t),f=filingFor(month,t),status=items.length?f.status:"No wage data";
      summary.push([co.name,co.establishmentCode,co.status==="active"?"Active":"Deactivated",month,fyOf(month),t,status,showDate(f.filingDate),showDate(f.paymentDate),f.trrn,f.challanAmount,items.length,items.filter(x=>x.remarks).length,items.reduce((s,x)=>s+totalOf(x.c),0)]);
      for(const {w,e,c,allRemarks} of items){const arr=t==="Arrears";
        detail.push([co.name,co.establishmentCode,month,t,status,f.trrn,e.code,e.name,e.uan,e.sbu,showDate(e.dob),yn(e.pension),yn(e.superannuated),arr?"":r(w.gross),arr?c.epf:c.pf,c.epsW,c.edliW,c.employee,c.eps,c.cpf,c.admin,c.edli,arr?"":w.ncp,arr?"":r(w.refund),allRemarks])}}})}
  return {summary,detail,month,typeSel,companies:companies.length}}
async function runOwnerReport(kind){busy(true);try{
  const rep=await buildOwnerReport();
  $("orRows").innerHTML=rep.summary.map(s=>`<tr><td><b>${esc(s[0])}</b></td><td>${esc(s[1])}</td><td>${s[5]}</td><td>${s[6]==="Filed"?'<span class="badge">Filed</span>':s[6]==="Draft"?'<span class="badge warn">Draft</span>':'<span class="muted">'+s[6]+"</span>"}</td><td>${esc(s[7])}</td><td>${esc(s[8])}</td><td>${esc(s[9])}</td><td>${s[11].toLocaleString("en-IN")}</td><td>${money(s[13])}</td></tr>`).join("");
  $("orEmpty").hidden=rep.summary.length>0;$("orEmpty").textContent="No companies match.";
  if(kind==="summary"){downloadCSV(`ECR_Summary_${rep.month}_${rep.typeSel}.csv`,[OR_SUMMARY_HEAD,...rep.summary]);PF.audit("owner.ecr_report",`Downloaded cross-company ECR summary for ${rep.month} (${rep.companies} companies)`,{companyId:null,count:rep.summary.length})}
  if(kind==="detail"){if(!rep.detail.length){toast("No member records for this month and selection.");return}downloadCSV(`ECR_Member_Details_${rep.month}_${rep.typeSel}.csv`,[OR_DETAIL_HEAD,...rep.detail]);PF.audit("owner.ecr_report",`Downloaded cross-company ECR member details for ${rep.month} (${rep.companies} companies)`,{companyId:null,count:rep.detail.length})}
 }catch(e){toast(e.message)}finally{busy(false)}}
$("orPreview").onclick=()=>runOwnerReport("preview");$("orSummary").onclick=()=>runOwnerReport("summary");$("orDetail").onclick=()=>runOwnerReport("detail");

/* ---------- Audit log ---------- */
let auRows=[],auLast=0,auMore=false,auCompanies=[];
async function loadAudit(reset){
  try{if(reset){auRows=[];auLast=0;auCompanies=await PF.all("companies");const sel=$("auCompany"),keep=sel.value;sel.innerHTML='<option value="">All companies</option><option value="__none">Platform (no company)</option>'+auCompanies.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join("");sel.value=keep}
    busy(true);const r=await PF.readAudit(auLast||undefined,500);auRows.push(...r.rows);auLast=r.lastSeq;auMore=r.hasMore;renderAudit()}
  catch(e){toast(e.message)}finally{busy(false)}}
function auFiltered(){
  const co=$("auCompany").value,u=$("auUser").value.trim().toLowerCase(),a=$("auAction").value.trim().toLowerCase(),from=$("auFrom").value,to=$("auTo").value;
  return auRows.filter(x=>{if(co==="__none"&&x.companyId)return false;if(co&&co!=="__none"&&x.companyId!==co)return false;
    if(u&&!`${x.userName} ${x.displayName}`.toLowerCase().includes(u))return false;if(a&&!`${x.action} ${x.summary}`.toLowerCase().includes(a))return false;
    const day=x.ts?new Date(x.ts).toLocaleDateString("en-CA"):"";if(from&&day<from)return false;if(to&&day>to)return false;return true})}
const auCompanyName=x=>x.companyId?(auCompanies.find(c=>c.id===x.companyId)?.name||x.companyName||"(deleted)"):"Platform";
function renderAudit(){
  const f=auFiltered(),shown=f.slice(0,1000);
  $("auRows").innerHTML=shown.map(x=>`<tr><td>${esc(fmtTime(x.ts))}</td><td>${esc(auCompanyName(x))}</td><td>${esc(x.displayName||x.userName||"")}${x.userName?` <span class="muted">(${esc(x.userName)})</span>`:""}</td><td>${esc(ROLE_NAMES[x.role]||x.role||"")}</td><td>${esc(x.fy||"")}</td><td><span class="tag">${esc(x.action)}</span></td><td style="white-space:normal;min-width:280px">${esc(x.summary||"")}</td></tr>`).join("");
  $("auEmpty").hidden=f.length>0;$("auMore").hidden=!auMore;$("auCount").textContent=`${f.length.toLocaleString("en-IN")} matching of ${auRows.length.toLocaleString("en-IN")} loaded${f.length>shown.length?` (first ${shown.length} shown, download for all)`:""}`}
["auCompany","auUser","auAction","auFrom","auTo"].forEach(id=>$(id).oninput=renderAudit);
$("auMore").onclick=()=>loadAudit(false);
$("auDownload").onclick=()=>{const f=auFiltered();if(!f.length){toast("No entries to download");return}
  downloadCSV("Audit_log.csv",[["Entry","Time","Company","User","Name","Role","Financial Year","Action","What happened","Count","Details"],...f.map(x=>[x.seq,x.ts,auCompanyName(x),x.userName,x.displayName,x.role,x.fy,x.action,x.summary,x.count??"",x.detail?JSON.stringify(x.detail):""])]);PF.audit("owner.audit_downloaded",`Downloaded audit log (${f.length} entries)`,{companyId:null})};
$("auVerify").onclick=guarded(async()=>{busy(true);try{const r=await PF.verifyAudit();alert(`${r.message}\n${r.count.toLocaleString("en-IN")} entries checked.`)}finally{busy(false)}});

/* ---------- Owner account and platform backup ---------- */
$("ownerPwForm").onsubmit=async ev=>{ev.preventDefault();$("opError").textContent="";busy(true);
  try{await PF.changeOwnPassword($("opOld").value,$("opNew").value);$("opOld").value=$("opNew").value="";toast("Password changed")}catch(e){$("opError").textContent=e.message}finally{busy(false)}};
$("platformExport").onclick=guarded(async()=>{busy(true);try{const data=await PF.exportPlatform();download(`PF_Platform_Backup_${new Date().toLocaleDateString("en-CA")}.json`,JSON.stringify(data),"application/json");PF.audit("platform.exported","Downloaded platform backup (encrypted)",{companyId:null})}finally{busy(false)}});
$("platformImport").onchange=async ev=>{const f=ev.target.files[0];if(!f)return;
  try{if(!confirm("Restore this backup? Everything currently in this browser (companies, users, audit log) will be replaced."))return;busy(true);await PF.importPlatform(JSON.parse(await f.text()));alert("Backup restored. The page will reload; sign in with the owner password from the backup.");location.reload()}
  catch(e){toast(e.message||"Invalid backup file")}finally{busy(false);ev.target.value=""}};
