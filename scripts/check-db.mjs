import { DatabaseSync } from 'node:sqlite';
if(!process.env.PARTY_DB_PATH)throw Error('缺少 PARTY_DB_PATH 环境变量');
const db=new DatabaseSync(process.env.PARTY_DB_PATH,{readOnly:true});
try{
 const r=db.prepare('PRAGMA integrity_check').all();
 if(r.length!==1||r[0].integrity_check!=='ok')throw Error('数据库完整性检查失败：'+JSON.stringify(r));
 const row=db.prepare('SELECT version,saved_at FROM saved_state WHERE id=1').get();
 console.log('数据库完整性 OK；快照版本:',row?.version,'最近保存:',row?.saved_at);
}finally{db.close();}
