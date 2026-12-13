import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { PartyEngine } from '../src/engine.js';
import { LocalStore } from '../src/store.js';

const make = () => {
  let at=Date.now();
  const engine=new PartyEngine({clock:()=>at});
  const advance=ms=>{at+=ms};
  return {engine,advance};
};
function collect(e){
  e.checkin('u1');
  e.sendMessage('u1','欢迎新同学');
  e.vote('u1','show01');
  e.startQuiz('q1',45);
  e.answer('u1',2);
  e.closeQuiz();
  e.draw({prizeId:'third',count:1,requestId:'draw-random-unique-v9',animate:false});
  e.muteUser('u1',true);
  e.setCheckinOpen(false);e.setVoteOpen(false);
}
test('V9 仅清空活动记录，保留授权名单、节目配置与技术管理员',()=>{
  const {engine:e}=make();
  e.createAdmin({username:'staff01',password:'SamplePassword123456',role:'technician'});
  e.upsertProgram({name:'定制节目',type:'舞蹈',team:'学院'});
  collect(e);
  const originalRoster=structuredClone(e.roster);
  const originalPrograms=structuredClone(e.programs);
  const result=e.resetActivity({mode:'records',actor:'owner'});
  assert.equal(result.removed.winners,1);
  assert.equal(result.removed.votes,1);
  assert.equal(e.checkins.size,0);assert.equal(e.votes.size,0);
  assert.equal(e.messages.length,0);assert.equal(e.winners.length,0);
  assert.equal(e.rounds.length,0);assert.equal(e.answers.size,0);
  assert.equal(e.drawRequests.size,0);assert.equal(e.audit.length,1);
  assert.equal(e.audit[0].action,'activity:reset');
  assert.deepEqual(e.roster,originalRoster);
  assert.deepEqual(e.programs,originalPrograms);
  assert.equal(e.adminUsers.length,1);
  assert.equal(e.checkinOpen,false);assert.equal(e.voteOpen,false);
  assert.equal(e.publicState().counts.winners,0);
});
test('V9 恢复默认模板模式保留授权名单与管理员但删除自定义节目、奖项、题库及流程',()=>{
  const {engine:e}=make();
  e.upsertProgram({name:'自定义新节目'});
  e.upsertPrize({name:'特别礼品',gift:'背包',quantity:5});
  e.upsertQuestion({title:'自定义题目',choices:['甲','乙','丙','丁'],answer:0,points:5});
  e.setCheckinOpen(false);e.setVoteOpen(false);
  const originalRoster=e.roster.length;
  const oldEvent=e.event.id;
  e.resetActivity({mode:'factory',nextEvent:{title:'信息与人工智能学院2027迎新晚会',date:'2027-10-30',subtitle:'WELCOME'},actor:'owner'});
  assert.equal(e.programs.length,0);
  assert.equal(e.prizes.length,0);
  assert.equal(e.questions.length,0);
  assert.equal(e.cues.length,7);
  assert.equal(e.roster.length,originalRoster);
  assert.notEqual(e.event.id,oldEvent);
  assert.equal(e.event.date,'2027-10-30');
  assert.equal(e.screenScene,'welcome');
});
test('V9 清空活动必须拒绝仍开放的签到、投票、问答和正在演出的流程',()=>{
  const {engine:e}=make();
  assert.throws(()=>e.resetActivity({mode:'records'}),{status:409});
  e.setCheckinOpen(false);e.setVoteOpen(false);
  e.startQuiz('q1',45);
  assert.throws(()=>e.resetActivity({mode:'records'}),{status:409});
  e.closeQuiz();e.directorNext();
  assert.throws(()=>e.resetActivity({mode:'records'}),{status:409});
  e.directorFinish();
  assert.doesNotThrow(()=>e.resetActivity({mode:'records'}));
});
test('V9 开奖动画进行中绝不允许删除任何记录',()=>{
  const {engine:e,advance}=make();
  e.checkin('u1');e.draw({prizeId:'third',count:1,requestId:'some-unique-v9-request',animate:true});
  e.setCheckinOpen(false);e.setVoteOpen(false);
  assert.throws(()=>e.resetActivity({mode:'records'}),{status:409});
  assert.equal(e.winners.length,1);
  advance(11501);
  assert.doesNotThrow(()=>e.resetActivity({mode:'records'}));
});
test('V9 管理员必须再次输入本人密码；清空后只有操作员管理员会话保留',()=>{
  const {engine:e}=make();
  const owner=e.adminLogin('StrongOwnerPassword123!','StrongOwnerPassword123!','owner');
  const additional=e.createAdmin({username:'secondtech',password:'SamplePassword123456',role:'technician'});
  const additionalSession=e.adminLogin('SamplePassword123456','StrongOwnerPassword123!','secondtech');
  const student=e.login('DEMO001','演示同学01');
  const screen=e.loginScreen('ScreenPassword123','ScreenPassword123');
  assert.throws(()=>e.verifyResetPassword(e.requireAdmin(owner.token,['technician']),'bad','StrongOwnerPassword123!'),{status:403});
  assert.doesNotThrow(()=>e.verifyResetPassword(e.requireAdmin(owner.token,['technician']),'StrongOwnerPassword123!','StrongOwnerPassword123!'));
  assert.doesNotThrow(()=>e.verifyResetPassword(e.requireAdmin(additionalSession.token,['technician']),'SamplePassword123456','StrongOwnerPassword123!'));
  e.setCheckinOpen(false);e.setVoteOpen(false);e.resetActivity({mode:'records'});
  e.invalidateSessionsAfterReset(owner.token);
  assert.equal(e.requireAdmin(owner.token,['technician']).username,'owner');
  assert.throws(()=>e.requireAdmin(additionalSession.token),{status:401});
  assert.throws(()=>e.meByToken(student.token),{status:401});
  assert.throws(()=>e.requireScreen(screen.token),{status:401});
});
test('V9 正式 SQLite 备份可恢复完整旧记录，重置历史与新状态均持久化',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'party-v9-reset-'));
  const filename=join(temp,'party.sqlite');
  const envBackup=process.env.PARTY_BACKUP_DIR;
  process.env.PARTY_BACKUP_DIR=join(temp,'backups');
  let store;
  try {
    store=new LocalStore(filename);
    const e=make().engine;
    collect(e);store.save(e.snapshot());
    const old=e.snapshot();
    const archived=await store.backupBeforeReset();
    assert.ok(statSync(archived.path).size>4096);
    const result=e.resetActivity({mode:'records',actor:'owner'});
    store.saveReset(e.snapshot(),{actor:'owner',mode:'records',backupFile:archived.file,removed:result.removed});
    assert.equal(store.getResetHistory().length,1);
    assert.equal(new PartyEngine().publicState().counts.registered,40);
    assert.equal(store.load().winners.length,0);
    store.close();store=null;
    const archiveDb=new DatabaseSync(archived.path,{readOnly:true});
    try {
      const previous=JSON.parse(archiveDb.prepare('SELECT json FROM saved_state WHERE id=1').get().json);
      assert.equal(previous.winners.length,old.winners.length);
      assert.equal(previous.checkins.length,1);
      assert.equal(archiveDb.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    }finally{archiveDb.close();}
    store=new LocalStore(filename);
    assert.equal(store.load().checkins.length,0);
    assert.equal(store.getResetHistory()[0].backup_file,archived.file);
  }finally{
    store?.close();
    if(envBackup===undefined)delete process.env.PARTY_BACKUP_DIR;else process.env.PARTY_BACKUP_DIR=envBackup;
    rmSync(temp,{force:true,recursive:true});
  }
});
test('V9 模式与新活动日期校验：无效输入不得影响历史数据',()=>{
  const {engine:e}=make();
  e.setCheckinOpen(false);e.setVoteOpen(false);e.checkinOpen=false;
  e.checkins.set('u1',Date.now());
  for(const details of [
    {mode:'random'},
    {mode:'factory',nextEvent:{title:'新迎新活动',date:'明天'}},
    {mode:'factory',nextEvent:{title:'新迎新活动',date:'2026-11-31'}}
  ]) {
    assert.throws(()=>e.resetActivity(details));
    assert.equal(e.checkins.size,1);
  }
});

test('V9 新活动离线名单轮换仅在重置后允许，且替换前会备份',async()=>{
  const {writeFileSync}=await import('node:fs');
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const {createHash,randomBytes}=await import('node:crypto');
  const temp=mkdtempSync(join(tmpdir(),'party-v9-roster-'));
  try{
    const path=join(temp,'active.sqlite');
    const backupFolder=join(temp,'backups');
    const authorized=join(temp,'roster.json');
    const secret='ABCD1234EFGH';const salt=randomBytes(16).toString('hex');
    const newRoster=[{id:'participant_'+randomBytes(12).toString('hex'),studentNo:'2027000001',name:'测试学员',entryCodeSalt:salt,entryCodeHash:createHash('sha256').update(Buffer.from(salt,'hex')).update(secret).digest('hex')}];
    writeFileSync(authorized,JSON.stringify(newRoster));
    const store=new LocalStore(path);
    const e=new PartyEngine();e.setCheckinOpen(false);e.setVoteOpen(false);
    let reset=e.resetActivity({mode:'factory',nextEvent:{title:'2027年度新生迎新晚会',date:'2027-09-15'}});
    store.saveReset(e.snapshot(),{actor:'owner',mode:'factory',backupFile:'from-reset.sqlite',removed:reset.removed});
    store.close();
    const tool= fileURLToPath(new URL('../../../scripts/replace-roster.mjs',import.meta.url));
    const env={...process.env,PARTY_DB_PATH:path,PARTY_ROSTER_FILE:authorized,PARTY_BACKUP_DIR:backupFolder};
    const bad=spawnSync(process.execPath,[tool],{env,encoding:'utf8'});
    assert.notEqual(bad.status,0);
    const good=spawnSync(process.execPath,[tool,'--confirm-service-stopped-and-roster-authorized'],{env,encoding:'utf8'});
    assert.equal(good.status,0,good.stderr);
    const after=new LocalStore(path);
    try{
      assert.equal(after.load().roster.length,1);
      assert.equal(after.load().roster[0].studentNo,'2027000001');
      assert.equal(after.getResetHistory().length,1);
    }finally{after.close()}
  }finally{rmSync(temp,{force:true,recursive:true})}
});
