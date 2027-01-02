"use strict";
/* PF Automation - ECR adjustments (ECR Generator page and Reports page):
   penal damages (7Q interest, 14B penal damages), hold / unhold / remove an employee, manual remarks,
   bulk hold file, and the on-hold employee list. Data lives in db.penalty and db.holds (see app.js). */
(function(){
  const HOLD_HEAD=["employee_code","status","remarks"], NOTE_MAX=200;
  let lastRejected=[];
  const ctx=()=>({m:$("ecrMonth").value,t:$("ecrType").value});
  const cloneHolds=()=>JSON.parse(JSON.stringify(db.holds));
  function setHold(m,t,code,patch){
    const k=key(m,t),cur=db.holds[k]=db.holds[k]||{},e={hold:false,note:"",...(cur[code]||{}),...patch};
    if(!e.hold&&!e.note)delete cur[code];else cur[code]=e;
    if(!Object.keys(cur).length)delete db.holds[k]}

  /* ---------- Penal damages (7Q interest, 14B penal damages) ---------- */
  const moneyIn=id=>Math.max(0,Math.round(n($(id).value)));
  function penaltySummary(){
    const {m,t}=ctx(),base=itemsFor(m,t).reduce((s,x)=>s+totalOf(x.c),0),q7=moneyIn("pen7q"),b=moneyIn("pen14b");
    $("penaltyMsg").textContent=`Contributions and charges ${money(base)} + 7Q ${money(q7)} + 14B ${money(b)} = ${money(base+q7+b)} payable.`}
  /* Called by renderEcr every time the ECR page is drawn. */
  window.renderAdjust=function(m,t){
    const p=penaltyFor(m,t),ok=PF.can("data.write")&&!fyClosed();
    $("pen7q").value=p.q7||"";$("pen14b").value=p.b14||"";$("pen7q").disabled=$("pen14b").disabled=!ok;
    $("penaltyTag").textContent=`${t} · ${m||"No month"}`;penaltySummary()};
  ["pen7q","pen14b"].forEach(id=>$(id).addEventListener("input",penaltySummary));
  $("savePenalty").addEventListener("click",async()=>{
    if(!canEditFY())return;const {m,t}=ctx();if(!m){toast("Select a wage month first");return}
    if(n($("pen7q").value)<0||n($("pen14b").value)<0){toast("Amounts cannot be negative");return}
    const before=penaltyFor(m,t),after={q7:moneyIn("pen7q"),b14:moneyIn("pen14b")},k=key(m,t),prev=db.penalty[k];
    if(after.q7||after.b14)db.penalty[k]=after;else delete db.penalty[k];
    if(await save("penalty")){PF.audit("penalty.saved",`7Q interest / 14B penal damages for ${t} ${m}: 7Q ${before.q7} -> ${after.q7}, 14B ${before.b14} -> ${after.b14}`,{detail:{month:m,type:t,changes:diffObj(before,after)}});renderAdjust(m,t);toast("Penal damages saved")}
    else{if(prev)db.penalty[k]=prev;else delete db.penalty[k]}});

  /* ---------- Hold / unhold / remove / remarks on one employee ---------- */
  async function commit(names,revert){if(await save(...names))return true;revert();return false}
  async function toggleHold(code){
    if(!canEditFY())return;const {m,t}=ctx(),prev=cloneHolds(),was=isHeld(m,t,code);
    setHold(m,t,code,{hold:!was});
    if(await commit(["holds"],()=>{db.holds=prev})){PF.audit(was?"ecr.unhold":"ecr.hold",`${was?"Released":"Put on hold"} employee ${code} (${t} ${m})`,{count:1,detail:{code,month:m,type:t}});renderEcr();toast(was?`${code} included in the ECR again`:`${code} put on hold and left out of the ECR`)}}
  async function removeOne(code){
    const {m,t}=ctx();if(!canEditFY())return;
    if(!confirm(`Remove ${code} from the ${t} ECR of ${m}?\n\nThis deletes the employee's wage record for this month and type (the employee master is not changed). Use Hold instead to keep the record. Upload the wage file again to bring it back.`))return;
    const prevH=cloneHolds(),prevW=rowsFor(m,t).slice();
    db.wages[m][t]=prevW.filter(w=>w.code!==code);setHold(m,t,code,{hold:false,note:""});
    if(await commit([`wages|${m}|${t}`,"holds"],()=>{db.holds=prevH;db.wages[m][t]=prevW})){PF.audit("ecr.removed",`Removed employee ${code} from ${t} ${m}`,{count:1,detail:{code,month:m,type:t}});renderEcr();toast(`${code} removed from this ECR`)}}
  $("ecrRows").addEventListener("click",ev=>{
    const b=ev.target.closest("button[data-hold],button[data-remove]");if(!b)return;
    if(b.dataset.hold!==undefined)toggleHold(b.dataset.hold);else removeOne(b.dataset.remove)});
  $("ecrRows").addEventListener("change",async ev=>{
    const inp=ev.target.closest("input[data-note]");if(!inp)return;
    const {m,t}=ctx(),code=inp.dataset.note,old=(holdOf(m,t,code)||{}).note||"",val=inp.value.trim().slice(0,NOTE_MAX);
    if(val===old){inp.value=old;return}
    if(!canEditFY()){inp.value=old;return}
    const prev=cloneHolds();setHold(m,t,code,{note:val});
    if(await commit(["holds"],()=>{db.holds=prev;inp.value=old})){inp.value=val;PF.audit("ecr.remark",`Remark for ${code} (${t} ${m}): "${old}" -> "${val}"`,{count:1,detail:{code,month:m,type:t}});toast("Remark saved")}});

  /* ---------- Bulk file: employee_code, status (Hold / Unhold / Delete), remarks ---------- */
  $("holdTemplate").addEventListener("click",()=>{
    const {m,t}=ctx(),all=itemsAll(m,t);
    downloadCSV(`Hold_Delete_${t}_${m}.csv`,[HOLD_HEAD,...all.map(x=>[x.e.code,x.hold?"Hold":"Unhold",x.note])]);
    toast(all.length?"File lists every employee of this ECR. Use Hold, Unhold or Delete in the status column.":"Template downloaded (no employees in this ECR yet)")});
  const STATUS={hold:"hold",unhold:"unhold",delete:"delete",remove:"delete"};
  function holdMessage(html,rejected){
    lastRejected=rejected||[];$("holdMsg").innerHTML=html?`<div class="alert ${rejected&&rejected.length?"":""}">${html}${rejected&&rejected.length?' <button class="btn btn-outline btn-small" id="holdRejDl" type="button">Download rejected rows CSV</button>':""}</div>`:"";
    const b=$("holdRejDl");if(b)b.onclick=()=>downloadCSV("Rejected_hold_rows.csv",[["Employee Code","Reason"],...lastRejected.map(x=>[x.code,x.reason])])}
  $("holdFile").addEventListener("change",async ev=>{
    const f=ev.target.files[0];if(!f)return;
    if(!canEditFY()){ev.target.value="";return}
    const {m,t}=ctx();if(!m){toast("Select a wage month first");ev.target.value="";return}
    try{
      const rows=parseCSV(await f.text()),have=new Map(rowsFor(m,t).map(w=>[lc(w.code),w.code])),seen=new Set(),ops=[],bad=[];
      if(!rows.length){holdMessage("The file is empty. Columns needed: <code>employee_code, status, remarks</code>.");ev.target.value="";return}
      for(const o of rows){
        const raw=String(pick(o,"employee_code","employee code","emp_code","emp code","code")??"").trim(),code=have.get(lc(raw)),stRaw=String(pick(o,"status","hold_status","hold status","action")??"").trim(),rk=pick(o,"remarks","remark","note"),hasRk=rk!==undefined&&String(rk).trim()!=="";
        if(!raw){bad.push({code:"(blank)",reason:"Employee code is missing"});continue}
        if(!code){bad.push({code:raw,reason:`No ${t} wage record for ${m} with this employee code`});continue}
        if(seen.has(code)){bad.push({code:raw,reason:"Duplicate employee code in this file"});continue}
        let st=null;if(stRaw){st=STATUS[stRaw.toLowerCase()];if(!st){bad.push({code:raw,reason:`Unknown status "${stRaw}" (use Hold, Unhold or Delete)`});continue}}
        if(!st&&!hasRk){bad.push({code:raw,reason:"Nothing to change: status and remarks are both blank"});continue}
        seen.add(code);ops.push({code,st,note:hasRk?String(rk).trim().slice(0,NOTE_MAX):null})}
      if(!ops.length){holdMessage(`No rows could be applied: ${bad.length} rejected.`,bad);ev.target.value="";return}
      const dels=ops.filter(x=>x.st==="delete");
      if(dels.length&&!confirm(`Delete ${dels.length} employee(s) from the ${t} wage records of ${m}? This cannot be undone (upload the wage file again to bring them back).`)){ev.target.value="";return}
      const prevH=cloneHolds(),prevW=rowsFor(m,t).slice(),cnt={hold:0,unhold:0,delete:0,remark:0},delSet=new Set(dels.map(x=>x.code));
      for(const x of ops){
        if(x.st==="delete"){setHold(m,t,x.code,{hold:false,note:""});cnt.delete++;continue}
        const patch={};if(x.st==="hold"){patch.hold=true;cnt.hold++}else if(x.st==="unhold"){patch.hold=false;cnt.unhold++}
        if(x.note!==null){patch.note=x.note;cnt.remark++}
        setHold(m,t,x.code,patch)}
      if(delSet.size)db.wages[m][t]=prevW.filter(w=>!delSet.has(w.code));
      const names=["holds"];if(delSet.size)names.push(`wages|${m}|${t}`);
      if(await commit(names,()=>{db.holds=prevH;if(delSet.size)db.wages[m][t]=prevW})){
        PF.audit("ecr.bulk_hold",`Bulk hold file "${f.name}" for ${t} ${m}: ${cnt.hold} held, ${cnt.unhold} released, ${cnt.delete} deleted, ${cnt.remark} remark(s), ${bad.length} rejected`,{count:ops.length,detail:{file:f.name,month:m,type:t,...cnt,rejected:bad.length,codes:ops.map(x=>x.code).slice(0,200)}});
        renderEcr();
        holdMessage(`<b>${esc(f.name)}</b>: ${cnt.hold} put on hold, ${cnt.unhold} released, ${cnt.delete} deleted, ${cnt.remark} remark(s) saved${bad.length?`, <b>${bad.length} row(s) rejected</b>: ${bad.slice(0,5).map(x=>`${esc(x.code)} (${esc(x.reason)})`).join("; ")}${bad.length>5?" and more":""}.`:"."}`,bad);
        toast(`${ops.length} row(s) applied${bad.length?", "+bad.length+" rejected":""}`)}
    }catch(x){toast("Could not read the hold / delete file")}
    ev.target.value=""});

  /* ---------- On-hold employees (Reports page) ---------- */
  function holdItems(){const m=$("reportMonth").value,t=$("reportType").value,out=[];(t==="All"?TYPES:[t]).forEach(tp=>itemsAll(m,tp).filter(x=>x.hold).forEach(x=>out.push({...x,empTotal:totalOf(x.c)})));return out}
  window.renderHoldPanel=function(){
    const a=holdItems(),SHOW=200;
    $("holdRows").innerHTML=a.slice(0,SHOW).map(x=>`<tr><td><b>${esc(x.e.code)}</b><br>${esc(x.e.name)}</td><td>${esc(x.e.sbu)}</td><td>${x.type}</td><td>${esc(x.allRemarks)}</td><td><b>${money(x.empTotal)}</b></td></tr>`).join("");
    $("holdEmpty").hidden=a.length>0;$("holdMore").hidden=a.length<=SHOW;$("holdMore").textContent=`Showing the first ${SHOW} of ${a.length.toLocaleString("en-IN")}. The On-hold employees report contains all of them.`};
  window.downloadHoldReport=function(){
    const a=holdItems(),m=$("reportMonth").value,t=$("reportType").value;
    if(!a.length){toast("No employees are on hold for this month and wage type");return}
    downloadCSV(`On_Hold_Employees_${t}_${m}.csv`,[["Wage Month","Wage Type","Employee Code","Employee Name","UAN","SBU","Status","Remarks","Employee EPF","Employer EPF","EPS","Admin Charges","EDLI Charges","Amount on Hold"],
      ...a.map(x=>[m,x.type,x.e.code,x.e.name,x.e.uan,x.e.sbu,"On hold",x.allRemarks,x.c.employee,x.c.cpf,x.c.eps,x.c.admin,x.c.edli,x.empTotal])]);
    PF.audit("report.downloaded",`Downloaded on-hold employees report (${t}, ${m})`,{count:a.length})};
})();
