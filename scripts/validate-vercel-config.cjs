const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const configPath = path.join(root, 'vercel.json');
const packagePath = path.join(root, 'package.json');
const frontendProductionEnvPath = path.join(root, 'apps/frontend/.env.production.example');
const renderConfigPath = path.join(root, 'render.yaml');
const authRoutesPath = path.join(root, 'apps/backend/src/routes/auth.routes.ts');

if (!fs.existsSync(configPath)) throw new Error('Missing vercel.json');
if (!fs.existsSync(packagePath)) throw new Error('Missing root package.json');
if (!fs.existsSync(frontendProductionEnvPath)) throw new Error('Missing frontend production environment example');
if (!fs.existsSync(renderConfigPath)) throw new Error('Missing Render deployment configuration');
if (!fs.existsSync(authRoutesPath)) throw new Error('Missing backend auth routes');

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
const frontendProductionEnv = fs.readFileSync(frontendProductionEnvPath, 'utf8');
const renderConfig = fs.readFileSync(renderConfigPath, 'utf8');
const authRoutes = fs.readFileSync(authRoutesPath, 'utf8');
const rewrites = Array.isArray(config.rewrites) ? config.rewrites : [];
const apiRootRewrite = rewrites.findIndex((rewrite) => rewrite.source === '/api' &&
  rewrite.destination === 'https://electrohub-api-0ub1.onrender.com/api');
const apiPathRewrite = rewrites.findIndex((rewrite) => rewrite.source === '/api/:path*' &&
  rewrite.destination === 'https://electrohub-api-0ub1.onrender.com/api/:path*');
const spaFallback = rewrites.findIndex((rewrite) => rewrite.source === '/(.*)' && rewrite.destination === '/index.html');

const checks = [
  [config.framework === 'vite', 'framework must be vite'],
  [config.installCommand === 'npm ci', 'installCommand must be npm ci'],
  [config.buildCommand === 'npm run build --workspace=@electrohub/frontend', 'frontend workspace build command mismatch'],
  [config.outputDirectory === 'apps/frontend/dist', 'outputDirectory must be apps/frontend/dist'],
  [config.git?.deploymentEnabled?.develop === false, 'develop Git deployments must be disabled; production deploys must use the verified prebuilt release workflow'],
  [config.devCommand === 'npm run dev --workspace=@electrohub/frontend', 'frontend workspace dev command mismatch'],
  [packageJson.workspaces?.includes('apps/frontend'), 'root workspace must include apps/frontend'],
  [apiRootRewrite >= 0, 'exact /api proxy rewrite required'],
  [apiPathRewrite >= 0, '/api/:path* proxy rewrite must preserve the API path and query string'],
  [spaFallback >= 0, 'SPA fallback rewrite required'],
  [apiRootRewrite < spaFallback && apiPathRewrite < spaFallback, 'API proxy rewrites must precede the SPA fallback'],
  [!rewrites.some((rewrite) => /^\/(?:socket\.io|delivery)(?:\/|$)/.test(rewrite.source)), 'Socket.IO must use its direct backend URL; no Socket.IO proxy is configured here'],
  [/^VITE_API_BASE_URL=\s*$/m.test(frontendProductionEnv), 'production VITE_API_BASE_URL must remain empty for same-origin /api requests'],
  [/^VITE_SOCKET_URL=https:\/\/electrohub-api-0ub1\.onrender\.com\s*$/m.test(frontendProductionEnv), 'production VITE_SOCKET_URL must target the Render API host directly'],
  [!/^[ \t]*- key: VITE_(?:API_BASE_URL|SOCKET_URL|STRIPE_PUBLISHABLE_KEY|IMAGE_SEARCH_ENABLED)$/m.test(renderConfig), 'public Vite build settings belong to Vercel and must not be runtime env on the Render API service'],
  [/^[ \t]*- key: AI_SERVICE_URL\r?\n[ \t]+sync: false/m.test(renderConfig), 'Render AI service origin must be configured as a backend runtime value'],
  [/router\.get\('\/google\/callback',/.test(authRoutes), 'backend Google OAuth callback route must remain registered under /api/auth'],
  [/router\.get\('\/google\/complete',/.test(authRoutes), 'backend Google OAuth completion route must remain registered under /api/auth'],
  [/^AI_SERVICE_URL=https:\/\/electrohub-ai\.onrender\.com\s*$/m.test(fs.readFileSync(path.join(root, 'apps/backend/.env.production.example'), 'utf8')), 'backend production AI URL must target the documented Render AI service'],
  [/^\s*- key: COMMERCE_EMAIL_ENQUEUE_ENABLED\r?\n\s+value: false\s*\r?\n\s*- key: COMMERCE_EMAIL_DISPATCH_ENABLED\r?\n\s+value: false\s*\r?\n\s*- key: COMMERCE_EMAIL_SEND_MODE\r?\n\s+value: disabled/m.test(renderConfig), 'Render email dispatch defaults must remain fail-closed'],
];

const failures = checks.filter(([passed]) => !passed).map(([, message]) => message);
if (failures.length) throw new Error(`Vercel validation failed:\n- ${failures.join('\n- ')}`);

console.log('vercel.json validation passed: root workspace, Vite build, Render API proxy, SPA fallback');
