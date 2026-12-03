import './AddContactSheet.css'
import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { createAccountContact, type CreateAccountContactResult } from '../data/accountContacts'
import { IconClose } from './DashIcons'
import { IconButton } from './IconButton'
import { SheetScrim } from './SheetScrim'

export type AddContactSheetProps = {
  open: boolean
  accountId: string
  accountRef: string
  accountName: string
  onClose: () => void
  onAdded?: (result: CreateAccountContactResult) => void
}

type FormState = {
  name: string
  title: string
  department: string
  role: string
  phone: string
  email: string
  isPrimary: boolean
}

const EMPTY_FORM: FormState = {
  name: '',
  title: '',
  department: '',
  role: '',
  phone: '',
  email: '',
  isPrimary: false,
}

function isValidPhone(value: string) {
  if (!value) return true
  return /^[\d+\-\s()]{6,20}$/.test(value)
}

function isValidEmail(value: string) {
  if (!value) return true
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

export function AddContactSheet({
  open,
  accountId,
  accountRef,
  accountName,
  onClose,
  onAdded,
}: AddContactSheetProps) {
  const titleId = useId()
  const nameId = useId()
  const titleFieldId = useId()
  const deptId = useId()
  const roleId = useId()
  const phoneId = useId()
  const emailId = useId()
  const primaryId = useId()

  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(EMPTY_FORM)
    setError(null)
    setSaving(false)
  }, [open, accountId])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, saving])

  if (!open) return null

  const host = typeof document !== 'undefined' ? document.querySelector('.app-shell') : null

  function patch<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }))
    setError(null)
  }

  async function handleSubmit() {
    if (saving) return
    const name = form.name.trim()
    if (name.length < 2) {
      setError('请填写至少 2 个字的联系人姓名')
      return
    }
    if (!isValidPhone(form.phone.trim())) {
      setError('电话格式不正确')
      return
    }
    if (!isValidEmail(form.email.trim())) {
      setError('邮箱格式不正确')
      return
    }

    setSaving(true)
    setError(null)
    try {
      const result = await createAccountContact({
        accountId,
        accountRef,
        name,
        title: form.title.trim() || undefined,
        department: form.department.trim() || undefined,
        role: form.role.trim() || undefined,
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        isPrimary: form.isPrimary,
      })
      onAdded?.(result)
      window.setTimeout(() => onClose(), 180)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试')
      setSaving(false)
    }
  }

  const sheet = (
    <div className="ui-overlay-root add-contact-sheet-root" role="presentation">
      <SheetScrim
        label="关闭添加联系人"
        onClose={() => {
          if (!saving) onClose()
        }}
      />
      <section
        className={`add-contact-sheet ui-sheet${saving ? ' is-saving' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="ui-sheet__grab add-contact-sheet__grab" aria-hidden>
          <span className="ui-sheet__handle add-contact-sheet__handle" />
        </div>

        <header className="add-contact-sheet__head">
          <div className="add-contact-sheet__copy">
            <h2 id={titleId}>添加联系人</h2>
            <p className="add-contact-sheet__meta">{accountName}</p>
          </div>
          <IconButton
            variant="soft"
            size="sm"
            squared
            aria-label="关闭"
            disabled={saving}
            onClick={onClose}
          >
            <IconClose />
          </IconButton>
        </header>

        <div className="add-contact-sheet__body">
          <label className="ui-field add-contact-sheet__field" htmlFor={nameId}>
            <span>
              姓名 <em>*</em>
            </span>
            <input
              id={nameId}
              value={form.name}
              autoComplete="name"
              enterKeyHint="next"
              placeholder="例如：张主任"
              disabled={saving}
              onChange={(e) => patch('name', e.target.value)}
            />
          </label>

          <div className="add-contact-sheet__row">
            <label className="ui-field add-contact-sheet__field" htmlFor={titleFieldId}>
              <span>职位</span>
              <input
                id={titleFieldId}
                value={form.title}
                placeholder="设备科主任"
                disabled={saving}
                onChange={(e) => patch('title', e.target.value)}
              />
            </label>
            <label className="ui-field add-contact-sheet__field" htmlFor={deptId}>
              <span>部门</span>
              <input
                id={deptId}
                value={form.department}
                placeholder="设备科"
                disabled={saving}
                onChange={(e) => patch('department', e.target.value)}
              />
            </label>
          </div>

          <label className="ui-field add-contact-sheet__field" htmlFor={roleId}>
            <span>角色</span>
            <input
              id={roleId}
              value={form.role}
              placeholder="决策人 / 影响人 / 使用者"
              disabled={saving}
              onChange={(e) => patch('role', e.target.value)}
            />
          </label>

          <div className="add-contact-sheet__row">
            <label className="ui-field add-contact-sheet__field" htmlFor={phoneId}>
              <span>电话</span>
              <input
                id={phoneId}
                type="tel"
                inputMode="tel"
                value={form.phone}
                placeholder="可选"
                disabled={saving}
                onChange={(e) => patch('phone', e.target.value)}
              />
            </label>
            <label className="ui-field add-contact-sheet__field" htmlFor={emailId}>
              <span>邮箱</span>
              <input
                id={emailId}
                type="email"
                inputMode="email"
                value={form.email}
                placeholder="可选"
                disabled={saving}
                onChange={(e) => patch('email', e.target.value)}
              />
            </label>
          </div>

          <label className="add-contact-sheet__check" htmlFor={primaryId}>
            <input
              id={primaryId}
              type="checkbox"
              checked={form.isPrimary}
              disabled={saving}
              onChange={(e) => patch('isPrimary', e.target.checked)}
            />
            <span>设为主联系人</span>
          </label>

          <p className="add-contact-sheet__hint">
            姓名会写入 CRM；部门 / 角色 / 邮箱在当前演示环境可能仅本地保留。
          </p>

          {error ? (
            <p className="add-contact-sheet__error" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <footer className="ui-sheet__footer add-contact-sheet__footer">
          <button type="button" className="btn btn--ghost" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn--accent"
            disabled={saving || form.name.trim().length < 2}
            onClick={() => void handleSubmit()}
          >
            {saving ? '保存中…' : '保存联系人'}
          </button>
        </footer>
      </section>
    </div>
  )

  return host ? createPortal(sheet, host) : sheet
}
