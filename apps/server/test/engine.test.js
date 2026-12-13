import test from 'node:test';
import assert from 'node:assert/strict';
import { PartyEngine } from '../src/engine.js';

const make = (n = 12) => new PartyEngine({
  roster: Array.from({length:n},(_,i)=>({id:`p${i}`, studentNo:`DEMO${i}`,name:`测试人员${i}`}))
});
test('演示账号必须同时匹配编号与姓名', () => {
  const e=make();
  assert.throws(()=>e.login('DEMO0','错误姓名'), {status:401});
  const {token,me}=e.login('DEMO0','测试人员0');
  assert.equal(me.id,'p0');
  assert.equal(e.meByToken(token),'p0');
});
test('签到幂等：同一人重复签到只有一条', () => {
  const e=make(); e.checkin('p0'); e.checkin('p0');
  assert.equal(e.checkins.size,1);
});
test('未签到无法发送弹幕或投票', () => {
  const e=make();
  assert.throws(()=>e.sendMessage('p0','你好'), {status:403});
  assert.throws(()=>e.vote('p0','show01'), {status:403});
});
test('发送弹幕需人工审核，且五秒内限制重复发送', () => {
  let t=100000;const e=new PartyEngine({clock:()=>t});e.checkin('u1');
  const x=e.sendMessage('u1','校园晚会你好');
  assert.equal(x.status,'pending');
  assert.equal(e.publicState().messages.length,0);
  assert.throws(()=>e.sendMessage('u1','另一条'), {status:429});
  e.moderateMessage(x.id,'approved');
  assert.equal(e.publicState().messages.length,1);
  t+=5000;e.sendMessage('u1','间隔五秒');
});
test('管理员可删除已上墙弹幕，大屏列表同步移除', () => {
  const e=make(); e.checkin('p0');
  e.setModeration('auto');
  const x=e.sendMessage('p0','需要删除的弹幕');
  assert.equal(e.publicState().messages.length,1);
  assert.equal(e.adminState().approvedMessages.length,1);
  e.deleteMessage(x.id);
  assert.equal(e.publicState().messages.length,0);
  assert.equal(e.adminState().approvedMessages.length,0);
  assert.throws(()=>e.deleteMessage(x.id),{status:404});
});
test('每人每节目只投一次，允许给不同节目投票', () => {
  const e=make();e.checkin('p0');
  e.vote('p0','show01');
  assert.throws(()=>e.vote('p0','show01'), {status:409});
  e.vote('p0','show02');
  assert.equal(e.votes.size,2);
});
test('抽奖跨轮不重复中奖，开奖请求幂等，奖品数量约束', () => {
  const e=make(12);
  for(let i=0;i<12;i++) e.checkin(`p${i}`);
  const a=e.draw({prizeId:'third',count:5,requestId:'request-0001'});
  const again=e.draw({prizeId:'third',count:5,requestId:'request-0001'});
  assert.deepEqual(a,again);assert.equal(e.winners.length,5);
  const b=e.draw({prizeId:'third',count:7,requestId:'request-0002'});
  assert.equal(b.winners.length,7);
  assert.equal(new Set(e.winners.map(w=>w.userId)).size,12);
  assert.throws(()=>e.draw({prizeId:'second',count:1,requestId:'request-0003'}),{status:409});
});
test('抽奖不得超过奖项余额，抽中名单不应泄露完整编号', () => {
  const e=make();for(let i=0;i<12;i++) e.checkin(`p${i}`);
  assert.throws(()=>e.draw({prizeId:'first',count:2,requestId:'request-0004'}),{status:409});
  const r=e.draw({prizeId:'first',count:1,requestId:'request-0005'});
  assert.ok(r.winners[0].number.includes('***'));
});
test('问答验证签到、唯一作答、评分与服务端截止时间', () => {
  let t=100000; const e=new PartyEngine({clock:()=>t}); e.checkin('u1');
  e.startQuiz('q1');
  assert.deepEqual(e.answer('u1',2),{correct:true,score:10});
  assert.throws(()=>e.answer('u1',0),{status:409});
  assert.equal(e.myState('u1').score,10);
  t+=46000;
  assert.throws(()=>e.answer('u2',1),{status:403});
});
