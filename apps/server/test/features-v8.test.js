import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { PartyEngine } from '../src/engine.js';
import { validateRoster, assertRosterMatches } from '../src/config.js';
import { makeRateLimiter } from '../src/rate-limit.js';
const entry='ABCD2345EFGH';
const salt=randomBytes(16).toString('hex');
const p={id:'participant_'+randomBytes(12).toString('hex'),studentNo:'202600001',name:'王小明',entryCodeSalt:salt,entryCodeHash:createHash('sha256').update(Buffer.from(salt,'hex')).update(entry).digest('hex')};
test('V8 授权名单格式、学号去重与演示账号拦截',()=>{
 assert.equal(validateRoster([p]).length,1);
 assert.throws(()=>validateRoster([p,p]),/重复/);
 assert.throws(()=>validateRoster([{...p,studentNo:'DEMO001'}]),/演示/);
 assert.throws(()=>validateRoster([{...p,entryCodeHash:'none'}]),/无效/);
});
test('V8 生产入场码校验不可仅用学号姓名绕过',()=>{
 const e=new PartyEngine({roster:[p],requireEntryCode:true});
 assert.equal(e.publicState().loginEntryCodeRequired,true);
 assert.throws(()=>e.login(p.studentNo,p.name),{status:401});
 assert.throws(()=>e.login(p.studentNo,p.name,'WRONGCODE1'),{status:401});
 assert.equal(e.login(p.studentNo,p.name,entry).me.displayName,p.name);
 assert.equal(e.login(p.studentNo,p.name,entry.toLowerCase()).me.displayName,p.name);
});
test('V8 活动数据库与授权名单不一致时拒绝覆盖',()=>{
 const e=new PartyEngine({roster:[p],requireEntryCode:true});
 assert.doesNotThrow(()=>assertRosterMatches(e.snapshot(),[p]));
 assert.throws(()=>assertRosterMatches(e.snapshot(),[{...p,entryCodeHash:'f'.repeat(64)}]),/不一致/);
 assert.throws(()=>assertRosterMatches(e.snapshot(),[]),/不一致/);
});
test('V8 速率限制：超过次数返回 429，独立账号不互相封锁',()=>{
 const handle=makeRateLimiter({max:2,windowMs:60000,key:req=>req.ip+':'+req.body.studentNo});
 function run(studentNo){let nextCalled=false;let status=200;const req={ip:'198.51.100.1',body:{studentNo}};const res={setHeader(){},status(code){status=code;return this},json(){return this}};handle(req,res,()=>{nextCalled=true});return{nextCalled,status};}
 assert.equal(run('one').nextCalled,true);
 assert.equal(run('one').nextCalled,true);
 assert.equal(run('one').status,429);
 assert.equal(run('two').nextCalled,true);
});
test('V8 默认公开状态不含完整学生名单、个人入场码哈希与领奖凭证',()=>{
 const e=new PartyEngine({roster:[p],requireEntryCode:true});
 const data=JSON.stringify(e.publicState());
 assert.ok(!data.includes(p.studentNo));
 assert.ok(!data.includes(p.entryCodeHash));
 assert.ok(!data.includes('redemptionCode'));
});
