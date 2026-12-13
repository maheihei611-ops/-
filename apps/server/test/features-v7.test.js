import test from 'node:test';
import assert from 'node:assert/strict';
import { PartyEngine } from '../src/engine.js';

function makeEngine(n=8){
  let tick=2000000;
  const roster=Array.from({length:n},(_,i)=>({id:`s${i}`,studentNo:`DEMO${i+1}`,name:`演示同学${i+1}`}));
  const e=new PartyEngine({roster,clock:()=>tick,randInt:(size)=>Math.min(size-1,0)});
  return {e,advance:(ms)=>{tick+=ms;}};
}
test('V7 默认包含可执行导演流程；第一步不会自动抽奖',()=>{
  const {e}=makeEngine();
  assert.equal(e.directorSummary(true).cues.length,7);
  assert.equal(e.director.status,'ready');
  assert.equal(e.directorNext().currentCue.title,'入场签到与欢迎');
  assert.equal(e.screenScene,'welcome');
  e.directorNext();e.directorNext();
  assert.equal(e.screenScene,'lottery');
  assert.equal(e.winners.length,0);
  assert.equal(e.rounds.length,0);
});
test('V7 流程暂停不能切换环节，恢复后可以继续',()=>{
  const {e}=makeEngine();
  e.directorNext();e.directorHold(true);
  assert.equal(e.director.status,'paused');
  assert.throws(()=>e.directorNext(),{status:409});
  assert.throws(()=>e.directorSelect('cue-quiz'),{status:409});
  e.directorHold(false);e.directorNext();
  assert.equal(e.screenScene,'danmaku');
});
test('V7 支持添加、编辑、排序和删除环节，运行时不允许编辑',()=>{
  const {e}=makeEngine();
  const c=e.cueUpdate({title:'开场节目表演',scene:'welcome',note:'主持人开场'});
  assert.equal(e.cues.at(-1).title,'开场节目表演');
  e.cueMove(c.id,'up');assert.equal(e.cues.at(-2).id,c.id);
  e.cueUpdate({id:c.id,title:'开场舞',scene:'danmaku'});
  assert.equal(e.cues.at(-2).scene,'danmaku');
  e.directorNext();
  assert.throws(()=>e.cueDelete(c.id),{status:409});
  assert.throws(()=>e.cueUpdate({title:'新环节',scene:'welcome'}),{status:409});
  e.directorFinish();
  assert.equal(e.cueDelete(c.id).id,c.id);
});
test('V7 流程配置严格校验边界和场景',()=>{
  const {e}=makeEngine();
  assert.throws(()=>e.cueUpdate({title:'a',scene:'welcome'}),{status:400});
  assert.throws(()=>e.cueUpdate({title:'节目环节',scene:'unknown'}),{status:400});
  assert.throws(()=>e.cueMove('cue-welcome','up'),{status:409});
  assert.throws(()=>e.cueDelete('no-cue'),{status:404});
  assert.throws(()=>e.directorSelect('bad-step'),{status:404});
});
test('V7 紧急暂停拦截新签到、弹幕、投票、答题和开奖',()=>{
  const {e}=makeEngine();
  e.checkin('s0');e.checkin('s1');
  e.directorNext();
  e.startQuiz('q1',45);
  e.emergencyStop('现场网络需要临时调整');
  assert.equal(e.director.status,'paused');
  assert.equal(e.publicState().emergencyPaused,true);
  assert.equal('reason' in e.publicState(),false);
  assert.equal(e.adminState().emergency.reason,'现场网络需要临时调整');
  assert.throws(()=>e.checkin('s2'),{status:423});
  assert.throws(()=>e.sendMessage('s0','hello'),{status:423});
  assert.throws(()=>e.vote('s0','show01'),{status:423});
  assert.throws(()=>e.answer('s0',2),{status:423});
  assert.throws(()=>e.draw({prizeId:'first',count:1,requestId:'emergency-draw-attempt'}),{status:423});
  assert.throws(()=>e.startQuiz('q2',45),{status:423});
  assert.throws(()=>e.setScreen('lottery'),{status:423});
  assert.equal(e.winners.length,0);
  assert.equal(e.votes.size,0);
  e.emergencyResume();
  assert.equal(e.director.status,'running');
  assert.equal(e.publicState().emergencyPaused,false);
  e.vote('s0','show01');assert.equal(e.votes.size,1);
});
test('V7 紧急暂停不允许缺少原因，不能重复暂停或恢复',()=>{
  const {e}=makeEngine();
  assert.throws(()=>e.emergencyStop('网络'),{status:400});
  e.emergencyStop('网络断开准备处理');
  assert.throws(()=>e.emergencyStop('第二次要求暂停'),{status:409});
  assert.throws(()=>e.directorNext(),{status:423});
  e.emergencyResume();
  assert.throws(()=>e.emergencyResume(),{status:409});
});
test('V7 原有中奖结果不因导演重置而丢失',()=>{
  const {e}=makeEngine();
  e.checkin('s0');e.checkin('s1');
  e.directorNext();
  e.draw({prizeId:'first',count:1,requestId:'director-test-draw'});
  assert.equal(e.winners.length,1);
  e.directorReset();
  assert.equal(e.winners.length,1);
  assert.equal(e.director.status,'ready');
  assert.equal(e.screenScene,'welcome');
});
test('V7 开奖动画进行中不能跳离开奖场景，且不能重置流程',()=>{
  const {e,advance}=makeEngine();
  e.checkin('s0');
  e.draw({prizeId:'first',count:1,requestId:'director-animation-01',animate:true});
  assert.throws(()=>e.directorSelect('cue-welcome'),{status:409});
  assert.throws(()=>e.directorReset(),{status:409});
  advance(11600);
  e.directorSelect('cue-welcome');
  assert.equal(e.screenScene,'welcome');
});
test('V7 快照恢复含流程位置及紧急暂停，V6 快照自动补默认配置',()=>{
  const {e}=makeEngine();
  e.directorNext();e.directorNext();e.emergencyStop('设备掉线需要检查');
  const old=e.snapshot();
  assert.equal(old.version,6);
  const restored=makeEngine().e;restored.restore(old);
  assert.equal(restored.director.currentCueId,'cue-danmaku');
  assert.equal(restored.emergency.active,true);
  assert.throws(()=>restored.checkin('s0'),{status:423});
  restored.emergencyResume();
  assert.equal(restored.screenScene,'danmaku');
  const v6={...old,version:4};delete v6.cues;delete v6.director;delete v6.emergency;
  const legacy=makeEngine().e;legacy.restore(v6);
  assert.equal(legacy.director.status,'ready');
  assert.equal(legacy.cues.length,7);
  assert.equal(legacy.emergency.active,false);
});
test('V7 普通公共状态不包含管理员提示和紧急原因',()=>{
  const {e}=makeEngine();
  e.cueUpdate({title:'节目临时安排',scene:'welcome',note:'后台工作人员专用提醒'});
  e.emergencyStop('管理员内部处理说明');
  const publicText=JSON.stringify(e.publicState());
  assert.equal(publicText.includes('后台工作人员专用提醒'),false);
  assert.equal(publicText.includes('管理员内部处理说明'),false);
});
