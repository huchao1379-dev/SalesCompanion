export type AgendaTarget = 'capture' | 'chat' | 'account' | 'opportunity' | 'brief' | 'detail'

export type CalEventType = 'meeting' | 'visit' | 'call' | 'other' | 'email'

export type AgendaItem = {
  id: string
  day: number
  type: CalEventType
  title: string
  time: string
  location: string
  target: AgendaTarget
  orgName: string
  orgIndustry: string
  orgPhone: string
  notes: string
  status: 'Draft' | 'Confirmed' | 'Completed'
  contacts: Array<{ name: string; role: string; phone: string }>
}

export const EVENT_META: Record<CalEventType, { label: string; className: string }> = {
  meeting: { label: '会议', className: 'is-meeting' },
  visit: { label: '拜访', className: 'is-visit' },
  call: { label: '电话', className: 'is-call' },
  other: { label: '其他', className: 'is-other' },
  email: { label: '邮件', className: 'is-email' },
}

function withDefaults(
  partial: Omit<AgendaItem, 'id' | 'orgName' | 'orgIndustry' | 'orgPhone' | 'notes' | 'status' | 'contacts'> &
    Partial<Pick<AgendaItem, 'orgName' | 'orgIndustry' | 'orgPhone' | 'notes' | 'status' | 'contacts'>>,
): AgendaItem {
  return {
    id: `${partial.day}-${partial.time}-${partial.title}`,
    orgName: partial.orgName ?? '上海仁济医院',
    orgIndustry: partial.orgIndustry ?? '医疗健康',
    orgPhone: partial.orgPhone ?? '021-6838-3333',
    notes: partial.notes ?? '演示日程：跟进产品介绍与采购窗口确认。',
    status: partial.status ?? 'Draft',
    contacts: partial.contacts ?? [
      { name: '张主任', role: '科室主任', phone: '13800001111' },
      { name: '李采购', role: '采购专员', phone: '13800002222' },
    ],
    ...partial,
  }
}

/**
 * Demo month schedule — events are pinned to calendar days of the current month.
 * Do NOT bind demos to `today`: that made the same UK visit pile reappear every day.
 */
export function buildMonthEvents(now: Date): AgendaItem[] {
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const clamp = (d: number) => Math.min(Math.max(d, 1), daysInMonth)

  return [
    withDefaults({
      day: clamp(3),
      type: 'visit',
      title: '仁济医院随访',
      time: '10:00',
      location: '黄浦区山东中路145号',
      target: 'detail',
      orgName: '上海仁济医院',
    }),
    withDefaults({
      day: clamp(3),
      type: 'call',
      title: 'N17 标书电话确认',
      time: '15:00',
      location: '电话 · 采购窗口',
      target: 'detail',
      orgName: '上海仁济医院',
    }),
    withDefaults({
      day: clamp(4),
      type: 'visit',
      title: '华山医院科室沟通',
      time: '09:30',
      location: '静安区乌鲁木齐中路12号',
      target: 'detail',
      orgName: '上海华山医院',
    }),
    withDefaults({
      day: clamp(6),
      type: 'visit',
      title: 'Hospital Alpha 拜访',
      time: '14:30',
      location: '浦东新区',
      target: 'detail',
      orgName: 'Hospital Alpha',
    }),
    withDefaults({
      day: clamp(8),
      type: 'meeting',
      title: '季度管道评审',
      time: '09:30',
      location: '线上 · Teams',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(9),
      type: 'visit',
      title: '手术室设备现场查看',
      time: '10:30',
      location: '徐汇区宜山路',
      target: 'detail',
      orgName: '中山医院',
      notes: '手术室场景走访，确认监护仪安装条件。',
    }),
    withDefaults({
      day: clamp(10),
      type: 'visit',
      title: '瑞金医院术后回访',
      time: '13:00',
      location: '黄浦区瑞金二路',
      target: 'detail',
      orgName: '瑞金医院',
    }),
    withDefaults({
      day: clamp(11),
      type: 'meeting',
      title: '远程会诊平台演示',
      time: '12:00',
      location: '线上演示',
      target: 'detail',
      orgName: 'Manchester University NHS',
      notes: 'Teams 演示远程会诊平台并答疑。',
    }),
    withDefaults({
      day: clamp(12),
      type: 'call',
      title: '采购窗口电话确认',
      time: '11:00',
      location: '电话 · 采购',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(15),
      type: 'visit',
      title: '客户现场演示',
      time: '15:00',
      location: '徐汇区漕溪北路88号',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(15),
      type: 'email',
      title: '发送报价跟进邮件',
      time: '16:40',
      location: '邮箱 · 跟进',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(17),
      type: 'visit',
      title: '科室回访',
      time: '09:00',
      location: '静安区南京西路1515号',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(17),
      type: 'email',
      title: '合同条款确认邮件',
      time: '18:00',
      location: '邮箱 · 合同',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(18),
      type: 'visit',
      title: '肿瘤科简报沟通',
      time: '17:00',
      location: '浦东新区',
      target: 'detail',
      orgName: '复旦大学附属肿瘤医院',
    }),
    withDefaults({
      day: clamp(21),
      type: 'visit',
      title: '新商机摸底',
      time: '13:30',
      location: '闵行区沪闵路6088号',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(21),
      type: 'call',
      title: '售后问题回电',
      time: '16:00',
      location: '电话 · 支持',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(27),
      type: 'meeting',
      title: '周复盘会议',
      time: '10:00',
      location: '总部会议室 A',
      target: 'detail',
    }),
    withDefaults({
      day: clamp(27),
      type: 'other',
      title: '内部资料整理',
      time: '15:30',
      location: 'CRM 工作区',
      target: 'detail',
    }),
  ]
}
