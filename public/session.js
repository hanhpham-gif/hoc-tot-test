let snapshot=null,checking=false,version='';
const nativeFetch=window.fetch.bind(window);
window.fetch=(input,options={})=>{const url=new URL(typeof input==='string'?input:input.url,location.href);if(url.origin===location.origin&&url.pathname.includes('/api/')&&version){const headers=new Headers(options.headers||{});headers.set('X-HT-Session',version);options={...options,headers};}return nativeFetch(input,options);};
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('hoctot-session'):null;
export async function session(){const r=await fetch('/auth/api/session',{cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error);version=d.session_version;return d;}
function clearPage(){document.body.replaceChildren();location.replace('/');}
export function announceLogout(){try{localStorage.setItem('hoctot-logout',String(Date.now()));}catch{}channel?.postMessage('logout');}
export async function signOut(){const r=await fetch('/auth/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});if(!r.ok)throw Error('Chưa đăng xuất được. Hãy thử lại.');announceLogout();clearPage();}
export async function watchSession(){
 snapshot=await session();
 const identity=d=>d.account?.id||d.legacy?.pc_token||'';
 const check=async()=>{if(checking||document.visibilityState==='hidden')return;checking=true;try{const d=await session();if(identity(snapshot)!==identity(d)||snapshot.signed_in!==d.signed_in)clearPage();}finally{checking=false;}};
 channel?.addEventListener('message',e=>{if(e.data==='logout')clearPage();});
 window.addEventListener('storage',e=>{if(e.key==='hoctot-logout')clearPage();});
 window.addEventListener('focus',check);window.addEventListener('pageshow',check);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')check().catch(()=>{});});
 setInterval(()=>check().catch(()=>{}),300000);
 return snapshot;
}
