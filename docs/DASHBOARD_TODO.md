# NAS Dashboard 优化计划

> 版本: Homepage Dashboard v0.1-stable
> 日期: 2026-07-25
> 部署节点: Synology NAS (Tailscale 100.109.238.89)
> 平台: Homepage v1.13.2 + Docker Compose

---

## 已完成功能

### 系统状态 (Glances v4)
- [x] CPU 占用率 (实时)
- [x] 内存使用量 (实时)
- [x] 磁盘剩余空间 (`/volume1`)
- [x] CPU 温度 (Package + 4 Cores)
- [x] 系统运行时间 (Uptime)

### 服务面板 (4 卡片横排)
- [x] **Media Worker** — HEALTHY 状态 + 20TB 媒体库描述 + siteMonitor 健康检查
- [x] **Uptime Kuma** — widget 集成显示 Sites Up / Sites Down / Uptime 百分比
- [x] **Speedtest Tracker** — widget 集成显示 Download / Upload / Ping 最近测速
- [x] **LibreSpeed** — 在线状态 + siteMonitor 健康检查

### 清理
- [x] 移除 Homepage 默认 services (My First Group 等)
- [x] 移除 Homepage 默认 bookmarks (Developer / Social / Entertainment)
- [x] 移除冗余 resources widget (与 Glances 重复)
- [x] 移除 self-referencing homepage 服务条目

### 布局
- [x] Widgets 区域置顶 (Glances 系统状态栏)
- [x] Services 4 列均匀排布
- [x] 深色主题 (dark + slate)

---

## 后续优化

### P1 — 增强卡片信息密度

#### Media Worker customapi
**目标**: 替代简单的 siteMonitor，通过 customapi widget 展示资产统计

需要 media-worker 暴露 `/api/status` 端点，返回:
```json
{
  "total_assets": 12345,
  "total_size": "20.3 TB",
  "disk_usage": "78%",
  "last_scan": "2026-07-25T12:00:00Z"
}
```
Homepage 配置: `type: customapi` widget 直接挂载到 Media Worker 卡片。

#### Speedtest Tracker customapi
**目标**: 增加测速历史趋势显示 (当前仅展示最近一次)

评估 Speedtest Tracker 是否有 `/api/results` 可拉取最近 N 条记录。若有，用 customapi 增强显示：
- 最近 24h 平均 Download/Upload
- 测速成功率
- 网络抖动趋势

### P2 — 布局与视觉优化

#### Glances 布局优化
**问题**: Homepage v1.13.2 不支持 widget 分组自定义 section 标题，Glances 无独立 header。

**方案**:
- 通过 `custom.css` 注入 `::before` 伪元素添加 "System Status" 标题
- 或通过 custom.js 动态插入 header DOM 节点
- 后续 Homepage 版本升级后，使用命名 widget group + layout 配置

#### Service 卡片统一高度
**问题**: 带 widget 的卡片 (Uptime Kuma / Speedtest) 与纯 siteMonitor 卡片 (Media Worker / LibreSpeed) 高度不一致。

**方案**:
- `custom.css` 固定卡片最小高度 `min-height: 180px`
- 或允许所有卡片自动扩展为等高 Flex 布局
- 排查 Homepage 是否提供 `card:` 布局选项

#### Dashboard 信息分区优化
**目标**: 将页面划分为逻辑区域：
1. **顶部**: 系统状态 (Glances) — 实时硬件指标
2. **中部**: 存储与媒体 (Media Worker + 后续 customapi) — 内容资产
3. **下部**: 网络与可用性 (Uptime Kuma + Speedtest + LibreSpeed) — 连接质量

**方案**:
- 利用 Homepage 的 group 功能将 services 分组
- services.yaml 拆分为 `Storage` / `Network` 两个 group
- settings.yaml 添加对应 layout section

---

## 限制记录

| 限制 | 详情 | 状态 |
|---|---|---|
| Glances `network` 字段 | Homepage glances widget 不支持 `network: true` (API 端有数据) | 待 v1.14+ 支持 |
| Widget 分组命名 | v1.13.2 不支持 widget 自定义 section header | 用 CSS hack 绕过 |
| Media Worker widget | 暂无 customapi 端点 | 需 media-worker 开发 |
| Docker 集成偶发 error | `/var/run/docker.sock` 权限或 socket 连接偶发 `undefined` 错误 | 预存问题，非 config 导致 |

---

## 配置文件位置

- NAS 运行配置: `/volume1/docker/homepage/config/`
- 本地 checkpoint: `nas-dashboard/config/`
- 备份: `/volume1/docker/homepage/config/backup-20260725_212707/`