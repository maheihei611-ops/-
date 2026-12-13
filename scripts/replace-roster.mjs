/**
 * Reuse with another authorised cohort, after an activity factory reset.
 * Stop the service before invoking. No sensitive roster is logged.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { LocalStore } from '../apps/server/src/store.js';
import { validateRoster } from '../apps/server/src/config.js';

if(process.argv[2] !== '--confirm-service-stopped-and-roster-authorized'){
  console.error('拒绝执行：先停掉服务，确认名单已授权，再添加 --confirm-service-stopped-and-roster-authorized 参数。');
  process.exit(2);
}
const dbFile=process.env.PARTY_DB_PATH;
const rosterFile=process.env.PARTY_ROSTER_FILE;
if(!dbFile||!rosterFile||!isAbsolute(dbFile)||!isAbsolute(rosterFile)){
  console.error('必须提供 PARTY_DB_PATH 和 PARTY_ROSTER_FILE 的绝对路径。');
  process.exit(2);
}
let store;
try {
  const roster=validateRoster(JSON.parse(readFileSync(resolve(rosterFile),'utf8')));
  if(!roster.length)throw Error('新授权名单为空。');
  store=new LocalStore(resolve(dbFile));
  const saved=store.load();
  if(!saved)throw Error('没有活动数据库状态，请先启动正式服务建立配置。');
  const latest=store.getResetHistory()?.[0];
  if(latest?.mode!=='factory' ||
    (saved.checkins||[]).length || (saved.votes||[]).length || (saved.messages||[]).length ||
    (saved.winners||[]).length || (saved.rounds||[]).length || (saved.answers||[]).length ||
    saved.checkinOpen || saved.voteOpen || saved.director?.status!=='ready')
      throw Error('仅允许在后台执行“清空并恢复默认模板”且无活动记录时更新参与名单。');
  const backup=await store.backupBeforeReset();
  saved.roster=roster;
  saved.audit=[{id:'log_roster_'+Date.now(),at:new Date().toISOString(),action:'roster:replaced',details:{participantCount:roster.length}}];
  store.save(saved);
  console.log(`授权名单更换完成：${roster.length} 人。更新前备份：${backup.file}`);
  console.log('请在新名单与数据授权都确认后重新启动服务。');
}catch(err){console.error('未完成名单更换：',err.message);process.exitCode=1;}
finally{store?.close();}
