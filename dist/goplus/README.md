# BSC 合约安全检测（纯静态版）

只有 3 个文件，无后端、无构建步骤：

```
index.html   页面结构
styles.css   样式
app.js       全部前端逻辑（链上 RPC、4byte、评分、渲染）
```

所有检测都在浏览器里完成，部署到任意静态托管即可。

## 本地预览

不要直接双击打开（`file://` 下部分接口会受 CORS 限制），用任意静态服务器：

```bash
python -m http.server 8080 --directory static
# 打开 http://localhost:8080
```

或：

```bash
npx serve static
```

## Cloudflare Pages 部署（推荐）

最简单的方式：**把本目录的 3 个文件单独作为一个 GitHub 仓库**。

1. 新建仓库，只放 `index.html`、`styles.css`、`app.js`。
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git，选择该仓库。
3. 构建配置：
   - Framework preset：`None`
   - Build command：留空
   - Build output directory：`/`
4. 保存部署。之后每次 push 自动更新。

如果要把本目录放在现有仓库里，则连接 Git 时把 **Root directory** 设为 `static`，Build command 留空，Build output directory 设为 `/`。

## GitHub Pages 部署

把 3 个文件放到仓库根目录（或 `/docs`），在仓库 Settings → Pages 选择对应分支和目录即可。

## 说明

- 不需要任何环境变量或 API Key；BscScan 的自动源码读取默认不可用，需要时在页面里手动粘贴 ABI。
- 4byte 函数签名结果会缓存在浏览器 `localStorage`，重复检测同一合约更快。
- 因为逻辑全在前端，BscScan Key 无法隐藏；如果需要保护 Key 或统一缓存，请使用仓库根目录的前后端版本。
- 根目录的 `goplus.html` 是拆分前的单文件版本，与本目录功能一致。
