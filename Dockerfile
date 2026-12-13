FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY data ./data
# Local, read-only MCP server over stdio: an offline index of the Pipeworx
# catalog. It makes no network calls. The hosted gateway (see server.json and
# README) is how live data is reached.
CMD ["node", "src/index.js"]
