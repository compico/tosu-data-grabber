(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const eventsEl = $('events');
  const events = [];
  const counters = { '100': 0, '50': 0, miss: 0, sliderBreaks: 0 };
  const keyCounts = { k1: 0, k2: 0, m1: 0, m2: 0 };
  const keyStates = { k1: false, k2: false, m1: false, m2: false };
  // Continuous stream: one row per websocket packet (main + precise), see README.
  const STREAM_COLS = ['w','src','pt','mt','combo','maxCombo','h300','h100','h50','h0','sb','keys','n_m1','n_m2','n_k1','n_k2','hitErrs','playing'];
  const samples = [];
  const MAX_SAMPLES = 1000000;
  const KEY_BITS = { m1: 1, m2: 2, k1: 4, k2: 8 };
  let beatmapObjects = [];
  let mapId = null, lastJudged = 0, latestPrecise = null, latestMain = null, lastCombo = null, hitErrorCursor = 0, preciseNeedsBaseline = true;
  let wsMain = null, wsPrecise = null;
  let mainRetry = null, preciseRetry = null;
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
  function connect(path, onData, retrySetter) {
    const ws = new WebSocket(socketUrl(path));
    ws.onopen = () => {
      if (path === '/websocket/v2') status('Connected to tosu', true);
      else $('hint').textContent = 'Connected to precise stream — tracking key presses';
    };
    ws.onmessage = (message) => {
      try { onData(JSON.parse(message.data)); }
      catch (error) { console.error('tosu event grabber:', error); }
    };
    ws.onclose = () => {
      status('Disconnected — reconnecting…');
      retrySetter(setTimeout(() => {
        if (path === '/websocket/v2') wsMain = connect(path, onData, (v) => mainRetry = v);
        else wsPrecise = connect(path, onData, (v) => preciseRetry = v);
      }, 1200));
    };
    ws.onerror = () => ws.close();
    return ws;
  }
  function parseBeatmap(text) {
    const section = text.split('[HitObjects]')[1];
    if (!section) return [];
    return section.split(/\r?\n/).filter(line => /^\s*\d+\s*,/.test(line)).map((line,i) => {
      const p=line.split(','), type=Number(p[3]||0);
      return { index:i+1, x:Number(p[0]), y:Number(p[1]), time:Number(p[2]), type:
        (type&8)?'spinner':(type&2)?'slider':'circle' };
    });
  }
  async function loadBeatmap(data) {
    const id = data.beatmap?.checksum || data.beatmap?.id || 'unknown';
    if (id === mapId) return;
    mapId = id;
    events.length = 0; samples.length = 0; lastJudged = 0;
    latestMain = data;
    lastCombo = Number.isFinite(Number(data.play?.combo?.current)) ? Number(data.play.combo.current) : null;
    for (const k of Object.keys(counters)) counters[k] = 0;
    // Counters can reset between plays/maps. Baseline the current precise values at map start.
    preciseNeedsBaseline = true;
    hitErrorCursor = Array.isArray(data.play?.hitErrorArray) ? data.play.hitErrorArray.length : 0;
    for (const k of Object.keys(keyCounts)) {
      keyCounts[k] = Number(latestPrecise?.keys?.[k]?.count || 0);
      keyStates[k] = Boolean(latestPrecise?.keys?.[k]?.isPressed);
    }
    beatmapObjects = [];
    render();
    $('map-title').textContent = [data.beatmap?.artist,data.beatmap?.title].filter(Boolean).join(' — ') || 'Unknown beatmap';
    $('map-meta').textContent = (data.beatmap?.mapper||'')+' · '+(data.beatmap?.version||'')+' · '+id;
    const path = data.directPath?.beatmapFile;
    if (path) {
      try {
        const url = apiBase+'/files/beatmap/'+path.split(/[\\/]/).map(encodeURIComponent).join('/');
        const response = await fetch(url);
        if (response.ok) beatmapObjects = parseBeatmap(await response.text());
        $('map-meta').textContent += ' · '+beatmapObjects.length+' objects loaded';
      } catch (error) {
        console.warn('Could not load beatmap objects:', error);
        $('map-meta').textContent += ' · object list unavailable';
      }
    }
  }
  function nearestObject(time) {
    if (!beatmapObjects.length || !Number.isFinite(time)) return null;
    let lo=0,hi=beatmapObjects.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(beatmapObjects[mid].time<time)lo=mid+1;else hi=mid;}
    const idx=Math.min(lo,beatmapObjects.length-1);
    if(idx>0 && Math.abs(beatmapObjects[idx-1].time-time)<=Math.abs(beatmapObjects[idx].time-time)) return beatmapObjects[idx-1];
    return beatmapObjects[idx];
  }
  function addEvent(type, data, offset=null, extra={}) {
    // Precise packets do not carry the full beatmap/play context. Enrich them
    // with the latest snapshot from the main v2 websocket.
    const source = data?.beatmap?.time?.live != null ? data : (latestMain || data);
    const liveTimeValue = source?.beatmap?.time?.live ?? source?.currentTime ?? data?.currentTime;
    const liveTime = Number(liveTimeValue);
    const targetTime = Number.isFinite(offset) && Number.isFinite(liveTime) ? liveTime-offset : liveTime;
    const obj = nearestObject(targetTime);
    const combo = Number(source?.play?.combo?.current);
    const comboNow = Number.isFinite(combo) ? combo : lastCombo;
    const comboBefore = Object.prototype.hasOwnProperty.call(extra, 'comboBefore') ? extra.comboBefore : comboNow;
    const comboAfter = Object.prototype.hasOwnProperty.call(extra, 'comboAfter') ? extra.comboAfter : comboNow;
    events.push({
      n: events.length+1, type, offset: Number.isFinite(offset)?offset:null,
      object: obj?.index ?? null, objectTime: obj?.time ?? null,
      time: Number.isFinite(liveTime)?liveTime:null, x:obj?.x??null,y:obj?.y??null,
      comboBefore, comboAfter,
      ...extra
    });
    render();
  }
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== undefined && v !== '') ? Number(v) : '';
  function pushSample(src, data) {
    // w: wall clock (performance.now, ms) - same for both sockets, lets us align them.
    // pt: precise socket currentTime; mt: main socket beatmap.time.live (both tosu ms).
    // Values not carried by a packet come from the latest packet of the other socket.
    const m = latestMain, p = latestPrecise;
    const hits = m?.play?.hits || {};
    let keys = 0;
    for (const k of ['m1','m2','k1','k2']) if (p?.keys?.[k]?.isPressed) keys |= KEY_BITS[k];
    if (samples.length >= MAX_SAMPLES) samples.shift();
    samples.push([
      Math.round(performance.now()*10)/10, src,
      num(p?.currentTime), num(m?.beatmap?.time?.live),
      num(m?.play?.combo?.current), num(m?.play?.combo?.max),
      num(hits['300']), num(hits['100']), num(hits['50']), num(hits['0']), num(hits.sliderBreaks),
      keys,
      num(p?.keys?.m1?.count), num(p?.keys?.m2?.count), num(p?.keys?.k1?.count), num(p?.keys?.k2?.count),
      Array.isArray(m?.play?.hitErrorArray) ? m.play.hitErrorArray.length : '',
      m?.state?.name ?? ''
    ]);
    $('scount').textContent = samples.length+' samples';
    $('dlstream').disabled = false;
  }
  function streamCsv() {
    return STREAM_COLS.join(',')+'\n'+samples.map(r=>r.join(',')).join('\n')+'\n';
  }
  function download(name, text, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], {type: mime}));
    a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
  }
  function stamp() {
    return (mapId ? String(mapId).slice(0,8) : 'map')+'-'+new Date().toISOString().replace(/[:.]/g,'-');
  }
  function onPrecise(data) {
    if (!data || typeof data !== 'object') return;
    latestPrecise = data;
    pushSample('p', data);
    const keys = data.keys || {};
    // A reconnect or a new play may reset the per-key counters. Use the first
    // packet as a baseline so it cannot create phantom presses.
    if (preciseNeedsBaseline) {
      for (const key of ['k1','k2','m1','m2']) {
        const state = keys[key];
        if (!state) continue;
        keyCounts[key] = Number(state.count || 0);
        keyStates[key] = Boolean(state.isPressed);
      }
      preciseNeedsBaseline = false;
      return;
    }
    for (const key of ['k1','k2','m1','m2']) {
      const state = keys[key];
      if (!state) continue;
      const count = Number(state.count ?? keyCounts[key]);
      const pressed = Boolean(state.isPressed);
      // The counter can restart at zero after a play/retry. Re-baseline it
      // instead of keeping the old maximum (which would block all future input).
      if (count < keyCounts[key]) {
        keyCounts[key] = count;
        keyStates[key] = pressed;
        continue;
      }
      const delta = Math.max(0, count - keyCounts[key]);
      for (let i=0; i<delta; i++) {
        const keyName = latestMain?.settings?.keybinds?.osu?.[key] ?? null;
        addEvent('keyPress', data, null, { key, keyName, keyCount: keyCounts[key]+i+1, isPressed: true });
      }
      if (delta === 0 && pressed && !keyStates[key] && !Number.isFinite(Number(state.count))) {
        const keyName = latestMain?.settings?.keybinds?.osu?.[key] ?? null;
        addEvent('keyPress', data, null, { key, keyName, keyCount: null, isPressed: true });
      }
      keyCounts[key] = count;
      keyStates[key] = pressed;
    }
  }
  function consume(data) {
    if (!data || data.error) return;
    latestMain = data;
    pushSample('m', data);
    const id = data.beatmap?.checksum || data.beatmap?.id || 'unknown';
    if (id !== mapId) {
      loadBeatmap(data);
      const initial = data.play?.hits || {};
      counters['100'] = Number(initial['100']||0);
      counters['50'] = Number(initial['50']||0);
      counters.miss = Number(initial['0']||0);
      counters.sliderBreaks = Number(initial.sliderBreaks||0);
      lastCombo = Number.isFinite(Number(data.play?.combo?.current)) ? Number(data.play.combo.current) : null;
      return;
    }
    const hits = data.play?.hits || {};
    const now = { '100':Number(hits['100']||0), '50':Number(hits['50']||0),
      miss:Number(hits['0']||0), sliderBreaks:Number(hits.sliderBreaks||0) };
    // A retry can restart hit counters without changing the beatmap checksum.
    // Re-baseline instead of interpreting the new play as negative/no progress.
    if (Object.keys(now).some(key => now[key] < counters[key])) {
      for (const key of Object.keys(now)) counters[key] = now[key];
      lastCombo = Number.isFinite(Number(data.play?.combo?.current)) ? Number(data.play.combo.current) : null;
      hitErrorCursor = Array.isArray(data.play?.hitErrorArray) ? data.play.hitErrorArray.length : 0;
      return;
    }
    // Judgement offsets belong to the main v2 stream: play.hitErrorArray.
    // Consume only entries appended since the previous websocket packet.
    const hitErrors = Array.isArray(data.play?.hitErrorArray) ? data.play.hitErrorArray : [];
    if (hitErrors.length < hitErrorCursor) hitErrorCursor = 0;
    const newErrors = hitErrors.slice(hitErrorCursor);
    hitErrorCursor = hitErrors.length;
    let errorIndex = 0;
    const comboAfter = Number.isFinite(Number(data.play?.combo?.current)) ? Number(data.play.combo.current) : lastCombo;
    let comboCursor = lastCombo;
    for (const [type,key] of [['100','100'],['50','50'],['miss','miss'],['sliderBreak','sliderBreaks']]) {
      const delta = Math.max(0, now[key]-counters[key]);
      for (let i=0; i<delta; i++) {
        let offset = null;
        if (type !== 'sliderBreak' && errorIndex < newErrors.length) {
          const candidate = Number(newErrors[errorIndex++]);
          if (Number.isFinite(candidate)) offset = candidate;
        }
        const eventComboAfter = (delta === 1 && comboAfter !== null) ? comboAfter : comboCursor;
        addEvent(type, data, offset, { comboBefore: comboCursor, comboAfter: eventComboAfter });
        comboCursor = eventComboAfter;
        lastJudged++;
      }
      counters[key] = now[key];
    }
    lastCombo = comboAfter;
  }
  function render() {
    $('count').textContent = events.length+' events';
    $('copy').disabled = !events.length;
    if (!events.length) {
      eventsEl.innerHTML='<tr class="empty"><td colspan="5">Start a map to collect events</td></tr>';
      return;
    }
    eventsEl.innerHTML=events.map(e=>{
      const offset=e.offset===null?'—':(e.offset>0?'+':'')+e.offset.toFixed(1)+' ms';
      const time=e.time===null?'—':e.time.toFixed(0)+' ms';
      const label=e.type==='keyPress'?'key: '+(e.keyName||e.key):e.type;
      return '<tr><td>'+e.n+'</td><td class="offset">'+offset+'</td><td>'+(e.object??'—')+'</td><td>'+time+'</td><td class="event e-'+e.type+'">'+label+'</td></tr>';
    }).join('');
    if ($('autoscroll').checked) eventsEl.lastElementChild?.scrollIntoView({block:'nearest'});
  }
  function exportText() {
    return JSON.stringify(events.map(({n,type,offset,object,objectTime,time,x,y,comboBefore,comboAfter,key,keyName,keyCount,isPressed})=>
      ({n,type,offset,object,objectTime,time,x,y,comboBefore,comboAfter,...(key?{key,keyName,keyCount,isPressed}:{})})),null,2);
  }
  $('copy').addEventListener('click',async()=>{
    try {
      await navigator.clipboard.writeText(exportText());
      $('copy').textContent='Copied!';
    } catch (_) {
      const area=document.createElement('textarea'); area.value=exportText();
      document.body.append(area); area.select(); document.execCommand('copy'); area.remove();
      $('copy').textContent='Copied!';
    }
    setTimeout(()=>$('copy').textContent='Copy events',1200);
  });
  $('clear').addEventListener('click',()=>{events.length=0;samples.length=0;$('scount').textContent='0 samples';$('dlstream').disabled=true;render();});
  $('dlstream').addEventListener('click',()=>download('stream-'+stamp()+'.csv', streamCsv(), 'text/csv'));
  $('dlevents').addEventListener('click',()=>download('events-'+stamp()+'.json', exportText(), 'application/json'));
  wsPrecise=connect('/websocket/v2/precise',onPrecise,(v)=>preciseRetry=v);
  wsMain=connect('/websocket/v2',consume,(v)=>mainRetry=v);
  window.addEventListener('beforeunload',()=>{
    clearTimeout(mainRetry); clearTimeout(preciseRetry);
    wsMain?.close(); wsPrecise?.close();
  });
})();