import test from 'node:test';
import assert from 'node:assert/strict';
import { PartyEngine } from '../src/engine.js';

const demo = (clock)=> new PartyEngine({clock,roster:[
 {id:'p1',studentNo:'DEMO001',name:'演示同学01'},
 {id:'p2',studentNo:'DEMO002',name:'演示同学02'},
 {id:'p3',studentNo:'DEMO003',name:'演示同学03'}
]});

test('V4 活动名称明确为信息与人工智能学院',()=>{
 const e=demo(()=>100000);
 assert.equal(e.publicState().event.title,'信息与人工智能学院迎新晚会');
 assert.deepEqual(e.login('DEMO001','演示同学01').me.displayName,'演示同学01');
 assert.throws(()=>e.login('DEMO001','演示同学02'),{status:401});
});

test('V4 抽奖阶段有服务器同步的倒计时、滚动和揭晓时间',()=>{
 let time=100000;const e=demo(()=>time);
 e.checkin('p1');e.checkin('p2');
 const r=e.draw({prizeId:'first',count:1,requestId:'animated-request-001',animate:true});
 const p=e.publicState().lotteryPresentation;
 assert.equal(p.startedAt,100000);
 assert.equal(p.countdownMs,5000);
 assert.equal(p.rollingMs,6500);
 assert.equal(p.revealAt,111500);
 assert.equal('revealWinners' in p,false);
 assert.equal(e.publicState().winners.length,0);
 assert.equal(e.publicState().counts.winners,0);
 assert.throws(()=>e.draw({prizeId:'second',count:1,requestId:'animated-request-002',animate:true}),{status:409});
 assert.deepEqual(e.draw({prizeId:'first',count:1,requestId:'animated-request-001',animate:true}),r);
 time=111501;
 assert.equal(e.publicState().winners.length,1);
 assert.equal(e.publicState().winners[0].number.includes('***'),true);
 assert.equal(e.screenState().winners[0].number.startsWith('DEMO'),true);
 assert.ok(e.screenState().winners[0].name.startsWith('演示同学'));
});

test('V4 大屏口令鉴权，公开接口不暴露完整中奖人信息',()=>{
 let time=200000;
 const e=demo(()=>time);e.checkin('p1');
 e.draw({prizeId:'first',count:1,requestId:'animated-request-003',animate:true});
 assert.throws(()=>e.loginScreen('wrong','screen123'),{status:401});
 assert.throws(()=>e.requireScreen('bad'),{status:401});
 const {token}=e.loginScreen('screen123','screen123');
 e.requireScreen(token);
 assert.deepEqual(e.screenState().lotteryPresentation.revealWinners,[]);
 assert.equal(e.myState('p1').winner,null);
 time+=11501;
 const display=e.screenState().lotteryPresentation.revealWinners[0];
 assert.equal(display.name,'演示同学01');
 assert.equal(display.number,'DEMO001');
 assert.equal(e.myState('p1').winner.number.includes('***'),true);
 assert.equal(e.publicState().winners[0].name.includes('*'),true);
 time+=12*3600000+1;
 assert.throws(()=>e.requireScreen(token),{status:401});
});

test('V4 持久化后开奖的时间线保持不变，但大屏授权令牌不落盘',()=>{
 let time=300000;const e=demo(()=>time);e.checkin('p1');
 e.draw({prizeId:'first',count:1,requestId:'animated-request-004',animate:true});
 const {token}=e.loginScreen('secret123','secret123');
 const copy=demo(()=>time);copy.restore(e.snapshot());
 assert.equal(copy.lotteryPresentation.revealAt,time+11500);
 assert.throws(()=>copy.requireScreen(token),{status:401});
 time+=12000;
 assert.equal(copy.screenState().winners[0].number,'DEMO001');
});
