export const reportingModules = {
  indicators: "Indicadores y objetivos",
  "indicator-results": "Resultados de indicadores",
  audits: "Auditorías internas",
  "external-audits": "Auditorías externas",
  "audit-programs": "Programa anual de auditorías",
  "supplier-audits": "Auditorías de proveedores",
  "corrective-actions": "Acciones correctivas y A3",
  "action-plans": "Planes de acción",
  rncp: "RNCP",
  suppliers: "Proveedores",
  "supplier-assessments": "Evaluaciones de proveedores",
  "supplier-evaluations": "Evaluaciones de calidad por periodo",
  "customer-claims": "Reclamaciones de clientes",
  "metrology-assets": "Equipos de medición",
  calibrations: "Calibraciones y verificaciones",
  risks: "Riesgos y oportunidades",
  documents: "Documentos vigentes",
  processes: "Procesos",
  departments: "Departamentos",
  positions: "Puestos",
  improvements: "Mejora continua",
} as const;

export type ReportModule = keyof typeof reportingModules;
export const reportingPermission = "integraciones.administrar" as const;
export const periods = ["occurred", "created", "evaluated", "closed", "updated"] as const;
export type ReportingScope = {
  modules: ReportModule[];
  internal: boolean;
  companies: string[];
  sites: string[];
  companyWide: boolean;
  processes: string[];
  departments: string[];
  allProcesses: boolean;
  allDepartments: boolean;
};
