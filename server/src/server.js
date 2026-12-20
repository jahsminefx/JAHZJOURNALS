const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const { globalApiLimiter } = require('./middleware/rateLimitMiddleware');
const dotenv = require('dotenv');
const path = require('path');
const { startSchedulers } = require('./cron/scheduler');

dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config();

const { validateProductionEnv } = require('./config/envValidator');
validateProductionEnv();

const app = express();
const PORT = process.env.PORT || 5000;
const isProduction = process.env.NODE_ENV === 'production';

const configuredClientOrigins = (process.env.CLIENT_URL || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const defaultAllowedOrigins = isProduction
  ? [
      'https://jahzjournal.com',
      'https://www.jahzjournal.com',
      ...configuredClientOrigins.filter((origin) => origin.startsWith('https://')),
    ]
  : [
      'http://localhost:5173',
      'http://localhost:5174',
      'http://127.0.0.1:5173',
      'http://127.0.0.1:5174',
      'https://jahzjournal.com',
      'https://www.jahzjournal.com',
      ...configuredClientOrigins,
    ];

const allowedClientOrigins = new Set(defaultAllowedOrigins);
const unsafeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Middleware
app.set('trust proxy', 1);
const { createCanonicalHostMiddleware } = require('./middleware/canonicalHostMiddleware');
app.use(createCanonicalHostMiddleware());
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: isProduction ? {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://js.paystack.co", "https://js.stripe.com", "https://pagead2.googlesyndication.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "blob:", "https://res.cloudinary.com", "https://*.paystack.co", "https://*.paystack.com", "https://images.unsplash.com", "https://i.ytimg.com"],
      connectSrc: ["'self'", "https://api.paystack.co", "https://api.stripe.com", "https://checkout.paystack.com"],
      frameSrc: ["'self'", "https://checkout.paystack.com", "https://js.stripe.com", "https://www.youtube-nocookie.com", "https://www.youtube.com"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: [],
    },
  } : false,
}));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedClientOrigins.has(origin)) {
      callback(null, true);
      return;
    }

    callback(null, false);
  },
  credentials: true
}));
const logger = require('./utils/logger');

// Structured request logging
const morganFormat = process.env.NODE_ENV === 'production' 
  ? ':remote-addr - :remote-user [:date[clf]] ":method :url HTTP/:http-version" :status :res[content-length] ":referrer" ":user-agent" - :response-time ms'
  : 'dev';

app.use(morgan(morganFormat, {
  stream: {
    write: (message) => logger.info('HTTP Request', { request: message.trim() })
  }
}));
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(cookieParser());
const { mountUploadRoutes } = require('./middleware/screenshotUploadAccess');
mountUploadRoutes(app);

app.use((req, res, next) => {
  if (!unsafeMethods.has(req.method)) {
    next();
    return;
  }

  // Server-to-server webhook endpoints use cryptographic signature verification
  if (
    req.path.startsWith('/api/subscriptions/webhook') ||
    req.path.startsWith('/api/subscriptions/paystack-webhook') ||
    req.path.startsWith('/api/subscriptions/stripe-webhook') ||
    req.path.startsWith('/api/webhooks')
  ) {
    next();
    return;
  }

  const origin = req.get('origin');
  const referer = req.get('referer');
  let refererOrigin = null;
  try {
    refererOrigin = referer ? new URL(referer).origin : null;
  } catch (error) {
    return res.status(403).json({ message: 'Request origin is not allowed' });
  }

  if ((origin && !allowedClientOrigins.has(origin)) || (!origin && refererOrigin && !allowedClientOrigins.has(refererOrigin))) {
    return res.status(403).json({ message: 'Request origin is not allowed' });
  }

  next();
});

app.use('/api', globalApiLimiter);
const { maintenanceMiddleware } = require('./middleware/maintenanceMiddleware');
app.use('/api', maintenanceMiddleware);

// Routes
const { getHealthStatus } = require('./controllers/healthController');
app.get('/api/health', getHealthStatus);

const { handleSharedOpenGraphMeta } = require('./middleware/openGraphMiddleware');
app.use(handleSharedOpenGraphMeta);

app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/users', require('./routes/userRoutes'));
app.use('/api/users/settings', require('./routes/settingsRoutes'));
app.use('/api/accounts', require('./routes/tradingAccountRoutes'));
app.use('/api/prop-firm-phases', require('./routes/propFirmPhaseRoutes'));
app.use('/api/trades', require('./routes/tradeRoutes'));
app.use('/api/daily-reviews', require('./routes/dailyReviewRoutes'));
app.use('/api/shared', require('./routes/socialShareRoutes'));
app.use('/api/ai', require('./routes/aiRoutes'));
app.use('/api/mentors', require('./routes/mentorRoutes'));
app.use('/api/community', require('./routes/communityRoutes'));
app.use('/api/admin/community', require('./routes/adminCommunityRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));
app.use('/api/subscriptions', require('./routes/subscriptionRoutes'));
app.use('/api/promotions', require('./routes/traderPromotionRoutes'));
app.use('/api/strategies', require('./routes/strategyRoutes'));
app.use('/api/setups', require('./routes/setupRoutes'));
app.use('/api/notifications', require('./routes/userNotificationRoutes'));
app.use('/api/push-notifications', require('./routes/pushNotificationRoutes'));
app.use('/api/calendar', require('./routes/calendarRoutes'));
app.use('/api/surveys', require('./routes/feedbackSurveyRoutes'));
app.use('/api/webhooks', require('./routes/webhookRoutes'));
app.use('/api', require('./routes/miscRoutes'));

const { initDailyReminderScheduler, initBlogReminderScheduler } = require('./services/reminderSchedulerService');
initDailyReminderScheduler();
initBlogReminderScheduler();

// Serve built Vite React frontend in production
if (process.env.NODE_ENV === 'production') {
  const clientBuildPath = path.resolve(__dirname, '../../client/dist');
  const { isMissingStaticAssetRequest, getStaticCacheControl } = require('./utils/staticAssetRouting');

  // Explicit static file routes with no-cache to ensure immediate updates
  app.get('/ads.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.join(clientBuildPath, 'ads.txt'));
  });

  app.get('/robots.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.join(clientBuildPath, 'robots.txt'));
  });

  app.get('/sitemap.xml', (req, res) => {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.join(clientBuildPath, 'sitemap.xml'));
  });

  app.get('/google9806749e7f1feb79.html', (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send('google-site-verification: google9806749e7f1feb79.html');
  });

  app.get('/sw.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(clientBuildPath, 'sw.js'));
  });

  app.get('/sw-push.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(clientBuildPath, 'sw-push.js'));
  });

  app.get('/registerSW.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(clientBuildPath, 'registerSW.js'));
  });

  app.get('/index.html', (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(clientBuildPath, 'index.html'));
  });

  app.get('/manifest.webmanifest', (req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.join(clientBuildPath, 'manifest.webmanifest'));
  });

  app.get('/favicon.ico', (req, res) => {
    res.setHeader('Content-Type', 'image/x-icon');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(clientBuildPath, 'favicon.ico'));
  });

  app.get('/favicon.svg', (req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(clientBuildPath, 'favicon.svg'));
  });

  app.get(['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png'], (req, res) => {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(clientBuildPath, 'apple-touch-icon.png'));
  });

  app.get(['/icon-192.png', '/icon-512.png', '/favicon-16x16.png', '/favicon-32x32.png', '/logo-mark.png'], (req, res) => {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(clientBuildPath, path.basename(req.path)));
  });

  app.get('/fonts/ethnocentric.woff', (req, res) => {
    res.setHeader('Content-Type', 'font/woff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(path.join(clientBuildPath, 'fonts', 'ethnocentric.woff'));
  });

  // Serve hashed bundle assets with 1-year immutable caching and immediate 404 on missing chunks
  app.use('/assets', express.static(path.join(clientBuildPath, 'assets'), {
    maxAge: '1y',
    immutable: true,
    index: false,
  }));
  app.use('/assets', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).type('text/plain').send('Asset not found');
  });

  // Serve remaining static files with per-file Cache-Control (unhashed files short-lived, entry files uncached)
  app.use(express.static(clientBuildPath, {
    index: false,
    setHeaders: (res, filePath) => {
      res.setHeader('Cache-Control', getStaticCacheControl(filePath));
    },
  }));

  const fs = require('fs');
  const { buildSeoHtml } = require('./middleware/seoPrerenderMiddleware');
  let indexHtmlTemplate = null;
  try {
    indexHtmlTemplate = fs.readFileSync(path.join(clientBuildPath, 'index.html'), 'utf8');
  } catch (err) {
    console.error('[Server] Could not read client index.html template:', err.message);
  }

  // React Router catch-all route for client-side routing with server-side SEO & content pre-rendering
  app.get('{*path}', async (req, res, next) => {
    if (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/uploads')) {
      return next();
    }

    if (isMissingStaticAssetRequest(req.path)) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).type('text/plain').send('Asset not found');
    }

    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    if (indexHtmlTemplate) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const result = await buildSeoHtml(indexHtmlTemplate, req.path);
      const html = typeof result === 'string' ? result : result.html;
      const isNotFound = result && result.isNotFound;
      if (isNotFound) {
        return res.status(404).send(html);
      }
      return res.send(html);
    }

    res.sendFile(path.join(clientBuildPath, 'index.html'));
  });
}

// Error handlers
const { notFound, errorHandler } = require('./middleware/errorMiddleware');
app.use(notFound);
app.use(errorHandler);

startSchedulers();

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`, server.address());
});

server.on('error', (err) => {
  console.error('[Server Listen Error]:', err);
});
