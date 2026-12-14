'use strict';
if(location.port==='8765'&&location.pathname==='/'&&document.getElementById('prepare')){
  const channel='ai-chess-arena-v2';
  window.addEventListener('message',async e=>{
    const d=e.data;
    if(e.source!==window||e.origin!==location.origin||d?.channel!==channel||d.direction!=='request'||typeof d.id!=='string'||!['ping','prepare','listChats'].includes(d.action))return;
    try{
      const response=await chrome.runtime.sendMessage({channel,action:d.action,payload:d.payload});
      window.postMessage({channel,direction:'response',id:d.id,...response},location.origin);
    }catch(error){
      window.postMessage({channel,direction:'response',id:d.id,ok:false,error:String(error.message||error)},location.origin);
    }
  });
}
