# Build from the repository root; the image includes the customer mini app:
#   docker build -f pos-cloud/Dockerfile -t pos-cloud .
FROM node:22-alpine AS miniapp
WORKDIR /delivery-miniapp
RUN npm install -g pnpm
COPY delivery-miniapp/package.json delivery-miniapp/pnpm-lock.yaml delivery-miniapp/.npmrc ./
RUN pnpm install --frozen-lockfile
COPY delivery-miniapp/ ./
RUN pnpm build

FROM node:22-alpine
WORKDIR /app
RUN npm install -g pnpm
COPY pos-cloud/package.json pos-cloud/pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY pos-cloud/src/ ./src/
COPY --from=miniapp /delivery-miniapp/dist /delivery-miniapp/dist
ARG PORT=3001
EXPOSE $PORT
HEALTHCHECK --interval=10s --timeout=5s --retries=3 \
  CMD wget -qO- http://localhost:${PORT:-3001}/health || exit 1
CMD ["node", "src/server.js"]
