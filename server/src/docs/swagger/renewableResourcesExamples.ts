// Real request/response pairs captured from the running API (one ICU bed pool walked through its whole life).
// Regenerate them the same way if the response shapes change; don't hand-edit values.
export const resourceExamples = {
  "createReq": {
    "organization_id": 1,
    "pool_name": "ICU Bed Pool",
    "resource_type": "BED",
    "department": "Critical Care",
    "ward_id": 9,
    "location": "Block B, Floor 2",
    "total_capacity": 2,
    "unit_prefix": "ICUA",
    "default_variant": "STANDARD",
    "weekly_template": {
      "monday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "tuesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "wednesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "thursday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "friday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "saturday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "sunday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      }
    },
    "unit_fields": [
      {
        "key": "bed_id",
        "label": "Bed number",
        "type": "string"
      },
      {
        "key": "acuity_score",
        "label": "Acuity score",
        "type": "number",
        "default": 0,
        "description": "Patient acuity, 0 (none) to 5 (critical)"
      },
      {
        "key": "patient_id",
        "label": "Patient ID",
        "type": "string"
      },
      {
        "key": "isolation",
        "label": "Isolation",
        "type": "enum",
        "options": [
          "NONE",
          "CONTACT",
          "DROPLET",
          "AIRBORNE"
        ],
        "default": "NONE"
      },
      {
        "key": "ventilator_capable",
        "label": "Ventilator capable",
        "type": "boolean",
        "default": true
      },
      {
        "key": "admitted_at",
        "label": "Admitted at",
        "type": "datetime"
      }
    ]
  },
  "createRes": {
    "pool_type": "renewable_resource_pool",
    "pool_id": "ICUA-BED-409",
    "pool_name": "ICU Bed Pool",
    "resource_type": "BED",
    "department": "Critical Care",
    "ward_id": 9,
    "ward": "ICU Ward A",
    "location": "Block B, Floor 2",
    "total_capacity": 2,
    "in_use": 0,
    "available": 2,
    "in_maintenance": 0,
    "utilization_rate": 0,
    "status": "OPERATIONAL",
    "resources": [
      "ICUA-01",
      "ICUA-02"
    ],
    "weekly_template": {
      "friday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "monday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "sunday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "tuesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "saturday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "thursday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "wednesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      }
    },
    "reservations": [],
    "unit_fields": [
      {
        "key": "bed_id",
        "type": "string",
        "label": "Bed number"
      },
      {
        "key": "acuity_score",
        "type": "number",
        "label": "Acuity score",
        "default": 0,
        "description": "Patient acuity, 0 (none) to 5 (critical)"
      },
      {
        "key": "patient_id",
        "type": "string",
        "label": "Patient ID"
      },
      {
        "key": "isolation",
        "type": "enum",
        "label": "Isolation",
        "default": "NONE",
        "options": [
          "NONE",
          "CONTACT",
          "DROPLET",
          "AIRBORNE"
        ]
      },
      {
        "key": "ventilator_capable",
        "type": "boolean",
        "label": "Ventilator capable",
        "default": true
      },
      {
        "key": "admitted_at",
        "type": "datetime",
        "label": "Admitted at"
      }
    ],
    "units_preview": [
      {
        "unit_id": "ICUA-01",
        "status": "AVAILABLE",
        "variant": "STANDARD",
        "attributes": {},
        "fields": {
          "bed_id": null,
          "isolation": "NONE",
          "patient_id": null,
          "admitted_at": null,
          "acuity_score": 0,
          "ventilator_capable": true
        }
      },
      {
        "unit_id": "ICUA-02",
        "status": "AVAILABLE",
        "variant": "STANDARD",
        "attributes": {},
        "fields": {
          "bed_id": null,
          "isolation": "NONE",
          "patient_id": null,
          "admitted_at": null,
          "acuity_score": 0,
          "ventilator_capable": true
        }
      }
    ],
    "metadata": {
      "unit_prefix": "ICUA",
      "default_variant": "STANDARD",
      "default_attributes": {}
    }
  },
  "collision": {
    "error": "A unit_id is already used (unit ids are unique across all pools). Choose a different unit_prefix or unit_id."
  },
  "list": [
    {
      "pool_type": "renewable_resource_pool",
      "pool_id": "ICUA-BED-409",
      "pool_name": "ICU Bed Pool",
      "resource_type": "BED",
      "department": "Critical Care",
      "ward_id": 9,
      "ward": "ICU Ward A",
      "location": "Block C, Floor 1",
      "total_capacity": 3,
      "unit_count": 3,
      "resources": [
        "ICUA-02",
        "ICUA-03",
        "ICUA-01"
      ],
      "in_use": 0,
      "available": 2,
      "in_maintenance": 1,
      "utilization_rate": 0,
      "status": "OPERATIONAL",
      "weekly_template": {
        "friday": {
          "hours": [
            [
              "00:00",
              "23:59"
            ]
          ]
        },
        "monday": {
          "hours": [
            [
              "00:00",
              "23:59"
            ]
          ]
        },
        "sunday": {
          "hours": [
            [
              "00:00",
              "23:59"
            ]
          ]
        },
        "tuesday": {
          "hours": [
            [
              "00:00",
              "23:59"
            ]
          ]
        },
        "saturday": {
          "hours": [
            [
              "00:00",
              "23:59"
            ]
          ]
        },
        "thursday": {
          "hours": [
            [
              "00:00",
              "23:59"
            ]
          ]
        },
        "wednesday": {
          "hours": [
            [
              "00:00",
              "23:59"
            ]
          ]
        }
      },
      "unit_fields": [
        {
          "key": "bed_id",
          "type": "string",
          "label": "Bed number"
        },
        {
          "key": "acuity_score",
          "type": "number",
          "label": "Acuity score",
          "default": 0
        },
        {
          "key": "patient_id",
          "type": "string",
          "label": "Patient ID"
        },
        {
          "key": "isolation",
          "type": "enum",
          "label": "Isolation",
          "default": "NONE",
          "options": [
            "NONE",
            "CONTACT",
            "DROPLET",
            "AIRBORNE"
          ]
        },
        {
          "key": "ventilator_capable",
          "type": "boolean",
          "label": "Ventilator capable",
          "default": true
        },
        {
          "key": "admitted_at",
          "type": "datetime",
          "label": "Admitted at"
        },
        {
          "key": "last_cleaned_on",
          "type": "date",
          "label": "Last cleaned"
        }
      ],
      "reservations": [],
      "metadata": {
        "unit_prefix": "ICUA",
        "changeReason": "Surge over",
        "lastModifiedBy": "system",
        "default_variant": "STANDARD",
        "default_attributes": {}
      }
    }
  ],
  "get": {
    "pool_type": "renewable_resource_pool",
    "pool_id": "ICUA-BED-409",
    "pool_name": "ICU Bed Pool",
    "resource_type": "BED",
    "department": "Critical Care",
    "ward_id": 9,
    "ward": "ICU Ward A",
    "location": "Block C, Floor 1",
    "total_capacity": 3,
    "unit_count": 3,
    "in_use": 0,
    "available": 2,
    "in_maintenance": 1,
    "utilization_rate": 0,
    "status": "OPERATIONAL",
    "resources": [
      "ICUA-02",
      "ICUA-03",
      "ICUA-01"
    ],
    "weekly_template": {
      "friday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "monday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "sunday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "tuesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "saturday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "thursday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "wednesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      }
    },
    "unit_fields": [
      {
        "key": "bed_id",
        "type": "string",
        "label": "Bed number"
      },
      {
        "key": "acuity_score",
        "type": "number",
        "label": "Acuity score",
        "default": 0
      },
      {
        "key": "patient_id",
        "type": "string",
        "label": "Patient ID"
      },
      {
        "key": "isolation",
        "type": "enum",
        "label": "Isolation",
        "default": "NONE",
        "options": [
          "NONE",
          "CONTACT",
          "DROPLET",
          "AIRBORNE"
        ]
      },
      {
        "key": "ventilator_capable",
        "type": "boolean",
        "label": "Ventilator capable",
        "default": true
      },
      {
        "key": "admitted_at",
        "type": "datetime",
        "label": "Admitted at"
      },
      {
        "key": "last_cleaned_on",
        "type": "date",
        "label": "Last cleaned"
      }
    ],
    "reservations": [],
    "health": {
      "maintenance_status": "ATTENTION",
      "avg_turnover_minutes": 14.2,
      "projected_load_24h": 0.92,
      "queue_length": 1
    },
    "units": [
      {
        "unit_id": "ICUA-02",
        "status": "MAINTENANCE",
        "current_status": "MAINTENANCE",
        "status_till": "2027-01-06T12:30:00.000Z",
        "variant": "STANDARD",
        "attributes": {},
        "fields": {
          "bed_id": "B-02",
          "isolation": "NONE",
          "patient_id": null,
          "admitted_at": null,
          "acuity_score": 0,
          "last_cleaned_on": null,
          "ventilator_capable": true
        },
        "block_bookings": [
          {
            "day": "sunday",
            "end": "08:00",
            "type": "weekly",
            "start": "06:00",
            "reason": "Weekly deep clean"
          }
        ],
        "assigned_to": null,
        "assigned_at": null,
        "estimated_release": null,
        "last_released_at": null
      },
      {
        "unit_id": "ICUA-03",
        "status": "AVAILABLE",
        "current_status": "AVAILABLE",
        "status_till": null,
        "variant": "BARIATRIC",
        "attributes": {},
        "fields": {
          "bed_id": "B-03",
          "isolation": "NONE",
          "patient_id": null,
          "admitted_at": null,
          "acuity_score": 0,
          "last_cleaned_on": null,
          "ventilator_capable": false
        },
        "block_bookings": [],
        "assigned_to": null,
        "assigned_at": null,
        "estimated_release": null,
        "last_released_at": null
      },
      {
        "unit_id": "ICUA-01",
        "status": "AVAILABLE",
        "current_status": "AVAILABLE",
        "status_till": null,
        "variant": "STANDARD",
        "attributes": {},
        "fields": {
          "bed_id": "B-01",
          "isolation": "NONE",
          "patient_id": null,
          "admitted_at": null,
          "acuity_score": 2.5,
          "last_cleaned_on": null,
          "ventilator_capable": true
        },
        "block_bookings": [],
        "assigned_to": null,
        "assigned_at": null,
        "estimated_release": null,
        "last_released_at": null
      }
    ],
    "metadata": {
      "unit_prefix": "ICUA",
      "changeReason": "Surge over",
      "lastModifiedBy": "system",
      "default_variant": "STANDARD",
      "default_attributes": {}
    }
  },
  "admitReq": {
    "status": "IN_USE",
    "fields": {
      "patient_id": "PAT-2027-0042",
      "acuity_score": 3.5,
      "isolation": "CONTACT",
      "admitted_at": "2027-01-05T08:30"
    },
    "reason": "Admitted from ER"
  },
  "admitRes": {
    "unit_id": "ICUA-01",
    "status": "IN_USE",
    "current_status": "IN_USE",
    "status_till": null,
    "variant": "STANDARD",
    "attributes": {},
    "fields": {
      "bed_id": "B-01",
      "isolation": "CONTACT",
      "patient_id": "PAT-2027-0042",
      "admitted_at": "2027-01-05T08:30",
      "acuity_score": 3.5,
      "ventilator_capable": true
    },
    "block_bookings": [],
    "assigned_to": null,
    "assigned_at": null,
    "estimated_release": null,
    "last_released_at": null,
    "pool_id": "ICUA-BED-409",
    "reason": "Admitted from ER",
    "metadata": {
      "updatedAt": "2026-12-30T04:31:46.083Z",
      "lastModifiedBy": "system"
    }
  },
  "maintReq": {
    "status": "MAINTENANCE",
    "status_till": "2027-01-06T18:00",
    "block_bookings": [
      {
        "type": "weekly",
        "day": "sunday",
        "start": "06:00",
        "end": "08:00",
        "reason": "Weekly deep clean"
      }
    ],
    "reason": "Mattress replacement"
  },
  "maintRes": {
    "unit_id": "ICUA-02",
    "status": "MAINTENANCE",
    "current_status": "MAINTENANCE",
    "status_till": "2027-01-06T12:30:00.000Z",
    "variant": "STANDARD",
    "attributes": {},
    "fields": {
      "bed_id": "B-02",
      "isolation": "NONE",
      "patient_id": null,
      "admitted_at": null,
      "acuity_score": 0,
      "ventilator_capable": true
    },
    "block_bookings": [
      {
        "day": "sunday",
        "end": "08:00",
        "type": "weekly",
        "start": "06:00",
        "reason": "Weekly deep clean"
      }
    ],
    "assigned_to": null,
    "assigned_at": null,
    "estimated_release": null,
    "last_released_at": null,
    "pool_id": "ICUA-BED-409",
    "reason": "Mattress replacement",
    "metadata": {
      "updatedAt": "2026-12-30T04:31:46.104Z",
      "lastModifiedBy": "system"
    }
  },
  "dischargeReq": {
    "status": "AVAILABLE",
    "fields": {
      "patient_id": null,
      "acuity_score": 0,
      "isolation": "NONE",
      "admitted_at": null
    },
    "reason": "Discharged"
  },
  "dischargeRes": {
    "unit_id": "ICUA-01",
    "status": "AVAILABLE",
    "current_status": "AVAILABLE",
    "status_till": null,
    "variant": "STANDARD",
    "attributes": {},
    "fields": {
      "bed_id": "B-01",
      "isolation": "NONE",
      "patient_id": null,
      "admitted_at": null,
      "acuity_score": 0,
      "ventilator_capable": true
    },
    "block_bookings": [],
    "assigned_to": null,
    "assigned_at": null,
    "estimated_release": null,
    "last_released_at": null,
    "pool_id": "ICUA-BED-409",
    "reason": "Discharged",
    "metadata": {
      "updatedAt": "2026-12-30T04:31:46.115Z",
      "lastModifiedBy": "system"
    }
  },
  "badFieldsReq": {
    "fields": {
      "acuity_score": "high",
      "ward": "ICU",
      "isolation": "MASK"
    }
  },
  "badFields": {
    "error": "fields.acuity_score must be a number; fields.ward is not defined for this pool (defined: bed_id, acuity_score, patient_id, isolation, ventilator_capable, admitted_at); fields.isolation must be one of: NONE, CONTACT, DROPLET, AIRBORNE"
  },
  "addUnitsReq": {
    "units": [
      {
        "unit_id": "ICUA-03",
        "variant": "BARIATRIC",
        "fields": {
          "bed_id": "B-03",
          "ventilator_capable": false
        }
      }
    ]
  },
  "addUnitsRes": {
    "pool_type": "renewable_resource_pool",
    "pool_id": "ICUA-BED-409",
    "pool_name": "ICU Bed Pool",
    "total_capacity": 3,
    "previous_capacity": 2,
    "in_use": 0,
    "available": 2,
    "utilization_rate": 0,
    "units_added": [
      {
        "pool_id": 8,
        "unit_id": "ICUA-03",
        "status": "AVAILABLE",
        "variant": "BARIATRIC",
        "attributes": {},
        "fields": {
          "bed_id": "B-03",
          "acuity_score": 0,
          "patient_id": null,
          "isolation": "NONE",
          "ventilator_capable": false,
          "admitted_at": null
        }
      }
    ],
    "sync_triggered": true,
    "metadata": {
      "unit_prefix": "ICUA",
      "default_variant": "STANDARD",
      "default_attributes": {}
    }
  },
  "reservationReq": {
    "from_datetime": "2027-01-07T07:00",
    "to_datetime": "2027-01-07T13:00",
    "reason": "Post-op recovery",
    "reference_id": "SURG-JOH-0007"
  },
  "reservationRes": {
    "success": true,
    "data": {
      "id": 3,
      "reservation_id": "e6a1f7f9-0078-4ed2-8357-4ff3bb23cb87",
      "unit_id": 21,
      "from_datetime": "2027-01-07T07:00",
      "to_datetime": "2027-01-07T13:00",
      "reason": "Post-op recovery",
      "reference_id": "SURG-JOH-0007",
      "status": "ACTIVE",
      "created_at": "2026-12-30T04:31:46.140Z",
      "updated_at": "2026-12-30T04:31:46.140Z"
    }
  },
  "capUpReq": {
    "total_capacity": 4,
    "reason": "Winter surge"
  },
  "capUpRes": {
    "pool_type": "renewable_resource_pool",
    "pool_id": "ICUA-BED-409",
    "pool_name": "ICU Bed Pool",
    "resource_type": "BED",
    "total_capacity": 4,
    "previous_capacity": 3,
    "in_use": 0,
    "available": 3,
    "in_maintenance": 1,
    "utilization_rate": 0,
    "sync_triggered": true,
    "affected_workflows": [
      "STAFF-ROSTER-ICU-2026W22",
      "STAFF-ROSTER-ICU-2026W23"
    ],
    "units_added": [
      "ICUA-04"
    ],
    "units_removed": [],
    "metadata": {
      "unit_prefix": "ICUA",
      "changeReason": "Winter surge",
      "lastModifiedBy": "system",
      "default_variant": "STANDARD",
      "default_attributes": {}
    }
  },
  "capDownReq": {
    "total_capacity": 3,
    "reason": "Surge over"
  },
  "capDownRes": {
    "pool_type": "renewable_resource_pool",
    "pool_id": "ICUA-BED-409",
    "pool_name": "ICU Bed Pool",
    "resource_type": "BED",
    "total_capacity": 3,
    "previous_capacity": 4,
    "in_use": 0,
    "available": 2,
    "in_maintenance": 1,
    "utilization_rate": 0,
    "sync_triggered": true,
    "affected_workflows": [
      "STAFF-ROSTER-ICU-2026W22",
      "STAFF-ROSTER-ICU-2026W23"
    ],
    "units_added": [],
    "units_removed": [
      "ICUA-04"
    ],
    "metadata": {
      "unit_prefix": "ICUA",
      "changeReason": "Surge over",
      "lastModifiedBy": "system",
      "default_variant": "STANDARD",
      "default_attributes": {}
    }
  },
  "fieldsUpdateReq": {
    "unit_fields": [
      {
        "key": "bed_id",
        "label": "Bed number",
        "type": "string"
      },
      {
        "key": "acuity_score",
        "label": "Acuity score",
        "type": "number",
        "default": 0
      },
      {
        "key": "patient_id",
        "label": "Patient ID",
        "type": "string"
      },
      {
        "key": "isolation",
        "label": "Isolation",
        "type": "enum",
        "options": [
          "NONE",
          "CONTACT",
          "DROPLET",
          "AIRBORNE"
        ],
        "default": "NONE"
      },
      {
        "key": "ventilator_capable",
        "label": "Ventilator capable",
        "type": "boolean",
        "default": true
      },
      {
        "key": "admitted_at",
        "label": "Admitted at",
        "type": "datetime"
      },
      {
        "key": "last_cleaned_on",
        "label": "Last cleaned",
        "type": "date"
      }
    ]
  },
  "fieldsUpdateRes": {
    "pool_type": "renewable_resource_pool",
    "pool_id": "ICUA-BED-409",
    "pool_name": "ICU Bed Pool",
    "resource_type": "BED",
    "department": "Critical Care",
    "ward_id": 9,
    "ward": "ICU Ward A",
    "location": "Block B, Floor 2",
    "total_capacity": 3,
    "status": "OPERATIONAL",
    "weekly_template": {
      "friday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "monday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "sunday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "tuesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "saturday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "thursday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "wednesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      }
    },
    "unit_fields": [
      {
        "key": "bed_id",
        "type": "string",
        "label": "Bed number"
      },
      {
        "key": "acuity_score",
        "type": "number",
        "label": "Acuity score",
        "default": 0
      },
      {
        "key": "patient_id",
        "type": "string",
        "label": "Patient ID"
      },
      {
        "key": "isolation",
        "type": "enum",
        "label": "Isolation",
        "default": "NONE",
        "options": [
          "NONE",
          "CONTACT",
          "DROPLET",
          "AIRBORNE"
        ]
      },
      {
        "key": "ventilator_capable",
        "type": "boolean",
        "label": "Ventilator capable",
        "default": true
      },
      {
        "key": "admitted_at",
        "type": "datetime",
        "label": "Admitted at"
      },
      {
        "key": "last_cleaned_on",
        "type": "date",
        "label": "Last cleaned"
      }
    ],
    "metadata": {
      "unit_prefix": "ICUA",
      "changeReason": "Surge over",
      "lastModifiedBy": "system",
      "default_variant": "STANDARD",
      "default_attributes": {}
    }
  },
  "fieldsConflictReq": {
    "unit_fields": [
      {
        "key": "bed_id",
        "type": "string"
      },
      {
        "key": "acuity_score",
        "type": "integer"
      }
    ]
  },
  "fieldsConflict": {
    "error": "Existing unit values don't fit the new unit_fields: ICUA-01.acuity_score = 2.5. Clear or change them first (PATCH /api/resources/units/{unit_id})."
  },
  "poolUpdateReq": {
    "location": "Block C, Floor 1",
    "status": "OPERATIONAL"
  },
  "poolUpdateRes": {
    "pool_type": "renewable_resource_pool",
    "pool_id": "ICUA-BED-409",
    "pool_name": "ICU Bed Pool",
    "resource_type": "BED",
    "department": "Critical Care",
    "ward_id": 9,
    "ward": "ICU Ward A",
    "location": "Block C, Floor 1",
    "total_capacity": 3,
    "status": "OPERATIONAL",
    "weekly_template": {
      "friday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "monday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "sunday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "tuesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "saturday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "thursday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      },
      "wednesday": {
        "hours": [
          [
            "00:00",
            "23:59"
          ]
        ]
      }
    },
    "unit_fields": [
      {
        "key": "bed_id",
        "type": "string",
        "label": "Bed number"
      },
      {
        "key": "acuity_score",
        "type": "number",
        "label": "Acuity score",
        "default": 0
      },
      {
        "key": "patient_id",
        "type": "string",
        "label": "Patient ID"
      },
      {
        "key": "isolation",
        "type": "enum",
        "label": "Isolation",
        "default": "NONE",
        "options": [
          "NONE",
          "CONTACT",
          "DROPLET",
          "AIRBORNE"
        ]
      },
      {
        "key": "ventilator_capable",
        "type": "boolean",
        "label": "Ventilator capable",
        "default": true
      },
      {
        "key": "admitted_at",
        "type": "datetime",
        "label": "Admitted at"
      },
      {
        "key": "last_cleaned_on",
        "type": "date",
        "label": "Last cleaned"
      }
    ],
    "metadata": {
      "unit_prefix": "ICUA",
      "changeReason": "Surge over",
      "lastModifiedBy": "system",
      "default_variant": "STANDARD",
      "default_attributes": {}
    }
  },
  "unitEvents": {
    "success": true,
    "data": [
      {
        "id": "0510e8da-d246-4b45-8c3c-220a0f7dddf5",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-01",
        "event_type": "UNIT_UPDATED",
        "changes": {
          "fields.acuity_score": {
            "to": 2.5,
            "from": 0
          }
        },
        "details": {},
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.188Z"
      },
      {
        "id": "3c68ccd8-e852-4f57-b1f0-c4921deb66be",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-01",
        "event_type": "UNIT_UPDATED",
        "changes": {
          "status": {
            "to": "AVAILABLE",
            "from": "IN_USE"
          },
          "fields.isolation": {
            "to": "NONE",
            "from": "CONTACT"
          },
          "fields.patient_id": {
            "to": null,
            "from": "PAT-2027-0042"
          },
          "fields.admitted_at": {
            "to": null,
            "from": "2027-01-05T08:30"
          },
          "fields.acuity_score": {
            "to": 0,
            "from": 3.5
          }
        },
        "details": {},
        "reason": "Discharged",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.115Z"
      },
      {
        "id": "d0abd079-514c-4728-a800-fb0a495069f8",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-01",
        "event_type": "UNIT_UPDATED",
        "changes": {
          "status": {
            "to": "IN_USE",
            "from": "AVAILABLE"
          },
          "fields.isolation": {
            "to": "CONTACT",
            "from": "NONE"
          },
          "fields.patient_id": {
            "to": "PAT-2027-0042",
            "from": null
          },
          "fields.admitted_at": {
            "to": "2027-01-05T08:30",
            "from": null
          },
          "fields.acuity_score": {
            "to": 3.5,
            "from": 0
          }
        },
        "details": {},
        "reason": "Admitted from ER",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.084Z"
      },
      {
        "id": "d99c4fd4-11f1-470d-8cee-daab2c7f1149",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-01",
        "event_type": "UNIT_UPDATED",
        "changes": {
          "fields.bed_id": {
            "to": "B-01",
            "from": null
          }
        },
        "details": {},
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.059Z"
      },
      {
        "id": "5d638b5b-3a88-46c2-87c2-f5412c21da9f",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-01",
        "event_type": "UNIT_CREATED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": null,
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": true
          },
          "source": "pool_created",
          "status": "AVAILABLE",
          "variant": "STANDARD",
          "attributes": {}
        },
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.024Z"
      }
    ],
    "pagination": {
      "total": 5,
      "page": 1,
      "limit": 50,
      "totalPages": 1
    },
    "range": {
      "from": null,
      "to": null,
      "to_exclusive": false
    }
  },
  "poolEventsRange": {
    "success": true,
    "data": [
      {
        "id": "f0d873b3-5394-4d2d-87f5-34c0dad4729b",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": null,
        "event_type": "POOL_CAPACITY_CHANGED",
        "changes": {
          "total_capacity": {
            "to": 3,
            "from": 4
          }
        },
        "details": {
          "units_added": [],
          "units_removed": [
            "ICUA-04"
          ],
          "effective_from": null
        },
        "reason": "Surge over",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.166Z"
      },
      {
        "id": "2af0f0be-1dd0-4583-8af0-c31f369ed98d",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-04",
        "event_type": "UNIT_REMOVED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": null,
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": true
          },
          "source": "capacity_decrease",
          "status": "AVAILABLE",
          "variant": "STANDARD",
          "attributes": {}
        },
        "reason": "Surge over",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.164Z"
      },
      {
        "id": "9d70010a-c316-4a52-9784-bf1d4654ee75",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": null,
        "event_type": "POOL_CAPACITY_CHANGED",
        "changes": {
          "total_capacity": {
            "to": 4,
            "from": 3
          }
        },
        "details": {
          "units_added": [
            "ICUA-04"
          ],
          "units_removed": [],
          "effective_from": null
        },
        "reason": "Winter surge",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.153Z"
      },
      {
        "id": "cf007b95-56e1-462b-b064-4b89f05ebdb3",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-04",
        "event_type": "UNIT_CREATED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": null,
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": true
          },
          "source": "capacity_increase",
          "status": "AVAILABLE",
          "variant": "STANDARD",
          "attributes": {}
        },
        "reason": "Winter surge",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.151Z"
      },
      {
        "id": "ab46f7e1-a5ea-46be-b031-0df98da6b1e7",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": null,
        "event_type": "POOL_CAPACITY_CHANGED",
        "changes": {
          "total_capacity": {
            "to": 3,
            "from": 2
          }
        },
        "details": {
          "units_added": [
            "ICUA-03"
          ]
        },
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.128Z"
      },
      {
        "id": "b0383b43-f07c-466f-826e-3dab868fcbe1",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-03",
        "event_type": "UNIT_CREATED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": "B-03",
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": false
          },
          "source": "units_added",
          "status": "AVAILABLE",
          "variant": "BARIATRIC",
          "attributes": {}
        },
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.128Z"
      },
      {
        "id": "5d638b5b-3a88-46c2-87c2-f5412c21da9f",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-01",
        "event_type": "UNIT_CREATED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": null,
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": true
          },
          "source": "pool_created",
          "status": "AVAILABLE",
          "variant": "STANDARD",
          "attributes": {}
        },
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.024Z"
      },
      {
        "id": "ddf1c134-6a0a-4373-b805-92a8b895f43e",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-02",
        "event_type": "UNIT_CREATED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": null,
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": true
          },
          "source": "pool_created",
          "status": "AVAILABLE",
          "variant": "STANDARD",
          "attributes": {}
        },
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.024Z"
      }
    ],
    "pagination": {
      "total": 8,
      "page": 1,
      "limit": 50,
      "totalPages": 1
    },
    "range": {
      "from": "2026-12-29T18:30:00.000Z",
      "to": "2026-12-30T18:30:00.000Z",
      "to_exclusive": true
    }
  },
  "removedUnitEvents": {
    "success": true,
    "data": [
      {
        "id": "2af0f0be-1dd0-4583-8af0-c31f369ed98d",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-04",
        "event_type": "UNIT_REMOVED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": null,
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": true
          },
          "source": "capacity_decrease",
          "status": "AVAILABLE",
          "variant": "STANDARD",
          "attributes": {}
        },
        "reason": "Surge over",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.164Z"
      },
      {
        "id": "cf007b95-56e1-462b-b064-4b89f05ebdb3",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-04",
        "event_type": "UNIT_CREATED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": null,
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": true
          },
          "source": "capacity_increase",
          "status": "AVAILABLE",
          "variant": "STANDARD",
          "attributes": {}
        },
        "reason": "Winter surge",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.151Z"
      }
    ],
    "pagination": {
      "total": 2,
      "page": 1,
      "limit": 50,
      "totalPages": 1
    },
    "range": {
      "from": null,
      "to": null,
      "to_exclusive": false
    }
  },
  "poolEventsLatest": {
    "success": true,
    "data": [
      {
        "id": "2e171eaf-7ecf-49b2-8bd9-64e2cc6ddd13",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": null,
        "event_type": "POOL_UPDATED",
        "changes": {
          "location": {
            "to": "Block C, Floor 1",
            "from": "Block B, Floor 2"
          }
        },
        "details": {},
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.207Z"
      },
      {
        "id": "0510e8da-d246-4b45-8c3c-220a0f7dddf5",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-01",
        "event_type": "UNIT_UPDATED",
        "changes": {
          "fields.acuity_score": {
            "to": 2.5,
            "from": 0
          }
        },
        "details": {},
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.188Z"
      },
      {
        "id": "3c729929-3649-47e2-a272-78b4e238a2e3",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": null,
        "event_type": "POOL_UPDATED",
        "changes": {
          "unit_fields": {
            "to": [
              {
                "key": "bed_id",
                "type": "string",
                "label": "Bed number"
              },
              {
                "key": "acuity_score",
                "type": "number",
                "label": "Acuity score",
                "default": 0
              },
              {
                "key": "patient_id",
                "type": "string",
                "label": "Patient ID"
              },
              {
                "key": "isolation",
                "type": "enum",
                "label": "Isolation",
                "default": "NONE",
                "options": [
                  "NONE",
                  "CONTACT",
                  "DROPLET",
                  "AIRBORNE"
                ]
              },
              {
                "key": "ventilator_capable",
                "type": "boolean",
                "label": "Ventilator capable",
                "default": true
              },
              {
                "key": "admitted_at",
                "type": "datetime",
                "label": "Admitted at"
              },
              {
                "key": "last_cleaned_on",
                "type": "date",
                "label": "Last cleaned"
              }
            ],
            "from": [
              {
                "key": "bed_id",
                "type": "string",
                "label": "Bed number"
              },
              {
                "key": "acuity_score",
                "type": "number",
                "label": "Acuity score",
                "default": 0,
                "description": "Patient acuity, 0 (none) to 5 (critical)"
              },
              {
                "key": "patient_id",
                "type": "string",
                "label": "Patient ID"
              },
              {
                "key": "isolation",
                "type": "enum",
                "label": "Isolation",
                "default": "NONE",
                "options": [
                  "NONE",
                  "CONTACT",
                  "DROPLET",
                  "AIRBORNE"
                ]
              },
              {
                "key": "ventilator_capable",
                "type": "boolean",
                "label": "Ventilator capable",
                "default": true
              },
              {
                "key": "admitted_at",
                "type": "datetime",
                "label": "Admitted at"
              }
            ]
          }
        },
        "details": {},
        "reason": null,
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.178Z"
      },
      {
        "id": "f0d873b3-5394-4d2d-87f5-34c0dad4729b",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": null,
        "event_type": "POOL_CAPACITY_CHANGED",
        "changes": {
          "total_capacity": {
            "to": 3,
            "from": 4
          }
        },
        "details": {
          "units_added": [],
          "units_removed": [
            "ICUA-04"
          ],
          "effective_from": null
        },
        "reason": "Surge over",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.166Z"
      },
      {
        "id": "2af0f0be-1dd0-4583-8af0-c31f369ed98d",
        "organization_id": 1,
        "pool_id": "ICUA-BED-409",
        "unit_id": "ICUA-04",
        "event_type": "UNIT_REMOVED",
        "changes": {},
        "details": {
          "fields": {
            "bed_id": null,
            "isolation": "NONE",
            "patient_id": null,
            "admitted_at": null,
            "acuity_score": 0,
            "ventilator_capable": true
          },
          "source": "capacity_decrease",
          "status": "AVAILABLE",
          "variant": "STANDARD",
          "attributes": {}
        },
        "reason": "Surge over",
        "actor_user_id": 3,
        "occurred_at": "2026-12-30T04:31:46.164Z"
      }
    ],
    "pagination": {
      "total": 18,
      "page": 1,
      "limit": 5,
      "totalPages": 4
    },
    "range": {
      "from": null,
      "to": null,
      "to_exclusive": false
    }
  },
  "today": "2026-12-30"
} as const;
