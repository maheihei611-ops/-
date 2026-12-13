import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {PartyEngine,STUDENT_NO_PATTERN} from '../src/engine.js';
import {LocalStore} from '../src/store.js';
const make=()=>new PartyEngine({roster:[],selfRegistration:true,clock:()=>1000000,randInt:()=>123456});
test('V10 自助登记接受非空学号，不限定学校格式',()=>{
  for(const valid of ['202405001234','S2025A01','A','校内001'])
    assert.equal(STUDENT_NO_PATTERN.test(valid),true,valid);
  for(const empty of ['', ' ', '\t\n'])
    assert.equal(STUDENT_NO_PATTERN.test(empty),false);
});
test('V10 首次登录自助登记，后续相同信息复用内部ID与会话',()=>{
  const e=make();const a=e.login(' S2025A01 ','张三');const b=e.login('S2025A01','张三');
  assert.equal(e.roster.length,1);assert.equal(e.roster[0].studentNo,'S2025A01');assert.equal(a.me.id,b.me.id);assert.equal(e.meByToken(a.token),e.roster[0].id);
  assert.equal(e.publicState().selfRegistrationEnabled,true);
});
test('V10 学号已绑定姓名时不能覆盖，学号非空且姓名符合规则',()=>{
  const e=make();e.login('202405001234','张三');
  assert.throws(()=>e.login('202405001234','李四'),{status:409});
  for(const empty of ['', ' ', '\t\n']) assert.throws(()=>e.login(empty,'张三'),{status:400});
  assert.throws(()=>e.login('202405001235','A'),{status:400});
  assert.equal(e.roster.length,1);
});
test('V10 登记后需凭正确现场口令签到才获得抽奖资格',()=>{
  const e=make();const {me}=e.login('202405001234','张三');
  assert.equal(me.checkedIn,false);assert.equal(e.drawPool().length,0);
  assert.throws(()=>e.checkin(me.id,''),{status:403});
  e.setCheckinOpen(true);
  assert.throws(()=>e.checkin(me.id,'111111'),{status:403});
  e.checkin(me.id,'123456');e.checkin(me.id,'123456');
  assert.equal(e.checkins.size,1);assert.deepEqual(e.drawPool(),[me.id]);
  assert.throws(()=>e.requireCheckinCode(false),{status:403});
});
test('V10 自助登记及签到保存到本地SQLite，重启后记录保持但旧会话消失',()=>{
  const dir=mkdtempSync(join(tmpdir(),'party-v10-'));let store;
  try {
    const e=make();store=new LocalStore(join(dir,'test.sqlite'));
    const a=e.login('202405001234','张三');e.setCheckinOpen(true);e.checkin(a.me.id,'123456');store.save(e.snapshot());
    const restored=make();restored.restore(store.load());
    assert.equal(restored.roster.length,1);assert.equal(restored.checkins.size,1);
    assert.throws(()=>restored.meByToken(a.token),{status:401});
    assert.equal(restored.login('202405001234','张三').me.checkedIn,true);
  }finally{store?.close();rmSync(dir,{recursive:true,force:true});}
});
test('V10 同场清空活动数据保留登记者，创建新活动清空全部自助登记者',()=>{
  const e=make();e.login('202405001234','张三');
  e.setCheckinOpen(false);e.setVoteOpen(false);
  e.resetActivity({mode:'records'});assert.equal(e.roster.length,1);
  assert.equal(e.checkinCodeRequired,true);
  e.resetActivity({mode:'factory',nextEvent:{title:'下一场校园晚会',date:'2027-10-31',subtitle:'CAMPUS GALA'}});
  assert.equal(e.roster.length,0);assert.equal(e.adminUsers.length,0);
});
test('V10 解除学号占用仅限未签到、无互动记录的自助登记者',()=>{
  const e=make();const a=e.login('202405001234','张三');
  assert.throws(()=>e.releaseUnverifiedStudent(a.me.id,''),{status:400});
  assert.equal(e.releaseUnverifiedStudent(a.me.id,'证件核验后解除').studentNo,'202405001234');
  assert.equal(e.roster.length,0);
  assert.throws(()=>e.meByToken(a.token),{status:401});
  const b=e.login('202405001234','李四');
  e.setCheckinOpen(true);e.checkin(b.me.id,'123456');
  assert.throws(()=>e.releaseUnverifiedStudent(b.me.id,'现场申请注销'),{status:409});
});
test('V10 与旧 V9 数据库必须隔离，拒绝直接把 DEMO 名单导入生产自助登记',()=>{
  const e=make();const legacy=new PartyEngine().snapshot();
  assert.throws(()=>e.restore(legacy),{status:409});
  assert.throws(()=>new PartyEngine().restore(e.snapshot()),{status:409});
});
test('V10 生产配置自助登记模式不再强制要求 PARTY_ROSTER_FILE',()=>{
  const result=spawnSync(process.execPath,['--input-type=module','-e',"import {loadConfig} from './apps/server/src/config.js';const v=loadConfig();console.log(JSON.stringify({mode:v.authMode,entry:v.requireEntryCode,count:v.roster.length}))"],{
    cwd:process.cwd(),encoding:'utf8',env:{...process.env,NODE_ENV:'production',PARTY_AUTH_MODE:'self_register',PARTY_PUBLIC_ORIGIN:'https://party.example.net',PARTY_ADMIN_PASSWORD:'ArandomLongStringForOwner_789',PARTY_SCREEN_PASSWORD:'AnotherLongScreenPassword_432',PARTY_ROSTER_FILE:''}
  });
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/"mode":"self_register"/);
  assert.match(result.stdout,/"entry":false/);
  assert.match(result.stdout,/"count":0/);
});
