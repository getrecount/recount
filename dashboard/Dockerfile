# The dashboard, built and served as static files by nginx.
#
# Built from the repository's root: docker build -f dashboard/Dockerfile .
# Settings are fixed at build time:
#
#   VITE_API_URL               The API's address, as browsers reach it.
#   VITE_CDN_BASE_URL          Where portal logos are served from (the API's CDN_BASE_URL).
#   VITE_PORTAL_ROOT_DOMAIN    The portal root domain (the API's PORTAL_ROOT_DOMAIN).
#                              Required, like VITE_API_URL: there's no default.
#   RECOUNT_DASHBOARD_PLUGINS  Plugins to build in (docs/plugins.md). Their
#                              packages must be installed too, so none by default.

FROM node:26-alpine AS build

RUN npm install -g pnpm@10.13.1

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY dashboard/package.json ./dashboard/
COPY calc/package.json ./calc/
RUN pnpm install --frozen-lockfile --filter dashboard...

COPY tsconfig.json ./
COPY dashboard ./dashboard
COPY calc ./calc

ARG VITE_API_URL
ARG VITE_CDN_BASE_URL=
ARG VITE_PORTAL_ROOT_DOMAIN
ARG RECOUNT_DASHBOARD_PLUGINS=
RUN test -n "$VITE_API_URL" || (echo 'VITE_API_URL is required' && exit 1)
RUN test -n "$VITE_PORTAL_ROOT_DOMAIN" || (echo 'VITE_PORTAL_ROOT_DOMAIN is required' && exit 1)
RUN pnpm --filter dashboard build

FROM nginx:1.31-alpine

COPY dashboard/nginx.conf /etc/nginx/conf.d/default.conf
COPY dashboard/nginx-security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/dashboard/dist /usr/share/nginx/html

EXPOSE 80
