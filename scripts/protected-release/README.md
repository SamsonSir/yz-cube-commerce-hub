# YZ Cube Tools protected deployment

Node.js 22+, PostgreSQL and HTTPS reverse proxy are required. This package contains built/obfuscated application JavaScript, not maintainable project source. It contains no company credentials, historical records or generated media. JS obfuscation is reversible; it is not encryption against the server owner.

1. Extract this archive on the target server.
2. Run `npm install --omit=dev` on that server. This installs matching native dependencies and generates Prisma Client. Internet/npm registry access is required.
3. Copy `.env.example` to `.env`, configure this deployment's own database, random 32-byte base64 TOKEN_ENCRYPTION_KEY, administrator scrypt password hash, HTTPS origins and Shopee App configuration file. Never reuse another company's credentials.
4. Export DATABASE_URL from that .env for `npm run migrate` (or use `node --env-file=.env node_modules/prisma/build/index.js migrate deploy --schema api/prisma/schema.prisma`). Back up an existing database before migrating it.
5. Run `npm start` under systemd or another supervisor. Configure nginx HTTPS reverse proxy to 127.0.0.1:3100. `/api/*` is forwarded to the loopback API on 4100. Shopee callback: `https://YOUR-DOMAIN/api/v1/shopee/callback`.

Persist DATA_DIR and the server-side configuration/encryption key across releases. AI API configuration must be configured by the deployment administrator. Existing historical sample files and FastMoss built-in business datasets are intentionally absent; import data through the application. The delivery excludes the local cockpit simulation runtime; the four tools and existing real shop authorization use the production backend.

No TypeScript/TSX sources, source maps, Git history, test code, local environment files or original business samples are included. Third-party runtime packages remain subject to their own licenses. Do not deliver the original Git checkout as a substitute for this package. For updates, rebuild a new archive from the owner's source repository.
