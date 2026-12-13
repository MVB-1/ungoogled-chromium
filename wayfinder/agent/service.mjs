import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { settings, listModels, livePlan, testVision } from './model.mjs';
import { Blocked, Retry } from './web.mjs';
import { Reader } from './reader.mjs';
import { Store } from './store.mjs';
import { Runner } from './runner.mjs';

export const origin = 'chrome-extension://lekjpehhdeklcnjmaaidjbigjahgfcad';
// Seed only a new Wayfinder profile. Never overwrite an existing preference
// file or undo a user's choice to unpin the action.
export function seedButton(data) {
  const profile=join(data,'Browser','Default');
  const prefs=join(profile,'Preferences');
  if (existsSync(prefs)) return;
  mkdirSync(profile,{recursive:true});
  writeFileSync(prefs,JSON.stringify({extensions:{pinned_extensions:[new URL(origin).hostname]}}),{flag:'wx'});
}
export function flags(data,native=false) {
  const panel = join(data,'Panel');
  return ['--user-data-dir='+join(data,'Browser'), '--no-first-run','--no-default-browser-check',
    // Force a fresh composited surface for a tab-scoped screenshot. On
    // Windows the old path stalls when a tab or its window is hidden.
    '--enable-features=CDPScreenshotNewSurface',
    '--load-extension='+panel, ...(native ? ['--wayfinder'] : ['--custom-ntp='+origin+'/index.html']),
    '--new-window',origin+'/index.html#launch'];
}

function summarize(task, detail) {
  const {id,goal,state,created,updated,steps,limit,deadline,next,demo} = task;
  const result = {id,goal,state,created,updated,steps,limit,deadline,next,demo,watch:task.watch,count:task.sources.length};
  if (!detail) return result;
  return {...result,events:task.events,review:task.review,answer:task.answer,memory:task.memory,change:task.change,warnings:task.warnings,
    sources:task.sources.map(({id,url,title,time,text})=>({id,url,title,time,excerpt:text.slice(0,480)}))};
}
function sessionKey(req,runner,config) {
  if (typeof req.key === 'string' && req.key.length<=2048 && !/[^\x20-\x7e]/.test(req.key))
    return req.key.trim();
  if (req.key !== undefined) throw new Blocked('Check the API key.');
  return config.base === runner.store.config.base ? runner.key : '';
}
export async function dispatch(runner, req, signal) {
  const store = runner.store;
  switch (req.op) {
    case 'connection': return {config:store.config};
    case 'tabNotice': {
      if (!['tab-review','tab-paused','tab-done'].includes(req.kind)) throw new Blocked('Invalid tab status.');
      runner.notify?.(req.kind);
      return {};
    }
    case 'live': return livePlan(store.config,runner.key,req.input,signal);
    case 'testVision': {
      const config=settings(req.config);
      return testVision(config,sessionKey(req,runner,config),req.image,signal);
    }
    case 'status': {
      const tasks = [...store.tasks.values()].sort((a,b)=>b.created-a.created);
      const item = store.tasks.get(req.id);
      return {tasks:tasks.map(t=>summarize(t,false)),selected:item && summarize(item,true),
        config:store.config,hasKey:!!runner.key};
    }
    case 'source': {
      const task = store.tasks.get(req.id);
      const page = task?.sources.find(p=>p.id===req.source);
      if (!page) throw new Blocked('Source not found.');
      return {text:page.text,title:page.title};
    }
    case 'create': return {id:runner.create(req)};
    case 'control': runner.control(req); return {};
    case 'models': {
      const config = settings(req.config);
      return {models:await listModels(config,sessionKey(req,runner,config))};
    }
    case 'configure': {
      const config = settings(req.config);
      if (!config.model) throw new Blocked('Choose or type a model ID.');
      const key = sessionKey(req,runner,config);
      store.configure(config);
      runner.key=key;
      return {config};
    }
    default: throw new Blocked('Unknown command.');
  }
}

export async function bridge(runner) {
  const token = randomBytes(32).toString('hex');
  const server = createServer({requestTimeout:10000,headersTimeout:5000}, async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json');
    res.setHeader('X-Content-Type-Options','nosniff');
    function reply(code,data) {res.writeHead(code);res.end(JSON.stringify(data));}
    if (req.headers.host !== '127.0.0.1:'+server.address().port || req.url!=='/v1/agent' ||
        req.method!=='POST' || req.headers.origin!==origin ||
        req.headers['x-wayfinder']!==token || req.headers['content-type']!=='application/json') {
      reply(403,{error:'Denied.'});return;
    }
    try {
      let payload = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        payload += part;
        if (payload.length>2500000) throw new Blocked('Request too large.');
      }
      const data=JSON.parse(payload);
      if (payload.length>64000 && data.op!=='testVision' && !(data.op==='live' && data.input?.mode==='vision'))
        throw new Blocked('Request too large.');
      const abort=new AbortController();
      res.once('close',()=>abort.abort());
      reply(200,await dispatch(runner,data,abort.signal));
    } catch (error) {
      reply(error instanceof Retry?503:400,{error:error instanceof Blocked || error instanceof Retry ? error.message : 'Could not complete that request.'});
    }
  });
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  return {port:server.address().port,token,server};
}

export async function boot(root,data,notify) {
  const panel = join(data,'Panel');
  mkdirSync(data,{recursive:true});
  seedButton(data);
  cpSync(join(root,'UI'),panel,{recursive:true});
  const binary = join(root,'Engine','chrome.exe');
  const store = new Store(join(data,'tasks.sqlite'));
  const runner = new Runner(store,new Reader(binary,join(data,'Reader')),{notify});
  const {port,token,server} = await bridge(runner);
  writeFileSync(join(panel,'bridge.json'),JSON.stringify({port,token}));
  runner.start();
  return {runner,binary,stop() {
    runner.stop();
    server.close();
    server.closeAllConnections();
    store.close();
  }};
}
