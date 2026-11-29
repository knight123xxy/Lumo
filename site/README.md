# Lumo 官网

独立静态站，与 `apps/web`、`apps/server` 无关，不进入客户端构建。

## 本地预览

```bash
node build.mjs                        # 生成 dist/
python3 -m http.server 4173 --directory dist
```

打开 <http://127.0.0.1:4173/>。改 `content.json` 后重新跑 `node build.mjs` 即可。

## 目录

| 文件 | 作用 |
|---|---|
| `content.json` | 全站文案、链接、数字。运营改这一个文件 |
| `build.mjs` | 把 content.json 渲染成 dist/index.html，零依赖 |
| `styles.css` | 全站样式，色彩 token 在 `:root` |
| `main.js` | 只有两处交互：复制给 Agent、技能横滑 |
| `assets/` | favicon、社交分享图 |
| `cases/` | 案例封面，来自 docs/reference/site/cases |

## 约定

- 只用两种彩色：靛蓝 `#5b5ef0`（及同色系深浅）、行动橙 `#ffa630`。其余全部中性灰。
- 橙色只做按钮与极少量强调，面积不超过一屏 5%。
- 下载一律指向 GitHub Releases，页面内不出现自有服务器直链。
- 仓库地址在 `content.json` 的 `repo` 段统一维护，改一处全站生效。

## 部署

产物是 `dist/` 里的纯静态文件，任意静态托管都能用。目标域名 `lumoai.pro`（根域），
账号服务在 `app.lumoai.pro`。部署时把 `dist/` 整个目录上传即可，不需要 Node 运行时。
