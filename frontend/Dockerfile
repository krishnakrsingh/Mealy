# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# RestroPro frontend. Vite inlines VITE_* at build time, so every deployment
# target is passed as a build argument (docker-compose does this for the local
# stack). The defaults are the public production URLs so CapRover and other
# existing pipelines keep working without extra configuration.
# ---------------------------------------------------------------------------
FROM node:20-alpine AS build
WORKDIR /app

ARG VITE_BACKEND=https://apirestroprosaas.uiflow.in/api/v1
ARG VITE_BACKEND_SOCKET_IO=https://apirestroprosaas.uiflow.in
ARG VITE_BACKEND_IMAGES_BASE_URL=https://apirestroprosaas.uiflow.in
ARG VITE_FRONTEND_DOMAIN=https://restroprosaas.uiflow.in
ARG VITE_STRIPE_PRODUCT_SUBSCRIPTION_KEY=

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
