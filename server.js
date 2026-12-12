const path = require('node:path');
const express = require('express');
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 21702),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'lab',
  database: process.env.DB_NAME || 'postgres',
  connectionTimeoutMillis: 4000,
});

pool.on('error', error => console.error('З’єднання з базою:', error.message));
const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

function featureCollection(rows) {
  return {
    type: 'FeatureCollection',
    features: rows.map(({ geometry, ...properties }) => ({ type: 'Feature', geometry, properties })),
  };
}

function numberParameter(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return NaN;
  const value = Number(raw);
  return Number.isFinite(value) ? value : NaN;
}

app.get('/api/areas', async (req, res) => {
  const { rows } = await pool.query(`
    SELECT id, name, kind, round(ST_Area(geom::geography)) AS area_m2,
           ST_AsGeoJSON(geom)::json AS geometry
    FROM areas ORDER BY id`);
  res.json(featureCollection(rows));
});

app.get('/api/clusters', async (req, res) => {
  const eps = numberParameter(req.query.eps);
  if (!(eps > 0)) return res.status(400).json({ error: 'eps має бути скінченним додатним числом.' });
  const { rows } = await pool.query(`
    SELECT id, name, category,
           ST_ClusterDBSCAN(ST_Transform(geom::geometry, 32636), eps := $1, minpoints := 5)
             OVER (ORDER BY id) AS cluster,
           ST_AsGeoJSON(geom::geometry)::json AS geometry
    FROM places
    WHERE category IN ('кафе', 'ресторан', 'фастфуд', 'магазин')
    ORDER BY id`, [eps]);
  res.json(featureCollection(rows));
});

app.get('/api/within', async (req, res) => {
  const lat = numberParameter(req.query.lat);
  const lon = numberParameter(req.query.lon);
  const r = numberParameter(req.query.r);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return res.status(400).json({ error: 'Широта lat має бути числом від −90 до 90.' });
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    return res.status(400).json({ error: 'Довгота lon має бути числом від −180 до 180.' });
  }
  if (!(r > 0)) return res.status(400).json({ error: 'Радіус r має бути скінченним додатним числом.' });
  const { rows } = await pool.query(`
    SELECT id, name, category,
           round(ST_Distance(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography)) AS distance_m,
           ST_AsGeoJSON(geom::geometry)::json AS geometry
    FROM places
    WHERE ST_DWithin(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3)
    ORDER BY ST_Distance(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography), id`, [lat, lon, r]);
  res.json(featureCollection(rows));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Такого API-маршруту немає.' }));
app.use((error, req, res, next) => {
  console.error(`${req.method} ${req.path}:`, error.message);
  res.status(500).json({ error: 'Не вдалося виконати запит до бази даних. Перевірте контейнер postgis-lab.' });
});

const port = Number(process.env.PORT || 21703);
const server = app.listen(port, '127.0.0.1', error => {
  if (error) {
    console.error(`Не вдалося запустити сервер (${error.code}) на порту ${port}.`);
    process.exitCode = 1;
    pool.end();
    return;
  }
  console.log(`Карта: http://localhost:${port}`);
});

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
