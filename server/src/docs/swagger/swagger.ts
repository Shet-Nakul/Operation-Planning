import { OpenAPIV3 } from 'openapi-types';
import { authDocs } from './auth';
import { organizationsDocs } from './organizations';
import { usersDocs } from './users';
import { rolesDocs } from './roles';
import { activityLogsDocs } from './activityLogs';
import { catalogsDocs } from './catalogs';
import { globalSettingsDocs } from './globalSettings';
import { forbiddenPatternsDocs } from './forbiddenPatterns';
import { contractsDocs } from './contracts';
import { staffDocs } from './staff';
import { poolsDocs } from './pools';
import { renewableResourcesDocs, renewableResourcesTag, resourceUnitsTag } from './renewableResources';
import { nonRenewableResourcesDocs } from './nonRenewableResources';
import { rosteringDocs } from './rostering';
import { surgeriesDocs } from './surgeries';
import { planningDocs } from './planning';
import { leaveRequestsDocs, staffRequestsTag } from './leaveRequests';
import { attendanceDocs } from './attendance';
import { allocationDocs, allocationTag } from './allocation';

export const swaggerDocs: OpenAPIV3.Document = {
  openapi: '3.0.0',
  info: {
    title: 'Hospital Management API',
    version: '1.0.0',
    description: 'API documentation for Organizations, Users, Catalogs, Contracts, Staff, Resource Pools, and Renewable Resources',
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  security: [
    {
      bearerAuth: [],
    },
  ],
  paths: {
    ...authDocs,
    ...organizationsDocs,
    ...usersDocs,
    ...rolesDocs,
    ...activityLogsDocs,
    ...catalogsDocs,
    ...globalSettingsDocs,
    ...forbiddenPatternsDocs,
    ...contractsDocs,
    ...staffDocs,
    ...poolsDocs,
    ...renewableResourcesDocs,
    ...nonRenewableResourcesDocs,
    ...rosteringDocs,
    ...surgeriesDocs,
    ...planningDocs,
    ...leaveRequestsDocs,
    ...attendanceDocs,
    ...allocationDocs,
  } as any,
};

// Declare every tag in the order it first appears, so adding a description to one tag doesn't move it to the top.
const tagDescriptions: Record<string, OpenAPIV3.TagObject> = { [staffRequestsTag.name]: staffRequestsTag, [renewableResourcesTag.name]: renewableResourcesTag, [resourceUnitsTag.name]: resourceUnitsTag, [allocationTag.name]: allocationTag };
const tagNames: string[] = [];
for (const item of Object.values(swaggerDocs.paths)) {
  for (const op of Object.values(item ?? {})) {
    for (const tag of (op as OpenAPIV3.OperationObject)?.tags ?? []) if (!tagNames.includes(tag)) tagNames.push(tag);
  }
}
swaggerDocs.tags = tagNames.map(name => tagDescriptions[name] ?? { name });
