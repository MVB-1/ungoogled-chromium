let bridge;
export async function call(op, input={}) {
  if (!bridge) {
    const response = await fetch(chrome.runtime.getURL('bridge.json'),{cache:'no-store'});
    bridge=await response.json();
  }
  let response;
  try {
    response=await fetch('http://127.0.0.1:'+bridge.port+'/v1/agent',{
      method:'POST',headers:{'Content-Type':'application/json','X-Wayfinder':bridge.token},
      body:JSON.stringify({...input,op}),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)
    });
  } catch {
    bridge=null;
    throw new Error('Agent unavailable. Reopen Wayfinder.exe to reconnect.');
  }
  if (response.status===403) bridge=null;
  const data=await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
export const $=id=>document.getElementById(id);
export const all=selector=>[...document.querySelectorAll(selector)];
export function element(tag,txt,cls) {
  const el=document.createElement(tag);
  if (txt!=null) el.textContent=txt;
  if (cls) el.className=cls;
  return el;
}
let timer;
export function toast(message) {
  clearTimeout(timer);
  $('toast').textContent=message;
  $('toast').hidden=false;
  timer=setTimeout(()=>$('toast').hidden=true,4200);
}
export const names={running:'Working',queued:'Queued',waiting:'Waiting',retrying:'Retrying',
  paused:'Paused',cancelled:'Cancelled',failed:'Needs attention',limited:'Limit reached',review:'Your review',complete:'Completed'};
