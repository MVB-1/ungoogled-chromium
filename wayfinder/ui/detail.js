import { $,all,element as el,call,toast,names } from './client.js';
import { icon } from './icons.js';

const format=ms=>new Date(ms).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const finish=['cancelled','complete'];
function button(label,click,cls='outline') {
  const b=el('button',label,cls);
  b.addEventListener('click',async()=>{
    b.disabled=true;
    try { await click(); } catch(err) { toast(err.message); }
    finally { b.disabled=false; }
  });
  return b;
}
export function markdown(task) {
  return ['# '+task.goal,'',task.demo?'Offline scripted demo':'Wayfinder · '+names[task.state],'',
    task.answer || task.memory || 'No result yet.','',
    ...(task.warnings||[]).map(w=>'Review note — '+w),
    ...(task.change?['## Text comparison','','Earlier text',task.change.removed,'','Updated text',task.change.added,'']:[]),
    '## Sources','',
    ...task.sources.map(s=>'['+s.id+'] '+s.title+' — '+(task.demo?'sample page':s.url)+' ('+format(s.time)+')'),
    '', '## Activity','',...task.events.map(e=>'- '+format(e.time)+' · '+e.text)].join('\n');
}
function download(t) {
  const a=el('a');
  a.href=URL.createObjectURL(new Blob([markdown(t)],{type:'text/markdown;charset=utf-8'}));
  a.download='Wayfinder-'+t.id.slice(0,8)+'.md';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
function output(t) {
  if (!t.answer && !t.memory) {
    $('body').append(el('p',finish.includes(t.state)?'No result saved.':'The answer or draft will appear here. Check Activity to see progress.'));
    return;
  }
  const content=t.answer || t.memory;
  const box=el('div',null,'output'), row=el('div',null,'row');
  const copy=button('Copy',async()=>{await navigator.clipboard.writeText(content);toast('Copied to clipboard.');},'subtle');
  copy.prepend(iconWrap('copy'));
  row.append(el('b',t.answer?'Local result':'Working notes'),copy);
  const prose=el('div',null,'prose');
  for (const part of content.split(/(\[\d{1,6}\])/)) {
    const source=/^\[\d+\]$/.test(part) && t.sources.find(s=>s.id===Number(part.slice(1,-1)));
    if (source) {
      const link=button(part,()=>showSource(t,source),'citation');
      link.title=source.title;
      prose.append(link);
    } else prose.append(part);
  }
  box.append(row,prose);
  $('body').append(box);
  for (const note of t.warnings||[]) $('body').append(el('div',note,'hint'));
  if (t.sources.length) $('body').append(el('p','Verify citations against the '+t.sources.length+' saved source'+(t.sources.length===1?'':'s')+'.'));
}
async function showSource(t,s) {
  const data=await call('source',{id:t.id,source:s.id});
  $('sourceTitle').textContent=data.title;
  $('sourceCopy').textContent=data.text;
  $('sourceText').showModal();
  $('sourceText').scrollTop=0;
}
function sources(t) {
  if (!t.sources.length) $('body').append(el('p','No pages have been read yet.'));
  if (t.change) {
    const box=el('section',null,'source');
    box.append(el('h3','Text comparison'));
    if (t.change.removed) box.append(el('div','Earlier · '+format(t.change.before)+'\n'+t.change.removed,'comparison'));
    if (t.change.added) box.append(el('div','Updated · '+format(t.change.after)+'\n'+t.change.added,'comparison added'));
    $('body').append(box);
  }
  for (const s of t.sources) {
    const card=el('article',null,'source');
    card.append(el('h3','['+s.id+'] '+s.title));
    if (!t.demo) {
      const anchor=el('a',new URL(s.url).hostname+' ↗');
      anchor.href=s.url;anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.title=s.url;
      card.append(anchor);
    } else card.append(el('small','Sample page'));
    card.append(el('small','  ·  '+format(s.time)),el('p',s.excerpt));
    card.append(button('Read saved text',()=>showSource(t,s),'subtle'));
    $('body').append(card);
  }
}
function iconWrap(name) { const i=el('i');i.append(icon(name));return i; }

export function detailRenderer(change) {
  let previous,tab,signature;
  function display(t) {
    if (!t) {previous=null;signature='';return;}
    if (t.id!==previous?.id || (t.state==='complete' && previous.state!==t.state))
      tab=t.answer?'result':'activity';
    const next=[t.id,t.updated,t.state,t.steps,tab].join('|');
    if (next===signature) return;
    previous=t;
    signature=next;
    document.title=t.goal.slice(0,55)+' · Wayfinder';
    $('taskTitle').textContent=t.goal;
    $('taskStatus').replaceChildren(el('span',null,'dot '+t.state),el('span',(t.demo?'Scripted demo · ':'')+names[t.state]));
    const metrics=[t.steps+' / '+t.limit+' steps',t.count+' source'+(t.count===1?'':'s'),finish.includes(t.state)?'Ended '+format(t.updated):'Until '+format(t.deadline)];
    if (t.watch) metrics.push('Monitor · every '+t.watch+' min');
    if (['waiting','retrying'].includes(t.state)) metrics.push('Next '+format(t.next));
    $('metrics').replaceChildren(...metrics.map(m=>el('span',m)));
    const action=(command,note)=>change({id:t.id,command,note,reviewId:t.review?.id});
    const controls=$('actions');
    controls.replaceChildren();
    if (['queued','running','waiting','retrying'].includes(t.state)) controls.append(button('Pause',()=>action('pause')));
    if (['paused','failed','limited','waiting','retrying'].includes(t.state)) {
      const label=t.state==='limited'?'Extend by 120 steps · at least 24 h':t.state==='waiting'?'Check now':t.state==='retrying'?'Retry now':'Resume';
      controls.append(button(label,()=>action('resume'),'primary'));
    }
    if (!finish.includes(t.state)) controls.append(button('Cancel task',()=>{
      if (confirm('Stop this task? Its history will be kept.')) return action('cancel');
    },'subtle'));
    $('trash').hidden=!finish.includes(t.state) && t.state!=='paused';
    $('trash').onclick=()=>{if(confirm('Permanently remove this task, its saved pages and the result?')) action('remove').catch(err=>toast(err.message));};
    $('export').onclick=()=>download(t);
    $('review').replaceChildren();
    if (t.review) {
      const row=el('div',null,'row');
      $('review').append(el('p',t.review.message));
      if (t.review.type==='search') {
        $('review').append(el('pre',t.review.query));
        row.append(button('Allow once',()=>action('approve'),'primary'),button('Decline',()=>action('decline')));
      } else {
        const note=el('textarea');
        note.placeholder='Give the agent new instructions or paste public text…';
        note.maxLength=1500;
        $('review').append(el('small','Complete external steps yourself. Wayfinder cannot post, purchase, or submit forms.'),note);
        row.append(button('Resume with reply',()=>action('respond',note.value),'primary'));
      }
      $('review').append(row);
    }
    if (t.state==='failed' || t.state==='limited') $('review').append(el('span',t.events.at(-1).text));
    all('[data-tab]').forEach(b=>{
      b.classList.toggle('selected',b.dataset.tab===tab);
      b.setAttribute('aria-pressed',b.dataset.tab===tab);
      b.onclick=()=>{tab=b.dataset.tab;display(t);};
    });
    $('body').replaceChildren();
    if (tab==='result') output(t);
    if (tab==='sources') sources(t);
    if (tab==='activity') {
      for (const e of [...t.events].reverse()) {
        const entry=el('div',null,'record '+e.kind);
        const time=el('time',new Date(e.time).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}));
        time.title=format(e.time);
        entry.append(time,iconWrap(e.kind),el('span',e.text));
        $('body').append(entry);
      }
    }
  }
  return display;
}
