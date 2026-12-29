import { useEffect, useState } from 'react'
import { Alert, Button, Empty, Modal, Spin, Tag } from 'antd'
import { appHistory, rollbackAppImage } from '../api/appMaintenance'
import type { AppView, ContainerApp } from '../types/app'
import type { AppHistory } from '../types/appMaintenance'
import { getErrorMessage, imageLabel } from '../lib/format'

const states = {
  pending: { label: '等待执行', color: 'default' },
  deploying: { label: '正在部署', color: 'processing' },
  succeeded: { label: '部署成功', color: 'success' },
  failed: { label: '部署失败', color: 'error' },
  canceled: { label: '已取消', color: 'default' },
}

// DockerAppHistory 按需展示有界历史，重新部署后仍可查看旧任务的结果。
export default function DockerAppHistory({
  app,
  available,
  onClose,
  onQueued,
}: {
  app: ContainerApp
  available: boolean
  onClose: () => void
  onQueued: (view: AppView) => void
}) {
  const { id, name, generation } = app
  const pending = app.status === 'pending' || app.status === 'deploying'
  const [history, setHistory] = useState<(AppHistory & { baseline: number }) | null>(null)
  const items = history?.deployments
  const target = history?.rollback
  const [selected, setSelected] = useState<AppHistory['rollback']>()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    // load 更新当前应用的记录，关闭弹窗后取消请求。
    const load = async () => {
      setLoading(true)
      try {
        const value = await appHistory(id, controller.signal)
        if (!controller.signal.aborted) {
          setHistory({ ...value, baseline: generation })
          setError('')
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(getErrorMessage(failure, '部署记录加载失败'))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [id, generation, pending, refresh])

  const disabled =
    !available || pending || loading || !!error || submitting || history?.baseline !== generation

  // rollback 只回退用户选中的镜像。轮询发现新任务后，原确认框不得跟随新目标。
  const rollback = async () => {
    if (!selected || disabled || selected !== target) return
    setSubmitting(true)
    try {
      const updated = await rollbackAppImage(id, generation, selected.generation)
      onQueued(updated)
      onClose()
    } catch (failure) {
      setSelected(undefined)
      setError(getErrorMessage(failure, '未确认回退结果，请刷新部署记录后核对'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open
      title={`${name} · 部署记录`}
      width={720}
      onCancel={onClose}
      closable={!submitting}
      keyboard={!submitting}
      mask={{ closable: !submitting }}
      footer={
        <Button disabled={submitting} onClick={onClose}>
          关闭
        </Button>
      }
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-sm text-muted">最近 10 次部署，从此功能启用后开始记录。</p>
        <Button
          loading={loading}
          disabled={submitting}
          onClick={() => setRefresh((value) => value + 1)}
        >
          刷新
        </Button>
      </div>
      {error && <Alert className="mb-3" type="error" showIcon title={error} />}
      {loading && !items && <Spin />}
      {target && (
        <div className="mb-4 flex flex-col gap-3 rounded-lg bg-subtle p-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">上一镜像 · 第 {target.generation} 次任务</p>
            <p className="mt-1 text-sm break-all">{imageLabel(target.image)}</p>
            <p className="mt-1 text-xs break-all text-dim">{target.imageId}</p>
          </div>
          <Button className="h-11 sm:h-8" disabled={disabled} onClick={() => setSelected(target)}>
            回退到此镜像
          </Button>
        </div>
      )}
      {items?.length === 0 && <Empty description="暂无部署记录" />}
      <ol className="space-y-3">
        {items?.map((item) => (
          <li key={item.generation} className="rounded-lg border border-line p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Tag color={states[item.status].color}>{states[item.status].label}</Tag>
              <span>第 {item.generation} 次任务</span>
              <span className="text-xs text-muted">
                {new Date(item.queuedAt).toLocaleString('zh-CN')}
              </span>
            </div>
            <p className="mt-2 break-all">{imageLabel(item.image)}</p>
            {item.imageId && <p className="mt-1 text-xs break-all text-dim">{item.imageId}</p>}
            <p className="mt-2 text-xs break-words text-muted">
              {item.actorEmail} · {item.source === 'automation' ? '自动部署' : '管理后台'}
              {item.startedAt &&
                item.finishedAt &&
                ` · 耗时 ${Math.max(0, Math.round((Date.parse(item.finishedAt) - Date.parse(item.startedAt)) / 1000))} 秒`}
            </p>
            {item.message && (
              <p className="mt-2 break-words whitespace-pre-wrap text-muted">{item.message}</p>
            )}
          </li>
        ))}
      </ol>
      {selected && (
        <Modal
          open
          title="确认回退到上一镜像？"
          okText="确认回退"
          cancelText="取消"
          okButtonProps={{ danger: true, disabled: disabled || selected !== target }}
          confirmLoading={submitting}
          cancelButtonProps={{ disabled: submitting }}
          closable={!submitting}
          keyboard={!submitting}
          mask={{ closable: !submitting }}
          onOk={() => void rollback()}
          onCancel={() => setSelected(undefined)}
        >
          <p className="break-all">
            {name} · 第 {selected.generation} 次任务
          </p>
          <p className="mt-2 break-all">{imageLabel(selected.image)}</p>
          <p className="mt-1 text-xs break-all text-dim">{selected.imageId}</p>
          <p className="mt-3 text-sm leading-relaxed">
            仅回退镜像，沿用当前运行配置。回退会启动应用，正在运行的服务会短暂中断。持久化文件和数据库不会回退。
            请确认旧版程序能读取现有数据。
          </p>
          {app.hasRegistry && (
            <p className="mt-2 text-sm text-muted">
              若切换到镜像包或其他仓库，已保存的仓库凭据会被清除，后续拉取私有镜像需重新填写。
            </p>
          )}
          {!submitting && (selected !== target || history?.baseline !== generation) && (
            <Alert
              className="mt-3"
              showIcon
              type="warning"
              title="应用已更新，请取消后重新核对部署记录。"
            />
          )}
        </Modal>
      )}
    </Modal>
  )
}
