import { useState } from 'react'
import { Button, Modal, Segmented } from 'antd'
import type { AuthUser } from '../types/auth'
import ActivityLog from './ActivityLog'

// UserActivityModal 按固定账号查看日志，每次切换类别时回到第一页。
export default function UserActivityModal({
  member,
  canViewLogins,
  onClose,
}: {
  member: AuthUser
  canViewLogins: boolean
  onClose: () => void
}) {
  const [category, setCategory] = useState<'operation' | 'auth'>('operation')
  return (
    <Modal
      open
      centered
      width={680}
      styles={{ body: { maxHeight: '65dvh', overflowY: 'auto' } }}
      title={<span className="break-all">{member.email} · 活动记录</span>}
      onCancel={onClose}
      footer={
        <Button className="h-11 sm:h-8" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {canViewLogins && (
        <div className="my-4">
          <Segmented
            block
            size="large"
            aria-label="记录分类"
            value={category}
            onChange={setCategory}
            options={[
              { value: 'operation', label: '操作记录' },
              { value: 'auth', label: '登录记录' },
            ]}
          />
          {category === 'auth' && (
            <p className="mt-3 text-sm text-muted">
              有效会话在退出或过期前保留，不能据此判断是否在线。
            </p>
          )}
        </div>
      )}
      <ActivityLog key={category} actorId={member.id} category={category} />
    </Modal>
  )
}
