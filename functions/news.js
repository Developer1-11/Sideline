
const cache=new Map(),pending=new Map();
const queries={nfl:'"NFL football"',college:'"college football"',all:'("NFL football" OR "college football")'};
function normalize(raw){if(!Array.isArray(raw?.articles))throw Error('Unexpected news response');const seen=new Set();return raw.articles.flatMap(a=>{try{const u=new URL(a.url);if(u.protocol!=='https:'||u.username||u.password||seen.has(u.href))return [];const date=String(a.seendate||'');if(!/^\d{8}T\d{6}Z$/.test(date))return [];const stamp=date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6,8)+'T'+date.slice(9,11)+':'+date.slice(11,13)+':'+date.slice(13,15)+'Z';if(!Number.isFinite(Date.parse(stamp)))return [];const title=String(a.title||'');if(!title||/\b(betting|sportsbook|odds|wager|parlay|casino|best bets|picks against the spread)\b/i.test(title+' '+u.pathname))return [];seen.add(u.href);return [{url:u.href,domain:u.hostname,seen:stamp}]}catch{return []}}).slice(0,18)}

let blockedUntil=0;
const FRESH=60*60*1000;
async function cacheRead(cache,key){try{const r=await cache?.match(key);return r?await r.json():null}catch{return null}}
async function cacheWrite(cache,key,value,seconds){try{await cache?.put(key,new Response(JSON.stringify(value),{headers:{'content-type':'application/json','cache-control':'public, max-age='+Math.max(1,Math.ceil(seconds))}}))}catch{}}
function retryDelay(value,now){const seconds=Number(value);if(value&&Number.isFinite(seconds)&&seconds>=0)return Math.max(FRESH,seconds*1000);const date=Date.parse(value||'');return Math.max(FRESH,Number.isFinite(date)?date-now:0)}
export async function onRequest(ctx){
 const url=new URL(ctx.request.url),k=url.searchParams.get('league'),league=Object.hasOwn(queries,k)?k:'nfl';
 const reply=(x,status=200,wait=0)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...(wait?{'retry-after':String(Math.ceil(wait/1000))}:{})}});
 const edge=typeof caches!=='undefined'?caches.default:null;
 const key=new Request(new URL('/__sideline_cache/news-v2/'+league,url.origin)),cooldownKey=new Request(new URL('/__sideline_cache/news-v2/cooldown',url.origin));
 const hit=cache.get(league)||await cacheRead(edge,key),now=Date.now();
 if(hit&&now-hit.at<FRESH)return reply(hit);
 const cooldown=await cacheRead(edge,cooldownKey);
 blockedUntil=Math.max(blockedUntil,cooldown?.until||0);
 const fallback=(detail,wait=0)=>hit?reply({...hit,stale:true}):reply({error:'News index temporarily unavailable',detail,...(wait?{retryAt:new Date(Date.now()+wait).toISOString()}:{})},503,wait);
 if(blockedUntil>now)return fallback('Provider rate limit cooldown',blockedUntil-now);
 let task=pending.get(league);
 if(!task){
 task=(async()=>{
 const u=new URL('https://api.gdeltproject.org/api/v2/doc/doc');
 u.search=new URLSearchParams({query:queries[league],mode:'ArtList',format:'json',maxrecords:'50',timespan:'3days',sort:'DateDesc'});
 const r=await fetch(u,{signal:AbortSignal.timeout(15000)});
 if(r.status===429){const delay=retryDelay(r.headers.get('retry-after'),Date.now());blockedUntil=Date.now()+delay;await cacheWrite(edge,cooldownKey,{until:blockedUntil},delay/1000);throw Error('Provider rate limit cooldown')}
 if(!r.ok)throw Error('News index HTTP '+r.status);
 const links=normalize(await r.json()),d={links,at:Date.now(),stale:false};cache.set(league,d);await cacheWrite(edge,key,d,86400);return d;
 })();
 pending.set(league,task);
 }
 try{return reply(await task)}catch(e){return fallback(String(e.message).slice(0,150),Math.max(0,blockedUntil-Date.now()))}finally{if(pending.get(league)===task)pending.delete(league)}
}
