FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY inference/requirements.txt /app/inference/requirements.txt
RUN python3 -m venv /app/.venv-inference \
    && /app/.venv-inference/bin/python -m pip install --no-cache-dir -r /app/inference/requirements.txt
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production
ENV DIG4EL_INFERENCE_PYTHON=/app/.venv-inference/bin/python
USER node
EXPOSE 3000
CMD ["npm", "run", "start"]
