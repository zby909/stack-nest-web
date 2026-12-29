import { lazy, useCallback, useState } from 'react'
import { Alert, Button, Dropdown, Empty, Input, Modal, Spin, Tag, Tooltip } from 'antd'
import { getApp, listApps, operateApp } from '../api/apps'
import { getErrorMessage, imageLabel } from '../lib/format'
import type { AppAction, AppList, AppView } from '../types/app'
import { isAdmin } from '../lib/permissions'
import type { AuthUser } from '../types/auth'
import { navigate } from '../lib/router'
import { usePolling } from '../lib/usePolling'
import RouteLink from './RouteLink'
import DockerAppDisk from './DockerAppDisk'
import AppDataExport from './AppDataExport'
import TrafficSummary from './TrafficSummary'
import DockerAppLogPanel from './DockerAppLogPanel'
import DockerAppForm from './DockerAppForm'
import DockerAppLogs from './DockerAppLogs'
import DockerAppRuntime from './DockerAppRuntime'
import DockerAppProgress from './DockerAppProgress'
import DockerAppLimits from './DockerAppLimits'
import LazyPanel from './LazyPanel'

const DockerAppAutomation = lazy(() => import('./DockerAppAutomation'))
const DockerImages = lazy(() => import('./DockerImages'))
const DockerAppDomains = lazy(() => import('./DockerAppDomains'))
const DockerAppHistory = lazy(() => import('./DockerAppHistory'))

const phase = {
  empty: '待首次部署',
  pending: '等待执行',
  deploying: '正在执行',
  ready: '已部署',
  stopped: '已停止',
  error: '操作失败',
}
const actionLabel: Record<AppAction, string> = {
  start: '启动',
  stop: '停止',
  restart: '重启',
  delete: '删除',
  cancel: '取消部署',
}

// DockerApps 提供单容器 HTTP 应用管理；轮询只在可见页面执行。
export default function DockerApps({
  user,
  detail,
}: {
  user: AuthUser
  detail?: { id: string; tab: 'overview' | 'logs' | 'automation' } | null
}) {
  const detailId = detail?.id
  const [result, setResult] = useState<AppList | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<{ target: AppView | null; empty?: boolean } | null>(null)
  const [logs, setLogs] = useState<{ view: AppView; kind: 'runtime' | 'deployment' } | null>(null)
  const [deleting, setDeleting] = useState<AppView | null>(null)
  const [cancelling, setCancelling] = useState<AppView | null>(null)
  const [busyIds, setBusyIds] = useState(() => new Set<string>())
  const [showLimits, setShowLimits] = useState(false)
  const [showImages, setShowImages] = useState(false)
  const [domains, setDomains] = useState<AppView | null>(null)
  const [historyId, setHistoryId] = useState<string | null>(null)
  const history = result?.apps.find(({ app }) => app.id === historyId)?.app

  // load 只读取当前路由的应用，并保留已经收到的新代次。
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const item = detailId ? await getApp(detailId, signal) : null
        const next = item
          ? {
              apps: [item],
              available: item.available,
              limits: item.limits,
              userLimits: item.userLimits,
            }
          : await listApps(signal)
        if (!signal.aborted) {
          setResult((current) => ({
            ...next,
            apps: next.apps.map((item) => {
              const previous = current?.apps.find((old) => old.app.id === item.app.id)
              return previous && previous.app.generation > item.app.generation ? previous : item
            }),
          }))
          setError('')
        }
      } catch (failure) {
        if (!signal.aborted) {
          setError(
            getErrorMessage(
              failure,
              detailId ? '应用不存在、无权查看或暂时无法加载' : '应用列表加载失败',
            ),
          )
        }
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    },
    [detailId],
  )
  const refresh = usePolling(
    load,
    !detail || detail.tab === 'overview' ? 4000 : null,
    true,
    revision,
  )

  // applyOperation 立即展示操作回执，若轮询已读到更新的任务则保留新任务。
  const applyOperation = (updated: AppView) => {
    setResult((current) =>
      current
        ? {
            ...current,
            apps: current.apps.map((item) =>
              item.app.id === updated.app.id && item.app.generation <= updated.app.generation
                ? updated
                : item,
            ),
          }
        : current,
    )
    setRevision((value) => value + 1)
  }

  // act 立即展示新代次的排队状态，禁止反复提交同一操作。
  const act = async (target: AppView, action: AppAction) => {
    const id = target.app.id
    if (busyIds.has(id)) return
    setBusyIds((current) => new Set(current).add(id))
    setError('')
    try {
      const updated = await operateApp(target, action)
      applyOperation(updated)
      if (action === 'delete') {
        setDeleting(null)
        if (detailId) navigate('/apps')
      }
      if (action === 'cancel') setCancelling(null)
    } catch (failure) {
      setError(getErrorMessage(failure, `${actionLabel[action]}应用失败`))
    } finally {
      setBusyIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
  }

  const views =
    result?.apps.filter(({ app }) =>
      `${app.name} ${app.slug} ${app.image}`.toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? []
  return (
    <section aria-label="Docker 应用">
      {error && <Alert className="mb-4" type="error" showIcon title={error} />}
      {result && !result.available && (
        <Alert
          className="mb-4"
          type="warning"
          showIcon
          title="Docker 运行器暂时不可用，仍可创建、配置和删除空应用。"
        />
      )}
      {detail && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <RouteLink to="/apps" active={false} className="text-sm underline">
            ← 应用列表
          </RouteLink>
          <nav aria-label="应用详情标签" className="flex gap-4 text-sm">
            <RouteLink
              to={`/apps/${detail.id}`}
              active={detail.tab === 'overview'}
              className="rounded px-2 py-2 aria-[current=page]:bg-subtle"
            >
              概览与配置
            </RouteLink>
            <RouteLink
              to={`/apps/${detail.id}/logs`}
              active={detail.tab === 'logs'}
              className="rounded px-2 py-2 aria-[current=page]:bg-subtle"
            >
              运行日志
            </RouteLink>
            <RouteLink
              to={`/apps/${detail.id}/automation`}
              active={detail.tab === 'automation'}
              className="rounded px-2 py-2 aria-[current=page]:bg-subtle"
            >
              自动部署
            </RouteLink>
          </nav>
        </div>
      )}
      {!detail && (
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Input.Search
            className="sm:max-w-xs"
            placeholder="搜索应用…"
            aria-label="搜索 Docker 应用"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            allowClear
          />
          <div className="flex flex-wrap gap-2">
            {user.role === 'superadmin' && (
              <>
                <Button onClick={() => setShowImages(true)}>镜像空间</Button>
                <Button onClick={() => setShowLimits(true)}>资源配置</Button>
              </>
            )}
            <Button onClick={() => void refresh()} loading={loading}>
              刷新
            </Button>
            <Button disabled={!result} onClick={() => setEditor({ target: null, empty: true })}>
              创建空应用
            </Button>
            <Button
              type="primary"
              className="flex-1 sm:flex-none"
              disabled={!result?.available}
              onClick={() => setEditor({ target: null })}
            >
              ＋ 部署应用
            </Button>
          </div>
        </div>
      )}
      {!detail && result?.userLimits
        ? (() => {
            const personal = result.userLimits
            const overApps = personal.usedApps > personal.maxApps
            const overMemory = personal.reservedMemoryMiB > personal.totalMemoryMiB
            const overQuota = overApps || overMemory
            return (
              <section
                aria-label="我的 Docker 配额"
                className="mb-4 rounded-xl border border-line bg-panel p-3.5 shadow-sm sm:p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">我的 Docker 配额</h2>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Tag className="m-0">{personal.customized ? '自定义配额' : '默认配额'}</Tag>
                    {overQuota && (
                      <Tag color="warning" className="m-0">
                        已超额
                      </Tag>
                    )}
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="min-w-0 rounded-lg bg-subtle p-2.5">
                    <dt className="text-xs text-muted">已用应用</dt>
                    <dd className="mt-1 text-sm font-semibold">
                      {personal.usedApps} / {personal.maxApps} 个
                    </dd>
                  </div>
                  <div className="min-w-0 rounded-lg bg-subtle p-2.5">
                    <dt className="text-xs text-muted">已用内存</dt>
                    <dd className="mt-1 text-sm font-semibold">
                      {personal.reservedMemoryMiB} / {personal.totalMemoryMiB} MiB
                    </dd>
                  </div>
                  <div className="min-w-0 rounded-lg bg-subtle p-2.5">
                    <dt className="text-xs text-muted">全平台共享上限</dt>
                    <dd className="mt-1 text-sm font-semibold">
                      最多 {result.limits.maxApps} 个 · {result.limits.totalMemoryMiB} MiB
                    </dd>
                  </div>
                </dl>
                <p className="mt-2.5 text-xs leading-relaxed text-muted">
                  已停止、失败和空应用都会占用配额；新建或扩容同时受全平台共享上限限制。
                </p>
                {overQuota && (
                  <Alert
                    className="mt-3"
                    type="warning"
                    showIcon
                    title="已超出你的配额：已有应用不受影响，可维持原内存更新、降低内存或删除，暂不能新建或增加内存。"
                  />
                )}
              </section>
            )
          })()
        : !detail &&
          result?.available && (
            <p className="mb-3 text-xs text-muted">
              应用上限 {result.limits.maxApps} 个 · 内存总预算 {result.limits.totalMemoryMiB} MiB
            </p>
          )}
      {loading && !result ? (
        <div className="grid min-h-48 place-items-center">
          <Spin />
        </div>
      ) : !views.length ? (
        <div className="rounded-xl border border-line bg-panel p-8">
          <Empty
            description={
              detail ? '应用无法加载或已删除' : query ? '没有匹配的应用' : '还没有 Docker 应用'
            }
          />
        </div>
      ) : detail?.tab === 'automation' ? (
        <LazyPanel>
          <DockerAppAutomation key={detail.id} app={views[0].app} />
        </LazyPanel>
      ) : detail?.tab === 'logs' ? (
        <div className="min-w-0 rounded-xl border border-line bg-panel p-4 sm:p-5">
          <h2 className="mb-4 text-base font-semibold break-all">{views[0].app.name} · 运行日志</h2>
          <DockerAppLogPanel key={detail.id} id={detail.id} />
        </div>
      ) : (
        <div className="grid gap-4">
          {views.map((view) => {
            const { app, runtime } = view
            const empty = app.status === 'empty'
            const restoredEmpty = app.status === 'error' && !app.image
            const pending = app.status === 'pending' || app.status === 'deploying'
            const running = runtime?.state === 'running'
            const needsUpload =
              app.status === 'error' &&
              app.image.startsWith('upload://') &&
              !app.imageId &&
              !running
            const disabled = pending || busyIds.has(app.id) || !result?.available
            return (
              <article
                key={app.id}
                className="min-w-0 rounded-xl border border-line bg-panel p-4 shadow-sm sm:p-5"
                aria-label={app.name}
              >
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="mb-1 text-base font-semibold break-all">
                      {detail ? (
                        app.name
                      ) : (
                        <RouteLink
                          to={`/apps/${app.id}`}
                          active={false}
                          className="hover:underline focus-visible:underline"
                        >
                          {app.name}
                          <span
                            aria-hidden="true"
                            className="ml-2 text-xs font-normal text-muted underline underline-offset-4"
                          >
                            详情
                          </span>
                        </RouteLink>
                      )}
                    </h2>
                    <p
                      className={
                        detail ? 'text-xs break-all text-muted' : 'truncate text-xs text-muted'
                      }
                      title={detail ? undefined : imageLabel(app.image)}
                    >
                      {app.slug} · {empty || restoredEmpty ? '尚未部署镜像' : imageLabel(app.image)}
                    </p>
                    {isAdmin(user) && (
                      <p className="mt-1 text-xs break-all text-dim">所属：{app.ownerEmail}</p>
                    )}
                  </div>
                  {detail && (
                    <Button className="h-11 shrink-0 sm:h-8" onClick={() => setDomains(view)}>
                      域名管理
                    </Button>
                  )}
                  <Tag
                    className="m-0 shrink-0"
                    color={
                      pending
                        ? 'processing'
                        : running
                          ? 'success'
                          : app.status === 'error' && !app.canceled
                            ? 'error'
                            : 'default'
                    }
                  >
                    {pending
                      ? phase[app.status]
                      : running
                        ? '运行中'
                        : runtime && !needsUpload
                          ? '已停止'
                          : app.canceled
                            ? '部署已取消'
                            : phase[app.status]}
                  </Tag>
                </div>
                {detail && (
                  <div className="mb-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
                    <span>端口 {app.port}</span>
                    <span>内存上限 {app.memoryMiB} MiB</span>
                    <span>CPU 上限 {app.cpus} 核</span>
                    <span className="break-all">
                      数据目录：
                      {[app.dataPath, ...(app.extraDataPaths ?? [])].filter(Boolean).join('、') ||
                        '未启用'}
                    </span>
                  </div>
                )}
                {!empty && (
                  <>
                    <DockerAppProgress view={view} />
                    <DockerAppRuntime view={view} compact={!detail} />
                    {detail && <DockerAppDisk view={view} />}
                    {detail && (app.hasCmd || app.hasEntrypoint) && (
                      <span>
                        已自定义
                        {[app.hasEntrypoint && '入口命令', app.hasCmd && '启动参数']
                          .filter(Boolean)
                          .join('和')}
                      </span>
                    )}
                    {detail && <AppDataExport id={app.id} path={app.dataPath} />}
                    {detail && <TrafficSummary kind="apps" id={app.id} />}
                  </>
                )}
                {detail && (
                  <dl className="mb-4 grid gap-2 rounded-lg bg-subtle p-3 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-muted">健康检查</dt>
                      <dd className="mt-1 break-all">{app.healthPath || 'TCP 端口检查'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">环境变量名称（不显示值）</dt>
                      <dd className="mt-1 break-all">{app.envKeys.join('、') || '无'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">配置版本</dt>
                      <dd className="mt-1">{app.generation}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">最近更新</dt>
                      <dd className="mt-1">{new Date(app.updatedAt).toLocaleString('zh-CN')}</dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-muted">镜像标识</dt>
                      <dd className="mt-1 break-all">
                        {runtime?.imageId ||
                          app.imageId ||
                          (needsUpload ? '等待重新上传' : '等待部署')}
                      </dd>
                    </div>
                  </dl>
                )}
                {app.error && (
                  <Alert
                    className="mb-3"
                    type={app.canceled ? 'info' : 'error'}
                    showIcon
                    title={app.error}
                  />
                )}
                {runtime?.oomKilled && (
                  <Alert
                    className="mb-3"
                    type="warning"
                    showIcon
                    title="容器曾超出内存限制而退出，请检查日志或调整内存。"
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {pending && app.action === 'deploy' && (
                    <Tooltip
                      title={
                        view.progress?.canCancel || app.status === 'pending'
                          ? '取消后可修改镜像地址重新部署'
                          : '已进入容器切换或正在结束任务，请等待完成'
                      }
                    >
                      <Button
                        className="h-11 sm:h-8"
                        danger
                        disabled={
                          busyIds.has(app.id) ||
                          !result?.available ||
                          !(view.progress?.canCancel || app.status === 'pending')
                        }
                        onClick={() => setCancelling(view)}
                      >
                        取消部署
                      </Button>
                    </Tooltip>
                  )}
                  {empty ? (
                    <>
                      <Button
                        className="h-11 sm:h-8"
                        type="primary"
                        onClick={() => navigate('/apps/' + app.id + '/automation')}
                      >
                        自动部署
                      </Button>
                      <Button
                        className="h-11 sm:h-8"
                        onClick={() => setEditor({ target: view })}
                        disabled={disabled}
                      >
                        部署镜像
                      </Button>
                      <Button
                        className="h-11 sm:h-8"
                        onClick={() => setEditor({ target: view, empty: true })}
                      >
                        修改配置
                      </Button>
                      <Button
                        className="h-11 sm:h-8"
                        disabled={busyIds.has(app.id)}
                        danger
                        onClick={() => setDeleting(view)}
                      >
                        删除应用
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        className="h-11 sm:h-8"
                        href={app.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        disabled={!running}
                      >
                        打开应用 ↗
                      </Button>
                      {app.error && !app.canceled && (
                        <Button
                          className="h-11 sm:h-8"
                          onClick={() => setLogs({ view, kind: 'deployment' })}
                        >
                          失败详情
                        </Button>
                      )}
                      <Button
                        className="h-11 sm:h-8"
                        onClick={() => setEditor({ target: view })}
                        disabled={disabled}
                      >
                        {restoredEmpty ? '部署镜像' : needsUpload ? '重新上传' : '更新'}
                      </Button>
                      <Dropdown
                        trigger={['click']}
                        menu={{
                          items: [
                            {
                              key: 'logs',
                              label: '运行日志',
                              disabled: !runtime?.containerId,
                              onClick: () => setLogs({ view, kind: 'runtime' }),
                            },
                            {
                              key: 'history',
                              label: '部署记录',
                              onClick: () => setHistoryId(app.id),
                            },
                            ...(!detail
                              ? [
                                  {
                                    key: 'domains',
                                    label: '域名管理',
                                    onClick: () => setDomains(view),
                                  },
                                  {
                                    key: 'automation',
                                    label: '自动部署',
                                    onClick: () => navigate('/apps/' + app.id + '/automation'),
                                  },
                                ]
                              : []),
                            { type: 'divider' },
                            ...(!needsUpload && !restoredEmpty
                              ? [
                                  {
                                    key: 'start-stop',
                                    label: running ? '停止' : '启动',
                                    disabled,
                                    onClick: () => void act(view, running ? 'stop' : 'start'),
                                  },
                                  {
                                    key: 'restart',
                                    label: '重启',
                                    disabled: disabled || !running,
                                    onClick: () => void act(view, 'restart'),
                                  },
                                ]
                              : []),
                            {
                              key: 'delete',
                              label: '删除应用',
                              disabled,
                              danger: true,
                              onClick: () => setDeleting(view),
                            },
                          ],
                        }}
                        popupRender={(menu) => (
                          <div className="[&_.ant-dropdown-menu-item]:min-h-11 sm:[&_.ant-dropdown-menu-item]:min-h-9">
                            {menu}
                          </div>
                        )}
                      >
                        <Button className="h-11 sm:h-8" aria-label={'更多操作：' + app.name}>
                          更多 ▾
                        </Button>
                      </Dropdown>
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}
      {showImages && (
        <LazyPanel>
          <DockerImages onClose={() => setShowImages(false)} />
        </LazyPanel>
      )}
      {domains && (
        <LazyPanel>
          <DockerAppDomains app={domains.app} onClose={() => setDomains(null)} />
        </LazyPanel>
      )}
      {history && (
        <LazyPanel>
          <DockerAppHistory
            app={history}
            available={!!result?.available && !busyIds.has(history.id)}
            onClose={() => setHistoryId(null)}
            onQueued={applyOperation}
          />
        </LazyPanel>
      )}
      {showLimits && (
        <DockerAppLimits
          maxMemoryMiB={result?.limits.maxMemoryMiB}
          onClose={() => setShowLimits(false)}
          onSaved={() => setRevision((value) => value + 1)}
        />
      )}
      {editor && result && (
        <DockerAppForm
          userId={user.id}
          empty={editor.empty}
          target={editor.target}
          maxMemoryMiB={result.limits.maxMemoryMiB}
          userLimits={result.userLimits}
          instanceLimits={result.limits}
          onClose={() => setEditor(null)}
          onSaved={(id) => {
            if (editor.empty && !editor.target) navigate('/apps/' + id + '/automation')
            else setRevision((value) => value + 1)
          }}
        />
      )}
      {logs && <DockerAppLogs target={logs.view} kind={logs.kind} onClose={() => setLogs(null)} />}
      {cancelling && (
        <Modal
          open
          title={`取消部署 ${cancelling.app.name}？`}
          okText="确认取消部署"
          cancelText="继续部署"
          okButtonProps={{ danger: true }}
          confirmLoading={busyIds.has(cancelling.app.id)}
          onOk={() => void act(cancelling, 'cancel')}
          onCancel={() => {
            if (!busyIds.has(cancelling.app.id)) setCancelling(null)
          }}
        >
          <p className="text-sm leading-relaxed">
            停止本次部署，已运行的版本会继续提供服务。
            {cancelling.app.image.startsWith('upload://') && '再次部署此版本需要重新上传镜像包。'}
          </p>
        </Modal>
      )}
      {deleting && (
        <Modal
          open
          title={`删除 ${deleting.app.name}？`}
          okText="永久删除"
          cancelText="取消"
          okButtonProps={{ danger: true }}
          confirmLoading={busyIds.has(deleting.app.id)}
          onOk={() => void act(deleting, 'delete')}
          onCancel={() => {
            if (!busyIds.has(deleting.app.id)) setDeleting(null)
          }}
        >
          <p className="text-sm leading-relaxed">
            {deleting.app.status === 'empty'
              ? '将删除空应用及其部署 Token，释放域名、应用名额和内存额度。此操作无法撤销。'
              : '将永久删除此应用的容器、专属网络和持久化数据，部署 Token 同时失效，所有绑定域名将释放。镜像不会做全局清理。'}
          </p>
        </Modal>
      )}
    </section>
  )
}
