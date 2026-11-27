import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";

/**
 * Routes map 1:1 to the operator's domains of concern. Views are lazily loaded
 * so the initial bundle stays small.
 *
 * Chat is a nested route: `/chat` is the conversation list, and `/chat/:target`
 * is one conversation. That mirrors how the UI behaves — on a narrow screen the
 * list is the parent screen and a conversation is pushed on top of it; on a wide
 * screen both are visible side by side. Keeping them as real routes means the
 * back button, deep links, and the browser address bar all behave correctly.
 */
const routes: RouteRecordRaw[] = [
  {
    path: "/",
    name: "overview",
    component: () => import("../views/OverviewView.vue"),
    meta: { title: "Overview" },
  },
  {
    path: "/topology",
    name: "topology",
    component: () => import("../views/TopologyView.vue"),
    meta: { title: "Topology" },
  },
  {
    path: "/connections",
    name: "connections",
    component: () => import("../views/ConnectionsView.vue"),
    meta: { title: "Connections" },
  },
  {
    path: "/chat",
    component: () => import("../views/ChatLayout.vue"),
    children: [
      {
        path: "",
        name: "chat",
        component: () => import("../views/ChatEmptyView.vue"),
        meta: { title: "Chat" },
      },
      {
        // A target is `broadcast`, a peer id, or `channel::<peer>::<channel>`.
        path: ":target",
        name: "chat-target",
        component: () => import("../views/ChatThreadView.vue"),
        meta: { title: "Chat" },
      },
    ],
  },
  {
    path: "/node",
    name: "node",
    component: () => import("../views/NodeView.vue"),
    meta: { title: "Node" },
  },
  {
    path: "/:pathMatch(.*)*",
    redirect: "/",
  },
];

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});

router.afterEach((to) => {
  const title = typeof to.meta.title === "string" ? to.meta.title : null;
  document.title = title ? `MsgTier · ${title}` : "MsgTier";
});

export default router;
