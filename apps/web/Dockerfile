FROM node:22-alpine
WORKDIR /workspace
COPY package.json ./package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN npm install
COPY . .
ENV NEXT_PUBLIC_API_URL=http://localhost:4000
RUN npm run build -w @clientsphere/web
EXPOSE 3000
CMD ["npm", "run", "start", "-w", "@clientsphere/web"]
