# Production image: builds the web app and runs the report service.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
ARG APP_VERSION=dev
# node:sqlite is still flagged experimental in Node 24: hide the start-up warning.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/app/data APP_VERSION=$APP_VERSION \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# The database lives here (mount a volume): owned by the unprivileged user.
RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 8787
CMD ["node", "dist/server/server/index.js"]
