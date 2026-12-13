// Only the text the user just sent can grant permission to close a tab.
// A page, an earlier turn, a tool result and the model cannot add targets.
const ordinal=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth'];
const cardinal=['one','two','three','four','five','six','seven','eight','nine','ten'];
const normalize=text=>String(text??'').trim().toLowerCase().replace(/\s+/g,' ');
const polite=/^(?:please )?(?:(?:can|could|would|will) you |i(?:'d|’d| would) like you to |i want you to )?(?:please )?/;
const strip=text=>normalize(text).replace(polite,'').replace(/(?:,? please)?[.!?]*$/,'');
const ids=items=>items.map(t=>t.number);
const taskStart=/^(?:open|visit|go to|navigate|browse|click|expand|follow|find|check|compare|load|look|read|review|research|scan|search|summari[sz]e|tell me|give me|show me|use|get|extract|when (?:you(?:'re|’re| are) )?done|after (?:reading|checking|opening|reviewing))\b/;

export function closeRequest(goal) {
  const text=strip(goal);
  if (/\b(?:not|[a-z]+n['’]t|never|avoid|without|if|unless|no need|instead of|whether|except|but|how to|what happens|steps to)\b/.test(text)) return;
  const match=text.match(/(?:^|(?:[,;.]| and| then) (?:and )?(?:then )?(?:please )?)close (.+)$/);
  if (!match) return;
  const direct=match.index===0;
  if (!direct && (!taskStart.test(text) || /["“”‘’\u0060]/.test(text.slice(0,match.index).replace(/['’]re\b/g,'')))) return;
  let target=match[1].replace(/^(?:the |my )/,'').replace(/ (?:when (?:you are |you['’]re )?(?:done|finished)|afterwards|at the end|for me)$/,'');
  const taskScope=/\btask tabs?\b/.test(target);
  const windowScope=target.endsWith(' in this window') || /\bbrowser tabs?\b/.test(target);
  if (windowScope && (!direct || taskScope)) return;
  target=target.replace(/ in this window$/,'').replace(/\b(?:task|browser) (tabs?)\b/,'$1');
  const count=target.match(/^tab (?:number )?(\w+)$/);
  if (count && cardinal.includes(count[1])) target='tab '+(cardinal.indexOf(count[1])+1);
  if (target==='it') target=!direct && requestsNewTab(text)?'new tab':'that tab';
  if (!/\btabs?\b/.test(target)) return;
  return {target,direct,windowScope,taskScope};
}

export function useWindowPositions(request,hasGroup) {
  if (request.windowScope) return true;
  if (request.taskScope || hasGroup) return false;
  // "This tab" and tabs opened by the agent always refer to the task.
  if (/^(?:(?:this|current|active|that|original|new|newest|last opened|newly opened|just opened) )?tab$/.test(request.target)) return false;
  return !/(?:opened|new tabs)$/.test(request.target);
}

export function closeNumbers(request,tabs,startNumber,lastNumber=startNumber) {
  if (!request) return [];
  const {target}=request;
  if (/^(?:(?:this|current|active) )?tab$/.test(target)) return ids(tabs.filter(t=>t.number===startNumber));
  if (target==='that tab') return ids(tabs.filter(t=>t.number===lastNumber));
  if (/^(?:all |all the )?(?:new tabs|tabs (?:you|the agent) (?:just )?opened)$/.test(target)) return ids(tabs.filter(t=>t.opened));
  if (/^(?:new|newest|last opened|newly opened|just opened) tab$/.test(target) || /^(?:last )?tab (?:you|the agent) (?:just )?opened$/.test(target))
    return ids(tabs.filter(t=>t.opened).slice(-1));
  if (target==='original tab') return ids(tabs.filter(t=>!t.opened).slice(0,1));
  if (target==='last tab') return ids(tabs.slice(-1));
  if (target==='other tab') return tabs.length===2?ids(tabs.filter(t=>t.number!==startNumber)):[];
  if (/^(?:all )?(?:the )?other tabs$/.test(target)) return ids(tabs.filter(t=>t.number!==startNumber));
  if (target==='both tabs') return tabs.length===2?ids(tabs):[];
  if (/^all (?:the )?tabs$/.test(target)) return ids(tabs);
  const nth=target.match(/^(\w+) tab$/);
  if (nth && ordinal.includes(nth[1])) return ids(tabs.slice(ordinal.indexOf(nth[1]),ordinal.indexOf(nth[1])+1));
  const list=target.match(/^tabs? (?:number )?(#?\d+(?:(?:, ?| and |, and )(?:tab )?#?\d+)*)$/);
  if (list) {
    const wanted=[...new Set(list[1].match(/\d+/g).map(Number))];
    return wanted.every(n=>tabs.some(t=>t.number===n))?wanted:[];
  }
  const named=target.match(/^(?:tab (?:for |named |titled |with )?(.+)|(.+) tab)$/);
  const name=(named?.[1]||named?.[2]||'').replace(/^["“]|["”]$/g,'');
  if (!name || /^(?:all|a|any|some|another|one|other|next|previous|[0-9]+)$/.test(name)) return [];
  const matches=tabs.filter(t=>{
    const host=new URL(t.origin).hostname.toLowerCase().replace(/^www\./,'');
    return name.replace(/^www\./,'')===host || name===host.split('.')[0] || name===normalize(t.title);
  });
  return matches.length===1?ids(matches):[];
}

export function requestsNewTab(goal) {
  return /\b(?:(?:in|into|as) |open )(?:(?:a |another |its own )?(?:new |separate )|another |its own )tab\b/i.test(goal) &&
    !/\b(?:do not|don't|don’t|never|without|avoid) (?:open|use|using|opening)\b/i.test(goal);
}
