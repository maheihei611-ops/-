import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PartyEngine } from '../src/engine.js';
import { LocalStore } from '../src/store.js';

const create = (n = 20,clock=()=>Date.now()) => new PartyEngine({clock, roster:Array.from({length:n},(_,i)=>({id:`p${i}`,studentNo:`DEMO${i}`,name:`演示同学${i}`}))});
test('问答同一题可开启新场次，同一场次限制一次作答',()=>{
  let time=100000;
  const e=create(4,()=>time);e.checkin('p0');
  e.startQuiz('q1',20);
  const first=e.quiz.sessionId;
  assert.deepEqual(e.answer('p0',2),{correct:true,score:10});
  assert.throws(()=>e.answer('p0',2),{status:409});
  e.closeQuiz();e.startQuiz('q1',20);
  assert.notEqual(e.quiz.sessionId,first);
  assert.deepEqual(e.answer('p0',2),{correct:true,score:10});
  assert.equal(e.myState('p0').score,20);
  assert.equal(e.myState('p0').answered.length,2);
  time+=21000;
  assert.throws(()=>e.answer('p0',2),{status:409});
});
test('签到暂停、弹幕禁言、奖项库存限制',()=>{
 const e=create();e.setCheckinOpen(false);
 assert.throws(()=>e.checkin('p0'),{status:409});
 e.setCheckinOpen(true);e.checkin('p0');
 e.muteUser('p0',true);
 assert.throws(()=>e.sendMessage('p0','你好'),{status:403});
 e.muteUser('p0',false);e.sendMessage('p0','你好');
 const w=e.draw({prizeId:'first',count:1,requestId:'prize-test-001'}).winners[0];
 assert.throws(()=>e.upsertPrize({id:'first',name:'一等奖',gift:'礼品',quantity:0}),{status:409});
 assert.equal(e.claimWinner(w.id,'claimed').status,'claimed');
 assert.throws(()=>e.claimWinner(w.id,'claimed'),{status:409});
 assert.equal(e.winners.length,1);
});
test('奖项、节目、题库增改停用',()=>{
 const e=create();
 const p=e.upsertProgram({name:'新节目',type:'舞蹈',team:'新生'});
 assert.ok(e.publicState().programs.some(x=>x.id===p.id));
 e.setProgramActive(p.id,false);
 assert.ok(!e.publicState().programs.some(x=>x.id===p.id));
 const prize=e.upsertPrize({name:'特别奖',gift:'纪念品',quantity:4});
 assert.ok(e.adminState().allPrizes.some(x=>x.id===prize.id));
 e.setPrizeActive(prize.id,false);
 assert.throws(()=>e.draw({prizeId:prize.id,count:1,requestId:'disabled-prize-01'}),{status:404});
 const q=e.upsertQuestion({title:'测试题',choices:['A','B','C','D'],answer:1,points:20});
 e.setQuestionActive(q.id,false);
 assert.throws(()=>e.startQuiz(q.id),{status:404});
});
test('不同管理员角色具有不同权限且可以被禁用',()=>{
 const e=create();
 e.createAdmin({username:'mod001',password:'strongPassword123',role:'moderator'});
 const {token}=e.adminLogin('strongPassword123','not-bootstrap','mod001');
 assert.equal(e.requireAdmin(token).role,'moderator');
 assert.throws(()=>e.requireAdmin(token,['controller','technician']),{status:403});
 e.setAdminEnabled('mod001',false);
 assert.throws(()=>e.requireAdmin(token),{status:401});
 assert.throws(()=>e.adminLogin('strongPassword123','not-bootstrap','mod001'),{status:401});
});
test('本地 SQLite 状态持久化、恢复与会话不落盘',()=>{
 const tmp=mkdtempSync(join(tmpdir(),'party-v3-'));
 try {
   const path=join(tmp,'party.sqlite');
   const store=new LocalStore(path);
   const e=create();e.checkin('p0');e.vote('p0','show01');
   e.adminLogin('123456789012','123456789012');
   store.save(e.snapshot());store.close();
   const second=new LocalStore(path);
   const restored=create();restored.restore(second.load());
   assert.equal(restored.checkins.size,1);
   assert.equal(restored.votes.size,1);
   assert.equal(restored.adminTokens.size,0);
   assert.equal(restored.tokens.size,0);
   second.close();
 } finally {rmSync(tmp,{recursive:true,force:true});}
});
test('开奖重复请求返回同一结果，核销后中奖者仍无法再次参与',()=>{
 const e=create(10);
 for(let i=0;i<10;i++)e.checkin(`p${i}`);
 const result=e.draw({prizeId:'second',count:2,requestId:'retry-request-01'});
 const retry=e.draw({prizeId:'second',count:2,requestId:'retry-request-01'});
 assert.deepEqual(retry,result);
 e.claimWinner(result.winners[0].id,'voided','未到场领取奖品');
 e.draw({prizeId:'third',count:5,requestId:'retry-request-02'});
 assert.equal(new Set(e.winners.map(x=>x.userId)).size,7);
});
test('动态签到口令要求正确且有效的六位码',()=>{
 let t=500000;const e=create(3,()=>t);
 e.requireCheckinCode(true);
 assert.equal(e.checkinCode.length,6);
 assert.throws(()=>e.checkin('p0','000000'),{status:403});
 const code=e.checkinCode;
 e.checkin('p0',code);
 t+=181000;
 assert.throws(()=>e.checkin('p1',code),{status:403});
 e.rotateCheckinCode();e.checkin('p1',e.checkinCode);
 assert.equal(e.checkins.size,2);
});
