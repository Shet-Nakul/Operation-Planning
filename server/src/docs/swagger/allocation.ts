import { OpenAPIV3 } from 'openapi-types';

export const allocationTag: OpenAPIV3.TagObject = {
  name: 'Bed Allocation',
  description: `Decides **which on-duty staff member looks after which bed**, per time block, using the new solver's
matching service (\`WS /matching/\`, set \`WEBSOCKET_URL_MATCHING\`, e.g. \`ws://127.0.0.1:8001/matching/\`).

**Groups (one payload each):** the organization's pools are grouped by **department + ward**. Staff pools (\`/api/pools\`) and bed pools (\`/api/resources/pools\`) with the same department and the same ward (or both without a ward) form one group, and each group is one solver request; a run sends them **one at a time**. Staff pools use their \`department_id\` / \`ward_id\`; bed pools their \`ward_id\` and their free-text \`department\` matched to a Department by name. A group needs both kinds: bed pools no staff pool matches are listed in \`unmatched_bed_pools\`. \`GET /api/allocation/groups\` shows the grouping; \`department_id\` / \`ward_id\` in a request limit it to those groups.

**Where each group's data comes from:**

| Solver field | Taken from |
|---|---|
| \`patient\` | The **beds** of the group's bed pools: every unit with \`fields.acuity_score\` set, keyed by its \`unit_id\` (e.g. \`ICU-01\`), \`acuteness\` = that acuity rounded to 0-10. A bed without an acuity is empty and left out. Use \`acuity_field\` for another field, \`bed_field\` to key by a field such as \`bed_id\`. |
| \`staff_availability\` | The stored roster (\`/api/rosterings\`) of the group's staff pools for the **start day and the next day**: per pool, per day, per shift, the staff on duty. Only shifts from the Shift catalog; off/leave days are left out. |
| \`staff\` | Everyone on that roster: \`competency_score\`, \`min_assignment\`, \`max_assignment\` from the staff member's \`pool_fields\` (fields their staff pools define in \`staff_fields\`) (sent as \`competency\`, \`min assignment\`, \`max assignment\`), else \`defaults\`. |
| \`shift_timing\` | Every **ACTIVE** shift in the Shift catalog with its start/end time (\`6:00\` sent as \`06:00\`). |
| \`previous\` | Saved results of this group for the **previous 2 days** (from 00:00 two days before the start day) up to the start: per staff member, the beds they had in each block. Keeps each bed with the same nurse (continuity) and balances acuity load. Beds that are empty now, and staff not on this roster, drop out. |
| \`allocated\` | Saved results of this group that are **not yet done** (blocks ending after the start) for the start day and the next day, per staff member. The solver keeps them as they are. An entry that no longer fits is dropped and listed in \`warnings\`: a bed that is empty now, a staff member no longer on duty then, or a bed whose acuity is now above their competency. |

**How the solver decides:** shifts are cut into blocks wherever someone comes on or goes off duty. In every block from the start onwards each bed gets exactly one on-duty staff member whose competency >= the bed's acuity, while keeping beds with the same person, balancing acuity and respecting min/max assignments. \`config\` is fixed for now (assignment 0, predefine 5, continuity 3, staff_acute_load 1, staff_max/min_assignment_load 1 soft, skill_shortage 10, skill_surplus 1); only the adjustments below change it.

**Steps:**
1. Make sure the staff pools are rostered (\`POST /api/rostering\`) and occupied beds have \`acuity_score\` (\`PATCH /api/resources/units/{unit_id}\`; clear it with \`null\` when the bed is empty).
2. \`POST /api/allocation/payload\`: every group's exact request, with \`ready\` and any \`problems\`. Nothing is sent or saved.
3. \`POST /api/allocation\`: sends the ready groups one at a time, saves each answer under its group and returns who has which beds. A run replaces a group's saved plan for the time it covers.
4. \`GET /api/allocation\`: saved plans for a day range, every group or \`?group=\`.

**Beds follow attendance:** a saved allocation is written onto the beds only for staff marked PRESENT. For the block running now, each of that staff member's beds gets \`assigned_to\` = staff id, \`assigned_at\` = block start and \`estimated_release\` = block end. This happens when attendance is recorded, changed or deleted, after each allocation run, and every 60 s so a bed moves to the next block's staff when a new block starts. A bed whose current staff isn't PRESENT (ABSENT, not marked yet, or no block now) is cleared and gets \`last_released_at\`. MAINTENANCE beds are left alone. Each change is a \`UNIT_UPDATED\` event with \`details.source: "bed_allocation"\`; these events don't start another allocation run.

**Runs automatically after resource changes:** every create or update of a bed pool, a unit (e.g. a new \`acuity_score\`, a status change) or a reservation is recorded as a change event (\`/api/resources/.../events\`) and marks that pool's department + ward group. About 10 s later (after 3 s without further changes, so a burst of edits is one run) the server allocates **only those groups**, from now, and saves the result as \`POST /api/allocation\` would. A pool moved to another department or ward also re-runs the group it left. Only one allocation runs at a time; a manual \`POST /api/allocation\` during a run gets 409. Groups that can't run (no roster, no occupied beds, problems) are skipped and only logged. Nothing runs without \`WEBSOCKET_URL_MATCHING\`.

**Adjusted for you (listed in \`warnings\`):**
- A block that ends exactly at the start (e.g. nobody on duty until a 06:00 shift) would make the solver fail, so it gets the start one minute later.
- When someone on duty is below a bed's acuity, \`skill_shortage\` and \`skill_surplus\` are turned off: the solver fails on them in that case.
- When no rostered block falls in the 8 h before the start (e.g. the start is the day's first shift), \`continuity\` is turned off, because the solver needs one.

**Skipped before the solver** (in \`skipped\`, the other groups still run): a block with nobody on duty, a bed whose acuity no one on duty reaches, no occupied beds, or nobody rostered.`,
};

const scopeProps: Record<string, OpenAPIV3.SchemaObject> = {
  department_id: { type: 'integer', description: 'Optional filter: only groups of this department. Default: every group.' },
  ward_id: { type: 'integer', description: 'Optional filter: only groups of this ward.' },
};

const requestBody: OpenAPIV3.RequestBodyObject = {
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ...scopeProps,
          date: { type: 'string', format: 'date', description: 'Start day (APP_TIMEZONE). Normally left out: the run starts at the current date and time. Send it to plan another time.', example: '2026-12-31' },
          time: { type: 'string', example: '06:00', description: 'Start time HH:MM, only with date (then default 00:00). Left out with date: the current time.' },
          bed_field: { type: 'string', description: 'Unit field holding the bed id (e.g. bed_id). Default: the unit_id.' },
          acuity_field: { type: 'string', default: 'acuity_score', description: 'Unit field holding the acuity (0-10). Beds without it are empty and left out.' },
          defaults: {
            type: 'object',
            description: 'Used when a staff member has no value.',
            properties: {
              competency_score: { type: 'integer', default: 5 },
              min_assignment: { type: 'integer', default: 0 },
              max_assignment: { type: 'integer', description: 'Default: number of occupied beds.' },
            },
          },
        },
      },
      examples: {
        now: { summary: 'Every group, from now (usual)', value: {} },
        at: { summary: 'Every group, from 06:00 on 1 Jan', value: { date: '2027-01-01', time: '06:00' } },
        ward: { summary: 'Only the ICU Ward A group', value: { ward_id: 10 } },
      },
    },
  },
};

const errorResponses: OpenAPIV3.ResponsesObject = {
  400: {
    description: 'Invalid request',
    content: { 'application/json': { examples: {
      time: { value: { success: false, error: 'Validation error', details: [{ message: 'time needs a date' }] } },
      unknown: { value: { success: false, error: 'Validation error', details: [{ code: 'unrecognized_keys', keys: ['config'], message: "Unrecognized key(s) in object: 'config'" }] } },
    } } },
  },
  409: {
    description: 'No group to allocate',
    content: { 'application/json': { examples: {
      filter: { value: { success: false, error: 'No allocation group has that department/ward (a group needs bed pools and staff pools with the same department and ward)', details: { unmatched: [] } } },
    } } },
  },
};

export const allocationDocs: OpenAPIV3.PathsObject = {
  '/api/allocation/groups': {
    get: {
      tags: ['Bed Allocation'],
      summary: 'How pools are grouped (department + ward)',
      description: 'One group = staff pools and bed pools with the same department and ward = one solver request. Nothing is built.',
      responses: {
        200: { description: 'Groups and unmatched bed pools', content: { 'application/json': { example: {
            "success": true,
            "data": [
              {
                "group": "department:2|ward:none",
                "name": "Critical Care / no ward",
                "department_id": 2,
                "department": "Critical Care",
                "ward_id": null,
                "ward": null,
                "staff_pools": [
                  "CRI-RES-0002"
                ],
                "bed_pools": [
                  "TSTB-BED-775"
                ]
              },
              {
                "group": "department:2|ward:10",
                "name": "Critical Care / ICU Ward A",
                "department_id": 2,
                "department": "Critical Care",
                "ward_id": 10,
                "ward": "ICU Ward A",
                "staff_pools": [
                  "ICU-0007"
                ],
                "bed_pools": [
                  "ICU-BED-0001"
                ]
              }
            ],
            "unmatched_bed_pools": [
              {
                "pool_id": "OR-VENT-0013",
                "reason": "department \"Perioperative Services\" is not in the Department catalog and it has no ward"
              }
            ]
          } } } },
      },
    },
  },
  '/api/allocation/payload': {
    post: {
      tags: ['Bed Allocation'],
      summary: "Preview every group's solver request (nothing sent or saved)",
      description: 'Builds each group\'s exact `{data, config, start_date, time}` request. `ready: true` means POST /api/allocation will send it; otherwise `summary.problems` says why not. Groups that can\'t be built at all are in `skipped`.',
      requestBody,
      responses: {
        200: { description: 'One entry per group', content: { 'application/json': { example: {
            "success": true,
            "groups": [
              {
                "group": "department:2|ward:10",
                "name": "Critical Care / ICU Ward A",
                "ready": true,
                "summary": {
                  "group": {
                    "key": "department:2|ward:10",
                    "name": "Critical Care / ICU Ward A",
                    "department_id": 2,
                    "department": "Critical Care",
                    "ward_id": 10,
                    "ward": "ICU Ward A"
                  },
                  "start": "01-01-2027T06:00",
                  "staff_pools": [
                    "ICU-0007"
                  ],
                  "resource_pools": [
                    "ICU-BED-0001"
                  ],
                  "beds": [
                    {
                      "bed_id": "ICU-01",
                      "unit_id": "ICU-01",
                      "acuteness": 7
                    },
                    {
                      "bed_id": "ICU-02",
                      "unit_id": "ICU-02",
                      "acuteness": 4
                    },
                    {
                      "bed_id": "ICU-03",
                      "unit_id": "ICU-03",
                      "acuteness": 7
                    },
                    {
                      "bed_id": "ICU-04",
                      "unit_id": "ICU-04",
                      "acuteness": 3
                    }
                  ],
                  "staff": 2,
                  "future_blocks": [
                    {
                      "start": "01-01-2027T06:00",
                      "end": "01-01-2027T14:00",
                      "staff": [
                        "STAFF-0020",
                        "STAFF-0027"
                      ]
                    },
                    {
                      "start": "01-01-2027T14:00",
                      "end": "01-01-2027T22:00",
                      "staff": [
                        "STAFF-0027"
                      ]
                    },
                    {
                      "…": "4 more"
                    }
                  ],
                  "previous_blocks": 0,
                  "problems": [],
                  "warnings": [
                    "No rostered block in the 8 h before the start; continuity turned off for this run"
                  ]
                },
                "payload": {
                  "data": {
                    "staff": {
                      "STAFF-0027": {
                        "competency": 7,
                        "min assignment": 1,
                        "max assignment": 3
                      },
                      "STAFF-0020": {
                        "competency": 9,
                        "min assignment": 1,
                        "max assignment": 3
                      }
                    },
                    "patient": {
                      "ICU-01": {
                        "acuteness": 7
                      },
                      "ICU-02": {
                        "acuteness": 4
                      },
                      "ICU-03": {
                        "acuteness": 7
                      },
                      "ICU-04": {
                        "acuteness": 3
                      }
                    },
                    "staff_availability": {
                      "ICU-0007": {
                        "01-01-2027": {
                          "E": [
                            "STAFF-0020",
                            "STAFF-0027"
                          ],
                          "L": [
                            "STAFF-0027"
                          ],
                          "N": [
                            "STAFF-0020"
                          ]
                        },
                        "02-01-2027": {
                          "E": [
                            "STAFF-0020",
                            "STAFF-0027"
                          ],
                          "L": [
                            "STAFF-0027"
                          ],
                          "N": [
                            "STAFF-0020"
                          ]
                        }
                      }
                    },
                    "shift_timing": {
                      "D": [
                        [
                          "08:00",
                          "16:00"
                        ]
                      ],
                      "E": [
                        [
                          "06:00",
                          "14:00"
                        ]
                      ],
                      "L": [
                        [
                          "14:00",
                          "22:00"
                        ]
                      ],
                      "N": [
                        [
                          "22:00",
                          "06:00"
                        ]
                      ]
                    },
                    "previous": {},
                    "allocated": {}
                  },
                  "config": {
                    "assignment": {
                      "enabled": true,
                      "weight": 0
                    },
                    "predefine": {
                      "enabled": true,
                      "weight": 5
                    },
                    "continuity": {
                      "enabled": false,
                      "weight": 3
                    },
                    "staff_acute_load": {
                      "enabled": true,
                      "weight": 1
                    },
                    "staff_max_assignment_load": {
                      "enabled": true,
                      "weight": 1,
                      "hard": false
                    },
                    "staff_min_assignment_load": {
                      "enabled": true,
                      "weight": 1,
                      "hard": false
                    },
                    "skill_shortage": {
                      "enabled": true,
                      "weight": 10
                    },
                    "skill_surplus": {
                      "enabled": true,
                      "weight": 1
                    }
                  },
                  "start_date": "01-01-2027",
                  "time": "06:00"
                }
              },
              {
                "group": "department:2|ward:none",
                "name": "Critical Care / no ward",
                "ready": true,
                "summary": "…",
                "payload": "…"
              }
            ],
            "skipped": [],
            "unmatched_bed_pools": [
              {
                "pool_id": "OR-VENT-0013",
                "reason": "department \"Perioperative Services\" is not in the Department catalog and it has no ward"
              }
            ]
          } } } },
        ...errorResponses,
      },
    },
  },
  '/api/allocation': {
    post: {
      tags: ['Bed Allocation'],
      summary: 'Allocate beds to on-duty staff, group by group',
      description: 'Sends each ready group to the solver one at a time, saves the answer under the group (later runs send it as `previous` / `allocated`) and returns it per block and per staff member. Groups with problems are in `skipped`, solver errors in `failed`; the others still run. 409 when no group could be allocated.',
      requestBody,
      responses: {
        201: { description: 'At least one group allocated', content: { 'application/json': { example: {
            "success": true,
            "data": {
              "start": "01-01-2027T06:00",
              "results": [
                {
                  "run_id": "94aacb90-53fd-4032-b483-0ec0477a5a7d",
                  "status": "OPTIMAL",
                  "group": {
                    "key": "department:2|ward:none",
                    "name": "Critical Care / no ward",
                    "department_id": 2,
                    "department": "Critical Care",
                    "ward_id": null,
                    "ward": null
                  },
                  "blocks": [
                    {
                      "start": "2027-01-01T06:00",
                      "end": "2027-01-01T14:00",
                      "beds": {
                        "TSTB-01": "STAFF-0004",
                        "TSTB-02": "STAFF-0005"
                      }
                    },
                    {
                      "start": "2027-01-01T14:00",
                      "end": "2027-01-01T22:00",
                      "beds": {
                        "TSTB-01": "STAFF-0005",
                        "TSTB-02": "STAFF-0005"
                      }
                    }
                  ],
                  "by_staff": {
                    "STAFF-0004": [
                      {
                        "start": "01-01-2027T06:00",
                        "end": "01-01-2027T14:00",
                        "beds": [
                          "TSTB-01"
                        ]
                      }
                    ],
                    "STAFF-0005": [
                      {
                        "start": "01-01-2027T06:00",
                        "end": "01-01-2027T14:00",
                        "beds": [
                          "TSTB-02"
                        ]
                      }
                    ]
                  },
                  "warnings": [
                    "No rostered block in the 8 h before the start; continuity turned off for this run"
                  ]
                },
                {
                  "run_id": "68440409-8a35-447c-a790-1bf311e02129",
                  "status": "OPTIMAL",
                  "group": {
                    "key": "department:2|ward:10",
                    "name": "Critical Care / ICU Ward A",
                    "department_id": 2,
                    "department": "Critical Care",
                    "ward_id": 10,
                    "ward": "ICU Ward A"
                  },
                  "blocks": [
                    {
                      "start": "2027-01-01T06:00",
                      "end": "2027-01-01T14:00",
                      "beds": {
                        "ICU-01": "STAFF-0027",
                        "ICU-02": "STAFF-0027",
                        "ICU-03": "STAFF-0020",
                        "ICU-04": "STAFF-0027"
                      }
                    },
                    {
                      "start": "2027-01-01T14:00",
                      "end": "2027-01-01T22:00",
                      "beds": {
                        "ICU-01": "STAFF-0027",
                        "ICU-02": "STAFF-0027",
                        "ICU-03": "STAFF-0027",
                        "ICU-04": "STAFF-0027"
                      }
                    }
                  ],
                  "by_staff": {
                    "STAFF-0027": [
                      {
                        "start": "01-01-2027T06:00",
                        "end": "01-01-2027T14:00",
                        "beds": [
                          "ICU-01",
                          "ICU-02",
                          "ICU-04"
                        ]
                      }
                    ],
                    "STAFF-0020": [
                      {
                        "start": "01-01-2027T06:00",
                        "end": "01-01-2027T14:00",
                        "beds": [
                          "ICU-03"
                        ]
                      }
                    ]
                  },
                  "warnings": [
                    "No rostered block in the 8 h before the start; continuity turned off for this run"
                  ]
                }
              ],
              "skipped": [],
              "failed": [],
              "unmatched_bed_pools": [
                {
                  "pool_id": "OR-VENT-0013",
                  "reason": "department \"Perioperative Services\" is not in the Department catalog and it has no ward"
                }
              ]
            }
          } } } },
        ...errorResponses,
        503: { description: 'WEBSOCKET_URL_MATCHING not set', content: { 'application/json': { example: { success: false, error: 'Bed allocation is not configured: set WEBSOCKET_URL_MATCHING' } } } },
      },
    },
    get: {
      tags: ['Bed Allocation'],
      summary: 'Saved allocations for a day range',
      parameters: [
        { name: 'group', in: 'query', schema: { type: 'string' }, description: 'Only these groups (comma list of keys from /api/allocation/groups). Default: all.', example: 'department:2|ward:10' },
        { name: 'from', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Day in APP_TIMEZONE; default today.' },
        { name: 'to', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Inclusive; default = from.' },
      ],
      responses: {
        200: { description: 'One row per block and staff member', content: { 'application/json': { example: {
            "success": true,
            "range": {
              "from": "2027-01-01",
              "to": "2027-01-02"
            },
            "data": [
              {
                "run_id": "94aacb90-53fd-4032-b483-0ec0477a5a7d",
                "group": "department:2|ward:none",
                "staff_id": "STAFF-0004",
                "start": "01-01-2027T06:00",
                "end": "01-01-2027T14:00",
                "beds": [
                  "TSTB-01"
                ]
              },
              {
                "run_id": "94aacb90-53fd-4032-b483-0ec0477a5a7d",
                "group": "department:2|ward:none",
                "staff_id": "STAFF-0005",
                "start": "01-01-2027T06:00",
                "end": "01-01-2027T14:00",
                "beds": [
                  "TSTB-02"
                ]
              },
              {
                "run_id": "68440409-8a35-447c-a790-1bf311e02129",
                "group": "department:2|ward:10",
                "staff_id": "STAFF-0020",
                "start": "01-01-2027T06:00",
                "end": "01-01-2027T14:00",
                "beds": [
                  "ICU-03"
                ]
              }
            ]
          } } } },
        400: { description: 'Bad dates', content: { 'application/json': { example: { success: false, error: 'from must be on or before to' } } } },
      },
    },
  },
};
