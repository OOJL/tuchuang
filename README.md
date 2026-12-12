# ST CG Manager · 酒馆插图库管理器

版本 0.4.1 / 预览版。剧情 CG、朋友圈照片、静态表情包和动图统一管理，只给模型发送对应分类名称。


## v0.4.1：编辑后 HTML 前端兼容修复

- 移除编辑关闭后的延迟整条消息重绘、重试及 DOM 编辑器观察器；避免已渲染的 HTML/iframe 前端被覆盖成代码块。
- 在 SillyTavern 1.18.0 的消息更新/渲染事件中优先恢复 `extra.display_text`，再由其他扩展接管渲染；已出现 iframe 的消息不会被强制重绘。
- 手动迁移完成后走酒馆原生聊天重载流程，不逐条覆盖已渲染前端。
- 数据格式不变，原图库、媒体 ID、角色卡内嵌图库、正则均可保留。47 项 Node.js 自动化测试通过（含模拟事件顺序和 iframe 保护）；尚需在真实酒馆与前端扩展组合中验证。
- 从 v0.4.0 更新仅需替换 `index.js` 与 `manifest.json`；本更新包也包含同版本依赖和文档。

## v0.4.0：四类媒体图库

更新 v0.3.0 时，将更新包中的 `index.js`、`core.mjs`、`card-gallery.mjs`、`manifest.json`、`package.json` 覆盖到原扩展目录。重启并强制刷新。原 CG 数据保持兼容。图库数据、聊天记录和角色卡不在更新包中。

| 媒体类型 | 模型输出 | Catbox 扩展名 |
|---|---|---|
| CG | `<CG 微笑>` | .png |
| 图片 | `<图片 自拍>` | .png |
| JG | `[用户名]<JG 开心>` | .jpg |
| GF | `[用户名]<GF 开心>` | .gif |

在管理器的“媒体类型”下拉框选中相应类型，再将该类型的整个 random 列表粘贴并合并。不同类型的同名分类独立管理。同类型的同名分类合并去重。历史旧标签可通过“处理当前聊天媒体标签 / 迁移旧 ID”批量迁移，原有 ID 保留。已有图库中的裸六位 ID 需要选择正确的文件类型；完整 Catbox 链接会校验扩展名。旧的纯 CG 角色卡兼容读取；含新增类型的角色卡使用图库格式 v2，请双方使用 v0.4.0 或更新版本。

建议保留四套正则的 HTML 替换内容，仅将查找表达式收紧为显示层的标准格式（标签、分类和六位 ID 以空格分隔）。先迁移旧标签再使用以下表达式：

```regex
/<CG[ \t]+[^>\r\n]+?[ \t]+([a-zA-Z0-9]{6})[ \t]*>/g
/<图片[ \t]+[^>\r\n]+?[ \t]+([a-zA-Z0-9]{6})[ \t]*>/g
/<JG[ \t]+[^>\r\n]+?[ \t]+([a-zA-Z0-9]{6})[ \t]*>/g
/<GF[ \t]+[^>\r\n]+?[ \t]+([a-zA-Z0-9]{6})[ \t]*>/g
```

分别设置为 AI 输出、仅格式化显示；关闭运行于编辑时的选项。四条替换中的 Catbox 后缀分别为 png、png、jpg、gif。需要分享时将对应正则设为角色专属并同步图库。现有 PNG 上传组件不变；JG/GF 通过导入已上传的链接或 ID 管理，暂不支持直接上传。46 项自动化测试通过，真实酒馆中的渲染仍需实测。

## v0.3.0：随角色卡分享图库

**作者端（SillyTavern 1.18.0）**

1. 从 v0.2.1 更新时，关闭酒馆并将 `index.js`、`manifest.json` 和新增的 `card-gallery.mjs` 放入原扩展目录，覆盖前两个文件。旧图库及消息元数据无需重新导入。
2. 重启并强制刷新。打开已导入图库的角色，找到“角色卡共享图库”。点击“写入 / 同步图库至角色卡（分享）”并确认。
3. 等待状态显示“图库已同步至角色卡（导出时携带）”以及导出校验成功的提示，再使用酒馆原有的角色卡导出功能，导出 PNG 或 JSON。
4. 角色卡内的旧世界书图片 ID 列表应停用或移除，避免重复进入提示词。原有 CG 渲染正则如果是全局正则，请转换为角色专属正则再导出；如果已经是角色专属正则，保留即可。

**接收者端**：安装 v0.3.0 或兼容新版插件，导入角色卡并打开聊天。插件自动读取 `data.extensions.st_cg_manager_gallery`，创建当前角色图库，自动注入分类；不需要额外的 JSON 文件、图库导入或逐张分类。渲染使用原有角色专属 Catbox 正则，按酒馆提示允许该角色正则。角色卡不会自动安装第三方插件。

首次成功写入后，默认开启“修改图库后自动同步至角色卡”；可关闭此项。导出前确认同步状态，不要在保存过程中导出。每次写入后，插件会通过酒馆角色卡 JSON 导出接口检查持久化内容是否匹配。上传仍采用可选服务端组件，仅接收者选图时不需要该组件。

图库仍在本地扩展设置中留存，卡片快照只包含分类、别名、Catbox ID；聊天图片元数据及其他角色图库不写入当前卡。已有图片不重新上传，正文仍不含图片 ID。分享卡片即分享其中的图片链接索引，请仅分享你希望接收者使用的图库。

同一角色打开时不会反复合并同一快照；接收新版卡片时，如果本地图库未修改则使用新快照。如果本地和角色卡均有更新，合并并关闭自动写入，提示作者核对，避免静默覆盖。建议保留图库 JSON 备份。

v0.3.0 已通过 38 项 Node.js 自动化测试（包括 5000 ID 角色卡数据往返、同步校验失败、旧图兼容及编辑器关闭恢复）；角色卡写入和导出通过模拟接口测试，真实 SillyTavern 1.18.0 实例端到端测试待完成。


## 工作流程

```text
已有随机宏 / Catbox PNG 链接
        ↓ 导入
酒馆扩展设置（角色头像文件名 → 分类 → ID）
        ↓ 每次生成仅注入分类名称
模型：<CG 常服吃饭>
        ↓ 消息接收事件随机抽取、避开近期 ID
聊天正文：<CG 常服吃饭>；显示层：<CG 常服吃饭 abc123>
        ↓ 原来的显示正则
https://files.catbox.moe/abc123.png
```

不需要迁移图片，也无需为每个分类创建正则。插件不调用额外的模型 API。图库 ID 存在酒馆当前账户的扩展设置中，随设置保存至酒馆服务端；不是 GitHub 数据。备份文件包含你的图库索引，请自行妥善保存，不要提交到公开仓库。

## 安装（不需要 GitHub 仓库）

1. 解压项目，使 `ST-CG-Manager/manifest.json`、`index.js`、`core.mjs`、`card-gallery.mjs`、`style.css` 位于同一目录。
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

**尚未在实际运行的 SillyTavern 实例中做端到端测试，也未发起真实 Catbox 上传。** 集成依据 SillyTavern release 源码及官方扩展文档。首次安装建议备份聊天和图库，用一个测试角色验证渲染、刷新、重新生成、继续生成和历史 Prompt，再迁移全部数据。当前兼容 `.png`、`.jpg`、`.gif` 六位 ID 协议；实际多角色群聊、其他文件扩展名、账户认证上传及按目录上传留待后续迭代。

参考：
- https://docs.sillytavern.app/for-contributors/writing-extensions/
- https://docs.sillytavern.app/for-contributors/server-plugins/
- https://github.com/SillyTavern/SillyTavern/blob/release/public/scripts/st-context.js
- https://catbox.moe/tools.php
