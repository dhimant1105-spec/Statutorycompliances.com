"use strict";
const $=id=>document.getElementById(id), LEGACY_KEY="pfEcrAutomation_v1", DB_NAME="pfEcrAutomation", STORE="kv";
const MAX_EMPLOYEES=50000, PAGE_SIZE=100, PREVIEW_LINES=200, SUPER_AGE=58, TYPES=["Regular","Arrears","Supplement"];
const defaults={mpfRate:12,epsRate:8.33,adminRate:0.5,edliRate:0.5,epsCeiling:15000,edliCeiling:15000};
const emptyDB=()=>({employees:[],wages:{},settings:{...defaults},filing:{},rejected:{},masterRejected:[],financialYears:[],penalty:{},holds:{}});
let db=emptyDB(), index=new Map(), selected=new Set(), idb=null;
const pages={employees:1,wages:1,ecr:1,reports:1};

/* ---------- Storage: one encrypted IndexedDB per company (see platform.js) ---------- */
function partsOf(d){const p=new Map([["employees",d.employees],["settings",d.settings],["filing",d.filing],["masterRejected",d.masterRejected],["financialYears",d.financialYears],["penalty",d.penalty],["holds",d.holds]]);Object.entries(d.wages).forEach(([m,o])=>Object.entries(o).forEach(([t,a])=>p.set(`wages|${m}|${t}`,a)));Object.entries(d.rejected).forEach(([k,a])=>p.set(`rejected|${k}`,a));return p}
async function save(...names){try{PF.require("data.write");const p=partsOf(db);await PF.writeParts(idb,PF.session.companyKey,names.map(k=>[k,p.get(k)]).filter(x=>x[1]!==undefined));return true}catch(e){toast(e.code==="forbidden"?e.message:"Could not save. Check free disk space and export a backup.");return false}}
async function saveAll(){try{PF.require("data.write");await PF.writeParts(idb,PF.session.companyKey,partsOf(db),true);return true}catch(e){toast(e.code==="forbidden"?e.message:"Could not save. Check free disk space.");return false}}
function normaliseDB(d){const out={...emptyDB(),...d};out.employees=(d.employees||[]).map(e=>({code:String(e.code),name:e.name||"",uan:e.uan||"",sbu:e.sbu||"",dob:e.dob||"",pension:!!e.pension,superannuated:!!e.superannuated}));out.settings={...defaults,...(d.settings||{})};out.wages=d.wages||{};Object.keys(out.wages).forEach(m=>{if(Array.isArray(out.wages[m]))out.wages[m]={Regular:out.wages[m]}});out.filing=d.filing||{};out.rejected=d.rejected||{};out.masterRejected=d.masterRejected||[];out.financialYears=Array.isArray(d.financialYears)?d.financialYears:[];out.penalty=d.penalty&&typeof d.penalty==="object"?d.penalty:{};out.holds=d.holds&&typeof d.holds==="object"?d.holds:{};return out}
/* Turns stored parts (name -> value) back into one data object. */
function dbFromParts(parts){const d={wages:{},rejected:{}};parts.forEach((v,k)=>{if(k.startsWith("wages|")){const [,m,t]=k.split("|");(d.wages[m]=d.wages[m]||{})[t]=v}else if(k.startsWith("rejected|"))d.rejected[k.slice(9)]=v;else d[k]=v});return normaliseDB(d)}
async function loadCompanyData(){
  if(idb)idb.close();
  idb=await PF.openCompanyDB(PF.session.companyId);
  db=dbFromParts(await PF.readParts(idb,PF.session.companyKey));selected.clear();reindex();await syncFinancialYears();
}
/* Data saved by the previous single-company version, if this browser has any. */
async function readLegacyDB(){
  const raw=await PF.readLegacy();
  if(raw){const parts=new Map();raw.keys.forEach((k,i)=>parts.set(k,raw.vals[i]));return dbFromParts(parts)}
  const old=localStorage.getItem(LEGACY_KEY);if(old){try{return normaliseDB(JSON.parse(old))}catch(e){}}
  return null}

/* ---------- Financial year (April to March, e.g. 2026-27) ---------- */
const fyOf=m=>{const [y,mo]=m.split("-").map(Number),s=mo>=4?y:y-1;return `${s}-${String((s+1)%100).padStart(2,"0")}`};
const fyBounds=id=>{const s=Number(id.slice(0,4));return {min:`${s}-04`,max:`${s+1}-03`}};
const fyRecord=id=>db.financialYears.find(f=>f.id===id);
const fyClosed=()=>{const f=fyRecord(PF.session.fy);return !!f&&f.status==="closed"};
function fyIdsFor(d){const ids=new Set((d.financialYears||[]).map(f=>f.id));Object.keys(d.wages||{}).forEach(m=>/^\d{4}-\d{2}$/.test(m)&&ids.add(fyOf(m)));ids.add(fyOf(monthNow()));return ids}
/* Makes sure every month with data, and the current year, has a financial-year record. */
async function syncFinancialYears(){
  const have=new Set(db.financialYears.map(f=>f.id));let changed=false;
  fyIdsFor(db).forEach(id=>{if(!have.has(id)){db.financialYears.push({id,status:"open"});changed=true}});
  db.financialYears.sort((a,b)=>a.id<b.id?1:-1);
  if(changed&&PF.can("data.write"))await save("financialYears")}
function clampMonth(b){const now=monthNow();return now<b.min?b.min:now>b.max?b.max:now}
/* Limits every month picker to the selected financial year. */
function applyFY(){const b=fyBounds(PF.session.fy);["wageMonth","ecrMonth","reportMonth"].forEach(id=>{const el=$(id);el.min=b.min;el.max=b.max;if(!el.value||el.value<b.min||el.value>b.max)el.value=clampMonth(b)})}
/* ---------- Roles ---------- */
function canEdit(){if(!PF.can("data.write")){toast("Your role is View only. This action is not allowed.");return false}return true}
function canEditFY(){if(!canEdit())return false;if(fyClosed()){toast(`Financial year ${PF.session.fy} is closed. Reopen it in Configuration to make changes.`);return false}return true}
function applyRole(){
  document.body.dataset.role=PF.session.role||"";
  const lock=!PF.can("data.write")||fyClosed();["filingStatus","filingDate","paymentDate","trrn","challanAmount"].forEach(id=>$(id).disabled=lock);
  const banner=$("fyBanner");if(PF.session.companyId){const closed=fyClosed(),view=PF.session.role==="view";banner.hidden=!(closed||view);banner.textContent=closed?`Financial year ${PF.session.fy} is closed. Wages and filing details are read-only until it is reopened.`:"You have View access: you can see and download data but not change it."}}
const empView=e=>({name:e.name,uan:e.uan?"********"+e.uan.slice(-4):"",sbu:e.sbu,dob:e.dob,pension:e.pension,superannuated:e.superannuated});
function diffObj(a,b){const out={};Object.keys(b).forEach(k=>{if(JSON.stringify(a?.[k])!==JSON.stringify(b[k]))out[k]={from:a?a[k]:null,to:b[k]}});return out}

/* ---------- Helpers ---------- */
function n(v){const x=Number(String(v??"").replace(/,/g,"").trim());return Number.isFinite(x)?x:0}
function r(v){return Math.round(v)}
function money(v){return "₹"+r(v).toLocaleString("en-IN")}
function norm(s){return String(s??"").trim().toLowerCase().replace(/[^\w]/g,"")}
function lc(s){return String(s??"").trim().toLowerCase()}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
let toastTimer;function toast(s){const t=$("toast");t.textContent=s;t.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove("show"),3800)}
function monthNow(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`}
function key(m,t){return `${m}|${t}`}
function rowsFor(m,t){return (db.wages[m]&&db.wages[m][t])||[]}
function filingFor(m,t){return db.filing[key(m,t)]||{status:"Draft",filingDate:"",paymentDate:"",trrn:"",challanAmount:""}}
function reindex(){index=new Map(db.employees.map(e=>[lc(e.code),e]))}
function empOf(code){return index.get(lc(code))}
function debounce(f){let t;return (...a)=>{clearTimeout(t);t=setTimeout(()=>f(...a),250)}}
function paginate(rows,name,render){const max=Math.max(1,Math.ceil(rows.length/PAGE_SIZE));pages[name]=Math.min(Math.max(1,pages[name]),max);const p=pages[name],el=$(name+"Pager");el.hidden=rows.length<=PAGE_SIZE;el.innerHTML=`<button class="btn btn-outline btn-small" data-p="${p-1}" ${p===1?"disabled":""}>← Previous</button><span class="muted">Page ${p} of ${max}</span><button class="btn btn-outline btn-small" data-p="${p+1}" ${p===max?"disabled":""}>Next →</button>`;el.querySelectorAll("button").forEach(b=>b.onclick=()=>{pages[name]=Number(b.dataset.p);render()});return rows.slice((p-1)*PAGE_SIZE,p*PAGE_SIZE)}

/* ---------- Date of birth and superannuation ---------- */
const MONTHS=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
/* Returns YYYY-MM-DD, "" when blank, or null when invalid. Day comes before month (Indian format). */
function parseDob(v){const s=String(v??"").trim();if(!s)return "";let y,m,d,x;
  if(x=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))[,y,m,d]=x;
  else if(x=s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/))[,d,m,y]=x;
  else if(x=s.match(/^(\d{1,2})[\/.\- ]([A-Za-z]{3})[A-Za-z]*[\/.\- ](\d{4})$/)){[,d,,y]=x;m=MONTHS.indexOf(x[2].toLowerCase())+1}
  else return null;
  y=+y;m=+m;d=+d;const dt=new Date(Date.UTC(y,m-1,d));
  if(y<1900||dt.getUTCMonth()!==m-1||dt.getUTCDate()!==d||dt>new Date())return null;
  return `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`}
function showDate(iso){return iso?iso.split("-").reverse().join("-"):""}
/* True when the 58th birthday falls on or before the last day of the wage month (i.e. before the ECR filing month). */
function reached58(dob,month){if(!dob||!month)return false;const [y,m,d]=dob.split("-").map(Number),[wy,wm]=month.split("-").map(Number);return Date.UTC(y+SUPER_AGE,m-1,d)<=Date.UTC(wy,wm,0)}
/* Pension stops only for employees ticked YES. A date of birth, when present, must also confirm age 58 for that month. */
function isSuper(e,month){return e.superannuated&&(!e.dob||reached58(e.dob,month))}
function remarkFor(e,month){return isSuper(e,month)?"Superannuated":""}

/* ---------- Calculation ---------- */
function getsPension(e,month){return e.pension&&!isSuper(e,month)}
function calcRegular(w,e,month){const s=db.settings,pens=getsPension(e,month),pf=r(w.pf),mpf=r(pf*s.mpfRate/100),epsW=pens?Math.min(pf,s.epsCeiling):0,eps=pens?r(epsW*s.epsRate/100):0,cpf=mpf-eps,employee=mpf+r(w.vpf),edliW=Math.min(pf,s.edliCeiling),admin=r(pf*s.adminRate/100),edli=r(edliW*s.edliRate/100);return {pf,mpf,epsW,eps,cpf,employee,edliW,admin,edli}}
function calcArrear(w,e,month){const s=db.settings,pens=getsPension(e,month),epf=r(w.arrearEpf),epsW=pens?Math.min(r(w.arrearEps),s.epsCeiling):0,edliW=Math.min(r(w.arrearEdli),s.edliCeiling),employee=r(epf*s.mpfRate/100),eps=pens?r(epsW*s.epsRate/100):0,cpf=employee-eps;return {epf,epsW,edliW,employee,eps,cpf,admin:r(epf*s.adminRate/100),edli:r(edliW*s.edliRate/100)}}
/* Hold / remark state per wage month and type: db.holds["YYYY-MM|Type"][code] = {hold, note}. Penal damages: db.penalty["YYYY-MM|Type"] = {q7, b14}. */
function holdOf(m,t,code){const h=db.holds[key(m,t)];return (h&&h[code])||null}
function isHeld(m,t,code){const x=holdOf(m,t,code);return !!(x&&x.hold)}
function penaltyFor(m,t){const p=db.penalty[key(m,t)]||{};return {q7:Math.max(0,n(p.q7)),b14:Math.max(0,n(p.b14))}}
/* Every employee with wages for the month and type, including those on hold. */
function itemsAll(m,t){const out=[];for(const w of rowsFor(m,t)){const e=empOf(w.code);if(e){const st=holdOf(m,t,w.code),auto=remarkFor(e,m),note=st&&st.note?st.note:"";out.push({w,e,type:t,c:t==="Arrears"?calcArrear(w,e,m):calcRegular(w,e,m),remarks:auto,note,hold:!!(st&&st.hold),allRemarks:[auto,note].filter(Boolean).join("; ")})}}return out}
/* Employees that are filed: those on hold are left out of the ECR, its totals and every report. */
function itemsFor(m,t){return itemsAll(m,t).filter(x=>!x.hold)}
function totalOf(c){return c.employee+c.eps+c.cpf+c.admin+c.edli}
function lineFor({w,e,c},t){return t==="Arrears"?[e.uan,e.name,c.epf,c.epsW,c.edliW,c.employee,c.cpf,c.eps].join("#~#"):[e.uan,e.name,r(w.gross),c.pf,c.epsW,c.edliW,c.employee,c.eps,c.cpf,r(w.ncp),r(w.refund)].join("#~#")}
/* Superannuation checks run before an ECR is downloaded or marked Filed. */
function checksFor(m,t){const res={unmarked:[],early:[],noDob:[],missing:0};for(const w of rowsFor(m,t)){const e=empOf(w.code);if(!e){res.missing++;continue}if(isHeld(m,t,w.code))continue;if(!e.superannuated&&reached58(e.dob,m))res.unmarked.push(e);else if(e.superannuated&&e.dob&&!reached58(e.dob,m))res.early.push(e);if(!e.dob)res.noDob.push(e)}return res}

/* ---------- CSV ---------- */
function parseCSV(txt){const rows=[];let row=[],cell="",q=false;for(let i=0;i<txt.length;i++){const c=txt[i];if(c==='"'){if(q&&txt[i+1]==='"'){cell+='"';i++}else q=!q}else if(c===","&&!q){row.push(cell.trim());cell=""}else if((c==="\n"||c==="\r")&&!q){if(c==="\r"&&txt[i+1]==="\n")i++;row.push(cell.trim());if(row.some(x=>x!==""))rows.push(row);row=[];cell=""}else cell+=c}row.push(cell.trim());if(row.some(x=>x!==""))rows.push(row);if(!rows.length)return [];const h=rows.shift().map(norm);return rows.map(a=>Object.fromEntries(h.map((x,i)=>[x,a[i]??""])))}
function pick(o,...ks){for(const k of ks){const v=o[norm(k)];if(v!==undefined)return v}return undefined}
function csvCell(v){let t=String(v??"");if(typeof v==="string"&&/^[=+@\t\r]|^-(?!\d)/.test(t))t="'"+t;/* stop spreadsheet formula injection */return '"'+t.replace(/"/g,'""')+'"'}
function toCSV(rows){return "﻿"+rows.map(a=>a.map(csvCell).join(",")).join("\r\n")+"\r\n"}
function download(name,content,type="text/plain;charset=utf-8"){const blob=new Blob([content],{type}),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function downloadCSV(name,rows){download(name,toCSV(rows),"text/csv;charset=utf-8")}
const yes=v=>/^(yes|y|true|1)$/i.test(String(v).trim());
const yn=v=>v?"Yes":"No";

/* ---------- Navigation ---------- */
const TITLES={dashboard:"Dashboard",employees:"Employee Master",wages:"Monthly Wages",ecr:"ECR Generator",reports:"Reports",settings:"Configuration"};
let current="dashboard";
function go(page){current=page;document.querySelectorAll(".page").forEach(x=>x.classList.toggle("active",x.id===page));document.querySelectorAll(".nav").forEach(x=>x.classList.toggle("active",x.dataset.page===page));$("pageTitle").textContent=TITLES[page];refresh()}
function refresh(){({dashboard:renderDashboard,employees:renderEmployees,wages:renderWages,ecr:renderEcr,reports:renderReports,settings:loadSettings})[current]();applyRole()}
document.querySelectorAll(".nav").forEach(b=>b.onclick=()=>go(b.dataset.page));
document.querySelectorAll("[data-goto]").forEach(b=>b.onclick=()=>go(b.dataset.goto));

/* ---------- Employee master ---------- */
const MASTER_HEAD=["employee_code","employee_name","uan","sbu","date_of_birth","pension_member","superannuation"];
const masterRow=e=>[e.code,e.name,e.uan,e.sbu,showDate(e.dob),yn(e.pension),yn(e.superannuated)];
$("downloadMasterTemplate").onclick=()=>downloadCSV("employee-master-template.csv",[MASTER_HEAD]);
$("exportMaster").onclick=()=>{if(!db.employees.length){toast("No employees to download");return}downloadCSV("employee-master.csv",[MASTER_HEAD,...db.employees.map(masterRow)]);PF.audit("employees.downloaded","Downloaded employee master CSV",{count:db.employees.length})};
$("masterFile").onchange=async ev=>{const f=ev.target.files[0];if(!f)return;if(!canEdit()){ev.target.value="";return}try{
  toast("Reading employee file…");
  const rows=parseCSV(await f.text()),list=db.employees.slice(),at=new Map(list.map((e,i)=>[lc(e.code),i])),uans=new Map(list.map(e=>[e.uan,lc(e.code)])),bad=[];let add=0,upd=0;
  for(const o of rows){
    const code=String(pick(o,"employee_code","emp_code","code")??"").trim();
    if(!code){bad.push({code:"(blank)",reason:"Employee code is missing"});continue}
    const i=at.get(lc(code)),old=i===undefined?null:list[i],errors=[];
    const emp=old?{...old}:{code,name:"",uan:"",sbu:"",dob:"",pension:false,superannuated:false};
    // Blank cells keep the existing value, so a bulk update only needs the columns being changed.
    const set=(field,v,conv=x=>x)=>{const s=String(v??"").trim();if(s!=="")emp[field]=conv(s)};
    set("name",pick(o,"employee_name","name"));
    set("uan",pick(o,"uan","uan_number"));
    set("sbu",pick(o,"sbu"));
    set("pension",pick(o,"pension_member","eps_member","pension"),yes);
    set("superannuated",pick(o,"superannuation","superannuated"),yes);
    const rawDob=String(pick(o,"date_of_birth","dob","birth_date")??"").trim();
    if(rawDob){const d=parseDob(rawDob);if(d===null)errors.push(`Invalid date of birth "${rawDob}" (use DD-MM-YYYY)`);else emp.dob=d}
    if(/e\+/i.test(emp.uan))errors.push("UAN is in scientific notation; format the column as Text/Number in Excel");
    else if(emp.uan&&uans.has(emp.uan)&&uans.get(emp.uan)!==lc(code))errors.push("UAN already belongs to another employee");
    if(!old&&list.length>=MAX_EMPLOYEES)errors.push(`Employee limit of ${MAX_EMPLOYEES.toLocaleString("en-IN")} reached`);
    if(errors.length){bad.push({code,reason:errors.join("; ")});continue}
    if(old){list[i]=emp;upd++;if(old.uan!==emp.uan)uans.delete(old.uan)}else{at.set(lc(code),list.length);list.push(emp);add++}
    if(emp.uan)uans.set(emp.uan,lc(code));
  }
  db.employees=list;db.masterRejected=bad;reindex();
  if(await save("employees","masterRejected")){PF.audit("employees.uploaded",`Employee master upload "${f.name}": ${add} added, ${upd} updated, ${bad.length} rejected`,{count:add+upd,detail:{file:f.name,added:add,updated:upd,rejected:bad.length}});renderEmployees();toast(`${add} added, ${upd} updated${bad.length?", "+bad.length+" rejected":""}`)}
 }catch(x){toast("Could not read employee CSV")}ev.target.value=""};
$("downloadMasterRejected").onclick=()=>downloadCSV("Excluded_employees.csv",[["Employee Code","Reason"],...db.masterRejected.map(x=>[x.code,x.reason])]);

function filteredEmployees(){const q=$("employeeSearch").value.trim().toLowerCase(),f=$("employeeFilter").value,m=$("wageMonth").value;return db.employees.filter(e=>{if(f==="super"&&!e.superannuated)return false;if(f==="due"&&!(reached58(e.dob,m)&&!e.superannuated))return false;if(f==="nodob"&&e.dob)return false;return !q||[e.code,e.name,e.uan,e.sbu].join(" ").toLowerCase().includes(q)})}
function renderEmployees(){
  const a=filteredEmployees(),shown=paginate(a,"employees",renderEmployees),m=$("wageMonth").value;
  $("employeeRows").innerHTML=shown.map(e=>`<tr><td class="write-only"><input type="checkbox" class="pick" data-code="${esc(e.code)}" ${selected.has(e.code)?"checked":""} aria-label="Select ${esc(e.code)}"></td><td><b>${esc(e.code)}</b></td><td>${esc(e.name)}</td><td>${esc(e.uan)}</td><td>${esc(e.sbu)}</td><td>${showDate(e.dob)||'<span class="muted">Not set</span>'}${reached58(e.dob,m)&&!e.superannuated?' <span class="badge warn">58+</span>':""}</td><td>${yn(e.pension)}</td><td>${e.superannuated?'<span class="badge">YES</span>':"NO"}</td><td class="write-only"><button class="btn btn-outline btn-small" data-edit="${esc(e.code)}">Edit</button> <button class="btn btn-outline btn-small" data-delete="${esc(e.code)}">Remove</button></td></tr>`).join("");
  $("employeeEmpty").hidden=a.length>0;$("employeeEmpty").textContent=db.employees.length?"No employees match this search or filter.":"No employees yet. Add one or upload a master CSV.";
  $("employeeCount").textContent=`${a.length!==db.employees.length?a.length.toLocaleString("en-IN")+" shown of ":""}${db.employees.length.toLocaleString("en-IN")} employees (limit ${MAX_EMPLOYEES.toLocaleString("en-IN")})`;
  $("masterRejectedPanel").hidden=!db.masterRejected.length;$("masterRejectedSummary").textContent=`${db.masterRejected.length} row(s) rejected in the last upload.`;
  document.querySelectorAll(".pick").forEach(c=>c.onchange=()=>{c.checked?selected.add(c.dataset.code):selected.delete(c.dataset.code);renderBulk(shown,a)});
  document.querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>openForm(empOf(b.dataset.edit)));
  document.querySelectorAll("[data-delete]").forEach(b=>b.onclick=()=>removeEmployees(new Set([b.dataset.delete]),"Remove this employee from the master?"));
  renderBulk(shown,a);
}
function renderBulk(shown,all){$("bulkBar").hidden=!selected.size;$("bulkCount").textContent=`${selected.size.toLocaleString("en-IN")} selected`;$("selectPage").checked=shown.length>0&&shown.every(e=>selected.has(e.code));$("selectPage").onchange=ev=>{shown.forEach(e=>ev.target.checked?selected.add(e.code):selected.delete(e.code));renderEmployees()};$("selectAllFiltered").textContent=`Select all ${all.length.toLocaleString("en-IN")}`;$("selectAllFiltered").onclick=()=>{all.forEach(e=>selected.add(e.code));renderEmployees()}}
async function removeEmployees(codes,message){if(!canEdit()||!confirm(message))return;db.employees=db.employees.filter(e=>!codes.has(e.code));codes.forEach(c=>selected.delete(c));reindex();if(await save("employees")){PF.audit("employees.removed",`Removed ${codes.size} employee(s) from the master`,{count:codes.size,detail:{codes:[...codes].slice(0,200)}});renderEmployees();toast("Employee master updated")}}
$("clearSelection").onclick=()=>{selected.clear();renderEmployees()};
$("bulkDelete").onclick=()=>removeEmployees(new Set(selected),`Remove ${selected.size} selected employee(s)?`);
$("bulkApply").onclick=async()=>{if(!canEdit())return;const sbu=$("bulkSbu").value.trim(),p=$("bulkPension").value,s=$("bulkSuper").value;if(!sbu&&!p&&!s){toast("Choose at least one value to change");return}if(!confirm(`Update ${selected.size} selected employee(s)?`))return;db.employees.forEach(e=>{if(!selected.has(e.code))return;if(sbu)e.sbu=sbu;if(p)e.pension=p==="yes";if(s)e.superannuated=s==="yes"});if(await save("employees")){PF.audit("employees.bulk_update",`Bulk update of ${selected.size} employee(s)`,{count:selected.size,detail:{sbu:sbu||undefined,pension:p||undefined,superannuation:s||undefined,codes:[...selected].slice(0,200)}});$("bulkSbu").value=$("bulkPension").value=$("bulkSuper").value="";selected.clear();renderEmployees();toast("Selected employees updated")}};

let editing=null;
function openForm(e){editing=e||null;$("formTitle").textContent=e?"Edit employee":"Add employee";$("fCode").value=e?.code||"";$("fCode").readOnly=!!e;$("fName").value=e?.name||"";$("fUan").value=e?.uan||"";$("fSbu").value=e?.sbu||"";$("fDob").value=e?.dob||"";$("fPension").value=e&&!e.pension?"no":"yes";$("fSuper").value=e?.superannuated?"yes":"no";$("formError").textContent="";ageHint();$("employeeDialog").showModal()}
function ageHint(){const d=$("fDob").value,m=$("wageMonth").value;$("ageHint").textContent=!d?"":reached58(d,m)?`Has completed ${SUPER_AGE} years by ${m}. Set Superannuation to YES.`:`Completes ${SUPER_AGE} years on ${showDate((Number(d.slice(0,4))+SUPER_AGE)+d.slice(4))}.`}
$("fDob").oninput=ageHint;
$("addEmployee").onclick=()=>openForm();
$("cancelForm").onclick=()=>$("employeeDialog").close();
$("employeeForm").onsubmit=async ev=>{ev.preventDefault();if(!canEdit())return;
  const emp={code:$("fCode").value.trim(),name:$("fName").value.trim(),uan:$("fUan").value.trim(),sbu:$("fSbu").value.trim(),dob:parseDob($("fDob").value),pension:$("fPension").value==="yes",superannuated:$("fSuper").value==="yes"};
  const fail=s=>$("formError").textContent=s;
  if(!emp.code||!emp.name)return fail("Employee code and name are required.");
  if(!/^\d{12}$/.test(emp.uan))return fail("UAN must be exactly 12 digits.");
  if(!emp.dob)return fail("Enter a valid date of birth.");
  if(db.employees.some(x=>x!==editing&&x.uan===emp.uan))return fail("This UAN already belongs to another employee.");
  const before=editing?{...editing}:null;
  if(editing)Object.assign(editing,emp);else{if(empOf(emp.code))return fail("Employee code already exists.");if(db.employees.length>=MAX_EMPLOYEES)return fail("Employee limit reached.");db.employees.push(emp);reindex()}
  if(await save("employees")){PF.audit(before?"employee.updated":"employee.added",`${before?"Updated":"Added"} employee ${emp.code} (${emp.name})`,{count:1,detail:{code:emp.code,changes:before?diffObj(empView(before),empView(emp)):empView(emp)}});$("employeeDialog").close();renderEmployees();toast(editing?"Employee updated":"Employee added")}};
$("employeeSearch").oninput=debounce(()=>{pages.employees=1;renderEmployees()});
$("employeeFilter").onchange=()=>{pages.employees=1;renderEmployees()};

/* ---------- Monthly wages ---------- */
function selectedType(){return $("wageType").value}
function wageTemplate(){return selectedType()==="Arrears"?["employee_code","arrear_epf_wages","arrear_eps_wages","arrear_edli_wages"]:["employee_code","gross_wages","pf_wages","vpf","ncp_days","refund_advances"]}
$("downloadWageTemplate").onclick=()=>downloadCSV(`${selectedType().toLowerCase()}-wages-template.csv`,[wageTemplate()]);
$("wageType").onchange=()=>{pages.wages=1;renderWages()};
function validateRegular(o,emp){const gross=n(pick(o,"gross_wages","gross")),pf=n(pick(o,"pf_wages","epf_wages","pf")),vpf=n(pick(o,"vpf","voluntary_pf")),ncp=n(pick(o,"ncp_days","ncp")),refund=n(pick(o,"refund_advances","refund"));const errors=[];if(!emp)errors.push("Employee code not found in master");if(gross<0)errors.push("Gross wages cannot be negative");if(pf<0)errors.push("PF wages cannot be negative");if(vpf<0)errors.push("VPF cannot be negative");if(ncp<0)errors.push("NCP days cannot be negative");if(refund<0)errors.push("Refund of advances cannot be negative");if(gross<pf)errors.push("Gross wages must be greater than or equal to PF wages");return {errors,row:{code:emp?.code,gross,pf,vpf,ncp:r(ncp),refund:r(refund)}}}
function validateArrear(o,emp){const epf=n(pick(o,"arrear_epf_wages","arrear_epf","epf_wages")),eps=n(pick(o,"arrear_eps_wages","arrear_eps","eps_wages")),edli=n(pick(o,"arrear_edli_wages","arrear_edli","edli_wages"));const errors=[];if(!emp)errors.push("Employee code not found in master");if(epf<0||eps<0||edli<0)errors.push("Arrear wages cannot be negative");return {errors,row:{code:emp?.code,arrearEpf:epf,arrearEps:eps,arrearEdli:edli}}}
$("wageFile").onchange=async ev=>{const f=ev.target.files[0];if(!f)return;if(!canEditFY()){ev.target.value="";return}const m=$("wageMonth").value,t=selectedType();if(!m){toast("Select wage month first");ev.target.value="";return}try{
  toast("Reading wage file…");
  const good=[],bad=[],seen=new Set();
  for(const o of parseCSV(await f.text())){const code=String(pick(o,"employee_code","emp_code","code")??"").trim(),v=(t==="Arrears"?validateArrear:validateRegular)(o,empOf(code));
    if(seen.has(lc(code)))v.errors.push("Duplicate employee code in this file");
    if(!v.errors.length&&good.length>=MAX_EMPLOYEES)v.errors.push(`Limit of ${MAX_EMPLOYEES} rows per ECR reached`);
    if(v.errors.length)bad.push({code:code||"(blank)",reason:v.errors.join("; ")});else{good.push(v.row);seen.add(lc(code))}}
  (db.wages[m]=db.wages[m]||{})[t]=good;db.rejected[key(m,t)]=bad;pages.wages=1;
  if(await save(`wages|${m}|${t}`,`rejected|${key(m,t)}`)){PF.audit("wages.uploaded",`${t} wages for ${m} from "${f.name}": ${good.length} imported, ${bad.length} excluded`,{count:good.length,detail:{file:f.name,month:m,type:t,imported:good.length,excluded:bad.length}});renderWages();toast(`${good.length} imported, ${bad.length} excluded`)}
 }catch(x){toast("Could not read wage CSV")}ev.target.value=""};
function renderWages(){const m=$("wageMonth").value,t=selectedType(),q=$("wageSearch").value.trim().toLowerCase(),all=rowsFor(m,t),a=q?all.filter(w=>(w.code+" "+(empOf(w.code)?.name||"")).toLowerCase().includes(q)):all,shown=paginate(a,"wages",renderWages);
  $("uploadTypeTag").textContent=t+" wages";$("regularHelp").hidden=t==="Arrears";$("arrearsHelp").hidden=t!=="Arrears";
  $("wageHead").innerHTML=t==="Arrears"?"<tr><th>Employee code</th><th>Employee name</th><th>Arrear EPF wages</th><th>Arrear EPS wages</th><th>Arrear EDLI wages</th></tr>":"<tr><th>Employee code</th><th>Employee name</th><th>Gross wages</th><th>PF wages</th><th>VPF</th><th>NCP days</th><th>Refund advances</th></tr>";
  $("wageRows").innerHTML=shown.map(w=>{const start=`<tr><td><b>${esc(w.code)}</b></td><td>${esc(empOf(w.code)?.name)}</td>`;return start+(t==="Arrears"?`<td>${money(w.arrearEpf)}</td><td>${money(w.arrearEps)}</td><td>${money(w.arrearEdli)}</td></tr>`:`<td>${money(w.gross)}</td><td>${money(w.pf)}</td><td>${money(w.vpf)}</td><td>${w.ncp}</td><td>${money(w.refund)}</td></tr>`)}).join("");
  $("wageEmpty").hidden=a.length>0;$("wageCount").textContent=`${all.length.toLocaleString("en-IN")} records`;const bad=db.rejected[key(m,t)]||[];$("rejectedPanel").hidden=!bad.length;$("rejectedSummary").textContent=`${bad.length} row(s) excluded from import.`}
$("downloadRejected").onclick=()=>{const m=$("wageMonth").value,t=selectedType();downloadCSV(`Excluded_${t}_${m}.csv`,[["Employee Code","Reason"],...(db.rejected[key(m,t)]||[]).map(x=>[x.code,x.reason])])};
$("wageSearch").oninput=debounce(()=>{pages.wages=1;renderWages()});$("wageMonth").onchange=()=>{pages.wages=1;renderWages()};

/* ---------- ECR generator ---------- */
function names(list){return list.slice(0,5).map(e=>`${e.code} (${e.name})`).join(", ")+(list.length>5?` and ${list.length-5} more`:"")}
function renderChecks(m,t){const c=checksFor(m,t),box=$("ecrChecks"),out=[];
  if(c.unmarked.length)out.push(`<div class="alert block"><b>Action needed: ${c.unmarked.length} employee(s) have completed ${SUPER_AGE} years but Superannuation is NO.</b><p>${esc(names(c.unmarked))}</p><p>ECR download and Filed status are blocked until this is corrected.</p><button class="btn btn-primary btn-small write-only" id="markSuper">Mark them Superannuated (YES)</button> <button class="btn btn-outline btn-small" id="listUnmarked">Download list</button></div>`);
  if(c.early.length)out.push(`<div class="alert"><b>${c.early.length} employee(s) are marked YES but were not yet ${SUPER_AGE} in this wage month.</b> Pension is calculated for them: ${esc(names(c.early))}</div>`);
  if(c.noDob.length)out.push(`<div class="alert"><b>${c.noDob.length} employee(s) have no date of birth,</b> so their age cannot be checked: ${esc(names(c.noDob))}</div>`);
  if(c.missing)out.push(`<div class="alert"><b>${c.missing} wage row(s) belong to employees no longer in the master</b> and are left out of the ECR.</div>`);
  box.innerHTML=out.join("");
  if(c.unmarked.length){$("markSuper").onclick=async()=>{if(!canEdit()||!confirm(`Set Superannuation = YES for ${c.unmarked.length} employee(s)?`))return;c.unmarked.forEach(e=>e.superannuated=true);if(await save("employees")){PF.audit("employees.superannuated",`Marked ${c.unmarked.length} employee(s) as Superannuated (${t} ${m})`,{count:c.unmarked.length,detail:{codes:c.unmarked.map(e=>e.code).slice(0,200)}});renderEcr();toast("Marked as Superannuated")}};$("listUnmarked").onclick=()=>downloadCSV(`Superannuation_check_${t}_${m}.csv`,[MASTER_HEAD,...c.unmarked.map(masterRow)])}
  return !c.unmarked.length}
function renderEcr(){const m=$("ecrMonth").value,t=$("ecrType").value,items=itemsFor(m,t),all=itemsAll(m,t),f=filingFor(m,t),shown=paginate(all,"ecr",renderEcr),arr=t==="Arrears",heldN=all.length-items.length;
  renderChecks(m,t);
  $("ecrMonthLabel").textContent=m||"No month";$("filingStatusTag").textContent=f.status;$("ecrEmployees").textContent=items.length.toLocaleString("en-IN");
  $("ecrEmployee").textContent=money(items.reduce((a,x)=>a+x.c.employee,0));$("ecrEmployer").textContent=money(items.reduce((a,x)=>a+x.c.eps+x.c.cpf,0));$("ecrCharges").textContent=money(items.reduce((a,x)=>a+x.c.admin+x.c.edli,0));
  $("breakdownHint").textContent=(arr?"Arrears contribution calculation, rounded per employee.":"Calculated values rounded to nearest whole rupee.")+(heldN?` ${heldN.toLocaleString("en-IN")} employee(s) on hold are excluded from the ECR and the totals.`:"");
  $("previewHint").textContent=(arr?"8-value arrears ECR, #~# delimited.":"Standard 11-field ECR, #~# delimited.")+(items.length>PREVIEW_LINES?` Showing first ${PREVIEW_LINES} of ${items.length.toLocaleString("en-IN")} lines; download for the full file.`:"");
  $("ecrHead").innerHTML="<tr><th>Code / Name</th>"+(arr?["Arrear EPF wages","Arrear EPS wages","Arrear EDLI wages","Employee share","Employer EPF share","EPS share"]:["PF wages","MPF","VPF","EPS wages","EPS","Employer EPF"]).map(h=>`<th>${h}</th>`).join("")+"<th>Admin</th><th>EDLI</th><th>Remarks</th><th>Status</th><th class=\"write-only\">Actions</th></tr>";
  const editable=PF.can("data.write")&&!fyClosed();
  $("ecrRows").innerHTML=shown.map(x=>{const {w,e,c}=x,v=arr?[c.epf,c.epsW,c.edliW,c.employee,c.cpf,c.eps]:[c.pf,c.mpf,w.vpf,c.epsW,c.eps,c.cpf];return `<tr class="${x.hold?"held":""}"><td><b>${esc(e.code)}</b><br>${esc(e.name)}</td>${[...v,c.admin,c.edli].map(q=>`<td>${money(q)}</td>`).join("")}<td>${x.remarks?`<span class="badge">${x.remarks}</span> `:""}<input class="note-input" data-note="${esc(e.code)}" value="${esc(x.note)}" maxlength="200" placeholder="Add remark" aria-label="Remark for ${esc(e.code)}" ${editable?"":"readonly"}></td><td>${x.hold?'<span class="badge warn">On hold</span>':"Included"}</td><td class="write-only"><button class="btn btn-outline btn-small" data-hold="${esc(e.code)}">${x.hold?"Unhold":"Hold"}</button> <button class="btn btn-outline btn-small" data-remove="${esc(e.code)}">Remove</button></td></tr>`}).join("");
  $("ecrEmpty").hidden=all.length>0;$("ecrPreview").textContent=items.slice(0,PREVIEW_LINES).map(x=>lineFor(x,t)).join("\n")||"No ECR rows to display.";
  $("filingStatus").value=f.status;$("filingDate").value=f.filingDate||"";$("paymentDate").value=f.paymentDate||"";$("trrn").value=f.trrn||"";$("challanAmount").value=f.challanAmount??"";$("filingMessage").textContent=f.status==="Filed"?"Filed details saved for this month and type.":"Draft is the default status.";renderAdjust(m,t)}
$("ecrMonth").onchange=$("ecrType").onchange=()=>{pages.ecr=1;renderEcr()};
$("filingStatus").onchange=()=>{$("filingMessage").textContent=$("filingStatus").value==="Filed"?"Enter filing date, payment date and TRRN before saving.":"Status will be saved as Draft."};
$("saveFiling").onclick=async()=>{if(!canEditFY())return;const m=$("ecrMonth").value,t=$("ecrType").value,status=$("filingStatus").value,fd=$("filingDate").value,pd=$("paymentDate").value,trrn=$("trrn").value.trim(),amt=$("challanAmount").value;
  if(status==="Filed"&&(!fd||!pd||!trrn)){toast("For Filed status, enter filing date, payment date and TRRN");return}
  if(status==="Filed"&&checksFor(m,t).unmarked.length){toast("Fix the superannuation check before marking this ECR Filed");return}
  const beforeF={...filingFor(m,t)};db.filing[key(m,t)]={status,filingDate:fd,paymentDate:pd,trrn,challanAmount:amt};if(await save("filing")){PF.audit("filing.saved",`Filing details for ${t} ${m}: ${beforeF.status} -> ${status}${trrn?`, TRRN ${trrn}`:""}`,{detail:{month:m,type:t,changes:diffObj(beforeF,db.filing[key(m,t)])}});renderEcr();toast("Filing details saved")}};
function allowed(m,t){if(checksFor(m,t).unmarked.length){toast("Fix the superannuation check shown at the top of this page first");return false}return true}
function ecrText(){const m=$("ecrMonth").value,t=$("ecrType").value,items=itemsFor(m,t);if(!items.length){toast("No ECR rows for selected month and type");return null}return allowed(m,t)?items.map(x=>lineFor(x,t)).join("\r\n")+"\r\n":null}
$("downloadEcr").onclick=()=>{const s=ecrText();if(s){download(`ECR_${$("ecrType").value}_${$("ecrMonth").value}.txt`,s);PF.audit("ecr.downloaded",`Downloaded ${$("ecrType").value} ECR for ${$("ecrMonth").value}`,{count:s.trim().split(/\r?\n/).length})}};
$("copyEcr").onclick=async()=>{const s=ecrText();if(!s)return;try{await navigator.clipboard.writeText(s);PF.audit("ecr.copied",`Copied ${$("ecrType").value} ECR for ${$("ecrMonth").value}`);toast("ECR copied")}catch(e){toast("Clipboard permission unavailable")}};

/* ---------- Reports ---------- */
function reportData(){const m=$("reportMonth").value,t=$("reportType").value,all=[];(t==="All"?TYPES:[t]).forEach(tp=>{const f=filingFor(m,tp);itemsFor(m,tp).forEach(x=>all.push({...x,f,empTotal:totalOf(x.c)}))});return all}
function returnSummary(a){const blank=()=>({codes:new Set(),sup:new Set(),employee:0,cpf:0,eps:0,admin:0,edli:0,total:0});
  const t=$("reportType").value,types=t==="All"?TYPES:[t],map=new Map(types.map(x=>[x,blank()])),all=blank();
  for(const x of a)for(const s of [map.get(x.type),all]){s.codes.add(x.e.code);if(x.remarks)s.sup.add(x.e.code);for(const k of ["employee","cpf","eps","admin","edli"])s[k]+=x.c[k];s.total+=x.empTotal}
  const rows=[...map.entries()];if(types.length>1)rows.push(["Combined",all]);
  const m=$("reportMonth").value,pen=type=>type==="Combined"?types.reduce((q,tp)=>{const x=penaltyFor(m,tp);return {q7:q.q7+x.q7,b14:q.b14+x.b14}},{q7:0,b14:0}):penaltyFor(m,type);
  return rows.map(([type,s])=>{const p=pen(type);return [type,s.codes.size,s.sup.size,s.employee,s.cpf,s.eps,s.admin,s.edli,s.total,p.q7,p.b14,s.total+p.q7+p.b14]})}
const RETURN_HEAD=["Wage Type","Employee Count","Superannuated","Employee EPF","Employer EPF","EPS","Admin Charges","EDLI Charges","Total","7Q Interest","14B Penal Damages","Total Payable (incl. 7Q and 14B)"];
function sbuSummary(a){const map=new Map();for(const x of a){const s=x.e.sbu||"(Unassigned)";if(!map.has(s))map.set(s,{codes:new Set(),total:0});const v=map.get(s);v.codes.add(x.e.code);v.total+=x.empTotal}return [...map].map(([s,v])=>[s,v.codes.size,v.total])}
/* Uses the entered challan amount; otherwise the sum of all employees in that month and type. */
function trrnSummary(a){const m=$("reportMonth").value,map=new Map();for(const x of a){if(x.f.status!=="Filed"||!x.f.trrn)continue;const k=x.f.trrn+"|"+x.type;if(!map.has(k))map.set(k,{trrn:x.f.trrn,type:x.type,date:x.f.paymentDate,amount:x.f.challanAmount,calc:0});map.get(k).calc+=x.empTotal}
  return [...map.values()].map(v=>{const p=penaltyFor(m,v.type);return [v.trrn,v.type,v.date,v.calc,p.q7,p.b14,v.amount!==""?n(v.amount):v.calc+p.q7+p.b14]})}
function renderReports(){const a=reportData(),sb=sbuSummary(a),tr=trrnSummary(a),shown=paginate(a,"reports",renderReports);
  $("returnRows").innerHTML=a.length?returnSummary(a).map(r=>`<tr class="${r[0]==="Combined"?"total":""}"><td><b>${r[0]}</b></td><td>${r[1].toLocaleString("en-IN")}</td><td>${r[2].toLocaleString("en-IN")}</td>${r.slice(3).map(v=>`<td>${money(v)}</td>`).join("")}</tr>`).join(""):"";$("returnEmpty").hidden=a.length>0;
  $("reportEmployees").textContent=new Set(a.map(x=>x.e.code)).size.toLocaleString("en-IN");$("reportEmployeeTotal").textContent=money(a.reduce((s,x)=>s+x.empTotal,0));$("reportSbus").textContent=sb.length;$("reportTrrnTotal").textContent=money(tr.reduce((s,x)=>s+x[6],0));
  $("reportEmployeeRows").innerHTML=shown.map(x=>`<tr><td><b>${esc(x.e.code)}</b><br>${esc(x.e.name)}</td><td>${esc(x.e.sbu)}</td><td>${x.type}</td>${[x.c.employee,x.c.eps,x.c.cpf,x.c.admin,x.c.edli].map(v=>`<td>${money(v)}</td>`).join("")}<td><b>${money(x.empTotal)}</b></td><td>${esc(x.f.trrn)}</td><td>${x.f.status}</td><td>${esc(x.allRemarks)}</td></tr>`).join("");$("reportEmployeeEmpty").hidden=a.length>0;
  $("reportSbuRows").innerHTML=sb.map(([s,c,v])=>`<tr><td>${esc(s)}</td><td>${c}</td><td><b>${money(v)}</b></td></tr>`).join("");$("reportSbuEmpty").hidden=sb.length>0;
  $("reportTrrnRows").innerHTML=tr.map(x=>`<tr><td>${esc(x[0])}</td><td>${x[1]}</td><td>${esc(showDate(x[2]))}</td><td>${money(x[3])}</td><td>${money(x[4])}</td><td>${money(x[5])}</td><td><b>${money(x[6])}</b></td></tr>`).join("");$("reportTrrnEmpty").hidden=tr.length>0;renderHoldPanel()}
$("reportMonth").onchange=$("reportType").onchange=()=>{pages.reports=1;renderReports()};
const DETAIL_HEAD=["Wage Month","Wage Type","Employee Code","Employee Name","UAN","SBU","Date of Birth","Pension Member","Superannuation","Employee EPF","Employer EPF","EPS","Admin Charges","EDLI Charges","Employee Total Remittance","Filing Status","Filing Date","Payment Date","TRRN","Challan Amount","Remarks"];
const detailRow=(m,x)=>[m,x.type,x.e.code,x.e.name,x.e.uan,x.e.sbu,showDate(x.e.dob),yn(x.e.pension),yn(x.e.superannuated),x.c.employee,x.c.cpf,x.c.eps,x.c.admin,x.c.edli,x.empTotal,x.f.status,x.f.filingDate,x.f.paymentDate,x.f.trrn,x.f.challanAmount,x.allRemarks];
$("downloadReport").onclick=()=>{const m=$("reportMonth").value,t=$("reportType").value,kind=$("reportKind").value,a=reportData();if(kind==="hold"){downloadHoldReport();return}if(!a.length){toast("No report data for selected filters");return}
  const rows={return:()=>[["Wage Month",...RETURN_HEAD],...returnSummary(a).map(r=>[m,...r])],
    employee:()=>[DETAIL_HEAD,...a.map(x=>detailRow(m,x))],
    sbu:()=>[["Wage Month","SBU","Employee Count","Total Remittance"],...sbuSummary(a).map(r=>[m,...r])],
    trrn:()=>[["Wage Month","TRRN","Wage Type","Payment Date","Contributions and Charges","7Q Interest","14B Penal Damages","Challan Paid"],...trrnSummary(a).map(r=>[m,...r])],
    super:()=>[DETAIL_HEAD,...a.filter(x=>x.remarks).map(x=>detailRow(m,x))]}[kind]();
  if(rows.length===1){toast("No records for this report type");return}
  const label={return:"Return",employee:"Employee_wise",sbu:"SBU_wise",trrn:"TRRN_wise",super:"Superannuated"}[kind];downloadCSV(`${label}_Report_${t}_${m}.csv`,rows);PF.audit("report.downloaded",`Downloaded ${label} report (${t}, ${m})`,{count:rows.length-1})};
$("downloadReportFromEcr").onclick=()=>{const m=$("ecrMonth").value,t=$("ecrType").value,f=filingFor(m,t),a=itemsFor(m,t).map(x=>({...x,f,empTotal:totalOf(x.c)}));if(!a.length){toast("No records to report");return}downloadCSV(`PF_Calculation_Report_${t}_${m}.csv`,[DETAIL_HEAD,...a.map(x=>detailRow(m,x))]);PF.audit("report.downloaded",`Downloaded calculation report (${t}, ${m})`,{count:a.length})};

/* ---------- Configuration, backup, dashboard ---------- */
function loadSettings(){Object.keys(defaults).forEach(k=>{$(k).value=db.settings[k];$(k).disabled=!PF.can("data.write")});renderFY()}
function renderFY(){
  const w=PF.can("data.write"),cur=Number(fyOf(monthNow()).slice(0,4)),opts=[];for(let y=cur+1;y>=cur-5;y--){const id=`${y}-${String((y+1)%100).padStart(2,"0")}`;if(!fyRecord(id))opts.push(id)}
  $("fyRows").innerHTML=db.financialYears.map(f=>{const b=fyBounds(f.id);return `<tr><td><b>${f.id}</b>${f.id===PF.session.fy?' <span class="badge">Selected</span>':""}</td><td>${b.min} to ${b.max}</td><td>${f.status==="closed"?'<span class="badge warn">Closed</span>':"Open"}</td><td class="write-only"><button class="btn btn-outline btn-small" data-fytoggle="${f.id}">${f.status==="closed"?"Reopen":"Close"}</button></td></tr>`}).join("");
  $("fyNew").innerHTML=opts.map(o=>`<option>${o}</option>`).join("");$("addFY").disabled=!w||!opts.length;
  document.querySelectorAll("[data-fytoggle]").forEach(b=>b.onclick=async()=>{if(!canEdit())return;const f=fyRecord(b.dataset.fytoggle),was=f.status;f.status=was==="closed"?"open":"closed";
    if(await save("financialYears")){PF.audit(f.status==="closed"?"fy.closed":"fy.reopened",`${f.status==="closed"?"Closed":"Reopened"} financial year ${f.id}`);renderFY();applyRole();toast(`Financial year ${f.id} ${f.status==="closed"?"closed":"reopened"}`)}else f.status=was})}
$("addFY").onclick=async()=>{if(!canEdit())return;const id=$("fyNew").value;if(!id||fyRecord(id))return;db.financialYears.push({id,status:"open"});db.financialYears.sort((a,b)=>a.id<b.id?1:-1);if(await save("financialYears")){PF.audit("fy.added",`Added financial year ${id}`);renderFY();toast(`Financial year ${id} added`)}};
$("saveSettings").onclick=async()=>{if(!canEdit())return;const s={};Object.keys(defaults).forEach(k=>s[k]=Math.max(0,n($(k).value)));const before=db.settings;db.settings=s;if(await save("settings")){PF.audit("settings.saved","Changed contribution rates / wage ceilings",{detail:{changes:diffObj(before,s)}});toast("Configuration saved")}else db.settings=before};
$("resetData").onclick=async()=>{if(!PF.can("data.reset")){toast("Only the owner can reset company data.");return}if(!confirm(`Delete ALL employees, wages and filing details of ${PF.session.companyName}? This cannot be undone.`))return;const had=db.employees.length;db=emptyDB();selected.clear();reindex();await syncFinancialYears();if(await saveAll()){PF.audit("data.reset",`Reset all company data (${had} employees removed)`,{count:had});refresh();toast("Company data reset")}};
$("exportBackup").onclick=()=>{download(`PF_Backup_${PF.session.companyName.replace(/[^\w]+/g,"_")}.json`,JSON.stringify(db),"application/json");PF.audit("backup.exported","Exported company backup (unencrypted JSON)")};
$("importBackup").onchange=async ev=>{const f=ev.target.files[0];if(!f)return;if(!canEdit()){ev.target.value="";return}const prev=db;try{const d=JSON.parse(await f.text());if(!Array.isArray(d.employees)||!d.wages||!d.settings)throw Error("Invalid backup");if(d.employees.length>MAX_EMPLOYEES)throw Error("Too many employees");if(!confirm(`Replace ALL data of ${PF.session.companyName} with this backup?`)){ev.target.value="";return}db=normaliseDB(d);selected.clear();reindex();await syncFinancialYears();if(await saveAll()){PF.audit("backup.imported",`Imported backup "${f.name}" (${db.employees.length} employees)`,{count:db.employees.length});refresh();toast("Backup imported")}else{db=prev;reindex()}}catch(x){db=prev;reindex();toast("Invalid backup file")}ev.target.value=""};
function renderDashboard(){const m=$("wageMonth").value,a=itemsFor(m,"Regular");$("statEmployees").textContent=db.employees.length.toLocaleString("en-IN");$("statWages").textContent=rowsFor(m,"Regular").length.toLocaleString("en-IN");$("statEmployeePF").textContent=money(a.reduce((s,x)=>s+x.c.employee,0));$("statEmployerPF").textContent=money(a.reduce((s,x)=>s+x.c.eps+x.c.cpf,0))}
