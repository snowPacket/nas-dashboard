# LibreSpeed Auto Speedtest Worker
# Multi-stage build: all dependencies resolved at build time, no runtime downloads.

# Stage 1: extract librespeed-cli from pre-downloaded tarball
FROM alpine:3.22 AS builder

RUN apk add --no-cache tar

WORKDIR /build
COPY librespeed-cli_1.0.13_linux_amd64.tar.gz ./
RUN tar xzf librespeed-cli_1.0.13_linux_amd64.tar.gz \
    && chmod +x librespeed-cli

# Stage 2: minimal runtime image
FROM alpine:3.22

# All packages installed at build time — zero runtime apk calls
RUN apk add --no-cache \
    curl \
    jq \
    coreutils \
    tzdata

# Copy librespeed-cli binary from builder
COPY --from=builder /build/librespeed-cli /usr/local/bin/librespeed-cli

# Create app directory
WORKDIR /app

# Copy scripts and config
COPY servers.json /app/servers.json
COPY run-test.sh /app/run-test.sh
COPY entrypoint.sh /entrypoint.sh

RUN chmod +x /app/run-test.sh /entrypoint.sh

ENV TZ=Asia/Shanghai

ENTRYPOINT ["/entrypoint.sh"]