# Lightweight Node runtime only. No Chromium or Playwright is installed.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY . .
ENV NODE_ENV=production
EXPOSE 10000
CMD ["npm", "start"]
