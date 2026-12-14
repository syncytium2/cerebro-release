/// <reference types="vite/client" />

/** Set when the app is built or the dev server starts, by vite.config.ts (scripts/toolVersion.ts). */
declare const __APP_VERSION__: { version: string | null; versionDate: string | null; born: string | null; commit: string | null };
