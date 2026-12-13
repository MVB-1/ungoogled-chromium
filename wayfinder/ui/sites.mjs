// Site openings use a literal user address, a named public homepage or an
// observed link. A model cannot append paths, queries or page data to them.
export function usable(url) {
  try {
    const u=new URL(url);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password &&
      !['chromewebstore.google.com','chrome.google.com'].includes(u.hostname);
  } catch {return false;}
}

export function homeTab(url) {
  if (typeof url!=='string') return false;
  const path=url.split(/[?#]/)[0];
  return ['chrome://newtab/','chrome://new-tab-page/','about:blank'].includes(path) ||
    path===globalThis.chrome?.runtime?.getURL?.('index.html');
}
export const home='about:blank';
export const tabOrigin=url=>homeTab(url)?home:usable(url)?new URL(url).origin:null;

const privateHost=/(^|\.)(localhost|local|lan|internal|onion|home|arpa|localdomain)$/i;
const risky=/(?:^|[^a-z])(?:logout|log out|sign out|sign in|login|signin|signup|register|auth|authenticate|oauth2?|sso|password|passcode|secret|token|session|sid|jwt|access token|signature|api key|otp|unsubscribe|subscribe|delete|remove|checkout|pay|purchase|place order|buy|add to cart|add to bag|cancel|confirm|reset|accept|approve|reject|verify|transfer|activate|revoke|authorize|send|share|publish|upload|download|install|submit|redeem|invite|donate)(?:[^a-z]|$)/i;
const file=/\.(?:exe|msi|dmg|iso|crx|zip|rar|7z|tar|gz|apk|bat|cmd|ps1|reg|scr|jar|deb|rpm|pkg|torrent)$/i;
export function publicHost(name) {
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(name) && !privateHost.test(name);
}
export function browseAddress(url,origin='') {
  if (!usable(url) || url.length>4096 || /[\x00-\x1f\\]/.test(url)) return false;
  const u=new URL(url);
  if (u.origin!==origin && !publicHost(u.hostname)) return false;
  let path=u.pathname+u.search+u.hash;
  try {
    for (let i=0;i<3 && /%[a-f0-9]{2}/i.test(path);i++) path=decodeURIComponent(path);
  } catch {return false;}
  if (/[\x00-\x1f\\]|@[a-z0-9-]+\./i.test(path) || file.test(path.split(/[?#]/,1)[0])) return false;
  if (/[?&#](?:action|cmd|ticket|code|key|sig|credential|authkey|state|access_token|sessionid|email|password)=/i.test(path)) return false;
  return !risky.test(path.normalize('NFKC').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_+]/g,' '));
}

const urlInText=/(?:^|[\s([<"'“‘])((?:https?:\/\/)?(?:[a-z\d-]+\.)+[a-z]{2,63}(?::\d{1,5})?(?:[/?#][^\s<>"”’]*)?)(?=$|[\s,)>.\]!'’"”?:;])/gi;
export function sitesInGoal(goal) {
  const sites=[];
  for (const match of String(goal).matchAll(urlInText)) {
    const address=match[1].replace(/[.,;:!?'’"\])]+$/g,'');
    try {
      const url=new URL(/^https?:\/\//i.test(address)?address:'https://'+address).href;
      if (browseAddress(url) && !sites.includes(url)) sites.push(url);
    } catch {}
    if (sites.length===8) break;
  }
  return sites;
}

// A homepage inferred from a name is limited to the site the user named.
// Never turn an arbitrary word in a summary request into a domain name.
function namedInGoal(goal,brand) {
  const text=String(goal).trim().toLowerCase().replace(/\s+/g,' ');
  if (/^(?:the|this|that|my|our|your|all|any|more|another|new|page|web|website|site|link|tab|next|previous|first|last|some|other|search|home|here|there|and|for|from|how|what|where|with)$/.test(brand)) return false;
  if (/\b(?:not|[a-z]+n['’]t|never|avoid|without|unless|instead of)\b/.test(text)) return false;
  if (text===brand || text===brand+'.') return true;
  const mentions=/(?:^|[\s,])(?:open|go to|navigate to|visit|load|browse(?: to)?|look at|check|read|use|search|research|on|from|at|using|through|via|compare|and|then) (?:the )?(?:official )?(?:(?:site|website) (?:for )?)?([a-z0-9-]{2,48})\b/g;
  return Array.from(text.matchAll(mentions)).some(m=>m[1]===brand);
}

export function requestedSite(goal,choice) {
  const sites=sitesInGoal(goal);
  if (Number.isInteger(choice)) return sites[choice-1];
  if (typeof choice!=='string' || !choice || choice.length>4096 || /[\s\\]/.test(choice)) return;
  let u;
  try {u=new URL(/^https?:\/\//i.test(choice)?choice:'https://'+choice);}
  catch {return;}
  if (!browseAddress(u.href)) return;
  if (sites.includes(u.href)) return u.href;
  if (u.pathname!=='/' || u.protocol!=='https:' || u.search || u.hash || u.port || sites.length) return;
  const match=u.hostname.match(/^(?:(?:www|en)\.)?([a-z0-9-]{2,48})\.(?:com|org|net|gov|edu|info|io|ai|co|dev|app|co\.uk)$/i);
  if (!match) return;
  if (namedInGoal(goal,match[1])) return u.href;
}

export function firstRequest(goal) {
  const command=String(goal).trim().replace(/^(?:(?:can|could|would|will) you )?(?:please )?(?:(?:open|visit|load|navigate to|browse to|go to|look at|read|summarize|check|research) (?:the (?:site|website|page) )?(?:(?:a |another )?(?:new |separate )tab (?:for |to |with |at ))?)/i,'');
  const [address]=sitesInGoal(command);
  if (!address) return;
  const first=command.match(urlInText)?.[0];
  if (!first || !command.startsWith(first) || /^[\s([<"'“‘]/.test(first)) return;
  return sitesInGoal(first)[0]===address?address:undefined;
}

// Bind an agent-initiated change to the requested site. Normal HTTPS
// upgrades and a site's www redirect are allowed. An unrelated tab change
// must never automatically inherit the running task.
export function matchesVisit(requested,actual) {
  if (!requested || !browseAddress(actual,new URL(requested).origin)) return false;
  const a=new URL(requested), b=new URL(actual);
  return a.origin===b.origin || (a.hostname.replace(/^www\./,'')===b.hostname.replace(/^www\./,'') &&
    a.port===b.port && (a.protocol===b.protocol || b.protocol==='https:'));
}
