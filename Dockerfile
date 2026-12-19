# toolpepper-mcp in a container, for Glama's automated checks (and anyone who prefers Docker).
# Builds from the public repo, so it also works pasted on its own. The server speaks MCP over stdio;
# mcp-proxy serves it over HTTP at :8080/mcp (streamable) and /sse.
#
#   docker build -t toolpepper-mcp .
#   docker run --rm -p 8080:8080 toolpepper-mcp                      # HTTP via mcp-proxy
#   docker run --rm -i toolpepper-mcp node /app/dist/index.js        # plain stdio
#
# To edit your own files, mount a folder and use paths inside it, e.g. -v ~/Videos:/videos → /videos/clip.mp4.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates ffmpeg \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g mcp-proxy@6.11.8

WORKDIR /app
RUN git clone --depth 1 https://github.com/mutasim806/toolpepper-mcp.git . \
  && npm ci \
  && npm run build \
  && npm prune --omit=dev

# Native FFmpeg (from Debian) is on PATH, so the server uses it instead of its built-in FFmpeg.wasm:
# much faster, and no wasm memory limit.
EXPOSE 8080
CMD ["mcp-proxy", "--port", "8080", "--", "node", "/app/dist/index.js"]
