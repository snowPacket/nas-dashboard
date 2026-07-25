# NAS Infrastructure Inventory & Recovery Guide

> **生成时间**: 2026-07-26 CST  
> **生成方式**: 从运行中 NAS 实时扫描 (`docker inspect`、`docker ps`、`docker network ls`)  
> **容器总数**: 10 (全部 running)  
> **适用 NAS**: Synology DS920+ (cNASone), DSM 7.2.1

---

## 1. NAS 基础信息

| 属性 | 值 |
|------|-----|
| Hostname | cNASone |
| DSM 版本 | 7.2.1 (build 69057) |
| Kernel | 5.10.55+ |
| Docker Engine | 24.0.2 |
| Docker Compose | 2.20.1 |
| 存储驱动 | btrfs |
| 容器总数 | 10 (Running: 10, Stopped: 0) |
| SSH 别名 | `codex-nas-ts` (Tailscale 100.109.238.89), `cNAS-local` (LAN 192.168.1.30) |
| Docker CLI | `/usr/local/bin/docker` (不用 sudo, jcw 在 docker 组) |
| Compose CLI | `/usr/local/bin/docker-compose` |
| 磁盘 | /volume1 219G (16% used), /volume3 70T (45% used) |

### 网络概览

- **host 网络**: tailscale, nas-api 使用（直接绑定宿主机网络）
- **独立 bridge 网络**: 每个 compose 项目自动创建独立网络
- **默认 bridge**: radarr, prowlarr 使用（旧式，无 compose 管理）
- **访问方式**:
  - Tailscale (100.109.238.89) → 远程 SSH + HTTPS
  - LAN (192.168.1.30:22) → 本地 SSH 备用入口

---

## 2. Docker 容器清单

### Tier 0 — 基础设施

| Container | tailscale |
|-----------|-----------|
| Image | `ghcr.io/tailscale/tailscale:latest` |
| Compose Project | `tailscale` |
| Compose File | `/volume1/docker/tailscale/compose.yaml` |
| Restart Policy | **always** |
| Network Mode | host |
| Ports | (host network, 无端口映射) |
| Volumes | `/volume1/docker/tailscale` → `/var/lib/tailscale` (rw) |
| Purpose | Tailscale VPN 入口，提供 NAS 远程 SSH 访问 |
| Tier | 0 (Critical) |
| Recovery Command | `cd /volume1/docker/tailscale && /usr/local/bin/docker-compose up -d` |

| Container | nas-api |
|-----------|---------|
| Image | `nas-api:latest` (本地构建) |
| Compose Project | `nas-api` |
| Compose File | `/volume1/docker/nas-api/docker-compose.yaml` |
| Restart Policy | **always** |
| Network Mode | host |
| Ports | 3005 (host network, 无显式映射) |
| Volumes | `/volume1/docker/nas-api/data` → `/data` (rw) |
| | `/volume1/docker/network-monitor/uptime-kuma/data/kuma.db` → `/data/kuma.db` (ro) |
| Purpose | Homepage Dashboard 后端 API，代理 Uptime Kuma、LibreSpeed、Speedtest Tracker、Media Worker 数据 |
| Tier | 0 (Critical) |
| Recovery Command | `cd /volume1/docker/nas-api && /usr/local/bin/docker-compose up -d` |

### Tier 1 — 核心服务

| Container | homepage |
|-----------|----------|
| Image | `ghcr.io/gethomepage/homepage:v1.13.2` |
| Compose Project | `homepage` |
| Compose File | `/volume1/docker/homepage/docker-compose.yaml` |
| Restart Policy | **always** |
| Network Mode | `homepage_default` (独立 bridge) |
| Ports | `3004:3000` (host:container) |
| Volumes | `/volume1/docker/homepage/config` → `/app/config` (rw) |
| | `/volume1` → `/volume1` (ro) |
| | `/var/run/docker.sock` → `/var/run/docker.sock` (ro) |
| | `/volume1/docker/homepage/config/_document_patched.js` → `/app/.next/server/pages/_document.js` (ro) |
| | `/volume1/docker/homepage/config/en_patched.html` → `/app/.next/server/pages/en.html` (ro) |
| Purpose | NAS 统一 Dashboard 前端 (port 3004)，自定义 custom.js/css 替换原生服务卡片 |
| Tier | 1 (Core) |
| Recovery Command | `cd /volume1/docker/homepage && /usr/local/bin/docker-compose up -d` |

| Container | uptime-kuma |
|-----------|-------------|
| Image | `louislam/uptime-kuma:2` |
| Compose Project | `network-monitor` |
| Compose File | `/volume1/docker/network-monitor/docker-compose.yaml` |
| Restart Policy | **always** |
| Network Mode | `network-monitor_default` (独立 bridge) |
| Ports | `3001:3001` |
| Volumes | `/volume1/docker/network-monitor/uptime-kuma/data` → `/app/data` (rw) |
| Purpose | 服务可用性监控，心跳检测 + Dashboard 心跳时间线数据源 |
| Tier | 1 (Core) |
| Recovery Command | `cd /volume1/docker/network-monitor && /usr/local/bin/docker-compose up -d` |

### Tier 2 — 后台服务

| Container | media-worker |
|-----------|-------------|
| Image | `media-worker:latest` (本地构建) |
| Compose Project | `docker` (注: 项目名不规范，应为 media-worker) |
| Compose File | `/volume1/docker/media-worker/docker/docker-compose.yaml` |
| Restart Policy | **always** |
| Network Mode | `docker_default` (独立 bridge) |
| Ports | `8080:8080` |
| Volumes | `/volume1/docker/media-worker/data` → `/data` (rw) |
| | `/volume1/docker/media-worker/logs` → `/logs` (rw) |
| | `/volume1/docker/media-worker/config` → `/app/config` (ro) |
| | `/volume3/cNASone/备份/硬盘备份` → `/media/source` (ro) |
| Purpose | 媒体扫描、缩略图生成、存储 API (Dashboard 媒体卡片数据源) |
| Tier | 2 (Background) |
| Recovery Command | `cd /volume1/docker/media-worker/docker && /usr/local/bin/docker-compose up -d` |

| Container | speedtest-tracker |
|-----------|-------------------|
| Image | `lscr.io/linuxserver/speedtest-tracker:1.14.6` |
| Compose Project | `network-monitor` |
| Compose File | `/volume1/docker/network-monitor/docker-compose.yaml` |
| Restart Policy | unless-stopped |
| Network Mode | `network-monitor_default` |
| Ports | `3003:80` |
| Volumes | `/volume1/docker/network-monitor/speedtest-tracker/config` → `/config` (rw) |
| Purpose | 公网出口测速 (Ookla)，定时自动测速 + 历史记录 |
| Tier | 2 (Background) |
| Recovery Command | `cd /volume1/docker/network-monitor && /usr/local/bin/docker-compose up -d` |

| Container | librespeed |
|-----------|------------|
| Image | `lscr.io/linuxserver/librespeed:latest` |
| Compose Project | `network-monitor` |
| Compose File | `/volume1/docker/network-monitor/docker-compose.yaml` |
| Restart Policy | unless-stopped |
| Network Mode | `network-monitor_default` |
| Ports | `3002:80` |
| Volumes | `/volume1/docker/network-monitor/librespeed/config` → `/config` (rw) |
| Purpose | 内网/局域网测速 (浏览器端)，手动触发，结果存 Web UI |
| Tier | 2 (Background) |
| Recovery Command | `cd /volume1/docker/network-monitor && /usr/local/bin/docker-compose up -d` |

| Container | glances |
|-----------|---------|
| Image | `nicolargo/glances:latest` |
| Compose Project | `glances` |
| Compose File | `/volume1/docker/glances/docker-compose.yaml` |
| Restart Policy | unless-stopped |
| Network Mode | `glances-net` (独立 bridge) |
| Ports | `61208:61208` |
| Volumes | `/dev` → `/dev` (ro), `/proc` → `/proc` (rw), `/sys` → `/sys` (ro), `/var/run/docker.sock` → `/var/run/docker.sock` (ro) |
| Purpose | 系统资源监控 (CPU, RAM, Disk, Docker stats) |
| Tier | 2 (Background) |
| Recovery Command | `cd /volume1/docker/glances && /usr/local/bin/docker-compose up -d` |

### Tier 3 — 媒体服务 (无 Compose 文件)

| Container | radarr |
|-----------|--------|
| Image | `docker.1ms.run/linuxserver/radarr:latest` |
| Compose Project | **NONE** (纯 Container Manager 创建) |
| Compose File | **NONE** |
| Restart Policy | always |
| Network Mode | `bridge` (默认) |
| Ports | `7878:7878` |
| Volumes | `/volume1/docker/radarr` → `/config` (rw) |
| | `/volume3/cNASone/影视/电影` → `/movies` (rw) |
| | `/volume3/cNASone/影视/电影` → `/downloads` (rw) |
| Purpose | 电影管理 (Radarr) |
| Tier | 3 (Media) |
| Recovery Command | **无 compose 文件，需手动 docker run 或在 CM 中操作** |

| Container | prowlarr |
|-----------|----------|
| Image | `docker.1ms.run/linuxserver/prowlarr:latest` |
| Compose Project | **NONE** (纯 Container Manager 创建) |
| Compose File | **NONE** |
| Restart Policy | always |
| Network Mode | `bridge` (默认) |
| Ports | `9696:9696` |
| Volumes | `/volume1/docker/prowlarr` → `/config` (rw) |
| | `/volume3/cNASone/影视/电影` → `/downloads` (rw) |
| Purpose | 索引器管理 (Prowlarr) |
| Tier | 3 (Media) |
| Recovery Command | **无 compose 文件，需手动 docker run 或在 CM 中操作** |

---

## 3. Compose 项目结构

```
/volume1/docker/
├── tailscale/
│   └── compose.yaml            ← 项目: tailscale, 1 服务
├── nas-api/
│   └── docker-compose.yaml     ← 项目: nas-api, 1 服务
├── homepage/
│   └── docker-compose.yaml     ← 项目: homepage, 1 服务
├── media-worker/
│   └── docker/
│       ├── docker-compose.yaml ← 项目: docker, 1 服务 (项目名不规范)
│       └── Dockerfile
├── network-monitor/
│   └── docker-compose.yaml     ← 项目: network-monitor, 3 服务 + 1 profile
│       ├── uptime-kuma
│       ├── librespeed
│       ├── speedtest-tracker
│       └── iperf3 (profile: diag)
├── glances/
│   └── docker-compose.yaml     ← 项目: glances, 1 服务
├── radarr/                     ← 无 compose 文件! (仅数据目录)
├── prowlarr/                   ← 无 compose 文件! (仅数据目录)
├── librespeed-worker/          ← 目录存在，容器未部署
└── NAS-Infrastructure-Guide.md ← 本文件
```

### 各项目详情

**Project: tailscale**
- Path: `/volume1/docker/tailscale/compose.yaml` (19 行)
- Services: `tailscale` (1)
- Status: running (always)
- Start: `cd /volume1/docker/tailscale && /usr/local/bin/docker-compose up -d`
- 备注: 使用 `compose.yaml` (非 `docker-compose.yaml`)，restart 已手动改为 `always`

**Project: nas-api**
- Path: `/volume1/docker/nas-api/docker-compose.yaml` (38 行)
- Services: `nas-api` (1)
- Status: running (always)
- Start: `cd /volume1/docker/nas-api && /usr/local/bin/docker-compose up -d`
- 备注: 本地构建镜像 (`nas-api:latest`)，host 网络。有 `--build` 选项

**Project: homepage**
- Path: `/volume1/docker/homepage/docker-compose.yaml` (30 行)
- Services: `homepage` (1)
- Status: running (always)
- Start: `cd /volume1/docker/homepage && /usr/local/bin/docker-compose up -d`
- 备注: v1.13.2 固定版本，有 patched JS/HTML 文件挂载

**Project: docker** (media-worker)
- Path: `/volume1/docker/media-worker/docker/docker-compose.yaml` (57 行)
- Services: `media-worker` (1)
- Status: running (always)
- Start: `cd /volume1/docker/media-worker/docker && /usr/local/bin/docker-compose up -d`
- 备注: 项目名不规范 (`docker` 而非 `media-worker`)，compose 在子目录 `docker/` 下

**Project: network-monitor**
- Path: `/volume1/docker/network-monitor/docker-compose.yaml` (85 行)
- Services: `uptime-kuma`, `librespeed`, `speedtest-tracker`, `iperf3` (profile: diag)
- Status: 前 3 个 running，iperf3 未启动 (profile diag)
- Start (全部): `cd /volume1/docker/network-monitor && /usr/local/bin/docker-compose up -d`
- Start (含 iperf3): `cd /volume1/docker/network-monitor && /usr/local/bin/docker-compose --profile diag up -d`
- 备注: 使用 `.env` 文件管理环境变量 (PUID, PGID, TZ, 密钥等)

**Project: glances**
- Path: `/volume1/docker/glances/docker-compose.yaml` (30 行)
- Services: `glances` (1)
- Status: running (unless-stopped)
- Start: `cd /volume1/docker/glances && /usr/local/bin/docker-compose up -d`

---

## 4. 网络架构

### Docker 网络分配

```
┌─────────────────────────────────────────────────────────┐
│                     Docker Networks                      │
├───────────────────┬──────────┬──────────────────────────┤
│ Network           │ Driver   │ Containers               │
├───────────────────┼──────────┼──────────────────────────┤
│ host              │ host     │ tailscale, nas-api       │
│ bridge (default)  │ bridge   │ radarr, prowlarr         │
│ network-monitor   │ bridge   │ uptime-kuma, librespeed, │
│                   │          │ speedtest-tracker        │
│ homepage_default  │ bridge   │ homepage                 │
│ docker_default    │ bridge   │ media-worker             │
│ glances-net       │ bridge   │ glances                  │
│ nas-api_default   │ bridge   │ (空，无容器)             │
└───────────────────┴──────────┴──────────────────────────┘
```

### ASCII 拓扑图

```
                         Internet
                            │
                     [Tailscale VPN]
                     (host network)
                            │
                    ┌───────┴───────┐
                    │   NAS:3004    │
                    │   Homepage    │
                    │  (Dashboard)  │
                    └───┬───┬───┬───┘
                        │   │   │
              ┌─────────┘   │   └─────────┐
              │             │             │
     nas-api:3005    uptime-kuma:3001  media-worker:8080
     (host net)      (net-monitor)    (docker_default)
              │             │             │
      ┌───────┤      ┌──────┴──────┐      │
      │kuma.db│      │kuma.db      │      │index.db
      │(ro)   │      │(rw)         │      │(181MB)
      └───────┘      └─────────────┘      │
                                          │
         ┌────────────┬────────────┐      │
  librespeed:3002  speedtest:3003  glances:61208
  (net-monitor)   (net-monitor)   (glances-net)
         │              │              │
    [内网测速]    [公网测速]    [系统监控]

  ┌──────────┐  ┌──────────┐
  │  radarr  │  │ prowlarr │
  │  :7878   │  │  :9696   │
  │(default  │  │(default  │
  │ bridge)  │  │ bridge)  │
  └──────────┘  └──────────┘
```

### 关键网络依赖

- **tailscale** 必须在 host 网络上运行才能接管 NAS 网络栈
- **nas-api** 在 host 网络上运行，通过 bind mount 直接读取 uptime-kuma 的 `kuma.db` (只读)
- **homepage** 读取 `/var/run/docker.sock` (ro) 获取容器状态
- **network-monitor** 内 3 个服务共享同一 bridge 网络，可通过容器名互访
- **radarr/prowlarr** 使用默认 bridge，与其他 compose 网络隔离

---

## 5. 数据持久化分析

### 数据库文件清单

| 文件 | 大小 | 容器 | 用途 |
|------|------|------|------|
| `/volume1/docker/network-monitor/uptime-kuma/data/kuma.db` | 704K | uptime-kuma | 监控配置 + 心跳历史 |
| `/volume1/docker/nas-api/data/nasapi.db` | 12K | nas-api | LibreSpeed 测速结果 (本地) |
| `/volume1/docker/network-monitor/speedtest-tracker/config/database.sqlite` | 724K | speedtest-tracker | 公网测速历史 |
| `/volume1/docker/media-worker/data/index.db` | 181M | media-worker | 媒体索引 + 缩略图元数据 |
| `/volume1/docker/radarr/radarr.db` | 1.8M | radarr | 电影库 |
| `/volume1/docker/prowlarr/prowlarr.db` | 508K | prowlarr | 索引器配置 |

### 关键配置目录

| 路径 | 内容 | 备份优先级 |
|------|------|-----------|
| `/volume1/docker/tailscale/` | Tailscale state (derpmap, profile-data, files/) | CRITICAL |
| `/volume1/docker/homepage/config/` | Dashboard 配置 (services.yaml, custom.js, custom.css, settings.yaml) | HIGH |
| `/volume1/docker/network-monitor/uptime-kuma/data/` | kuma.db + screenshots + upload | HIGH |
| `/volume1/docker/nas-api/data/` | nasapi.db (LibreSpeed 结果) | MEDIUM |
| `/volume1/docker/media-worker/config/` | media-worker config.yaml | LOW (可从 git 恢复) |
| `/volume1/docker/network-monitor/speedtest-tracker/config/` | 测速历史 sqlite | LOW |

### Volume / Bind Mount 详细

**uptime-kuma**
```
容器路径: /app/data
宿主机:   /volume1/docker/network-monitor/uptime-kuma/data/
包含:     kuma.db, kuma.db-shm, kuma.db-wal, db-config.json, screenshots/, upload/
```

**nas-api**
```
容器路径: /data
宿主机:   /volume1/docker/nas-api/data/
包含:     nasapi.db (12K LibreSpeed 结果)

容器路径: /data/kuma.db (只读)
宿主机:   /volume1/docker/network-monitor/uptime-kuma/data/kuma.db
注:      直接挂载 uptime-kuma 的 SQLite 文件，实时只读访问
```

**homepage**
```
容器路径: /app/config
宿主机:   /volume1/docker/homepage/config/
包含:     services.yaml, custom.js, custom.css, settings.yaml,
         widgets.yaml, bookmarks.yaml, docker.yaml, kubernetes.yaml

容器路径: /volume1 (只读)
宿主机:   /volume1/
注:      允许 Dashboard 读取 NAS 文件系统信息

容器路径: /var/run/docker.sock (只读)
注:      允许 Dashboard 读取 Docker 容器状态
```

**media-worker**
```
容器路径: /data
宿主机:   /volume1/docker/media-worker/data/
包含:     index.db (181M), thumbs/ (~76K 缩略图文件)

容器路径: /media/source (只读)
宿主机:   /volume3/cNASone/备份/硬盘备份/
注:      媒体源文件，只读挂载
```

**radarr/prowlarr**
```
radarr:
  /config:    /volume1/docker/radarr/  (radarr.db 1.8M + logs.db 340K)
  /movies:    /volume3/cNASone/影视/电影 (rw)
  /downloads: /volume3/cNASone/影视/电影 (rw)

prowlarr:
  /config:    /volume1/docker/prowlarr/  (prowlarr.db 508K + logs.db 840K)
  /downloads: /volume3/cNASone/影视/电影 (rw)
```

---

## 6. 服务用途说明

### tailscale
- **用途**: NAS 远程 SSH 入口，VPN 隧道
- **重要程度**: Critical (无此则无法远程访问 NAS)
- **依赖**: 网络出口
- **恢复优先级**: 1
- **监控**: `tailscale status` 检查在线状态

### nas-api
- **用途**: Homepage Dashboard 所有 API 数据入口
- **重要程度**: Critical (Dashboard 全部卡片依赖此服务)
- **依赖**: uptime-kuma (kuma.db 只读), Media Worker (HTTP proxy), Speedtest Tracker (HTTP proxy)
- **恢复优先级**: 2 (需 uptime-kuma 先启动)

### homepage
- **用途**: NAS 统一 Dashboard 前端 (port 3004)
- **重要程度**: Core (主控面板)
- **依赖**: nas-api, /var/run/docker.sock, 自定义 custom.js/css
- **恢复优先级**: 3 (需 nas-api 先启动)

### uptime-kuma
- **用途**: 服务可用性监控 + Dashboard 心跳时间线数据源
- **重要程度**: Core (监控 + 数据源)
- **依赖**: 无外部依赖
- **恢复优先级**: 2 (nas-api 读取其 kuma.db)

### media-worker
- **用途**: 媒体库扫描、缩略图生成、存储 API (Dashboard 媒体卡片源)
- **重要程度**: Background (不影响 Dashboard 核心功能)
- **依赖**: /volume3 媒体源只读挂载
- **恢复优先级**: 4

### speedtest-tracker
- **用途**: 公网出口速度测试 (Ookla)
- **重要程度**: Low
- **已知问题**: HTTP 429 (provider rate limit)，间歇不可用
- **恢复优先级**: 5

### librespeed
- **用途**: 局域网内网测速 (浏览器端)
- **重要程度**: Low
- **恢复优先级**: 5

### glances
- **用途**: Docker/系统 资源监控 (CPU, RAM, Disk, Network)
- **重要程度**: Low
- **恢复优先级**: 5

### radarr
- **用途**: 电影管理
- **重要程度**: Media
- **恢复优先级**: 6 (无 compose 文件)

### prowlarr
- **用途**: BT 索引器管理
- **重要程度**: Media
- **恢复优先级**: 6 (无 compose 文件)

---

## 7. Disaster Recovery

### Scenario 1: 单个容器异常停止

```bash
# 检查状态
ssh cNAS-local
/usr/local/bin/docker ps -a

# 如果有 Exited 容器:
# Compose 管理的:
cd /volume1/docker/<project>
/usr/local/bin/docker-compose up -d

# 非 Compose 的 (radarr/prowlarr):
/usr/local/bin/docker start radarr
/usr/local/bin/docker start prowlarr
```

### Scenario 2: Docker Compose 服务批量恢复

```bash
# 按依赖顺序:
# 1. 基础设施
cd /volume1/docker/tailscale && /usr/local/bin/docker-compose up -d

# 2. 监控（nas-api 依赖 kuma.db）
cd /volume1/docker/network-monitor && /usr/local/bin/docker-compose up -d

# 3. API
cd /volume1/docker/nas-api && /usr/local/bin/docker-compose up -d

# 4. Dashboard
cd /volume1/docker/homepage && /usr/local/bin/docker-compose up -d

# 5. 后台服务
cd /volume1/docker/media-worker/docker && /usr/local/bin/docker-compose up -d

# 6. 辅助
cd /volume1/docker/glances && /usr/local/bin/docker-compose up -d
```

### Scenario 3: NAS 重启后检查清单

```
[ ] Docker daemon 是否运行:     /usr/local/bin/docker ps
[ ] tailscale 是否在线:         /usr/local/bin/docker ps --filter name=tailscale
[ ] 能否 SSH 通过 Tailscale:    ssh codex-nas-ts "echo OK"
[ ] homepage 是否可达:          curl -s http://100.109.238.89:3004 | head
[ ] nas-api 是否健康:           curl -s http://100.109.238.89:3005/api/uptime
[ ] uptime-kuma 是否运行:       /usr/local/bin/docker ps --filter name=uptime-kuma
[ ] media-worker 健康检查:      /usr/local/bin/docker ps --filter name=media-worker --filter health=healthy
[ ] 所有 10 容器状态:           /usr/local/bin/docker ps -a
```

### Scenario 4: 完全重建 NAS (Docker 层面)

恢复顺序 (严格按依赖):

```
Phase 1: 网络 + 入口
  cd /volume1/docker/tailscale && /usr/local/bin/docker-compose up -d
  验证: docker ps | grep tailscale && ssh codex-nas-ts "echo OK"

Phase 2: 监控数据库
  cd /volume1/docker/network-monitor && /usr/local/bin/docker-compose up -d
  验证: curl -s http://localhost:3001 (uptime-kuma)

Phase 3: API 层
  cd /volume1/docker/nas-api && /usr/local/bin/docker-compose up -d
  验证: curl -s http://localhost:3005/api/uptime

Phase 4: Dashboard
  cd /volume1/docker/homepage && /usr/local/bin/docker-compose up -d
  验证: curl -s http://localhost:3004

Phase 5: 媒体 + 监控
  cd /volume1/docker/media-worker/docker && /usr/local/bin/docker-compose up -d
  cd /volume1/docker/glances && /usr/local/bin/docker-compose up -d

Phase 6: Media 服务 (手动恢复，无 compose)
  # radarr 和 prowlarr 需在 Container Manager 中手动启动
  # 或通过 docker start 命令:
  /usr/local/bin/docker start radarr prowlarr
```

---

## 8. 当前已知风险

### radarr / prowlarr — 无 Compose 文件
- **状态**: 运行正常
- **风险等级**: HIGH
- **风险**: 容器删除后无法通过 compose 模板重建。镜像使用 `docker.1ms.run` 代理 (中国大陆镜像加速)，未来可能失效
- **建议**: 从当前运行容器反向生成 compose 文件并保存
- **已知参数 (可恢复)**:
  - Image: `linuxserver/radarr:latest`, `linuxserver/prowlarr:latest`
  - Ports: 7878, 9696
  - Volumes: `/volume1/docker/radarr:/config`, `/volume3/cNASone/影视/电影:/movies`, `/volume3/cNASone/影视/电影:/downloads`
  - Network: default bridge

### LibreSpeed Worker — 未部署
- **状态**: 目录 `/volume1/docker/librespeed-worker/` 已创建，本地文件已准备，但容器未构建
- **影响**: Dashboard 无自动测速数据，仅显示 2025-07-25 的手动结果

### DSM Container Manager 双重管理
- **风险**: CM 可通过 Docker socket 对所有 10 个容器发起 stop/start。2026-07-25 曾发生 CM 批量 stop 事件
- **缓解**: Tier 0-2 核心服务已改为 `restart: always`，可防御 CM stop 操作
- **残余风险**: Tier 2 辅助服务 (glances, speedtest, librespeed) 使用 `unless-stopped`，CM stop 后不会自动恢复

### speedtest-tracker HTTP 429
- **状态**: 与 Ookla 测速服务端存在 rate-limit 冲突
- **影响**: 自动测速可能失败，Dashboard 可能显示异常

### media-worker compose 项目名不规范
- **项目名**: `docker` (应为 `media-worker`)
- **影响**: 低，不影响运行，但 `docker network ls` 中显示为 `docker_default`，容易混淆
- **修复**: 需在 compose 文件中显式设置 `name: media-worker` (当下不建议变更，以免关联问题)

---

## 9. Restart Policy 总表

| Container | Restart | Tier | 保护级别 |
|-----------|---------|------|---------|
| tailscale | **always** | 0 Critical | CM stop 后自动恢复 |
| nas-api | **always** | 0 Critical | CM stop 后自动恢复 |
| homepage | **always** | 1 Core | CM stop 后自动恢复 |
| uptime-kuma | **always** | 1 Core | CM stop 后自动恢复 |
| media-worker | **always** | 2 Background | CM stop 后自动恢复 |
| glances | unless-stopped | 2 Background | CM stop 后需手动恢复 |
| speedtest-tracker | unless-stopped | 2 Background | CM stop 后需手动恢复 |
| librespeed | unless-stopped | 2 Background | CM stop 后需手动恢复 |
| radarr | always (无 compose) | 3 Media | CM stop 后自动恢复 |
| prowlarr | always (无 compose) | 3 Media | CM stop 后自动恢复 |

**修改记录** (2026-07-26):
- nas-api: `unless-stopped` → `always`
- homepage: `unless-stopped` → `always`
- uptime-kuma: `unless-stopped` → `always`
- media-worker: `unless-stopped` → `always`
- tailscale 已在之前在 compose 文件中改为 `always`

---

## 10. 维护建议

### 每日
- 无需主动操作 (Dashboard 自动刷新，Uptime Kuma 自动监控)

### 每周
- 看一眼 Dashboard: `http://100.109.238.89:3004`，确认所有卡片在线
- 检查 Uptime Kuma: `http://100.109.238.89:3001`，确认无异常告警

### 每月
```bash
# SSH 到 NAS 执行:
/usr/local/bin/docker ps -a          # 确认全部 10 容器 running
df -h /volume1 /volume3               # 确认磁盘空间 (> 20% 可用)
free -h                               # 内存状态
```

### 季度
- 检查 Docker 镜像更新: `docker compose pull` (每个项目)
- 备份关键数据库:
```bash
# uptime-kuma
cp /volume1/docker/network-monitor/uptime-kuma/data/kuma.db \
   /volume1/docker/network-monitor/uptime-kuma/data/kuma.db.bak.$(date +%Y%m%d)

# homepage config
cp -r /volume1/docker/homepage/config \
     /volume1/docker/homepage/config/backup-$(date +%Y%m%d_%H%M%S)
```

### 重大修改前
1. **备份 compose 文件**: `/volume1/docker/**/docker-compose.yaml` 和 `compose.yaml`
2. **备份配置**: `/volume1/docker/homepage/config/`
3. **备份关键数据库**: kuma.db, nasapi.db, index.db, 各 arr 的 db
4. **记录当前状态**: `docker ps -a > /volume1/docker/docker-ps-$(date +%Y%m%d).txt`

### 联系信息
- NAS hostname: cNASone
- Tailscale IP: 100.109.238.89
- LAN IP: 192.168.1.30
- SSH: `ssh codex-nas-ts` 或 `ssh cNAS-local`
- Docker compose 路径: `/usr/local/bin/docker-compose`
- Docker CLI 路径: `/usr/local/bin/docker`

---

*本文档由自动化扫描生成于 2026-07-26。所有数据来自运行中 NAS 的实时 `docker inspect` 输出。*
*下次更新建议: 任何容器/服务新增或移除后。*