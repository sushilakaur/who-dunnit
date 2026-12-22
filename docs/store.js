// Small notes kept in this browser. Everything still works when the browser refuses to keep them.
const store = (area) => ({
  get(k) { try { return JSON.parse(area().getItem(k)); } catch { return null; } },
  set(k, v) { try { v === null ? area().removeItem(k) : area().setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
});
export const saved = store(() => localStorage);
export const tab = store(() => sessionStorage);
