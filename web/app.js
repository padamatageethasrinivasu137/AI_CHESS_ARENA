'use strict';
const $=id=>document.getElementById(id);
const initialFen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const glyph={K:'♔',Q:'♕',R:'♖',B:'♗',N:'♘',P:'♙',k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟︎'};
let state=null, archive=null, replay=null, busy=false, evalFen=null, lastBoardKey='', lastHistoryKey='';
const message=t=>{$('message').textContent=t;};
async function request(path,data){
  const options=data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Arena':'1'},body:JSON.stringify(data)};
  const res=await fetch('/api/'+path,options); const obj=await res.json();
  if(!res.ok)throw Error(obj.error||'Request failed'); return obj;
}
function format(ms){const n=Math.ceil(Math.max(0,ms)/1000);return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');}
function showBoard(fen,last){
  const key=fen+'|'+last;
  if(key===lastBoardKey)return;
  lastBoardKey=key;
  const board=$('board');board.replaceChildren();
  const rows=fen.split(' ')[0].split('/');
  rows.forEach((row,r)=>{
    let c=0;
    const square=p=>{
      const sq='abcdefgh'[c]+(8-r), el=document.createElement('div');
      el.className='square '+((r+c)%2?'dark':'light')+(last&&(last.slice(0,2)===sq||last.slice(2,4)===sq)?' last':'');
      if(p){const span=document.createElement('span');span.className='piece'+(p===p.toUpperCase()?' white':'');span.textContent=glyph[p];el.append(span);}
      if(c===0||r===7){if(c===0){const rank=document.createElement('span');rank.className='coord';rank.textContent=8-r;el.append(rank);}if(r===7){const file=document.createElement('span');file.className='coord file';file.textContent='abcdefgh'[c];el.append(file);}}
      board.append(el);c++;
    };
    for(const p of row){if(/[1-8]/.test(p)){for(let k=0;k<Number(p);k++)square('');}else square(p);}
  });
  board.setAttribute('aria-label','Chess position '+fen);
}
function shown(){return archive||state;}
function render(){
  if(!state)return;
  const view=shown(), count=view.moves.length, ply=replay===null?count:Math.min(replay,count), move=view.moves[ply-1];
  showBoard(move?move.fen:initialFen,move?.uci);
  $('whiteClock').textContent=format(view.white_ms);$('blackClock').textContent=format(view.black_ms);
  for(const side of ['white','black'])$(side).classList.toggle('active',!archive&&state.result==='*'&&state.turn===side);
  $('status').textContent=archive?'Archived match':state.result==='*'?(state.running?'Clock running':'Clock paused'):state.result+' · '+state.reason;
  $('turn').textContent=state.result==='*'?state.player+' to move'+(state.check?' · Check':''):state.result+' · '+state.reason;
  $('prompt').value=state.prompt;
  $('start').disabled=busy||state.result!=='*'||!!archive||state.running;
  $('pause').disabled=busy||!state.running||!!archive;
  $('submit').disabled=busy||state.result!=='*'||!state.running||!!archive;
  $('copy').disabled=!state.prompt||!!archive;
  $('analyze').disabled=!!archive||replay!==null;
  $('publish').disabled=busy||!!archive||state.running;
  $('new').disabled=busy;
  $('scrub').max=count;$('scrub').value=ply;$('prev').disabled=ply===0;$('next').disabled=ply>=count;
  const hk=view.id+'|'+count+'|'+ply;
  if(hk!==lastHistoryKey){
    lastHistoryKey=hk;const box=$('moves');box.replaceChildren();
    for(let i=0;i<count;i+=2){const num=document.createElement('span');num.className='number';num.textContent=(i/2+1)+'.';box.append(num);
      for(let j=i;j<i+2;j++){const b=document.createElement(j<count?'button':'span');b.className='move'+(j+1===ply?' selected':'');b.textContent=view.moves[j]?.san||'';if(j<count)b.onclick=()=>{replay=j+1;render();};box.append(b);}
    }
  }
  if(evalFen!==state.fen||archive||replay!==null){$('evalText').textContent='Not evaluated';$('evalWhite').style.height='50%';}
}
async function refresh(){if(busy)return;try{state=await request('state');render();}catch(e){$('status').textContent='Disconnected';message(e.message);}}
async function command(action,data={}){
  if(busy)return false;busy=true;render();
  try{state=await request(action,data);render();return true;}catch(e){message(e.message);return false;}finally{busy=false;render();refresh();}
}
async function copyPrompt(){try{await navigator.clipboard.writeText(state.prompt);message('Prompt copied. Paste and send in the player’s existing conversation.');}catch(e){$('prompt').focus();$('prompt').select();message('Clipboard unavailable; copy the selected prompt manually.');}}
$('start').onclick=async()=>{if(await command('start'))await copyPrompt();};
$('pause').onclick=async()=>{if(await command('pause'))message('Clock paused. Resume using Start turn.');};
$('copy').onclick=copyPrompt;
$('submit').onclick=async()=>{if(await command('move',{response:$('response').value})){replay=null;$('response').value='';message('Move accepted. Next player’s clock is paused.');render();}};
$('new').onclick=async()=>{if(!confirm('Archive current match and start a new 10-minute-per-player match?'))return;if(await command('new',{seconds:600})){archive=null;replay=null;$('response').value='';message('New match ready.');await loadArchives();render();}};
$('prev').onclick=()=>{replay=Math.max(0,(replay??shown().moves.length)-1);render();};
$('next').onclick=()=>{replay=Math.min(shown().moves.length,(replay??shown().moves.length)+1);render();};
$('scrub').oninput=()=>{replay=Number($('scrub').value);render();};
$('live').onclick=()=>{archive=null;replay=null;$('archives').value='';render();};
$('pgn').onclick=()=>{const url=URL.createObjectURL(new Blob([shown().pgn],{type:'application/x-chess-pgn'}));const a=document.createElement('a');a.href=url;a.download='arena-'+shown().id.slice(0,8)+'.pgn';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
$('publish').onclick=async()=>{if(!confirm('Publish this match snapshot to the public GitHub repository?'))return;if(await command('publish'))message('Match snapshot pushed to origin/main.');};
$('analyze').onclick=async()=>{const fen=state.fen;try{const e=await request('eval');if(state.fen!==fen||e.fen!==fen||archive||replay!==null)return;evalFen=e.fen;const cp=e.cp??(e.mate>=0?10000:-10000);$('evalText').textContent=e.mate!==null?'Mate '+e.mate:(cp/100).toFixed(2);$('evalWhite').style.height=(50+50*Math.tanh(cp/500))+'%';}catch(e){message(e.message);}};
function validLink(value,host){const u=new URL(value);if(u.protocol!=='https:'||u.hostname!==host||u.username||u.password)throw Error('Use an HTTPS conversation URL on '+host);return u.href;}
$('chatUrl').value=localStorage.getItem('arena.chat')||'https://chatgpt.com/';
$('gemUrl').value=localStorage.getItem('arena.gem')||'https://gemini.google.com/app';
$('saveLinks').onclick=()=>{try{const c=validLink($('chatUrl').value,'chatgpt.com'),g=validLink($('gemUrl').value,'gemini.google.com');localStorage.setItem('arena.chat',c);localStorage.setItem('arena.gem',g);message('Conversation links saved locally.');}catch(e){message(e.message);}};
$('chatgpt').onclick=()=>{try{window.open(validLink($('chatUrl').value,'chatgpt.com'),'arena-chatgpt');}catch(e){message(e.message);}};
$('gemini').onclick=()=>{try{window.open(validLink($('gemUrl').value,'gemini.google.com'),'arena-gemini');}catch(e){message(e.message);}};
async function loadArchives(){try{const list=await request('archives');$('archives').replaceChildren(new Option('Current match',''),...list.map(a=>new Option(new Date(a.created_at*1000).toLocaleString()+' · '+a.result+' · '+a.plies+' plies',a.id)));}catch(e){message(e.message);}}
$('archives').onchange=async()=>{try{archive=$('archives').value?await request('archive?id='+encodeURIComponent($('archives').value)):null;replay=null;render();}catch(e){message(e.message);}};
refresh();loadArchives();setInterval(refresh,500);
