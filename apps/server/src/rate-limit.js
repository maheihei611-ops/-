// 单实例、内存速率限制；对同一校园 NAT 出口采用“身份+地址”键，避免阻断大量正常学生。
// 多实例部署前必须换用共享限流存储，并重新压测。
export function makeRateLimiter({ windowMs=60000, max=60, key = req => req.ip } = {}) {
  const hits = new Map();
  let count = 0;
  return (req,res,next) => {
    const now = Date.now();
    if (++count % 500 === 0) for (const [k,v] of hits) if (v.until <= now) hits.delete(k);
    const id = String(key(req)).slice(0,300);
    const hit=hits.get(id);
    const current=!hit||hit.until<=now ? {until:now+windowMs,count:0} : hit;
    hits.set(id,current);
    if (++current.count>max) {
      res.setHeader('Retry-After',String(Math.max(1,Math.ceil((current.until-now)/1000))));
      return res.status(429).json({ok:false,error:'操作太频繁，请稍后重试。'});
    }
    next();
  };
}
