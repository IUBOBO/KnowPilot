FROM node:22.23.2-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --cache /tmp/npm-cache
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts
COPY services/document-parser ./services/document-parser
RUN npm run build -w @knowpilot/web
ENV HOST=0.0.0.0 SERVE_WEB=1 KNOWPILOT_EMBED_WARMUP=0
USER node
EXPOSE 3000
CMD ["node","--import","tsx","apps/server/src/index.ts"]
