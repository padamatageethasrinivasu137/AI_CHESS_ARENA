'use strict';
const channel='ai-chess-arena-v2';
function arenaUrl(raw){try{const u=new URL(raw);return u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)&&u.port==='8765'&&u.pathname==='/';}catch(_){return false;}}
function targetUrl(raw,player){
  const u=new URL(raw);
  const host=player==='ChatGPT'?'chatgpt.com':player==='Gemini'?'gemini.google.com':'';
  if(!host||u.protocol!=='https:'||u.hostname!==host||u.username||u.password)throw Error('Invalid chat URL.');
  if(player==='ChatGPT'&&!/^\/(?:g\/[^/]+\/)?c\/[^/]+\/?$/.test(u.pathname))throw Error('Save the existing ChatGPT conversation URL (chatgpt.com/c/…).');
  if(player==='Gemini'&&!/^\/(?:u\/\d+\/)?app\/[^/]+\/?$/.test(u.pathname))throw Error('Save the existing Gemini conversation URL (gemini.google.com/app/…).');
  u.hash='';u.search='';return u.href;
}
function canonical(raw){try{const u=new URL(raw);u.hash='';u.search='';return u.href.replace(/\/$/,'');}catch(_){return '';}}
async function listChats(){
  const tabs=await chrome.tabs.query({});
  const choices=[];
  for(const tab of tabs){
    for(const player of ['ChatGPT','Gemini']){
      try{
        const url=targetUrl(tab.url,player);
        if(!choices.some(c=>c.player===player&&canonical(c.url)===canonical(url)))
          choices.push({player,url});
      }catch(_){}
    }
  }
  return choices;
}
async function returnToArena(){
  const {arenaTab}=await chrome.storage.session.get('arenaTab');
  let tab;
  if(arenaTab!==undefined){try{const t=await chrome.tabs.get(arenaTab);if(arenaUrl(t.url))tab=t;}catch(_){}}
  if(!tab)tab=(await chrome.tabs.query({})).find(t=>arenaUrl(t.url));
  if(!tab)tab=await chrome.tabs.create({url:'http://127.0.0.1:8765/'});
  await chrome.windows.update(tab.windowId,{focused:true});
  await chrome.tabs.update(tab.id,{active:true});
}
chrome.action.onClicked.addListener(()=>returnToArena().catch(console.error));
chrome.commands.onCommand.addListener(name=>{if(name==='return-to-arena')returnToArena().catch(console.error);});
function fillComposer(prompt,player,target){
  // Only inspect editable message composers. No assistant output extraction.
  // Check the destination again inside the tab to avoid navigation races.
  const here=new URL(location.href), expected=new URL(target);
  if(here.origin!==expected.origin||here.pathname.replace(/\/$/,'')!==expected.pathname.replace(/\/$/,''))
    return {status:'wrong-page',reason:'The selected tab navigated away from its saved conversation.'};
  const editors='textarea, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"][contenteditable]';
  const specific=player==='ChatGPT'?[
    '#prompt-textarea',
    '[data-testid="composer-input"]',
    '[data-testid="prompt-textarea"]',
    '[data-testid="composer-text-input"]',
    'textarea[data-id="root"]',
    '[contenteditable][data-placeholder]',
    '[contenteditable][aria-label*="message" i]',
    'textarea[placeholder*="ask" i]',
    'textarea[placeholder*="message" i]'
  ]:[
    'rich-textarea [contenteditable]',
    '.ql-editor[contenteditable]',
    'rich-textarea textarea',
    'textarea[aria-label*="prompt" i]',
    '[contenteditable][aria-label*="prompt" i]',
    '[contenteditable][aria-label*="message" i]'
  ];
  const scopes=player==='ChatGPT'?[
    '[data-testid="composer"]','[data-testid*="composer" i]',
    '#thread-bottom-container','#composer-background','form'
  ]:['rich-textarea','[data-testid*="composer" i]','form'];
  const editable=e=>e instanceof HTMLTextAreaElement||e.isContentEditable;
  const visible=e=>{
    if(!editable(e)||e.disabled||e.readOnly||e.closest('[inert],[aria-hidden="true"]')||e.getAttribute('aria-disabled')==='true')return false;
    if(e.closest('[data-message-author-role], [role="dialog"], [role="search"]'))return false;
    const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return r.width>20&&r.height>10&&s.display!=='none'&&s.visibility!=='hidden';
  };
  const from=nodes=>[...new Set(nodes.flatMap(n=>[...(editable(n)?[n]:[]),...n.querySelectorAll(editors)]))].filter(visible);
  const normalize=s=>String(s??'').replace(/\r\n/g,'\n').replace(/[\u200B\uFEFF]/g,'').trim();
  const read=e=>normalize(e instanceof HTMLTextAreaElement?e.value:e.innerText);
  let el=null, mode='';
  for(const selector of specific){
    const found=from(Array.from(document.querySelectorAll(selector)));
    if(found.length===1){el=found[0];mode='specific';break;}
  }
  if(!el){
    for(const scope of scopes){
      const found=from(Array.from(document.querySelectorAll(scope)));
      if(found.length===1){el=found[0];mode='composer scope';break;}
    }
  }
  if(!el){
    // Fallback is restricted to an unambiguous visible message editor.
    const found=from(Array.from(document.querySelectorAll(editors))).filter(e=>{
      const r=e.getBoundingClientRect();
      const hint=[e.getAttribute('aria-label'),e.getAttribute('placeholder'),e.getAttribute('data-placeholder'),e.getAttribute('data-testid')].filter(Boolean).join(' ');
      return r.bottom>=innerHeight*0.55&&(/prompt|message|ask|chat|gemini|composer/i.test(hint)||e.getAttribute('role')==='textbox'||e.classList.contains('ProseMirror'));
    });
    if(found.length===1){el=found[0];mode='unique message editor';}
    else return {status:'wait',reason:found.length>1?'Multiple possible message composers; refusing to edit an ambiguous field.':'No visible editable message composer detected.'};
  }
  if(read(el)===normalize(prompt))return {status:'filled',mode:'already prepared'};
  if(read(el))return {status:'draft',reason:'Composer already contains a draft. Clear it yourself if you want to prepare a new turn.'};
  el.focus();
  if(el instanceof HTMLTextAreaElement){
    const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
    setter.call(el,prompt);
    el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:prompt}));
  }else{
    const selection=window.getSelection(),range=document.createRange();
    range.selectNodeContents(el);selection.removeAllRanges();selection.addRange(range);
    if(!document.execCommand('insertText',false,prompt)){
      return {status:'failed',reason:'The message composer rejected draft insertion. Paste manually.'};
    }
  }
  // Some editors represent line breaks as separate block nodes.
  if(read(el)!==normalize(prompt)&&read(el).replace(/\s+/g,' ')!==normalize(prompt).replace(/\s+/g,' '))
    return {status:'failed',reason:'Draft insertion could not be verified. Check the unsent composer manually.'};
  return {status:'filled',mode};
}
async function prepare(payload,sender){
  if(!payload||typeof payload.prompt!=='string'||payload.prompt.length>12000||!payload.prompt.startsWith('You are '+payload.player+', playing ')||!payload.prompt.includes('Response format:'))throw Error('Invalid arena prompt.');
  const url=targetUrl(payload.url,payload.player);
  await chrome.storage.session.set({arenaTab:sender.tab.id});
  let tab=(await chrome.tabs.query({})).find(t=>canonical(t.url)===canonical(url));
  if(!tab)tab=await chrome.tabs.create({url,active:true});
  await chrome.windows.update(tab.windowId,{focused:true});
  await chrome.tabs.update(tab.id,{active:true});
  let lastError='', lastReason='', matched=false;
  for(let i=0;i<28;i++){
    const current=await chrome.tabs.get(tab.id);
    if(canonical(current.url)===canonical(url)){
      matched=true;
      try{
        const [result]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:fillComposer,args:[payload.prompt,payload.player,url]});
        if(result.result?.status==='filled')return {filled:true,mode:result.result.mode};
        lastReason=result.result?.reason||'Composer detection returned no result.';
        if(['draft','failed','wrong-page'].includes(result.result?.status))return {filled:false,reason:result.result.reason};
      }catch(error){lastError=String(error.message||error);}
    }
    await new Promise(r=>setTimeout(r,500));
  }
  return {filled:false,reason:!matched?'The selected tab never reached the saved conversation URL. Re-select the open chat.':lastError?'Chrome could not access the composer: '+lastError:lastReason||'No visible message composer found. Check whether the page is signed in and ready.'};
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.channel!==channel||!sender.tab||sender.frameId!==0||!arenaUrl(sender.url))return false;
  if(message.action==='ping'){respond({ok:true,result:{version:4}});return false;}
  if(message.action==='listChats'){listChats().then(result=>respond({ok:true,result}),error=>respond({ok:false,error:error.message}));return true;}
  if(message.action!=='prepare')return false;
  prepare(message.payload,sender).then(result=>respond({ok:true,result}),error=>respond({ok:false,error:error.message}));
  return true;
});
