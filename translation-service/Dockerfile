# Internal translation inference service. Models are NOT baked into the image:
# mount a directory prepared with scripts/download_models.py (+ convert/approve)
# at /srv/models together with its models.lock.json.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 \
    TS_MODEL_DIR=/srv/models TS_LOCK_FILE=/srv/models/models.lock.json
RUN useradd --create-home --uid 10001 svc
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt
COPY app ./app
USER svc
EXPOSE 8088
# Bind inside the container network only; do not publish this port publicly.
CMD ["uvicorn", "--factory", "app.main:app_factory", "--host", "0.0.0.0", "--port", "8088", "--workers", "1"]
