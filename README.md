# Cactbot Trigger IntelliSense

[![Publish VSIX](https://github.com/lsl1225/cactbot-trigger-intellisense/actions/workflows/release.yml/badge.svg)](https://github.com/lsl1225/cactbot-trigger-intellisense/actions/workflows/release.yml)

在桌面版 VS Code 中编辑 cactbot raidboss 个人 JavaScript 触发器。扩展在本地分析当前文档，内置 cactbot 0.37.6 声明和 TypeScript 5.9.3。无需安装 Node.js、克隆 cactbot 或修改个人脚本。扩展不会运行脚本、连接 ACT、向项目写入文件或修改 JS 校验设置。

## 安装和开始使用

1. 在 [GitHub Releases](https://github.com/lsl1225/cactbot-trigger-intellisense/releases) 下载对应版本的 `.vsix`，或按下文步骤在本地打包。在 VS Code 1.95 或更高版本打开扩展视图，选择右上角「…」→「从 VSIX 安装…」，选择该文件。
2. 打开或新建 `user/raidboss.js`，保持 JavaScript 模式。输入 `cbset`，按 Ctrl+Space 调出建议并选择模板。按 Tab 跳转占位符，在 `triggers` 数组中输入 `cbtrigger` 插入一条触发器。
3. 在 `type` 的引号内按 Ctrl+Space，或输入 `matches.` 查看匹配字段。改为 `GainsEffect` 后，过滤条件和匹配结果会切换到效果事件。将鼠标悬停在字段或回调上可查看类型及说明。

```js
Options.Triggers.push({
  zoneId: ZoneId.MatchAll,
  initData: () => ({ count: 0 }),
  triggers: [{
    id: 'Demo Cast',
    type: 'StartsUsing',
    netRegex: { id: 'ABCD' },
    delaySeconds: (_data, m) => Number(m.castTime) / 2,
    alertText: (data, m, output) => output.warn({ who: data.party.member(m.target) }),
    run: (data) => { data.count++; },
    outputStrings: { warn: { en: 'Move, ${who}', cn: '${who} 快躲开' } },
  }],
});
```

示例中的 ID 仅供静态演示。完整样例见 `examples/raidboss.js` 和 `examples/custom.js`。可直接打开样例，试用 `ZoneId.`、`Conditions.` 和 `Responses.aoe(`。

输入 `Resp` 或 `Output` 后按 Ctrl+Space，可补全 `Responses` 或 `Outputs`。例如，`response: Responses.bigAoe('alert')` 调用预设响应。要复用多语言文本，在 `outputStrings` 中写 `tankSwap: Outputs.tankSwap`，再在回调中调用 `output.tankSwap()`。误写成 `Output.` 时，选中成员会一并补上末尾的 `s`。同名局部变量和回调参数不受影响。

在上面示例的回调里输入 `data.`，本组 `initData` 声明的 `count` 优先显示，随后是 `me`、`party` 和其余数据字段。`data.party.` 优先显示 `member`。触发器相关候选排在普通 JS 单词建议之前。继续输入时，VS Code 会根据前缀匹配程度调整排序。

## 文件识别和配置

直接在 `cactbot\user\raidboss` 目录或任意子目录新建空白 `.js` 文件即可使用 `cbset`，无需配置。支持 Windows 盘符、网络共享路径、正反斜杠和中文目录。例如 `D:\ACT\cactbot\user\raidboss\零式\一层.js`。

该目录还识别 JavaScript 模式的 `.mjs`、`.cjs` 和无扩展名文档。扩展只提供编辑辅助，不更改语言模式或游戏加载规则。个人触发器建议继续使用 `.js`。

原有的 `**/user/raidboss.js` 和 `**/user/raidboss/**/*.js` 仍然生效。其他 JavaScript 文件会检查是否有全局 `Options.Triggers.push(...)` 调用。字符串、注释、局部同名变量和 TypeScript 文件不会触发识别。

按需在 VS Code 设置中添加额外的完整路径 glob，建议使用正斜杠和 `**/` 前缀。例如，希望用 `*.trigger.js` 区分触发器脚本时，下方设置可让这种文件从空白时就获得模板，同时保持 JavaScript 语言模式。此设置只影响编辑器识别，不改变 cactbot 加载路径。关闭 `cactbotTrigger.enabled` 即可停用本扩展的提供器并清除其诊断。

```json
{
  "cactbotTrigger.enabled": true,
  "cactbotTrigger.include": ["**/my-triggers/**/*.js", "**/*.trigger.js"]
}
```

## 兼容性和提示来源

- `cactbot-trigger` 对可确定的事件名、区域成员、属性拼写、简单字面量类型冲突和静态过滤字段给出中文警告。事件名不确定时跳过依赖该事件的检查。新版 cactbot 可能包含当前版本未收录的符号。
- 保留无 ID、同 ID 覆盖、`disabled`、`zoneRegex`、`Regexes`、`NetRegexes` 和语言后缀正则写法。传统正则或动态事件无法确定字段时，候选会减少。
- 自定义命名组、数字索引、未知的 `matches` 属性和外部输出键都允许使用。关闭自动捕获后不推荐自动字段。仅从当前触发器可静态读取的 `outputStrings` 提供调用候选。配置覆盖、响应输出和动态键仍可使用。
- 优先支持直接传入对象、数组及内联回调。支持箭头、函数表达式、对象方法和重命名参数。跨文件状态、变量注册、别名、动态赋值、复杂展开或计算键只做有限推断。静态检查无法保证运行时逻辑正确。
- 默认由 VS Code 的 JS 服务显示语法错误，关闭内置校验时本扩展补位。已有 `checkJs` 或 `// @ts-check` 的项目可能看到来源为 `ts` 的全局变量未声明、隐式 any 等提示。扩展的私有声明不会注入内置服务，也不会清除其他提供器的结果。
- 需要内置服务同时识别全局变量时，可在**专门的个人触发器项目**中任选接入方式。使用本仓库源码时，可将 `src/globals.d.ts` 复制到该项目并安装开发依赖 `cactbot@0.37.6`，确保项目的 `jsconfig.json` 包含该声明。该步骤会让内置服务自行检查类型，可能产生更严格的提示，通常无需操作。

## 手动发布 GitHub Release

将 `.github/workflows/release.yml` 合入仓库默认分支后，在 GitHub 的 [Actions → Publish VSIX](https://github.com/lsl1225/cactbot-trigger-intellisense/actions/workflows/release.yml) 中选择 **Run workflow**，选定要发布的分支，再点击 **Run workflow**。普通推送、创建标签和提交 PR 都不会触发发布。

工作流使用所选提交的 `package.json` 版本号。以 `0.1.2` 为例，工作流会安装锁定依赖、运行单元测试、打包并在 VS Code 中测试安装包。全部通过后，才会为该提交创建标签 `v0.1.2`，生成发布说明，并将 `cactbot-trigger-intellisense-0.1.2.vsix` 附到 GitHub Release。发布任务使用 GitHub 自动提供的 `GITHUB_TOKEN`，需要仓库允许写入内容。无需配置个人令牌。

同名标签已存在时，工作流会停止，不会覆盖已发布版本。发布下一个修订版前，可运行 `npm version patch --no-git-tag-version`，将更新后的 `package.json` 和 `package-lock.json` 一起提交并推送，再手动触发工作流。

## 构建与验证

开发环境使用 Node.js 24。在仓库根目录依次运行以下命令。

```sh
npm ci
npm run build
npm test
npm run test:integration
npm run package
npm run test:installed
```

`build` 对源码做类型检查，沿声明依赖收集上游文件和标准库，将扩展入口与后台线程分别打包。单元测试以文本分析样例。两套宿主测试使用临时工作区、独立用户配置和扩展目录，后者通过本机 CLI 安装刚生成的 VSIX，再用空的开发扩展加载测试。仅在测试工作区切换校验设置。Windows 默认查找当前用户安装的 VS Code，可设置环境变量 `VSCODE_EXECUTABLE_PATH` 指向桌面版可执行文件。未找到时测试工具会尝试下载稳定版。

构建产物为仓库根目录的 VSIX。版本基线、实测数据和限制见源码中的 `TEST-RESULTS.md`。本项目采用 MIT 许可，cactbot 声明及官方测试样例来自提交 `009c78d3831e37f6549117e3c6385984e86c8f73`，采用 Apache-2.0 许可。第三方许可随包保存在 `dist/NOTICE.txt`。
