import { useState } from 'react'
import { Alert, Modal } from 'antd'
import { changeUserRole } from '../api/users'
import { getErrorMessage } from '../lib/format'
import type { AuthUser } from '../types/auth'

// UserRoleModal 明示权限变化和重新登录要求，出错时保留确认内容。
export default function UserRoleModal({
  target,
  role,
  onClose,
  onSaved,
}: {
  target: AuthUser
  role: AuthUser['role']
  onClose: () => void
  onSaved: (user: AuthUser) => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const granting = role === 'superadmin'
  const revoking = target.role === 'superadmin'
  const title = granting
    ? '设为超管？'
    : revoking
      ? '撤销超管权限？'
      : role === 'admin'
        ? '设为管理员？'
        : '撤销管理员权限？'
  // save 使用页面读取的原角色，冲突时要求刷新而不覆盖。
  const save = async () => {
    if (saving || target.roleProtected || role === target.role) return
    setSaving(true)
    setError('')
    try {
      onSaved(await changeUserRole(target.id, role, target.role))
    } catch (failure) {
      setError(getErrorMessage(failure, '无法确认角色变更结果，请刷新用户列表检查后再操作。'))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Modal
      open
      centered
      title={title}
      okText={granting ? '确认设为超管' : revoking ? '确认撤销超管' : '确认调整角色'}
      cancelText="取消"
      confirmLoading={saving}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: !saving }}
      okButtonProps={{ className: 'h-11 sm:h-8', danger: granting || revoking }}
      cancelButtonProps={{ disabled: saving, className: 'h-11 sm:h-8' }}
      onCancel={onClose}
      onOk={() => void save()}
    >
      <p className="my-4 font-semibold break-all">{target.email}</p>
      <p className="text-sm leading-relaxed">
        {granting
          ? '将可管理管理员、查看所有成员登录记录、修改全站资源和网络设置、清理镜像。该账号不能授权或撤销其他超管。'
          : revoking
            ? '将恢复为管理员，仍可管理全部项目和普通成员，但不能再调整角色、查看他人登录记录或修改平台设置。'
            : role === 'admin'
              ? '将可管理所有用户的项目、普通用户邮箱，并查看服务器信息。'
              : '将仅能管理自己的项目，无法管理其他用户或查看服务器信息。该用户为他人项目创建的部署 Token 将永久失效，自己项目的 Token 保留。'}
      </p>
      <p className="mt-3 text-sm text-muted">
        项目归属保持不变。原有登录会话和验证码会失效，该用户需要重新获取验证码登录。
      </p>
      {error && <Alert className="mt-4" type="error" showIcon title={error} />}
    </Modal>
  )
}
