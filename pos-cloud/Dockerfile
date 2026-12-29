# Build from the repository root; the image includes the customer mini app
# and the Android apps:
#   docker build -f pos-cloud/Dockerfile -t pos-cloud .
FROM node:22-alpine AS miniapp
WORKDIR /delivery-miniapp
RUN npm install -g pnpm
COPY delivery-miniapp/package.json delivery-miniapp/pnpm-lock.yaml delivery-miniapp/.npmrc ./
RUN pnpm install --frozen-lockfile
COPY delivery-miniapp/ ./
RUN pnpm build

# Only the newest APK of each app goes into the image.
FROM node:22-alpine AS apps
COPY pos-mobile-flutter/releases/ /pos-mobile-flutter/releases/
COPY pos-courier-flutter/releases/ /pos-courier-flutter/releases/
RUN for dir in /pos-*-flutter/releases; do \
      cd "$dir" && ls | grep -E -- '-v[0-9.]+\.apk$' | sort -V | sed '$d' | xargs -r rm; \
    done

FROM node:22-alpine
WORKDIR /app
RUN npm install -g pnpm
COPY pos-cloud/package.json pos-cloud/pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY pos-cloud/src/ ./src/
COPY --from=miniapp /delivery-miniapp/dist /delivery-miniapp/dist
COPY --from=apps /pos-mobile-flutter/releases /pos-mobile-flutter/releases
COPY --from=apps /pos-courier-flutter/releases /pos-courier-flutter/releases
ARG PORT=3001
EXPOSE $PORT
HEALTHCHECK --interval=10s --timeout=5s --retries=3 \
  CMD wget -qO- http://localhost:${PORT:-3001}/health || exit 1
CMD ["node", "src/server.js"]
