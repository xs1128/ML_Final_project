# VLM advice service (local vision-language model or Antigravity CLI).
# Build from the project root:  docker compose -f docker/compose.yaml build vlm
FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime

ARG UID=1000
ARG GID=1000
# Install the Antigravity CLI (`agy`) so VLM_MODE=agy works without a rebuild.
ARG INSTALL_AGY=true

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY docker/vlm-requirements.txt /tmp/requirements.txt
RUN pip install -r /tmp/requirements.txt && rm /tmp/requirements.txt

# Official installer: downloads the release manifest, verifies the SHA-512, installs the binary.
RUN if [ "$INSTALL_AGY" = "true" ]; then \
      curl -fsSL https://antigravity.google/cli/install.sh | bash -s -- --dir /usr/local/bin \
      && agy --version; \
    fi

RUN groupadd -g ${GID} app \
 && useradd -m -u ${UID} -g ${GID} -s /bin/bash app \
 && mkdir -p /home/app/.cache /home/app/.gemini /workspace \
 && chown -R app:app /home/app /workspace

# agy keeps its Google sign-in in a file under ~/.gemini (no OS keyring in a container)
ENV HOME=/home/app \
    HF_HOME=/home/app/.cache/huggingface \
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1

USER app
WORKDIR /workspace

EXPOSE 8001
CMD ["uvicorn", "vlm.server:app", "--host", "0.0.0.0", "--port", "8001"]
