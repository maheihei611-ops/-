// 只测 WebSocket 空闲连接，并不代替签到/投票/抽奖的业务并发压测。
// 示例：node scripts/smoke-ws.mjs https://party.example.com 500 30000
import { io } from 'socket.io-client';
const target=process.argv[2]||'http://127.0.0.1:3001';
const count=Number(process.argv[3]||100),durationMs=Number(process.argv[4]||30000);
if(!/^https?:\/\//.test(target)||!Number.isInteger(count)||count<1||count>1000||!Number.isInteger(durationMs)||durationMs<1000||durationMs>180000)throw Error('参数错误：URL 人数(1-1000) 持续毫秒(1000-180000)');
const origin=new URL(target).origin;
const sockets=[];let connected=0,failed=0,disconnected=0;
await Promise.all(Array.from({length:count},(_,i)=>new Promise(resolve=>{
 const s=io(target,{transports:['websocket'],forceNew:true,reconnection:false,timeout:10000,extraHeaders:{Origin:origin}});
 sockets.push(s);let settled=false;
 const done=()=>{if(!settled){settled=true;resolve();}};
 s.on('connect',()=>{connected++;done();});
 s.on('connect_error',()=>{failed++;done();});
 s.on('disconnect',()=>{disconnected++;});
 setTimeout(()=>{if(!settled){failed++;s.disconnect();done();}},15000).unref();
})));
console.log(`WS 连接尝试：${count}，成功：${connected}，失败：${failed}`);
await new Promise(r=>setTimeout(r,durationMs));
for(const s of sockets)s.disconnect();
console.log(`已结束保持连接测试（${durationMs} 毫秒），保持期间异常断开：${disconnected}`);
if(failed||disconnected)process.exitCode=1;
