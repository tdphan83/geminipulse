import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { apiRouter } from './api.js';
import { config } from './config.js';
import {
  handleGeminiNativeProxy,
  handleOpenAIChatCompletions,
  handleOpenAIModels,
} from './proxy.js';

const app = new Hono();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'x-goog-api-key',
      'x-api-key',
      'x-geminipulse-account-id',
    ],
    exposeHeaders: [
      'X-GeminiPulse-Account',
      'X-GeminiPulse-Key',
      'X-GeminiPulse-Failovers',
      'X-GeminiPulse-Tokens',
      'X-GeminiPulse-Cost-USD',
    ],
  })
);

app.get('/health', (c) =>
  c.json({
    status: 'ok',
    service: 'GeminiPulse',
    timestamp: Date.now(),
  })
);

app.route('/api', apiRouter);

app.get('/v1/models', handleOpenAIModels);
app.post('/v1/chat/completions', handleOpenAIChatCompletions);

app.all('/v1beta/models', handleGeminiNativeProxy);
app.all('/v1beta/models/*', handleGeminiNativeProxy);

const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use('/assets/*', serveStatic({ root: './dist' }));
  app.use('/favicon.svg', serveStatic({ root: './dist' }));
  app.get('*', (c) => {
    const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
    return c.html(html);
  });
}

serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: config.host,
  },
  (info) => {
    console.log(`GeminiPulse listening on http://localhost:${info.port}`);
  }
);
