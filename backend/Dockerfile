# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# RestroPro API. Render/Heroku-style images can run this file directly; the
# only required runtime inputs are DATABASE_URL, JWT_SECRET and the public
# frontend origin. Everything else has a safe default in src/config.
#
# Node 20 is the deployment target: backend/captain-definition pins node/20,
# the frontend build pins node:20-alpine, and CI builds on both 20 and 22 to
# catch incompatibilities. `engines` in package.json allows >=18, but 20 is
# the supported, tested line — do not bump captain-definition alone.
# ---------------------------------------------------------------------------
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:20-alpine
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app

RUN addgroup -S restro && adduser -S restro -G restro

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN mkdir -p public/uploads \
    && chown -R restro:restro /app

USER restro

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/ready" > /dev/null || exit 1

CMD ["node", "index.js"]
