<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { io } from 'socket.io-client';

const password = ref('');
const username = ref('owner');
const token = ref(sessionStorage.getItem('party-demo-admin-token') || '');
const isProduction=import.meta.env.PROD;
const state = ref(null);
const page = ref('dashboard');
const notice = ref('');
const busy = ref(false);
const drawPrize = ref('third');
const drawCount = ref(1);
const programForm = ref({id:'',name:'',type:'',team:''});
const prizeForm = ref({id:'',name:'',gift:'',quantity:1});
const questionForm = ref({id:'',title:'',choices:['','','',''],answer:0,points:10});
const accountForm = ref({username:'',password:'',role:'moderator'});
const voidReason = ref('');
const eligibilityReason = ref('');
const studentSearch = ref('');
const replacementReason = ref('');
const redeemCode = ref('');
const quizDuration = ref(45);
const cueForm=ref({id:'',title:'',scene:'welcome',note:''});
const emergencyReason=ref('');
const liveConnection=ref('连接中');
const resetInfo=ref(null);
const resetMode=ref('records');
const resetConfirmation=ref('');
const resetPassword=ref('');
const nextEvent=ref({title:'',date:'',subtitle:''});
let socket, timer;
const scenes = [ ['welcome','欢迎签到'], ['danmaku','弹幕墙'], ['lottery','幸运抽奖'], ['voting','节目投票'], ['quiz','知识问答'], ['winners','中奖名单'] ];
const nav = [['dashboard','◈','系统概览'],['director','⏭','晚会导演台'],['messages','✦','弹幕审核'],['draw','♧','抽奖管理'],['vote','♡','节目投票'],['quiz','☷','互动问答'],['screen','▣','大屏控制'],['people','♙','签到与禁言'],['programs','♫','节目管理'],['prizes','🎁','奖项管理'],['questions','⊞','题库编辑'],['claims','✓','领奖核销'],['accounts','♙','管理账号'],['exports','⇩','数据导出'],['audit','≡','操作日志'],['reset','⟲','活动数据重置']];
function toast(t) { notice.value=t; setTimeout(()=>{if(notice.value===t)notice.value=''},3200); }
async function api(path, method='GET', body, withAuth=true) {
  const res = await fetch(`/api${path}`, { method, headers: { ...(body===undefined?{}:{'Content-Type':'application/json'}), ...(withAuth?{Authorization:`Bearer ${token.value}`}:{}) }, body: body===undefined?undefined:JSON.stringify(body) });
  const data = await res.json(); if(!res.ok || !data.ok) throw new Error(data.error || '操作失败'); return data;
}
async function refresh() {
  if(!token.value) return;
  try { state.value=(await api('/admin/state')).data; }
  catch(e) { if(e.message.includes('未登录')||e.message.includes('失效')) { token.value=''; sessionStorage.removeItem('party-demo-admin-token'); } else toast(e.message); }
}
async function execute(fn) { if(busy.value)return; busy.value=true; try { await fn(); await refresh(); } catch(e) { toast(e.message); } finally { busy.value=false; } }
async function login(){ await execute(async()=>{ const result = await api('/admin/login','POST',{password:password.value,username:username.value},false); token.value=result.token; sessionStorage.setItem('party-demo-admin-token',result.token); password.value=''; toast('管理员登录成功'); }); }
async function moderate(id,action){ await execute(async()=>{ await api(`/admin/messages/${id}/moderate`,'POST',{action}); toast(action==='approved'?'弹幕已经上墙':'弹幕已拒绝'); }); }
async function deleteMessage(id){
  if(!confirm('确定删除这条弹幕？大屏和列表中将立即移除，且无法恢复。'))return;
  await execute(async()=>{ await api(`/admin/messages/${id}`,'DELETE'); toast('弹幕已删除'); });
}
async function changeModeration(mode){await execute(async()=>{await api('/admin/moderation','POST',{mode});toast('审核模式已更新')})}
async function toggleVote(open){await execute(async()=>{await api('/admin/voting','POST',{open});toast(open?'投票已开启':'投票已结束')})}
async function startQuiz(id){await execute(async()=>{await api('/admin/quiz/start','POST',{questionId:id,durationSeconds:Number(quizDuration.value)});toast('本轮答题已开启')})}
async function stopQuiz(){await execute(async()=>{await api('/admin/quiz/close','POST',{});toast('答题已关闭')})}
async function changeScene(scene){await execute(async()=>{await api('/admin/screen','POST',{scene});toast('大屏场景切换完成')})}
async function draw(){
  if(!confirm('确定开始倒计时抽奖？系统将先倒计时，再播放号码滚动动画并公布中奖结果。'))return;
  await execute(async()=>{const requestId=`draw_${Date.now()}_${Math.random().toString(36).slice(2)}`;const x=await api('/admin/draws','POST',{prizeId:drawPrize.value,count:Number(drawCount.value),requestId});toast(`抽奖已启动：5 秒倒计时后滚动揭晓 ${x.data.winners.length} 位幸运同学`)})
}
async function directorAction(action,payload={},description='流程状态已更新'){
  await execute(async()=>{
    await api(`/admin/director/${action}`,'POST',payload);
    toast(description);
  });
}
async function saveCue(){
  await execute(async()=>{
    await api('/admin/director/cues','POST',cueForm.value);
    cueForm.value={id:'',title:'',scene:'welcome',note:''};toast('流程环节已保存');
  });
}
async function moveCue(id,direction){await execute(async()=>{await api(`/admin/director/cues/${id}/move`,'POST',{direction});toast('环节顺序已更新')});}
async function deleteCue(id){
  if(!confirm('确定删除这个流程环节？不会删除签到、投票或抽奖记录。'))return;
  await execute(async()=>{await api(`/admin/director/cues/${id}`,'DELETE');toast('环节已删除')});
}
async function selectCue(id){
  if(!confirm('确认切换至所选环节？只切换大屏，不会自动开奖、开题或开启投票。'))return;
  await directorAction('select',{id},'已切换舞台场景');
}
async function directorNext(){
  if(!confirm('切换下一环节？不会自动开奖、开题或者改变投票开关。'))return;
  await directorAction('next',{},'已进入下一环节');
}
async function directorFinish(){if(confirm('结束流程？此操作只结束导演流程，不删除活动业务数据。'))await directorAction('finish',{},'演出流程已结束');}
async function directorReset(){if(confirm('重置导演进度并显示欢迎大屏？签到、投票、中奖等数据不会被清空。'))await directorAction('reset',{},'导演进度已重置');}
async function emergencyOn(){
  if(emergencyReason.value.trim().length<4){toast('请填写至少4字的暂停原因');return}
  if(!confirm('确认紧急暂停？所有学生新增签到、弹幕、投票、答题及新一轮开奖将暂停。'))return;
  await directorAction('emergency',{reason:emergencyReason.value},'紧急暂停已生效');emergencyReason.value='';
}
async function emergencyOff(){if(confirm('已确认故障消除并准备恢复学生互动？'))await directorAction('recover',{},'现场互动已恢复');}
async function releaseRegistration(student){
  const reason=prompt(`请先现场核对学号 ${student.studentNo} 的实际持有人身份，再填写解除占用原因（至少4字）。`);
  if(reason===null)return;
  if(reason.trim().length<4){toast('原因至少4字');return;}
  if(!confirm(`确认解除 ${student.studentNo} / ${student.name} 的未签到登记？已有记录的学生不会允许解除。`))return;
  await execute(async()=>{
    await api(`/admin/participants/${encodeURIComponent(student.id)}/release`,'POST',{reason});
    toast('占用记录已解除，学生可重新登记');
  });
}
async function rotateCheckin(){await execute(async()=>{await api('/admin/checkins/rotate','POST',{});toast('已生成 3 分钟有效签到口令')})}
async function requireCode(enabled){await execute(async()=>{await api('/admin/checkins/require-code','POST',{enabled});toast(enabled?'已启用现场口令验证':'已关闭现场口令验证')})}
async function setCheckin(open){await execute(async()=>{await api('/admin/checkins/status','POST',{open});toast(open?'签到已开启':'签到已关闭')})}
async function mute(userId,muted){await execute(async()=>{await api(`/admin/users/${userId}/mute`,'POST',{muted});toast(muted?'已禁言':'已解除禁言')})}
async function saveProgram(){await execute(async()=>{await api('/admin/programs','POST',programForm.value);programForm.value={id:'',name:'',type:'',team:''};toast('节目资料已保存')})}
async function setProgram(id,active){await execute(async()=>{await api(`/admin/programs/${id}/status`,'POST',{active})})}
async function savePrize(){await execute(async()=>{await api('/admin/prizes','POST',{...prizeForm.value,quantity:Number(prizeForm.value.quantity)});prizeForm.value={id:'',name:'',gift:'',quantity:1};toast('奖项资料已保存')})}
async function setPrize(id,active){await execute(async()=>{await api(`/admin/prizes/${id}/status`,'POST',{active})})}
async function saveQuestion(){await execute(async()=>{await api('/admin/questions','POST',{...questionForm.value,answer:Number(questionForm.value.answer),points:Number(questionForm.value.points)});questionForm.value={id:'',title:'',choices:['','','',''],answer:0,points:10};toast('题目已保存')})}
async function setQuestion(id,active){await execute(async()=>{await api(`/admin/questions/${id}/status`,'POST',{active})})}
async function redeem(id,action){if(!confirm(action==='claimed'?'确认已经向本人发放奖品？':'确认作废这条中奖资格？此操作不可撤销。'))return;await execute(async()=>{await api(`/admin/winners/${id}/redeem`,'POST',{action,note:voidReason.value});voidReason.value='';toast('领奖记录已更新')})}
async function redeemWithCode(){
  if(!redeemCode.value.trim())return;
  if(!confirm('已核对学生本人身份及领奖码，确认发放奖品？'))return;
  await execute(async()=>{
    const x=await api('/admin/winners/redeem-code','POST',{code:redeemCode.value});
    toast(`核销成功：${x.data.name} · ${x.data.prizeName}`);redeemCode.value='';
  });
}
async function toggleDrawEligibility(user){
  const eligible = !user.drawEligible;
  if(!eligible && eligibilityReason.value.trim().length<4){toast('取消抽奖资格需填写不少于4字的理由');return}
  if(!confirm(eligible?`确认恢复 ${user.displayName} 的后续抽奖资格？`:`确认排除 ${user.displayName} 的后续抽奖资格？`))return;
  await execute(async()=>{
    await api(`/admin/users/${user.id}/draw-eligibility`,'POST',{eligible,reason:eligibilityReason.value});
    eligibilityReason.value='';toast(eligible?'已恢复抽奖资格':'已排除后续抽奖资格');
  });
}
async function replaceWinner(w){
  if(replacementReason.value.trim().length<4){toast('补抽理由至少4个字');return}
  if(!confirm(`将对 ${w.displayName} 的已作废 ${w.prizeName} 资格补抽一名学生，确定继续？`))return;
  await execute(async()=>{
    const requestId=`replace_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    await api(`/admin/winners/${w.id}/replacement`,'POST',{requestId,reason:replacementReason.value});
    replacementReason.value='';toast('补抽已开始，等待大屏倒计时揭晓');
  });
}
async function createAccount(){await execute(async()=>{await api('/admin/accounts','POST',accountForm.value);accountForm.value={username:'',password:'',role:'moderator'};toast('管理账号创建成功')})}
async function setAccount(username,enabled){await execute(async()=>{await api(`/admin/accounts/${encodeURIComponent(username)}/status`,'POST',{enabled});toast('账号状态已更新')})}
async function downloadCSV(kind){try{const response=await fetch(`/api/admin/export/${kind}`,{headers:{Authorization:`Bearer ${token.value}`}});if(!response.ok){const j=await response.json();throw Error(j.error||'导出失败')}const url=URL.createObjectURL(await response.blob());const a=document.createElement('a');a.href=url;a.download=`${kind}.csv`;a.click();URL.revokeObjectURL(url)}catch(e){toast(e.message)}}
async function loadResetInfo(){
  if(!token.value||!isTech.value) return;
  try {
    resetInfo.value=(await api('/admin/event/reset-info')).data;
    if(!nextEvent.value.title){nextEvent.value={
      title:resetInfo.value.event?.title||'校园晚会',
      date:resetInfo.value.event?.date||'',
      subtitle:resetInfo.value.event?.subtitle||''
    };}
  }catch(e){toast(e.message)}
}
async function clearActivity(){
  if(!isTech.value||busy.value)return;
  if(resetConfirmation.value!=='确认清空活动数据'||!resetPassword.value){toast('请填写确认文字并输入当前管理员密码');return;}
  const desc=resetMode.value==='factory'?'将清空节目、奖项、题库及本场学生自助登记信息，导演流程恢复通用模板':'将保留节目、奖项、题库、导演流程与管理员账号';
  if(!confirm(`此操作无法通过“撤销”恢复！服务器将先生成备份，再清空签到、弹幕、投票、答题、抽奖、领奖记录。${desc}。你确定继续吗？`))return;
  busy.value=true;
  try {
    const payload={mode:resetMode.value,confirmation:resetConfirmation.value,password:resetPassword.value};
    if(resetMode.value==='factory')payload.nextEvent=nextEvent.value;
    const result=await api('/admin/event/reset','POST',payload);
    resetPassword.value='';resetConfirmation.value='';
    await refresh();await loadResetInfo();
    toast(`重置成功；备份文件：${result.data.backupFile}`);
  }catch(e){toast(e.message)}finally{busy.value=false;resetPassword.value=''}
}
function logout(){if(token.value)api('/admin/logout','POST',{}).catch(()=>{});token.value='';state.value=null;sessionStorage.removeItem('party-demo-admin-token');}
const canOperate = computed(()=>['controller','technician'].includes(state.value?.myAdmin?.role));
const canModerate = computed(()=>['moderator','technician'].includes(state.value?.myAdmin?.role));
const isTech = computed(()=>state.value?.myAdmin?.role==='technician');
const selectedPrize = computed(()=>state.value?.prizes?.find(p=>p.id===drawPrize.value));
const maxDraw = computed(()=>selectedPrize.value ? selectedPrize.value.quantity-selectedPrize.value.awarded : 0);
let fallback;
onMounted(()=>{
  refresh();socket=io({transports:['websocket','polling']});
  socket.on('connect',()=>{liveConnection.value='实时连接';refresh()});
  socket.on('disconnect',()=>liveConnection.value='已断开 · 正在重连');
  socket.on('state:changed',()=>{clearTimeout(timer);timer=setTimeout(refresh,180)});
  fallback=setInterval(refresh,7000);
});
onUnmounted(()=>{socket?.disconnect();clearTimeout(timer);clearInterval(fallback)});
</script>

<template>
  <div class="admin-app">
    <template v-if="!token">
      <main class="login-layout"><div class="login-spark">✦</div><div class="login-panel"><img class="admin-login-emblem" src="/event-logo.png" alt="校园晚会通用徽标" /><div class="eyebrow">CAMPUS GALA</div><h1>现场控制台</h1><p>校园晚会互动系统 · 管理后台</p><form @submit.prevent="login"><label>管理员账号</label><input v-model="username" placeholder="owner 或新建管理员账号"/><label>管理员密码</label><input v-model="password" type="password" autocomplete="off" placeholder="请输入管理员密码"/><button class="primary" :disabled="busy||!password">安全进入控制台 →</button></form><span v-if="!isProduction" class="warning">本地开发环境，请勿录入真实学生信息。</span></div></main>
    </template>
    <template v-else>
      <aside class="sidebar"><div class="side-brand"><img class="sidebar-emblem" src="/event-logo.png" alt="校园晚会通用徽标" /><div><b>{{state?.event?.title || '校园晚会'}}</b><small>活动控制中心</small></div></div><div class="side-section">工作空间</div><nav><button v-for="item in nav" :key="item[0]" :class="{selected:page===item[0]}" @click="page=item[0];if(item[0]==='reset')loadResetInfo()"><span>{{item[1]}}</span>{{item[2]}}<i v-if="item[0]==='messages'&&state?.pending?.length">{{state.pending.length}}</i></button></nav><div class="sidebar-foot"><span class="status-dot"></span> {{liveConnection}}<br><small v-if="state?.event?.date">{{state.event.date}}</small></div></aside>
      <main class="workspace"><header class="topbar"><div><div class="eyebrow">{{state?.event?.title || '校园晚会'}} / 管理后台</div><h1>{{nav.find(x=>x[0]===page)?.[2]}}</h1></div><div class="top-actions"><span>◉ {{isProduction?"活动控制台":"本地演示"}}</span><button @click="refresh">↻ 刷新</button><button @click="logout">退出</button></div></header><div v-if="state?.emergency?.active" class="emergency-admin-alert">⛔ 紧急暂停中：{{state.emergency.reason}} · 学生交互暂不可用，请由舞台控制员恢复。</div><div v-if="notice" class="notice">{{notice}}</div>
        <section v-if="page==='dashboard'" class="workspace-body"><div class="intro"><div><span class="chip">{{state?.event?.title || '校园晚会'}}</span><h2>现场活动总览</h2><p>活动数据与学生端、大屏端实时同步。签到、抽奖和互动信息实时更新。</p></div><img class="dashboard-emblem" src="/event-logo.png" alt="校园晚会通用徽标" /></div><div class="metric-grid"><div class="panel metric"><span>现场签到</span><strong>{{state?.counts?.checkedIn??0}}</strong><small>已完成签到的参与者</small></div><div class="panel metric"><span>弹幕上墙</span><strong>{{state?.counts?.messages??0}}</strong><small>通过审核的消息</small></div><div class="panel metric"><span>节目总票数</span><strong>{{state?.counts?.votes??0}}</strong><small>独立有效投票</small></div><div class="panel metric"><span>已产生中奖</span><strong>{{state?.counts?.winners??0}}</strong><small>跨奖项不重复中奖</small></div></div><div class="two-col"><div class="panel padded"><h3>快捷操作</h3><div class="quick-grid"><button @click="page='messages'">✦ 审核弹幕 <span>→</span></button><button @click="page='draw'">♧ 执行抽奖 <span>→</span></button><button @click="page='quiz'">☷ 开启问答 <span>→</span></button><button @click="page='director'">⏭ 导演控制台 <span>→</span></button><button @click="page='screen'">▣ 切换大屏 <span>→</span></button></div></div><div class="panel padded"><h3>直播状态</h3><div class="status-line"><span>当前大屏</span><b>{{scenes.find(s=>s[0]===state?.scene)?.[1]||'加载中'}}</b></div><div class="status-line"><span>投票状态</span><b>{{state?.voteOpen?'开放中':'已关闭'}}</b></div><div class="status-line"><span>弹幕审核</span><b>{{state?.moderationMode==='manual'?'人工审核':'自动通过'}}</b></div><div class="status-line"><span>待审核</span><b>{{state?.pending?.length||0}} 条</b></div></div></div></section>
        <section v-else-if="page==='director'" class="workspace-body">
          <div class="section-head"><div><h2>晚会导演控制台</h2><p>预设流程、一键进入下一环节；仅切换大屏，不会自动开奖或改变投票资格。</p></div><a class="outline" href="http://127.0.0.1:5174" target="_blank" rel="noopener">打开大屏 ↗</a></div>
          <div class="panel padded director-status">
            <div><span class="director-kicker">现场流程状态</span><h3>{{state?.director?.status==='ready'?'待开始':state?.director?.status==='running'?'进行中':state?.director?.status==='paused'?'流程暂停':'已结束'}}</h3>
              <p>当前环节：<b>{{state?.director?.currentCue?.title||'尚未开始'}}</b></p><p>下一环节：<b>{{state?.director?.nextCue?.title||'暂无'}}</b></p></div>
            <div class="director-actions"><button class="primary" :disabled="busy||!canOperate||state?.emergency?.active||state?.director?.status==='paused'||state?.director?.status==='finished'||!state?.director?.nextCue" @click="directorNext">▶ {{state?.director?.status==='ready'?'开始流程':'进入下一环节'}}</button>
              <button class="outline" :disabled="busy||!canOperate||state?.emergency?.active||state?.director?.status!=='running'" @click="directorAction('hold',{hold:true},'导演流程已暂停')">暂停流程</button>
              <button class="outline" :disabled="busy||!canOperate||state?.emergency?.active||state?.director?.status!=='paused'" @click="directorAction('hold',{hold:false},'导演流程已恢复')">恢复流程</button>
              <button class="outline" :disabled="busy||!canOperate||state?.emergency?.active||!['running','paused'].includes(state?.director?.status)" @click="directorFinish">结束流程</button>
              <button class="outline" :disabled="busy||!canOperate||state?.emergency?.active" @click="directorReset">重置进度</button></div>
          </div>
          <div class="panel padded emergency-panel"><h3>紧急控制</h3><p class="hint">触发后显示大屏暂停提示并阻止新增互动。正在进行的开奖结果不会被撤销，中奖历史不会清空。</p>
            <template v-if="state?.emergency?.active"><p class="emergency-reason">暂停原因：{{state.emergency.reason}}</p><button class="primary" :disabled="busy||!canOperate" @click="emergencyOff">确认解除紧急暂停</button></template>
            <template v-else><div class="director-emergency-form"><input v-model="emergencyReason" maxlength="200" placeholder="紧急暂停原因（至少4字）"/><button class="danger" :disabled="busy||!canOperate||emergencyReason.trim().length<4" @click="emergencyOn">⛔ 启动紧急暂停</button></div></template>
          </div>
          <div class="two-col"><div class="panel padded"><h3>晚会预设流程</h3><p class="hint">可以提前调整顺序。流程进行时锁定编辑，避免现场意外改动。</p>
            <div v-for="(cue,i) in state?.director?.cues||[]" :key="cue.id" class="director-cue" :class="{active:state?.director?.currentCue?.id===cue.id}">
              <div class="director-cue-index">{{String(i+1).padStart(2,'0')}}</div><div class="grow"><b>{{cue.title}}</b><small>{{scenes.find(s=>s[0]===cue.scene)?.[1]}} · {{cue.note||'无提示'}}</small></div>
              <div class="director-cue-buttons"><button class="mini-btn" :disabled="busy||!canOperate||state?.emergency?.active||state?.director?.status==='paused'" @click="selectCue(cue.id)">进入</button>
              <button class="mini-btn" :disabled="busy||!canOperate||['running','paused'].includes(state?.director?.status)||i===0" @click="moveCue(cue.id,'up')">↑</button><button class="mini-btn" :disabled="busy||!canOperate||['running','paused'].includes(state?.director?.status)||i===(state?.director?.cues?.length||0)-1" @click="moveCue(cue.id,'down')">↓</button>
              <button class="mini-btn" :disabled="busy||!canOperate||['running','paused'].includes(state?.director?.status)" @click="cueForm={...cue}">编辑</button>
              <button class="mini-btn" :disabled="busy||!canOperate||['running','paused'].includes(state?.director?.status)" @click="deleteCue(cue.id)">删除</button></div></div>
          </div><form class="panel padded" @submit.prevent="saveCue"><h3>{{cueForm.id?'编辑环节':'添加环节'}}</h3><label>环节名称</label><input v-model="cueForm.title" maxlength="40" minlength="2" required placeholder="例如：节目表演"/><label>大屏场景</label><select v-model="cueForm.scene"><option v-for="s in scenes" :key="s[0]" :value="s[0]">{{s[1]}}</option></select><label>现场提示（仅管理员可见）</label><textarea rows="3" v-model="cueForm.note" maxlength="120" placeholder="例如：请主持人准备下一轮抽奖"/><div class="form-actions"><button class="primary" :disabled="busy||!canOperate||['running','paused'].includes(state?.director?.status)">保存环节</button><button type="button" class="outline" @click="cueForm={id:'',title:'',scene:'welcome',note:''}">清空</button></div></form></div>
        </section>
        <section v-else-if="page==='messages'" class="workspace-body"><div class="section-head"><div><h2>弹幕内容审核</h2><p>发送成功不等于立即上墙，由管理员决定是否放行；已上墙弹幕可随时删除。</p></div><div class="segmented"><button :class="{selected:state?.moderationMode==='manual'}" @click="changeModeration('manual')">人工审核</button><button :class="{selected:state?.moderationMode==='auto'}" @click="changeModeration('auto')">自动通过</button></div></div><div class="panel padded"><div class="panel-title"><h3>待审核队列</h3><span class="chip">{{state?.pending?.length||0}} 条待处理</span></div><div v-for="m in state?.pending" :key="m.id" class="review-row"><div class="review-avatar">✦</div><div class="grow"><b>{{m.displayName}}</b><p>{{m.text}}</p><small>{{m.createdAt}}</small></div><div class="row-buttons"><button class="approve" :disabled="busy||!canModerate" @click="moderate(m.id,'approved')">✓ 通过</button><button class="danger" :disabled="busy||!canModerate" @click="moderate(m.id,'rejected')">✕ 拒绝</button></div></div><div class="empty" v-if="!state?.pending?.length">当前没有待审核弹幕。</div></div><div class="panel padded" style="margin-top:18px"><div class="panel-title"><h3>已上墙弹幕</h3><span class="chip">{{state?.approvedMessages?.length||0}} 条</span></div><div v-for="m in state?.approvedMessages" :key="m.id" class="review-row"><div class="review-avatar">✦</div><div class="grow"><b>{{m.displayName}}</b><p>{{m.text}}</p><small>{{m.createdAt}}</small></div><div class="row-buttons"><button class="danger" :disabled="busy||!canModerate" @click="deleteMessage(m.id)">删除</button></div></div><div class="empty" v-if="!state?.approvedMessages?.length">暂无已上墙弹幕。</div></div></section>
        <section v-else-if="page==='draw'" class="workspace-body"><div class="section-head"><div><h2>幸运抽奖中心</h2><p>5 秒倒计时 → 动态号码滚动 → 中奖名单揭晓；中奖人选由后端确定。</p></div><span class="chip">已开奖 {{state?.rounds?.length||0}} 轮</span></div><div class="two-col"><div class="panel padded"><h3>开启新一轮抽奖</h3><label>选择奖项</label><select v-model="drawPrize"><option v-for="p in state?.prizes" :key="p.id" :value="p.id">{{p.name}} · {{p.gift}}（剩余 {{p.quantity-p.awarded}}）</option></select><label>本轮中奖人数</label><input v-model.number="drawCount" type="number" min="1" :max="maxDraw"/><div class="hint">本奖项剩余 {{maxDraw}} 份；只有已签到且从未中奖的人可被抽取。</div><button class="primary wide" :disabled="busy||maxDraw<1||drawCount<1||drawCount>maxDraw||(state?.lotteryPresentation?.revealAt>Date.now())" @click="draw">开始动态抽奖</button></div><div class="panel padded"><h3>奖项库存</h3><div class="prize-row" v-for="p in state?.prizes" :key="p.id"><div><b>{{p.name}}</b><small>{{p.gift}}</small></div><span>{{p.awarded}} / {{p.quantity}}</span></div></div></div><div class="panel padded"><h3>已公布的中奖名单（学号与姓名）</h3><div v-for="w in [...(state?.winners||[])].reverse()" :key="w.id" class="winner-row"><span>🏆</span><b>{{w.name}}</b><small>学号：{{w.number}}</small><span class="chip">{{w.prizeName}}</span></div><div v-if="!state?.winners?.length" class="empty">尚未开奖。请先完成现场签到。</div></div></section>
        <section v-else-if="page==='vote'" class="workspace-body"><div class="section-head"><div><h2>节目投票管理</h2><p>每名参与者对每个节目最多投一票。</p></div><button class="primary" @click="toggleVote(!state?.voteOpen)">{{state?.voteOpen?'结束投票':'开启投票'}}</button></div><div class="panel padded"><div class="program-row" v-for="(p,i) in state?.programs" :key="p.id"><div class="order">{{String(i+1).padStart(2,'0')}}</div><div class="grow"><b>{{p.name}}</b><small>{{p.type}} · {{p.team}}</small><div class="bar-bg"><div class="bar-fill" :style="{width:`${state.counts.votes?100*p.voteCount/state.counts.votes:0}%`}"></div></div></div><strong>{{p.voteCount}} 票</strong></div></div></section>
        <section v-else-if="page==='quiz'" class="workspace-body"><div class="section-head"><div><h2>实时知识问答</h2><p>管理员开题，支持每轮独立作答记录与 15–120 秒倒计时。</p></div><button @click="stopQuiz" class="outline">结束当前答题</button></div><div class="panel padded"><h3>题库 · 选择一道题开启</h3><label>本轮作答时间（秒）</label><input type="number" v-model.number="quizDuration" min="15" max="120" /><div v-for="q in state?.questions" :key="q.id" class="question-row"><div class="grow"><b>{{q.title}}</b><small>{{q.choices.join(' / ')}}</small></div><button class="mini-btn" :disabled="busy||state?.quiz?.status==='open'" @click="startQuiz(q.id)">开启答题</button></div></div><div class="panel padded"><h3>当前题目</h3><p>{{state?.quiz?.title||'未开启题目'}}</p><span class="chip">{{state?.quiz?.status||'idle'}}</span><h3 class="gap-top">积分排行榜</h3><div v-for="(r,i) in state?.leaderboard" :key="i" class="status-line"><span>#{{i+1}} {{r.name}}</span><b>{{r.score}} 分</b></div></div></section>
        <section v-else-if="page==='screen'" class="workspace-body"><div class="section-head"><div><h2>晚会舞台场景</h2><p>点击场景即可同步切换投影端，不需要刷新大屏浏览器。</p></div><a class="outline" href="http://127.0.0.1:5174" target="_blank" rel="noopener">打开大屏 ↗</a></div><div class="scene-grid"><button v-for="(s,i) in scenes" :key="s[0]" class="panel scene-card" :class="{now:state?.scene===s[0]}" @click="changeScene(s[0])"><div class="scene-preview" :class="`scene-preview-${s[0]}`"><span v-if="s[0]!=='welcome'">{{['✧','✦','♧','♡','◈','★'][i]}}</span></div><strong>{{s[1]}}</strong><small>{{state?.scene===s[0]?'● 正在显示':'点击切换 ↗'}}</small></button></div></section>
        <section v-else-if="page==='people'" class="workspace-body">
          <div class="section-head"><div><h2>现场签到与禁言</h2><p>签到可随现场流程开启或暂停；禁言只影响弹幕发送。</p></div><button class="primary" :disabled="!canOperate" @click="setCheckin(!state?.checkinOpen)">{{state?.checkinOpen?'暂停现场签到':'恢复现场签到'}}</button></div>
          <div v-if="state?.selfRegistrationEnabled" class="panel padded">
            <h3>自助登记名单 · {{state?.registeredList?.length||0}} 人</h3>
            <p class="hint">登录仅检查学号格式与姓名一致性，不代表完成真实学籍核验。学号被占用时，技术管理员可在核对本人身份后解除未签到记录。</p>
            <input v-model.trim="studentSearch" maxlength="40" placeholder="输入姓名或学号筛选"/>
            <div class="prize-row" v-for="u in (state?.registeredList||[]).filter(p=>!studentSearch||p.studentNo.includes(studentSearch)||p.name.includes(studentSearch)).slice(0,80)" :key="u.id">
              <div><b>{{u.name}}</b><small>{{u.studentNo}} · {{u.checkedIn?'已签到':'未签到'}}</small></div>
              <button class="mini-btn" v-if="!u.checkedIn && isTech" :disabled="busy" @click="releaseRegistration(u)">解除占用</button>
            </div>
            <p v-if="(state?.registeredList||[]).length>80" class="hint">最多展示前 80 条筛选结果，请使用学号搜索。</p>
          </div>
          <div class="panel padded"><h3>现场签到口令</h3><p class="hint">启用后，学生登录后还须输入由工作人员公布的临时签到口令。临时口令有效 3 分钟，不能单独证明本人已经到场，工作人员仍需核验。</p><div class="row-buttons"><button class="primary" :disabled="!canOperate||state?.selfRegistrationEnabled" @click="requireCode(!state?.checkinCodeRequired)">{{state?.checkinCodeRequired?'关闭签到口令':'开启签到口令'}}</button><button class="outline" :disabled="!canOperate||!state?.checkinCodeRequired" @click="rotateCheckin">重新生成</button></div><div class="checkin-code" v-if="state?.checkinCodeRequired">{{state?.checkinCode}} <small>有效至 {{new Date(state.checkinCodeExpiresAt).toLocaleTimeString()}}</small></div></div><div class="panel padded"><h3>已签到参与者 · {{state?.checkedInList?.length||0}} 人</h3>
          <label>取消抽奖资格时的原因（至少 4 个字）</label><input v-model="eligibilityReason" maxlength="200" placeholder="例如：工作人员不参与抽奖"/>
          <div class="prize-row" v-for="u in state?.checkedInList" :key="u.id"><div><b>{{u.displayName}} <span v-if="!u.drawEligible" class="status-warn">（暂停抽奖资格）</span></b><small>{{u.demoNumber}} <span v-if="u.exclusionReason">· 原因：{{u.exclusionReason}}</span></small></div>
          <div class="row-buttons"><button class="mini-btn" :disabled="busy||!canOperate" @click="toggleDrawEligibility(u)">{{u.drawEligible?'排除抽奖':'恢复资格'}}</button><button class="mini-btn" :disabled="busy||!canModerate" @click="mute(u.id,!u.muted)">{{u.muted?'解除禁言':'禁言'}}</button></div></div>
          <div v-if="!state?.checkedInList?.length" class="empty">当前没有已签到同学</div></div>
        </section>
        <section v-else-if="page==='programs'" class="workspace-body">
          <div class="section-head"><div><h2>节目资料管理</h2><p>添加、编辑或停用节目。停用不会删除历史投票。</p></div></div>
          <div class="two-col"><form class="panel padded" @submit.prevent="saveProgram"><h3>{{programForm.id?'编辑节目':'添加节目'}}</h3><label>节目名称</label><input v-model="programForm.name" required maxlength="70"/><label>节目类别</label><input v-model="programForm.type" placeholder="歌曲、舞蹈、舞台剧"/><label>演出单位</label><input v-model="programForm.team"/><div class="form-actions"><button class="primary" :disabled="busy||!canOperate">保存节目</button><button type="button" class="outline" @click="programForm={id:'',name:'',type:'',team:''}">清空</button></div></form><div class="panel padded"><h3>已配置节目</h3><div v-for="v in state?.allPrograms" :key="v.id" class="prize-row"><div><b>{{v.name}} <span v-if="v.active===false">（已停用）</span></b><small>{{v.type}} · {{v.team}} · {{v.voteCount}} 票</small></div><div class="row-buttons"><button :disabled="!canOperate" @click="programForm={id:v.id,name:v.name,type:v.type,team:v.team}" class="mini-btn">编辑</button><button :disabled="!canOperate" @click="setProgram(v.id,v.active===false)" class="mini-btn">{{v.active===false?'启用':'停用'}}</button></div></div></div></div>
        </section>
        <section v-else-if="page==='prizes'" class="workspace-body">
          <div class="section-head"><div><h2>奖项与库存管理</h2><p>新增、修改奖项与礼品库存；库存不能小于已抽奖数量。</p></div></div>
          <div class="two-col"><form class="panel padded" @submit.prevent="savePrize"><h3>{{prizeForm.id?'编辑奖项':'添加奖项'}}</h3><label>奖项名称</label><input v-model="prizeForm.name" required/><label>奖品描述</label><input v-model="prizeForm.gift"/><label>总库存</label><input v-model.number="prizeForm.quantity" required type="number" min="0" max="500"/><div class="form-actions"><button class="primary" :disabled="busy||!canOperate">保存奖项</button><button type="button" class="outline" @click="prizeForm={id:'',name:'',gift:'',quantity:1}">清空</button></div></form><div class="panel padded"><h3>奖项清单</h3><div v-for="v in state?.allPrizes" :key="v.id" class="prize-row"><div><b>{{v.name}} <span v-if="v.active===false">（已停用）</span></b><small>{{v.gift}} · 已抽 {{v.awarded}} / {{v.quantity}}</small></div><div class="row-buttons"><button :disabled="!canOperate" class="mini-btn" @click="prizeForm={id:v.id,name:v.name,gift:v.gift,quantity:v.quantity}">编辑</button><button :disabled="!canOperate" class="mini-btn" @click="setPrize(v.id,v.active===false)">{{v.active===false?'启用':'停用'}}</button></div></div></div></div>
        </section>
        <section v-else-if="page==='questions'" class="workspace-body">
          <div class="section-head"><div><h2>知识问答题库</h2><p>每轮问答使用独立的场次号，不会误判重复提交。</p></div></div>
          <div class="two-col"><form class="panel padded" @submit.prevent="saveQuestion"><h3>{{questionForm.id?'编辑题目':'新增选择题'}}</h3><label>题干</label><input v-model="questionForm.title" required/><div v-for="(_,i) in questionForm.choices" :key="i"><label>选项 {{'ABCD'[i]}}</label><input v-model="questionForm.choices[i]" required/></div><label>正确答案</label><select v-model.number="questionForm.answer"><option v-for="i in 4" :key="i" :value="i-1">{{'ABCD'[i-1]}}</option></select><label>答对得分</label><input type="number" v-model.number="questionForm.points" min="1" max="100"/><div class="form-actions"><button class="primary" :disabled="busy||!canOperate">保存题目</button><button type="button" class="outline" @click="questionForm={id:'',title:'',choices:['','','',''],answer:0,points:10}">清空</button></div></form><div class="panel padded"><h3>题目清单</h3><div v-for="q in state?.questions" :key="q.id" class="question-row"><div class="grow"><b>{{q.title}} <span v-if="!q.active">（已停用）</span></b><small>正确答案：{{'ABCD'[q.answer]}} · {{q.points}} 分</small></div><div class="row-buttons"><button class="mini-btn" :disabled="!canOperate" @click="questionForm={id:q.id,title:q.title,choices:[...q.choices],answer:q.answer,points:q.points}">编辑</button><button class="mini-btn" :disabled="!canOperate" @click="setQuestion(q.id,!q.active)">{{q.active?'停用':'启用'}}</button></div></div></div></div>
        </section>
        <section v-else-if="page==='claims'" class="workspace-body">
          <div class="section-head"><div><h2>中奖与领奖核销</h2><p>中奖资格与兑奖状态分别记录；作废不会重新赋予本次抽奖资格。</p></div></div>
          <div class="panel padded"><h3>凭学生个人领奖码核销</h3><p class="hint">请先现场核对学生身份，再输入学生端“我的活动记录”中的一次性领奖码。成功核销后不能重复使用。</p>
          <div class="voucher-form"><input v-model="redeemCode" maxlength="24" placeholder="输入或粘贴16位领奖码" autocomplete="off"/><button class="primary" :disabled="busy||!canOperate||!redeemCode.trim()" @click="redeemWithCode">核验并确认领奖</button></div>
          </div><div class="panel padded"><h3>奖品记录、作废与补抽</h3><label>作废理由（至少 4 个字）</label><input v-model="voidReason" maxlength="200" placeholder="例如：未到场领取奖品"/>
          <label>补抽理由（至少 4 个字）</label><input v-model="replacementReason" maxlength="200" placeholder="例如：原获奖同学已确认放弃"/>
          <div v-for="w in state?.claims" :key="w.id" class="prize-row"><div><b>{{w.displayName}} · {{w.prizeName}}</b><small>学号：{{w.number}} · {{w.id}} · {{w.status==='unclaimed'?'待领取':w.status==='claimed'?'已领取':'已作废'}} <span v-if="w.replacementFor">· 补抽中奖</span><span v-if="w.replacementWinnerId">· 已补抽</span><span v-if="w.note"> · {{w.note}}</span></small></div>
          <div class="row-buttons" v-if="w.status==='unclaimed'"><button class="mini-btn" :disabled="busy||!canOperate" @click="redeem(w.id,'claimed')">人工确认已发奖</button><button class="mini-btn" :disabled="busy||!canOperate||voidReason.trim().length<4" @click="redeem(w.id,'voided')">作废</button></div>
          <button v-if="w.status==='voided'&&!w.replacementWinnerId" class="mini-btn" :disabled="busy||!canOperate||replacementReason.trim().length<4||(state?.lotteryPresentation?.revealAt>Date.now())" @click="replaceWinner(w)">补抽一名</button>
          </div><div v-if="!state?.claims?.length" class="empty">还没有中奖记录</div></div>
        </section>
        <section v-else-if="page==='accounts'" class="workspace-body">
          <div class="section-head"><div><h2>管理员角色管理</h2><p>技术管理员负责账号管理；舞台控制与弹幕审核使用不同权限。</p></div></div>
          <div v-if="!isTech" class="panel padded">仅技术管理员可管理账号。</div><div v-else class="two-col"><form class="panel padded" @submit.prevent="createAccount"><h3>新增管理员</h3><label>账号</label><input v-model="accountForm.username" required placeholder="moderator01"/><label>密码（至少12位）</label><input type="password" autocomplete="new-password" v-model="accountForm.password" minlength="12" required/><label>角色</label><select v-model="accountForm.role"><option value="moderator">弹幕审核员</option><option value="controller">舞台控制员</option><option value="technician">技术管理员</option></select><button class="primary wide" :disabled="busy">创建账号</button></form><div class="panel padded"><h3>已创建账号</h3><div v-for="a in state?.adminUsers" :key="a.username" class="prize-row"><div><b>{{a.username}}</b><small>{{a.role}} · {{a.enabled?'已启用':'已禁用'}}</small></div><button class="mini-btn" @click="setAccount(a.username,!a.enabled)">{{a.enabled?'禁用':'启用'}}</button></div></div></div>
        </section>
        <section v-else-if="page==='exports'" class="workspace-body"><div class="section-head"><div><h2>活动数据导出</h2><p>导出包含个人信息的 CSV 前，请确认使用范围和保管责任。</p></div></div><div class="panel padded"><div class="export-grid"><button v-for="x in [['checkins','签到名单'],['winners','中奖与领奖'],['votes','节目投票'],['leaderboard','知识问答排行'],['audit','操作审计']]" :key="x[0]" class="outline" :disabled="!canOperate" @click="downloadCSV(x[0])">↓ 导出{{x[1]}}</button></div></div></section>
        <section v-else-if="page==='reset'" class="workspace-body">
          <div class="section-head"><div><h2>活动数据重置</h2><p>用于下一场晚会复用系统。仅技术管理员可操作；操作前会自动创建完整数据库备份。</p></div><button class="outline" @click="loadResetInfo" :disabled="busy||!isTech">刷新统计</button></div>
          <div v-if="!isTech" class="panel padded">仅技术管理员拥有活动数据重置权限。</div>
          <template v-else>
            <div class="panel padded"><h3>即将清理的活动数据</h3>
              <div class="reset-stats">
                <div><b>{{resetInfo?.counts?.checkins??state?.counts?.checkedIn??0}}</b><small>签到记录</small></div>
                <div><b>{{resetInfo?.counts?.messages??0}}</b><small>全部弹幕</small></div>
                <div><b>{{resetInfo?.counts?.votes??0}}</b><small>投票记录</small></div>
                <div><b>{{resetInfo?.counts?.answers??0}}</b><small>答题记录</small></div>
                <div><b>{{resetInfo?.counts?.winners??0}}</b><small>抽奖/领奖记录</small></div>
              </div>
              <p class="hint">还将清空领奖码、抽奖轮次、禁言、积分、签到口令、开奖幂等记录和旧活动日志。保留管理员账号；仅清空活动记录时保留学生登记，选择创建全新活动时则清空自助登记的学生账号。历史完整数据保留在服务器的加密或受权限保护的备份目录，需按数据保留期限清理。</p>
            </div>
            <form class="panel padded reset-form" @submit.prevent="clearActivity">
              <h3>选择重置范围</h3>
              <label class="reset-option"><input type="radio" v-model="resetMode" value="records"/><span><b>仅清空活动数据（推荐）</b><small>保留当前节目、奖项、题库、流程与活动信息，下场仍可直接使用</small></span></label>
              <label class="reset-option"><input type="radio" v-model="resetMode" value="factory"/><span><b>清空活动数据并创建全新活动</b><small>清空活动记录、自助登记的学生账号、节目、奖项和题库，恢复流程模板，并设置新活动名称和日期</small></span></label>
              <div v-if="resetMode==='factory'" class="reset-fields"><label>下一场活动名称</label><input v-model.trim="nextEvent.title" maxlength="80" required placeholder="校园晚会"/><label>日期</label><input type="date" v-model="nextEvent.date" required/><label>副标题（可选）</label><input v-model.trim="nextEvent.subtitle" maxlength="60" placeholder="CAMPUS GALA"/></div>
              <div class="reset-danger"><strong>不可撤销的清空操作</strong><p>必须先结束现场流程、关闭签到和投票、停止答题，并等待抽奖动画结束，否则服务器会拒绝清空。清空后默认保持签到和投票关闭，避免下一场活动提前开放。</p></div>
              <label>输入「确认清空活动数据」</label><input v-model="resetConfirmation" autocomplete="off" placeholder="确认清空活动数据" required/>
              <label>再次输入当前管理员密码</label><input type="password" v-model="resetPassword" autocomplete="current-password" required placeholder="仅用于此次操作的身份验证"/>
              <button class="reset-submit" type="submit" :disabled="busy||!isTech||resetConfirmation!=='确认清空活动数据'||!resetPassword||(resetMode==='factory'&&(!nextEvent.title||!nextEvent.date))">{{busy?'正在备份及清空…':'先自动备份，再清空本场活动数据'}}</button>
            </form>
            <div class="panel padded"><h3>最近重置记录</h3><div v-for="(entry,i) in resetInfo?.history||[]" :key="i" class="reset-history"><b>{{new Date(entry.at).toLocaleString()}} · {{entry.actor}}</b><small>{{entry.mode==='factory'?'新活动初始化':'保留配置'}} · 备份：{{entry.backup_file}}</small></div><div class="empty" v-if="!resetInfo?.history?.length">暂无重置记录</div></div>
          </template>
        </section>
        <section v-else class="workspace-body"><div class="section-head"><div><h2>后台操作审计</h2><p>最近的后台操作记录保存在活动数据库中。</p></div></div><div class="panel padded"><div v-for="l in state?.audit" :key="l.id" class="audit-row"><strong>{{l.action}}</strong><small>{{l.at}}</small><code>{{JSON.stringify(l.details)}}</code></div><div v-if="!state?.audit?.length" class="empty">暂无记录</div></div></section>
      </main>
    </template>
  </div>
</template>
