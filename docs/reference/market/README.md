# 首页内容（线上清单）

首页案例的名称、简介、上下架和封面/样片地址由这份清单控制。改完上传即可生效，**不需要发客户端**。

- 线上地址：`https://lumoai.pro/market/catalog.json`
- 媒体目录：`https://lumoai.pro/market/media/<caseId>.jpg` 与 `<caseId>.mp4`
- 客户端缓存 5 分钟；拉取失败用上一份缓存，再失败退回随包内容并标注「离线，展示随包内容」。

## 字段

| 字段 | 说明 |
|---|---|
| `id` | 必须是客户端已内置的案例 id，白名单外会被忽略 |
| `name` | 卡片与详情页标题 |
| `summary` | 卡片下方一句说明 / 详情副标题 |
| `subject` `style` `materials` | 详情页「题材与风格」「所需素材」 |
| `provenance` | 详情页出处与许可，可只给其中几项 |
| `listed` | `false` 时首页与详情都不展示 |
| `minClientVersion` | 低于该版本的客户端禁用同款入口 |
| `coverUrl` | 线上封面（https） |
| `previewUrl` | 线上样片（https） |

清单只下发内容与媒体地址，不携带可执行代码；模板 id 仍以客户端内置为准。

## 发布

```bash
# 覆盖清单
scp docs/reference/market/catalog.json root@<host>:/var/www/lumo-market/catalog.json
# 覆盖媒体
scp <caseId>.jpg <caseId>.mp4 root@<host>:/var/www/lumo-market/media/
```

Nginx 侧 `location ^~ /market/` 指向 `/var/www/lumo-market/`。
