FROM node:20-alpine AS build

WORKDIR /app

COPY package*.json tsconfig.json ./
COPY src/ ./src/

RUN npm ci && npm run build

FROM node:20-alpine

WORKDIR /app

RUN addgroup --system nervefield && adduser --system --ingroup nervefield nervefield

COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force

COPY --from=build /app/dist ./dist

USER nervefield

EXPOSE 3000

CMD ["node", "dist/index.js"]
