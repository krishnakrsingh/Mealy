# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# RestroPro frontend. Vite inlines VITE_* at build time, so every deployment
# target is passed as a build argument (docker-compose does this for the
# local stack). No production host is baked in: VITE_BACKEND is REQUIRED and
# the build fails if it is empty, so a CI/CapRover build without explicit
# args cannot silently point at a real production API by default.
# Supply them explicitly, e.g.:
#   docker build --build-arg VITE_BACKEND=https://api.example.com/api/v1 .
# The defaults below are empty on purpose; compose and CI pass localhost
# (or real) URLs explicitly.
# ---------------------------------------------------------------------------
FROM node:20-alpine AS build
WORKDIR /app

ARG VITE_BACKEND=
ARG VITE_BACKEND_SOCKET_IO=
ARG VITE_BACKEND_IMAGES_BASE_URL=
ARG VITE_FRONTEND_DOMAIN=
ARG VITE_STRIPE_PRODUCT_SUBSCRIPTION_KEY=

# Fail loudly when the required backend target is missing.
RUN if [ -z "$VITE_BACKEND" ]; then \
      echo "ERROR: VITE_BACKEND build arg is required — pass --build-arg VITE_BACKEND=<backend-url>" >&2; \
      exit 1; \
    fi

ENV VITE_BACKEND=$VITE_BACKEND \
    VITE_BACKEND_SOCKET_IO=$VITE_BACKEND_SOCKET_IO \
    VITE_BACKEND_IMAGES_BASE_URL=$VITE_BACKEND_IMAGES_BASE_URL \
    VITE_FRONTEND_DOMAIN=$VITE_FRONTEND_DOMAIN \
    VITE_STRIPE_PRODUCT_SUBSCRIPTION_KEY=$VITE_STRIPE_PRODUCT_SUBSCRIPTION_KEY

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ > /dev/null || exit 1
