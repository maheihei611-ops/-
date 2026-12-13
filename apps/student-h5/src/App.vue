<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { io } from 'socket.io-client';

const tab = ref('home');
const state = ref(null);
const me = ref(null);
const token = ref(localStorage.getItem('party-demo-student-token') || '');
const studentNo = ref('');
const studentName = ref('');
const entryCode = ref('');
const isProduction = import.meta.env.PROD;
const message = ref('');
const checkinCode = ref('');
const notify = ref('');
const busy = ref(false);
const quizSeconds = ref(0);
let quizTimer;
let socket;
let refreshTimer;
let fallbackTimer;
const pages = [ ['home','⌂','首页'], ['danmaku','✦','弹幕'], ['vote','♡','投票'], ['quiz','◈','答题'], ['mine','◉','我的'] ];

const auth = () => token.value ? { Authorization: `Bearer ${token.value}` } : {};
async function api(path, method = 'GET', body, needsAuth = true) {
  const response = await fetch(`/api${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(needsAuth ? auth() : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await response.json();
  if (!response.ok || !payload.ok) throw new Error(payload.error || '网络请求失败');
  return payload;
}
function hint(text) { notify.value = text; setTimeout(() => { if(notify.value === text) notify.value = ''; }, 3500); }
async function refresh() {
  try {
    const result = await api('/public/state','GET',undefined,false);
    state.value = result.data;
    if(token.value) {
      try { me.value = (await api('/me')).me; }
      catch { token.value = ''; localStorage.removeItem('party-demo-student-token'); me.value = null; }
    }
  } catch (err) { hint(err.message); }
}
async function act(fn) {
  if(busy.value) return;
  busy.value = true;
  try { await fn(); await refresh(); } catch(err) { hint(err.message); } finally { busy.value = false; }
}
async function login() { await act(async () => { const x = await api('/auth/login','POST',{ studentNo: studentNo.value, name: studentName.value, entryCode:entryCode.value },false); token.value = x.token; localStorage.setItem('party-demo-student-token', x.token); me.value=x.me; hint(state.value?.selfRegistrationEnabled?'登记或登录成功，请输入现场口令签到':'身份核验成功'); }); }
async function checkin() { await act(async () => { await api('/checkins','POST',{code:checkinCode.value}); hint('签到成功，欢迎来到校园晚会！'); }); }
async function send() { await act(async () => { const x = await api('/danmaku','POST',{ text:message.value }); message.value=''; hint(x.data.status === 'pending' ? '发送成功，等待管理员审核' : '弹幕已发送到大屏'); }); }
async function voteFor(id) { await act(async () => { await api('/votes','POST',{ programId:id }); hint('投票成功，每个节目仅能投一次'); }); }
async function answer(choice) { await act(async () => { const x = await api('/quiz/answers','POST',{choice}); hint(x.data.correct ? `回答正确，获得 ${x.data.score} 积分！` : '已提交答案，下次加油！'); }); }
function logout() { if(token.value) api('/auth/logout','POST',{}).catch(()=>{}); token.value=''; me.value=null; localStorage.removeItem('party-demo-student-token'); hint('已退出当前账号'); }
const currentAnswer = computed(() => me.value?.answered?.find(a => a.sessionId === state.value?.quiz?.sessionId));
const myRanking = computed(() => state.value?.leaderboard?.findIndex(x => x.score === me.value?.score) ?? -1);
onMounted(() => { refresh(); quizTimer=setInterval(()=>{quizSeconds.value=state.value?.quiz?.status==='open'&&state.value?.quiz?.closesAt?Math.max(0,Math.ceil((state.value.quiz.closesAt-Date.now())/1000)):0;},250); socket = io({ transports:['websocket','polling'] }); socket.on('connect',refresh); socket.on('state:changed', () => { clearTimeout(refreshTimer); refreshTimer=setTimeout(refresh,150); }); fallbackTimer=setInterval(refresh,8000); });
onUnmounted(() => { socket?.disconnect(); clearTimeout(refreshTimer); clearInterval(quizTimer); clearInterval(fallbackTimer); });
</script>

<template>
  <main class="phone-shell">
    <div class="background-glow glow-a"></div><div class="background-glow glow-b"></div>
    <header class="header"><img class="brand-mark event-logo" src="/event-logo.png" alt="校园晚会通用徽标" /><div><div class="eyebrow">{{state?.event?.subtitle || 'CAMPUS GALA'}}</div><strong>{{state?.event?.title || '校园晚会'}}</strong></div><span class="live-tag"><i></i> LIVE</span></header>
    <div v-if="notify" class="toast">{{notify}}</div>
    <div v-if="!isProduction && !state?.selfRegistrationEnabled" class="demo-ribbon">本地开发环境 · 请仅使用演示账号</div>
    <div v-if="state?.emergencyPaused" class="student-pause-notice" role="status">⏸ 现场互动暂时暂停，请等待工作人员恢复。已有签到、投票、中奖记录均保留。</div>

    <template v-if="!me">
      <section class="hero intro"><img class="intro-emblem" src="/event-logo.png" alt="校园晚会通用徽标" /><span class="hero-badge">{{state?.event?.subtitle || 'CAMPUS GALA'}}</span><h1>{{state?.event?.title || '校园晚会'}}<br><em>现场互动</em></h1><p>{{state?.event?.date || '欢迎参与'}} · 现场互动</p></section>
      <section class="glass login-box"><h2>学生身份登录</h2><p class="muted">{{state?.selfRegistrationEnabled?'输入学号和姓名自助登记，进入后凭现场口令签到。':'请输入学号、姓名完成参与资格核验。'}}</p><label>学号</label><input v-model="studentNo" :placeholder="state?.selfRegistrationEnabled?'请输入本人学号':'DEMO001'" autocomplete="off" /><label>姓名</label><input v-model="studentName" placeholder="请输入本人姓名" maxlength="40" autocomplete="name" /><template v-if="state?.loginEntryCodeRequired"><label>个人入场码</label><input v-model="entryCode" maxlength="24" autocomplete="off" placeholder="输入工作人员发放的个人入场码" /></template><button class="primary wide" :disabled="busy||!!(state?.loginEntryCodeRequired&&!entryCode.trim())" @click="login">登录并进入活动 →</button><p v-if="state?.selfRegistrationEnabled" class="tip">首次登记后，学号将绑定姓名。请如实填写；如遇学号已被占用，请联系工作人员。</p><p v-else-if="!isProduction" class="tip">演示账号：DEMO001 / 演示同学01，依次至 DEMO040。</p><p v-else class="tip">如无法登录，请联系现场工作人员核验身份。请勿向他人透露个人入场码。</p></section>
    </template>
    <template v-else>
      <section v-if="tab==='home'" class="page-content">
        <div class="hello"><div><div class="eyebrow">{{state?.event?.date || 'CAMPUS GALA'}}</div><h1>你好，{{me.displayName}}</h1><p>欢迎参与{{state?.event?.title || '校园晚会'}}。</p></div><div class="avatar">✿</div></div>
        <section class="hero event-hero"><img class="event-emblem" src="/event-logo.png" alt="校园晚会通用徽标" /><span class="hero-badge">校园晚会互动系统</span><h2>{{state?.event?.title || '校园晚会'}}<br><em>现场互动</em></h2><p>签到 · 弹幕 · 投票 · 抽奖</p></section>
        <section class="glass checkin-card"><div class="checkin-icon">{{me.checkedIn?'✓':'⌁'}}</div><div class="grow"><b>{{me.checkedIn?'签到已完成':'开启你的晚会体验'}}</b><p class="muted">{{me.checkedIn?(me.drawEligible?'已获得抽奖与投票参与资格':'签到成功，抽奖资格请咨询工作人员'):'请先签到解锁互动和幸运抽奖'}}</p><input v-if="!me.checkedIn && state?.checkinCodeRequired" v-model="checkinCode" placeholder="输入现场 6 位签到口令" maxlength="6" inputmode="numeric" aria-label="现场签到口令" class="checkin-code-input"/></div><button class="mini" :disabled="me.checkedIn||!state?.checkinOpen||state?.emergencyPaused||busy||(state?.checkinCodeRequired&&checkinCode.length!==6)" @click="checkin">{{me.checkedIn?'已签到':state?.checkinOpen?'去签到':'未开放'}}</button></section>
        <div class="section-title"><h3>互动广场</h3><span>EXPLORE MORE</span></div>
        <div class="feature-grid"><button @click="tab='danmaku'" class="feature glass"><span class="feature-icon pink">✦</span><b>实时弹幕</b><small>把想说的话放上大屏</small><span class="arrow">↗</span></button><button @click="tab='vote'" class="feature glass"><span class="feature-icon blue">♡</span><b>节目投票</b><small>为喜欢的舞台打 Call</small><span class="arrow">↗</span></button><button @click="tab='quiz'" class="feature glass"><span class="feature-icon purple">◈</span><b>知识问答</b><small>智慧与手速的较量</small><span class="arrow">↗</span></button><button @click="tab='mine'" class="feature glass"><span class="feature-icon gold">☆</span><b>幸运抽奖</b><small>查看奖项和中奖结果</small><span class="arrow">↗</span></button></div>
        <div class="stat-strip glass"><div><b>{{state?.counts?.checkedIn ?? 0}}</b><small>已签到</small></div><div><b>{{state?.counts?.messages ?? 0}}</b><small>上墙弹幕</small></div><div><b>{{state?.counts?.winners ?? 0}}</b><small>幸运同学</small></div></div>
      </section>
      <section v-else-if="tab==='danmaku'" class="page-content"><div class="page-head"><div class="eyebrow">DANMAKU WALL</div><h1>实时弹幕</h1><p>发送弹幕后，经审核即可上墙。</p></div><div class="glass compose"><label>发送一条现场弹幕</label><textarea v-model="message" rows="3" maxlength="50" placeholder="向同学们说声你好吧…"></textarea><div class="compose-footer"><span>{{[...message].length}}/50 字 · 5 秒发送间隔</span><button class="primary" :disabled="!me.checkedIn||!message.trim()||state?.emergencyPaused||busy" @click="send">发送弹幕 ↗</button></div><p class="tip">弹幕默认进入人工审核队列，通过审核后才会显示。</p></div><div class="section-title"><h3>现场星光留言</h3><span>LIVE FEED</span></div><div class="messages"><div v-for="m in [...(state?.messages||[])].reverse()" :key="m.id" class="glass message"><span class="bubble-avatar">✧</span><div><small>{{m.sender}} · 已上墙</small><p>{{m.text}}</p></div></div><div v-if="!state?.messages?.length" class="empty glass">还没有通过审核的弹幕，等你来点亮 ✧</div></div></section>
      <section v-else-if="tab==='vote'" class="page-content"><div class="page-head"><div class="eyebrow">BEST PERFORMANCE</div><h1>节目投票</h1><p>每名学生每个节目限投一票。</p></div><div class="glass info-line"><span>◉</span><div><b>{{state?.voteOpen?'投票正在进行':'投票已经结束'}}</b><small>每人可以为每个节目投 1 票</small></div></div><div class="program-list"><div class="glass program" v-for="(p,i) in state?.programs" :key="p.id"><div class="program-thumb" :class="`thumb-${i%4}`">{{['✦','♫','✧','★'][i%4]}}</div><div class="grow"><small>{{p.type}} · {{p.team}}</small><h3>{{p.name}}</h3><span class="votes">♡ {{p.voteCount}} 票</span></div><button class="mini" :disabled="!me.checkedIn||!state?.voteOpen||state?.emergencyPaused||me.votes.includes(p.id)||busy" @click="voteFor(p.id)">{{me.votes.includes(p.id)?'已投票':'投一票'}}</button></div></div></section>
      <section v-else-if="tab==='quiz'" class="page-content"><div class="page-head"><div class="eyebrow">QUIZ CHALLENGE</div><h1>知识问答</h1><p>答对获得积分，查看实时排名。</p></div><div class="glass quiz-box"><span class="chip">{{state?.quiz?.status==='open'?'● 答题进行中':'◇ 等待主持人开启'}}</span><template v-if="state?.quiz?.id"><h2>{{state.quiz.title}}</h2><p class="muted">每题 {{state.quiz.points}} 分 · 剩余 {{quizSeconds}} 秒</p><div class="quiz-options"><button v-for="(option,i) in state.quiz.choices" :key="i" class="option" :disabled="state.quiz.status!=='open'||quizSeconds===0||!!currentAnswer||!me.checkedIn||state?.emergencyPaused||busy" @click="answer(i)"><span>{{String.fromCharCode(65+i)}}</span>{{option}}</button></div><p v-if="currentAnswer" class="success">已作答，本题获得 {{currentAnswer.score}} 分</p></template><div v-else class="empty-inner">✧<p>第一道题即将登场</p></div></div><div class="section-title"><h3>实时积分榜</h3><span>TOP PLAYERS</span></div><div class="glass leaderboard"><div v-for="(r,i) in state?.leaderboard" :key="i" class="rank"><span class="rank-num">{{String(i+1).padStart(2,'0')}}</span><b>{{r.name}}</b><strong>{{r.score}} <small>PTS</small></strong></div><div v-if="!state?.leaderboard?.length" class="empty">还没有答题记录</div></div></section>
      <section v-else class="page-content"><div class="page-head"><div class="eyebrow">MY NIGHT</div><h1>我的活动记录</h1><p>签到、投票与获奖记录。</p></div><div class="glass profile"><div class="profile-avatar">✧</div><h2>{{me.displayName}}</h2><p>学号：{{me.demoNumber}}</p><span class="chip">{{me.checkedIn?'✓ 已完成签到':'尚未签到'}}</span><p v-if="me.checkedIn&&!me.drawEligible" class="tip" style="color:#b7355e">当前账号已由工作人员暂停抽奖资格，如有疑问请咨询现场工作人员。</p></div><div class="stat-strip glass"><div><b>{{me.votes.length}}</b><small>投票节目</small></div><div><b>{{me.score}}</b><small>答题积分</small></div><div><b>{{me.winner?'1':'0'}}</b><small>中奖次数</small></div></div><div class="glass prize-card"><div class="prize-icon">🎁</div><h3>{{me.winner?'恭喜，你中奖了！':'好礼正在等你'}}</h3><p>{{me.winner?`奖项：${me.winner.prizeName}`:'已签到学生可参与抽奖，每人最多中奖一次。'}}</p><div v-if="me.winner" class="claim-ticket">
  <span class="chip">{{me.winner.status==='claimed'?'✓ 已领取':me.winner.status==='voided'?'× 已作废':'待现场核销'}}</span>
  <template v-if="me.winner.status==='unclaimed' && me.winner.redemptionCode">
    <p class="tip">到领奖处出示下方一次性领奖码，工作人员核对身份后发放奖品。</p>
    <div class="claim-code" aria-label="个人一次性领奖码">{{me.winner.redemptionCode}}</div>
    <p class="tip">请勿将领奖码截图转发给他人；领取后自动失效。</p>
  </template>
  <p v-else-if="me.winner.status==='claimed'" class="tip">奖品已核销，感谢参与！</p>
  <p v-else-if="me.winner.status==='voided'" class="tip">该中奖资格已作废，不能再参与后续抽奖。</p>
</div></div><button class="logout" @click="logout">退出登录</button></section>
    </template>
    <nav v-if="me" class="bottom-nav"><button v-for="x in pages" :key="x[0]" :class="{active:tab===x[0]}" @click="tab=x[0]"><span>{{x[1]}}</span><small>{{x[2]}}</small></button></nav>
  </main>
</template>
