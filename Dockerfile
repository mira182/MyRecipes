# The web bundle is the same on every processor, so it is built natively even for ARM images.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY tsconfig.base.json ./
COPY shared shared
COPY web web
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev -w server -w shared
COPY shared/src shared/src
COPY server/src server/src
COPY server/migrations server/migrations
COPY --from=build /app/web/dist web/dist
USER node
# Node 24 runs the TypeScript files directly, so the server has no build step.
CMD ["node", "server/src/index.ts"]
