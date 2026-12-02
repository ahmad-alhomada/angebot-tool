FROM node:22-bookworm-slim
# LibreOffice (DOCX->PDF), poppler (Vorschau-Bilder), Calibri-kompatible Schrift (Carlito) und Arial-Ersatz (Liberation)
RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer poppler-utils fonts-crosextra-carlito fonts-liberation fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=3000
VOLUME /app/data
EXPOSE 3000
CMD ["node", "server.js"]
