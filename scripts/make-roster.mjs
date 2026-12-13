// 仅在获得主办方授权的数据处理环境离线运行；原始 CSV 与分发凭证不得上传公共仓库。
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const argv=process.argv.slice(2);
const get = flag => argv[argv.indexOf(flag)+1];
const input=argv.includes('--input')?get('--input'):null;
const out=argv.includes('--out-dir')?get('--out-dir'):null;
if(!input||!out){console.error('用法: node scripts/make-roster.mjs --input <授权名单.csv> --out-dir <安全输出文件夹>');process.exit(2);}
// 标准 RFC4180 CSV 子集，支持带引号、逗号和换行的单元格。
function parseCSV(s){
  const rows=[];let row=[],cell='',quoted=false;
  s=s.replace(/^\uFEFF/,'');
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(quoted){ if(c==='"'&&s[i+1]==='"'){cell+='"';i++;}else if(c==='"')quoted=false;else cell+=c; }
    else if(c==='"'){ if(cell.trim()) throw Error('CSV 引号格式异常');quoted=true; }
    else if(c===','){row.push(cell.trim());cell='';}
    else if(c==='\n'){row.push(cell.trim());rows.push(row);row=[];cell='';}
    else if(c!=='\r')cell+=c;
  }
  if(quoted)throw Error('CSV 有未闭合引号');
  if(cell||row.length){row.push(cell.trim());rows.push(row);}
  return rows.filter(r=>r.some(v=>v));
}
const rows=parseCSV(readFileSync(resolve(input),'utf8'));
if(rows.length<2)throw Error('CSV 至少应含标题行和一条记录。');
const header=rows.shift();
const studentIndex=header.findIndex(s=>['学号','studentNo'].includes(s));
const nameIndex=header.findIndex(s=>['姓名','name'].includes(s));
if(studentIndex<0||nameIndex<0)throw Error('标题行必须包括学号,姓名（或 studentNo,name）。');
if(rows.length>10000)throw Error('人数超过可支持上限。');
const abc='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const code=()=>Array.from(randomBytes(12),b=>abc[b%abc.length]).join('');
const records=[],dispatch=[['学号','姓名','个人入场码']];const seen=new Set();
for(const r of rows){
 const studentNo=(r[studentIndex]||'').toUpperCase(),name=(r[nameIndex]||'').trim();
 if(!/^[A-Z0-9-]{3,40}$/.test(studentNo)||name.length<2||name.length>50||seen.has(studentNo)||studentNo.startsWith('DEMO'))throw Error('名单含无效或重复学号 / 无效姓名，请修正后重新生成。');
 seen.add(studentNo);
 const entryCode=code(),salt=randomBytes(16);
 records.push({id:'participant_'+randomBytes(12).toString('hex'),studentNo,name,entryCodeSalt:salt.toString('hex'),entryCodeHash:createHash('sha256').update(salt).update(entryCode).digest('hex')});
 dispatch.push([studentNo,name,entryCode]);
}
mkdirSync(resolve(out),{recursive:true,mode:0o700});
const rosterPath=join(resolve(out),'authorized-roster.json');
const dispatchPath=join(resolve(out),'OFFLINE-distribute-codes.csv');
const cell=v=>'"'+String(v).replaceAll('"','""')+'"';
writeFileSync(rosterPath,JSON.stringify(records,null,2)+'\n',{flag:'wx',mode:0o600});
writeFileSync(dispatchPath,'\uFEFF'+dispatch.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n',{flag:'wx',mode:0o600});
console.log(`已处理 ${records.length} 条授权记录。`);
console.log('部署用名单（无明文入场码）:',rosterPath);
console.log('离线分发文件（包含明文入场码；绝不可上传服务器或 GitHub）:',dispatchPath);
console.log('请由主办方依照授权流程分发凭证并妥善保管/到期删除分发表。');
