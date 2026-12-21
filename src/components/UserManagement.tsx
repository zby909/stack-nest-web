import UserRoleModal from './UserRoleModal'
import UserActivityModal from './UserActivityModal'
import UserAppLimitsModal from './UserAppLimitsModal'
import { roleLabel } from '../lib/permissions'
import { useCallback, useEffect, useState } from 'react'
import axios from 'axios'
import { Alert, Button, Checkbox, Form, Input, Modal, Select, Spin, Tag } from 'antd'
import { listUserAppLimits } from '../api/apps'
import { addUser, deleteUser, listUsers } from '../api/users'
import type { UserAppLimitsView } from '../types/app'
import type { AuthUser } from '../types/auth'

// UserManagement 允许管理员维护可登录邮箱列表。
function UserManagement({ user }: { user: AuthUser }) {
  const [roleChange, setRoleChange] = useState<{ target: AuthUser; role: AuthUser['role'] } | null>(
    null,
  )
  const [activityTarget, setActivityTarget] = useState<AuthUser | null>(null)
  const [quotaTarget, setQuotaTarget] = useState<AuthUser | null>(null)
  const [canManageSuperAdmins, setCanManageSuperAdmins] = useState(false)
  const isSuper = user.role === 'superadmin'
  const [addRole, setAddRole] = useState<'user' | 'admin'>('user')
  const [form] = Form.useForm<{ email: string }>()
  const [users, setUsers] = useState<AuthUser[]>([])
  const [userLimits, setUserLimits] = useState<Record<string, UserAppLimitsView> | null>(null)
  const [defaultUserLimits, setDefaultUserLimits] = useState({ maxApps: 3, totalMemoryMiB: 1024 })
  const [limitsError, setLimitsError] = useState('')
  const [addTarget, setAddTarget] = useState<string | null>(null)
  const [addError, setAddError] = useState('')
  const [sendInvitation, setSendInvitation] = useState(false)
  const [invitationLoginUrl, setInvitationLoginUrl] = useState('')
  const [notice, setNotice] = useState<{ type: 'success' | 'warning'; text: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<AuthUser | null>(null)

  // loadUserLimits 仅超管读取成员 Docker 配额；未启用 Docker 应用时静默隐藏入口。
  const loadUserLimits = useCallback(async () => {
    if (!isSuper) {
      setUserLimits(null)
      setLimitsError('')
      return
    }
    try {
      const result = await listUserAppLimits()
      setDefaultUserLimits(result.defaults)
      setUserLimits(Object.fromEntries(result.users.map((entry) => [entry.userId, entry])))
      setLimitsError('')
    } catch (requestError) {
      if (axios.isAxiosError(requestError) && requestError.response?.status === 503) {
        setUserLimits(null)
        setLimitsError('')
      } else {
        setLimitsError('用户 Docker 应用配额加载失败，请点击刷新重试。')
      }
    }
  }, [isSuper])

  // 从后端刷新当前白名单及超管可见的用户配额。
  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [result] = await Promise.all([listUsers(), loadUserLimits()])
      setUsers(result.users)
      setCanManageSuperAdmins(result.canManageSuperAdmins)
      setInvitationLoginUrl(result.invitationLoginUrl ?? '')
      if (!result.invitationLoginUrl) setSendInvitation(false)
    } catch {
      setError('用户列表加载失败，请重试。')
    } finally {
      setLoading(false)
    }
  }, [loadUserLimits])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // openAddConfirmation 校验邮箱后打开确认弹窗，每次都默认不发送邀请。
  const openAddConfirmation = ({ email }: { email: string }) => {
    if (saving || loading) return
    setAddTarget(email.trim())
    setAddRole('user')
    setAddError('')
    setSendInvitation(false)
    setError('')
    setNotice(null)
  }

  // closeAddConfirmation 取消时保留输入的邮箱，不创建用户或发送邮件。
  const closeAddConfirmation = () => {
    if (saving) return
    setAddTarget(null)
    setAddError('')
    setSendInvitation(false)
  }

  // 添加普通用户并按本次勾选尝试邀请，发信失败时仍展示已添加的邮箱。
  const handleAdd = async () => {
    if (saving || loading || !addTarget) return
    setSaving(true)
    setAddError('')
    setNotice(null)
    try {
      const added = await addUser(addTarget, sendInvitation, addRole)
      setUsers((current) => [...current, isSuper ? { ...added, activeSessions: 0 } : added])
      setUserLimits((current) =>
        current
          ? {
              ...current,
              [added.id]:
                added.role === 'user'
                  ? {
                      userId: added.id,
                      email: added.email,
                      role: added.role,
                      enforced: true,
                      customized: false,
                      maxApps: defaultUserLimits.maxApps,
                      totalMemoryMiB: defaultUserLimits.totalMemoryMiB,
                      usedApps: 0,
                      allocatedMemoryMiB: 0,
                      revision: 0,
                    }
                  : {
                      userId: added.id,
                      email: added.email,
                      role: added.role,
                      enforced: false,
                      customized: false,
                      usedApps: 0,
                      allocatedMemoryMiB: 0,
                      revision: 0,
                    },
            }
          : current,
      )
      form.resetFields()
      setAddTarget(null)
      setSendInvitation(false)
      if (added.invitation === 'failed') {
        setNotice({
          type: 'warning',
          text: `${added.email} 已添加，但邀请邮件未能确认发送。请手动告知对方登录地址，无需重复添加邮箱。`,
        })
      } else {
        setNotice({
          type: 'success',
          text:
            added.invitation === 'sent'
              ? `${added.email} 已添加，邀请邮件已发送。若对方未收到，请检查垃圾邮件。`
              : `${added.email} 已添加，请告知对方登录地址。`,
        })
      }
    } catch (requestError) {
      if (axios.isAxiosError<{ error?: string }>(requestError)) {
        setAddError(
          requestError.response?.data?.error ??
            (requestError.response
              ? '添加邮箱失败'
              : '连接中断，无法确认添加和邀请结果；请刷新邮箱列表后再操作。'),
        )
      } else {
        setAddError('添加邮箱失败')
      }
    } finally {
      setSaving(false)
    }
  }

  // 移除普通用户；后端撤销会话并将其项目转交管理员。
  const handleDelete = async () => {
    if (!deleteTarget || saving) return
    setSaving(true)
    setError('')
    setNotice(null)
    try {
      await deleteUser(deleteTarget.id)
      setUsers((current) => current.filter((item) => item.id !== deleteTarget.id))
      setDeleteTarget(null)
      if (isSuper) void loadUserLimits()
    } catch {
      setError('删除邮箱失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="rounded-panel border border-line bg-panel p-4 shadow-panel sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-bold">登录邮箱</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted sm:text-xs">
            {canManageSuperAdmins
              ? '要授权超管，请先将成员设为管理员，再点“设为超管”。部署指定的账号受保护。'
              : isSuper
                ? '可调整管理员权限和查看登录记录。只有部署指定的超管能授予或撤销超管权限。'
                : '可管理普通用户邮箱、查看成员操作记录。仅能查看自己的登录记录。'}
          </p>
        </div>
        <Button
          className="h-11 shrink-0 sm:h-8"
          onClick={() => void refresh()}
          disabled={loading || saving}
        >
          刷新
        </Button>
      </div>
      {error && (
        <Alert
          className="mt-4"
          type="error"
          showIcon
          title={error}
          closable
          onClose={() => setError('')}
        />
      )}
      {limitsError && (
        <Alert
          className="mt-4"
          type="warning"
          showIcon
          title={limitsError}
          closable
          onClose={() => setLimitsError('')}
        />
      )}
      {notice && (
        <Alert
          className="mt-4"
          type={notice.type}
          showIcon
          title={notice.text}
          closable
          onClose={() => setNotice(null)}
        />
      )}
      <Form<{ email: string }>
        form={form}
        className="mt-5 grid gap-x-2 sm:grid-cols-[minmax(0,1fr)_auto]"
        onFinish={openAddConfirmation}
        disabled={saving}
      >
        <Form.Item
          className="mb-3 min-w-0 sm:mb-0"
          name="email"
          rules={[
            { required: true, whitespace: true, message: '请输入邮箱地址' },
            { type: 'email', transform: (value: string) => value.trim(), message: '邮箱格式无效' },
          ]}
        >
          <Input
            aria-label="新用户邮箱"
            size="large"
            type="email"
            autoComplete="off"
            placeholder={user.role === 'superadmin' ? '添加用户或管理员邮箱' : '添加普通用户邮箱'}
          />
        </Form.Item>
        <Button
          type="primary"
          htmlType="submit"
          className="h-11 sm:h-10"
          disabled={loading || saving}
        >
          添加邮箱
        </Button>
      </Form>
      {loading ? (
        <div className="flex min-h-40 items-center justify-center">
          <Spin />
        </div>
      ) : (
        <div className="mt-5 divide-y divide-line overflow-hidden rounded-xl border border-line">
          {users.map((member) => {
            const quota = isSuper ? userLimits?.[member.id] : undefined
            const overQuota =
              !!quota?.enforced &&
              (quota.usedApps > (quota.maxApps ?? defaultUserLimits.maxApps) ||
                quota.allocatedMemoryMiB >
                  (quota.totalMemoryMiB ?? defaultUserLimits.totalMemoryMiB))
            return (
              <div
                className="flex flex-col gap-3 p-3.5 lg:flex-row lg:items-center lg:justify-between"
                key={member.id}
              >
                <div className="min-w-0 flex-1">
                  <strong className="block text-sm break-all" title={member.email}>
                    {member.email}
                  </strong>
                  <span className="mt-1 block text-xs text-dim">
                    {roleLabel(member)} · {new Date(member.createdAt).toLocaleDateString('zh-CN')}{' '}
                    加入
                    {member.id === user.id && ' · 我'}
                    {member.roleProtected && ' · 部署指定'}
                  </span>
                  {member.activeSessions !== undefined && (
                    <span className="mt-1 block text-xs leading-relaxed text-muted">
                      {member.lastLoginAt
                        ? `最近登录 ${new Date(member.lastLoginAt).toLocaleString('zh-CN')}`
                        : '暂无登录记录'}
                      {' · '}有效会话 {member.activeSessions}
                    </span>
                  )}
                  {quota && (
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed text-muted">
                      {quota.enforced ? (
                        <>
                          <span>
                            Docker 配额：{quota.customized ? '自定义' : '默认'}（{quota.maxApps} 个
                            / {quota.totalMemoryMiB} MiB）
                          </span>
                          <span>
                            已用 {quota.usedApps} 个 / {quota.allocatedMemoryMiB} MiB
                          </span>
                          {overQuota && (
                            <Tag color="warning" className="m-0">
                              已超额
                            </Tag>
                          )}
                        </>
                      ) : (
                        <span>
                          Docker 配额：仅受全平台上限限制 · 已用 {quota.usedApps} 个 /{' '}
                          {quota.allocatedMemoryMiB} MiB
                        </span>
                      )}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 lg:justify-end">
                  <Button
                    className="h-11 sm:h-8"
                    disabled={saving}
                    onClick={() => setActivityTarget(member)}
                  >
                    活动记录
                  </Button>
                  {isSuper && userLimits !== null && member.role === 'user' && (
                    <Button
                      className="h-11 sm:h-8"
                      disabled={saving}
                      onClick={() => setQuotaTarget(member)}
                    >
                      应用配额
                    </Button>
                  )}
                  {isSuper && !member.roleProtected && member.id !== user.id && (
                    <>
                      {canManageSuperAdmins && member.role !== 'user' && (
                        <Button
                          className="h-11 sm:h-8"
                          disabled={saving}
                          onClick={() =>
                            setRoleChange({
                              target: member,
                              role: member.role === 'admin' ? 'superadmin' : 'admin',
                            })
                          }
                        >
                          {member.role === 'admin' ? '设为超管' : '撤销超管'}
                        </Button>
                      )}
                      {member.role !== 'superadmin' && (
                        <Button
                          className="h-11 sm:h-8"
                          disabled={saving}
                          onClick={() =>
                            setRoleChange({
                              target: member,
                              role: member.role === 'user' ? 'admin' : 'user',
                            })
                          }
                        >
                          {member.role === 'user' ? '设为管理员' : '撤销管理员'}
                        </Button>
                      )}
                    </>
                  )}
                  {member.role === 'user' && (
                    <Button
                      danger
                      className="h-11 shrink-0 sm:h-8"
                      disabled={saving}
                      onClick={() => setDeleteTarget(member)}
                    >
                      移除
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {activityTarget && (
        <UserActivityModal
          member={activityTarget}
          canViewLogins={isSuper || activityTarget.id === user.id}
          onClose={() => setActivityTarget(null)}
        />
      )}
      {quotaTarget && (
        <UserAppLimitsModal
          target={quotaTarget}
          defaults={defaultUserLimits}
          onClose={() => setQuotaTarget(null)}
          onSaved={(updated, reset) => {
            setUserLimits((current) => ({ ...(current ?? {}), [updated.userId]: updated }))
            setQuotaTarget(null)
            setNotice({
              type: 'success',
              text: reset
                ? `已恢复 ${updated.email} 的 Docker 应用配额为默认（${updated.maxApps} 个 / ${updated.totalMemoryMiB} MiB）。`
                : `已更新 ${updated.email} 的 Docker 应用配额为 ${updated.maxApps} 个 / ${updated.totalMemoryMiB} MiB。`,
            })
          }}
        />
      )}
      {roleChange && (
        <UserRoleModal
          {...roleChange}
          onClose={() => setRoleChange(null)}
          onSaved={(updated) => {
            setUsers((current) =>
              current.map((item) =>
                item.id === updated.id ? { ...item, ...updated, activeSessions: 0 } : item,
              ),
            )
            setRoleChange(null)
            setNotice({
              type: 'success',
              text: `${updated.email} 已设为${roleLabel(updated)}，原登录会话已撤销。`,
            })
            if (isSuper) void loadUserLimits()
          }}
        />
      )}
      <Modal
        open={addTarget !== null}
        centered
        title="确认添加邮箱"
        okText={sendInvitation ? '添加并发送邀请' : '确认添加'}
        cancelText="取消"
        confirmLoading={saving}
        okButtonProps={{ className: 'h-11 sm:h-8' }}
        cancelButtonProps={{ disabled: saving, className: 'h-11 sm:h-8' }}
        closable={!saving}
        keyboard={!saving}
        mask={{ closable: !saving }}
        onOk={() => void handleAdd()}
        onCancel={closeAddConfirmation}
      >
        <div className="my-4 rounded-xl bg-subtle p-4">
          <strong className="block text-base break-all">{addTarget}</strong>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {addRole === 'admin'
              ? '添加为管理员，可管理所有项目、普通用户邮箱并查看服务器信息；实例资源和网络配置仍仅超管可修改。'
              : '添加为普通用户，可以通过邮箱验证码登录并管理自己的项目。'}
          </p>
        </div>
        {user.role === 'superadmin' && (
          <div className="mb-3">
            <label className="mb-2 block text-sm" htmlFor="new-user-role">
              新增邮箱角色
            </label>
            <Select
              id="new-user-role"
              aria-label="新增邮箱角色"
              className="w-full"
              value={addRole}
              disabled={saving}
              onChange={setAddRole}
              options={[
                { value: 'user', label: '普通用户' },
                { value: 'admin', label: '管理员' },
              ]}
            />
          </div>
        )}
        <Checkbox
          className="min-h-11 items-center text-sm"
          checked={sendInvitation}
          disabled={saving || !invitationLoginUrl}
          onChange={(event) => setSendInvitation(event.target.checked)}
        >
          发送邀请邮件
        </Checkbox>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          {invitationLoginUrl ? (
            <>
              默认不发送邮件。勾选后会发送登录说明和地址：
              <a
                className="mt-1 block break-all underline underline-offset-2"
                href={invitationLoginUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {invitationLoginUrl}
              </a>
            </>
          ) : (
            '邀请登录地址尚未配置；可以先添加邮箱，再手动告知对方登录地址。'
          )}
        </p>
        {addError && <Alert className="mt-4" type="error" showIcon title={addError} />}
      </Modal>
      <Modal
        open={deleteTarget !== null}
        centered
        title={<span className="break-all">移除 {deleteTarget?.email ?? ''}？</span>}
        okText="移除邮箱"
        cancelText="取消"
        okButtonProps={{ danger: true, className: 'h-11 sm:h-8' }}
        cancelButtonProps={{ disabled: saving, className: 'h-11 sm:h-8' }}
        confirmLoading={saving}
        closable={!saving}
        keyboard={!saving}
        mask={{ closable: !saving }}
        onOk={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      >
        该邮箱将无法继续登录，现有会话会立即失效。其项目会转交管理员，站点仍可访问。
      </Modal>
    </section>
  )
}

export default UserManagement
