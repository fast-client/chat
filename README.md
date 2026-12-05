# Fast Chat

纯前端实时聊天室：HTML + CSS + 原生 JS，后端是 **Firebase Realtime Database**。没有构建步骤，丢到 GitHub Pages 就能用。

## 功能

- 房间制聊天，链接即房间（`index.html#房间名`），把链接发给谁，谁就进同一间
- 消息实时同步，进房自动拉最近 120 条
- 在线人数、正在输入提示、断线自动重连
- Enter 发送，Shift + Enter 换行；昵称存在本地，随时可改
- 深色界面，手机端侧边栏抽屉

## 接上 Firebase（大约 5 分钟）

1. 打开 <https://console.firebase.google.com/>，新建项目（可以关掉 Analytics）。
2. 左侧「构建 → Realtime Database」→ 创建数据库，位置随选，规则先选「测试模式」。
3. 记下数据库地址，形如 `https://xxx-default-rtdb.firebaseio.com` 或 `https://xxx-default-rtdb.asia-southeast1.firebasedatabase.app`。
4. 「项目设置 → 常规 → 你的应用 → SDK 设置和配置」复制 web 配置，填进 `assets/firebase-config.js`。**`apiKey` 和 `databaseURL` 必填。**
5. 数据库「规则」页，把 `database.rules.json` 的内容整段贴进去，发布。
6. 本地跑起来：ES module 不能用 `file://` 打开，在仓库目录执行

   ```bash
   python3 -m http.server 8080
   ```

   然后访问 <http://localhost:8080>。

配置填好后刷新，页面不会再显示引导，直接进聊天。

## 部署

- **GitHub Pages**：Settings → Pages → Source 选 `Deploy from a branch`，分支 `main`、目录 `/ (root)`。（私有仓库开 Pages 需要 Pro 套餐）
- 也可以直接放 Cloudflare Pages / Vercel / Netlify，全静态，不用任何构建命令。

## 数据结构

```
roomList/{roomId}             { name, createdBy, createdAt, last, lastBy, lastAt }
rooms/{roomId}/info           { name, createdBy, createdAt }
rooms/{roomId}/messages/{id}  { uid, name, text, ts }
presence/{roomId}/{uid}       { name, at }        // 进房写入，断线由 onDisconnect 删除
typing/{roomId}/{uid}         { name, at }        // 输入时写入，2.6 秒后自动清掉
```

## 安全说明

现在的规则是「所有人可读、消息只能新增不能改删」，带长度和字段校验，适合小圈子内部用。

如果要公开给陌生人，建议先开匿名登录（Authentication → 登录方法 → 匿名），再把规则里的 `.write` 加上 `auth != null` 判断；否则任何人都能往数据库里刷消息，规则本身挡不住频率攻击。
