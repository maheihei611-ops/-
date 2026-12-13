<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { io } from 'socket.io-client';

const state=ref(null);
const accessCode=ref('');
const isProduction=import.meta.env.PROD;
const screenToken=ref(sessionStorage.getItem('party-screen-token')||'');
const loginError=ref('');
const connection=ref('连接中');
const nowMs=ref(Date.now());
const rollingNumber=ref('00000000');
const scene=computed(()=>state.value?.scene||'welcome');
const pres=computed(()=>state.value?.lotteryPresentation);
const phase=computed(()=>{
  const p=pres.value;
  if(!p)return 'idle';
  if(nowMs.value<p.startedAt+p.countdownMs)return 'countdown';
  if(nowMs.value<p.revealAt)return 'rolling';
  return 'reveal';
});
const countdown=computed(()=>pres.value?Math.max(1,Math.ceil((pres.value.startedAt+pres.value.countdownMs-nowMs.value)/1000)):0);
const quizRemaining=computed(()=>Math.max(0,Math.ceil(((state.value?.quiz?.closesAt||0)-nowMs.value)/1000)));
const showWinners=computed(()=>phase.value==='reveal'?(pres.value?.revealWinners||[]):[]);
const sortedPrograms=computed(()=>[...(state.value?.programs||[])].sort((a,b)=>b.voteCount-a.voteCount));
const maxVote=computed(()=>Math.max(1,...(state.value?.programs||[]).map(x=>x.voteCount)));
let socket, refreshTimer, motionTimer, fallbackTimer;
function clearSession(){screenToken.value='';sessionStorage.removeItem('party-screen-token');state.value=null;}
async function refresh(){
  if(!screenToken.value)return;
  try{
    const r=await fetch('/api/screen/state',{headers:{Authorization:`Bearer ${screenToken.value}`}});
    const j=await r.json();
    if(!r.ok)throw new Error(j.error||'获取大屏状态失败');
    state.value=j.data; connection.value=socket?.connected?'实时连接':'HTTP 自动恢复';
  }catch(err){
    if(err.message.includes('失效')||err.message.includes('授权'))clearSession();
    else connection.value='连接中断';
  }
}
async function loginScreen(){
  try{
    loginError.value='';
    const r=await fetch('/api/screen/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:accessCode.value})});
    const j=await r.json();
    if(!r.ok||!j.ok)throw new Error(j.error||'大屏授权失败');
    screenToken.value=j.token;sessionStorage.setItem('party-screen-token',j.token);accessCode.value='';await refresh();
  }catch(err){loginError.value=err.message;}
}
function roll(){rollingNumber.value=String(Math.floor(Math.random()*100000000)).padStart(8,'0');}
onMounted(()=>{
  refresh();
  socket=io({transports:['websocket','polling']});
  socket.on('connect',()=>{connection.value='实时连接';refresh();});
  socket.on('disconnect',()=>connection.value='连接中断');
  socket.on('state:changed',()=>{clearTimeout(refreshTimer);refreshTimer=setTimeout(refresh,140);});
  fallbackTimer=setInterval(refresh,6000);
  motionTimer=setInterval(()=>{
    nowMs.value=Date.now();
    if(phase.value==='rolling')roll();
  },65);
});
onUnmounted(()=>{socket?.disconnect();clearTimeout(refreshTimer);clearInterval(motionTimer);clearInterval(fallbackTimer);});
</script>
<template>
<div class="stage" :class="`scene-${scene}`">
  <div class="ambient-orbit ambient-a"></div><div class="ambient-orbit ambient-b"></div>
  <template v-if="!screenToken">
    <main class="screen-login">
      <div class="screen-login-panel">
        <img class="screen-login-symbol event-logo" src="/event-logo.png" alt="校园晚会通用徽标" />
        <h1>校园晚会互动系统</h1>
        <p>CAMPUS GALA · 大屏授权</p>
        <form @submit.prevent="loginScreen">
          <input type="password" v-model="accessCode" placeholder="输入大屏专用访问口令" autocomplete="off" required />
          <button :disabled="!accessCode.trim()">进入大屏展示</button>
        </form>
        <small v-if="loginError" class="login-error">{{loginError}}</small>
        <small v-if="!isProduction">口令请查看本地后端终端。</small><small v-else>大屏仅供现场授权工作人员使用，请避免向无关人员展示完整学生信息。</small>
      </div>
    </main>
  </template>
  <template v-else>
    <div v-if="state?.emergencyPaused" class="screen-emergency" role="alert">
      <div class="emergency-symbol">!</div><h1>现场互动暂时暂停</h1><p>请稍候，工作人员正在处理</p><span>{{state?.event?.title || '校园晚会'}}</span>
    </div>
    <header class="stage-header">
      <div class="identity"><img class="stage-logo event-logo" src="/event-logo.png" alt="校园晚会通用徽标" /><div><b>{{state?.event?.title || '校园晚会'}}</b><small>{{state?.event?.subtitle || 'CAMPUS GALA'}}</small></div></div>
      <div class="status"><i></i> {{connection}} <span v-if="state?.event?.date" class="divider"></span><span v-if="state?.event?.date">{{state.event.date}}</span></div>
    </header>
    <main v-if="scene==='welcome'" class="stage-main welcome-stage">
      <!-- 通用背景不含活动文字，名称与副标题沿用当前活动信息。 -->
      <div class="welcome-copy"><img class="welcome-emblem" src="/event-logo.png" alt="校园晚会通用徽标" /><div class="overline">{{state?.event?.subtitle || 'CAMPUS GALA'}}</div><h1>{{state?.event?.title || '校园晚会'}}</h1></div>
      <div class="welcome-bottom">
        <div v-if="state?.event?.date" class="welcome-date">{{state.event.date}}</div>
        <div class="welcome-connection"><i></i>{{connection}}</div>
      </div>
      <div class="number-cards"><div><b>{{state?.counts?.checkedIn||0}}</b><small>已签到</small></div><div><b>{{state?.counts?.messages||0}}</b><small>实时弹幕</small></div><div><b>{{state?.counts?.votes||0}}</b><small>节目投票</small></div></div>
    </main>
    <main v-else-if="scene==='danmaku'" class="stage-main">
      <span class="overline">INTERACTIVE WALL</span><h1 class="scene-title">实时弹幕</h1>
      <div class="danmaku-wall"><div v-for="(m,i) in (state?.messages||[]).slice(-10).reverse()" :key="m.id" class="danmaku-line" :class="`line-${i%3}`"><span class="bubble-label">{{m.sender}}</span>{{m.text}}</div><div v-if="!state?.messages?.length" class="waiting">等待现场弹幕…</div></div>
    </main>
    <main v-else-if="scene==='lottery'" class="stage-main lottery-stage">
      <span class="overline">LUCKY DRAW</span><h1 class="scene-title">幸运抽奖</h1>
      <div class="lottery-prize">{{pres?.prizeName||'等待开始'}}</div>
      <template v-if="phase==='countdown'">
        <div class="energy-portal countdown-portal" :key="`countdown-${countdown}`"><div class="energy-rays"></div><strong class="giant-count">{{countdown}}</strong><span class="count-caption">倒计时</span></div>
        <p class="lottery-hint">幸运时刻即将开启</p>
      </template>
      <template v-else-if="phase==='rolling'">
        <div class="energy-portal rolling-portal"><div class="energy-rays"></div><div class="rolling-number">{{rollingNumber}}</div><span class="count-caption">正在抽取幸运同学</span></div>
        <div class="rolling-progress"><span></span></div>
      </template>
      <template v-else-if="phase==='reveal' && showWinners.length">
        <div class="reveal-burst" aria-hidden="true"><i v-for="n in 36" :key="n" :style="{'--angle':`${n*10}deg`,'--distance':`-${170+n%4*25}px`,'--delay':`${n%5*.045}s`}"></i></div>
        <div class="winner-reveal" :key="pres?.roundId">
          <div class="win-congratulation">恭喜中奖</div>
          <div class="winner-cards"><div class="winner-card" v-for="(w,i) in showWinners" :key="w.id" :style="{'--card-delay':`${i*.3}s`}"><div class="winner-award">{{w.prizeName}}</div><div class="winner-name">{{w.name}}</div><div class="winner-number">学号：{{w.number}}</div></div></div>
        </div>
      </template>
      <template v-else><div class="energy-portal idle-portal"><strong>✦</strong></div><p class="lottery-hint">等待管理员开始抽奖</p></template>
    </main>
    <main v-else-if="scene==='voting'" class="stage-main"><span class="overline">LIVE VOTING</span><h1 class="scene-title">节目投票</h1><div class="vote-stage"><div class="vote-line" v-for="(p,i) in sortedPrograms" :key="p.id"><div class="vote-head"><span><em>{{String(i+1).padStart(2,'0')}}</em> {{p.name}}</span><b>{{p.voteCount}} <small>票</small></b></div><div class="vote-track"><div class="vote-bar" :style="{width:`${p.voteCount/maxVote*100}%`}"></div></div></div></div></main>
    <main v-else-if="scene==='quiz'" class="stage-main"><span class="overline">CAMPUS QUIZ</span><h1 class="scene-title">知识问答</h1><div class="quiz-stage"><div class="quiz-q" v-if="state?.quiz?.id"><div class="quiz-label">{{state.quiz.status==='open'&&quizRemaining>0?'正在作答':'本题已结束'}} · {{state.quiz.points}} 分</div><h2>{{state.quiz.title}}</h2><div class="quiz-choices"><div v-for="(c,i) in state.quiz.choices" :key="i"><b>{{'ABCD'[i]}}</b> {{c}}</div></div></div><div v-else class="quiz-q"><h2>等待主持人开启答题</h2></div><div class="time-circle"><strong>{{quizRemaining}}</strong><small>秒</small></div></div><div class="leaders"><span v-for="(r,i) in (state?.leaderboard||[]).slice(0,3)" :key="i">#{{i+1}} {{r.name}} <b>{{r.score}}分</b></span></div></main>
    <main v-else class="stage-main"><span class="overline">WINNERS LIST</span><h1 class="scene-title">中奖名单</h1><div class="all-winners"><div v-for="w in (state?.winners||[]).slice().reverse().slice(0,12)" :key="w.id" class="winner-item"><div>✦</div><b>{{w.name}}</b><small>学号：{{w.number}}</small><span>{{w.prizeName}}</span></div><div v-if="!state?.winners?.length" class="waiting">当前还没有公布的中奖信息</div></div></main>
    <footer class="stage-footer"><span>{{state?.director?.currentCue?.title||'校园晚会互动系统'}}</span><span>现场互动系统</span><span>{{state?.counts?.checkedIn||0}} 人已签到</span></footer>
  </template>
</div>
</template>
