# ST CG Manager · 酒馆插图库管理器

版本 0.1.1 / 预览版。将 Catbox PNG 插图库移出角色卡与世界书，只给模型发送分类名称。

## 工作流程

```text
已有随机宏 / Catbox PNG 链接
        ↓ 导入
酒馆扩展设置（角色头像文件名 → 分类 → ID）
        ↓ 每次生成仅注入分类名称
模型：<CG 常服吃饭>
        ↓ 消息接收事件随机抽取、避开近期 ID
聊天记录：<CG 常服吃饭 abc123>
        ↓ 原来的显示正则
https://files.catbox.moe/abc123.png
```

不需要迁移图片，也无需为每个分类创建正则。插件不调用额外的模型 API。图库 ID 存在酒馆当前账户的扩展设置中，随设置保存至酒馆服务端；不是 GitHub 数据。备份文件包含你的图库索引，请自行妥善保存，不要提交到公开仓库。

## 安装（不需要 GitHub 仓库）

1. 解压项目，使 `ST-CG-Manager/manifest.json`、`index.js`、`core.mjs`、`style.css` 位于同一目录。
2. 将整个 `ST-CG-Manager` 文件夹复制到 `SillyTavern/data/default-user/extensions/`（多用户部署则替换 `default-user` 为实际账户目录）。如果已有第三方扩展，也可放到相同的安装目录。不要多套一层同名文件夹。
3. 刷新酒馆，必要时重启。打开某个单角色聊天，进入扩展设置，展开 **ST CG Manager · 插图库管理器**。
4. 粘贴已有插图列表，点击“解析并合并”。例如：

```text
常服立绘:{{random::立绘abc123::立绘def456}},{{random::立绘ghi789::立绘jkl012}}
常服吃饭:{{random::吃饭mno345::吃饭pqr678}}
```

例子中的 ID 是格式示意，并非真实图片链接。插件会保留所有候选、去重，并自动提取“立绘”“吃饭”作为别名。若两个分类的别名冲突，必须使用完整分类名称。

5. 检查图片数量，先测试一个分类，再停用原世界书中含图片 ID 的条目。保持世界观与人物设定的其他条目不变。
6. 选中“启用”“自动注入分类”，模型即可用 `<CG 常服立绘>` 触发随机选择。勾选“隐藏历史 CG 标签”可在生成前从提示词副本中移除历史 CG 标签，保留实际聊天记录。

## 保留现有正则与展示样式

使用你原来的 HTML 渲染正则即可。建议将匹配规则收紧为末尾六位 ID：

```regex
/<CG\s+[^>\r\n]*?([a-zA-Z0-9]{6})\s*>/g
```

替换内容（保持原样亦可）：

```html
<div style="width: 96%; max-width: 600px; background: #fff; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); overflow: hidden; margin: 20px auto;">
    <div style="width: calc(100% - 4px); margin: 2px; border: 2px solid rgba(0,0,0,0.15); border-radius: 8px; overflow: hidden;">
        <img src="https://files.catbox.moe/$1.png" style="width: 100%; display: block;" alt="CG" loading="lazy">
    </div>
</div>
```

作用范围选择 AI Response；启用“仅格式化显示/Alter Chat Display”。不要选择仅格式化提示词；不要把 HTML 保存为实际消息文本。原有 `<CG 立绘u68alu>` 形式仍可匹配，新格式 `<CG 常服立绘 u68alu>` 同样兼容。不要同时开启两个重复的渲染正则。

## 日常管理

- 手动编辑角色消息并点击保存时，插件也会将已知分类的未解析 CG 标签转换为图片 ID。
- 已存在的聊天可通过底部“处理当前聊天未解析 CG”按钮主动修复；已有图片 ID 不会重新抽取。操作前请结束生成及消息编辑。

- 分类下拉框：选择分类，编辑名称、别名和 ID 列表。
- 批量追加：可粘贴六位 ID、`abc123.png` 或完整 `https://files.catbox.moe/abc123.png` 链接。
- 预览：按需显示前 12 张缩略图；不会一次加载所有图片。
- 排重：默认排除最近 20 张历史插图；当分类池全部用过时允许重复。
- 删除分类只删除本地索引，不删除 Catbox 文件。
- 导出当前图库：便于迁移至另一个角色；导出全部图库：保留原角色头像标识。
- 导入备份采用合并而非覆盖。若跨实例角色头像文件名不同，先打开目标角色，再用“合并至当前角色”。

## 可选组件：在酒馆内直接上传 Catbox

旧图库导入和选图功能不需要服务端插件。要使用“上传并归类”，才需要安装上传器：

1. 将本项目 `server-plugin/index.mjs` 复制为 `SillyTavern/plugins/st-cg-upload/index.mjs`。
2. 在酒馆 `config.yaml` 中设置 `enableServerPlugins: true`，重启酒馆。服务端需支持 Node.js 18+ 的 fetch/FormData/Blob。
3. 进入管理器，创建或选中分类，选择 PNG 文件，点击“上传并归类”，确认后逐张上传，返回的 ID 自动写入该分类。

上传器只接受 PNG 文件（单张最多 20 MiB），按 Catbox 官方 API 匿名上传至固定域名，不要求账户密钥。Catbox 的文件地址是公开可访问的；上传前请确认文件允许公开托管。只对用户明确选择和确认的文件发起请求；不会自动上传已有图库。失败时不自动重试，防止重复上传。服务端插件使用 ST 原生路由及登录保护，请勿对公网开放未认证的酒馆实例。

Catbox 本身支持更大的文件，本版本的 20 MiB 限制是为了控制服务端内存占用。

## 发布到 GitHub

GitHub 仓库只需要代码（不要上传自己的 `st-cg-gallery.json`、`st-cg-all.json` 或图片）。

可以使用 GitHub CLI：在解压目录中执行以下命令，确保事先安装 `gh` 并通过 `gh auth login` 登录，仓库名称未被占用。

```sh
git init
git add .
git commit -m "Initial ST CG Manager preview"
git branch -M main
gh repo create ST-CG-Manager --public --source=. --remote=origin --push
```

如果希望通过酒馆的 Install Extension URL 直接安装，使用生成的仓库主页 URL。公开仓库只含通用插件代码，图库数据留在自己的酒馆中。也可以手动安装而不创建仓库。

## 开发与测试

```sh
npm test
node --check index.js
node --check server-plugin/index.mjs
```

初版已在 Node.js 中运行 9 项核心单元测试（包括 5000 ID 导入、别名消歧、历史兼容、排重、URL 验证、备份和提示词去 ID）。已通过前端入口和服务端入口语法检查。

**尚未在实际运行的 SillyTavern 实例中做端到端测试，也未发起真实 Catbox 上传。** 集成依据 SillyTavern release 源码及官方扩展文档。首次安装建议备份聊天和图库，用一个测试角色验证渲染、刷新、重新生成、继续生成和历史 Prompt，再迁移全部数据。当前兼容用户既有 `.png` 六位 ID 协议；群聊、其他文件扩展名、账户认证上传、按目录上传和角色卡自动嵌入图库留待后续迭代。

参考：
- https://docs.sillytavern.app/for-contributors/writing-extensions/
- https://docs.sillytavern.app/for-contributors/server-plugins/
- https://github.com/SillyTavern/SillyTavern/blob/release/public/scripts/st-context.js
- https://catbox.moe/tools.php
