/*
 * Quick-and-dirty situational awareness for the ingestion listener.
 *
 *  - recordConnection(): remember last connect/disconnect per glider
 *  - updatePosition():   pull the latest GPS fix from SFMC, append to a track
 *  - renderStatus():     write a self-contained static HTML page (Leaflet map +
 *                        status table) from state/*.json
 *
 * State lives in state/monitor.json. Output goes to config.monitor.outputDir
 * (default <project>/public/index.html). The page embeds all data inline so it
 * works from file:// and refreshes itself every 5 minutes.
 */
const fs = require("fs");
const path = require("path");

const paths = require("./paths");
const positions = require("./positions");

const MONITOR_STATE = path.join(paths.stateDir, "monitor.json");
const DOWNLOAD_STATE = path.join(paths.stateDir, "download_state.json");
const MANIFEST = path.join(paths.stateDir, "download_manifest.json");

const MAX_TRACK_POINTS = 5000;

function readJson(file, fallback) {
    try {
        const txt = fs.readFileSync(file, "utf8").trim();
        return txt ? JSON.parse(txt) : fallback;
    } catch {
        return fallback;
    }
}

function writeJsonAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
    fs.renameSync(tmp, file);
}

/* Slocum ddmm.mmmm -> signed decimal degrees (handles negatives). */
function slocumCoordToDecimal(value) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) {
        return null;
    }
    const n = Number(value);
    const sign = n < 0 ? -1 : 1;
    const abs = Math.abs(n);
    const deg = Math.floor(abs / 100);
    return sign * (deg + (abs - deg * 100) / 60);
}

function recordConnection(gliderName, event) {
    const state = readJson(MONITOR_STATE, {});
    state[gliderName] ??= { track: [] };
    state[gliderName].lastConnection = {
        id: event.id ?? null,
        active: event.active ?? null,
        start: event.startDateTime ?? null,
        end: event.endDateTime ?? null,
        seenAt: new Date().toISOString()
    };
    writeJsonAtomic(MONITOR_STATE, state);
}

async function updatePosition(sfmc, gliderName) {
    const auth = await sfmc.accessToken.getAccessToken();
    if (!auth?.token) throw new Error("No SFMC access token returned.");

    const result = await sfmc.glider.getActiveGliderDeploymentDetails(
        auth.token,
        gliderName
    );
    const d = result.data;
    const state = readJson(MONITOR_STATE, {});
    state[gliderName] ??= { track: [] };
    const g = state[gliderName];
    g.lastPollAt = new Date().toISOString();
    g.deploymentId = d.id ?? g.deploymentId ?? null;
    g.nextWaypoint = {
        lat: slocumCoordToDecimal(d.nextWaypointLat),
        lon: slocumCoordToDecimal(d.nextWaypointLon)
    };

    const lat = slocumCoordToDecimal(d.gpsLat);
    const lon = slocumCoordToDecimal(d.gpsLon);
    if (d.isGpsValid && d.gpsDateTime && lat !== null && lon !== null) {
        const last = g.track[g.track.length - 1];
        if (!last || last.t !== d.gpsDateTime) {
            g.track.push({ t: d.gpsDateTime, lat, lon });
            if (g.track.length > MAX_TRACK_POINTS) g.track.shift();
        }
    }
    writeJsonAtomic(MONITOR_STATE, state);
    return g;
}

function buildModel(config) {
    const monitor = readJson(MONITOR_STATE, {});
    const dl = readJson(DOWNLOAD_STATE, {});
    const manifest = readJson(MANIFEST, {});
    const names = Array.isArray(config.sfmc.gliders)
        ? config.sfmc.gliders
        : Object.keys(config.sfmc.gliders);

    const targets = positions.readSettings().gliders || {};
    const sent = positions.sentLog();

    const gliders = names.map((name) => {
        const m = monitor[name] || { track: [] };
        const folders = {};
        for (const [folder, s] of Object.entries(dl[name] || {})) {
            const files = manifest[name]?.[folder] || {};
            const times = Object.values(files)
                .map((f) => f.syncedAt)
                .filter(Boolean)
                .sort();
            folders[folder] = {
                status: s.lastAttemptStatus || null,
                lastOk: s.lastSuccessfulDownloadAt || null,
                lastAttempt: s.lastAttemptAt || null,
                newFiles: s.lastNewFiles ?? null,
                totalFiles: Object.keys(files).length,
                newestFileSyncedAt: times[times.length - 1] || null,
                error: s.lastError?.message || null
            };
        }
        return {
            name,
            deploymentId: m.deploymentId ?? null,
            lastPollAt: m.lastPollAt ?? null,
            lastConnection: m.lastConnection ?? null,
            nextWaypoint: m.nextWaypoint ?? null,
            track: m.track || [],
            forward: targets[name] || null,
            sent: sent[name] || null,
            folders
        };
    });

    return {
        generatedAt: new Date().toISOString(),
        staleHours: config.monitor?.staleHours ?? 6,
        deadHours: config.monitor?.deadHours ?? 12,
        gliders
    };
}

function renderStatus(config) {
    const model = buildModel(config);
    const outDir = config.monitor?.outputDir || paths.wwwDir;
    fs.mkdirSync(outDir, { recursive: true });
    const json = JSON.stringify(model).replace(/</g, "\\u003c");
    const html = TEMPLATE.replace("/*__DATA__*/null", json);
    const out = path.join(outDir, "index.html");
    fs.writeFileSync(`${out}.tmp`, html);
    fs.renameSync(`${out}.tmp`, out);
    return out;
}

const TEMPLATE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="300">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Glider status</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
 body{margin:0;font:14px system-ui,sans-serif;display:flex;flex-direction:column;height:100vh}
 #map{flex:1;min-height:300px}
 #panel{padding:8px 12px;overflow:auto;max-height:42vh;background:#fafafa;border-top:1px solid #ccc}
 table{border-collapse:collapse;width:100%;margin-bottom:6px}
 th,td{text-align:left;padding:3px 8px;border-bottom:1px solid #e3e3e3;vertical-align:top}
 .ok{color:#1a7f37;font-weight:600}.warn{color:#b26a00;font-weight:600}.bad{color:#c62828;font-weight:600}
 .muted{color:#777}h3{margin:6px 0 2px}
</style></head><body>
<div id="map"></div><div id="panel"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const M = /*__DATA__*/null;
const COLORS=['#d81b60','#1e88e5','#43a047','#fb8c00','#8e24aa','#00897b'];
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const utc=t=>{t=String(t);return /Z$|[+-]\\d\\d:?\\d\\d$/.test(t)?t:t.replace(' ','T')+'Z';};
const ageH=t=>t?(Date.now()-new Date(utc(t)))/36e5:null;
function fmtAge(h){if(h==null)return 'never';if(h<1)return Math.round(h*60)+' min ago';
 if(h<48)return h.toFixed(1)+' h ago';return (h/24).toFixed(1)+' d ago';}
function cls(h){return h==null?'bad':h>M.deadHours?'bad':h>M.staleHours?'warn':'ok';}
function dm(v,pos,neg){const a=Math.abs(v),d=Math.floor(a);return d+'\\u00b0 '+((a-d)*60).toFixed(3)+"' "+(v>=0?pos:neg);}
if(typeof L==='undefined'){ // no internet for Leaflet: keep the tables working
 const stub=new Proxy(function(){},{get:()=>stub,apply:()=>stub});window.L=stub;
 document.getElementById('map').innerHTML='<p style="padding:12px" class="muted">Map unavailable (needs internet). Positions are in the table below.</p>';}
const map=L.map('map');
// GEBCO bathymetry (WMS, needs internet). OpenStreetMap tiles are refused when
// the page is opened from disk, so they are not the default.
L.tileLayer.wms('https://wms.gebco.net/mapserv?',{layers:'GEBCO_LATEST',format:'image/png',maxZoom:18,
 attribution:'GEBCO Compilation Group, GEBCO grid'}).addTo(map);
const bounds=[];let html='<div class="muted">Page generated '+esc(M.generatedAt)+' UTC &middot; auto-refreshes every 5 min</div>';
M.gliders.forEach((g,i)=>{
 const c=COLORS[i%COLORS.length],tr=g.track,last=tr[tr.length-1];
 if(tr.length){
  const pts=tr.map(p=>[p.lat,p.lon]);bounds.push(...pts);
  L.polyline(pts,{color:c,weight:2}).addTo(map);
  tr.forEach(p=>L.circleMarker([p.lat,p.lon],{radius:2,color:c}).addTo(map).bindTooltip(p.t));
  L.circleMarker([last.lat,last.lon],{radius:9,color:'#000',weight:2,fillColor:c,fillOpacity:.9}).addTo(map)
   .bindTooltip(g.name+' '+last.t,{permanent:true,direction:'right'});
  const w=g.nextWaypoint;
  if(w&&w.lat!=null&&w.lon!=null&&Math.abs(w.lat)>0.001){
   L.polyline([[last.lat,last.lon],[w.lat,w.lon]],{color:c,dashArray:'6 6',weight:1}).addTo(map);
   L.marker([w.lat,w.lon]).addTo(map).bindTooltip(g.name+' next waypoint');bounds.push([w.lat,w.lon]);}
 }
 const h=last?ageH(last.t):null;
 html+='<h3 style="color:'+c+'">'+esc(g.name)+'</h3><table>';
 html+='<tr><th>Last GPS fix</th><td class="'+cls(h)+'">'+(last?esc(last.t)+' ('+fmtAge(h)+')':'none yet')+'</td>'
  +'<th>Position</th><td>'+(last?dm(last.lat,'N','S')+', '+dm(last.lon,'E','W')+' ('+last.lat.toFixed(5)+', '+last.lon.toFixed(5)+')':'-')+'</td></tr>';
 const lc=g.lastConnection;
 html+='<tr><th>Connection</th><td>'+(lc?(lc.active?'<span class="ok">connected</span> since '+esc(lc.start):'disconnected '+esc(lc.end)+' ('+fmtAge(ageH(lc.end))+')'):'no event seen since monitor started')+'</td>'
  +'<th>Last API poll</th><td>'+fmtAge(ageH(g.lastPollAt))+'</td></tr>';
 const fw=g.forward,se=g.sent;
 html+='<tr><th>Forwarding to</th><td>'+(fw?esc(fw.host)+' &middot; position port '+esc(fw.port)
   +(fw.waypointPort?', waypoint port '+esc(fw.waypointPort):', no waypoint'):'<span class="muted">not forwarded</span>')+'</td>'
  +'<th>Last sent</th><td>'+(se?'<span class="'+(se.error?'bad':'ok')+'">'+(se.error?'FAILED: '+esc(se.error):'sent')+'</span> '
   +fmtAge(ageH(se.at))+' to '+esc(se.host)+' port '+esc(se.ports.join(', '))+' (fix '+esc(se.fixAt.slice(0,16).replace('T',' '))+' UTC)'
   :'<span class="muted">nothing recorded yet</span>')+'</td></tr>';
 html+='</table><table><tr><th>Folder</th><th>Last sync</th><th>Status</th><th>New</th><th>Total files</th><th>Newest file pulled</th></tr>';
 const fk=Object.keys(g.folders);
 if(!fk.length)html+='<tr><td colspan="6" class="muted">no downloads recorded</td></tr>';
 fk.forEach(k=>{const f=g.folders[k];
  html+='<tr><td>'+esc(k)+'</td><td>'+fmtAge(ageH(f.lastOk))+'</td><td class="'+(f.status==='downloaded'?'ok':'bad')+'">'+esc(f.status)
   +(f.error?' &ndash; '+esc(f.error):'')+'</td><td>'+esc(f.newFiles)+'</td><td>'+f.totalFiles+'</td><td>'+fmtAge(ageH(f.newestFileSyncedAt))+'</td></tr>';});
 html+='</table>';
});
document.getElementById('panel').innerHTML=html;
if(bounds.length)map.fitBounds(bounds,{padding:[40,40],maxZoom:12});else map.setView([62,5],5);
</script></body></html>`;

module.exports = {
    recordConnection,
    updatePosition,
    renderStatus,
    slocumCoordToDecimal
};
