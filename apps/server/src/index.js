import express from 'express';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { Server } from 'socket.io';
import { PartyEngine } from './engine.js';
import { LocalStore } from './store.js';
import { loadConfig, assertRosterMatches } from './config.js';
import { makeRateLimiter } from './rate-limit.js';

const config = loadConfig(); // 生产配置校验必须发生在服务启动前
const app = express();
app.disable('x-powered-by');
app.set('trust proxy','loopback');
app.use((req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Cache-Control','no-store');
  if(config.isProduction){
    if(req.headers.origin && req.headers.origin !== config.origin)
      return res.status(403).json({ok:false,error:'请求来源不受信任。'});
    if(!req.secure && req.path !== '/api/health')
      return res.status(403).json({ok:false,error:'生产 API 仅允许经 HTTPS 反向代理访问。'});
  }
  next();
});
app.use(express.json({ limit: '32kb' }));
app.use('/api', (req,res,next)=>{
  if(resetInProgress && req.method!=='GET')return res.status(503).json({ok:false,error:'正在安全备份并清空活动数据，请稍后重试。'});
  next();
});
const server = createServer(app);
const io = new Server(server, {
  serveClient:false,
  maxHttpBufferSize:16384,
  allowRequest:(req,callback)=>callback(null,!config.isProduction || req.headers.origin === config.origin)
});
const store = new LocalStore();
let resetInProgress = false;
const saved = store.load();
if(config.isProduction && config.authMode === 'roster') assertRosterMatches(saved,config.roster);
// 在生产自助登记模式下，严禁将旧版 DEMO/名单数据库直接当作新活动数据库使用。
if(config.authMode === 'self_register' && saved && saved.selfRegistration !== true)
  throw new Error('检测到非自助登记模式的旧数据库。请备份并为 V10 使用新的 PARTY_DB_PATH。');
const engine = new PartyEngine({
  ...(config.roster ? {roster:config.roster} : {}),
  requireEntryCode:config.requireEntryCode,
  selfRegistration: config.authMode === 'self_register'
});
if (saved) {
  engine.restore(saved);
  if(config.isProduction && engine.moderationMode!=='manual') throw Error('生产模式不允许自动通过弹幕。');
  store.save(engine.snapshot());
} else { if(config.isProduction){engine.checkinOpen=false;engine.voteOpen=false;}store.save(engine.snapshot()); }
const port = config.port;
const host = config.host;
const adminPassword = config.adminPassword || randomBytes(12).toString('base64url');
const screenPassword = config.screenPassword || randomBytes(10).toString('base64url');
// 限流键分离账号，避免同一校园出口的正常观众互相影响。
const loginLimit = makeRateLimiter({windowMs:15*60000,max:8,
  key:req=>`${req.ip}:${String(req.body?.studentNo||'').toUpperCase().slice(0,40)}`});
const adminLimit = makeRateLimiter({windowMs:15*60000,max:12,key:req=>req.ip});
const screenLimit = makeRateLimiter({windowMs:15*60000,max:15,key:req=>req.ip});
const mutateLimit = makeRateLimiter({windowMs:60000,max:45,
  key:req=>String(req.headers.authorization||req.ip).slice(0,160)});
app.use('/api/checkins',mutateLimit);
app.use('/api/danmaku',mutateLimit);
app.use('/api/votes',mutateLimit);
app.use('/api/quiz/answers',mutateLimit);
app.use('/api/admin',(req,res,next)=>req.method==='GET'?next():mutateLimit(req,res,next));
const wrap = fn => (req,res,next) => { try { Promise.resolve(fn(req,res)).catch(next); } catch(err){next(err);} };
const bearer = req => String(req.headers.authorization || '').replace(/^Bearer\s+/i,'').trim();
const studentId = req => engine.meByToken(bearer(req));
const admin = (req,roles) => engine.requireAdmin(bearer(req),roles);
const updated = () => io.emit('state:changed',{at:Date.now()});
const ok = (res,payload={}) => res.json({ok:true,...payload});
const mutate = fn => wrap((req,res)=>{
  const before = engine.snapshot();
  try {
    const result=fn(req);
    if(req.path.startsWith('/api/admin/') && req.path !== '/api/admin/login') {
      const actor=engine.adminTokens.get(bearer(req));
      if(actor) engine.log('admin:request',{username:actor.username,method:req.method,path:req.path});
    }
    store.save(engine.snapshot());
    updated();
    ok(res, result || {});
  } catch(err){ engine.restore(before); throw err; }
});
const csvCell = value => {
  let str=String(value??'');
  if (/^[\s]*[=+@\-\t\r]/.test(str))str="'"+str;
  return `"${str.replaceAll('"','""')}"`;
};
const broadcastReveal = () => {
  const remaining = engine.lotteryPresentation?.revealAt - Date.now();
  if(Number.isFinite(remaining) && remaining > 0) setTimeout(updated, remaining + 120).unref();
};
const csv = (rows) => '\ufeff'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n');

app.get('/api/health', (_req,res)=>ok(res,{service:'welcome-party-api',version:'0.9.0-rc.1',mode:config.isProduction?'DEPLOYMENT_RC_SQLITE':'LOCAL_DEMO_SQLITE',time:new Date().toISOString()}));
app.get('/api/public/state', (_req,res)=>ok(res,{data:engine.publicState()}));
app.post('/api/screen/login',screenLimit,wrap((req,res)=>ok(res,engine.loginScreen(req.body?.code,screenPassword))));
app.get('/api/screen/state',wrap((req,res)=>{engine.requireScreen(bearer(req));ok(res,{data:engine.screenState()});}));
// 首次登录可能创建学生记录，因此必须使用持久化事务式保存路径，而不是只返回临时会话。
app.post('/api/auth/login',loginLimit,mutate(req=>engine.login(req.body?.studentNo,req.body?.name,req.body?.entryCode)));
if(!config.isProduction) app.post('/api/auth/demo-login',loginLimit,wrap((req,res)=>ok(res,engine.login(req.body?.studentNo,req.body?.name))));
app.get('/api/me',wrap((req,res)=>ok(res,{me:engine.myState(studentId(req))})));
app.post('/api/auth/logout',wrap((req,res)=>{engine.studentLogout(bearer(req));ok(res);}));
app.post('/api/admin/logout',wrap((req,res)=>{engine.adminLogout(bearer(req));ok(res);}));
app.post('/api/checkins',mutate(req=>({me:engine.checkin(studentId(req),req.body?.code)})));
app.post('/api/danmaku',mutate(req=>({data:engine.sendMessage(studentId(req),req.body?.text)})));
app.post('/api/votes',mutate(req=>({me:engine.vote(studentId(req),req.body?.programId)})));
app.post('/api/quiz/answers',mutate(req=>({data:engine.answer(studentId(req),req.body?.choice)})));

app.post('/api/admin/login',adminLimit,mutate(req=>engine.adminLogin(req.body?.password,adminPassword,req.body?.username||'owner')));
app.get('/api/admin/state',wrap((req,res)=>{const session=admin(req);ok(res,{data:{...engine.adminState(),myAdmin:session}});}));
app.post('/api/admin/messages/:id/moderate',mutate(req=>{admin(req,['technician','moderator']);engine.moderateMessage(req.params.id,req.body?.action);return{};}));
app.delete('/api/admin/messages/:id',mutate(req=>{admin(req,['technician','moderator']);engine.deleteMessage(req.params.id);return{};}));
app.post('/api/admin/moderation',mutate(req=>{admin(req,['technician','moderator']);if(config.isProduction && req.body?.mode!=='manual') {const e=new Error('正式活动只允许人工审核弹幕。');e.status=403;throw e;} engine.setModeration(req.body?.mode);return{};}));
app.post('/api/admin/users/:id/mute',mutate(req=>{admin(req,['technician','moderator']);engine.muteUser(req.params.id,req.body?.muted);return{};}));
app.post('/api/admin/participants/:id/release',mutate(req=>{
  admin(req,['technician']);
  return {data:engine.releaseUnverifiedStudent(req.params.id,req.body?.reason)};
}));
app.post('/api/admin/checkins/rotate',mutate(req=>{admin(req,['technician','controller']);return{data:engine.rotateCheckinCode()};}));
app.post('/api/admin/checkins/require-code',mutate(req=>{admin(req,['technician','controller']);engine.requireCheckinCode(req.body?.enabled);return{};}));
app.post('/api/admin/checkins/status',mutate(req=>{admin(req,['technician','controller']);engine.setCheckinOpen(req.body?.open);return{};}));
app.post('/api/admin/voting',mutate(req=>{admin(req,['technician','controller']);engine.setVoteOpen(req.body?.open);return{};}));
app.post('/api/admin/quiz/start',mutate(req=>{admin(req,['technician','controller']);engine.startQuiz(req.body?.questionId,req.body?.durationSeconds??45);engine.setScreen('quiz');return{};}));
app.post('/api/admin/quiz/close',mutate(req=>{admin(req,['technician','controller']);engine.closeQuiz();return{};}));
// V7 · 现场导演控制台：仅控制场景，不会自动执行开奖、发奖、开题等敏感操作。
app.post('/api/admin/director/cues',mutate(req=>{admin(req,['technician','controller']);return{data:engine.cueUpdate(req.body||{})};}));
app.post('/api/admin/director/cues/:id/move',mutate(req=>{admin(req,['technician','controller']);return{data:engine.cueMove(req.params.id,req.body?.direction)};}));
app.delete('/api/admin/director/cues/:id',mutate(req=>{admin(req,['technician','controller']);return{data:engine.cueDelete(req.params.id)};}));
app.post('/api/admin/director/next',mutate(req=>{admin(req,['technician','controller']);return{data:engine.directorNext()};}));
app.post('/api/admin/director/select',mutate(req=>{admin(req,['technician','controller']);return{data:engine.directorSelect(req.body?.id)};}));
app.post('/api/admin/director/hold',mutate(req=>{admin(req,['technician','controller']);return{data:engine.directorHold(req.body?.hold)};}));
app.post('/api/admin/director/finish',mutate(req=>{admin(req,['technician','controller']);return{data:engine.directorFinish()};}));
app.post('/api/admin/director/reset',mutate(req=>{admin(req,['technician','controller']);return{data:engine.directorReset()};}));
app.post('/api/admin/director/emergency',mutate(req=>{admin(req,['technician','controller']);return{data:engine.emergencyStop(req.body?.reason)};}));
app.post('/api/admin/director/recover',mutate(req=>{admin(req,['technician','controller']);return{data:engine.emergencyResume()};}));

app.post('/api/admin/screen',mutate(req=>{admin(req,['technician','controller']);engine.setScreen(req.body?.scene);return{};}));
app.post('/api/admin/draws',mutate(req=>{
  admin(req,['technician','controller']);
  const data=engine.draw({...req.body,animate:true});
  // 动效结束时再次广播，让学生端在结果正式揭晓后刷新自己的中奖记录。
  broadcastReveal();
  return {data};
}));
app.post('/api/admin/winners/:id/redeem',mutate(req=>{admin(req,['technician','controller']);return{data:engine.claimWinner(req.params.id,req.body?.action,req.body?.note)};}));
// V6：优先使用学生本人提供的一次性领奖码，防止仅凭中奖记录编号误发奖。
app.post('/api/admin/winners/redeem-code',mutate(req=>{
  admin(req,['technician','controller']);return{data:engine.redeemByCode(req.body?.code)};
}));
app.post('/api/admin/winners/:id/replacement',mutate(req=>{
  admin(req,['technician','controller']);
  const data=engine.replaceVoidedWinner({winnerId:req.params.id,requestId:req.body?.requestId,reason:req.body?.reason,animate:true});
  broadcastReveal();return{data};
}));
app.post('/api/admin/users/:id/draw-eligibility',mutate(req=>{
  admin(req,['technician','controller']);return{data:engine.setDrawEligibility(req.params.id,req.body?.eligible,req.body?.reason)};
}));

app.post('/api/admin/programs',mutate(req=>{admin(req,['technician','controller']);return{data:engine.upsertProgram(req.body||{})};}));
app.post('/api/admin/programs/:id/status',mutate(req=>{admin(req,['technician','controller']);return{data:engine.setProgramActive(req.params.id,req.body?.active)};}));
app.post('/api/admin/prizes',mutate(req=>{admin(req,['technician','controller']);return{data:engine.upsertPrize(req.body||{})};}));
app.post('/api/admin/prizes/:id/status',mutate(req=>{admin(req,['technician','controller']);return{data:engine.setPrizeActive(req.params.id,req.body?.active)};}));
app.post('/api/admin/questions',mutate(req=>{admin(req,['technician','controller']);return{data:engine.upsertQuestion(req.body||{})};}));
app.post('/api/admin/questions/:id/status',mutate(req=>{admin(req,['technician','controller']);return{data:engine.setQuestionActive(req.params.id,req.body?.active)};}));
app.post('/api/admin/accounts',mutate(req=>{admin(req,['technician']);return{data:engine.createAdmin(req.body||{})};}));
app.post('/api/admin/accounts/:username/status',mutate(req=>{admin(req,['technician']);return{data:engine.setAdminEnabled(req.params.username,req.body?.enabled)};}));
// V9 · 技术管理员专属：服务端备份成功后才允许清除活动数据。
app.get('/api/admin/event/reset-info',wrap((req,res)=>{
  admin(req,['technician']);
  ok(res,{data:{event:engine.event,counts:{
    checkins:engine.checkins.size,messages:engine.messages.length,votes:engine.votes.size,
    winners:engine.winners.length,answers:engine.answers.size
  },history:store.getResetHistory()}});
}));
app.post('/api/admin/event/reset',wrap(async(req,res)=>{
  const session=admin(req,['technician']);
  if(req.body?.confirmation!=='确认清空活动数据'){
    const err=new Error('请输入完整确认文字：确认清空活动数据');err.status=400;throw err;
  }
  engine.verifyResetPassword(session,req.body?.password,adminPassword);
  if(resetInProgress){const err=new Error('清空操作正在进行中。');err.status=409;throw err;}
  resetInProgress=true;
  const before=engine.snapshot();
  try {
    // 提前校验业务前置条件，错误配置不会生成多余备份。
    const dry=new PartyEngine({roster:engine.roster,clock:engine.clock,randInt:engine.randInt,requireEntryCode:engine.requireEntryCode,selfRegistration:engine.selfRegistration});
    dry.restore(before);
    dry.resetActivity({mode:req.body?.mode,nextEvent:req.body?.nextEvent,actor:session.username});
    const archive=await store.backupBeforeReset();
    let outcome;
    try {
      outcome=engine.resetActivity({mode:req.body?.mode,nextEvent:req.body?.nextEvent,actor:session.username});
      store.saveReset(engine.snapshot(),{actor:session.username,mode:outcome.mode,backupFile:archive.file,removed:outcome.removed});
    }catch(err){engine.restore(before);throw err;}
    engine.invalidateSessionsAfterReset(bearer(req));
    updated();
    ok(res,{data:{...outcome,backupFile:archive.file,notice:'清空完成。备份仍在服务器受保护的备份目录中。'}});
  }finally{resetInProgress=false;}
}));
app.get('/api/admin/export/:kind',wrap((req,res)=>{
  admin(req,['technician','controller']);
  const kind=req.params.kind;
  const lookup={
    checkins:[['学号','姓名','签到时间'],...engine.roster.filter(p=>engine.checkins.has(p.id)).map(p=>[p.studentNo,p.name,engine.checkins.get(p.id)])],
    winners:[['奖项','学号','姓名','领奖状态','处理时间'],...engine.winners.map(w=>{const p=engine.roster.find(x=>x.id===w.userId);return[w.prizeName,p?.studentNo,p?.name,w.status,w.claimedAt||''];})],
    votes:[['节目','学号','投票时间'],...[...engine.votes.values()].map(v=>[engine.programs.find(p=>p.id===v.programId)?.name,engine.roster.find(p=>p.id===v.userId)?.studentNo,v.at])],
    leaderboard:[['昵称(脱敏)','积分'],...engine.leaderboard().map(x=>[x.name,x.score])],
    audit:[['时间','操作','说明'],...engine.audit.map(x=>[x.at,x.action,JSON.stringify(x.details)])]
  };
  if(!lookup[kind])return res.status(404).json({ok:false,error:'未知导出类型'});
  res.setHeader('Content-Type','text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',`attachment; filename="${kind}.csv"`);
  res.send(csv(lookup[kind]));
}));

// 如果启动时恢复了一轮尚未揭晓的抽奖，需要重新安排揭晓广播。
broadcastReveal();
app.use((err,_req,res,_next)=>{
  const status=Number(err.status)||500;
  if(status===500)console.error('[party-api]',err);
  res.status(status).json({ok:false,error:status===500?'服务端发生错误':err.message});
});
io.on('connection',socket=>socket.emit('state:changed',{at:Date.now()}));
server.listen(port,host,()=>{
  console.log(`\n[信息与人工智能学院迎新晚会 V9 RC] http://${host}:${port}`);
  if(!config.isProduction){
    console.log(`[本地 owner 管理员口令] ${adminPassword}`);
    console.log(`[本地大屏专用访问口令] ${screenPassword}`);
  }
  console.log(`[持久化文件] ${store.path}`);
  console.log(config.isProduction?'[部署候选版本] 仅允许 HTTPS Nginx 代理访问；正式活动前须完成合规、压测及彩排。':'[本地演示] 只允许虚拟 DEMO 学生数据。');
});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{
  io.close();server.close(()=>{store.close();process.exit(0)});
  setTimeout(()=>process.exit(1),4000).unref();
});
