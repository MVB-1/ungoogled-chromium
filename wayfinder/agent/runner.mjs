import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Blocked, Retry, publicURL, readPage, searchURL } from './web.mjs';
import { partSize, plan } from './model.mjs';
import { firstRequest, requestedSite } from '../ui/sites.mjs';

const due = new Set(['queued','running','waiting','retrying']);
const end = new Set(['cancelled','complete']);
const clean = (s,size=4000) => typeof s === 'string' ? s.trim().slice(0,size) : '';
const clamp = (x,low,high,fallback) => Math.max(low,Math.min(high,Math.round(Number(x)||fallback)));
const demoSite = 'https://wayfinder.example/';
const fixtures = {
  [demoSite]:'<title>Field notes · Ferry guide</title><main>The island ferry departs Harbor Point at 9 am and 3 pm on Saturdays. Board 15 minutes early. <a href="/fares">Fares &amp; tickets</a></main>',
  [demoSite+'fares']:'<title>Fares &amp; tickets</title><main>Return tickets are $12 per adult. Bicycles travel free.</main>'
};

function event(t, text, kind='activity') {
  t.events.push({time:Date.now(),text:clean(text,600),kind});
  t.events = t.events.slice(-200);
}
function review(t, message, type='manual', query='') {
  t.state = 'review';
  t.review = {type, message:clean(message,1400), query, id:randomUUID()};
  event(t, message,'review');
}
function difference(oldText,newText) {
  const before=oldText.split('\n'), after=newText.split('\n');
  const oldLines=new Set(before), newLines=new Set(after);
  const removed=before.filter(line=>!newLines.has(line)).join('\n').slice(0,2000);
  const added=after.filter(line=>!oldLines.has(line)).join('\n').slice(0,2000);
  if (removed || added) return {removed,added};
  let at=0;
  while (at<oldText.length && oldText[at]===newText[at]) at++;
  return {removed:oldText.slice(at,at+800),added:newText.slice(at,at+800)};
}
// These are review hints, never an assertion that a claim is supported.
export function citationWarnings(answer,sources) {
  if (!sources.length || !answer) return [];
  const ids=new Set(Array.from(answer.matchAll(/\[(\d{1,6})\]/g),m=>Number(m[1])));
  if (!ids.size) return ['No numbered sources were cited. Check the saved pages before using this result.'];
  const words=s=>new Set(s.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu) || []);
  const response=words(answer);
  const warnings=[];
  for (const id of ids) {
    const source=sources.find(s=>s.id===id);
    if (!source) warnings.push('['+id+'] does not match a saved source.');
    else if (response.size>=5) {
      const text=words(source.title+' '+source.text);
      if (![...response].some(word=>text.has(word)))
        warnings.push('Check source ['+id+']. No words of five or more characters match this result.');
    }
    if (warnings.length>=5) break;
  }
  return warnings;
}
function submit(task, a) {
  const page = task.sources.find(s=>s.id===task.current);
  const memory = clean(a.memory);
  if (memory) task.memory = memory;
  task.feedback = '';
  switch (a.action) {
    case 'finish':
      if (!clean(a.answer)) throw new Retry('The model did not include a final answer.');
      task.answer = clean(a.answer,32000);
      task.warnings = citationWarnings(task.answer,task.sources);
      if (task.warnings.length) event(task,task.warnings.join(' '),'warning');
      task.state = 'complete';
      event(task,'Saved the result locally.','done');
      break;
    case 'open': {
      const requested=requestedSite(task.goal,a.site??a.url);
      if (!requested) throw new Retry('Choose a public site named in the goal, or follow a numbered link.');
      const url=publicURL(requested);
      if (task.sources.some(s=>s.requested===url || s.url===url)) throw new Retry('Already opened this page. Use read or finish.');
      task.pending.push(url);
      event(task,'Opening '+new URL(url).host+'.');
      break;
    }
    case 'follow': {
      const link = Number.isInteger(a.link) && a.link>0 && a.link<=30 && page?.links[a.link-1];
      if (!link) throw new Retry('Choose a link number from the current source.');
      const url = publicURL(link.url);
      if (task.sources.some(s=>s.requested===url || s.url===url)) throw new Retry('Already visited that link. Use read or finish.');
      task.pending.push(url);
      event(task,'Following “'+link.label+'”.');
      break;
    }
    case 'read': {
      const source = task.sources.find(s=>s.id===a.source);
      const part = a.part ?? 1;
      if (!source || !Number.isInteger(part) || part<1 || part>Math.ceil(source.text.length/partSize))
        throw new Retry('That source or part does not exist.');
      if (source.id === task.current && task.part === part) throw new Retry('Already on this part. Use a different action.');
      task.current = source.id;
      task.part = part;
      event(task,'Reading source ['+source.id+'], part '+part+'.');
      break;
    }
    case 'wait': {
      if (!task.seeds.length || task.change) throw new Retry('No starting pages to recheck. Finish with existing sources.');
      const minutes = clamp(a.minutes,1,1440,15);
      task.next = Date.now() + minutes*60000;
      task.pending = [...task.seeds];
      task.state = 'waiting';
      event(task,'Rechecking the starting pages in '+minutes+' min.','wait');
      break;
    }
    case 'search':
      searchURL(a.query);
      review(task,'Send this exact query to DuckDuckGo once?', 'search',a.query.trim());
      break;
    case 'handoff':
      task.answer = clean(a.answer,32000) || task.answer;
      review(task,clean(a.reason) || 'This step needs your help. No external action was taken.');
      break;
    default:
      review(task,'The model requested an unsupported action. No external action was taken.','manual');
  }
}

export class Runner {
  constructor(store,reader,{planner=plan,download=readPage,notify=()=>{}}={}) {
    Object.assign(this,{store,reader,planner,download,notify});
    this.key = '';
    for (const task of store.tasks.values()) {
      if (task.state==='running') {
        task.state='queued';
        event(task,'Recovered from the last checkpoint.');
        this.save(task);
      }
    }
  }
  start() {
    this.timer = setInterval(()=>this.tick().catch(err=>{console.error(err);process.exitCode=1;this.fatal?.();}),500);
  }
  stop() {
    clearInterval(this.timer);
    this.active?.abort.abort();
    this.reader.close();
  }
  save(t) {
    t.updated = Date.now();
    this.store.save(t);
  }
  create({goal,urls=[],query='',limit,hours,demo=false,watch=0}) {
    if (this.store.tasks.size>=100) throw new Blocked('You have 100 tasks. Remove old tasks to make room.');
    if (demo) {
      goal = 'Plan a Saturday ferry trip for two adults and one bicycle.';
      urls = [demoSite];
      query = '';
      watch = 0;
    }
    if (!clean(goal)) throw new Blocked('Enter a task first.');
    if (!demo && !this.store.config.model) throw new Blocked('Connect a model before starting a task.');
    if (!Array.isArray(urls) || urls.length>8) throw new Blocked('Use up to eight starting pages.');
    const seeds = [...new Set(urls.map(publicURL))];
    if (!seeds.length && !query && !demo) {
      const initial=firstRequest(goal);
      if (initial?.startsWith('https://')) seeds.push(publicURL(initial));
    }
    if (watch && (seeds.length!==1 || query)) throw new Blocked('For monitoring, provide exactly one starting page and no search.');
    const pending = [...seeds];
    if (query) {
      searchURL(query);
      pending.push({query:query.trim()});
    }
    const now = Date.now();
    const task = {id:randomUUID(), goal:clean(goal), demo:!!demo, state:'queued',
      created:now, next:now, deadline:now+clamp(hours,1,720,24)*3600000,
      limit:clamp(limit,3,10000,120), steps:0, errors:0, current:0, part:1, seeds,
      watch:watch ? clamp(watch,1,1440,15) : 0,
      pending, sources:[], events:[], answer:'', feedback:'', memory:'', review:null};
    event(task,demo?'Offline demo · scripted actions, sample pages.':'Task created. Drafts and results stay local.');
    this.save(task);
    return task.id;
  }
  control({id, command, reviewId, note}) {
    const t = this.store.tasks.get(id);
    if (!t) throw new Blocked('Task no longer exists.');
    if (command==='remove' && (end.has(t.state)||t.state==='paused')) {
      this.store.remove(id);
      return;
    }
    if (end.has(t.state)) throw new Blocked('Task already ended.');
    if (command==='cancel') {
      t.state='cancelled';
      t.review=null;
      event(t,'Cancelled.');
    } else if (command==='pause' && due.has(t.state)) {
      t.state='paused';
      event(t,'Paused by you.');
    } else if (command==='resume' && ['paused','failed','waiting','retrying','limited'].includes(t.state)) {
      if (t.state==='limited') {
        t.limit += 120;
        t.deadline = Math.max(t.deadline, Date.now()+86400000);
      }
      t.state='queued';
      t.errors=0;
      t.next=Date.now();
      event(t,'Resumed by you.');
    } else if (t.state==='review' && t.review?.id===reviewId) {
      if (command==='approve' && t.review.type==='search') {
        t.pending.push({query:t.review.query});
        t.feedback='User authorized that one search.';
        event(t,'You approved one search.');
      } else if (command==='decline' && t.review.type==='search') {
        t.feedback='The user declined the search. Finish using available material.';
        event(t,'You declined the search.');
      } else if (command==='respond' && t.review.type==='manual' && clean(note)) {
        t.feedback='User follow-up: '+clean(note,1500);
        event(t,'Received your follow-up.');
      } else throw new Blocked('Invalid review response.');
      t.review=null;
      t.state='queued';
      t.next=Date.now();
      t.errors=0;
    } else throw new Blocked('Task status changed. Check the latest activity.');
    this.save(t);
    if (this.active?.id===id) this.active.abort.abort();
  }
  async load(t, signal) {
    const requested = t.pending[0];
    let url=requested, page;
    for (let redirects=0; redirects<4; redirects++) {
      signal.throwIfAborted();
      if (t.demo && !Object.hasOwn(fixtures,url)) throw new Blocked('Unknown demo page.');
      const data = t.demo ? {html:fixtures[url],url} : await this.download(url,signal);
      signal.throwIfAborted();
      page = await this.reader.parse(data);
      if (!page.refresh) break;
      url = publicURL(page.refresh);
    }
    if (page.refresh) throw new Blocked('Too many page refreshes.');
    const previous = t.sources.find(s=>s.requested===requested || s.url===page.url);
    if (!previous && t.sources.length>=32) throw new Blocked('Reached 32 sources. Finish with the collected evidence.');
    const id = previous?.id ?? t.sources.length+1;
    const updated = {...page,requested,id,time:Date.now()};
    t.sources[id-1] = updated;
    t.current = id;
    t.part = 1;
    t.pending.shift();
    const change = !previous ? 'Read' : previous.text === page.text ? 'No change in' : 'Updated';
    event(t,change+' ['+id+'] '+page.title,'source');
    t.feedback=change+' source ['+id+'].';
    if (t.watch && !t.change && requested===t.seeds[0]) {
      if (!previous || previous.text===page.text) {
        t.state='waiting';
        t.next=Date.now()+t.watch*60000;
        t.pending.push(requested);
        event(t,'Next text comparison in '+t.watch+' min.','wait');
      } else {
        t.change={...difference(previous.text,page.text),before:previous.time,after:updated.time};
        t.feedback='A text change was detected. Report it now using the comparison. Do not wait again.';
        event(t,'Detected a change. Preparing a report.','done');
      }
    }
  }
  async step(t,signal) {
    if (t.demo) await delay(750,null,{signal});
    if (t.pending.length) {
      try { await this.load(t,signal); }
      catch (err) {
        if (!(err instanceof Blocked)) throw err;
        const host = new URL(t.pending.shift()).hostname;
        t.feedback = 'Could not read '+host+'. '+err.message;
        event(t,t.feedback,'warning');
        if (!t.sources.length && !t.pending.length && !t.demo) {
          review(t,t.feedback+' Add public text in your reply or cancel this task.');
        }
      }
      return;
    }
    let a;
    if (t.demo) a = t.sources.length===1 ? {action:'follow', link:1} :
      {action:'finish',answer:'Take the 9 am ferry from Harbor Point on Saturday. Arrive by 8:45 am so you have 15 minutes to board [1].\n\nTwo adult returns cost $24 in total. The bicycle travels free [2].'};
    else a = await this.planner(this.store.config,this.key,t,signal);
    signal.throwIfAborted();
    submit(t,a);
  }
  async tick() {
    const now = Date.now();
    for (const t of this.store.tasks.values()) {
      if (due.has(t.state) && t.deadline<=now) {
        if (this.active?.id===t.id) this.active.abort.abort();
        t.state='limited';
        event(t,'Time limit reached.','review');
        this.save(t);
        this.notify(t.state);
      }
    }
    if (this.active) return;
    const original = [...this.store.tasks.values()].filter(t=>due.has(t.state) && t.next<=now)
      .sort((a,b)=>a.next-b.next || a.updated-b.updated)[0];
    if (!original) return;
    if (original.inFlightSearch) {
      review(original,'A search was interrupted and may have already been sent. Send it again?', 'search',original.inFlightSearch);
      original.inFlightSearch=null;
      this.save(original);
      this.notify(original.state);
      return;
    }
    if (original.steps>=original.limit) {
      original.state='limited';
      event(original,'Step limit reached.','review');
      this.save(original);
      this.notify(original.state);
      return;
    }
    const abort = new AbortController();
    this.active = {id:original.id,abort};
    original.state='running';
    original.steps++;
    // Consume permission durably before a query can leave the machine.
    if (original.pending[0]?.query) original.inFlightSearch=original.pending.shift().query;
    this.save(original);
    // Commit an entire step or discard it. Pause/cancel never accepts a late model response.
    const t = structuredClone(original);
    const sending=t.inFlightSearch;
    if (sending) {
      t.pending.unshift(searchURL(sending));
      t.inFlightSearch=null;
    }
    try {
      try {
        await this.step(t,abort.signal);
        t.errors=0;
        if (t.state==='running') {t.state='queued'; t.next=Date.now()+700;}
      } catch (err) {
        if (abort.signal.aborted) return;
        t.errors++;
        const message = err instanceof Blocked || err instanceof Retry ? err.message :
          t.pending.length ? 'Could not load the page. Check the connection or URL.' : 'Unexpected local model failure.';
        t.feedback=message;
        if (sending) {
          if (t.pending[0]===searchURL(sending)) t.pending.shift();
          review(t,'The search failed and may already have been sent. Send it again?', 'search',sending);
        } else if (err instanceof Blocked || t.errors>=5) {
          t.state='failed';
          event(t,message,'warning');
        } else {
          t.state='retrying';
          const seconds = 5 * 2**(t.errors-1);
          t.next=Date.now()+seconds*1000;
          event(t,message+' Retrying in '+seconds+' s.','warning');
        }
      }
      if (abort.signal.aborted) return;
      this.save(t);
      if (!due.has(t.state)) this.notify(t.state);
    } finally { this.active=null; }
  }
}
