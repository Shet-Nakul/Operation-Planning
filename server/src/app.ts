import express from 'express';
import path from 'path';
import cors from 'cors';
import dotenv from 'dotenv';
import swaggerUi from 'swagger-ui-express';
import logger from './config/logger';
import { errorHandler } from './middlewares/errorHandler';
import routes from './routes/index';
import { swaggerDocs } from './docs/swagger/swagger';

dotenv.config();

const app = express();

app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json());

// Static files (logo, favicon) from server/public — resolves from both src/ (dev) and dist/ (build).
const publicDir = path.join(__dirname, '..', 'public');
app.use('/static', express.static(publicDir, { maxAge: '7d' }));
app.get('/favicon.ico', (_req, res) => res.sendFile(path.join(publicDir, 'favicon.png')));

// Main API routes
app.use('/', routes);

// Swagger UI with the Karmarkar logo in the tab and the top bar
const swaggerUiOptions = {
  customSiteTitle: 'Karmarkar Hospital Scheduling API',
  customfavIcon: '/static/favicon.png',
  customCss: [
    '.swagger-ui .topbar .link svg { display: none; }',
    ".swagger-ui .topbar .link::before { content: ''; display: inline-block; flex: 0 0 40px; width: 40px; height: 40px;",
    '  background: #fff url(/static/logo.png) center / 34px no-repeat; border-radius: 8px; }',
    ".swagger-ui .topbar .link::after { content: 'Karmarkar · Hospital Scheduling API'; color: #fff;",
    '  font: 700 16px sans-serif; margin-left: 10px; white-space: nowrap; }',
    '.swagger-ui .topbar .link { align-items: center; flex: 0 0 auto; max-width: none; margin-right: 24px; }',
  ].join('\n'),
};
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocs, swaggerUiOptions));

// Error handler
app.use(errorHandler);

export default app;
