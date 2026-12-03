/** Detect “what model are you” style questions (CN / EN). */
export function looksLikeModelQuestion(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  return /(?:什么|哪个|哪一|哪款).{0,8}模型|用的什么\s*(?:模型|ai|大模型)|当前(?:用的|的)?模型|底层模型|你用的是什么|what\s+(?:ai\s+)?model|which\s+model|what\s+llm/i.test(
    t,
  )
}
