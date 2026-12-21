import { useEffect, useState } from 'react'
import { Alert, Button, Form, InputNumber, Modal, Spin } from 'antd'
import { getUserAppLimits, updateUserAppLimits } from '../api/apps'
import { getErrorMessage } from '../lib/format'
import type { UserAppLimitsView } from '../types/app'
import type { AuthUser } from '../types/auth'

type Values = { maxApps: number; totalMemoryMiB: number }

// UserAppLimitsModal 仅供超管查看并覆盖普通用户的 Docker 应用配额或恢复默认。
export default function UserAppLimitsModal({
  target,
  defaults,
  onClose,
  onSaved,
}: {
  target: AuthUser
  defaults: { maxApps: number; totalMemoryMiB: number }
  onClose: () => void
  onSaved: (updated: UserAppLimitsView, reset: boolean) => void
}) {
  const [form] = Form.useForm<Values>()
  const [view, setView] = useState<UserAppLimitsView | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    // load 始终以服务端最新配额与版本号为准，加载失败时不允许基于旧状态提交。
    const load = async () => {
      setLoading(true)
      setReady(false)
      setError('')
      try {
        const value = await getUserAppLimits(target.id, controller.signal)
        if (!controller.signal.aborted) {
          setView(value)
          setReady(true)
          if (value.enforced) {
            form.setFieldsValue({
              maxApps: value.maxApps ?? defaults.maxApps,
              totalMemoryMiB: value.totalMemoryMiB ?? defaults.totalMemoryMiB,
            })
          }
        }
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(failure, '用户应用配额加载失败'))
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [defaults.maxApps, defaults.totalMemoryMiB, form, refresh, target.id])

  // save 提交自定义配额；版本冲突或低于已用量时保留输入并提示重新加载。
  const save = async (values: Values) => {
    if (!ready || !view || !view.enforced || saving) return
    setSaving(true)
    setResetting(false)
    setError('')
    try {
      const updated = await updateUserAppLimits(target.id, {
        maxApps: values.maxApps,
        totalMemoryMiB: values.totalMemoryMiB,
        expectedRevision: view.revision,
      })
      onSaved(updated, false)
    } catch (failure) {
      setError(getErrorMessage(failure, '用户应用配额保存失败'))
    } finally {
      setSaving(false)
    }
  }

  // resetToDefault 清除该用户的自定义覆盖，恢复平台默认配额。
  const resetToDefault = async () => {
    if (!ready || !view || !view.enforced || !view.customized || saving) return
    setSaving(true)
    setResetting(true)
    setError('')
    try {
      const updated = await updateUserAppLimits(target.id, {
        useDefault: true,
        expectedRevision: view.revision,
      })
      onSaved(updated, true)
    } catch (failure) {
      setError(getErrorMessage(failure, '恢复默认配额失败'))
    } finally {
      setSaving(false)
      setResetting(false)
    }
  }

  const effectiveApps = view?.maxApps ?? defaults.maxApps
  const effectiveMemory = view?.totalMemoryMiB ?? defaults.totalMemoryMiB
  const overQuota =
    !!view?.enforced && (view.usedApps > effectiveApps || view.allocatedMemoryMiB > effectiveMemory)

  return (
    <Modal
      open
      centered
      title="用户 Docker 应用配额"
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: !saving }}
      onCancel={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {view?.enforced && view.customized && (
              <Button
                className="h-11 sm:h-8"
                aria-label="恢复默认"
                loading={saving && resetting}
                disabled={loading || !ready || (saving && !resetting)}
                onClick={() => void resetToDefault()}
              >
                恢复默认
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button className="h-11 sm:h-8" aria-label="取消" disabled={saving} onClick={onClose}>
              取消
            </Button>
            <Button
              type="primary"
              className="h-11 sm:h-8"
              aria-label="保存配额"
              loading={saving && !resetting}
              disabled={loading || !ready || !view?.enforced || (saving && resetting)}
              onClick={() => form.submit()}
            >
              保存配额
            </Button>
          </div>
        </div>
      }
    >
      <p className="mb-3 text-sm font-semibold break-all">{target.email}</p>
      {error && (
        <Alert
          className="mb-4"
          type="error"
          showIcon
          title={error}
          action={
            <Button
              size="small"
              aria-label="重新加载"
              disabled={saving || loading}
              onClick={() => setRefresh((value) => value + 1)}
            >
              重新加载
            </Button>
          }
        />
      )}
      {loading && !view ? (
        <div className="grid min-h-40 place-items-center">
          <Spin />
        </div>
      ) : !view ? null : !view.enforced ? (
        <div className="rounded-xl bg-subtle p-3.5 text-sm leading-relaxed">
          <p>管理员和超管仅受全平台共享上限限制，无需单独设置个人配额。</p>
          <p className="mt-2 text-xs text-muted">
            当前已用：{view.usedApps} 个应用，{view.allocatedMemoryMiB} MiB 内存。
          </p>
        </div>
      ) : (
        <Form
          form={form}
          layout="vertical"
          disabled={saving || loading || !ready}
          onFinish={(values) => void save(values)}
        >
          <div className="mb-4 rounded-xl bg-subtle p-3 text-sm leading-relaxed">
            <p>
              当前：
              {view.customized
                ? `自定义（${effectiveApps} 个 / ${effectiveMemory} MiB）`
                : `默认（${defaults.maxApps} 个 / ${defaults.totalMemoryMiB} MiB）`}
              {' · '}已用 {view.usedApps} 个 / {view.allocatedMemoryMiB} MiB
            </p>
            <p className="mt-1 text-xs text-muted">
              已停止、失败和空应用都会占用配额；个人配额不提前占用全平台空间，实际部署仍受全平台共享上限限制。
            </p>
            {overQuota && (
              <p className="mt-1 text-xs text-muted">
                当前已超额：已有应用不受影响，可维持原内存更新、降额或删除，暂不能新建或增加内存。
              </p>
            )}
          </div>
          <Form.Item
            name="maxApps"
            label="应用数量上限"
            rules={[
              {
                required: true,
                type: 'integer',
                min: Math.max(1, view.usedApps),
                max: 100,
                message: `须在 ${Math.max(1, view.usedApps)}–100 之间（不低于当前已用数）`,
              },
            ]}
          >
            <InputNumber className="w-full" min={1} max={100} precision={0} />
          </Form.Item>
          <Form.Item
            name="totalMemoryMiB"
            label="内存总预算（MiB）"
            rules={[
              {
                required: true,
                type: 'integer',
                min: Math.max(64, view.allocatedMemoryMiB),
                max: 131072,
                message: `须在 ${Math.max(64, view.allocatedMemoryMiB)}–131072 MiB 之间（不低于当前已用内存）`,
              },
            ]}
          >
            <InputNumber className="w-full" min={64} max={131072} precision={0} />
          </Form.Item>
          <p className="text-xs leading-relaxed text-muted">
            {view.customized
              ? `点“恢复默认”将回到 ${defaults.maxApps} 个 / ${defaults.totalMemoryMiB} MiB；调整不改变已有容器。`
              : '自定义预算不能低于当前已用量；调整不改变已有容器。'}
          </p>
        </Form>
      )}
    </Modal>
  )
}
