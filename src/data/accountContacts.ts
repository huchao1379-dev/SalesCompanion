/**
 * Local overlay for account contacts.
 * CRM writes go through the API; department / role / email / primary stay enrichable locally
 * when the seed schema does not yet model them.
 */
import { api } from '../api/client'
import type { ProfileContact } from './accountProfile'

const STORAGE_KEY = 'salescompanion.accountContacts.v1'

export type AccountContactDraftInput = {
  accountId: string
  accountRef: string
  name: string
  title?: string
  department?: string
  role?: string
  phone?: string
  email?: string
  isPrimary?: boolean
}

export type LocalAccountContact = {
  id: string
  accountId: string
  accountRef: string
  name: string
  title: string
  department: string
  role: string
  phone: string | null
  email: string | null
  isPrimary: boolean
  createdAt: string
  /** api = CRM write succeeded; local = device-only fallback */
  origin: 'api' | 'local'
}

export type CreateAccountContactResult = {
  contact: ProfileContact
  origin: 'api' | 'local'
  message: string
}

type Listener = (contacts: LocalAccountContact[]) => void

const listeners = new Set<Listener>()

function emit(contacts: LocalAccountContact[]) {
  listeners.forEach((l) => l(contacts))
}

function readAll(): LocalAccountContact[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((row) => normalizeLocal(row))
      .filter((row): row is LocalAccountContact => Boolean(row))
  } catch {
    return []
  }
}

function writeAll(rows: LocalAccountContact[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(rows))
  emit(rows)
}

function normalizeLocal(raw: unknown): LocalAccountContact | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Partial<LocalAccountContact>
  if (!row.id || !row.accountId || !row.name) return null
  return {
    id: String(row.id),
    accountId: String(row.accountId),
    accountRef: String(row.accountRef || row.accountId),
    name: String(row.name).trim() || '未命名联系人',
    title: String(row.title || '').trim() || '待补充',
    department: String(row.department || '').trim() || '待补充',
    role: String(row.role || '').trim() || '待补充',
    phone: row.phone ? String(row.phone).trim() || null : null,
    email: row.email ? String(row.email).trim() || null : null,
    isPrimary: Boolean(row.isPrimary),
    createdAt: String(row.createdAt || new Date().toISOString()),
    origin: row.origin === 'api' ? 'api' : 'local',
  }
}

function uid() {
  return `contact_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function matchesAccount(row: LocalAccountContact, accountId: string, accountRef?: string) {
  if (row.accountId === accountId) return true
  if (accountRef && (row.accountRef === accountRef || row.accountId === accountRef)) return true
  return false
}

export function listLocalAccountContacts(accountId: string, accountRef?: string): LocalAccountContact[] {
  return readAll().filter((row) => matchesAccount(row, accountId, accountRef))
}

export function subscribeLocalAccountContacts(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function upsertLocal(contact: LocalAccountContact) {
  const all = readAll()
  const next = all.filter((row) => row.id !== contact.id)
  if (contact.isPrimary) {
    for (const row of next) {
      if (matchesAccount(row, contact.accountId, contact.accountRef)) row.isPrimary = false
    }
  }
  next.unshift(contact)
  writeAll(next)
  return contact
}

function toProfileContact(row: LocalAccountContact, canViewChannels: boolean): ProfileContact {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    department: row.department,
    role: row.role,
    isPrimary: row.isPrimary,
    lastContactAt: null,
    phone: row.phone,
    email: row.email,
    canViewChannels,
    channelsVisible: canViewChannels,
  }
}

/** Merge CRM contacts with local overlays / offline creates. */
export function mergeAccountContacts(
  contacts: ProfileContact[],
  accountId: string,
  accountRef?: string,
): ProfileContact[] {
  const local = listLocalAccountContacts(accountId, accountRef)
  if (local.length === 0) return contacts

  const byId = new Map(contacts.map((c) => [c.id, { ...c }]))
  const names = new Set(contacts.map((c) => c.name.trim().toLowerCase()))

  for (const row of local) {
    const existing = byId.get(row.id)
    if (existing) {
      if (row.department && row.department !== '待补充') existing.department = row.department
      if (row.role && row.role !== '待补充') existing.role = row.role
      if (row.email) existing.email = row.email
      if (row.phone && !existing.phone) existing.phone = row.phone
      if (row.title && row.title !== '待补充' && existing.title === '待补充') existing.title = row.title
      if (row.isPrimary) existing.isPrimary = true
      continue
    }
    if (names.has(row.name.trim().toLowerCase()) && row.origin === 'api') continue
    byId.set(row.id, toProfileContact(row, true))
  }

  const merged = Array.from(byId.values())
  const hasPrimary = merged.some((c) => c.isPrimary)
  if (!hasPrimary && merged[0]) merged[0].isPrimary = true
  if (hasPrimary) {
    let seen = false
    for (const c of merged) {
      if (c.isPrimary) {
        if (seen) c.isPrimary = false
        else seen = true
      }
    }
  }
  return merged
}

export async function createAccountContact(
  input: AccountContactDraftInput,
): Promise<CreateAccountContactResult> {
  const name = input.name.trim()
  if (!name) throw new Error('请填写联系人姓名')

  const title = input.title?.trim() || ''
  const department = input.department?.trim() || ''
  const role = input.role?.trim() || ''
  const phone = input.phone?.trim() || ''
  const email = input.email?.trim() || ''
  const isPrimary = Boolean(input.isPrimary)

  try {
    const res = await api.createAccountContact(input.accountId || input.accountRef, {
      name,
      title: title || undefined,
      phone: phone || undefined,
    })
    const contactId = String(res.contact?.id || uid())
    const saved = upsertLocal({
      id: contactId,
      accountId: input.accountId,
      accountRef: input.accountRef,
      name: String(res.contact?.name || name),
      title: title || String(res.contact?.title || '') || '待补充',
      department: department || '待补充',
      role: role || '待补充',
      phone: phone || (res.contact?.phone ? String(res.contact.phone) : null),
      email: email || null,
      isPrimary,
      createdAt: new Date().toISOString(),
      origin: 'api',
    })
    return {
      contact: toProfileContact(saved, true),
      origin: 'api',
      message: '联系人已写入 CRM',
    }
  } catch (err) {
    const saved = upsertLocal({
      id: uid(),
      accountId: input.accountId,
      accountRef: input.accountRef,
      name,
      title: title || '待补充',
      department: department || '待补充',
      role: role || '待补充',
      phone: phone || null,
      email: email || null,
      isPrimary,
      createdAt: new Date().toISOString(),
      origin: 'local',
    })
    const reason = err instanceof Error ? err.message : '写入失败'
    return {
      contact: toProfileContact(saved, true),
      origin: 'local',
      message: `已保存到本地（${reason}），未确认写入 CRM`,
    }
  }
}
