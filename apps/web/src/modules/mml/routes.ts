export const mmlRoutes = [
  { path: "", redirect: "/mml/configurations" },
  {
    path: "configurations",
    name: "configuration-management",
    component: () => import("../../views/Mml/ConfigurationManagementView.vue"),
    meta: { title: "configurationManagement.title", menuId: "configurations" },
  },
  {
    path: "query",
    name: "mml-query",
    component: () => import("../../views/Mml/MmlQueryView.vue"),
    meta: { title: "workspace.query", menuId: "configurations" },
  },
  {
    path: "compare",
    name: "mml-compare",
    component: () => import("../../views/Mml/ConfigCompareView.vue"),
    meta: { title: "workspace.compare" },
  },
  {
    path: "models",
    name: "model-list",
    component: () => import("../../views/Models/ModelManagementView.vue"),
    meta: { title: "modelManagement.title" },
  },
  {
    path: "analysis",
    name: "business-analysis",
    component: () => import("../../views/Analysis/BusinessAnalysisView.vue"),
    meta: { title: "businessAnalysis.title" },
  },
];
