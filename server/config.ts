import fs from 'node:fs';
import path from 'node:path';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<FirebaseAppletConfig>;
    if (parsed.projectId && parsed.firestoreDatabaseId) {
      return {
        projectId: parsed.projectId,
        firestoreDatabaseId: parsed.firestoreDatabaseId,
      };
    }
  }
  return {
    projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || 'glassy-yen-dpqwl',
    firestoreDatabaseId: process.env.FIRESTORE_DATABASE_ID || 'geminipulse-db',
  };
}

const fb = loadFirebaseConfig();

export const config = {
  port: Number(process.env.PORT || 8080),
  host: process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1',
  projectId: fb.projectId,
  firestoreDatabaseId: fb.firestoreDatabaseId,
  geminiUpstreamBase: (
    process.env.GEMINI_UPSTREAM_BASE || 'https://generativelanguage.googleapis.com'
  ).replace(/\/+$/, ''),
  isCloudRun: Boolean(process.env.K_SERVICE),
};
