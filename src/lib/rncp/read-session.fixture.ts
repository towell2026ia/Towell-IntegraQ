// Synthetic effective projection for isolated route tests.
export const supplierReadSession = {
  userType: "Usuario interno" as const,
  specificPermissions: {
    "rncp.consultar_rncp":true, "rncp.consultar_expedientes":true, "rncp.consultar_dashboards":true,
    "rncp.consultar_historicos":true, "rncp.consultar_evidencias":true, "rncp.consultar_documentos":true,
    "rncp.descargar_documentos":true,
  },
};
