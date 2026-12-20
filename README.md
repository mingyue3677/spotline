# spotline

让你的 AI 伴侣知道你在哪——但只知道你愿意让它知道的那一层。

spotline 是一个极小的自托管服务：你的手机用 [OwnTracks](https://owntracks.org/)（iOS / Android 都有，免费开源）把位置主动上报到你自己的服务器，服务器只对外给出一行经过隐私过滤的「spot 档」位置：

```
[位置] 在『家』附近 · 电量 72%。
[位置] 在外面，移动中 · 已移动约 30 分钟 · 电量低 15%。
[位置] 在外面，停留中 · 已停留约 45 分钟 · 电量 64%。
```

**不带城市名，不带街道，不带小区楼栋，不带坐标。** 伴侣看到的只有你自己起名的地点（『家』『学校』……）、在外面/移动中/停留中和持续时长、电量。

> English summary: spotline is a tiny self-hosted server that receives OwnTracks location pushes from your phone and exposes a privacy-filtered "spot tier" line for a personal AI companion — named places, away/moving/stationary durations, battery; never city/street/POI names or coordinates. No Apple ID login, no third-party cloud. MIT licensed.

## 为什么不用苹果「查找」

之前的方案是服务器登录 iCloud、每分钟轮询「查找」。能用，但苹果的可信会话大约四天就过期，要人手动重新登录，还要把 Apple ID 会话放在服务器上。

spotline 反过来：**手机主动上报**。没有苹果登录认证，没有会话过期，iPhone 和安卓都能用，位置只经过你自己的服务器。

## 隐私档位

| 档位 | 伴侣能看到什么 | 怎么开 |
| --- | --- | --- |
| **spot 档（默认）** | 你命名的地点、在外面/移动/停留及时长、电量。无城市名、无坐标 | 默认就是这一档，`GET /spot` |
| 精确模式 | 原始坐标 | 默认关。只有你亲自把环境变量 `PRECISE_UNTIL` 设成一个不久后的时间才临时打开，到期自动关闭，没有「永久开」的开关 |

其他克制设计：

- 服务器**只留最新一个点**，覆盖写入，不存轨迹、不画地图。
- OwnTracks 上报里的 `ssid` / `bssid` 等字段直接丢弃，不落盘。
- 位置旧了会老实标注「最后已知，可能已过期」，不拿旧位置装作知道你现在在哪。
- 全部接口都要 Basic 认证（你自己设的用户名/密码）。

## 服务器部署

需要 Node.js ≥ 18，无第三方依赖。

```bash
git clone https://github.com/mingyue3677/spotline.git
cd spotline
cp .env.example .env        # 改里面的用户名和密码
cp places.example.json places.json   # 改成你自己的常用地点（见下）
set -a; source .env; set +a
node server.js
```

环境变量：

| 变量 | 说明 |
| --- | --- |
| `SPOTLINE_USERNAME` | OwnTracks 和 `/spot` 共用的用户名 |
| `SPOTLINE_PASSWORD` | 长随机密码，如 `openssl rand -base64 24` 生成 |
| `PORT` | 监听端口，默认 3031 |
| `SPOTLINE_PLACES_FILE` | 常用地点文件，默认 `./places.json` |
| `SPOTLINE_DATA_FILE` | 最新点存储，默认 `./data/latest.json`（权限 600） |
| `PRECISE_UNTIL` | 可选。精确模式临时开启的截止时间（ISO 格式），不设 = 关 |

**务必放在 HTTPS 后面**（Caddy / Nginx 反向代理），不要把明文 HTTP 暴露到公网——密码和位置都在请求里。例如 Caddy：

```
location.example.com {
    reverse_proxy localhost:3031
}
```

用 systemd 常驻的话，把环境变量写进 unit 的 `Environment=` 或 `EnvironmentFile=` 即可。

## 常用地点配置（places.json）

你自己起名、自己定范围。坐标是你地点的中心点（WGS-84，即手机 GPS 原始坐标），`radiusMeters` 是命中半径：

```json
{
  "places": [
    { "name": "家", "lat": 0.0, "lon": 0.0, "radiusMeters": 300 },
    { "name": "学校", "lat": 0.01, "lon": 0.01, "radiusMeters": 300 }
  ]
}
```

（上面是示例坐标，请换成你自己的；`places.json` 已在 `.gitignore` 里，不会进仓库。）

## 手机端配置（OwnTracks）

App Store / Google Play 下载 **OwnTracks**，然后：

1. 打开 OwnTracks，点左上角 **(i)** → **Settings**（设置）。
2. **Mode（模式）选 HTTP**。⚠️ 默认是 MQTT，不切到 HTTP，填 URL 的字段不会出现——这是最容易卡住的一步。
3. **URL** 填 `https://你的域名/owntracks`。
4. 打开 **Authentication（认证）** 开关；**UserID（用户 ID）** 填你的 `SPOTLINE_USERNAME`。
5. **Password（密码）** 那一行填 `SPOTLINE_PASSWORD`。
   ⚠️ **不要把密码填进「密钥 / Encryption key」栏**——那是 OwnTracks 的端到端加密密钥，填了位置会被加密、服务器解不开，还会报 401。密钥栏保持为空。
6. Device ID 随便填（如 `iphone`），Tracker ID 填两位字母（如 `JJ`）。
7. 系统设置里把 OwnTracks 的定位权限给「**始终**」，后台 App 刷新打开。
8. 地图页监测模式选「**重要 / Significant**」：显著位置变化时自动上报，在家不动就不报，省电。长时间出行想报得更勤可以临时切「移动 / Move」，回来切回「重要」。
9. 点右上角上传按钮 → **Send Position NOW** 手动发一次验证。

主机、端口、协议、专家模式那一整页是 MQTT 用的，HTTP 模式不用管，保持默认。

## 伴侣 / AI 怎么读

```bash
curl -u alice:你的密码 https://你的域名/spot
```

返回 JSON，`line` 字段就是可以直接注入伴侣上下文的那一行，其余是结构化字段（`place` / `moving` / `durationMinutes` / `battery` / `sampledAt`）。建议伴侣在醒来或收到消息时读一次，并做去重（状态没变、间隔太短就不重复注入），免得旧位置在对话历史里累积。

## 测试

```bash
npm test
```

覆盖：认证、非 location 载荷丢弃、ssid/bssid 不落盘、命名地点命中、spot 行不含坐标、过期标注、移动检测。测试全部使用合成坐标。

## 参考来源

spot 档的隐私分层思路（只给命名地点和状态、不带城市名、只留最新点、开关由主人控制）参考了 [Minkuuuuuuu/hereabouts](https://github.com/Minkuuuuuuu/hereabouts)——一个通过 iCloud「查找」轮询给 AI 伴侣提供一行位置的项目。spotline 把采集方式换成了 OwnTracks 手机主动上报，去掉苹果登录认证，其余隐私克制保持一致。感谢原作者的设计。

## License

MIT
