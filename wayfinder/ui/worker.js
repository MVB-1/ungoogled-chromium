import './live-worker.mjs';

chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
// Registration and the first tab can arrive in either order, especially
// when Chromium replaces an older worker during a profile upgrade.
const launchURL=chrome.runtime.getURL('index.html#launch');
function recoverTab(tab) {
  if (tab.url!==launchURL && tab.pendingUrl!==launchURL) return;
  if (tab.pendingUrl && tab.pendingUrl!==launchURL) return;
  chrome.tabs.update(tab.id,{url:chrome.runtime.getURL('index.html')}).catch(()=>{});
}
async function finishLaunch() {
  for (const tab of await chrome.tabs.query({url:chrome.runtime.getURL('index.html*')})) recoverTab(tab);
}
chrome.tabs.onCreated.addListener(recoverTab);
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  if (change.status==='complete' || change.url===launchURL) recoverTab(tab);
});
chrome.runtime.onStartup.addListener(finishLaunch);
// The old worker might have received the startup event. Recheck the
// launcher marker after the replacement module starts as well.
setTimeout(finishLaunch,400);
setTimeout(finishLaunch,1800);
chrome.runtime.onInstalled.addListener(()=>{
  finishLaunch();
  chrome.contextMenus.removeAll(()=>{
    chrome.contextMenus.create({id:'agent',title:'Open Wayfinder agent',contexts:['all'],documentUrlPatterns:['https://*/*','http://*/*']});
    chrome.contextMenus.create({id:'research',title:'Research this page in Wayfinder',contexts:['page'],documentUrlPatterns:['https://*/*']});
    chrome.contextMenus.create({id:'link',title:'Research this link in Wayfinder',contexts:['link'],targetUrlPatterns:['https://*/*']});
    chrome.contextMenus.create({id:'excerpt',title:'Summarize selection locally in Wayfinder',contexts:['selection']});
  });
});
chrome.contextMenus.onClicked.addListener(async (info,tab)=>{
  if (info.menuItemId==='agent') {
    await chrome.sidePanel.open({windowId:tab.windowId});
    return;
  }
  const url = info.menuItemId==='link' ? info.linkUrl : info.pageUrl;
  const key=crypto.randomUUID();
  const item=info.menuItemId==='excerpt' ? {excerpt:info.selectionText?.slice(0,3600)}
    : url?.startsWith('https://') ? {url:url.split('#')[0]} : null;
  if (!item) return;
  // Never embed selected text, page addresses or query strings in extension history.
  await chrome.storage.session.set({[key]:item});
  await chrome.tabs.create({url:chrome.runtime.getURL('index.html')+'#input='+key});
});
