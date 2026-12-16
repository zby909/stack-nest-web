import { useCallback, useState } from 'react'
import { Alert, Button, Input, Modal, Spin, Tag, Typography } from 'antd'
import { bindDomain, listDomains, unbindDomain } from '../api/apps'
import { getErrorMessage } from '../lib/format'
import { usePolling } from '../lib/usePolling'
import type { AppDomain, AppDomains, ContainerApp } from '../types/app'

// DockerAppDomains 只在打开弹窗时读取绑定，不随应用状态轮询。
export default function DockerAppDomains({
  app,
  onClose,
}: {
  app: ContainerApp
  onClose: () => void
}) {
  const [data, setData] = useState<AppDomains | null>(null)
  const [error, setError] = useState('')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [removing, setRemoving] = useState<AppDomain | null>(null)
  const pattern = input.trim().toLowerCase()
  const dynamic = pattern.endsWith('-*')
  const suffix = data ? '.' + data.suffix : ''
  const protocol = new URL(app.url, window.location.origin).protocol
  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoading(true)
      try {
        const value = await listDomains(app.id, signal)
        if (!signal.aborted) {
          setData(value)
          setError('')
        }
      } catch (failure) {
        if (!signal.aborted) setError(getErrorMessage(failure, '域名加载失败'))
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    },
    [app.id],
  )
  const refresh = usePolling(load, null)

  // save 删除只提交原绑定 ID，失败时保留输入，方便核对冲突。
  const save = async (item?: AppDomain) => {
    if (!data || busy || loading) return
    setBusy(true)
    setError('')
    try {
      if (item) {
        await unbindDomain(app.id, item.id)
        setData({ ...data, domains: data.domains.filter((d) => d.id !== item.id) })
      } else {
        const created = await bindDomain(app.id, pattern)
        setData({ ...data, domains: [...data.domains, created] })
        setInput('')
      }
    } catch (failure) {
      setError(getErrorMessage(failure, item ? '解除失败' : '绑定失败'))
    } finally {
      setRemoving(null)
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      width={620}
      title={app.name + ' · 域名管理'}
      closable={!busy}
      onCancel={() => {
        if (!busy) onClose()
      }}
      footer={
        <Button disabled={busy} onClick={onClose}>
          关闭
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg bg-subtle p-3">
          <p className="mb-1 text-xs text-muted">默认地址 · 始终保留</p>
          <Typography.Text copyable className="break-all">
            {app.url}
          </Typography.Text>
        </div>
        {error && (
          <Alert
            type="error"
            showIcon
            title={error}
            action={
              <Button size="small" loading={loading} onClick={() => void refresh()}>
                刷新
              </Button>
            }
          />
        )}
        {!data && !error && <Spin />}
        {data?.canManage && (
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (pattern && !removing) void save()
            }}
          >
            <label className="block font-medium" htmlFor="domain-pattern">
              添加域名
            </label>
            <div className="flex flex-wrap gap-2">
              <Input
                className="h-11 min-w-0 flex-1 sm:h-9"
                id="domain-pattern"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                placeholder="ai 或 ai-*"
                disabled={busy}
                value={input}
                onChange={(event) => setInput(event.target.value)}
              />
              <Button
                className="h-11 sm:h-9"
                htmlType="submit"
                type="primary"
                disabled={!pattern || !!removing || loading}
                loading={busy && !removing}
              >
                绑定
              </Button>
            </div>
            <p className="text-xs leading-relaxed break-all text-muted">
              {pattern
                ? (dynamic ? '动态前缀' : '固定域名') + ' · ' + pattern + suffix
                : '只填前缀，系统会自动补上 ' + suffix + '。'}
            </p>
          </form>
        )}
        {data && (
          <div className="space-y-2">
            <p className="font-medium">已绑定域名 · {data.domains.length}</p>
            {data.domains.length === 0 && (
              <p className="text-sm text-muted">当前仅使用默认地址。</p>
            )}
            {data.domains.map((item) => {
              const wildcard = item.pattern.endsWith('-*')
              const host = item.pattern + suffix
              return (
                <div key={item.id} className="rounded-lg border border-line p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <Tag color={wildcard ? 'blue' : 'default'}>{wildcard ? '动态' : '固定'}</Tag>
                      <Typography.Text
                        className="break-all"
                        copyable={{ text: wildcard ? host : protocol + '//' + host }}
                      >
                        {host}
                      </Typography.Text>
                    </div>
                    {data.canManage && removing?.id !== item.id && (
                      <Button
                        className="h-11 shrink-0 sm:h-8"
                        disabled={busy || loading}
                        onClick={() => setRemoving(item)}
                      >
                        解除
                      </Button>
                    )}
                  </div>
                  {removing?.id === item.id && (
                    <div className="mt-2">
                      <p className="mb-2 text-sm">
                        {wildcard ? '所有匹配该前缀的用户地址都会停止转发。' : '此地址将停止转发。'}
                        确定解除吗？
                      </p>
                      <div className="flex gap-2">
                        <Button
                          className="h-11 sm:h-8"
                          disabled={busy}
                          onClick={() => setRemoving(null)}
                        >
                          取消
                        </Button>
                        <Button
                          className="h-11 sm:h-8"
                          danger
                          disabled={loading}
                          loading={busy}
                          onClick={() => void save(item)}
                        >
                          确认解除
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {data && (
          <div className="space-y-1 text-xs leading-relaxed break-all text-muted">
            <p>
              填写 ai 可绑定 ai{suffix}，填写 ai-* 可匹配 ai-user1{suffix} 等用户地址。
            </p>
            {suffix.startsWith('.localhost') && (
              <p>这里显示本机访问地址，绑定也会作用于已配置的公网域名。</p>
            )}
            <p>所有地址都转到应用的 {app.port} 端口。应用需按 Host 识别用户并校验权限。</p>
            {!data.canManage && <p>请联系超级管理员添加或解除域名。</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}
