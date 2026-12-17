FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts && npm rebuild esbuild
COPY . .
RUN node build.mjs && npm prune --omit=dev
FROM node:22-slim
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/web/dist ./web/dist
ENV HOST=0.0.0.0 PORT=4800 CLINK_DATA=/data
RUN mkdir /data && chown node /data
USER node
EXPOSE 4800
CMD ["node", "server/index.js"]
