# The whole app in one package: Bun for the server, Python for the free search model.
FROM oven/bun:1.4.5 AS bun

FROM python:3.13-slim
# Some company networks need their own certificate. If so, build with --secret id=ca,src=<file>. It is not kept in the package.
RUN --mount=type=secret,id=ca if [ -f /run/secrets/ca ]; then export PIP_CERT=/run/secrets/ca; fi; \
  pip install --no-cache-dir onnxruntime==1.32.0 tokenizers==0.23.3 numpy==2.5.5
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY tools tools
COPY data data
# Put the search model in the package, so starting up needs no download
RUN --mount=type=secret,id=ca if [ -f /run/secrets/ca ]; then export SSL_CERT_FILE=/run/secrets/ca; fi; \
  echo '["ready"]' | python tools/embed.py > /dev/null
COPY package.json ./
COPY src src
COPY public public
ARG VERSION=dev
# KEEP_NOTHING: never write anyone's launch plan to disk
RUN mkdir /metrics && chown nobody /metrics
ENV VERSION=$VERSION METRICS_DB=/metrics/metrics.db KEEP_NOTHING=1 PYTHON=python PYTHONDONTWRITEBYTECODE=1 PORT=3000
USER nobody
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD ["bun", "-e", "process.exit((await fetch(`http://localhost:${process.env.PORT}/health`)).ok ? 0 : 1)"]
CMD ["bun", "src/server.ts"]
