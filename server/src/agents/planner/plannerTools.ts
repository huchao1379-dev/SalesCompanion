/** Assemble the Planner allow-listed tool set for one turn. */
import type { ChatTool } from '../../llm/types.js'
import {
  accountQueryTools,
  orderQueryTools,
} from '../../tools/readOnlyAgentTools.js'
import { generalAssistTools } from '../../tools/webTools.js'
import {
  makeClarifyTool,
  makeQueryAccountTool,
  makeSkillTool,
  type PlannerSession,
} from './toolAdapters.js'

export function buildPlannerTools(session: PlannerSession): ChatTool[] {
  const skillTools: ChatTool[] = [
    makeSkillTool({
      session,
      name: 'run_capture_visit',
      description:
        '把用户描述的拜访整理成活动草稿（可含督导）。只产出待确认草稿，不会直接写入 CRM。',
      intent: 'capture_visit',
      agents: ['EntityExtract', 'ActivityCreate', 'ActivitySupervisor'],
      displayName: '拜访录入技能',
    }),
    makeQueryAccountTool(session),
    makeSkillTool({
      session,
      name: 'run_list_accounts',
      description: '列出种子库客户或客户数量，不点名某一家。',
      intent: 'list_accounts',
      agents: ['AccountList'],
      displayName: '客户列表技能',
    }),
    makeSkillTool({
      session,
      name: 'run_query_order',
      description: '查询订单、发货、物流、清关、ETA。需要客户名或记忆中的客户。',
      intent: 'query_order',
      agents: ['OrderQuery'],
      displayName: '订单物流技能',
    }),
    makeSkillTool({
      session,
      name: 'run_work_summary',
      description: '根据本人今日/本周拜访生成日报或工作小结。',
      intent: 'work_summary',
      agents: ['WorkSummary'],
      displayName: '工作总结技能',
    }),
    makeSkillTool({
      session,
      name: 'run_general_assist',
      description: '话术、邮件、会议准备、翻译、行业常识与通用问答；可配合网页工具。',
      intent: 'general_assist',
      agents: ['GeneralAssist'],
      displayName: '通用助手技能',
    }),
    makeClarifyTool(session),
  ]

  // Deduplicate read-only CRM tools (search appears in both lists).
  const readonlyByName = new Map<string, ChatTool>()
  for (const tool of [...accountQueryTools, ...orderQueryTools, ...generalAssistTools()]) {
    readonlyByName.set(tool.name, tool)
  }

  return [...readonlyByName.values(), ...skillTools]
}
