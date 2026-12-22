# One image for the API (default command, port 8080) and the worker
# (src/worker.ts, used where there are no Lambdas).
#
# Runs node directly: `pnpm start` and `tsx` exit at once on SIGTERM, cutting
# off in-flight work.
#
# Build from the repo root: docker build -f api/Dockerfile .
FROM node:26-alpine

WORKDIR /app

RUN apk add --no-cache curl

RUN npm install -g pnpm@10.13.1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY api/package.json ./api/
COPY db/package.json ./db/
COPY platform/package.json ./platform/
COPY reports/package.json ./reports/
COPY calc/package.json ./calc/
RUN pnpm install --frozen-lockfile

COPY . .

ENV TZ=UTC

EXPOSE 8080
WORKDIR /app/api
CMD ["node", "--import", "tsx", "--import", "./src/instrument.ts", "src/index.ts"]
