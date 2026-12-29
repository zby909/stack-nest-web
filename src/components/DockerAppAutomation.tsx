import type { AppView } from '../types/app'
import DeployTokens from './DeployTokens'
import ProjectAIDeploy from './ProjectAIDeploy'

// DockerAppAutomation 将应用级授权与最短使用说明放在可直接打开的详情页。
export default function DockerAppAutomation({ app }: { app: AppView['app'] }) {
  const local = !app.image || app.image.startsWith('upload://')
  return (
    <section
      className="min-w-0 rounded-xl border border-line bg-panel p-4 sm:p-5"
      aria-label="应用自动部署"
    >
      <h2 className="mb-3 text-base font-semibold break-all">{app.name} · 自动部署</h2>
      <p className="mb-3 text-sm leading-relaxed text-muted">
        选择 Token 允许的镜像来源，每次部署使用其中一种。应用需监听 0.0.0.0:{app.port}。
        {app.healthPath && <span className="break-all">健康检查路径为 {app.healthPath}。</span>}
      </p>
      <div className="mb-3 grid gap-3 lg:grid-cols-2">
        <div className="min-w-0 rounded-lg bg-subtle p-3">
          <h3 className="text-sm font-medium">本地镜像包</h3>
          <pre className="my-2 text-xs break-all whitespace-pre-wrap">
            <code>
              {'docker save -o app.tar app:v1\nstacknest-deploy app deploy --file app.tar'}
            </code>
          </pre>
          <p className="text-xs leading-relaxed text-muted">
            上传单个 Linux amd64 镜像。
            {!local && '切换到镜像包时会清除已保存的拉取凭据。'}
          </p>
        </div>
        <div className="min-w-0 rounded-lg bg-subtle p-3">
          <h3 className="text-sm font-medium">仓库镜像</h3>
          <pre className="my-2 text-xs break-all whitespace-pre-wrap">
            <code>stacknest-deploy app deploy --image 仓库:标签</code>
          </pre>
          <p className="text-xs leading-relaxed text-muted">
            {local
              ? '选择「仓库镜像」或「两者均可」即可首次指定公开仓库镜像，之后仅限同一仓库更新。'
              : '只能更新同一仓库的标签或摘要。私有镜像的拉取凭据在后台配置。'}
          </p>
        </div>
      </div>
      <p className="mb-3 text-xs leading-relaxed text-muted">
        用 <code>app status</code> 核对权限。仅在 <code>canConfigure</code> 为 true
        时，可在检查或部署命令中加
        <code> --config-file</code> 指向私有 JSON
        补丁。未指定的配置保持不变，文件请放在仓库和构建目录外。
      </p>
      <p className="mb-5 text-xs leading-relaxed text-muted">
        GitHub Actions 中用 <code>STACKNEST_URL</code> 指定管理端地址，将 Token 保存为 Secret{' '}
        <code className="break-all">STACKNEST_DEPLOY_TOKEN</code>。CLI
        默认等待健康检查完成，更新失败不会回退应用数据。
      </p>
      <DeployTokens
        archive={local}
        resource={app.id}
        kind="app"
        actions={<ProjectAIDeploy kind="app" appId={app.id} slug={app.slug} local={local} />}
      />
    </section>
  )
}
