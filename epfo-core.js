"use strict";
/* PF Automation - EPFO error-file analysis: parser and a small .xlsx writer (no libraries).
   Pure functions only, so they can be tested outside the browser. */
const EpfoCore=(()=>{
  const GROUP=/[\{\[]([^{}\[\]]*)[\}\]]/g;
  const LABEL=/^error\s*\d*\s*[:\-\u2013]\s*/i;

  /* Reads an EPFO error report. Each description is the text in front of a bracket group {2,5} or [2,5]. */
  function parse(raw){
    const out={fatal:null,errors:[],problems:[],ignored:[],stats:{descriptions:0,references:0,rows:0,groups:0},rowMap:new Map()};
    if(raw==null||typeof raw!=="string"){out.fatal="The file could not be read.";return out}
    let text=raw.replace(/^\uFEFF/,"");
    if(!text.trim()){out.fatal="The uploaded file is empty.";return out}
    if(/\u0000/.test(text)||(text.match(/\uFFFD/g)||[]).length>Math.max(5,text.length*0.02)){out.fatal="This does not look like a plain-text EPFO error report (binary or unreadable content). Download the error report as .txt and upload that file.";return out}
    const opens=(text.match(/[\{\[]/g)||[]).length,closes=(text.match(/[\}\]]/g)||[]).length;
    if(!opens&&!closes){out.fatal="No error information found. Each error must be followed by its ECR row numbers in brackets, for example: Invalid UAN Number: {2,5}";return out}
    if(opens!==closes)out.problems.push(`The file has ${opens} opening and ${closes} closing brackets. Check the bracket groups listed below for anything missing.`);
    const byDesc=new Map();let last=0,m,nth=0;GROUP.lastIndex=0;
    while((m=GROUP.exec(text))){
      nth++;out.stats.groups++;
      let seg=text.slice(last,m.index);last=m.index+m[0].length;
      const chunks=seg.split(/\r?\n[ \t]*\r?\n/);
      if(chunks.length>1){const ig=chunks.slice(0,-1).join(" ").replace(/\s+/g," ").trim();if(ig)out.ignored.push(ig);seg=chunks[chunks.length-1]}
      let desc=seg.replace(/\s+/g," ").trim().replace(/^[,;.\s]+/,"").replace(LABEL,"").replace(/[\s:]+$/,"").trim();
      const tokens=m[1].split(/[\s,;]+/).filter(Boolean),rows=[],bad=[];
      for(const t of tokens){if(/^\d+$/.test(t)&&Number(t)>0&&Number(t)<=99999999)rows.push(Number(t));else bad.push(t)}
      if(!desc){out.problems.push(`Bracket group ${nth} "${m[0]}" has no error description in front of it and was not used.`);continue}
      if(bad.length)out.problems.push(`"${desc}": invalid row number(s) ${bad.map(b=>`"${b}"`).join(", ")} in ${m[0]} (a row number must be a whole number above zero).`);
      if(!tokens.length){out.problems.push(`"${desc}": the brackets ${m[0]} contain no row numbers.`);continue}
      if(!rows.length)continue;
      let e=byDesc.get(desc);if(!e){e={desc,rows:[]};byDesc.set(desc,e);out.errors.push(e)}
      for(const r of rows){if(!e.rows.includes(r))e.rows.push(r)}
      out.stats.references+=rows.length;
    }
    const tail=text.slice(last).replace(/\s+/g," ").trim();
    if(tail)out.problems.push(`Text after the last bracket group has no row numbers and was not used: "${tail.length>160?tail.slice(0,160)+"…":tail}"`);
    if(out.ignored.length)out.problems.push(`Text separated by a blank line was treated as a heading and not as an error: "${out.ignored.join(" | ").slice(0,200)}"`);
    for(const e of out.errors)for(const r of e.rows){if(!out.rowMap.has(r))out.rowMap.set(r,[]);const a=out.rowMap.get(r);if(!a.includes(e.desc))a.push(e.desc)}
    out.stats.descriptions=out.errors.length;out.stats.rows=out.rowMap.size;
    if(!out.errors.length)out.fatal="No valid error information found. Check that the row numbers inside the brackets are whole numbers, for example {2,5}.";
    return out}

  /* One line per ECR row, ascending; errors in the order they appear in the file. */
  function rows(parsed){
    const list=[...parsed.rowMap.entries()].sort((a,b)=>a[0]-b[0]).map(([row,errors])=>({row,errors}));
    return {list,maxErrors:list.reduce((m,x)=>Math.max(m,x.errors.length),0)}}

  /* ---------- Minimal .xlsx (zip, stored) ---------- */
  const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
  const crc32=b=>{let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0};
  const enc=new TextEncoder();
  function zip(files){
    const parts=[],central=[];let off=0;const d=new Date(),time=(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1),date=((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate();
    for(const [name,content] of files){
      const nb=enc.encode(name),data=typeof content==="string"?enc.encode(content):content,crc=crc32(data);
      const lh=new DataView(new ArrayBuffer(30));lh.setUint32(0,0x04034b50,true);lh.setUint16(4,20,true);lh.setUint16(6,0x0800,true);lh.setUint16(8,0,true);lh.setUint16(10,time,true);lh.setUint16(12,date,true);lh.setUint32(14,crc,true);lh.setUint32(18,data.length,true);lh.setUint32(22,data.length,true);lh.setUint16(26,nb.length,true);lh.setUint16(28,0,true);
      parts.push(new Uint8Array(lh.buffer),nb,data);
      const ch=new DataView(new ArrayBuffer(46));ch.setUint32(0,0x02014b50,true);ch.setUint16(4,20,true);ch.setUint16(6,20,true);ch.setUint16(8,0x0800,true);ch.setUint16(10,0,true);ch.setUint16(12,time,true);ch.setUint16(14,date,true);ch.setUint32(16,crc,true);ch.setUint32(20,data.length,true);ch.setUint32(24,data.length,true);ch.setUint16(28,nb.length,true);ch.setUint32(42,off,true);
      central.push(new Uint8Array(ch.buffer),nb);off+=30+nb.length+data.length}
    const cdSize=central.reduce((s,x)=>s+x.length,0),end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,files.length,true);end.setUint16(10,files.length,true);end.setUint32(12,cdSize,true);end.setUint32(16,off,true);
    const all=[...parts,...central,new Uint8Array(end.buffer)],total=all.reduce((s,x)=>s+x.length,0),out=new Uint8Array(total);let p=0;for(const x of all){out.set(x,p);p+=x.length}return out}
  const colName=i=>{let s="";for(i++;i>0;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s};
  const xe=v=>String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  /* head: string[]; body: array of arrays (numbers stay numbers, "" stays empty); widths: character widths */
  function xlsx({sheet="Sheet1",head,body,widths}){
    const cols=head.length,rowsN=body.length+1,lastRef=colName(cols-1)+rowsN;
    const cell=(r,c,v,s)=>{const ref=colName(c)+r;if(v===""||v==null)return `<c r="${ref}" s="${s}"/>`;if(typeof v==="number")return `<c r="${ref}" s="${s+0}"><v>${v}</v></c>`;return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xe(v)}</t></is></c>`};
    let sd=`<row r="1" ht="30" customHeight="1">${head.map((h,c)=>cell(1,c,h,1)).join("")}</row>`;
    body.forEach((row,i)=>{sd+=`<row r="${i+2}">${row.map((v,c)=>cell(i+2,c,v,typeof v==="number"?3:2)).join("")}</row>`});
    const colsXml=`<cols>${(widths||head.map(()=>18)).map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
    const sheetXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${colsXml}<sheetData>${sd}</sheetData><autoFilter ref="A1:${lastRef}"/><pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`;
    const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF172B50"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD0D7E2"/></left><right style="thin"><color rgb="FFD0D7E2"/></right><top style="thin"><color rgb="FFD0D7E2"/></top><bottom style="thin"><color rgb="FFD0D7E2"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    return zip([
      ["[Content_Types].xml",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
      ["_rels/.rels",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ["xl/workbook.xml",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xe(sheet).slice(0,31)}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${xe(sheet).slice(0,31)}'!$A$1:$${colName(cols-1)}$${rowsN}</definedName></definedNames></workbook>`],
      ["xl/_rels/workbook.xml.rels",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ["xl/styles.xml",styles],["xl/worksheets/sheet1.xml",sheetXml]])}

  return {parse,rows,xlsx,zip,crc32};
})();
if(typeof module!=="undefined")module.exports=EpfoCore;
