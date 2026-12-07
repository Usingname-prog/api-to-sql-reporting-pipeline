FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src/ src/
COPY tests/ tests/
RUN npm run build

FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
WORKDIR /app
RUN mkdir artifacts && chown node:node artifacts
COPY --from=build /app/dist/src/ dist/src/
COPY sql/ sql/
COPY fixtures/ fixtures/
RUN chmod -R a+rX dist sql fixtures
USER node
ENTRYPOINT ["node", "dist/src/cli.js"]
CMD ["demo"]
