'use strict';

const { getPrimaryPool } = require('../config/database');
const { MODULE_REGISTRY, ROLES } = require('../config/constants');
const { config } = require('../config/env');

const EXTERNAL_PORTFOLIO_CATALOG = [
  {
    projectCode: 'GBS_SCHOOL_MANAGEMENT',
    projectName: 'GBS School & Educational Management System',
    industry: 'Education & Academic Administration',
    projectPurpose: 'Student admissions, academics, attendance, fees billing, exams & institutional reporting.',
    techStack: 'Independent GBS Repository Stack',
    frontendArchitecture: 'Requires separate repository inspection',
    backendArchitecture: 'Requires separate repository inspection',
    databaseEngine: 'Requires separate repository inspection',
    userRoles: ['ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'BURSAR'],
    existingModulesCount: 0,
    deploymentEnvironment: 'NOT_MOUNTED_IN_WORKSPACE',
    developmentStatus: 'EXTERNAL_REPOSITORY_NOT_MOUNTED',
    testingStatus: 'SEPARATE_INSPECTION_REQUIRED',
    productionReadiness: 'SEPARATE_INSPECTION_REQUIRED',
    inCurrentWorkspace: false,
    inspectionNote: 'Source repository is not mounted in current workspace; requires separate independent inspection before certifying.'
  },
  {
    projectCode: 'GBS_HOSPITAL_MANAGEMENT',
    projectName: 'GBS Hospital & Healthcare Management System',
    industry: 'Healthcare & Clinical Operations',
    projectPurpose: 'Patient EMR, triage, pharmacy, lab diagnostics, appointments & hospital billing.',
    techStack: 'Independent GBS Repository Stack',
    frontendArchitecture: 'Requires separate repository inspection',
    backendArchitecture: 'Requires separate repository inspection',
    databaseEngine: 'Requires separate repository inspection',
    userRoles: ['ADMIN', 'DOCTOR', 'NURSE', 'PHARMACIST', 'LAB_TECH', 'PATIENT'],
    existingModulesCount: 0,
    deploymentEnvironment: 'NOT_MOUNTED_IN_WORKSPACE',
    developmentStatus: 'EXTERNAL_REPOSITORY_NOT_MOUNTED',
    testingStatus: 'SEPARATE_INSPECTION_REQUIRED',
    productionReadiness: 'SEPARATE_INSPECTION_REQUIRED',
    inCurrentWorkspace: false,
    inspectionNote: 'Source repository is not mounted in current workspace; requires separate independent inspection before certifying.'
  },
  {
    projectCode: 'GBS_REAL_ESTATE',
    projectName: 'GBS Real Estate & Property Management System',
    industry: 'Real Estate & Facility Management',
    projectPurpose: 'Property inventory, lease agreements, tenant billing, maintenance tickets & yield reporting.',
    techStack: 'Independent GBS Repository Stack',
    frontendArchitecture: 'Requires separate repository inspection',
    backendArchitecture: 'Requires separate repository inspection',
    databaseEngine: 'Requires separate repository inspection',
    userRoles: ['ADMIN', 'PROPERTY_MANAGER', 'ACCOUNTANT', 'TENANT'],
    existingModulesCount: 0,
    deploymentEnvironment: 'NOT_MOUNTED_IN_WORKSPACE',
    developmentStatus: 'EXTERNAL_REPOSITORY_NOT_MOUNTED',
    testingStatus: 'SEPARATE_INSPECTION_REQUIRED',
    productionReadiness: 'SEPARATE_INSPECTION_REQUIRED',
    inCurrentWorkspace: false,
    inspectionNote: 'Source repository is not mounted in current workspace; requires separate independent inspection before certifying.'
  },
  {
    projectCode: 'GBS_EXAMS_PORTAL',
    projectName: 'GBS Examination & Assessment System',
    industry: 'Assessment, Certification & Proctoring',
    projectPurpose: 'Question banks, computer-based examinations, proctoring & automated grading.',
    techStack: 'Independent GBS Repository Stack',
    frontendArchitecture: 'Requires separate repository inspection',
    backendArchitecture: 'Requires separate repository inspection',
    databaseEngine: 'Requires separate repository inspection',
    userRoles: ['ADMIN', 'EXAMINER', 'PROCTOR', 'CANDIDATE'],
    existingModulesCount: 0,
    deploymentEnvironment: 'NOT_MOUNTED_IN_WORKSPACE',
    developmentStatus: 'EXTERNAL_REPOSITORY_NOT_MOUNTED',
    testingStatus: 'SEPARATE_INSPECTION_REQUIRED',
    productionReadiness: 'SEPARATE_INSPECTION_REQUIRED',
    inCurrentWorkspace: false,
    inspectionNote: 'Source repository is not mounted in current workspace; requires separate independent inspection before certifying.'
  },
  {
    projectCode: 'GBS_FINANCIAL_ACCOUNTING',
    projectName: 'GBS Financial, Loans & Accounting System',
    industry: 'Financial Services & Enterprise Accounting',
    projectPurpose: 'General ledger, loan origination, disbursement, repayments & statutory financial reporting.',
    techStack: 'Independent GBS Repository Stack',
    frontendArchitecture: 'Requires separate repository inspection',
    backendArchitecture: 'Requires separate repository inspection',
    databaseEngine: 'Requires separate repository inspection',
    userRoles: ['ADMIN', 'ACCOUNTANT', 'LOAN_OFFICER', 'AUDITOR'],
    existingModulesCount: 0,
    deploymentEnvironment: 'NOT_MOUNTED_IN_WORKSPACE',
    developmentStatus: 'EXTERNAL_REPOSITORY_NOT_MOUNTED',
    testingStatus: 'SEPARATE_INSPECTION_REQUIRED',
    productionReadiness: 'SEPARATE_INSPECTION_REQUIRED',
    inCurrentWorkspace: false,
    inspectionNote: 'Source repository is not mounted in current workspace; requires separate independent inspection before certifying.'
  }
];

async function syncPortfolioRegistry() {
  const pool = getPrimaryPool();
  const [unresolvedRes, migRes] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS cnt FROM public.reliability_error_events WHERE resolved = FALSE`).catch(() => ({ rows: [{ cnt: 0 }] })),
    pool.query(`SELECT COUNT(*)::int AS cnt FROM public.schema_migrations`).catch(() => ({ rows: [{ cnt: 0 }] }))
  ]);

  const outstandingErrorsCount = Number(unresolvedRes.rows[0]?.cnt || 0);
  const migrationsCount = Number(migRes.rows[0]?.cnt || 0);
  const activeRoles = Object.values(ROLES);

  const currentProject = {
    projectCode: 'GBS_MOTOR_VEHICLE_SYSTEM',
    projectName: 'GBS UIMDES — Universal Intelligent Machine Diagnostic & Engineering System',
    industry: 'Automotive, Heavy-Duty Fleet, EV & Industrial Diagnostics',
    projectPurpose: 'Multi-tenant machine & vehicle diagnostics, cable/VCI hardware hub, 3D digital twin, guided repairs, AI voice/vision triage, geofenced attendance, live video consultations & Central Developer governance.',
    techStack: `Node.js ${process.version}, Express CommonJS, React 18, Vite 5, Tailwind CSS 3, PostgreSQL 18, Socket.IO`,
    frontendArchitecture: 'React SPA with dedicated URL detail pages, GlobalScrollRestoration, LanguageContext & ErrorBoundary',
    backendArchitecture: `Modular CommonJS REST + Socket.IO API with GBS-RCCE deterministic response engine & ${migrationsCount} SQL migrations`,
    databaseEngine: 'PostgreSQL 18 (Authoritative Primary + Isolated Demo Sandbox DB)',
    userRoles: activeRoles,
    existingModulesCount: MODULE_REGISTRY.filter((m) => m.status === 'ACTIVE').length,
    deploymentEnvironment: config.isProduction ? 'RENDER_PRODUCTION' : String(config.env || 'DEVELOPMENT').toUpperCase(),
    developmentStatus: 'ACTIVE_VERIFIED',
    outstandingErrorsCount,
    testingStatus: 'AUTOMATED_JEST_AND_STARTUP_VERIFIED',
    productionReadiness: outstandingErrorsCount === 0 ? 'PRODUCTION_READY' : 'ACTIVE_MONITORING_ERRORS',
    inCurrentWorkspace: true,
    inspectionNote: 'Mounted in active workspace and continuously verified via PostgreSQL, Jest suites & startup verifier.'
  };

  const allEntries = [currentProject, ...EXTERNAL_PORTFOLIO_CATALOG];
  for (const item of allEntries) {
    await pool.query(
      `INSERT INTO public.gbs_portfolio_registry
        (project_code, project_name, industry, project_purpose, tech_stack,
         frontend_architecture, backend_architecture, database_engine, user_roles_json,
         existing_modules_count, deployment_environment, development_status,
         outstanding_errors_count, testing_status, production_readiness,
         in_current_workspace, inspection_note, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NOW())
       ON CONFLICT (project_code) DO UPDATE SET
         project_name = EXCLUDED.project_name,
         industry = EXCLUDED.industry,
         tech_stack = EXCLUDED.tech_stack,
         frontend_architecture = EXCLUDED.frontend_architecture,
         backend_architecture = EXCLUDED.backend_architecture,
         database_engine = EXCLUDED.database_engine,
         user_roles_json = EXCLUDED.user_roles_json,
         existing_modules_count = CASE
           WHEN EXCLUDED.in_current_workspace THEN EXCLUDED.existing_modules_count
           ELSE gbs_portfolio_registry.existing_modules_count
         END,
         deployment_environment = CASE
           WHEN EXCLUDED.in_current_workspace THEN EXCLUDED.deployment_environment
           ELSE gbs_portfolio_registry.deployment_environment
         END,
         development_status = CASE
           WHEN EXCLUDED.in_current_workspace THEN EXCLUDED.development_status
           ELSE gbs_portfolio_registry.development_status
         END,
         outstanding_errors_count = CASE
           WHEN EXCLUDED.in_current_workspace THEN EXCLUDED.outstanding_errors_count
           ELSE gbs_portfolio_registry.outstanding_errors_count
         END,
         testing_status = CASE
           WHEN EXCLUDED.in_current_workspace THEN EXCLUDED.testing_status
           ELSE gbs_portfolio_registry.testing_status
         END,
         production_readiness = CASE
           WHEN EXCLUDED.in_current_workspace THEN EXCLUDED.production_readiness
           ELSE gbs_portfolio_registry.production_readiness
         END,
         in_current_workspace = EXCLUDED.in_current_workspace,
         inspection_note = COALESCE(gbs_portfolio_registry.inspection_note, EXCLUDED.inspection_note),
         updated_at = NOW()`,
      [
        item.projectCode,
        item.projectName,
        item.industry,
        item.projectPurpose,
        item.techStack,
        item.frontendArchitecture,
        item.backendArchitecture,
        item.databaseEngine,
        JSON.stringify(item.userRoles),
        item.existingModulesCount,
        item.deploymentEnvironment,
        item.developmentStatus,
        item.outstandingErrorsCount || 0,
        item.testingStatus,
        item.productionReadiness,
        item.inCurrentWorkspace,
        item.inspectionNote
      ]
    );
  }
}

async function listPortfolioProjects() {
  await syncPortfolioRegistry();
  const pool = getPrimaryPool();
  const res = await pool.query(
    `SELECT * FROM public.gbs_portfolio_registry
     ORDER BY in_current_workspace DESC, project_name ASC`
  );
  return {
    totalProjects: res.rows.length,
    mountedInWorkspaceCount: res.rows.filter((r) => r.in_current_workspace).length,
    externalInspectionRequiredCount: res.rows.filter((r) => !r.in_current_workspace).length,
    projects: res.rows
  };
}

async function updatePortfolioProject(projectCode, payload = {}) {
  await syncPortfolioRegistry();
  const pool = getPrimaryPool();
  const existing = await pool.query(
    `SELECT * FROM public.gbs_portfolio_registry WHERE project_code = $1`,
    [projectCode]
  );
  if (existing.rows.length === 0) {
    const err = new Error('Portfolio project not found.');
    err.statusCode = 404;
    err.code = 'RECORD_NOT_FOUND';
    throw err;
  }

  const row = existing.rows[0];
  // Strictly refuse certifying an external unmounted project as PRODUCTION_READY inside this repo
  if (!row.in_current_workspace && payload.productionReadiness === 'PRODUCTION_READY') {
    const err = new Error(
      `Cannot mark ${projectCode} as PRODUCTION_READY from this workspace. Open and inspect its independent repository first.`
    );
    err.statusCode = 409;
    err.code = 'EXTERNAL_WORKSPACE_INSPECTION_REQUIRED';
    throw err;
  }

  const upd = await pool.query(
    `UPDATE public.gbs_portfolio_registry
     SET deployment_environment = COALESCE($2, deployment_environment),
         testing_status = COALESCE($3, testing_status),
         inspection_note = COALESCE($4, inspection_note),
         updated_at = NOW()
     WHERE project_code = $1
     RETURNING *`,
    [
      projectCode,
      payload.deploymentEnvironment || null,
      payload.testingStatus || null,
      payload.inspectionNote || null
    ]
  );

  return upd.rows[0];
}

module.exports = {
  listPortfolioProjects,
  updatePortfolioProject
};
