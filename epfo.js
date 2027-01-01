"use strict";
/* PF Automation - EPFO Error Analysis panel (ECR page). Read-only: never changes company data.
   Uses the same calculation helpers as the ECR generator (itemsFor / empOf) to look up the member on each ECR row. */
(function(){
  const E=EpfoCore, MAX_SHOW=500;
  let fileText=null, fileName="", result=null, companyId=null;

  const reset=(keepControls)=>{fileText=null;fileName="";result=null;$("epFile").value="";$("epFileName").textContent="No file selected";$("epProcess").disabled=true;$("epResult").hidden=true;$("epMsgs").innerHTML="";if(!keepControls)companyId=PF.session.companyId};
  const esc2=s=>esc(s);

  /* ---- Controls: wage month (inside the financial year), wage type, SBU ---- */
  function syncControls(){
    if(companyId!==PF.session.companyId){reset();}
    const m=$("epMonth");
    if(PF.session.fy){const b=fyBounds(PF.session.fy);m.min=b.min;m.max=b.max;if(!m.value||m.value<b.min||m.value>b.max)m.value=$("ecrMonth").value||clampMonth(b)}
    fillSbu()}
  function fillSbu(){
    const sel=$("epSbu"),keep=sel.value,items=itemsFor($("epMonth").value,$("epType").value),set=new Set(items.map(x=>x.e.sbu||""));
    const names=[...set].sort((a,b)=>a.localeCompare(b));
    sel.innerHTML='<option value="">All SBUs</option>'+names.map(s=>`<option value="${esc(s)}">${esc(s||"(Unassigned)")}</option>`).join("");
    if([...sel.options].some(o=>o.value===keep))sel.value=keep;
    $("epEcrInfo").textContent=items.length?`${items.length.toLocaleString("en-IN")} ECR lines for this month and type.`:"No ECR lines for this month and type: member details cannot be shown, but the error report is still produced."}
  ["epMonth","epType"].forEach(id=>$(id).addEventListener("change",fillSbu));
  document.querySelector('.nav[data-page="ecr"]').addEventListener("click",syncControls);
  $("ecrMonth").addEventListener("change",()=>{if($("ecr").classList.contains("active")){$("epMonth").value=$("ecrMonth").value;fillSbu()}});
  $("ecrType").addEventListener("change",()=>{if($("ecr").classList.contains("active")){$("epType").value=$("ecrType").value;fillSbu()}});

  /* ---- Upload ---- */
  $("epFile").addEventListener("change",async ev=>{
    const f=ev.target.files[0];result=null;$("epResult").hidden=true;$("epMsgs").innerHTML="";if(!f){fileText=null;$("epProcess").disabled=true;$("epFileName").textContent="No file selected";return}
    fileName=f.name;$("epFileName").textContent=f.name;fileText=null;$("epProcess").disabled=true;
    if(!/\.txt$/i.test(f.name)){msg([`"${f.name}" is not a .txt file. Download the EPFO error report in .txt format and upload that.`],"block");return}
    if(f.size>20*1024*1024){msg(["The file is larger than 20 MB, which is not a valid EPFO error report."],"block");return}
    try{fileText=await f.text();$("epProcess").disabled=false}catch(e){msg(["The file could not be read. Try downloading it again."],"block")}});
  function msg(list,kind){$("epMsgs").innerHTML=list.length?`<div class="alert ${kind==="block"?"block":""}">${list.map(x=>`<p>${esc2(x)}</p>`).join("")}</div>`:""}

  /* ---- Process ---- */
  $("epProcess").addEventListener("click",()=>{
    if(fileText===null){msg(["Choose an EPFO error .txt file first."],"block");return}
    const parsed=E.parse(fileText);result=null;$("epResult").hidden=true;
    if(parsed.fatal){msg([parsed.fatal],"block");PF.audit("epfo.error_file_rejected",`EPFO error file "${fileName}" could not be processed: ${parsed.fatal}`);return}
    const month=$("epMonth").value,type=$("epType").value,sbu=$("epSbu").value,first=($("epFirst").value===""?1:Math.max(0,Math.floor(n($("epFirst").value)))),withDetails=$("epDetails").checked;
    const items=itemsFor(month,type),warnings=[...parsed.problems],all=E.rows(parsed);
    let list=all.list.map(x=>{const idx=x.row-first,it=idx>=0&&idx<items.length?items[idx]:null;return {...x,item:it}});
    const beyond=list.filter(x=>!x.item).length;
    if(items.length&&beyond)warnings.push(`${beyond} row number(s) are outside the ${items.length} ECR line(s) of ${type} ${month} (row ${first} is the first line): ${list.filter(x=>!x.item).slice(0,15).map(x=>x.row).join(", ")}${beyond>15?"…":""}. Check the wage month, type and first-row setting.`);
    if(!items.length&&withDetails)warnings.push(`No ${type} ECR lines exist for ${month}, so member details are left blank.`);
    let skipped=0;
    if(sbu!==""||$("epSbu").selectedIndex>0){const before=list.length;list=list.filter(x=>x.item&&(x.item.e.sbu||"")===sbu);skipped=before-list.length;
      warnings.push(`SBU filter "${sbu||"(Unassigned)"}": ${list.length} row(s) kept, ${skipped} row(s) belonging to other SBUs or outside the ECR were left out.`)}
    if(!list.length){msg([...warnings,"No error rows remain after applying the filters."],"block");return}
    const maxErr=list.reduce((m,x)=>Math.max(m,x.errors.length),0),errs=new Set(),refs=list.reduce((s,x)=>s+x.errors.length,0);list.forEach(x=>x.errors.forEach(d=>errs.add(d)));
    result={list,maxErr,withDetails,month,type,sbu,fileName,counts:{rows:list.length,descriptions:errs.size,references:refs,fileDescriptions:parsed.stats.descriptions,fileReferences:parsed.stats.references,fileRows:parsed.stats.rows}};
    companyId=PF.session.companyId;
    render(warnings);
    PF.audit("epfo.errors_processed",`EPFO error file "${fileName}" processed for ${type} ${month}${sbu?`, SBU ${sbu}`:""}: ${list.length} row(s), ${errs.size} error description(s)`,{count:list.length,detail:{file:fileName,month,type,sbu:sbu||"All",rows:list.length,descriptions:errs.size,references:refs}})});

  const det=x=>x.item?[x.item.e.code,x.item.e.uan,x.item.e.name,x.item.e.sbu]:["","","",""];
  function render(warnings){
    const r=result,c=r.counts,w=r.withDetails;
    $("epResult").hidden=false;
    $("epStatRows").textContent=c.rows.toLocaleString("en-IN");$("epStatErrors").textContent=c.references.toLocaleString("en-IN");$("epStatDesc").textContent=c.descriptions.toLocaleString("en-IN");
    $("epSummary").textContent=`Read from the file: ${c.fileDescriptions.toLocaleString("en-IN")} error description(s), ${c.fileReferences.toLocaleString("en-IN")} row reference(s), ${c.fileRows.toLocaleString("en-IN")} distinct ECR row(s). Shown in the report: ${c.rows.toLocaleString("en-IN")} row(s). "Total errors" counts every error against every row.`;
    msg(warnings,"warn");
    const head=["ECR Row No.",...(w?["Employee Code","UAN","Member Name","SBU"]:[]),...Array.from({length:r.maxErr},(_,i)=>"Error "+(i+1))];
    $("epHead").innerHTML="<tr>"+head.map(h=>`<th>${h}</th>`).join("")+"</tr>";
    $("epRows").innerHTML=r.list.slice(0,MAX_SHOW).map(x=>`<tr><td><b>${x.row}</b></td>${w?det(x).map(v=>`<td>${esc(v)}</td>`).join(""):""}${Array.from({length:r.maxErr},(_,i)=>`<td style="white-space:normal;min-width:240px">${esc(x.errors[i]||"")}</td>`).join("")}</tr>`).join("");
    $("epMore").hidden=r.list.length<=MAX_SHOW;$("epMore").textContent=`Showing the first ${MAX_SHOW} of ${r.list.length.toLocaleString("en-IN")} rows. The Excel report contains all of them.`;
    $("epResult").scrollIntoView({behavior:"smooth",block:"nearest"})}

  /* ---- Excel ---- */
  $("epDownload").addEventListener("click",()=>{
    if(!result){toast("Process an error file first");return}
    const r=result,w=r.withDetails,head=["ECR Row No.",...(w?["Employee Code","UAN","Member Name","SBU"]:[]),...Array.from({length:r.maxErr},(_,i)=>"Error "+(i+1))];
    const body=r.list.map(x=>[x.row,...(w?det(x):[]),...Array.from({length:r.maxErr},(_,i)=>x.errors[i]||"")]);
    const widths=[13,...(w?[16,16,28,16]:[]),...Array.from({length:r.maxErr},()=>48)];
    const bytes=E.xlsx({sheet:"EPFO Errors",head,body,widths});
    download(`EPFO_Error_Report_${r.type}_${r.month}${r.sbu?"_"+r.sbu.replace(/[^\w]+/g,"_"):""}.xlsx`,bytes,"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    PF.audit("epfo.report_downloaded",`Downloaded EPFO error report (${r.type} ${r.month}${r.sbu?", SBU "+r.sbu:""}): ${r.list.length} row(s)`,{count:r.list.length})});

  /* ---- Upload another file ---- */
  $("epAnother").addEventListener("click",()=>{reset(true);$("epFile").click()});
})();
