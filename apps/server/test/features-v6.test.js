import test from 'node:test';
import assert from 'node:assert/strict';
import { PartyEngine } from '../src/engine.js';

function setup(n=10) {
  let tick=1000000;
  const e=new PartyEngine({ clock:()=>tick, roster:Array.from({length:n},(_,i)=>({id:`p${i}`,studentNo:`DEMO${i+1}`,name:`演示同学${i+1}`})) });
  for(let i=0;i<n;i++)e.checkin(`p${i}`);
  return {e, later:(millis=12000)=>{tick+=millis;}};
}
test('V6 人工排除抽奖资格并可恢复，保留签到和投票资格',()=>{
  const {e}=setup(4);
  assert.throws(()=>e.setDrawEligibility('p0',false,'不行'),{status:400});
  e.setDrawEligibility('p0',false,'舞台工作人员不参与抽奖');
  assert.equal(e.myState('p0').checkedIn,true);
  assert.equal(e.myState('p0').drawEligible,false);
  e.vote('p0','show01');
  const result=e.draw({prizeId:'second',count:3,requestId:'excluded-draw-request'});
  assert.equal(result.round.candidateCount,3);
  assert.ok(!result.round.candidates.includes('p0'));
  assert.ok(!e.winners.some(w=>w.userId==='p0'));
  e.setDrawEligibility('p0',true);
  assert.equal(e.myState('p0').drawEligible,true);
  assert.equal(e.drawPool().includes('p0'),true);
});
test('V6 中奖个人领奖码在公共接口中不可见，揭晓前学生不能读取',()=>{
  const {e,later}=setup(1);
  const result=e.draw({prizeId:'first',count:1,requestId:'voucher-draw-request',animate:true});
  assert.equal(e.publicState().winners.length,0);
  assert.equal(e.myState('p0').winner,null);
  later();
  const ticket=e.myState('p0').winner;
  assert.match(ticket.redemptionCode,/^[A-F0-9]{16}$/);
  assert.equal('redemptionCode' in e.publicState().winners[0],false);
  assert.equal('redemptionCode' in result.winners[0],false);
  assert.equal('redemptionCode' in e.screenState().winners[0],false);
  assert.equal('redemptionCode' in e.adminState().claims[0],false);
});
test('V6 输入一次性领奖码核销，不能重复使用，允许带空格和连接符',()=>{
  const {e}=setup(2);
  e.draw({prizeId:'first',count:1,requestId:'redeem-draw-request'});
  const w=e.winners[0];
  const v=w.redemptionCode;
  assert.throws(()=>e.redeemByCode('BAD CODE'),{status:400});
  assert.throws(()=>e.redeemByCode('1'.repeat(16)),{status:404});
  const redeemed=e.redeemByCode(`${v.slice(0,8)}-${v.slice(8)}`);
  assert.equal(redeemed.status,'claimed');
  assert.equal(e.myState(w.userId).winner.redemptionCode,null);
  assert.throws(()=>e.redeemByCode(v),{status:409});
  assert.throws(()=>e.claimWinner(w.id,'claimed'),{status:409});
});
test('V6 播放动画期间不能提前领奖',()=>{
  const {e,later}=setup(1);
  e.draw({prizeId:'first',count:1,requestId:'redeem-animation-01',animate:true});
  assert.throws(()=>e.redeemByCode(e.winners[0].redemptionCode),{status:409});
  later();assert.equal(e.redeemByCode(e.winners[0].redemptionCode).status,'claimed');
});
test('V6 相同开奖请求号对应不同奖项或人数时必须拒绝',()=>{
  const {e}=setup(8);
  const r=e.draw({prizeId:'second',count:1,requestId:'unique-draw-request'});
  assert.deepEqual(e.draw({prizeId:'second',count:1,requestId:'unique-draw-request'}),r);
  assert.throws(()=>e.draw({prizeId:'second',count:2,requestId:'unique-draw-request'}),{status:409});
  assert.throws(()=>e.draw({prizeId:'third',count:1,requestId:'unique-draw-request'}),{status:409});
});
test('V6 作废后补抽一名，原中奖者永久不回池，库存以有效中奖数计',()=>{
  const {e}=setup(5);
  e.draw({prizeId:'first',count:1,requestId:'original-draw-request'});
  const old=e.winners[0];
  e.claimWinner(old.id,'voided','本人确认放弃领奖');
  assert.equal(e.activeAwards('first'),0);
  const result=e.replaceVoidedWinner({winnerId:old.id,requestId:'replacement-req-01',reason:'本人确认放弃领奖',animate:false});
  assert.equal(result.winners.length,1);
  assert.equal(e.activeAwards('first'),1);
  assert.equal(e.winners.length,2);
  assert.equal(e.winners[1].replacementFor,old.id);
  assert.notEqual(e.winners[1].userId,old.userId);
  assert.equal(new Set(e.winners.map(w=>w.userId)).size,2);
  assert.equal(e.adminState().claims.find(w=>w.id===old.id).replacementWinnerId,e.winners[1].id);
  assert.deepEqual(e.replaceVoidedWinner({winnerId:old.id,requestId:'replacement-req-01',reason:'本人确认放弃领奖',animate:false}),result);
  assert.throws(()=>e.replaceVoidedWinner({winnerId:old.id,requestId:'replacement-req-02',reason:'再次补抽禁止',animate:false}),{status:409});
  assert.throws(()=>e.draw({prizeId:'first',count:1,requestId:'extra-draw-rejected'}),{status:409});
});
test('V6 禁止对未作废记录补抽；缺乏候选人时不能补抽',()=>{
  const {e}=setup(1);
  e.draw({prizeId:'first',count:1,requestId:'short-draw-req-01'});
  const w=e.winners[0];
  assert.throws(()=>e.replaceVoidedWinner({winnerId:w.id,requestId:'short-repl-req-1',reason:'学生不参与抽奖'}),{status:409});
  e.claimWinner(w.id,'voided','同学临时放弃奖品');
  assert.throws(()=>e.replaceVoidedWinner({winnerId:w.id,requestId:'short-repl-req-1',reason:'没有其他参与者'}),{status:409});
});
test('V6 快照恢复包含资格、补抽记录和一次性领奖码，兼容 V5 快照',()=>{
  const {e}=setup(5);
  e.setDrawEligibility('p4',false,'工作人员不在候选池');
  e.draw({prizeId:'first',count:1,requestId:'snapshot-draw-01'});
  const old=e.winners[0];e.claimWinner(old.id,'voided','确认放弃本轮奖品');
  e.replaceVoidedWinner({winnerId:old.id,requestId:'snapshot-replace-01',reason:'递补一名幸运同学',animate:false});
  const restored=setup(5).e;restored.restore(e.snapshot());
  assert.equal(restored.excludedParticipants.has('p4'),true);
  assert.equal(restored.replacementLinks.get(old.id),e.winners[1].id);
  assert.equal(restored.myState(e.winners[1].userId).winner.redemptionCode,e.winners[1].redemptionCode);
  assert.throws(()=>restored.redeemByCode(e.winners[1].redemptionCode.slice(0,4)),{status:400});
  const oldSnapshot=structuredClone(e.snapshot());oldSnapshot.version=3;delete oldSnapshot.excludedParticipants;delete oldSnapshot.replacementLinks;
  oldSnapshot.drawRequests=oldSnapshot.drawRequests.filter(([,r])=>r.action==='draw').map(([key,r])=>[key,r.result]);
  const compat=setup(5).e;compat.restore(oldSnapshot);
  assert.equal(compat.excludedParticipants.size,0);
  assert.equal(compat.replacementLinks.size,0);
  assert.deepEqual(compat.draw({prizeId:'first',count:1,requestId:'snapshot-draw-01'}),oldSnapshot.drawRequests[0][1]);
});
test('V6 学生会话8小时过期，主动退出立即无效，会话不随快照持久化',()=>{
  let t=1000;
  const e=new PartyEngine({clock:()=>t});
  const {token}=e.login('DEMO001','演示同学01');
  assert.equal(e.meByToken(token),'u1');
  const restored=new PartyEngine({clock:()=>t});restored.restore(e.snapshot());
  assert.throws(()=>restored.meByToken(token),{status:401});
  e.studentLogout(token);
  assert.throws(()=>e.meByToken(token),{status:401});
  const second=e.login('DEMO001','演示同学01');
  t+=8*3600*1000+1;
  assert.throws(()=>e.meByToken(second.token),{status:401});
});
test('V6 未揭晓中奖结果时即使管理员知道中奖ID也不能提前核销或作废',()=>{
  const {e,later}=setup(2);
  e.draw({prizeId:'first',count:1,requestId:'unrevealed-guard-01',animate:true});
  const id=e.winners[0].id;
  assert.throws(()=>e.claimWinner(id,'claimed'),{status:409});
  assert.throws(()=>e.claimWinner(id,'voided','已确认放弃领取'),{status:409});
  later();assert.equal(e.claimWinner(id,'voided','已确认放弃领取').status,'voided');
});
test('V6 从旧版快照迁移，为未核销中奖记录补领一次性码，不更改已经领奖状态',()=>{
  const {e}=setup(3);
  e.draw({prizeId:'second',count:2,requestId:'migration-draw-01'});
  e.claimWinner(e.winners[0].id,'claimed');
  const data=e.snapshot();data.version=3;
  for(const w of data.winners)delete w.redemptionCode;
  const next=setup(3).e;next.restore(data);
  assert.equal(next.winners[0].redemptionCode,undefined);
  assert.match(next.winners[1].redemptionCode,/^[A-F0-9]{16}$/);
  assert.equal(next.myState(next.winners[1].userId).winner.redemptionCode,next.winners[1].redemptionCode);
});
