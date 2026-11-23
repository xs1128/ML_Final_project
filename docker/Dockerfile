# Beyond Beige Babies — GPU image for the FastAPI service and JupyterLab experiments.
# Build from the project root:  docker compose -f docker/compose.yaml build
FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime

ARG UID=1000
ARG GID=1000

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# OpenCV runtime libs + git (needed to install the CLIP package used by YOLO-World)
RUN apt-get update \
 && apt-get install -y --no-install-recommends git libgl1 libglib2.0-0 curl \
 && rm -rf /var/lib/apt/lists/*

COPY docker/requirements.txt /tmp/requirements.txt
RUN pip install -r /tmp/requirements.txt \
 && rm /tmp/requirements.txt

# Non-root user matching the host UID/GID so files written to the bind mount stay editable.
# /home/app/.cache is mounted as a named volume (model weights, torch/clip/ultralytics caches).
RUN groupadd -g ${GID} app \
 && useradd -m -u ${UID} -g ${GID} -s /bin/bash app \
 && mkdir -p /home/app/.cache/weights /workspace \
 && chown -R app:app /home/app /workspace

ENV HOME=/home/app \
    YOLO_CONFIG_DIR=/home/app/.cache/ultralytics \
    TORCH_HOME=/home/app/.cache/torch \
    WEIGHTS_DIR=/home/app/.cache/weights

USER app
WORKDIR /workspace

EXPOSE 8000 8888

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
