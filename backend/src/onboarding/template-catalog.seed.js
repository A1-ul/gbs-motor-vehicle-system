'use strict';

const { getPool } = require('../config/database');

/**
 * Official Version 1 Reference Onboarding Templates for all 10 GBS Products.
 * Each template captures genuine institution-specific and product-specific
 * operational fields, conditional rules, and document requirements.
 * ZERO fake institutions, applications, or payments are created here.
 */
const DEFAULT_PRODUCT_TEMPLATES = [
  {
    templateCode: 'TPL_GBS_SCHOOL_V1',
    templateName: 'GBS School Management System — Institutional Onboarding',
    productCode: 'GBS_SCHOOL',
    categoryCode: 'SCHOOL',
    submissionInstructions:
      'Provide accurate school classification, academic structure, student/staff counts, and upload your official school registration certificate.',
    requiredDocuments: [
      { key: 'school_registration_cert', label: 'School Registration Certificate', required: true },
      { key: 'accreditation_doc', label: 'Educational Accreditation Evidence', required: false },
      { key: 'admin_id', label: 'Authorized Administrative Identification', required: true }
    ],
    sections: [
      {
        sectionKey: 'school_profile',
        title: 'School Classification & Academic Structure',
        description: 'Core educational structure and enrollment metrics.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          {
            fieldKey: 'school_category',
            label: 'School Category',
            fieldType: 'dropdown',
            isRequired: true,
            fieldOrder: 1,
            options: ['Nursery & Primary', 'Junior High School', 'Senior High School', 'Combined K-12', 'International School', 'Technical / Vocational']
          },
          {
            fieldKey: 'academic_structure',
            label: 'Academic Calendar Structure',
            fieldType: 'radio',
            isRequired: true,
            fieldOrder: 2,
            options: ['Three Terms per Year', 'Two Semesters per Year', 'Trimester System']
          },
          {
            fieldKey: 'student_population',
            label: 'Total Student Population',
            fieldType: 'number',
            isRequired: true,
            fieldOrder: 3,
            validationRules: { min: 1, max: 100000 }
          },
          {
            fieldKey: 'staff_population',
            label: 'Total Teaching & Non-Teaching Staff',
            fieldType: 'number',
            isRequired: true,
            fieldOrder: 4,
            validationRules: { min: 1, max: 20000 }
          },
          {
            fieldKey: 'is_accredited',
            label: 'Does the school hold formal educational accreditation?',
            fieldType: 'checkbox',
            isRequired: false,
            fieldOrder: 5
          },
          {
            fieldKey: 'accreditation_reference',
            label: 'Accreditation Certificate / MOE Code',
            fieldType: 'text',
            isRequired: false,
            fieldOrder: 6
          },
          {
            fieldKey: 'has_multiple_campuses',
            label: 'Does the school operate multiple campuses?',
            fieldType: 'checkbox',
            isRequired: false,
            fieldOrder: 7
          }
        ]
      },
      {
        sectionKey: 'school_campuses',
        title: 'Additional School Campuses',
        description: 'Register each additional campus operated by the school.',
        stepOrder: 2,
        isRepeatable: true,
        repeatLabel: 'Add Campus',
        fields: [
          {
            fieldKey: 'campus_list',
            label: 'Campus Details',
            fieldType: 'repeatable_group',
            isRequired: false,
            fieldOrder: 1,
            subFields: [
              { key: 'campus_name', label: 'Campus Name', type: 'text', required: true },
              { key: 'campus_location', label: 'Campus Location', type: 'location', required: true },
              { key: 'campus_students', label: 'Student Count', type: 'number', required: true }
            ]
          }
        ]
      }
    ],
    conditionalRules: [
      {
        ruleName: 'Show Campuses Section for Multi-Campus Schools',
        sourceFieldKey: 'has_multiple_campuses',
        operator: 'IS_TRUE',
        expectedValue: true,
        actionType: 'SHOW_SECTION',
        targetKey: 'school_campuses'
      },
      {
        ruleName: 'Require Accreditation Evidence When Accredited',
        sourceFieldKey: 'is_accredited',
        operator: 'IS_TRUE',
        expectedValue: true,
        actionType: 'REQUIRE_DOCUMENT',
        targetKey: 'accreditation_doc'
      },
      {
        ruleName: 'Require Accreditation Code When Accredited',
        sourceFieldKey: 'is_accredited',
        operator: 'IS_TRUE',
        expectedValue: true,
        actionType: 'REQUIRE_FIELD',
        targetKey: 'accreditation_reference'
      }
    ]
  },
  {
    templateCode: 'TPL_GBS_HOSPITAL_V1',
    templateName: 'GBS Hospital Management System — Healthcare Onboarding',
    productCode: 'GBS_HOSPITAL',
    categoryCode: 'HOSPITAL',
    submissionInstructions:
      'Provide healthcare facility classification, clinical departments, bed capacity, and upload your active medical facility license.',
    requiredDocuments: [
      { key: 'facility_license', label: 'Healthcare Facility Registration & License', required: true },
      { key: 'medical_auth', label: 'Health Authority Operating Authorization', required: true },
      { key: 'admin_id', label: 'Authorized Hospital Administrator ID', required: true }
    ],
    sections: [
      {
        sectionKey: 'hospital_operations',
        title: 'Healthcare Facility Profile & Clinical Capacity',
        description: 'Facility licensing, capacity, and clinical units.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          {
            fieldKey: 'facility_type',
            label: 'Healthcare Facility Type',
            fieldType: 'dropdown',
            isRequired: true,
            fieldOrder: 1,
            options: ['Teaching Hospital', 'Regional / General Hospital', 'District Hospital', 'Specialist Hospital', 'Polyclinic / Medical Center', 'Diagnostic & Imaging Center']
          },
          {
            fieldKey: 'facility_license_number',
            label: 'Health Facility Regulatory License Number',
            fieldType: 'text',
            isRequired: true,
            fieldOrder: 2
          },
          {
            fieldKey: 'bed_capacity',
            label: 'Total Inpatient Bed Capacity',
            fieldType: 'number',
            isRequired: true,
            fieldOrder: 3,
            validationRules: { min: 0, max: 20000 }
          },
          {
            fieldKey: 'clinical_departments',
            label: 'Active Clinical Departments',
            fieldType: 'multi_select',
            isRequired: true,
            fieldOrder: 4,
            options: ['Emergency / Trauma', 'Outpatient (OPD)', 'Internal Medicine', 'Surgery', 'Obstetrics & Gynecology', 'Pediatrics', 'Pharmacy', 'Laboratory', 'Radiology', 'ICU / Critical Care']
          },
          {
            fieldKey: 'emergency_24h',
            label: '24/7 Emergency Services Available',
            fieldType: 'checkbox',
            isRequired: false,
            fieldOrder: 5
          },
          {
            fieldKey: 'has_multiple_branches',
            label: 'Does this hospital operate multiple branches or satellite clinics?',
            fieldType: 'checkbox',
            isRequired: false,
            fieldOrder: 6
          }
        ]
      },
      {
        sectionKey: 'hospital_branches',
        title: 'Hospital Branches & Satellite Clinics',
        description: 'Displayed only for multi-branch healthcare organizations.',
        stepOrder: 2,
        isRepeatable: true,
        repeatLabel: 'Add Hospital Branch',
        fields: [
          {
            fieldKey: 'branch_facilities',
            label: 'Registered Branches',
            fieldType: 'repeatable_group',
            isRequired: false,
            fieldOrder: 1,
            subFields: [
              { key: 'branch_name', label: 'Branch / Clinic Name', type: 'text', required: true },
              { key: 'branch_city', label: 'City / Location', type: 'location', required: true },
              { key: 'branch_beds', label: 'Bed Capacity', type: 'number', required: true }
            ]
          }
        ]
      }
    ],
    conditionalRules: [
      {
        ruleName: 'Show Branch Section for Multi-Branch Hospitals',
        sourceFieldKey: 'has_multiple_branches',
        operator: 'IS_TRUE',
        expectedValue: true,
        actionType: 'SHOW_SECTION',
        targetKey: 'hospital_branches'
      }
    ]
  },
  {
    templateCode: 'TPL_GBS_POLICE_V1',
    templateName: 'GBS Police Management System — Law Enforcement Onboarding',
    productCode: 'GBS_POLICE',
    categoryCode: 'POLICE',
    submissionInstructions:
      'Provide authorized organizational and administrative details only. Do NOT upload classified operational records or sensitive case files during onboarding.',
    requiredDocuments: [
      { key: 'institutional_auth', label: 'Official Institutional Authorization Letter', required: true },
      { key: 'delegation_evidence', label: 'Official Appointment / Delegation Evidence', required: true },
      { key: 'contact_verification', label: 'Authorized Institutional Contact Verification', required: true }
    ],
    sections: [
      {
        sectionKey: 'police_command',
        title: 'Law Enforcement Jurisdiction & Organizational Classification',
        description: 'Approved administrative command profile (restricted access tier).',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          {
            fieldKey: 'jurisdiction_level',
            label: 'Jurisdiction Level',
            fieldType: 'dropdown',
            isRequired: true,
            fieldOrder: 1,
            options: ['National Headquarters', 'Regional Command', 'Metropolitan / Municipal Command', 'Divisional Command', 'District Command', 'Specialized Administrative Unit']
          },
          {
            fieldKey: 'command_classification',
            label: 'Organizational Classification',
            fieldType: 'text',
            isRequired: true,
            fieldOrder: 2
          },
          {
            fieldKey: 'authorization_reference',
            label: 'Statutory / Ministry Authorization Reference Number',
            fieldType: 'text',
            isRequired: true,
            fieldOrder: 3
          },
          {
            fieldKey: 'administrative_divisions',
            label: 'Authorized Administrative Units',
            fieldType: 'multi_select',
            isRequired: true,
            fieldOrder: 4,
            options: ['Human Resources & Administration', 'Logistics & Fleet', 'Records & Registry', 'Training & Welfare', 'Finance & Procurement', 'IT & Communications']
          },
          {
            fieldKey: 'authorized_liaison_rank',
            label: 'Authorized Administrative Liaison Rank & Office',
            fieldType: 'text',
            isRequired: true,
            fieldOrder: 5
          }
        ]
      }
    ],
    conditionalRules: []
  },
  {
    templateCode: 'TPL_GBS_PRISON_V1',
    templateName: 'GBS Prison Management System — Correctional Facility Onboarding',
    productCode: 'GBS_PRISON',
    categoryCode: 'PRISON',
    submissionInstructions:
      'Provide authorized correctional facility classification, governance authority, and official delegation evidence. Exclude classified operational records.',
    requiredDocuments: [
      { key: 'correctional_auth', label: 'Correctional Service Institutional Authorization', required: true },
      { key: 'officer_delegation', label: 'Authorized Officer Delegation Evidence', required: true }
    ],
    sections: [
      {
        sectionKey: 'prison_facility',
        title: 'Correctional Facility Classification & Governance',
        description: 'Approved correctional administration details.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          {
            fieldKey: 'facility_classification',
            label: 'Facility Classification',
            fieldType: 'dropdown',
            isRequired: true,
            fieldOrder: 1,
            options: ['Central / Maximum Security Facility', 'Medium Security Facility', 'Minimum / Open Camp Facility', 'Remand & Processing Center', 'Correctional Rehabilitation Center', 'Correctional Headquarters']
          },
          {
            fieldKey: 'supervising_authority',
            label: 'Supervising Statutory Authority / Service',
            fieldType: 'text',
            isRequired: true,
            fieldOrder: 2
          },
          {
            fieldKey: 'custodial_capacity',
            label: 'Authorized Facility Capacity',
            fieldType: 'number',
            isRequired: true,
            fieldOrder: 3,
            validationRules: { min: 1, max: 50000 }
          },
          {
            fieldKey: 'organizational_units',
            label: 'Active Administrative & Welfare Units',
            fieldType: 'multi_select',
            isRequired: true,
            fieldOrder: 4,
            options: ['Facility Administration', 'Medical & Healthcare Unit', 'Rehabilitation & Vocational', 'Staff Roster & HR', 'Logistics & Supplies', 'Compliance & Oversight']
          },
          {
            fieldKey: 'delegation_date',
            label: 'Official Authorization Effective Date',
            fieldType: 'date',
            isRequired: true,
            fieldOrder: 5
          }
        ]
      }
    ],
    conditionalRules: []
  },
  {
    templateCode: 'TPL_GBS_COMPANY_V1',
    templateName: 'GBS Company Management System — Commercial Enterprise Onboarding',
    productCode: 'GBS_COMPANY',
    categoryCode: 'COMPANY',
    submissionInstructions:
      'Provide your business incorporation details, industry sector, workforce structure, and operating authorization documents.',
    requiredDocuments: [
      { key: 'business_registration', label: 'Certificate of Incorporation / Business Registration', required: true },
      { key: 'operating_permit', label: 'Relevant Operating Authorization', required: true },
      { key: 'rep_id', label: 'Authorized Representative Documentation', required: true }
    ],
    sections: [
      {
        sectionKey: 'company_structure',
        title: 'Business Registration & Organizational Structure',
        description: 'Company profile, employee population, and operating branches.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          {
            fieldKey: 'business_type',
            label: 'Registered Business Entity Type',
            fieldType: 'dropdown',
            isRequired: true,
            fieldOrder: 1,
            options: ['Private Limited Company (LLC/Ltd)', 'Public Limited Company (PLC)', 'Partnership', 'Sole Proprietorship', 'Holding / Group Enterprise']
          },
          {
            fieldKey: 'industry_sector',
            label: 'Primary Industry Sector',
            fieldType: 'text',
            isRequired: true,
            fieldOrder: 2
          },
          {
            fieldKey: 'employee_count',
            label: 'Total Employees',
            fieldType: 'number',
            isRequired: true,
            fieldOrder: 3,
            validationRules: { min: 1, max: 500000 }
          },
          {
            fieldKey: 'department_list',
            label: 'Operating Departments',
            fieldType: 'multi_select',
            isRequired: true,
            fieldOrder: 4,
            options: ['Executive & Operations', 'Finance & Accounting', 'Human Resources', 'Sales & Marketing', 'Procurement & Inventory', 'IT & Engineering', 'Customer Support']
          },
          {
            fieldKey: 'company_website',
            label: 'Corporate Website URL',
            fieldType: 'url',
            isRequired: false,
            fieldOrder: 5
          },
          {
            fieldKey: 'has_multiple_branches',
            label: 'Does the company operate multiple branches?',
            fieldType: 'checkbox',
            isRequired: false,
            fieldOrder: 6
          }
        ]
      },
      {
        sectionKey: 'company_branches',
        title: 'Company Branch Locations',
        description: 'List every additional branch office.',
        stepOrder: 2,
        isRepeatable: true,
        repeatLabel: 'Add Branch Office',
        fields: [
          {
            fieldKey: 'branch_offices',
            label: 'Branch Offices',
            fieldType: 'repeatable_group',
            isRequired: false,
            fieldOrder: 1,
            subFields: [
              { key: 'branch_name', label: 'Branch Name', type: 'text', required: true },
              { key: 'branch_location', label: 'Branch Address', type: 'location', required: true },
              { key: 'branch_staff', label: 'Staff Count', type: 'number', required: true }
            ]
          }
        ]
      }
    ],
    conditionalRules: [
      {
        ruleName: 'Show Branch Offices for Multi-Branch Companies',
        sourceFieldKey: 'has_multiple_branches',
        operator: 'IS_TRUE',
        expectedValue: true,
        actionType: 'SHOW_SECTION',
        targetKey: 'company_branches'
      }
    ]
  },
  {
    templateCode: 'TPL_GBS_UIMDES_V1',
    templateName: 'GBS Motor Vehicle & Heavy-Duty Diagnostic System — Onboarding',
    productCode: 'GBS_UIMDES',
    categoryCode: 'AUTOMOTIVE_FLEET',
    submissionInstructions:
      'Provide your diagnostic facility type, service bays, supported vehicle/machinery classes, and business license.',
    requiredDocuments: [
      { key: 'business_license', label: 'Business / Workshop Operating License', required: true },
      { key: 'rep_id', label: 'Authorized Representative Identification', required: true }
    ],
    sections: [
      {
        sectionKey: 'automotive_operations',
        title: 'Diagnostic Center & Heavy-Duty Fleet Profile',
        description: 'Workshop capacity, diagnostic coverage, and equipment scope.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          {
            fieldKey: 'workshop_type',
            label: 'Facility Type',
            fieldType: 'dropdown',
            isRequired: true,
            fieldOrder: 1,
            options: ['Automotive Diagnostic Center', 'Heavy-Duty & Earthmoving Workshop', 'OEM Authorized Service Hub', 'Commercial Fleet Maintenance Depot', 'Multi-Brand Engineering Lab']
          },
          {
            fieldKey: 'diagnostic_bays',
            label: 'Number of Diagnostic / Repair Bays',
            fieldType: 'number',
            isRequired: true,
            fieldOrder: 2,
            validationRules: { min: 1, max: 1000 }
          },
          {
            fieldKey: 'fleet_vehicle_count',
            label: 'Estimated Monthly Vehicles / Machines Serviced',
            fieldType: 'number',
            isRequired: true,
            fieldOrder: 3,
            validationRules: { min: 1, max: 100000 }
          },
          {
            fieldKey: 'supported_vehicle_classes',
            label: 'Supported Vehicle & Machinery Classes',
            fieldType: 'multi_select',
            isRequired: true,
            fieldOrder: 4,
            options: ['Passenger Vehicles', 'Commercial Trucks & Buses', 'Excavators & Bulldozers', 'Mining & Quarry Equipment', 'Generators & Marine Engines', 'EV / Hybrid Powertrains']
          },
          {
            fieldKey: 'has_multiple_branches',
            label: 'Operates multiple workshops or mobile service hubs?',
            fieldType: 'checkbox',
            isRequired: false,
            fieldOrder: 5
          }
        ]
      },
      {
        sectionKey: 'workshop_branches',
        title: 'Additional Workshop Branches',
        description: 'Register satellite workshops or field depots.',
        stepOrder: 2,
        isRepeatable: true,
        repeatLabel: 'Add Workshop Branch',
        fields: [
          {
            fieldKey: 'workshops',
            label: 'Workshop Locations',
            fieldType: 'repeatable_group',
            isRequired: false,
            fieldOrder: 1,
            subFields: [
              { key: 'workshop_name', label: 'Workshop Name', type: 'text', required: true },
              { key: 'workshop_location', label: 'Location', type: 'location', required: true },
              { key: 'bay_count', label: 'Service Bays', type: 'number', required: true }
            ]
          }
        ]
      }
    ],
    conditionalRules: [
      {
        ruleName: 'Show Workshop Branches for Multi-Workshop Organizations',
        sourceFieldKey: 'has_multiple_branches',
        operator: 'IS_TRUE',
        expectedValue: true,
        actionType: 'SHOW_SECTION',
        targetKey: 'workshop_branches'
      }
    ]
  },
  {
    templateCode: 'TPL_GBS_UNIVERSITY_V1',
    templateName: 'GBS University Management System — Tertiary Onboarding',
    productCode: 'GBS_UNIVERSITY',
    categoryCode: 'UNIVERSITY',
    submissionInstructions: 'Submit university accreditation credentials, faculties, campuses, and total student population.',
    requiredDocuments: [
      { key: 'tertiary_accreditation', label: 'Tertiary Accreditation Certificate', required: true },
      { key: 'charter_doc', label: 'University Charter / Incorporation Document', required: true }
    ],
    sections: [
      {
        sectionKey: 'university_profile',
        title: 'Accreditation, Faculties & Campuses',
        description: 'Higher education governance and academic scale.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          { fieldKey: 'accreditation_body', label: 'National Accreditation Body', fieldType: 'text', isRequired: true, fieldOrder: 1 },
          { fieldKey: 'faculties_count', label: 'Number of Faculties / Schools', fieldType: 'number', isRequired: true, fieldOrder: 2 },
          { fieldKey: 'campus_count', label: 'Number of Campuses', fieldType: 'number', isRequired: true, fieldOrder: 3 },
          { fieldKey: 'student_population', label: 'Total Enrolled Students', fieldType: 'number', isRequired: true, fieldOrder: 4 }
        ]
      }
    ],
    conditionalRules: []
  },
  {
    templateCode: 'TPL_GBS_EXAMINATION_V1',
    templateName: 'GBS Examination System — Assessment Onboarding',
    productCode: 'GBS_EXAMINATION',
    categoryCode: null,
    submissionInstructions: 'Provide your examination scale, candidate volume, and delivery modes.',
    requiredDocuments: [{ key: 'institution_cert', label: 'Institutional Registration Certificate', required: true }],
    sections: [
      {
        sectionKey: 'exam_scope',
        title: 'Examination Delivery & Volume',
        description: 'Assessment operational configuration.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          { fieldKey: 'exam_authority_type', label: 'Examination Authority Type', fieldType: 'dropdown', isRequired: true, fieldOrder: 1, options: ['School Internal Exams', 'University Assessments', 'National / Professional Board', 'Corporate Certification'] },
          { fieldKey: 'annual_candidates', label: 'Estimated Annual Candidates', fieldType: 'number', isRequired: true, fieldOrder: 2 },
          { fieldKey: 'assessment_modes', label: 'Supported Assessment Modes', fieldType: 'multi_select', isRequired: true, fieldOrder: 3, options: ['Computer-Based Testing (CBT)', 'Paper-Script Grading', 'Hybrid Proctored Exams'] }
        ]
      }
    ],
    conditionalRules: []
  },
  {
    templateCode: 'TPL_GBS_NSMS_V1',
    templateName: 'GBS Network Security Monitoring System — Onboarding',
    productCode: 'GBS_NSMS',
    categoryCode: null,
    submissionInstructions: 'Provide monitored infrastructure scale and compliance profile. Do not upload private network credentials.',
    requiredDocuments: [
      { key: 'org_registration', label: 'Organization Registration Document', required: true },
      { key: 'security_lead_auth', label: 'Authorized Security Officer Delegation', required: true }
    ],
    sections: [
      {
        sectionKey: 'security_scope',
        title: 'Monitored Network Scope & Governance',
        description: 'Infrastructure monitoring scale.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          { fieldKey: 'monitored_nodes_count', label: 'Estimated Monitored Nodes / Servers', fieldType: 'number', isRequired: true, fieldOrder: 1 },
          { fieldKey: 'network_architecture', label: 'Network Topology', fieldType: 'dropdown', isRequired: true, fieldOrder: 2, options: ['On-Premise LAN', 'Hybrid Cloud + On-Premise', 'Multi-Branch WAN', 'Cloud-Native'] },
          { fieldKey: 'compliance_framework', label: 'Target Security / Privacy Framework', fieldType: 'multi_select', isRequired: true, fieldOrder: 3, options: ['Ghana Data Protection Act', 'ISO 27001', 'NIST CSF', 'GDPR', 'PCI-DSS'] }
        ]
      }
    ],
    conditionalRules: []
  },
  {
    templateCode: 'TPL_GBS_FINANCIAL_V1',
    templateName: 'GBS Financial Management System — Finance Onboarding',
    productCode: 'GBS_FINANCIAL',
    categoryCode: null,
    submissionInstructions: 'Provide your financial governance profile, reporting currency, and finance officer verification.',
    requiredDocuments: [
      { key: 'financial_registration', label: 'Business / Financial Operating Registration', required: true },
      { key: 'compliance_officer_id', label: 'Authorized Finance Officer Verification', required: true }
    ],
    sections: [
      {
        sectionKey: 'finance_scope',
        title: 'Financial Operations & Reporting Setup',
        description: 'Accounting, treasury, and compliance scope.',
        stepOrder: 1,
        isRepeatable: false,
        fields: [
          { fieldKey: 'financial_license_type', label: 'Financial Governance Classification', fieldType: 'dropdown', isRequired: true, fieldOrder: 1, options: ['Commercial Enterprise Accounting', 'Institutional / Hospital / School Finance', 'Microfinance / Credit Union', 'Licensed Financial Institution', 'NGO Fund Accounting'] },
          { fieldKey: 'reporting_currency', label: 'Primary Reporting Currency', fieldType: 'dropdown', isRequired: true, fieldOrder: 2, options: ['GHS', 'USD', 'EUR', 'GBP', 'NGN', 'KES', 'ZAR'] },
          { fieldKey: 'annual_transaction_volume', label: 'Estimated Monthly Financial Transactions', fieldType: 'number', isRequired: true, fieldOrder: 3 }
        ]
      }
    ],
    conditionalRules: []
  }
];

async function ensureDefaultOnboardingTemplates(clientOverride = null) {
  const pool = getPool();
  const client = clientOverride || (await pool.connect());
  const shouldRelease = !clientOverride;
  let seededTemplates = 0;

  try {
    // Check table exists before seeding (graceful during partial rollbacks)
    const tblCheck = await client.query("SELECT to_regclass('public.onboarding_templates') AS tbl");
    if (!tblCheck.rows[0] || !tblCheck.rows[0].tbl) {
      return { seededTemplates: 0, skipped: true };
    }

    for (const def of DEFAULT_PRODUCT_TEMPLATES) {
      const prodRes = await client.query('SELECT id FROM public.gbs_products WHERE product_code = $1', [def.productCode]);
      if (prodRes.rows.length === 0) continue;
      const productId = prodRes.rows[0].id;

      const existingTpl = await client.query('SELECT id, active_version_id FROM public.onboarding_templates WHERE template_code = $1', [def.templateCode]);
      if (existingTpl.rows.length > 0 && existingTpl.rows[0].active_version_id) {
        continue;
      }

      await client.query('BEGIN');
      try {
        let templateId;
        if (existingTpl.rows.length > 0) {
          templateId = existingTpl.rows[0].id;
        } else {
          const tIns = await client.query(
            `INSERT INTO public.onboarding_templates (template_code, template_name, gbs_product_id, category_code, description, is_active)
             VALUES ($1, $2, $3, $4, $5, TRUE)
             RETURNING id`,
            [def.templateCode, def.templateName, productId, def.categoryCode, def.submissionInstructions]
          );
          templateId = tIns.rows[0].id;
        }

        const vIns = await client.query(
          `INSERT INTO public.onboarding_template_versions
            (template_id, version_number, status, submission_instructions, required_documents, schema_snapshot, published_at)
           VALUES ($1, 1, 'PUBLISHED', $2, $3, $4, NOW())
           ON CONFLICT (template_id, version_number) DO UPDATE SET status = 'PUBLISHED'
           RETURNING id`,
          [
            templateId,
            def.submissionInstructions,
            JSON.stringify(def.requiredDocuments || []),
            JSON.stringify({
              templateCode: def.templateCode,
              templateName: def.templateName,
              productCode: def.productCode,
              categoryCode: def.categoryCode,
              sections: def.sections,
              conditionalRules: def.conditionalRules,
              requiredDocuments: def.requiredDocuments
            })
          ]
        );
        const versionId = vIns.rows[0].id;

        for (const sec of def.sections) {
          const sIns = await client.query(
            `INSERT INTO public.onboarding_sections
              (template_version_id, section_key, title, description, step_order, is_repeatable, repeat_label)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (template_version_id, section_key) DO UPDATE SET title = EXCLUDED.title
             RETURNING id`,
            [versionId, sec.sectionKey, sec.title, sec.description || null, sec.stepOrder, Boolean(sec.isRepeatable), sec.repeatLabel || null]
          );
          const sectionId = sIns.rows[0].id;

          for (const fld of sec.fields) {
            await client.query(
              `INSERT INTO public.onboarding_fields
                (section_id, template_version_id, field_key, label, field_type, placeholder, help_text, is_required, field_order, options, validation_rules, sub_fields)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
               ON CONFLICT (template_version_id, field_key) DO NOTHING`,
              [
                sectionId,
                versionId,
                fld.fieldKey,
                fld.label,
                fld.fieldType,
                fld.placeholder || null,
                fld.helpText || null,
                Boolean(fld.isRequired),
                fld.fieldOrder,
                JSON.stringify(fld.options || []),
                JSON.stringify(fld.validationRules || {}),
                JSON.stringify(fld.subFields || [])
              ]
            );
          }
        }

        for (const rule of def.conditionalRules || []) {
          await client.query(
            `INSERT INTO public.onboarding_conditional_rules
              (template_version_id, rule_name, source_field_key, operator, expected_value, action_type, target_key)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              versionId,
              rule.ruleName,
              rule.sourceFieldKey,
              rule.operator,
              JSON.stringify(rule.expectedValue),
              rule.actionType,
              rule.targetKey
            ]
          );
        }

        await client.query(
          'UPDATE public.onboarding_templates SET active_version_id = $2, updated_at = NOW() WHERE id = $1',
          [templateId, versionId]
        );

        await client.query('COMMIT');
        seededTemplates += 1;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    return { seededTemplates, totalCatalogTemplates: DEFAULT_PRODUCT_TEMPLATES.length };
  } finally {
    if (shouldRelease) {
      client.release();
    }
  }
}

module.exports = {
  DEFAULT_PRODUCT_TEMPLATES,
  ensureDefaultOnboardingTemplates
};
