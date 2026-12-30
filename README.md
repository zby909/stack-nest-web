<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/stacknest-banner-dark.svg">
    <img src="docs/images/stacknest-banner.svg" alt="StackNest — Your projects. Your server." width="1280">
  </picture>

  <p><strong>StackNest 管理台前端，支持桌面和手机。</strong></p>
  <p>在自己的服务器上发布静态站点、运行 Docker 应用。也可以用本地示例数据体验管理台。</p>

  <p>
    <a href="#本地体验管理台"><strong>本地体验（无需后端）</strong></a> ·
    <a href="https://github.com/zby909/stack-nest-server/blob/main/docs/deployment/INSTALL_RELEASE.md">部署完整平台</a> ·
    <a href="docs/README.md">前端文档</a> ·
    <a href="https://github.com/zby909/stack-nest-server/blob/main/docs/usage/README.md">使用指南</a> ·
    <a href="https://github.com/zby909/stack-nest-server">Server 仓库</a>
  </p>

  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2563eb?style=flat-square" alt="Apache-2.0 license"></a>
    <a href="package.json"><img src="https://img.shields.io/badge/UI-React-149eca?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React UI"></a>
    <a href="tsconfig.app.json"><img src="https://img.shields.io/badge/code-TypeScript-3178c6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript"></a>
    <a href="https://github.com/zby909/stack-nest-web/actions/workflows/check.yml"><img src="https://github.com/zby909/stack-nest-web/actions/workflows/check.yml/badge.svg" alt="Web checks"></a>
  </p>
</div>

## 本地体验管理台

`pnpm design` 用本地示例数据运行管理台的实际 React 页面，无需启动后端、数据库或 Docker。

准备 **Node.js 24** 和 [package.json](package.json) 指定的 pnpm，在本仓库根目录运行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm design
```

打开 <http://127.0.0.1:4176/projects>，默认以示例超级管理员身份进入。业务数据只读，无法保存、发布或删除。

- 在「作品预览 → 版本」中比较待发布版和正式版的文件变化。
- 打开「Docker 应用 → 团队文档 API」，查看健康状态和资源用量。

也可以直接[浏览全部截图](stacknest-html-design-neutral/README.md)。下载仓库后，双击 `stacknest-html-design-neutral/index.html` 即可离线查看图册。

## 发布静态网站

上传单个 HTML 文件或 ZIP、RAR 压缩包，中断后可续传。压缩包没有默认的 `index.html` 时，按文件名或路径搜索并选择首页，无需重新上传。通过独立链接预览待发布版，确认后发布到正式地址。项目页可查看空间占用，也可回退到上一正式版。

![静态项目管理界面](docs/images/projects-desktop.png)

## 管理 Docker 应用

可先创建空应用，配置端口、环境变量和持久化目录，再上传镜像包或指定仓库镜像。在应用详情中可以启停服务、查看日志和健康状态，以及 CPU、内存和磁盘用量。

- **自动部署**时，可为每个 Token 选择镜像来源，允许上传本地镜像包、使用仓库镜像或两者兼有。默认只更新镜像。勾选「允许修改应用配置」后，可随部署提交私有 JSON 补丁。
- **回退镜像**前，在「更多 → 部署记录」中核对上一版镜像。确认旧版能读取现有数据后，点击「回退到此镜像」。切换会短暂中断正在运行的服务。回退沿用当前配置，不回退持久化文件和数据库。

![Docker 应用与运行状态](docs/images/docker-desktop.png)

<details>
  <summary><strong>手机布局 · 深色主题与平台诊断</strong></summary>
  <br>
  <p align="center"><img src="docs/images/projects-mobile.png" alt="手机上的项目列表" width="320"></p>
  <img src="docs/images/system-desktop.png" alt="深色主题下的服务器状态与平台诊断">
</details>

[Visual previews](.github/workflows/visuals.yml) 工作流使用示例数据生成截图。合入 `main` 后，工作流自动更新 `docs/images/` 中有变化的截图。

## 前端开发

管理台使用 React、TypeScript、Vite、Tailwind CSS 4、Ant Design 和 Axios。

- **修改界面**时，运行 `pnpm design`。修改 `src/` 中的组件和样式后，页面会热更新。
- **联调后端**时，先启动 [Go API 与开发数据库](https://github.com/zby909/stack-nest-server/blob/main/docs/architecture/DEVELOPMENT.md)，再运行 `pnpm dev`。默认访问 <http://localhost:5173>。Vite 将 API 和静态预览请求转发到 `localhost:8080`。

### 检查与构建

```bash
pnpm exec playwright install chromium webkit
pnpm check
pnpm build
```

`pnpm check` 运行类型检查、Lint 和浏览器回归。Chromium 覆盖桌面和手机布局，部分场景还会用 WebKit 模拟 iPhone。

`pnpm build` 将构建产物写入 `dist/`。生产环境由平台的 Nginx 提供静态文件。

[开发说明](docs/DEVELOPMENT.md) · [测试说明](docs/TESTING.md) · [构建配置](docs/DEPLOYMENT.md)

## 参与项目

- 在 [Server Issues](https://github.com/zby909/stack-nest-server/issues) 讨论功能建议和整体设计。提交界面改动前请阅读[贡献指南](CONTRIBUTING.md)。
- [架构说明](https://github.com/zby909/stack-nest-server/blob/main/docs/architecture/README.md)介绍组件分工、前后端连接和维护方式。

Copyright 2026 zby909 and StackNest contributors. 使用 [Apache-2.0](LICENSE) 许可，第三方内容保留原许可，见 [NOTICE](NOTICE)。
