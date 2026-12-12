const UNIVERSITY = [50.42891, 30.47708];
const map = L.map('map').setView(UNIVERSITY, 15);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; учасники <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function getJson(url, signal) {
  const response = await fetch(url, { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function status(id, text, state = 'ready') {
  const element = document.getElementById(id);
  element.textContent = text;
  element.dataset.state = state;
}

map.createPane('areasPane');
map.getPane('areasPane').style.zIndex = 350;
const areaLayer = L.layerGroup().addTo(map);
const clusterLayer = L.layerGroup().addTo(map);
const withinLayer = L.layerGroup().addTo(map);

getJson('/api/areas').then(data => {
  L.geoJSON(data, {
    pane: 'areasPane',
    style: feature => ({ color: feature.properties.kind === 'університет' ? '#7b3294' : '#1a9850', weight: 2, fillOpacity: 0.2 }),
    onEachFeature: (feature, layer) => layer.bindPopup(`<b>${escapeHtml(feature.properties.name)}</b><br>площа: ${Number(feature.properties.area_m2).toLocaleString('uk-UA')} м²`),
  }).addTo(areaLayer);
  status('areasInfo', `Завантажено полігонів: ${data.features.length}. Натисніть полігон, щоб побачити площу.`);
}).catch(error => status('areasInfo', error.message, 'error'));

function clusterColor(cluster) {
  return cluster === null ? '#9e9e9e' : `hsl(${(cluster * 137.5) % 360}, 75%, 42%)`;
}

let clusterRequest;
let clusterSequence = 0;
async function loadClusters() {
  const sequence = ++clusterSequence;
  clusterRequest?.abort();
  clusterRequest = new AbortController();
  const eps = document.getElementById('eps').value;
  clusterLayer.clearLayers();
  status('clusterInfo', 'Завантаження закладів…', 'loading');
  try {
    const data = await getJson(`/api/clusters?eps=${encodeURIComponent(eps)}`, clusterRequest.signal);
    if (sequence !== clusterSequence) return;
    L.geoJSON(data, {
      pointToLayer: (feature, latlng) => {
        const { name, category, cluster } = feature.properties;
        const color = clusterColor(cluster);
        return L.circleMarker(latlng, { radius: 5, color, fillColor: color, weight: 1, fillOpacity: 0.85 })
          .bindTooltip(`${escapeHtml(name || 'без назви')}, ${escapeHtml(category)}, ${cluster === null ? 'шум' : `кластер ${cluster}`}`);
      },
    }).addTo(clusterLayer);
    const clusters = new Set(data.features.map(feature => feature.properties.cluster).filter(cluster => cluster !== null));
    const noise = data.features.filter(feature => feature.properties.cluster === null).length;
    status('clusterInfo', `eps: ${eps} м · закладів: ${data.features.length} · кластерів: ${clusters.size} · шум: ${noise}`);
  } catch (error) {
    if (sequence === clusterSequence && error.name !== 'AbortError') status('clusterInfo', error.message, 'error');
  }
}

let withinRequest;
let withinSequence = 0;
async function showWithin(lat, lon) {
  const sequence = ++withinSequence;
  withinRequest?.abort();
  withinRequest = new AbortController();
  const r = document.getElementById('radius').value;
  withinLayer.clearLayers();
  document.getElementById('withinList').replaceChildren();
  status('withinInfo', 'Пошук об’єктів…', 'loading');
  try {
    const params = new URLSearchParams({ lat, lon, r });
    const data = await getJson(`/api/within?${params}`, withinRequest.signal);
    if (sequence !== withinSequence) return;
    L.circle([lat, lon], { radius: Number(r), color: '#0c487d', weight: 2, fillOpacity: 0.07 }).addTo(withinLayer);
    L.geoJSON(data, {
      pointToLayer: (feature, latlng) => L.circleMarker(latlng, { radius: 8, color: '#0c487d', weight: 2, fill: false })
        .bindTooltip(`${escapeHtml(feature.properties.name || 'без назви')}, ${escapeHtml(feature.properties.category)}, ${feature.properties.distance_m} м`),
    }).addTo(withinLayer);
    status('withinInfo', `У радіусі ${Number(r)} м знайдено об’єктів: ${data.features.length}`);
    for (const feature of data.features.slice(0, 10)) {
      const item = document.createElement('li');
      const { name, category, distance_m } = feature.properties;
      item.textContent = `${name || 'без назви'} · ${category} · ${distance_m} м`;
      document.getElementById('withinList').append(item);
    }
  } catch (error) {
    if (sequence === withinSequence && error.name !== 'AbortError') status('withinInfo', error.message, 'error');
  }
}

L.control.layers(null, { 'Парки й університети': areaLayer, 'Заклади за кластерами': clusterLayer, 'Пошук у радіусі': withinLayer }, { collapsed: false }).addTo(map);
const legend = L.control({ position: 'bottomleft' });
legend.onAdd = () => {
  const div = L.DomUtil.create('div', 'map-legend');
  div.innerHTML = '<strong>Позначення</strong><div><i style="color:#1a9850;background:#d6efdc"></i>Парк</div><div><i style="color:#7b3294;background:#ead8ef"></i>Територія університету</div><div><i class="dot" style="color:#9e9e9e;background:#9e9e9e"></i>Шум DBSCAN</div><div><i class="dot" style="color:#d36431;background:#d36431"></i>Заклад у кластері</div><div><i class="ring"></i>Об’єкт у радіусі</div><small>Колір розрізняє кластери;<br>не позначає категорію закладу.</small>';
  L.DomEvent.disableClickPropagation(div);
  return div;
};
legend.addTo(map);
document.getElementById('eps').addEventListener('change', loadClusters);
document.getElementById('university').addEventListener('click', () => showWithin(...UNIVERSITY));
map.on('click', event => showWithin(event.latlng.lat, event.latlng.lng));
loadClusters();
