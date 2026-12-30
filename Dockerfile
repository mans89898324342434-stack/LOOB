FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js index.html privacy.html manifest.webmanifest sounds.mp3 *.png *.json ./
ENV PORT=8080
CMD ["node","server.js"]
