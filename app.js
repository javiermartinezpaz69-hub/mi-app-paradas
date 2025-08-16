// Utilidades
const $ = (sel)=>document.querySelector(sel);
const fmt2 = (n)=>String(n).padStart(2,'0');
const toHHMMSS = (ms)=>{
  const s = Math.floor(ms/1000);
  const h = Math.floor(s/3600);
  const m = Math.floor((s%3600)/60);
  const ss= s%60;
  return `${fmt2(h)}:${fmt2(m)}:${fmt2(ss)}`;
};
const toHHMM = (d)=>`${fmt2(d.getHours())}:${fmt2(d.getMinutes())}`;

// Estado
let watchId = null;
let tracking = false;
let startTime = null;
let timerInt = null;
let lastPoint = null;
let stationaryStart = null; // fecha desde la que estamos quietos
let activeStop = null;      // {start,end,coords,address,notes}
let stops = [];             // lista de paradas
let path = [];              // polyline del recorrido

// Parámetros de detección
const STOP_RADIUS_M = 1000; // 1 km
const STOP_MIN_MS   = 10*60*1000; // 10 minutos

// Fecha en pantalla de inicio
(function setToday(){
  const months = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
  const d = new Date();
  $("#todayDate").textContent = `${d.getDate()} de ${months[d.getMonth()]} de ${d.getFullYear()}`;
})();

// Navegación de pantallas
function show(id){
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('visible'));
  $(id).classList.add('visible');
}

$("#startBtn").addEventListener('click', startTracking);
$("#stopBtn").addEventListener('click', stopTracking);

async function startTracking(){
  if(!('geolocation' in navigator)){
    alert('Este dispositivo no permite Geolocalización.');
    return;
  }
  tracking = true;
  startTime = new Date();
  $("#statusText").textContent = "Iniciando…";
  show('#trackScreen');

  // Iniciar contador en vivo
  timerInt = setInterval(()=>{
    const now = new Date();
    $("#liveTimer").textContent = toHHMMSS(now - startTime);
  }, 1000);

  // Iniciar geolocalización
  watchId = navigator.geolocation.watchPosition(onPosition, onGeoError, {
    enableHighAccuracy: true,
    maximumAge: 5000,
    timeout: 15000
  });
}

function stopTracking(){
  tracking = false;
  if (watchId!==null) navigator.geolocation.clearWatch(watchId);
  if (timerInt) clearInterval(timerInt);

  // Si había una parada activa, cerrarla
  if (activeStop && !activeStop.end){
    activeStop.end = new Date();
    stops.push(activeStop);
    activeStop = null;
  }

  buildTable();
  show('#resultsScreen');
}

function onGeoError(err){
  $("#statusText").textContent = `GPS: ${err.message}`;
}

function haversine(a,b){
  // metros entre coordenadas
  const R = 6371000;
  const toRad = (x)=>x*Math.PI/180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const s = Math.sin(dLat/2)**2 + Math.sin(dLon/2)**2 * Math.cos(lat1)*Math.cos(lat2);
  return 2*R*Math.asin(Math.sqrt(s));
}

async function onPosition(pos){
  const { latitude:lat, longitude:lng } = pos.coords;
  const now = new Date();
  const p = {lat, lng, t: now};

  path.push(p);

  if (!lastPoint){
    lastPoint = p;
    stationaryStart = now;
    $("#statusText").textContent = "Registrando…";
    return;
  }

  const d = haversine(lastPoint, p);

  if (d <= STOP_RADIUS_M){
    // seguimos "cerca": posible parada
    if (!stationaryStart) stationaryStart = now;
    const stoppedMs = now - stationaryStart;

    if (stoppedMs >= STOP_MIN_MS){
      // estamos en parada
      if (!activeStop){
        activeStop = {
          start: new Date(stationaryStart),
          end: null,
          coords: p,
          address: null,
          notes: ""
        };
        // mostrar área de notas al detectar parada
        $("#notesArea").classList.remove('hidden');
        $("#noteAddr").textContent = "Buscando dirección…";
        $("#noteInput").value = "";

        const addr = await reverseGeocode(p.lat, p.lng);
        activeStop.address = addr;
        $("#noteAddr").textContent = addr || `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;

        // botón guardar nota
        $("#saveNoteBtn").onclick = ()=>{
          activeStop.notes = $("#noteInput").value.trim();
          $("#notesArea").classList.add('hidden');
        };
      }
    }
  }else{
    // nos hemos alejado: si había parada activa, cerrarla
    if (activeStop && !activeStop.end){
      activeStop.end = now;
      stops.push(activeStop);
      activeStop = null;
      $("#notesArea").classList.add('hidden');
    }
    stationaryStart = now; // reinicia ventana
  }

  lastPoint = p;
}

// Geocodificación inversa con Nominatim (OSM)
async function reverseGeocode(lat,lng){
  try{
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format','jsonv2');
    url.searchParams.set('lat', lat);
    url.searchParams.set('lon', lng);
    url.searchParams.set('zoom','18');
    url.searchParams.set('addressdetails','1');
    url.searchParams.set('accept-language','es');
    // Importante: respetar políticas de Nominatim con un "email" o "named app"
    url.searchParams.set('email','example@example.com');

    const res = await fetch(url.toString(), {headers:{'Accept':'application/json'}});
    const data = await res.json();
    if (data && data.address){
      const a = data.address;
      const street = a.road || a.pedestrian || a.cycleway || a.footway || a.path || a.neighbourhood;
      const number = a.house_number ? ` ${a.house_number}` : "";
      const city = a.city || a.town || a.village || a.municipality || "";
      return [street?`${street}${number}`:null, city].filter(Boolean).join(", ");
    }
    return data.display_name || null;
  }catch(e){
    console.error(e);
    return null;
  }
}

// Construir tabla de resultados
function buildTable(){
  const tbody = $("#resultsTable tbody");
  tbody.innerHTML = "";
  const rows = stops.map(s=>{
    const from = toHHMM(s.start);
    const to = toHHMM(s.end || new Date());
    const durMs = (s.end? s.end : new Date()) - s.start;
    const h = Math.floor(durMs/3600000);
    const m = Math.round((durMs%3600000)/60000);
    const tiempo = (h>0? `${h} h`:"") + (h>0&&m>0? " ":"") + (m>0? `${m} min` : (h===0? "0 min":""));
    const de = `${from} a ${to}`;
    return {
      Direccion: s.address || `${s.coords.lat.toFixed(5)}, ${s.coords.lng.toFixed(5)}`,
      De: de,
      Tiempo: tiempo,
      Accion: "",
      Notas: s.notes || ""
    };
  });

  for (const r of rows){
    const tr = document.createElement('tr');
    ["Direccion","De","Tiempo","Accion","Notas"].forEach(k=>{
      const td=document.createElement('td'); td.textContent = r[k]; tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }

  // Exportadores
  $("#downloadExcel").onclick = ()=>exportExcel(rows);
  $("#downloadCSV").onclick = ()=>exportCSV(rows);

  // Mapa
  $("#showMap").onclick = ()=>openMap();
}

// Exportar a Excel
function exportExcel(rows){
  const ws = XLSX.utils.json_to_sheet(rows, {header:["Direccion","De","Tiempo","Accion","Notas"]});
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Paradas");
  const today = new Date();
  const name = `paradas_${today.getFullYear()}-${fmt2(today.getMonth()+1)}-${fmt2(today.getDate())}.xlsx`;
  XLSX.writeFile(wb, name);
}
// Exportar CSV
function exportCSV(rows){
  const headers = ["Direccion","De","Tiempo","Accion","Notas"];
  const lines = [headers.join(";")].concat(rows.map(r=>headers.map(h=>`"${(r[h]||"").replace(/"/g,'""')}"`).join(";")));
  const blob = new Blob([lines.join("\n")], {type:"text/csv;charset=utf-8;"});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = "paradas.csv";
  document.body.appendChild(a); a.click(); a.remove();
}

// MAPA con Leaflet
let map, pathLine;
function openMap(){
  const modal = $("#mapModal");
  modal.classList.remove('hidden');
  $("#closeMap").onclick = ()=>modal.classList.add('hidden');

  setTimeout(()=>{
    if (!map){
      map = L.map('map');
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap'
      }).addTo(map);
    }
    // limpiar capas previas
    if (pathLine){ pathLine.remove(); }
    // polyline del recorrido
    const latlngs = path.map(p=>[p.lat,p.lng]);
    if (latlngs.length){
      pathLine = L.polyline(latlngs, {weight:4}).addTo(map);
      map.fitBounds(pathLine.getBounds(), {padding:[30,30]});
    }
    // marcadores de paradas
    stops.forEach(s=>{
      const m = L.marker([s.coords.lat, s.coords.lng]).addTo(map);
      const from = toHHMM(s.start);
      const to = toHHMM(s.end || new Date());
      const durMs = (s.end? s.end : new Date()) - s.start;
      const h = Math.floor(durMs/3600000);
      const mnts = Math.round((durMs%3600000)/60000);
      const tiempo = (h>0? `${h} h`:"") + (h>0&&mnts>0? " ":"") + (mnts>0? `${mnts} min` : (h===0? "0 min":""));
      m.bindPopup(`<b>${s.address||"Parada"}</b><br/>${from} - ${to}<br/><i>${tiempo}</i>${s.notes?("<br/>Nota: "+s.notes):""}`);
    });
  }, 50);
}
