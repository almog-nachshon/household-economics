FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production DATABASE_URL=file:/data/home2030.db INTRADAY_RESEARCH_DIR=/data/intraday-research HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/node_modules/prisma ./node_modules/prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
# The Telegram chart renderer (lib/chart-image.mjs) and its Linux binary.
COPY --from=build /app/node_modules/@resvg ./node_modules/@resvg
COPY --from=build /app/scripts/market-opportunity-worker.mjs ./scripts/
COPY --from=build /app/scripts/intraday-research-worker.mjs ./scripts/
COPY --from=build /app/lib/market-opportunity-*.mjs /app/lib/technicals.js ./lib/
COPY --from=build /app/lib/intraday-research*.mjs /app/lib/research-daily.mjs /app/lib/research-synthesis.mjs /app/lib/catcher.mjs /app/lib/investment-candidates.mjs ./lib/
VOLUME /data
EXPOSE 3000
CMD ["sh", "-c", "node node_modules/prisma/build/index.js db push --skip-generate || exit; (while true; do node scripts/market-opportunity-worker.mjs; sleep 60; done) & (while true; do node scripts/intraday-research-worker.mjs; sleep 15; done) & exec node server.js"]
