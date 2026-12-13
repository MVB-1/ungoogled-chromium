import './live-worker.mjs';

chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
// A cold browser can begin navigating before the unpacked panel is registered.
// Retry only the launcher's own marked tab after registration.
async function finishLaunch() {
  const target=chrome.runtime.getURL('index.html#launch');
  for (const tab of await chrome.tabs.query({})) {
    if (tab.url===target || tab.pendingUrl===target)
      await chrome.tabs.update(tab.id,{url:chrome.runtime.getURL('index.html')});
  }
}
chrome.runtime.onStartup.addListener(finishLaunch);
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
