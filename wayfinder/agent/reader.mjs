import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { publicURL, Blocked } from './web.mjs';

// Runs in a separate Chromium renderer. Input is always data, never executable code.
function extract(html, base, plain) {
  const compact = value => value.replace(/\s+/g,' ').trim();
  if (plain) return {title: new URL(base).hostname, text:html.slice(0,60000), links:[]};
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const refresh = doc.querySelector('meta[http-equiv="refresh" i]')?.content.match(/^\s*0\s*;\s*url\s*=\s*['"]?([^'"]+)['"]?\s*$/i);
  if (refresh) {
    try { return {refresh:new URL(refresh[1], base).href}; } catch {}
  }
  doc.querySelectorAll('script,style,iframe,template,object,embed,svg,noscript,[hidden],[aria-hidden="true"],input,textarea,button,select').forEach(n => n.remove());
  const title = compact(doc.title || doc.querySelector('h1')?.textContent || new URL(base).hostname).slice(0,180);
  const links = [], seen = new Set([base]);
  const main = doc.querySelector('main, [role="main"], article') || doc.body;
  for (const scope of main === doc.body ? [doc.body] : [main,doc.body]) {
    for (const a of scope.querySelectorAll('a[href]:not([download])')) {
      if (links.length >= 80) break;
      const label = compact(a.textContent || a.getAttribute('aria-label') || '').slice(0,120);
      const href = a.getAttribute('href');
      if (!label || !href || href.startsWith('#')) continue;
      try {
        let url = new URL(href, base);
        if (/(^|\.)duckduckgo\.com$/.test(url.hostname) && url.pathname === '/l/' && url.searchParams.has('uddg'))
          url = new URL(url.searchParams.get('uddg'));
        url.hash = '';
        if (url.protocol !== 'https:' || seen.has(url.href) || url.href.length > 2048) continue;
        seen.add(url.href);
        links.push({label, url:url.href});
      } catch {}
    }
  }
  for (const n of doc.querySelectorAll('br,hr,p,li,h1,h2,h3,h4,td,tr,section,div,article')) n.append('\n');
  const body = main.textContent.trim().length > 150 ? main : doc.body;
  const text = body.textContent.split('\n').map(compact).filter(Boolean).join('\n').slice(0,60000);
  return {title, text, links};
}

export class Pipe {
  pending = new Map();
  counter = 0;
  constructor(binary, flags) {
    this.process = spawn(binary, ['--remote-debugging-pipe',...flags], {
      stdio:['ignore','ignore','ignore','pipe','pipe'], windowsHide:true
    });
    const proc = this.process;
    const fail = () => {
      this.closed = true;
      for (const request of this.pending.values()) request.reject(new Error('Chromium reader stopped.'));
      this.pending.clear();
    };
    proc.on('error',fail).on('exit',fail);
    proc.stdio[3].on('error',fail);
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    proc.stdio[4].on('error',fail).on('data', chunk => {
      const records = (buffer + decoder.write(chunk)).split('\0');
      buffer = records.pop();
      for (const record of records) {
        const msg = JSON.parse(record);
        const req = this.pending.get(msg.id);
        if (!req) continue;
        this.pending.delete(msg.id);
        if (msg.error) req.reject(new Error(msg.error.message));
        else req.resolve(msg.result);
      }
    });
  }
  async send(method, params={}, sessionId) {
    if (this.closed) throw new Error('Chromium reader is closed.');
    const id = ++this.counter;
    let timer;
    try {
      return await new Promise((resolve,reject) => {
        timer = setTimeout(() => reject(new Error('Reader timeout.')), 20000);
        this.pending.set(id, {resolve,reject});
        this.process.stdio[3].write(JSON.stringify({id,method,params,sessionId}) + '\0');
      });
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }
  close() {
    if (this.closed) return;
    this.send('Browser.close').catch(()=>{});
    setTimeout(() => { if (!this.closed) this.process.kill(); },2500).unref();
  }
}

export class Reader {
  constructor(binary, profile) { this.binary = binary; this.profile = profile; }
  async parse(page) {
    clearTimeout(this.idle);
    if (!this.pipe || this.pipe.closed) {
      this.pipe = new Pipe(this.binary, ['--user-data-dir='+this.profile, '--headless', '--no-first-run',
        '--no-default-browser-check','--disable-extensions','--disable-background-networking',
        '--host-resolver-rules=MAP * ~NOTFOUND','about:blank']);
    }
    const browser = this.pipe;
    let targetId;
    try {
      ({targetId} = await browser.send('Target.createTarget',{url:'about:blank'}));
      const {sessionId} = await browser.send('Target.attachToTarget',{targetId,flatten:true});
      const call = (method,params) => browser.send(method,params,sessionId);
      await call('Network.enable');
      await call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
      await call('Network.setBlockedURLs',{urls:['*']});
      const {result} = await call('Runtime.evaluate',{expression:'globalThis'});
      const parsed = await call('Runtime.callFunctionOn',{
        objectId:result.objectId, functionDeclaration:extract.toString(),
        arguments:[page.html,page.url,!!page.plain].map(value=>({value})),returnByValue:true
      });
      const value = parsed.result.value;
      if (value?.refresh) return {refresh:publicURL(value.refresh)};
      if (!value?.text || /(?:verify you are human|captcha challenge|just a moment\.\.\.|bots use duckduckgo|enable javascript to continue)/i.test(value.title+' '+value.text.slice(0,450)))
        throw new Blocked('No readable public text. This page may require JavaScript or human verification.');
      value.links = value.links.filter(link => {
        try { link.url = publicURL(link.url); return true; } catch { return false; }
      }).slice(0,50);
      return {...value, url:page.url};
    } finally {
      if (targetId) await browser.send('Target.closeTarget',{targetId}).catch(()=>{});
      clearTimeout(this.idle);
      this.idle = setTimeout(()=>this.close(),90000);
      this.idle.unref();
    }
  }
  close() { clearTimeout(this.idle); this.pipe?.close(); this.pipe = null; }
}
