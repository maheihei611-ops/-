import { readFileSync } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';

export const isProduction = process.env.NODE_ENV === 'production';

function requiredEnv(key, min = 1) {
  const value = process.env[key]?.trim() || '';
  if (value.length < min) throw new Error(`生产环境缺少 ${key}（至少 ${min} 个字符），已拒绝启动。`);
  return value;
}
export function loadConfig() {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT 无效。');
  if (isProduction && !['127.0.0.1','::1'].includes(host)) throw new Error('生产服务必须只监听回环地址，通过 Nginx 对外提供 HTTPS。');
  const config = {
    host,port,isProduction,
    adminPassword: isProduction ? requiredEnv('PARTY_ADMIN_PASSWORD',20) : (process.env.DEMO_ADMIN_PASSWORD || null),
    screenPassword: isProduction ? requiredEnv('PARTY_SCREEN_PASSWORD',20) : (process.env.DEMO_SCREEN_PASSWORD || null),
    origin: isProduction ? requiredEnv('PARTY_PUBLIC_ORIGIN') : null,
    authMode: process.env.PARTY_AUTH_MODE === 'self_register' ? 'self_register' : 'roster',
    requireEntryCode: isProduction && process.env.PARTY_AUTH_MODE !== 'self_register',
    roster: null
  };
  if (isProduction) {
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(config.origin)) throw new Error('PARTY_PUBLIC_ORIGIN 必须是 HTTPS Origin，不包含路径。');
    if (config.adminPassword === config.screenPassword) throw new Error('管理员密码和大屏密码不可相同。');
    if (config.origin.includes('example.com')) throw new Error('必须将演示域名替换为真实 HTTPS 域名。');
    if ([config.adminPassword,config.screenPassword].some(v=>v.startsWith('REPLACE_') || v.startsWith('EXAMPLE_'))) throw new Error('示例口令不得用于生产。');
    if (config.adminPassword.includes('PartyAdmin2026') || config.adminPassword.includes('changeme')) throw new Error('生产管理员口令禁止使用示例值。');
    if (config.authMode === 'roster') {
      const rosterFile = requiredEnv('PARTY_ROSTER_FILE');
      if (!isAbsolute(rosterFile)) throw new Error('PARTY_ROSTER_FILE 必须为服务器上的绝对路径。');
      config.roster = validateRoster(JSON.parse(readFileSync(resolve(rosterFile),'utf8')));
      if (config.roster.length === 0) throw new Error('生产参与名单为空，拒绝启动。');
    } else config.roster = [];
  }
  return config;
}
export function validateRoster(list) {
  if (!Array.isArray(list) || list.length > 10000) throw new Error('参与名单格式错误或人数过多。');
  const seenNo = new Set(),seenId = new Set();
  for (const p of list) {
    if (!p || typeof p.id !== 'string' || !/^participant_[a-f0-9]{24}$/.test(p.id)
      || typeof p.studentNo !== 'string' || p.studentNo.length < 3 || p.studentNo.length > 40
      || typeof p.name !== 'string' || p.name.trim().length < 2 || p.name.length > 50
      || !/^[a-f0-9]{32}$/.test(p.entryCodeSalt||'') || !/^[a-f0-9]{64}$/.test(p.entryCodeHash||'')) throw new Error('参与名单含无效字段，需通过授权名单生成脚本创建。');
    if (seenNo.has(p.studentNo) || seenId.has(p.id) || p.studentNo.startsWith('DEMO')) throw new Error('参与名单包含重复学号/内部ID或演示账号。');
    seenNo.add(p.studentNo); seenId.add(p.id);
  }
  return list;
}
export function assertRosterMatches(saved, roster) {
  if (!saved) return;
  if (!Array.isArray(saved.roster) || saved.roster.length !== roster.length) throw new Error('数据库中的名单与当前授权名单不一致，拒绝覆盖已有数据。');
  const byId = new Map(roster.map(p=>[p.id,p]));
  for (const p of saved.roster) {
    const found = byId.get(p.id);
    if (!found || p.studentNo!==found.studentNo || p.entryCodeHash!==found.entryCodeHash) throw new Error('已有数据库与授权名单不一致，请备份后由技术管理员处理。');
  }
}
