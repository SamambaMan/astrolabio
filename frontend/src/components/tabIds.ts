/** Tab identifiers for the bottom data panel (SPEC §7). Shared by App + DataTabs. */
export const TAB_IDS = ['positions', 'ingresses', 'provenance'] as const;
export type TabId = (typeof TAB_IDS)[number];
