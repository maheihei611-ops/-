import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, statSync, chmodSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
const input=process.env.PARTY_DB_PATH;
if (!input) {console.error('需要设置 PARTY_DB_PATH。');process.exit(2);}
const dbPath=resolve(input);
const outputDir=resolve(process.env.PARTY_BACKUP_DIR||join(dirname(dbPath),'backups'));
mkdirSync(outputDir,{recursive:true,mode:0o700});
statSync(dbPath);
const stamp=new Date().toISOString().replaceAll(':','-').replaceAll('.','-');
const filename=join(outputDir,`party-${stamp}.sqlite`);
const db=new DatabaseSync(dbPath,{readOnly:true});
try {
 await backup(db,filename);
 chmodSync(filename,0o600);
 console.log('已完成 SQLite 一致性备份：',filename);
 const keep=Number(process.env.PARTY_BACKUP_KEEP||96);
 if(Number.isInteger(keep) && keep>=4 && keep<=1000){
   const names=readdirSync(outputDir).filter(n=>/^party-.*\.sqlite$/.test(n)).sort().reverse();
   for(const name of names.slice(keep)) unlinkSync(join(outputDir,name));
 }
}finally{db.close();}
