import { dataverseRequest } from '../src/store/dataverseClient.js'

async function maxlen(entity: string, attr: string) {
  const path =
    `EntityDefinitions(LogicalName='${entity}')/Attributes(LogicalName='${attr}')/Microsoft.Dynamics.CRM.StringAttributeMetadata`
  try {
    const res = await dataverseRequest('GET', path, {
      query: { select: ['LogicalName', 'MaxLength'] },
    })
    const data = res.data as { MaxLength?: number }
    console.log(`${entity}.${attr} = ${data.MaxLength}`)
  } catch (e) {
    console.log(`${entity}.${attr} fail:`, e instanceof Error ? e.message.slice(0, 120) : e)
  }
}

for (const a of [
  'hc_sourcesjson',
  'hc_summary',
  'hc_sourcetranscript',
  'hc_subject',
  'hc_createdbyagent',
  'hc_sessionkey',
  'hc_idempotencykey',
  'hc_accountname',
]) {
  await maxlen('hc_activity', a)
}
await maxlen('hc_opportunity', 'hc_supervisorhints')
await maxlen('hc_opportunity', 'hc_sourcesjson')
