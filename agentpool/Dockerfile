FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
RUN mkdir -p /app/data /app/.agentpool
ENV HOST=0.0.0.0
ENV PORT=4320
ENV DATA_DIR=/app/data
ENV BUNDLE_DIR=/app/.agentpool
EXPOSE 4320
CMD ["node", "src/server.mjs"]
