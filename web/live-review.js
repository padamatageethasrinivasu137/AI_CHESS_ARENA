'use strict';
// Spectator-only UI: review data never enters the prompt or extension request.
const reviewCategories=['Brilliant','Great','Best','Excellent','Good','Book','Inaccuracy','Mistake','Blunder','Pending'];
const reviewSymbols={'Brilliant':'!!','Great':'!','Best':'★','Excellent':'✓','Good':'✓','Book':'♟','Inaccuracy':'?!','Mistake':'?','Blunder':'??','Pending':'…'};
let currentReview=null,reviewBusy=false,reviewKey='';
function gradeClass(label){return 'grade-'+label.toLowerCase();}
function gradeNode(label){const s=document.createElement('span');s.className='grade '+gradeClass(label);const i=document.createElement('span');i.className='grade-icon';i.textContent=reviewSymbols[label];s.append(i,document.createTextNode(label));return s;}
function scoreText(cp,mate){if(mate!==null&&mate!==undefined)return (mate>0?'White':'Black')+' mate '+Math.abs(mate);return cp===null||cp===undefined?'Not evaluated':(cp>0?'+':'')+(cp/100).toFixed(2);}
function renderReview(view,ply){
  if(!view)return;
  const review=currentReview?.id===view.id?currentReview:null;
  const records=review?.records||{};
  const entry=records[String(ply)];
  const key=[view.id,view.moves.length,ply,review?.status,review?.completed,review?.error].join('|');
  const move=view.moves[ply-1];
  // Render the move list annotations even if the base UI recreated it.
  const buttons=$('moves').querySelectorAll('button.move');
  buttons.forEach((b,i)=>{
    const row=records[String(i+1)],label=row?.label||'Pending';
    if(b.dataset.grade===label&&b.querySelector('.move-tag'))return;
    for(const name of reviewCategories)b.classList.remove(gradeClass(name));
    b.classList.add(gradeClass(label));
    b.dataset.grade=label;
    const tag=document.createElement('span');tag.className='move-tag';tag.textContent=reviewSymbols[label];
    b.replaceChildren(document.createTextNode(view.moves[i].san),tag);
    b.title=row?label+' · best '+row.best_san:label;
  });
  if(key===reviewKey)return;
  reviewKey=key;
  $('reviewStatus').textContent=!review?'Connecting to Stockfish…':!review.available?'Stockfish not found. Install with brew install stockfish, then restart the arena.':review.error?'Engine error: '+review.error+' · automatic retry':review.completed+' / '+review.total+' moves evaluated'+(review.status==='analyzing'?' · analyzing…':' · ready');
  $('liveGrade').replaceChildren();
  if(move){
    const label=entry?.label||'Pending',desc=document.createElement('span');
    desc.textContent=(ply%2?'ChatGPT ':'Gemini ')+Math.ceil(ply/2)+(ply%2?'. ':'… ')+move.san;
    $('liveGrade').append(desc,gradeNode(label));
  }else $('liveGrade').textContent='Awaiting first move';
  $('evalText').textContent=entry?scoreText(entry.white_cp,entry.white_mate):ply===0?'Starting position':'Awaiting analysis';
  const val=entry?(entry.white_cp??(entry.white_mate>0?10000:-10000)):0;
  $('evalWhite').style.height=(50+50*Math.tanh(val/500))+'%';
  const detail=$('selectedReview');detail.replaceChildren();
  if(entry){
    const info=document.createElement('p');
    info.textContent='Best: '+entry.best_san+' · '+(entry.cpl===null?'Mate-sensitive score':entry.cpl+' cp loss')+' · '+entry.accuracy.toFixed(1)+'% Arena accuracy · depth '+(entry.depth??'—');
    detail.append(gradeNode(entry.label),info);
  }else detail.textContent=move?'Analysis pending for '+move.san:'Choose a move in the history to review it.';
  const stats=[{},{}],acc=[[],[]],cpl=[[],[]];
  view.moves.forEach((_,i)=>{const side=i%2,r=records[String(i+1)],label=r?.label||'Pending';stats[side][label]=(stats[side][label]||0)+1;if(r){acc[side].push(r.accuracy);if(r.cpl!==null)cpl[side].push(r.cpl);}});
  const tbody=$('reviewRows');tbody.replaceChildren();
  for(const label of reviewCategories){const tr=document.createElement('tr'),th=document.createElement('th');th.scope='row';th.append(gradeNode(label));tr.append(th);for(const stat of stats){const td=document.createElement('td');td.textContent=stat[label]||0;tr.append(td);}tbody.append(tr);}
  const mean=(list,digits,suffix)=>list.length?(list.reduce((a,b)=>a+b,0)/list.length).toFixed(digits)+suffix:'—';
  $('whiteAccuracy').textContent=mean(acc[0],1,'%');$('blackAccuracy').textContent=mean(acc[1],1,'%');
  $('whiteCpl').textContent=mean(cpl[0],1,'');$('blackCpl').textContent=mean(cpl[1],1,'');
  drawGraph(records,view.moves.length,ply);
}
function drawGraph(records,count,selected){
  const svg=$('evalGraph'),ns='http://www.w3.org/2000/svg';svg.replaceChildren();
  const el=(tag,attrs)=>{const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));svg.append(n);return n;};
  el('line',{x1:0,x2:360,y1:50,y2:50,stroke:'#47525e','stroke-dasharray':'4 4'});
  const x=i=>8+344*i/Math.max(1,count);
  const y=r=>50-42*Math.tanh((r.white_cp??(r.white_mate>0?10000:-10000))/500);
  let segment='';
  const flush=()=>{if(segment){el('polyline',{points:segment.trim(),fill:'none',stroke:'#8be1d0','stroke-width':2,'stroke-linejoin':'round'});segment='';}};
  for(let i=1;i<=count;i++){const r=records[String(i)];if(r)segment+=x(i)+','+y(r)+' ';else flush();}flush();
  for(let i=1;i<=count;i++){const r=records[String(i)];if(r){const dot=el('circle',{cx:x(i),cy:y(r),r:i===selected?4:2,fill:r.label==='Blunder'?'#ff767d':r.label==='Brilliant'?'#47d6cb':'#8be1d0'});const title=document.createElementNS(ns,'title');title.textContent=r.san+' · '+r.label+' · '+scoreText(r.white_cp,r.white_mate);dot.append(title);}}
}
async function pollReview(){
  if(!state||reviewBusy)return;
  const id=shown().id;reviewBusy=true;
  try{const data=await request('review?id='+encodeURIComponent(id));if(shown()?.id!==id)return;currentReview=data;render();}
  catch(e){$('reviewStatus').textContent='Review unavailable: '+e.message;}
  finally{reviewBusy=false;}
}
setInterval(pollReview,850);pollReview();
