import { randomBytes, randomInt, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

const now = () => new Date().toISOString();
const uid = (prefix) => `${prefix}_${randomBytes(8).toString('hex')}`;
const fail = (code, message) => { const e = new Error(message); e.status = code; throw e; };
const maskName = (name) => name?.length > 1 ? `${name[0]}${'*'.repeat(Math.max(1, name.length - 1))}` : '*';
export const STUDENT_NO_PATTERN = /^202[0-9]0500[0-9]{4}$/;
const maskNumber = (number) => { const s = String(number || ''); return s.length > 6 ? `${s.slice(0,4)}***${s.slice(-2)}` : `${s.slice(0,2)}***${s.slice(-1)}`; };

const seedRoster = Array.from({ length: 40 }, (_, index) => ({
  id: `u${index + 1}`, studentNo: `DEMO${String(index + 1).padStart(3, '0')}`,
  name: `演示同学${String(index + 1).padStart(2, '0')}`
}));

const seedPrograms = [
  { id: 'show01', name: '星河初见', type: '开场舞', team: '学院艺术团' },
  { id: 'show02', name: '青春留声机', type: '歌曲串烧', team: '新生代表' },
  { id: 'show03', name: '乘风逐梦', type: '舞台剧', team: '学生会' },
  { id: 'show04', name: '热爱无界', type: '乐队表演', team: '校园乐队' }
];
const seedPrizes = [
  { id: 'third', name: '三等奖', gift: '精美校园礼包', quantity: 12 },
  { id: 'second', name: '二等奖', gift: '无线蓝牙耳机', quantity: 5 },
  { id: 'first', name: '一等奖', gift: '特别惊喜大奖', quantity: 1 }
];
const seedQuestions = [
  { id: 'q1', title: '迎新晚会的正式活动日期是？', choices: ['10 月 20 日', '10 月 25 日', '10 月 31 日', '11 月 1 日'], answer: 2, points: 10 },
  { id: 'q2', title: 'HTTP 协议通常工作在哪一层？', choices: ['物理层', '网络层', '传输层', '应用层'], answer: 3, points: 10 },
  { id: 'q3', title: '哪一种结构采用先进先出规则？', choices: ['栈', '队列', '二叉树', '图'], answer: 1, points: 10 }
];

const stageScenes = ['welcome','danmaku','lottery','voting','quiz','winners'];
const initialCues = [
  { id:'cue-welcome', title:'入场签到与欢迎', scene:'welcome', note:'引导学生签到' },
  { id:'cue-danmaku', title:'现场弹幕互动', scene:'danmaku', note:'弹幕由审核员把关' },
  { id:'cue-lottery-1', title:'第一轮幸运抽奖', scene:'lottery', note:'切换至抽奖屏后，另行确认开奖' },
  { id:'cue-quiz', title:'知识问答', scene:'quiz', note:'切换场景后，由主持人手动开题' },
  { id:'cue-vote', title:'节目投票', scene:'voting', note:'投票开关需另行确认' },
  { id:'cue-lottery-2', title:'最终幸运大奖', scene:'lottery', note:'开奖是独立确认的敏感操作' },
  { id:'cue-winners', title:'中奖名单展示', scene:'winners', note:'展示已经公布的中奖名单' }
];
export class PartyEngine {
  constructor({ roster = seedRoster, clock = () => Date.now(), randInt = randomInt, requireEntryCode = false, selfRegistration = false } = {}) {
    this.requireEntryCode = requireEntryCode;
    this.selfRegistration = selfRegistration;
    this.clock = clock;
    this.randInt = randInt;
    this.roster = roster.map(x => ({ ...x }));
    this.tokens = new Map();
    this.adminTokens = new Map();
    this.adminUsers = [];
    this.mutedUsers = new Set();
    this.checkinOpen = true;
    this.checkinCodeRequired = selfRegistration;
    this.checkinCode = null;
    this.checkinCodeExpiresAt = 0;
    this.checkins = new Map();
    this.excludedParticipants = new Map(); // 人工排除抽奖资格，保留签到和历史记录
    this.replacementLinks = new Map(); // 已作废中奖记录 -> 补抽中奖记录，防重复补抽
    this.messages = [];
    this.messageCooldown = new Map();
    this.votes = new Map();
    this.winners = [];
    this.rounds = [];
    this.drawRequests = new Map();
    this.answers = new Map();
    this.programs = structuredClone(seedPrograms);
    this.prizes = structuredClone(seedPrizes);
    this.questions = structuredClone(seedQuestions);
    this.voteOpen = true;
    this.quiz = { sessionId: null, questionId: null, status: 'idle', openedAt: null, closesAt: null };
    this.quizSessions = [];
    this.screenScene = 'welcome';
    this.cues = structuredClone(initialCues);
    this.director = { status:'ready', currentCueId:null, updatedAt:this.clock(), revision:0 };
    this.emergency = { active:false, reason:'', startedAt:null, previousStatus:null };
    this.moderationMode = 'manual';
    this.audit = [];
    this.event = { id: 'welcome2026', title: '信息与人工智能学院迎新晚会', date: '2026-10-31', subtitle: '2026 WELCOME PARTY' };
    this.lotteryPresentation = null;
    this.screenTokens = new Map();
  }
  log(action, details = {}) { this.audit.unshift({ id: uid('log'), at: now(), action, details }); this.audit.length = Math.min(150, this.audit.length); }
  login(studentNo, name, entryCode) {
    const no = String(studentNo || '').trim();
    const studentName = String(name || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (this.selfRegistration) {
      if (!STUDENT_NO_PATTERN.test(no)) fail(400, '学号须为 12 位且符合 202x0500xxxx 格式。');
      if (studentName.length < 2 || studentName.length > 40 || !/^[\p{L}\p{M}·•\s'-]+$/u.test(studentName))
        fail(400, '请填写 2–40 字的真实姓名（仅支持文字和姓名连接符）。');
      let participant = this.roster.find(p => p.studentNo === no);
      if (participant && participant.name !== studentName)
        fail(409, '该学号已登记其他姓名，请联系工作人员处理；不要反复注册。');
      if (!participant) {
        if (this.roster.length >= 2000) fail(429, '登记人数已达到上限，请联系工作人员。');
        participant = {id: uid('self'), studentNo:no, name:studentName};
        this.roster.push(participant);
        this.log('participant:self-registered',{participantId:participant.id});
      }
      const token = randomBytes(32).toString('hex');
      this.tokens.set(token,{userId:participant.id,expires:this.clock()+8*3600*1000});
      return {token,me:this.myState(participant.id)};
    }
    const person = this.roster.find(p => p.studentNo === no && p.name === studentName);
    if (!person) fail(401, '学号、姓名或入场凭证不正确。');
    if (this.requireEntryCode) {
      if (!person.entryCodeSalt || !person.entryCodeHash || typeof entryCode !== 'string' || !/^[A-Z0-9-]{8,24}$/.test(entryCode.trim().toUpperCase())) fail(401,'学号、姓名或入场凭证不正确。');
      const calculated = createHash('sha256').update(Buffer.from(person.entryCodeSalt,'hex')).update(entryCode.trim().toUpperCase()).digest();
      const expected = Buffer.from(person.entryCodeHash,'hex');
      if (expected.length !== calculated.length || !timingSafeEqual(calculated,expected)) fail(401,'学号、姓名或入场凭证不正确。');
    }
    const token = randomBytes(32).toString('hex');
    this.tokens.set(token, { userId:person.id, expires:this.clock()+8*3600*1000 });
    return { token, me: this.myState(person.id) };
  }
  meByToken(token) {
    const session=this.tokens.get(token);
    if (!session || session.expires<=this.clock()) {
      if (session) this.tokens.delete(token);
      fail(401, '登录已失效，请重新登录。');
    }
    return session.userId;
  }
  studentLogout(token) {
    if (!this.tokens.has(token)) return;
    this.tokens.delete(token);
  }
  adminLogout(token) { this.adminTokens.delete(token); }

  adminLogin(password, adminPassword, username = 'owner') {
    let role = null;
    if (username === 'owner' && adminPassword && password === adminPassword) role = 'technician';
    const account = this.adminUsers.find(a => a.username === String(username).trim() && a.enabled);
    if (!role && account) {
      const hash = scryptSync(String(password || ''), Buffer.from(account.salt, 'hex'), 64);
      if (timingSafeEqual(hash, Buffer.from(account.hash, 'hex'))) role = account.role;
    }
    if (!role) fail(401, '管理员账号或密码错误。');
    const token = randomBytes(32).toString('hex');
    this.adminTokens.set(token, { username, role, expires: this.clock() + 12 * 3600 * 1000 });
    this.log('admin:login', { username, role });
    return { token, username, role };
  }
  requireAdmin(token, roles = ['technician','controller','moderator']) {
    const session = this.adminTokens.get(token);
    if (!session || session.expires <= this.clock()) fail(401, '管理员未登录或会话失效。');
    if (!roles.includes(session.role)) fail(403, '当前管理员无权执行此操作。');
    return session;
  }
  createAdmin({ username, password, role }) {
    const name = String(username || '').trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{2,23}$/.test(name)) fail(400, '管理员账号需为 3–24 位字母、数字、下划线或连字符，以字母开头。');
    if (this.adminUsers.some(a => a.username === name) || name === 'owner') fail(409, '管理员账号已存在。');
    if (!['controller','moderator','technician'].includes(role)) fail(400, '管理员角色无效。');
    if (typeof password !== 'string' || password.length < 12 || password.length > 128) fail(400, '密码长度须为 12–128 位。');
    const salt = randomBytes(16).toString('hex');
    this.adminUsers.push({ id: uid('admin'), username: name, role, salt, hash: scryptSync(password, Buffer.from(salt,'hex'), 64).toString('hex'), enabled: true });
    this.log('admin:create', { username:name, role });
    return { username:name, role };
  }
  setAdminEnabled(username, enabled) {
    const account = this.adminUsers.find(a => a.username === username);
    if (!account) fail(404, '管理员不存在。');
    account.enabled = Boolean(enabled);
    for (const [token, session] of this.adminTokens.entries()) if (session.username === username) this.adminTokens.delete(token);
    this.log('admin:enabled', { username, enabled: account.enabled });
    return { username, enabled: account.enabled };
  }
  setCheckinOpen(open) {
    if (open && this.selfRegistration && (!this.checkinCode || this.clock() >= this.checkinCodeExpiresAt)) this.rotateCheckinCode();
    this.checkinOpen = Boolean(open);
    this.log('checkin:status', { open:this.checkinOpen });
  }
  rotateCheckinCode() {
    this.checkinCode=String(this.randInt(100000,1000000));
    this.checkinCodeExpiresAt=this.clock()+180000;
    this.log('checkin:code-rotated',{expiresAt:this.checkinCodeExpiresAt});
    return {code:this.checkinCode,expiresAt:this.checkinCodeExpiresAt};
  }
  requireCheckinCode(enabled) {
    if (this.selfRegistration && !enabled) fail(403, '自助登记模式必须启用现场签到口令。');
    this.checkinCodeRequired=Boolean(enabled);
    if(this.checkinCodeRequired) this.rotateCheckinCode();
    this.log('checkin:code-required',{enabled:this.checkinCodeRequired});
  }
  checkin(userId,code) {
    this.requireInteractionActive();
    if(this.checkins.has(userId))return this.myState(userId);
    if(this.checkinCodeRequired && (this.clock()>=this.checkinCodeExpiresAt || String(code||'')!==this.checkinCode)) fail(403,'现场签到口令无效或已过期，请咨询工作人员。');
    if (!this.checkinOpen && !this.checkins.has(userId)) fail(409, '现场签到暂未开放。');
    if (!this.checkins.has(userId)) { this.checkins.set(userId, now()); this.log('checkin', { userId }); }
    return this.myState(userId);
  }
  requireCheckin(userId) { if (!this.checkins.has(userId)) fail(403, '请先完成签到。'); }
  // 仅限技术管理员在现场核对身份后解除尚未签到的学号占用；不得删除有业务记录者。
  releaseUnverifiedStudent(userId, reason='') {
    if (!this.selfRegistration) fail(409,'仅自助登记模式支持解除学号占用。');
    const person=this.roster.find(p=>p.id===userId);
    if (!person) fail(404,'登记记录不存在。');
    if(String(reason||'').trim().length<4) fail(400,'请输入至少4字的处理原因。');
    if(this.checkins.has(userId) || this.winners.some(w=>w.userId===userId)
       || [...this.votes.values()].some(v=>v.userId===userId)
       || [...this.answers.values()].some(a=>a.userId===userId)
       || this.messages.some(m=>m.userId===userId))
      fail(409,'该学生已经产生签到或活动记录，不能直接删除；请核对后通过资格管理处理。');
    this.roster=this.roster.filter(p=>p.id!==userId);
    for(const [token,entry] of this.tokens) if(entry.userId===userId)this.tokens.delete(token);
    this.log('participant:released',{studentNo:maskNumber(person.studentNo),reason:String(reason).trim().slice(0,100)});
    return {studentNo:person.studentNo};
  }
  setDrawEligibility(userId, eligible, reason = '') {
    if (!this.roster.some(p => p.id === userId)) fail(404, '参与者不存在。');
    if (typeof eligible !== 'boolean') fail(400, '抽奖资格状态不合法。');
    if (!eligible && String(reason || '').trim().length < 4) fail(400, '取消抽奖资格必须填写至少 4 个字的原因。');
    if (eligible) this.excludedParticipants.delete(userId);
    else this.excludedParticipants.set(userId, { reason: String(reason).trim().slice(0,200), at:now() });
    this.log('draw:eligibility', { userId, eligible, reason: eligible ? '' : String(reason).trim().slice(0,200) });
    return { userId, eligible };
  }
  drawPool() {
    const previous = new Set(this.winners.map(w => w.userId)); // 作废后也永久禁止再次中奖
    return this.roster.filter(p => this.checkins.has(p.id) && !previous.has(p.id) && !this.excludedParticipants.has(p.id)).map(p => p.id);
  }
  activeAwards(prizeId) { return this.winners.filter(w => w.prizeId === prizeId && w.status !== 'voided').length; }
  requireDrawIdle() {
    this.requireInteractionActive();
    if (this.lotteryPresentation && this.clock() < this.lotteryPresentation.revealAt) fail(409, '上一轮抽奖动画尚未结束。');
  }

  requireInteractionActive() {
    if(this.emergency.active) fail(423, '活动互动已被现场管理员紧急暂停，请稍候。');
  }
  directorSummary(full=false) {
    const index=this.cues.findIndex(s=>s.id===this.director.currentCueId);
    return {
      status:this.director.status,
      revision:this.director.revision,
      currentCue: index<0?null:{id:this.cues[index].id,title:this.cues[index].title,scene:this.cues[index].scene},
      nextCue:index+1 < this.cues.length ? {id:this.cues[index+1].id,title:this.cues[index+1].title,scene:this.cues[index+1].scene} : (index<0 && this.cues.length?{id:this.cues[0].id,title:this.cues[0].title,scene:this.cues[0].scene}:null),
      cues: full ? structuredClone(this.cues) : undefined
    };
  }
  checkCueEdit() {
    if(this.director.status==='running' || this.director.status==='paused') fail(409,'演出流程正在运行，请先结束或重置后再编辑。');
  }
  cueUpdate({id,title,scene,note=''}) {
    this.checkCueEdit();
    const label=String(title||'').trim(),desc=String(note||'').trim();
    if(label.length<2||label.length>40)fail(400,'环节名称长度为 2–40 字。');
    if(!stageScenes.includes(scene))fail(400,'未知场景。');
    if(desc.length>120)fail(400,'现场提示不能超过 120 字。');
    const cue=id?this.cues.find(c=>c.id===id):null;
    if(id&&!cue)fail(404,'流程环节不存在。');
    if(!cue&&this.cues.length>=30)fail(409,'最多可添加 30 个流程环节。');
    const result=cue||{id:uid('cue')};
    Object.assign(result,{title:label,scene,note:desc});
    if(!cue)this.cues.push(result);
    this.director.revision++;
    this.director.updatedAt=this.clock();
    this.log('director:cue-saved',{id:result.id,title:label,scene});
    return result;
  }
  cueDelete(id) {
    this.checkCueEdit();
    const index=this.cues.findIndex(c=>c.id===id);
    if(index<0)fail(404,'流程环节不存在。');
    const [cue]=this.cues.splice(index,1);
    this.director.currentCueId=null;
    this.director.status='ready';this.director.revision++;this.director.updatedAt=this.clock();
    this.log('director:cue-deleted',{id,title:cue.title});return cue;
  }
  cueMove(id,direction) {
    this.checkCueEdit();
    if(!['up','down'].includes(direction))fail(400,'排序方向无效。');
    const i=this.cues.findIndex(c=>c.id===id);
    if(i<0)fail(404,'流程环节不存在。');
    const target=i+(direction==='up'?-1:1);
    if(target<0||target>=this.cues.length)fail(409,'已经到达流程边界。');
    [this.cues[i],this.cues[target]]=[this.cues[target],this.cues[i]];
    this.director.revision++;this.director.updatedAt=this.clock();
    this.log('director:cue-moved',{id,direction});return this.directorSummary(true);
  }
  directorSelect(id) {
    this.requireInteractionActive();
    if(this.director.status==='paused')fail(409,'流程已暂停，请先恢复。');
    if(this.director.status==='finished')fail(409,'演出流程已结束，请先重置流程。');
    const cue=this.cues.find(c=>c.id===id);
    if(!cue)fail(404,'流程环节不存在。');
    if(this.lotteryPresentation && this.clock()<this.lotteryPresentation.revealAt && cue.scene!=='lottery')fail(409,'开奖动画播放期间不可自动跳离抽奖场景。');
    this.director.currentCueId=id;
    this.director.status='running';this.director.updatedAt=this.clock();this.director.revision++;
    this.screenScene=cue.scene;
    this.log('director:cue-entered',{id,title:cue.title,scene:cue.scene});
    return this.directorSummary(true);
  }
  directorNext() {
    this.requireInteractionActive();
    if(this.director.status==='paused')fail(409,'流程暂停中，请先恢复。');
    if(this.director.status==='finished')fail(409,'演出流程已结束，需要重置才能重新开始。');
    const index=this.cues.findIndex(c=>c.id===this.director.currentCueId);
    const next=this.cues[index+1];
    if(!next)fail(409,'已经到达最后一个环节，请执行结束流程。');
    return this.directorSelect(next.id);
  }
  directorHold(hold) {
    this.requireInteractionActive();
    if(hold) {
      if(this.director.status!=='running')fail(409,'只有进行中的流程可以暂停。');
      this.director.status='paused';
    } else {
      if(this.director.status!=='paused')fail(409,'当前流程不是暂停状态。');
      this.director.status='running';
    }
    this.director.revision++;this.director.updatedAt=this.clock();
    this.log(hold?'director:hold':'director:resume');return this.directorSummary(true);
  }
  directorFinish() {
    this.requireInteractionActive();
    if(!['running','paused'].includes(this.director.status))fail(409,'当前没有正在进行的流程。');
    this.director.status='finished';this.director.updatedAt=this.clock();this.director.revision++;
    this.log('director:finished');return this.directorSummary(true);
  }
  directorReset() {
    this.requireInteractionActive();
    if(this.lotteryPresentation && this.clock()<this.lotteryPresentation.revealAt)fail(409,'开奖动画尚未揭晓，不能重置流程。');
    this.director.status='ready';this.director.currentCueId=null;
    this.director.revision++;this.director.updatedAt=this.clock();
    this.screenScene='welcome';
    this.log('director:reset',{notice:'仅重置流程进度，活动业务数据不清空'});
    return this.directorSummary(true);
  }
  emergencyStop(reason) {
    if(this.emergency.active)fail(409,'紧急暂停已启用。');
    const text=String(reason||'').trim();
    if(text.length<4||text.length>200)fail(400,'紧急暂停理由需为 4–200 字。');
    this.emergency={active:true,reason:text,startedAt:this.clock(),previousStatus:this.director.status};
    if(this.director.status==='running')this.director.status='paused';
    this.director.revision++;this.director.updatedAt=this.clock();
    this.log('director:emergency-on',{reason:text});return this.directorSummary(true);
  }
  emergencyResume() {
    if(!this.emergency.active)fail(409,'系统未处于紧急暂停状态。');
    const prev=this.emergency.previousStatus;
    this.emergency={active:false,reason:'',startedAt:null,previousStatus:null};
    if(prev==='running')this.director.status='running';
    this.director.revision++;this.director.updatedAt=this.clock();
    this.log('director:emergency-off');return this.directorSummary(true);
  }

  sendMessage(userId, content) {
    this.requireInteractionActive();
    this.requireCheckin(userId);
    if (this.mutedUsers.has(userId)) fail(403, '当前账号已被禁言。');
    const str = String(content || '').trim();
    if (str.length < 1 || [...str].length > 50) fail(400, '弹幕长度须为 1–50 个字符。');
    if (/(?:诈骗|赌博|色情|辱骂词占位)/.test(str)) fail(400, '弹幕包含不适合上墙的内容。');
    const last = this.messageCooldown.get(userId) || 0;
    if (this.clock() - last < 5000) fail(429, '发送太频繁，请至少间隔 5 秒。');
    this.messageCooldown.set(userId, this.clock());
    const message = { id: uid('msg'), userId, text: str, status: this.moderationMode === 'auto' ? 'approved' : 'pending', createdAt: now() };
    this.messages.push(message);
    this.log('danmaku:submitted', { id: message.id, status: message.status });
    return { id: message.id, status: message.status };
  }
  moderateMessage(messageId, action) {
    if (!['approved', 'rejected'].includes(action)) fail(400, '审核操作不合法。');
    const msg = this.messages.find(m => m.id === messageId);
    if (!msg) fail(404, '弹幕不存在。');
    msg.status = action;
    this.log('danmaku:moderated', { id: messageId, action });
    return msg;
  }
  deleteMessage(messageId) {
    const index = this.messages.findIndex(m => m.id === messageId);
    if (index < 0) fail(404, '弹幕不存在。');
    const [msg] = this.messages.splice(index, 1);
    this.log('danmaku:deleted', { id: messageId, wasStatus: msg.status });
    return msg;
  }
  muteUser(userId, muted) {
    if (!this.roster.some(p => p.id === userId)) fail(404,'参与者不存在。');
    if (muted) this.mutedUsers.add(userId); else this.mutedUsers.delete(userId);
    this.log('danmaku:mute', { userId, muted: Boolean(muted) });
  }
  setModeration(mode) { if (!['manual', 'auto'].includes(mode)) fail(400, '审核模式错误。'); this.moderationMode = mode; this.log('danmaku:mode', { mode }); }
  vote(userId, programId) {
    this.requireInteractionActive();
    this.requireCheckin(userId);
    if (!this.voteOpen) fail(409, '投票已经结束。');
    if (!this.programs.find(x => x.id === programId && x.active !== false)) fail(404, '节目不存在或已下架。');
    const key = `${userId}:${programId}`;
    if (this.votes.has(key)) fail(409, '你已经为该节目投过票。');
    this.votes.set(key, { userId, programId, at: now() });
    this.log('vote:cast', { programId });
    return this.myState(userId);
  }
  setVoteOpen(open) { this.voteOpen = Boolean(open); this.log('vote:status', { open: this.voteOpen }); }
  startQuiz(questionId, durationSeconds = 45) {
    this.requireInteractionActive();
    if (!this.questions.find(q => q.id === questionId && q.active !== false)) fail(404, '题目不存在。');
    if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 15 || durationSeconds > 120) fail(400,'答题时长须为 15–120 秒。');
    if (this.quiz.status === 'open' && this.clock() < this.quiz.closesAt) fail(409, '已有题目正在进行，请先结束。');
    this.quiz = { sessionId:uid('quiz'), questionId, status:'open', openedAt:this.clock(), closesAt:this.clock()+durationSeconds*1000 };
    this.quizSessions.push({ ...this.quiz });
    this.log('quiz:start', { questionId, sessionId:this.quiz.sessionId, durationSeconds });
    return this.quiz;
  }
  closeQuiz() {
    this.quiz.status = 'closed';
    this.log('quiz:close', { questionId: this.quiz.questionId, sessionId:this.quiz.sessionId });
  }
  answer(userId, choice) {
    this.requireInteractionActive();
    this.requireCheckin(userId);
    const { sessionId, questionId, status, closesAt } = this.quiz;
    if (status !== 'open' || this.clock() >= closesAt) fail(409, '答题已关闭。');
    const question = this.questions.find(q => q.id === questionId);
    if (!Number.isInteger(choice) || choice < 0 || choice >= question.choices.length) fail(400, '选项无效。');
    const key = `${sessionId}:${userId}`;
    if (this.answers.has(key)) fail(409, '本轮答题只能提交一次。');
    const correct = question.answer === choice;
    this.answers.set(key, { userId, questionId, sessionId, choice, correct, score:correct?question.points:0, at:now() });
    this.log('quiz:answered', { userId, sessionId });
    return { correct, score: correct ? question.points : 0 };
  }
  upsertProgram({ id, name, type, team }) {
    const value = String(name || '').trim();
    if (!value || value.length > 70) fail(400,'节目名称需为 1–70 字。');
    const item = id ? this.programs.find(p => p.id === id) : null;
    if (id && !item) fail(404,'节目不存在。');
    if (item) Object.assign(item, {name:value, type:String(type||'节目').slice(0,50), team:String(team||'').slice(0,70)});
    else this.programs.push({id:uid('show'), name:value,type:String(type||'节目').slice(0,50),team:String(team||'').slice(0,70),active:true});
    this.log('program:upsert',{id:item?.id||this.programs.at(-1).id});
    return item || this.programs.at(-1);
  }
  setProgramActive(id, active) {
    const item = this.programs.find(p=>p.id===id);
    if (!item) fail(404,'节目不存在。');
    item.active = Boolean(active); this.log('program:status',{id,active:item.active});
    return item;
  }
  upsertPrize({ id, name, gift, quantity }) {
    const value=String(name||'').trim(), count=Number(quantity);
    if (!value || value.length>70 || !Number.isSafeInteger(count) || count<0 || count>500) fail(400,'奖项名称或库存不合法。');
    const item=id?this.prizes.find(p=>p.id===id):null;
    if (id&&!item) fail(404,'奖项不存在。');
    const awarded=item?this.activeAwards(id):0;
    if (count<this.activeAwards(id)) fail(409,`库存不得小于有效获奖数量 ${this.activeAwards(id)}。`);
    if (item) Object.assign(item,{name:value,gift:String(gift||'').slice(0,100),quantity:count});
    else this.prizes.push({id:uid('prize'),name:value,gift:String(gift||'').slice(0,100),quantity:count,active:true});
    this.log('prize:upsert',{id:item?.id||this.prizes.at(-1).id});
    return item||this.prizes.at(-1);
  }
  setPrizeActive(id, active) {
    const item=this.prizes.find(p=>p.id===id);
    if (!item) fail(404,'奖项不存在。');
    item.active=Boolean(active);this.log('prize:status',{id,active:item.active});return item;
  }
  upsertQuestion({id,title,choices,answer,points}) {
    const val=String(title||'').trim(), c=choices?.map(x=>String(x||'').trim()), a=Number(answer), score=Number(points);
    if (!val||val.length>200||!Array.isArray(c)||c.length!==4||c.some(x=>!x||x.length>100)||!Number.isSafeInteger(a)||a<0||a>=4||!Number.isSafeInteger(score)||score<1||score>100) fail(400,'题目、选项、正确答案或分数不合法。');
    const item=id?this.questions.find(q=>q.id===id):null;
    if(id&&!item)fail(404,'题目不存在。');
    if(item && this.quiz.status==='open' && this.quiz.questionId===id && this.clock()<this.quiz.closesAt)fail(409,'进行中的题目不能修改。');
    if(item)Object.assign(item,{title:val,choices:c,answer:a,points:score});
    else this.questions.push({id:uid('q'),title:val,choices:c,answer:a,points:score,active:true});
    this.log('quiz:question-upsert',{id:item?.id||this.questions.at(-1).id});
    return item||this.questions.at(-1);
  }
  setQuestionActive(id,active){const q=this.questions.find(x=>x.id===id);if(!q)fail(404,'题目不存在。');q.active=Boolean(active);this.log('quiz:question-status',{id,active:q.active});return q;}
  claimWinner(winnerId, action, note='') {
    if(!['claimed','voided'].includes(action))fail(400,'核销状态不合法。');
    const w=this.winners.find(x=>x.id===winnerId);
    if(!w)fail(404,'中奖记录不存在。');
    if(w.status!=='unclaimed')fail(409,'该中奖记录已经处理，请勿重复操作。');
    if(!this.isWinnerRevealed(w))fail(409,'尚未揭晓中奖结果，不能提前处理领奖记录。');
    if(action==='voided' && String(note||'').trim().length<4)fail(400,'作废需填写至少 4 个字的理由。');
    w.status=action;w.claimedAt=now();w.note=String(note||'').slice(0,200);
    w.verifiedByCode = false;
    this.log('winner:'+action,{id:w.id,reason:w.note});
    return this.publicWinner(w);
  }
  redeemByCode(code) {
    const normalized = String(code || '').replace(/[\s-]/g, '').toUpperCase();
    if (!/^[A-F0-9]{16}$/.test(normalized)) fail(400, '领奖码格式错误，请检查学生端显示的号码。');
    const target = this.winners.find(w => w.redemptionCode === normalized);
    if (!target) fail(404, '未找到此领奖凭证，请核对。');
    // 动画揭晓前不允许提前发奖
    if (!this.isWinnerRevealed(target)) fail(409, '尚未正式揭晓本轮中奖结果。');
    if (target.status !== 'unclaimed') fail(409, '领奖凭证已经使用或已作废。');
    target.status = 'claimed';target.claimedAt=now();target.verifiedByCode=true;
    this.log('winner:redeemed-by-code', { id:target.id, userId:target.userId });
    return this.fullWinner(target);
  }
  replaceVoidedWinner({ winnerId, requestId, reason, animate=true }) {
    if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 128) fail(400, '补抽请求号不合法。');
    const cached = this.drawRequests.get(requestId);
    if (cached) {
      if (cached.action !== 'replacement' || cached.originalWinnerId !== winnerId) fail(409,'请求号已经用于其他操作。');
      return cached.result;
    }
    this.requireDrawIdle();
    const original=this.winners.find(w=>w.id===winnerId);
    if (!original) fail(404,'原中奖记录不存在。');
    if (original.status!=='voided') fail(409,'仅允许对已作废的中奖记录执行补抽。');
    if (this.replacementLinks.has(winnerId)) fail(409,'这条中奖记录已进行过补抽，不得重复补抽。');
    if (String(reason||'').trim().length<4) fail(400,'补抽理由至少 4 个字。');
    const prize=this.prizes.find(p=>p.id===original.prizeId);
    if (!prize || prize.active===false) fail(409,'原奖项已停用，无法补抽。');
    if (this.activeAwards(prize.id)>=prize.quantity) fail(409,'有效获奖数量已经达到奖项库存上限。');
    const pool=this.drawPool();
    if(!pool.length) fail(409,'当前没有符合条件的补抽人选。');
    const selected=pool[this.randInt(pool.length)];
    const round={id:uid('round'),prizeId:prize.id,prizeName:prize.name,count:1,createdAt:now(),requestId,candidateCount:pool.length,candidates:[...pool],replacementFor:winnerId,reason:String(reason).trim().slice(0,200)};
    const winner={id:uid('win'),roundId:round.id,userId:selected,prizeId:prize.id,prizeName:prize.name,createdAt:now(),status:'unclaimed',replacementFor:winnerId,redemptionCode:randomBytes(8).toString('hex').toUpperCase()};
    this.rounds.push(round);this.winners.push(winner);this.replacementLinks.set(winnerId,winner.id);
    if(animate)this.lotteryPresentation={roundId:round.id,prizeId:prize.id,prizeName:prize.name,count:1,startedAt:this.clock(),countdownMs:5000,rollingMs:6500,revealAt:this.clock()+11500,winnerIds:[winner.id]};
    const result={round,winners:[this.publicWinner(winner)]};
    this.drawRequests.set(requestId,{action:'replacement',originalWinnerId:winnerId,result});
    this.screenScene='lottery';this.log('draw:replacement',{winnerId,newWinnerId:winner.id,roundId:round.id,reason:String(reason).trim().slice(0,200)});
    return result;
  }
  setScreen(scene) {
    this.requireInteractionActive();
    if (!stageScenes.includes(scene)) fail(400, '未知大屏场景。');
    this.screenScene = scene;
    this.log('screen:switch', { scene });
  }
  draw({ prizeId, count = 1, requestId, animate = false }) {
    if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 128) fail(400, '请提供有效的唯一开奖请求号。');
    const cached = this.drawRequests.get(requestId);
    if (cached) {
      if(cached.action!=='draw' || cached.prizeId!==prizeId || cached.count!==count) fail(409, '开奖请求号已被其他奖项或人数使用。');
      return cached.result;
    }
    this.requireDrawIdle();
    const prize = this.prizes.find(p => p.id === prizeId);
    if (!prize || prize.active === false) fail(404, '奖项不存在或已停用。');
    if (!Number.isSafeInteger(count) || count < 1 || count > 30) fail(400, '本轮抽取数量必须为 1–30。');
    const awardedForPrize = this.activeAwards(prizeId);
    if (count > prize.quantity - awardedForPrize) fail(409, '该奖项剩余数量不足。');
    const pool = this.drawPool();
    const originalPool = [...pool];
    if (pool.length < count) fail(409, `可参与抽奖人数不足，目前只有 ${pool.length} 人。`);
    const selected = [];
    for (let i = 0; i < count; i++) selected.push(pool.splice(this.randInt(pool.length), 1)[0]);
    const round = { id: uid('round'), prizeId, prizeName: prize.name, count, createdAt: now(), requestId, candidateCount: originalPool.length, candidates: originalPool };
    this.rounds.push(round);
    const created = selected.map(id => ({ id: uid('win'), roundId: round.id, userId: id, prizeId, prizeName: prize.name, createdAt: now(), status: 'unclaimed', redemptionCode:randomBytes(8).toString('hex').toUpperCase() }));
    this.winners.push(...created);
    if (animate) this.lotteryPresentation = {
      roundId: round.id, prizeId, prizeName: prize.name, count,
      startedAt: this.clock(), countdownMs: 5000, rollingMs: 6500,
      revealAt: this.clock() + 11500, winnerIds: created.map(w => w.id)
    };
    const result = { round, winners: created.map(w => this.publicWinner(w)) };
    this.drawRequests.set(requestId, { action:'draw', prizeId, count, result });
    this.screenScene = 'lottery';
    this.log('draw:finished', { roundId: round.id, prizeId, count, candidateCount: round.candidateCount });
    return result;
  }
  // 大屏展示端单独授权；学生公共接口不能返回完整学号、姓名。
  loginScreen(code, expectedCode) {
    const a = scryptSync(String(code || ''), 'screen-v4-key', 32);
    const b = scryptSync(String(expectedCode || ''), 'screen-v4-key', 32);
    if (!code || !expectedCode || !timingSafeEqual(a, b)) fail(401, '大屏访问口令错误。');
    const token = randomBytes(32).toString('hex');
    this.screenTokens.set(token, this.clock() + 12 * 3600000);
    return { token };
  }
  requireScreen(token) {
    const expires = this.screenTokens.get(token);
    if (!expires || expires <= this.clock()) fail(401, '大屏授权已失效，请重新验证。');
  }
  isWinnerRevealed(w) {
    return !(this.lotteryPresentation?.roundId === w.roundId && this.clock() < this.lotteryPresentation.revealAt);
  }
  fullWinner(w) {
    const p = this.roster.find(person => person.id === w.userId);
    return { id:w.id, name:p?.name || '', number:p?.studentNo || '', prizeName:w.prizeName, roundId:w.roundId, status:w.status };
  }
  presentationState(full = false) {
    if (!this.lotteryPresentation) return null;
    const p = this.lotteryPresentation;
    const result = {
      roundId:p.roundId, prizeName:p.prizeName, count:p.count,
      startedAt:p.startedAt, countdownMs:p.countdownMs, rollingMs:p.rollingMs,
      revealAt:p.revealAt
    };
    if (full) result.revealWinners = this.clock() >= p.revealAt
      ? this.winners.filter(w => p.winnerIds.includes(w.id)).map(w => this.fullWinner(w)) : [];
    return result;
  }
  screenState() {
    return {
      ...this.publicState(),
      winners: this.winners.filter(w => this.isWinnerRevealed(w)).slice(-30).map(w=>this.fullWinner(w)),
      lotteryPresentation: this.presentationState(true)
    };
  }
  publicWinner(w) {
    const p = this.roster.find(p => p.id === w.userId);
    return { id: w.id, prizeName: w.prizeName, name: maskName(p?.name), number: maskNumber(p?.studentNo), roundId: w.roundId, status: w.status };
  }
  myState(userId) {
    const p = this.roster.find(p => p.id === userId);
    if (!p) fail(404, '参与者不存在。');
    const winner = this.winners.find(w => w.userId === userId && this.isWinnerRevealed(w));
    return { id: p.id, displayName: p.name, demoNumber: p.studentNo, checkedIn: this.checkins.has(userId), checkedAt: this.checkins.get(userId) || null,
      votes: [...this.votes.values()].filter(v => v.userId === userId).map(v => v.programId),
      answered: [...this.answers.values()].filter(a => a.userId === userId).map(a => ({ questionId: a.questionId, sessionId:a.sessionId, score: a.score, correct: a.correct })),
      score: [...this.answers.values()].filter(a => a.userId === userId).reduce((a, b) => a + b.score, 0),
      drawEligible: !this.excludedParticipants.has(userId),
      winner: winner ? { ...this.publicWinner(winner), prizeName: winner.prizeName, redemptionCode: winner.status === 'unclaimed' ? (winner.redemptionCode || null) : null } : null };
  }
  leaderboard() {
    const scores = new Map();
    for (const a of this.answers.values()) scores.set(a.userId, (scores.get(a.userId) || 0) + a.score);
    return [...scores.entries()].map(([id, score]) => ({ name: maskName(this.roster.find(p => p.id === id)?.name), score })).sort((a, b) => b.score - a.score).slice(0, 12);
  }
  publicState() {
    const votes = [...this.votes.values()];
    const q = this.questions.find(q => q.id === this.quiz.questionId);
    return {
      event: this.event,
      loginEntryCodeRequired: this.requireEntryCode,
      selfRegistrationEnabled: this.selfRegistration,
      counts: { registered: this.roster.length, checkedIn: this.checkins.size, messages: this.messages.filter(m => m.status === 'approved').length, votes: votes.length, winners: this.winners.filter(w => this.isWinnerRevealed(w)).length },
      scene: this.screenScene,
      director: this.directorSummary(false),
      emergencyPaused: this.emergency.active,
      voteOpen: this.voteOpen, checkinOpen:this.checkinOpen,checkinCodeRequired:this.checkinCodeRequired,
      programs: this.programs.filter(p=>p.active!==false).map(p => ({ ...p, voteCount: votes.filter(v => v.programId === p.id).length })),
      prizes: this.prizes.filter(p=>p.active!==false).map(p => ({ ...p, awarded: this.activeAwards(p.id) })),
      messages: this.messages.filter(m => m.status === 'approved').slice(-30).map(m => ({ id: m.id, text: m.text, at: m.createdAt, sender: maskName(this.roster.find(p => p.id === m.userId)?.name) })),
      winners: this.winners.filter(w => this.isWinnerRevealed(w)).slice(-30).map(w => this.publicWinner(w)),
      lotteryPresentation: this.presentationState(),
      rounds: this.rounds.slice(-10).map(r=>({id:r.id,prizeId:r.prizeId,prizeName:r.prizeName,count:r.count,createdAt:r.createdAt,candidateCount:r.candidateCount})), leaderboard: this.leaderboard(),
      quiz: q ? { id: q.id, sessionId:this.quiz.sessionId, title: q.title, choices: q.choices, points: q.points, status: (this.quiz.status === 'open' && this.clock() >= this.quiz.closesAt) ? 'closed' : this.quiz.status, closesAt: this.quiz.closesAt } : { id: null, status: 'idle' }
    };
  }
  adminState() {
    return { ...this.publicState(), winners:this.winners.filter(w=>this.isWinnerRevealed(w)).slice(-30).map(w=>this.fullWinner(w)), moderationMode: this.moderationMode,
      pending: this.messages.filter(m => m.status === 'pending').map(m => ({ ...m, displayName: this.roster.find(p => p.id === m.userId)?.name, muted:this.mutedUsers.has(m.userId) })),
      approvedMessages: this.messages.filter(m => m.status === 'approved').slice(-80).reverse().map(m => ({ id:m.id, text:m.text, createdAt:m.createdAt, displayName: this.roster.find(p => p.id === m.userId)?.name, muted:this.mutedUsers.has(m.userId) })),
      checkedInList: this.roster.filter(p => this.checkins.has(p.id)).map(p => ({ id: p.id, displayName: p.name, demoNumber: p.studentNo, muted:this.mutedUsers.has(p.id), drawEligible:!this.excludedParticipants.has(p.id), exclusionReason:this.excludedParticipants.get(p.id)?.reason||'' })),
      selfRegistrationEnabled: this.selfRegistration,
      registeredList: this.selfRegistration ? this.roster.map(p=>({id:p.id,studentNo:p.studentNo,name:p.name,checkedIn:this.checkins.has(p.id)})) : [],
      allPrograms: this.programs.map(p=>({...p,voteCount:[...this.votes.values()].filter(v=>v.programId===p.id).length})),
      allPrizes: this.prizes.map(p=>({...p,awarded:this.activeAwards(p.id),voided:this.winners.filter(w=>w.prizeId===p.id&&w.status==='voided').length})),
      claims: this.winners.map(w=>({...this.fullWinner(w),userId:w.userId,displayName:this.roster.find(p=>p.id===w.userId)?.name, replacementFor:w.replacementFor||null, replacementWinnerId:this.replacementLinks.get(w.id)||null, note:w.note||''})),
      adminUsers: this.adminUsers.map(a=>({username:a.username,role:a.role,enabled:a.enabled})),
      checkinCode:this.checkinCode,checkinCodeExpiresAt:this.checkinCodeExpiresAt,
      questions: this.questions.map(q => ({ id: q.id, title: q.title, choices: q.choices, answer:q.answer, points:q.points, active:q.active!==false })),
      director: this.directorSummary(true),
      emergency: { ...this.emergency },
      audit: this.audit.slice(0, 30) };
  }
  // V9 · 新一场活动前清理业务记录。保留授权名单与管理员账号，绝不等同于删除备份。
  resetActivity({mode='records', nextEvent=null, actor='owner'}={}) {
    if (!['records','factory'].includes(mode)) fail(400, '未知数据重置模式。');
    if (this.checkinOpen || this.voteOpen || !['ready','finished'].includes(this.director.status)
        || this.emergency.active || (this.quiz.status==='open' && this.clock()<this.quiz.closesAt)
        || (this.lotteryPresentation && this.clock()<this.lotteryPresentation.revealAt))
      fail(409, '活动仍处于进行或开放状态。请先关闭签到、投票和答题，结束导演流程并等待开奖动画结束。');
    let newEvent=null;
    if (mode==='factory') {
      const title=String(nextEvent?.title||'').trim();
      const date=String(nextEvent?.date||'').trim();
      const subtitle=String(nextEvent?.subtitle||'').trim();
      if (title.length<4 || title.length>80 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          Number.isNaN(Date.parse(date+'T00:00:00Z')) || new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date || subtitle.length>60)
        fail(400, '新活动名称应为 4–80 字，日期须为 YYYY-MM-DD。');
      newEvent={id:uid('event'),title,date,subtitle};
    }
    const removed={
      checkins:this.checkins.size, messages:this.messages.length, votes:this.votes.size,
      winners:this.winners.length, rounds:this.rounds.length, answers:this.answers.size,
      quizSessions:this.quizSessions.length, audit:this.audit.length,
      participants: mode==='factory' && this.selfRegistration ? this.roster.length : 0
    };
    this.checkins.clear();this.excludedParticipants.clear();this.replacementLinks.clear();
    this.messages=[];this.messageCooldown.clear();this.mutedUsers.clear();this.votes.clear();
    this.winners=[];this.rounds=[];this.drawRequests.clear();this.answers.clear();
    this.quiz={sessionId:null,questionId:null,status:'idle',openedAt:null,closesAt:null};
    this.quizSessions=[];this.lotteryPresentation=null;
    this.checkinOpen=false;this.voteOpen=false;this.checkinCode=null;
    this.checkinCodeRequired=this.selfRegistration;this.checkinCodeExpiresAt=0;
    this.moderationMode='manual';this.screenScene='welcome';
    this.director={status:'ready',currentCueId:null,updatedAt:this.clock(),revision:0};
    this.emergency={active:false,reason:'',startedAt:null,previousStatus:null};
    if (mode==='factory') {
      // 自助登记只属于本场活动：新活动清除旧报名者，保留技术管理员账号和配置。
      if (this.selfRegistration) this.roster=[];
      // 新一届晚会不应继承上届节目、奖品和固定日期题目。
      this.programs=[];
      this.prizes=[];
      this.questions=[];
      this.cues=structuredClone(initialCues);
      this.event=newEvent;
    }
    this.audit=[];
    this.log('activity:reset',{actor,mode,removed});
    return {mode,removed,event:this.event,participantsRemaining:this.roster.length};
  }
  // 存储成功后再清除旧会话，执行清理的管理员会话予以保留。
  invalidateSessionsAfterReset(keepAdminToken) {
    this.tokens.clear();this.screenTokens.clear();
    const current=this.adminTokens.get(keepAdminToken);
    this.adminTokens.clear();
    if(current)this.adminTokens.set(keepAdminToken,current);
  }
  verifyResetPassword(session,password,ownerPassword) {
    if(typeof password!=='string'||!password)fail(403,'请重新输入当前管理员密码。');
    let actual,expected;
    if(session.username==='owner') {
      actual=scryptSync(password,'party-owner-reset-v9',32);
      expected=scryptSync(String(ownerPassword||''),'party-owner-reset-v9',32);
    } else {
      const account=this.adminUsers.find(a=>a.username===session.username && a.enabled && a.role==='technician');
      if(!account)fail(403,'管理员账号已失效，禁止清空。');
      actual=scryptSync(password,Buffer.from(account.salt,'hex'),64);
      expected=Buffer.from(account.hash,'hex');
    }
    if(actual.length!==expected.length || !timingSafeEqual(actual,expected))fail(403,'管理员密码验证失败，清空已取消。');
  }
  // 本地开发状态快照：无需收集真实身份信息。会话令牌有意不落盘。
  snapshot() {
    const pairs = m => [...m.entries()];
    return { version:6,selfRegistration:this.selfRegistration,cues:this.cues,director:this.director,emergency:this.emergency,excludedParticipants:pairs(this.excludedParticipants),replacementLinks:pairs(this.replacementLinks), roster:this.roster,checkins:pairs(this.checkins),messages:this.messages,messageCooldown:pairs(this.messageCooldown),
      votes:pairs(this.votes),winners:this.winners,rounds:this.rounds,drawRequests:pairs(this.drawRequests),answers:pairs(this.answers),
      programs:this.programs,prizes:this.prizes,questions:this.questions,voteOpen:this.voteOpen,checkinOpen:this.checkinOpen,
      quiz:this.quiz,quizSessions:this.quizSessions,screenScene:this.screenScene,moderationMode:this.moderationMode,
      checkinCode:this.checkinCode,checkinCodeRequired:this.checkinCodeRequired,checkinCodeExpiresAt:this.checkinCodeExpiresAt,
      audit:this.audit,event:this.event,mutedUsers:[...this.mutedUsers],adminUsers:this.adminUsers,lotteryPresentation:this.lotteryPresentation };
  }
  restore(data) {
    if (!data || ![3,4,5,6].includes(data.version)) fail(400,'不受支持的状态快照版本。');
    const copy=structuredClone(data);
    if (this.selfRegistration !== Boolean(copy.selfRegistration))
      fail(409, '数据库登记模式与当前配置不一致：请先备份旧数据库并创建独立的新活动数据库，禁止直接覆盖。');
    for(const key of ['roster','messages','winners','rounds','programs','prizes','questions','quiz','quizSessions','screenScene','moderationMode','audit','event','adminUsers','voteOpen','checkinOpen','checkinCode','checkinCodeRequired','checkinCodeExpiresAt'])this[key]=copy[key];
    this.lotteryPresentation=copy.lotteryPresentation || null;
    this.cues=Array.isArray(copy.cues)?copy.cues:structuredClone(initialCues);
    this.director=copy.director || {status:'ready',currentCueId:null,updatedAt:this.clock(),revision:0};
    this.emergency=copy.emergency || {active:false,reason:'',startedAt:null,previousStatus:null};
    if(!this.cues.some(c=>c.id===this.director.currentCueId))this.director.currentCueId=null;
    this.excludedParticipants=new Map(copy.excludedParticipants||[]);
    this.replacementLinks=new Map(copy.replacementLinks||[]);
    for(const key of ['checkins','messageCooldown','votes','answers'])this[key]=new Map(copy[key]);
    // 向后兼容 V5 快照中的开奖幂等记录（只有 result，没有参数签名）
    this.drawRequests=new Map((copy.drawRequests||[]).map(([id,entry])=>{
      if(entry?.action)return[id,entry];
      return[id,{action:'draw',prizeId:entry.round.prizeId,count:entry.round.count,result:entry}];
    }));
    this.mutedUsers=new Set(copy.mutedUsers);
    // V5 历史未核销中奖单自动补建一次性领奖码，不修改既有开奖/领奖结论。
    const used=new Set(this.winners.map(w=>w.redemptionCode).filter(Boolean));
    for(const w of this.winners) if(w.status==='unclaimed' && !w.redemptionCode) {
      let v;do {v=randomBytes(8).toString('hex').toUpperCase();}while(used.has(v));
      w.redemptionCode=v;used.add(v);
    }
  }

}
