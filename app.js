(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const eventsEl = $('events');
  const events = [];
  const counters = { '100': 0, '50': 0, miss: 0, sliderBreaks: 0 };
  let beatmapObjects = [];
  let mapId = null, lastJudged = 0, consumedErrorCount = 0, latestPrecise = null;
  let wsMain = null, wsPrecise = null, retry = null;
  const host = new URLSearchParams(location.search).get('tosu') || location.host || '127.0.0.1:24050';
  const base = /^https?:/.test(host) ? new URL(host).host : host;
  const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socketUrl = (path) => wsProtocol + '//' + base + path;
  const apiBase = (location.protocol === 'https:' ? 'https:' : 'http:') + '//' + base;

  function status(text, live=false) {
    $('connection').textContent = text;
    $('state').textContent = live ? 'LIVE' : 'WAITING';
    $('state').classList.toggle('live', live);
  }
  function connect(path, onData) {
    const ws = new WebSocket(socketUrl(path));
    ws.onopen = () => { if(path.endsWith('/v2')) status('Connected to tosu', true); };
    ws.onmessage = (message) => { try { onData(JSON.parse(message.data)); } catch (_) {} };
    ws.onclose = () => { status('Disconnected — reconnecting…'); clearTimeout(retry); retry=setTimeout(() => connect(path,onData),1200); };
    ws.onerror = () => ws.close();
    return ws;
  }
  function parseBeatmap(text) {
    const section = text.split('[HitObjects]')[1];
    if (!section) return [];
    return section.split(/\r?\n/).filter(line => /^\s*\d+\s*,/.test(line)).map((line,i) => {
      const p=line.split(',');
      const type=Number(p[3]||0);
      return { index:i+1, x:Number(p[0]), y:Number(p[1]), time:Number(p[2]), type:
        (type&8)?'spinner':(type&2)?'slider':'circle' };
    });
  }
  async function loadBeatmap(data) {
    const id=Number(data.beatmap?.id)||0;
    if(id===mapId) return;
    mapId=id; events.length=0; lastJudged=0;
    for(const k of Object.keys(counters)) counters[k]=0;
    consumedErrorCount=0; latestPrecise=null; beatmapObjects=[];
    render();
    const title=[data.beatmap?.artist,data.beatmap?.title].filter(Boolean).join(' — ') || 'Unknown beatmap';
    $('map-title').textContent=title;
    $('map-meta').textContent=(data.beatmap?.mapper||'')+' · '+(data.beatmap?.version||'')+' · '+id;
    const path=data.directPath?.beatmapFile;
    if(path) {
      try {
        const url=apiBase+'/files/beatmap/'+path.split(/[\\/]/).map(encodeURIComponent).join('/');
        const response=await fetch(url);
        if(response.ok) beatmapObjects=parseBeatmap(await response.text());
        $('map-meta').textContent += ' · '+beatmapObjects.length+' objects loaded';
      } catch (_) { $('map-meta').textContent += ' · object list unavailable'; }
    }
  }
  function nearestObject(time) {
    if(!beatmapObjects.length || !Number.isFinite(time)) return null;
    let lo=0,hi=beatmapObjects.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(beatmapObjects[mid].time<time)lo=mid+1;else hi=mid;}
    const idx=Math.min(lo,beatmapObjects.length-1);
    if(idx>0 && Math.abs(beatmapObjects[idx-1].time-time)<=Math.abs(beatmapObjects[idx].time-time)) return beatmapObjects[idx-1];
    return beatmapObjects[idx];
  }
  function addEvent(type, data, offset, objectIndex) {
    const liveTime=Number(data.beatmap?.time?.live ?? data.currentTime);
    const targetTime=Number.isFinite(offset)&&Number.isFinite(liveTime)?liveTime-offset:liveTime;
    const obj=nearestObject(targetTime) || beatmapObjects[objectIndex];
    const event={n:events.length+1, type, offset:Number.isFinite(offset)?offset:null,
      object:obj?.index ?? (objectIndex+1 || null), objectTime:obj?.time ?? null,
      time:Number.isFinite(liveTime)?liveTime:null, x:obj?.x??null,y:obj?.y??null};
    events.push(event); render();
  }
  function onPrecise(data) {
    if(!data || !Array.isArray(data.hitErrors)) return;
    latestPrecise=data;
  }
  function consume(data) {
    if(!data || data.error) return;
    if(Number(data.beatmap?.id)!==mapId) {
      loadBeatmap(data);
      const initial=data.play?.hits||{};
      counters['100']=Number(initial['100']||0);
      counters['50']=Number(initial['50']||0);
      counters.miss=Number(initial['0']||0);
      counters.sliderBreaks=Number(initial.sliderBreaks||0);
      return;
    }
    const hits=data.play?.hits||{};
    const now={ '100':Number(hits['100']||0), '50':Number(hits['50']||0), miss:Number(hits['0']||0), sliderBreaks:Number(hits.sliderBreaks||0) };
    const types=['100','50','miss','sliderBreak'];
    // Offsets are queued from the precise websocket as its hitErrors array advances.
    for(const type of types){
      const key=type==='sliderBreak'?'sliderBreaks':type;
      const delta=Math.max(0,now[key]-counters[key]);
      for(let i=0;i<delta;i++){
        const offset=errorCursor<errors.length?Number(errors[errorCursor++]):null;
        const objIdx=lastJudged++;
        addEvent(type,data,offset,objIdx);
      }
      counters[key]=now[key];
    }
  }
  function render() {
    $('count').textContent=events.length+' events';
    $('copy').disabled=!events.length;
    if(!events.length){eventsEl.innerHTML='<tr class="empty"><td colspan="5">Start a map to collect events</td></tr>';return;}
    eventsEl.innerHTML=events.map(e=>{
      const offset=e.offset===null?'—':(e.offset>0?'+':'')+e.offset.toFixed(1)+' ms';
      const time=e.time===null?'—':e.time.toFixed(0)+' ms';
      return '<tr><td>'+e.n+'</td><td class="offset">'+offset+'</td><td>'+(e.object??'—')+'</td><td>'+time+'</td><td class="event e-'+e.type+'">'+e.type+'</td></tr>';
    }).join('');
    if($('autoscroll').checked) $('events').lastElementChild?.scrollIntoView({block:'nearest'});
  }
  function exportText() {
    return JSON.stringify(events.map(({n,type,offset,object,objectTime,time,x,y})=>({n,type,offset,object,objectTime,time,x,y})),null,2);
  }
  $('copy').addEventListener('click',async()=>{
    try { await navigator.clipboard.writeText(exportText()); $('copy').textContent='Copied!'; setTimeout(()=>$('copy').textContent='Copy events',1200); }
    catch (_) { const area=document.createElement('textarea');area.value=exportText();document.body.append(area);area.select();document.execCommand('copy');area.remove();$('copy').textContent='Copied!';setTimeout(()=>$('copy').textContent='Copy events',1200); }
  });
  $('clear').addEventListener('click',()=>{events.length=0;render();});
  wsPrecise=connect('/websocket/v2/precise',onPrecise);
  wsMain=connect('/websocket/v2',consume);
  window.addEventListener('beforeunload',()=>{wsMain?.close();wsPrecise?.close();});
})();