import { dataverseRequest } from '../src/store/dataverseClient.ts'

const path =
  "EntityDefinitions(LogicalName='hc_activity')/Attributes(LogicalName='hc_sourcesjson')"
const res = await dataverseRequest('GET', path, {
  query: { select: ['LogicalName', 'AttributeType', 'MaxLength', 'SchemaName'] },
})
console.log(JSON.stringify(res.data, null, 2))
