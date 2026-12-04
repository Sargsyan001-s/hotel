const path = require('path');
const express = require('express');
const session = require('express-session');
const methodOverride = require('method-override');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const db = require('./db');
const authRoutes = require('./routes/auth');
const pageRoutes = require('./routes/pages');
const panelRoutes = require('./routes/panel');
const apiRoutes = require('./routes/api');
const app = express();
const PORT = process.env.PORT || 3000;
const production = process.env.NODE_ENV === 'production';
if (production) {
  for (const key of ['DATABASE_URL', 'SESSION_SECRET', 'FIELD_SECRET']) {
    if (!process.env[key] || (key !== 'DATABASE_URL' && process.env[key].length < 32)) throw new Error(`Missing or weak ${key}`);
  }
  app.set('trust proxy', 1);
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
const { normalizeDateMiddleware, formatRu, formatRuDateTime } = require('./lib/dates');
app.locals.formatDate = formatRu;
app.locals.formatDateTime = formatRuDateTime;
app.use(normalizeDateMiddleware);
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use(
  '/vendor/pdfjs',
  express.static(path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'build'), {
    setHeaders(res, filePath) {
      if (filePath.endsWith('.mjs')) res.type('application/javascript');
    }
  })
);

app.use(
  session({
    secret: process.env.SESSION_SECRET || 'life_on_earth',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 8, httpOnly: true, sameSite: 'lax', secure: production }
  })
);

app.use(async (req, res, next) => {
  res.locals.guest = req.session.guest || null;
  res.locals.user = req.session.user || null;
  res.locals.flash = req.session.flash || null;
  // безопасные дефолты для EJS — без ReferenceError, если роут что-то не передал
  res.locals.myReviews = [];
  res.locals.reviews = [];
  res.locals.guestId = req.session.guest?.id || null;
  res.locals.welcomeServices = [];
  res.locals.paidServices = [];
  res.locals.catalog = [];
  res.locals.paidExtras = [];
  res.locals.tariffAmenities = [];
  res.locals.promoLocked = false;
  res.locals.cancelPolicy = null;
  res.locals.services = [];
  res.locals.filters = { q: '', category_id: '', check_in: '', check_out: '' };
  const { freshRowClass } = require('./lib/freshness');
  res.locals.freshRowClass = freshRowClass;
  res.locals.moscowStamp = db.moscowStamp;
  delete req.session.flash;
  try {
    if (req.session && (req.session.user || req.session.guest)) {
      const { getSettings } = require('./lib/security');
      const { sessionHours } = await getSettings();
      req.session.cookie.maxAge = sessionHours * 60 * 60 * 1000;
    }
  } catch {
    /* настройки ещё не готовы */
  }
  next();
});

app.get('/media/:code', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT mime_type, data FROM site_images WHERE code = $1`,
      [req.params.code]
    );
    if (!rows[0]) {
      return res.status(404).type('text/plain').send('Изображение не найдено');
    }
    res.set('Cache-Control', 'public, max-age=86400');
    res.type(rows[0].mime_type || 'image/jpeg');
    return res.send(rows[0].data);
  } catch (err) {
    console.error(err);
    return res.status(500).type('text/plain').send('Ошибка загрузки изображения');
  }
});

app.use('/', pageRoutes);
app.use('/auth', authRoutes);
app.use('/panel', panelRoutes);
app.use('/admin', (req, res) => {
  const suffix = !req.url || req.url === '/' ? '' : req.url;
  res.redirect('/panel' + suffix);
});
app.use('/api', apiRoutes);

app.use((req, res) => {
  res.status(404).render('pages/error', { title: '404', message: 'Страница не найдена' });
});

db.ensureSchema()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Life on Earth (ядро) → http://localhost:${PORT}`);
      console.log(`REST API → http://localhost:${PORT}/api/health`);
    });
  })
  .catch((error) => {
    console.error('Не удалось подготовить таблицы архива и блокировки:', error.message);
    process.exit(1);
  });
