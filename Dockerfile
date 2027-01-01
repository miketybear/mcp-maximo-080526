# --- Stage 1: Builder ---
FROM node:20-alpine AS builder

WORKDIR /app

# Copy dependency manifests
COPY package*.json tsconfig.json ./

# Install all dependencies (including devDependencies to compile TS)
RUN npm ci

# Copy source code
COPY src/ ./src/

# Compile TypeScript to JavaScript
RUN npm run build


# --- Stage 2: Runner ---
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Copy dependency manifests
COPY package*.json ./

# Install only production dependencies
RUN npm ci --only=production

# Copy compiled JavaScript from builder
COPY --from=builder /app/dist ./dist

# Skills served over MCP (see src/skills.ts)
COPY skills/ ./skills/

# Directory where the DCR client store (RFC 7591) is persisted across restarts.
# Created and owned by 'node' up front since the container runs as non-root.
RUN mkdir -p /app/data && chown node:node /app/data

# Run as a non-root user for security
USER node

EXPOSE 3030

CMD ["node", "dist/index.js"]
