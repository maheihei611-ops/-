import { spawn } from 'node:child_process';

const commands = ['dev:server','dev:student','dev:screen','dev:admin'];
const workers = [];
for (const name of commands) {
  const child = spawn('npm',['run',name],{
    stdio:'inherit',
    shell:process.platform === 'win32',
    cwd:process.cwd()
  });
  child.on('error',err=>console.error(`[${name}] 启动失败:`,err.message));
  workers.push(child);
}
const stop = () => { for(const w of workers) { try { w.kill(); } catch {} } };
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
